// src/lib/recruitment/seats.ts — HOW MANY SEATS A VACANCY HAS, WHO HOLDS THEM, AND WHEN IT CLOSES.
//
// The rule this file exists to enforce, from the recruitment specification:
//
//   KEEP RECRUITING UNTIL THE APPROVED HEADCOUNT HAS JOINED, OR AN AUTHORISED ADMIN CLOSES THE
//   VACANCY WITH A LOGGED REASON. Time passing, the number of applications, a shortlist and offers
//   never close hiring on their own.
//
// So a vacancy has an approved headcount (its seats) and four numbers derived from FACTS, never typed
// in: joined (people who started and did not leave early), reserved (live offers and signed offers
// whose holder has not started), available (seats nobody holds) and still to fill (seats without a
// joiner). With 8 seats and 3 joined, 5 remain to fill, whatever the date says.
//
// An offer reserves a seat. A draft does not; an expired, withdrawn or declined offer releases it.
// A seat can never be reserved twice: when every seat is held, the next candidate is offered a place
// on the waitlist instead of an offer. In the database that check and the offer insert happen under a
// row lock on the vacancy, so two recruiters offering the last seat at the same moment cannot both
// succeed; this file is the rule the lock protects.
//
// Pure: no database and no clock except the date passed in.
import { offerEndState, offerStatusWord } from '../offer-end-state';

export type VacancyStatus = 'draft' | 'open' | 'paused' | 'filled' | 'closed' | 'held';

export const STATUS_LABEL: Readonly<Record<VacancyStatus, string>> = Object.freeze({
  draft: 'Draft, not published',
  open: 'Open',
  paused: 'Paused',
  filled: 'Filled: every seat has joined',
  closed: 'Closed by an authorised admin',
  held: 'On compliance hold',
});

// ── offers and seats ─────────────────────────────────────────────────────────────────────────────

export type OfferState = 'draft' | 'sent' | 'signed' | 'declined' | 'withdrawn' | 'expired';

/** One offer against the vacancy, with what happened to its holder. Dates are ISO (YYYY-MM-DD or full). */
export interface SeatOffer {
  id: string;
  /** offer_letters.status as stored. */
  status: string | null;
  /** offer_letters.expiry_date. An unsigned offer past it no longer holds a seat. */
  expiresOn: string | null;
  signedAt: string | null;
  withdrawnAt: string | null;
  declinedAt: string | null;
  /** When the holder started. A signed offer whose holder has not started is a reservation. */
  joinedAt: string | null;
  /** The holder left before finishing. Their seat is to fill again. */
  leftEarlyAt: string | null;
}

const day = (iso: string) => String(iso).slice(0, 10);

/**
 * What an offer means for a seat today. How it ended (signed, withdrawn, declined) is read as every
 * other screen reads it, by offerEndState() in src/lib/offer-end-state.ts: the status first, then the
 * dates under a status that names no ending.
 */
export function offerState(o: SeatOffer, todayIso: string): OfferState {
  const ended = offerEndState(o);
  if (ended) return ended;
  const status = offerStatusWord(o);
  if (status === '' || status === 'draft') return 'draft';
  // Written by expireOffer() (src/lib/hire-completion.ts) when a lapsed offer is closed. Read as stored,
  // so a row marked expired never holds a seat whatever its date column says.
  if (status === 'expired') return 'expired';
  if (o.expiresOn && day(o.expiresOn) < day(todayIso)) return 'expired';
  return 'sent';
}

export interface SeatCounts {
  /** The approved headcount. Null when nobody has set one, which is itself a blocker. */
  total: number | null;
  joined: number;
  reserved: number;
  /** Seats neither joined nor reserved. Null without a headcount. */
  available: number | null;
  /** Seats without a joiner: what recruiting continues for. */
  toFill: number | null;
  /** More joined and reserved than seats: a past double booking that a person must resolve. */
  overbooked: boolean;
  /** Every seat is held but not every seat has joined: new candidates go to the waitlist. */
  fullyReserved: boolean;
  /** Offers that released their seat, by reason, so the release is visible rather than silent. */
  released: { expired: number; withdrawn: number; declined: number };
}

/**
 * Somebody who joined and left early gave their seat back. A letter on that application holds a seat
 * again only when it is a new offer: one sent and not yet signed (a re-offer, or a signed letter
 * reissued), or one signed after the day they left. The letter they joined on does not.
 */
export function heldAfterLeaving(o: SeatOffer, todayIso: string): boolean {
  if (!o.joinedAt || !o.leftEarlyAt) return false;
  const s = offerState(o, todayIso);
  if (s === 'sent') return true;
  return s === 'signed' && !!o.signedAt && day(o.signedAt) > day(o.leftEarlyAt);
}

export function seatCounts(total: number | null, offers: SeatOffer[], todayIso: string): SeatCounts {
  const headcount = total != null && Number.isInteger(total) && total >= 0 ? total : null;
  let joined = 0, reserved = 0;
  const released = { expired: 0, withdrawn: 0, declined: 0 };
  for (const o of offers) {
    if (o.joinedAt) {
      if (!o.leftEarlyAt) joined++;
      else if (heldAfterLeaving(o, todayIso)) reserved++;
      continue;
    }
    const s = offerState(o, todayIso);
    if (s === 'sent' || s === 'signed') reserved++;
    else if (s === 'expired' || s === 'withdrawn' || s === 'declined') released[s]++;
  }
  const available = headcount == null ? null : Math.max(0, headcount - joined - reserved);
  const toFill = headcount == null ? null : Math.max(0, headcount - joined);
  return {
    total: headcount, joined, reserved, available, toFill,
    overbooked: headcount != null && joined + reserved > headcount,
    fullyReserved: headcount != null && available === 0 && (toFill || 0) > 0,
    released,
  };
}

/** May one more offer be made now? When not, says why, and whether the waitlist is the answer. */
export function canReserve(status: VacancyStatus, counts: SeatCounts): { ok: true } | { ok: false; reason: string; waitlist: boolean } {
  if (status !== 'open') return { ok: false, waitlist: false, reason: 'Offers are made only while the vacancy is open. It is ' + STATUS_LABEL[status].toLowerCase() + '.' };
  if (counts.total == null) return { ok: false, waitlist: false, reason: 'No approved headcount is recorded, so there is no seat to reserve. Record the approved number of seats first.' };
  if ((counts.available || 0) > 0) return { ok: true };
  return { ok: false, waitlist: true, reason: 'Every seat is held by a joiner or a live offer. Offer this candidate a place on the waitlist; a seat comes back if an offer expires, is withdrawn or is declined.' };
}

// ── the lifecycle ────────────────────────────────────────────────────────────────────────────────

export interface Actor {
  id: string;
  name: string;
  /** Holds the permission to change this vacancy. Decided by the caller from the permission system. */
  authorised: boolean;
}

export type VacancyAction =
  | { kind: 'publish' }
  | { kind: 'pause'; reason: string }
  | { kind: 'resume' }
  | { kind: 'resize'; to: number; reason: string; approvedBy: string }
  | { kind: 'close'; reason: string }
  | { kind: 'reopen'; reason: string }
  | { kind: 'hold'; reason: string }
  | { kind: 'release-hold'; reason: string }
  | { kind: 'new-cohort'; seats: number; startsOn: string; reason: string; approvedBy: string };

export interface VacancyState {
  status: VacancyStatus;
  headcount: number | null;
  /** The status before a hold, restored when the hold is released. */
  beforeHold: VacancyStatus | null;
  cohort: number;
  cohortStartsOn: string | null;
}

export interface VacancyEvent {
  kind: VacancyAction['kind'] | 'auto-filled' | 'auto-reopened';
  by: string;
  reason: string;
  from: VacancyStatus;
  to: VacancyStatus;
  headcountFrom: number | null;
  headcountTo: number | null;
}

export type ActionResult = { ok: true; next: VacancyState; event: VacancyEvent } | { ok: false; reason: string };

const blank = (s: unknown) => !String(s ?? '').trim();

/**
 * Apply one person's action to a vacancy. Every action needs an authorised actor; every action that
 * stops or narrows recruiting needs a reason, which goes into the event. A compliance hold outranks
 * everything except its own release. Publication is checked separately (publicationGate) before
 * 'publish' is offered at all.
 */
export function applyAction(state: VacancyState, action: VacancyAction, by: Actor, counts: SeatCounts): ActionResult {
  if (!by.authorised) return { ok: false, reason: 'Only an authorised admin can change a vacancy.' };
  const ev = (to: VacancyStatus, reason: string, headcountTo = state.headcount): VacancyEvent => ({
    kind: action.kind, by: by.name || by.id, reason, from: state.status, to, headcountFrom: state.headcount, headcountTo,
  });
  const needReason = (r: string) => (blank(r) ? 'Give a reason; it is logged with the change.' : null);
  if (state.status === 'held' && action.kind !== 'release-hold') return { ok: false, reason: 'The vacancy is on a compliance hold. Release the hold, with a reason, before anything else.' };

  switch (action.kind) {
    case 'publish': {
      if (state.status !== 'draft') return { ok: false, reason: 'Only a draft is published. Use resume or reopen for a vacancy that has been live.' };
      if (state.headcount == null || state.headcount < 1) return { ok: false, reason: 'Record the approved headcount before publishing.' };
      return { ok: true, next: { ...state, status: 'open' }, event: ev('open', 'Published') };
    }
    case 'pause': {
      if (state.status !== 'open') return { ok: false, reason: 'Only an open vacancy can be paused.' };
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      return { ok: true, next: { ...state, status: 'paused' }, event: ev('paused', action.reason) };
    }
    case 'resume': {
      if (state.status !== 'paused') return { ok: false, reason: 'Only a paused vacancy can be resumed.' };
      const to = counts.toFill === 0 ? 'filled' : 'open';
      return { ok: true, next: { ...state, status: to }, event: ev(to, 'Resumed') };
    }
    case 'resize': {
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      if (!Number.isInteger(action.to) || action.to < 0) return { ok: false, reason: 'The new headcount must be a whole number.' };
      if (blank(action.approvedBy)) return { ok: false, reason: 'A headcount change needs the name of whoever approved it.' };
      if (action.to < counts.joined + counts.reserved) {
        return { ok: false, reason: 'That is fewer seats than are already joined or reserved (' + (counts.joined + counts.reserved) + '). Release a reservation first; a joiner is never removed by resizing.' };
      }
      let to = state.status;
      if (state.status === 'filled' && action.to > counts.joined) to = 'open';
      if (state.status === 'open' && action.to <= counts.joined) to = 'filled';
      return { ok: true, next: { ...state, headcount: action.to, status: to }, event: ev(to, action.reason + ' (approved by ' + action.approvedBy.trim() + ')', action.to) };
    }
    case 'close': {
      if (state.status === 'closed') return { ok: false, reason: 'The vacancy is already closed.' };
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      return { ok: true, next: { ...state, status: 'closed' }, event: ev('closed', action.reason) };
    }
    case 'reopen': {
      if (state.status !== 'closed' && state.status !== 'filled') return { ok: false, reason: 'Only a closed or filled vacancy is reopened.' };
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      if (counts.toFill === 0) return { ok: false, reason: 'Every seat has joined. Resize with an approved headcount to reopen.' };
      return { ok: true, next: { ...state, status: 'open' }, event: ev('open', action.reason) };
    }
    case 'hold': {
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      return { ok: true, next: { ...state, status: 'held', beforeHold: state.status }, event: ev('held', action.reason) };
    }
    case 'release-hold': {
      if (state.status !== 'held') return { ok: false, reason: 'There is no hold to release.' };
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      // Back to where it was, except that a vacancy that was open goes back to draft for re-approval
      // of what was wrong: the hold existed because the published terms were not compliant.
      const to: VacancyStatus = state.beforeHold === 'open' ? 'draft' : (state.beforeHold || 'draft');
      return { ok: true, next: { ...state, status: to, beforeHold: null }, event: ev(to, action.reason) };
    }
    case 'new-cohort': {
      const r = needReason(action.reason); if (r) return { ok: false, reason: r };
      if (!Number.isInteger(action.seats) || action.seats < 1) return { ok: false, reason: 'A cohort needs at least one seat.' };
      if (blank(action.approvedBy)) return { ok: false, reason: 'A new cohort needs the name of whoever approved its seats.' };
      if (Number.isNaN(Date.parse(action.startsOn))) return { ok: false, reason: 'Give the date the cohort starts.' };
      const headcount = (state.headcount || 0) + action.seats;
      const to: VacancyStatus = state.status === 'draft' ? 'draft' : 'open';
      return { ok: true, next: { ...state, status: to, headcount, cohort: state.cohort + 1, cohortStartsOn: action.startsOn },
        event: ev(to, action.reason + ' (cohort ' + (state.cohort + 1) + ' of ' + action.seats + ' seats from ' + action.startsOn + ', approved by ' + action.approvedBy.trim() + ')', headcount) };
    }
  }
}

/**
 * The only transitions that happen without a person: an open vacancy whose every seat has joined is
 * filled; a filled vacancy with an ACTIVE, APPROVED shortfall (somebody left early and the headcount
 * approval still stands) reopens. Nothing else moves automatically. A manual closure, a pause, a draft
 * and a compliance hold are never touched, and reservations never fill a vacancy: only joiners do.
 */
export function autoStatus(state: VacancyState, counts: SeatCounts, approvalActive: boolean): { status: VacancyStatus; event: VacancyEvent | null } {
  const make = (to: VacancyStatus, kind: 'auto-filled' | 'auto-reopened', reason: string): VacancyEvent => ({
    kind, by: 'system', reason, from: state.status, to, headcountFrom: state.headcount, headcountTo: state.headcount,
  });
  if (state.status === 'open' && counts.total != null && counts.toFill === 0) {
    return { status: 'filled', event: make('filled', 'auto-filled', 'Every approved seat has a joiner.') };
  }
  if (state.status === 'filled' && approvalActive && (counts.toFill || 0) > 0) {
    return { status: 'open', event: make('open', 'auto-reopened', (counts.toFill || 0) + ' approved seat(s) are empty again and the approval stands.') };
  }
  return { status: state.status, event: null };
}

// ── distribution ─────────────────────────────────────────────────────────────────────────────────

export interface Distribution {
  /** Shown on the careers listing, product pages, dashboards and APIs. */
  listed: boolean;
  /** What the Apply button does. */
  accepting: 'applications' | 'waitlist' | 'none';
  /** Included in JobPosting markup, the jobs feed and the jobs sitemap. */
  syndicated: boolean;
  /** The posting date as recorded. Never today's date: a posting is not made fresh by being read. */
  datePosted: string | null;
  /** The closing date as recorded, or null when it has passed while seats remain unfilled. */
  validThrough: string | null;
  /** Things a person must fix, such as a closing date that passed while recruiting continues. */
  attention: string[];
  reason: string;
}

/**
 * ONE DECISION READ BY EVERY SURFACE: the careers pages, product pages, the jobs feed, JobPosting
 * markup and the sitemaps. A surface that decides for itself is how a closed role stays advertised.
 *
 * A closing date in the past does not close a vacancy (time never does). It is dropped from the
 * markup rather than moved, and flagged for a person, because moving it forward automatically would
 * be exactly the faked freshness the specification forbids.
 *
 * Since C2b-1 the public surfaces ask src/lib/xscale/public-role.ts instead; this decision is what the
 * desks and the seats page show ("Apply takes"). Apply does not read it: since C2b-3 it decides from
 * the careers pages' view (public-seats.ts, apply-waitlist.ts). For a vacancy on offer today the two say
 * the same, and public-seats.test.ts holds them to it: the waitlist when every seat is held and no
 * joiner has finished, because a finished joiner may be from an earlier intake (no cohort boundary is
 * stored) and then nobody can say every seat is held. They part when the closing date has passed: the
 * careers pages then take no application at all, while this still says what the open vacancy would
 * take. The attention line for the date follows from the next calendar day in India, so on the
 * closing day itself, after the hour the date names, the careers pages may already have stopped while
 * this says nothing of it yet; the desks' own sentence from the daily run's decision (auto-status.ts)
 * reads the exact time. `finishedJoiners` is counted by the caller (finishedJoinerCount in
 * vacancy-register.ts).
 */
export function distribution(state: VacancyState, counts: SeatCounts, dates: { publishedAt: string | null; deadline: string | null }, todayIso: string, finishedJoiners = 0): Distribution {
  const attention: string[] = [];
  const live = state.status === 'open';
  const deadlinePassed = !!dates.deadline && day(dates.deadline) < day(todayIso);
  // The advice names only what a screen offers. The desk offers an open vacancy pause, a change of
  // seats, a cohort, a hold and a close (desk.ts); no single action marks an open vacancy filled, but
  // resuming a paused vacancy whose every seat has joined fills it (applyAction 'resume' above), with
  // no gate, since that does not put it live. The closing date the careers pages read is
  // roles.application_deadline, which no screen writes (the role editor's "Valid through" is another
  // column), so a new date is set only in the database. A new date alone adds no seat, and a joiner who
  // finished may be from an earlier intake (as for the reason below), so the daily run never fills that
  // vacancy (auto-status.ts).
  if (live && deadlinePassed) {
    const noScreen = 'no screen sets the date yet, and it is never moved automatically.';
    const markFilled = 'pause it and then resume it to mark it filled (resuming a vacancy whose every seat has joined fills it), or close it';
    attention.push(counts.toFill === 0 && finishedJoiners > 0
      ? 'The closing date has passed, and every seat is counted as joined, but a joiner who finished may be from an earlier intake, so a person decides whether a seat is free. If none is, ' + markFilled + '. If one is, add the seats and have the date changed in the database: ' + noScreen
      : counts.toFill === 0
        ? 'The closing date has passed and every seat has joined; it is not filled on its own while the date has passed. To finish it, ' + markFilled + '. Another intake needs more seats and a new date, set in the database: ' + noScreen
        : (counts.toFill == null ? 'The closing date has passed' : 'The closing date has passed while seats are still to fill')
          + ', so the careers pages no longer list it. Close it, or have the date changed or removed in the database: ' + noScreen);
  }
  if (counts.overbooked) attention.push('More people hold seats than there are seats. Resolve this by hand: no joiner is ever removed automatically.');
  if (live && counts.total == null) attention.push('No approved headcount is recorded.');
  const base = { datePosted: dates.publishedAt ? day(dates.publishedAt) : null, attention };
  if (!live) {
    const why = state.status === 'paused' ? 'Paused, so out of active distribution until resumed.'
      : state.status === 'filled' ? 'Every seat has joined.'
      : state.status === 'closed' ? 'Closed by an authorised admin.'
      : state.status === 'held' ? 'On compliance hold.'
      : 'Not published.';
    return { ...base, listed: false, accepting: 'none', syndicated: false, validThrough: null, reason: why };
  }
  const validThrough = dates.deadline && !deadlinePassed ? day(dates.deadline) : null;
  const everySeatHeld = counts.total != null && counts.available === 0;
  if (everySeatHeld && finishedJoiners > 0) {
    return { ...base, listed: true, accepting: 'applications', syndicated: true, validThrough, reason: 'Open; every seat is counted as held, but a joiner who finished may be from an earlier intake, so new applications are stored as usual and a person decides whether a seat is free.' };
  }
  if (counts.fullyReserved) {
    return { ...base, listed: true, accepting: 'waitlist', syndicated: true, validThrough, reason: 'Open; every seat is held by a joiner or a live offer, so new candidates join the waitlist.' };
  }
  // Every seat has joined (or more people hold seats than there are) while the vacancy is still open.
  // No seat is available, so the offer pages offer the waitlist (canReserve() above) and so does Apply
  // (apply-waitlist.ts); the vacancy is marked filled by a person (pausing and resuming it, as the
  // attention line above says for a passed date), or by the daily run once its switch is on
  // (auto-status.ts). Saying "seats available" here would contradict both.
  if (everySeatHeld) {
    return { ...base, listed: true, accepting: 'waitlist', syndicated: true, validThrough, reason: 'Open; every seat has joined, so new candidates join the waitlist until the vacancy is marked filled.' };
  }
  if (counts.total == null) {
    return { ...base, listed: true, accepting: 'applications', syndicated: true, validThrough, reason: 'Open; no seats are recorded, so applications are stored as usual and no seat can be reserved.' };
  }
  return { ...base, listed: true, accepting: 'applications', syndicated: true, validThrough, reason: 'Open with seats available.' };
}

/** A status read from the columns the live roles table has today. */
export function statusFromRole(r: { isOpen: boolean; jobStatus?: string | null }): VacancyStatus {
  const js = String(r.jobStatus || '').trim().toUpperCase();
  // PENDING_APPROVAL is not published either (src/lib/xscale/taxonomy.ts: not visible, not listed).
  if (js === 'DRAFT' || js === 'PENDING_APPROVAL') return 'draft';
  if (js === 'PAUSED') return 'paused';
  if (js === 'HELD' || js === 'ON_HOLD') return 'held';
  if (js === 'FILLED') return 'filled';
  if (js === 'CLOSED' || js === 'ARCHIVED') return 'closed';
  return r.isOpen ? 'open' : 'closed';
}

/**
 * The roles.job_status a lifecycle status is written as. Every surface already reads job_status and
 * is_open (setJobStatus() writes both), so a pause or a close made on the recruitment desk reaches the
 * careers pages, the jobs feed, JobPosting markup and the sitemap without any of them changing.
 */
export function jobStatusFor(status: VacancyStatus): 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'FILLED' | 'CLOSED' | 'HELD' {
  switch (status) {
    case 'draft': return 'DRAFT';
    case 'open': return 'PUBLISHED';
    case 'paused': return 'PAUSED';
    case 'filled': return 'FILLED';
    case 'closed': return 'CLOSED';
    case 'held': return 'HELD';
  }
}

/** Status changes made outside the desk that stop or end recruiting, and so need a logged reason. */
export const STOPPING_JOB_STATUSES: readonly string[] = Object.freeze(['PAUSED', 'CLOSED', 'ARCHIVED', 'FILLED', 'HELD']);

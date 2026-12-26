// src/lib/recruitment/seat-guard.ts — AN OFFER TAKES A SEAT, AND A SEAT IS NEVER TAKEN TWICE.
//
// The recruitment specification: offers reserve seats transactionally; an expired, withdrawn or
// declined offer releases its seat; nothing is ever overbooked; when every seat is held, the next
// candidate is offered a place on the waitlist instead of an offer.
//
// A RESERVATION IS THE OFFER ITSELF. There is no separate counter to drift from the facts: a seat is
// held by an offer letter that is sent and not expired, or signed and not yet joined, exactly as
// seatCounts() in seats.ts reads them. What this file adds is the moment of issue:
//
//   offerTakesSeat()       does this action make the letter hold a seat it did not hold before? Issuing
//                          a new letter, sending a draft, or reviving an expired one by moving its date
//                          does. Correcting a live letter, or reissuing a signed one, does not: it holds
//                          the same seat throughout.
//   seatDecision()         counting every OTHER application's seat, is one free for this one? The answer
//                          is canReserve() over assessVacancy(), the same engine /admin/recruitment/seats
//                          shows, so the offer page and the seats page can never disagree.
//   writeUnderSeatLock()   ONE TRANSACTION: SELECT ... FOR UPDATE on the role, count the seats, refuse
//                          or write the letter, commit. Two people offering the last seat at the same
//                          moment queue on the lock; the second counts the first one's letter and is
//                          refused. Nothing is written when the answer is no.
//
// WHETHER A REFUSAL IS ENFORCED is the site switch recruitmentSeatGate, off until the owner turns it
// on. Off, the handler writes exactly as it did before and says when an offer went beyond the seats,
// or that nobody could tell. A switch that cannot be read is treated as on, and the refusal says so:
// a failed read must not let through what the switch would have refused.
//
// WITH THE GATE ON, AN UNDERCOUNT IS NEVER ADMITTED. The count reads the role, the offers, the HR
// register and the approved requisitions. A table that does not exist is read as empty, because that
// is what it holds. Any other failure leaves the count unknown, and an unknown count refuses the offer
// rather than guessing that a seat is free.
//
// SAVEPOINTS, THE DRIVER'S WAY. postgres-js remembers every statement of a transaction that failed and,
// when the callback finishes, rolls the whole transaction back and throws that error, even if the
// callback caught it. A read that may fail therefore runs inside drizzle's nested transaction
// (tx.transaction, the driver's savepoint), which is a scope of its own: its failure is rolled back to
// the savepoint and the transaction goes on.
//
// NO PERSON IS READ. The counts come from ids, statuses and dates (vacancy-register.ts).
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { offerState, type SeatCounts, type SeatOffer, type VacancyStatus, STATUS_LABEL } from './seats';
import {
  assessVacancy, holderFromRow, requisitionFromRow, roleFromRow, seatOffer, isMissingRelation,
  readRoleRegister, readSeatHolders, readLinkedRequisitions,
  roleRegisterQuery, seatHoldersQuery, requisitionsQuery,
  type HolderRow, type LinkedRequisition, type RegisterRole,
} from './vacancy-register';
import { SPEC_HOURS_PER_WEEK } from './internship-terms';
import { waitingPlace } from './waitlist';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── what an offer row means for a seat ───────────────────────────────────────────────────────────

const dateText = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  const s = String(v).trim();
  return s || null;
};
/** offer_letters.expiry_date is text: only an ISO date is read as a date, as vacancy-register.ts does. */
const isoDay = (v: unknown): string | null => {
  const s = dateText(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

/** An offer_letters row (drizzle's camelCase) as seats.ts reads one. Joining is not known from the letter. */
export function seatFromLetter(row: any): SeatOffer {
  return {
    id: String(row?.id || ''),
    status: row?.status == null ? null : String(row.status),
    expiresOn: isoDay(row?.expiryDate),
    signedAt: dateText(row?.signedAt),
    withdrawnAt: dateText(row?.withdrawnAt),
    declinedAt: dateText(row?.declinedAt),
    joinedAt: null,
    leftEarlyAt: null,
  };
}

/** Does this letter hold a seat today? A sent letter that has not expired, or a signed one. */
export function holdsSeat(o: SeatOffer | null, todayIso: string): boolean {
  if (!o) return false;
  const s = offerState(o, todayIso);
  return s === 'sent' || s === 'signed';
}

/**
 * Does writing `after` over `before` take a seat the letter did not hold? Pure.
 *
 * `before` is the letter as stored (null for a new one); `after` is what the write leaves. A withdrawn
 * or declined letter that a correction sends again is a new offer: the handler clears the withdrawal
 * or decline on the row, so `after` holds a seat and `before` did not.
 */
export function offerTakesSeat(before: SeatOffer | null, after: SeatOffer, todayIso: string): boolean {
  return !holdsSeat(before, todayIso) && holdsSeat(after, todayIso);
}

/** Is this letter signed? A signed letter reissued keeps its seat unless its holder left early. */
export function isSignedLetter(o: SeatOffer | null, todayIso: string): boolean {
  return !!o && offerState(o, todayIso) === 'signed';
}

// ── the decision ─────────────────────────────────────────────────────────────────────────────────

export type SeatDecision =
  | { ok: true; counts: SeatCounts; roleCounts: SeatCounts; status: VacancyStatus; joined: boolean }
  | { ok: false; reason: string; waitlist: boolean; counts: SeatCounts; roleCounts: SeatCounts; status: VacancyStatus };

/**
 * May this application be given a seat now? Pure.
 *
 * Every OTHER application's holding is counted for the decision (`counts`); this one's is left out,
 * because the question is whether a seat is free for it. An application whose holder has already
 * joined (and not left early) holds a seat as a joiner, so a letter written for it takes nothing new.
 *
 * `roleCounts` counts every holder, this application included: the role's seats as
 * /admin/recruitment/seats shows them, which is what a screen prints. The two differ only when this
 * application holds a seat.
 */
export function seatDecision(input: {
  role: RegisterRole;
  holders: HolderRow[];
  reqs: LinkedRequisition[];
  applicationId: string;
  todayIso: string;
}): SeatDecision {
  const ctx = { todayIso: input.todayIso, hoursRequired: SPEC_HOURS_PER_WEEK };
  const mine = input.holders.filter((h) => h.applicationId === input.applicationId);
  const others = input.holders.filter((h) => h.applicationId !== input.applicationId);
  const a = assessVacancy(input.role, others, input.reqs, ctx);
  const roleCounts = mine.length ? assessVacancy(input.role, input.holders, input.reqs, ctx).counts : a.counts;
  const joined = mine.some((h) => {
    const s = seatOffer(h, input.todayIso);
    return !!s.joinedAt && !s.leftEarlyAt;
  });
  if (joined) return { ok: true, counts: a.counts, roleCounts, status: a.status, joined: true };
  if (a.offer.ok) return { ok: true, counts: a.counts, roleCounts, status: a.status, joined: false };
  return { ok: false, reason: a.offer.reason || 'No seat is free.', waitlist: a.offer.waitlist, counts: a.counts, roleCounts, status: a.status };
}

/**
 * Why a seat was refused, in words that do not promise a waitlist. canReserve() recommends the
 * waitlist in its own reason; whether this page can offer one is said separately (waitlistHint).
 */
export function refusalReason(d: Extract<SeatDecision, { ok: false }>): string {
  return d.waitlist ? 'Every seat is held by a joiner or a live offer.' : d.reason;
}

/** The seats in one sentence, as the offer page and its messages say them. Pure. */
export function seatSentence(counts: SeatCounts): string {
  if (counts.total == null) return 'No approved seats are recorded for this role.';
  return counts.total + ' approved seat' + (counts.total === 1 ? '' : 's') + ': ' + counts.joined + ' joined, '
    + counts.reserved + ' held by a live offer, ' + (counts.available ?? 0) + ' free.'
    + (counts.overbooked ? ' More people hold seats than there are seats.' : '');
}

/** What the offer was going to be: a letter issued, or an offer extended before its letter. */
export type OfferVerb = 'issued' | 'extended';

/** The sentence a refused offer is answered with. Pure. */
export function refusalSentence(d: Extract<SeatDecision, { ok: false }>, verb: OfferVerb = 'issued'): string {
  return 'The offer was not ' + verb + ', and nothing was saved: ' + refusalReason(d) + ' ' + seatSentence(d.counts);
}

/**
 * What the handler adds to an offer made with the gate off that the gate would have refused. Pure.
 * The lead says which rule it broke: a vacancy that is not open, no approved seats, or every seat held.
 */
export function unenforcedSentence(d: Extract<SeatDecision, { ok: false }>, verb: OfferVerb = 'issued'): string {
  const lead = d.status !== 'open'
    ? 'This offer was ' + verb + ' while the vacancy is ' + STATUS_LABEL[d.status].toLowerCase() + '. ' + seatSentence(d.counts)
    : d.counts.total == null
      ? 'This offer was ' + verb + ' with no approved seats recorded for its role.'
      : 'This offer went beyond the seats. ' + seatSentence(d.counts);
  return lead + ' With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.';
}

/** The start of every refusal that comes from a count that could not be made. */
export const countFailed = (verb: OfferVerb = 'issued'): string =>
  'The seats could not be counted, so the offer was not ' + verb + ' and nothing was saved: ';

/**
 * What to add to a refusal about the waitlist: offered only when every seat is held, the application
 * is still open and the waitlist table exists. Reads one statement, and only in that case: whether this
 * application already has a waiting place on the role, so a candidate already waiting is not offered a
 * second place.
 */
export async function waitlistHint(d: SeatDecision | null, applicationOpen: boolean, roleId: string, applicationId: string): Promise<string> {
  if (!d || d.ok || !d.waitlist || !applicationOpen) return '';
  const place = await waitingPlace(roleId, applicationId);
  if (place === 'none') return ' You can put the candidate on the waitlist from this page.';
  if (place === 'waiting') return ' They are already on the waitlist for this role.';
  if (place === 'missing') return ' The waitlist is not set up on this database yet, so nobody can be put on it until an administrator presses Create module tables on /admin/setup.';
  return '';
}

/**
 * Does this application hold one of the role's seats, by the count itself? `roleCounts` counts its
 * holding and `counts` leaves it out, so they differ exactly when it holds one: a live or signed letter,
 * or a joiner still in post. A signed letter whose holder joined and left early holds nothing, unless it
 * was signed again after they left. Pure.
 */
export function applicationHoldsSeat(d: SeatDecision): boolean {
  return d.roleCounts.joined + d.roleCounts.reserved > d.counts.joined + d.counts.reserved;
}

// ── the reads ────────────────────────────────────────────────────────────────────────────────────

export interface SeatReading {
  /** False when the seats could not be counted. `decision` is then null, never a guess. */
  readable: boolean;
  reason: string | null;
  /** The application is for no role, so no seat applies to it. */
  noRole: boolean;
  /** The role named on the application no longer exists. */
  roleMissing: boolean;
  decision: SeatDecision | null;
  /** The HR register was read. False when it failed; see joinersAbsent. */
  joinersReadable: boolean;
  /** The HR register table does not exist, so nobody has a register row and the offers are the count. */
  joinersAbsent: boolean;
  requisitionsReadable: boolean;
  /** The requisitions table does not exist, so the seats are the number set on the role. */
  requisitionsAbsent: boolean;
  /**
   * Every part of the count was read or is known to be empty. False means people who joined without a
   * letter, or seats an approved requisition set, may be missing: the free seats may be too many, and
   * with the gate on the offer is refused.
   */
  countsExact: boolean;
  /** Why countsExact is false, in words. */
  inexactReason: string;
  /** This application's holder joined and then left early, so the seat they held came back. */
  ownLeftEarly: boolean;
  title: string;
}

const UNREAD_PARTS = { joinersReadable: false, joinersAbsent: false, requisitionsReadable: false, requisitionsAbsent: false, countsExact: false, inexactReason: '', ownLeftEarly: false };
const NO_PARTS = { joinersReadable: true, joinersAbsent: false, requisitionsReadable: true, requisitionsAbsent: false, countsExact: true, inexactReason: '', ownLeftEarly: false };

/** The seats for one application, read without a lock: for the offer page, the precheck and the gate-off note. */
export async function readOfferSeat(roleId: unknown, applicationId: string, todayIso: string): Promise<SeatReading> {
  const rid = String(roleId || '');
  if (!rid) return { ...NO_PARTS, title: '', readable: true, reason: null, noRole: true, roleMissing: false, decision: null };
  if (!UUID.test(rid)) return { ...UNREAD_PARTS, title: '', readable: false, reason: 'The role on this application is not a valid id.', noRole: false, roleMissing: false, decision: null };
  const role = await readRoleRegister(rid);
  if (!role.readable) return { ...UNREAD_PARTS, title: '', readable: false, reason: role.reason, noRole: false, roleMissing: false, decision: null };
  const r = role.rows[0];
  if (!r) return { ...NO_PARTS, title: '', readable: true, reason: null, noRole: false, roleMissing: true, decision: null };
  const holders = await readSeatHolders(rid);
  if (!holders.readable) return { ...UNREAD_PARTS, title: r.title, readable: false, reason: holders.reason, noRole: false, roleMissing: false, decision: null };
  const reqs = await readLinkedRequisitions(rid);
  const joinersAbsent = !holders.joinersReadable && !!holders.joinersAbsent;
  const requisitionsAbsent = !reqs.readable && !!reqs.tableMissing;
  const joinersKnown = holders.joinersReadable || joinersAbsent;
  const requisitionsKnown = reqs.readable || requisitionsAbsent;
  const inexactReason = !joinersKnown ? 'the employee register could not be read (' + String(holders.reason || 'unknown reason').slice(0, 160) + ').'
    : !requisitionsKnown ? 'the approved requisitions could not be read (' + String(reqs.reason || 'unknown reason').slice(0, 160) + ').'
    : '';
  const ownLeftEarly = holders.rows.some((h) => {
    if (h.applicationId !== applicationId) return false;
    const s = seatOffer(h, todayIso);
    return !!s.joinedAt && !!s.leftEarlyAt;
  });
  return {
    readable: true, reason: null, noRole: false, roleMissing: false, title: r.title,
    joinersReadable: holders.joinersReadable, joinersAbsent, requisitionsReadable: reqs.readable, requisitionsAbsent,
    countsExact: joinersKnown && requisitionsKnown, inexactReason, ownLeftEarly,
    decision: seatDecision({ role: r, holders: holders.rows, reqs: reqs.rows, applicationId, todayIso }),
  };
}

// ── the lock ─────────────────────────────────────────────────────────────────────────────────────

/** Thrown inside the transaction to roll it back. Never escapes this file. */
class SeatRefused extends Error {
  constructor(public decision: Extract<SeatDecision, { ok: false }> | null, public sentence: string) { super('seat-refused'); }
}

/**
 * Run one read inside a savepoint: drizzle's nested transaction, which postgres-js runs as a scope of
 * its own. A failure there is rolled back to the savepoint and reported, and the outer transaction is
 * untouched. The same statement on `tx` itself would be remembered by the driver and would roll the
 * whole transaction back when it ends, letter included, even though it was caught here.
 */
async function readInSavepoint(tx: any, statement: () => any): Promise<{ ok: true; rows: any[] } | { ok: false; missing: boolean; reason: string }> {
  try {
    const r = await tx.transaction((sp: any) => sp.execute(statement()));
    return { ok: true, rows: rowsOf(r) };
  } catch (e: any) {
    console.error('[recruitment/seat-guard] read under the lock', reasonOf(e));
    return { ok: false, missing: isMissingRelation(e), reason: reasonOf(e) };
  }
}

export type LockedWrite<T> =
  | { ok: true; value: T; decision: SeatDecision }
  | { ok: false; error: string; decision: Extract<SeatDecision, { ok: false }> | null };

/**
 * Count the seats and write the letter in ONE TRANSACTION, holding a row lock on the role.
 *
 * `write` gets the transaction and must do every write through it, so a refusal or a failure leaves
 * nothing behind. Returns ok:false with the sentence to show when the seat is refused or cannot be
 * counted; a failure of `write` itself is thrown to the caller, whose catch already reports it.
 */
export async function writeUnderSeatLock<T>(input: {
  roleId: string;
  applicationId: string;
  todayIso: string;
  /** A letter must not already exist for this application (a new letter, not a correction). */
  expectNoLetter: boolean;
  write: (tx: any) => Promise<T>;
  /** For the sentences only. */
  verb?: OfferVerb;
}): Promise<LockedWrite<T>> {
  if (!UUID.test(String(input.roleId || ''))) return { ok: false, error: 'The role on this application is not a valid id, so no seat could be reserved. Nothing was saved.', decision: null };
  // An object, not a `let`: the type checker does not see an assignment made inside the callback.
  const at = { phase: 'count' as 'count' | 'write' };
  try {
    const out = await db.transaction(async (tx: any) => {
      const locked = rowsOf(await tx.execute(sql`SELECT id FROM roles WHERE id = ${input.roleId}::uuid FOR UPDATE`));
      if (!locked.length) throw new SeatRefused(null, 'The role this application is for no longer exists, so there is no seat to reserve. Nothing was saved.');
      if (input.expectNoLetter) {
        const dup = rowsOf(await tx.execute(sql`SELECT id FROM offer_letters WHERE application_id = ${input.applicationId}::uuid LIMIT 1`));
        if (dup.length) throw new SeatRefused(null, 'An offer letter was written for this application a moment ago, so a second one was not. Reload the page to see it.');
      }
      const role = rowsOf(await tx.execute(roleRegisterQuery(input.roleId))).map(roleFromRow)[0];
      if (!role) throw new SeatRefused(null, 'The role this application is for could not be read, so no seat was reserved. Nothing was saved.');
      // The HR register: read with the offers inside a savepoint. No register table means no joiners,
      // so the offers alone are the count; any other failure leaves it unknown, and it is refused.
      const held = await readInSavepoint(tx, () => seatHoldersQuery(input.roleId, true));
      let holderRows: any[];
      if (held.ok) holderRows = held.rows;
      else if (held.missing) holderRows = rowsOf(await tx.execute(seatHoldersQuery(input.roleId, false)));
      else throw new SeatRefused(null, countFailed(input.verb) + 'the employee register could not be read (' + held.reason.slice(0, 160) + ').');
      // The requisitions: no table means none, so the seats are the number on the role. Any other
      // failure could hide an approval that set fewer seats, so it is refused too.
      const reqd = await readInSavepoint(tx, () => requisitionsQuery(input.roleId));
      let reqRows: any[];
      if (reqd.ok) reqRows = reqd.rows;
      else if (reqd.missing) reqRows = [];
      else throw new SeatRefused(null, countFailed(input.verb) + 'the approved requisitions could not be read (' + reqd.reason.slice(0, 160) + ').');
      const decision = seatDecision({
        role, holders: holderRows.map(holderFromRow), reqs: reqRows.map(requisitionFromRow),
        applicationId: input.applicationId, todayIso: input.todayIso,
      });
      if (!decision.ok) throw new SeatRefused(decision, refusalSentence(decision, input.verb));
      at.phase = 'write';
      const value = await input.write(tx);
      return { value, decision };
    });
    return { ok: true, value: out.value, decision: out.decision };
  } catch (e: any) {
    if (e instanceof SeatRefused) return { ok: false, error: e.sentence, decision: e.decision };
    if (at.phase === 'write') throw e;
    console.error('[recruitment/seat-guard] count under lock', reasonOf(e));
    return { ok: false, error: countFailed(input.verb) + reasonOf(e).slice(0, 200), decision: null };
  }
}

// ── before the offer handler writes ──────────────────────────────────────────────────────────────

export interface SeatPrecheck {
  /** This write makes the letter hold a seat it did not hold. */
  takesSeat: boolean;
  /** The site switch is on: the write goes through writeUnderSeatLock(). */
  enforced: boolean;
  /** Set when the gate is on and the seat is refused: the whole answer, and nothing is written. */
  refusal: string;
  /** Set when the gate is off and the offer goes beyond the seats: said beside the result. */
  note: string;
  roleId: string;
  /** What the count decided, when one was made; for the waitlist hint beside a refusal. */
  decision: SeatDecision | null;
  /** The site switch could not be read, so the gate was treated as on. */
  switchUnread: boolean;
}

export const NO_SEAT_CHECK: SeatPrecheck = Object.freeze({ takesSeat: false, enforced: false, refusal: '', note: '', roleId: '', decision: null, switchUnread: false });

/** The start of a refusal made because the switch could not be read. */
export const SWITCH_UNREAD = 'The seat gate' + String.fromCharCode(8217) + 's switch could not be read, so the offer was checked as if the gate were on. ';

/** What the audit row says about the gate: asked only when the write took a seat. */
export function seatGateAudit(c: SeatPrecheck): boolean | string {
  if (!c.takesSeat) return 'not asked';
  return c.switchUnread ? 'switch unread, enforced' : c.enforced;
}

/**
 * What the handler adds to an offer made with the gate off: whether it went beyond the seats, or that
 * nobody could tell because the count was not made, or not made in full. Pure.
 */
export function gateOffNote(seat: SeatReading, verb: OfferVerb = 'issued'): string {
  const ON = ' With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.';
  if (!seat.readable) return 'The seats could not be counted (' + String(seat.reason || 'unknown reason').slice(0, 200) + '), so nobody checked whether this offer went beyond them.' + ON;
  if (seat.roleMissing) return 'The role this application is for no longer exists, so no seat was checked.' + ON;
  const d = seat.decision;
  if (!d) return '';
  const partial = seat.countsExact ? '' : ' The count may also be incomplete: ' + seat.inexactReason;
  if (!d.ok) return unenforcedSentence(d, verb) + partial;
  if (!seat.countsExact) return 'A seat looked free, but the count may be incomplete: ' + seat.inexactReason + ON;
  return '';
}

/**
 * What the offer handler must do about seats before it writes a letter (or extends an offer). Reads
 * nothing when the write takes no seat or the application is for no role. With the gate on, a seat
 * that is refused here is refused before any account is made or anything is written; the write itself
 * then runs under the lock, which counts again. With the gate off, nothing is refused: the answer only
 * becomes a note.
 *
 * A SIGNED LETTER REISSUED keeps its seat, so it is not counted, unless its holder joined and left
 * early: their seat came back when they left, so a reissue is a new offer and goes through the count.
 * Telling the two apart needs one read; when that read fails, the reissue is counted, so the gate
 * refuses it rather than guessing.
 */
export async function seatPrecheck(input: {
  roleId: unknown;
  applicationId: string;
  before: SeatOffer | null;
  after: SeatOffer;
  todayIso: string;
  /** The seat gate's switch: on, off, or null when it could not be read (treated as on). */
  gateEnforced: () => Promise<boolean | null>;
  verb?: OfferVerb;
}): Promise<SeatPrecheck> {
  const roleId = String(input.roleId || '');
  const verb: OfferVerb = input.verb || 'issued';
  if (!roleId) return { ...NO_SEAT_CHECK, roleId };
  let takes = offerTakesSeat(input.before, input.after, input.todayIso);
  let seat: SeatReading | null = null;
  if (!takes && holdsSeat(input.after, input.todayIso) && isSignedLetter(input.before, input.todayIso)) {
    seat = await readOfferSeat(roleId, input.applicationId, input.todayIso);
    // Counted whenever it cannot be told that the holder is still in post: the seats unread, the holder
    // joined and left early, or the HR register unread (so leaving early cannot be ruled out).
    takes = !seat.readable || seat.ownLeftEarly || !(seat.joinersReadable || seat.joinersAbsent);
  }
  if (!takes) return { ...NO_SEAT_CHECK, roleId };
  const sw = await input.gateEnforced();
  const switchUnread = sw === null;
  if (!seat) seat = await readOfferSeat(roleId, input.applicationId, input.todayIso);
  const d = seat.decision;
  if (sw !== false) {
    const exact = seat.readable && !seat.roleMissing && seat.countsExact;
    const refusal = !seat.readable
      ? countFailed(verb) + String(seat.reason || 'unknown reason').slice(0, 200)
      : seat.roleMissing
        ? 'The role this application is for no longer exists, so there is no seat to reserve. Nothing was saved.'
        : !seat.countsExact
          ? countFailed(verb) + seat.inexactReason
          : d && !d.ok ? refusalSentence(d, verb) : '';
    // The decision goes back only when the count behind it is exact: a refusal for a count that could
    // not be made must not offer the waitlist, whose own check refuses that count too.
    return {
      takesSeat: true, enforced: true, refusal: refusal && switchUnread ? SWITCH_UNREAD + refusal : refusal,
      note: '', roleId, decision: exact ? d : null, switchUnread,
    };
  }
  return { takesSeat: true, enforced: false, refusal: '', note: gateOffNote(seat, verb), roleId, decision: d, switchUnread: false };
}

/** The status in words, for the panel. */
export const statusWords = (s: VacancyStatus): string => STATUS_LABEL[s];

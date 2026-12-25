// src/lib/recruitment/desk.ts — WHAT ONE PERSON MAY DO TO ONE VACANCY ON THE RECRUITMENT DESK.
//
// The desk is /admin/recruitment/seats/[id]. This file turns a submitted form into a vacancy action,
// runs it through the lifecycle in seats.ts, and says exactly what would be written: the new
// roles.job_status, the new roles.openings, and the event that records who did it and why. It writes
// nothing itself. The page writes the plan with applyVacancyChange() (store.ts), which commits the
// change and its event together.
//
// RULES IT ADDS TO THE LIFECYCLE:
//   - A change that makes a vacancy live (publish, resume, reopen, or a resize that reopens a filled
//     one) passes the publication gate when the site switch recruitmentPublicationGate is on. When the
//     switch is off, the blockers are carried into the event and shown, and nothing is refused.
//   - Seats that come from an approved requisition are changed on the requisition, never here: a
//     desk resize would otherwise be silently overruled by the requisition headcount.
//   - Resizing to zero is refused: stopping recruitment is a close, with a reason.
//   - An archived role is restored on the role editor first. Reopening it from here would skip the
//     step that took it off the site entirely.
//
// Pure: no database, no clock.
import { applyAction, jobStatusFor, STATUS_LABEL, type VacancyAction, type VacancyState, type VacancyStatus, type VacancyEvent, type SeatCounts } from './seats';
import type { VacancyAssessment } from './vacancy-register';

export type DeskIntent = VacancyAction['kind'];

export const DESK_INTENTS: readonly DeskIntent[] = Object.freeze(['publish', 'pause', 'resume', 'resize', 'close', 'reopen', 'hold', 'release-hold', 'new-cohort']);
export const isDeskIntent = (v: unknown): v is DeskIntent => (DESK_INTENTS as readonly string[]).includes(String(v));

export const INTENT_LABEL: Readonly<Record<DeskIntent, string>> = Object.freeze({
  publish: 'Publish',
  pause: 'Pause',
  resume: 'Resume',
  resize: 'Change the approved seats',
  close: 'Close',
  reopen: 'Reopen',
  hold: 'Put on compliance hold',
  'release-hold': 'Release the hold',
  'new-cohort': 'Add a cohort',
});

/** What each action asks for, so the page draws only the fields the handler reads. */
export const INTENT_FIELDS: Readonly<Record<DeskIntent, readonly ('reason' | 'seats' | 'approvedBy' | 'startsOn')[]>> = Object.freeze({
  publish: [],
  pause: ['reason'],
  resume: [],
  resize: ['seats', 'approvedBy', 'reason'],
  close: ['reason'],
  reopen: ['reason'],
  hold: ['reason'],
  'release-hold': ['reason'],
  'new-cohort': ['seats', 'startsOn', 'approvedBy', 'reason'],
});

/** The actions offered for a status. The handler still runs applyAction(); this only decides which forms are drawn. */
export function availableIntents(status: VacancyStatus, archived: boolean): DeskIntent[] {
  if (archived) return [];
  switch (status) {
    case 'held': return ['release-hold'];
    case 'draft': return ['publish', 'resize', 'new-cohort', 'hold', 'close'];
    case 'open': return ['pause', 'resize', 'new-cohort', 'hold', 'close'];
    case 'paused': return ['resume', 'resize', 'new-cohort', 'hold', 'close'];
    case 'filled': return ['reopen', 'resize', 'new-cohort', 'hold', 'close'];
    case 'closed': return ['reopen', 'resize', 'new-cohort'];
  }
}

const clean = (v: unknown, max = 1000): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A submitted form as one action. Field values are strings, as FormData gives them. */
export function parseDeskAction(intent: unknown, f: Record<string, unknown>): { ok: true; action: VacancyAction } | { ok: false; error: string } {
  if (!isDeskIntent(intent)) return { ok: false, error: 'That is not an action this desk takes.' };
  const reason = clean(f.reason);
  const approvedBy = clean(f.approvedBy, 200);
  const seatsText = clean(f.seats, 6);
  const seats = /^\d+$/.test(seatsText) ? Number(seatsText) : NaN;
  const needsReason = INTENT_FIELDS[intent].includes('reason');
  if (needsReason && reason.length < 5) return { ok: false, error: 'Give the reason, in a sentence. It is kept with your name.' };
  switch (intent) {
    case 'publish': return { ok: true, action: { kind: 'publish' } };
    case 'resume': return { ok: true, action: { kind: 'resume' } };
    case 'pause': case 'close': case 'reopen': case 'hold': case 'release-hold':
      return { ok: true, action: { kind: intent, reason } };
    case 'resize':
      if (!Number.isInteger(seats)) return { ok: false, error: 'Give the approved number of seats as a whole number.' };
      return { ok: true, action: { kind: 'resize', to: seats, reason, approvedBy } };
    case 'new-cohort': {
      if (!Number.isInteger(seats) || seats < 1) return { ok: false, error: 'A cohort needs at least one seat.' };
      const startsOn = clean(f.startsOn, 10);
      if (!ISO_DAY.test(startsOn) || Number.isNaN(Date.parse(startsOn))) return { ok: false, error: 'Give the date the cohort starts.' };
      return { ok: true, action: { kind: 'new-cohort', seats, startsOn, reason, approvedBy } };
    }
  }
}

export interface DeskPlan {
  next: VacancyState;
  event: VacancyEvent;
  set: { jobStatus?: string; openings?: number | null };
  /** Blockers the gate found on a change that makes the vacancy live, when the gate is not enforced. */
  unenforcedBlockers: string[];
}

/** Does this change make a vacancy live that was not? */
export const goesLive = (from: VacancyStatus, to: VacancyStatus): boolean => to === 'open' && from !== 'open';

/**
 * The whole decision for one action: refused with a sentence, or the exact writes. `assessment` is
 * the vacancy as the page measured it; `state` adds what only the events know (the status before a
 * hold, the cohort number).
 */
export function planDeskChange(input: {
  assessment: Pick<VacancyAssessment, 'counts' | 'seats' | 'gate' | 'role'>;
  state: VacancyState;
  action: VacancyAction;
  actor: { id: string; name: string; authorised: boolean };
  gateEnforced: boolean;
}): { ok: true; plan: DeskPlan } | { ok: false; reason: string } {
  const { assessment: a, state, action } = input;
  if (String(a.role.jobStatus || '').toUpperCase() === 'ARCHIVED') {
    return { ok: false, reason: 'This role is archived. Restore it on the role editor first (Set DRAFT); then it can be published from here.' };
  }
  if ((action.kind === 'resize' || action.kind === 'new-cohort') && a.seats.source === 'requisition') {
    return { ok: false, reason: 'These seats come from an approved requisition, so they are changed on the requisition. A change made here would be overruled by it.' };
  }
  if (action.kind === 'resize' && action.to === 0) {
    return { ok: false, reason: 'To stop recruiting, close the vacancy with a reason. The approved seats are never set to zero.' };
  }
  if (action.kind === 'resize' && action.to === state.headcount) {
    return { ok: false, reason: 'That is already the approved number of seats.' };
  }
  const counts: SeatCounts = a.counts;
  const res = applyAction(state, action, input.actor, counts);
  if (!res.ok) return { ok: false, reason: res.reason };
  const live = goesLive(state.status, res.next.status);
  if (live && !a.gate.publishable && input.gateEnforced) {
    return { ok: false, reason: 'The publication gate is on, and this vacancy does not pass it, so it stays ' + STATUS_LABEL[state.status].toLowerCase() + '. ' + a.gate.blockers.join(' ') };
  }
  const set: DeskPlan['set'] = {};
  if (res.next.status !== state.status) set.jobStatus = jobStatusFor(res.next.status);
  if (res.next.headcount !== state.headcount) set.openings = res.next.headcount;
  if (set.jobStatus === undefined && set.openings === undefined) {
    return { ok: false, reason: 'That changes nothing on this vacancy.' };
  }
  const unenforcedBlockers = live && !a.gate.publishable ? [...a.gate.blockers] : [];
  const event: VacancyEvent = unenforcedBlockers.length
    ? { ...res.event, reason: res.event.reason + ' [made live with ' + unenforcedBlockers.length + ' publication blocker(s) outstanding; the gate is not enforced]' }
    : res.event;
  return { ok: true, plan: { next: res.next, event, set, unenforcedBlockers } };
}

/** The lifecycle state of a vacancy: what the role says, plus what only the history knows. */
export function deskState(a: Pick<VacancyAssessment, 'status' | 'seats'>, history: { beforeHold: string | null; cohorts: number }): VacancyState {
  const known: VacancyStatus[] = ['draft', 'open', 'paused', 'filled', 'closed', 'held'];
  const beforeHold = known.includes(history.beforeHold as VacancyStatus) ? (history.beforeHold as VacancyStatus) : null;
  return {
    status: a.status,
    headcount: a.seats.total,
    beforeHold: a.status === 'held' ? beforeHold : null,
    cohort: 1 + Math.max(0, Math.floor(history.cohorts || 0)),
    cohortStartsOn: null,
  };
}

const CONFIRM_LABEL: Readonly<Record<string, string>> = Object.freeze({
  work: 'the work exists',
  supervision: 'a supervisor is assigned',
  budget: 'the budget is approved',
  compliance: 'the terms comply',
  'lawful-basis': 'unpaid placement is lawful here',
});

/** One history line's kind, in words. Unknown kinds are shown as stored, never hidden. */
export function eventLabel(kind: string): string {
  const k = String(kind || '');
  if (k.startsWith('confirmed:')) return 'Confirmed: ' + (CONFIRM_LABEL[k.slice(10)] || k.slice(10));
  if (k.startsWith('revoked:')) return 'Withdrew the confirmation: ' + (CONFIRM_LABEL[k.slice(8)] || k.slice(8));
  if (k === 'editor-status') return 'Status set on the role editor';
  if (k === 'created') return 'Written as a draft';
  if (k === 'auto-filled') return 'Filled on its own: every seat joined';
  if (k === 'auto-reopened') return 'Reopened on its own: an approved seat is empty again';
  if (isDeskIntent(k)) return INTENT_LABEL[k];
  return k;
}

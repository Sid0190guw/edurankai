// src/lib/task-time-request-rule.ts — ASKING FOR MORE TIME ON A TASK, AS RULES. No database, no clock.
//
// The person doing a task may ask for more time on it (Enterprise OS directive I.11.4: "employee requests
// for ... duration reassessment ... and extensions"): a longer time allowed, a later due date, or both,
// and always why. The person who assigned the task or the department lead decides (I.6.2: "extensions
// require approval from the appropriate authority"), and only an approval revises the time allowed or the
// due date (II.5: "an approved extension must establish a revised authorised duration or deadline").
// Asking is never held against anybody and nothing follows from it on its own (I.11.3); a decline says why.
//
// What a request may ask for, checked against what the task carries when it is asked:
//   a time allowed  only where a duration is set, and only more than it: this is a request for MORE time.
//                   A task with no set time has nothing to extend, and one with nothing set yet is for the
//                   person who assigned it to set. At most the longest time allowed (365 days).
//   a due date      only where one is set: later than it, not before today, and no more than
//                   ASK_DUE_MAX_DAYS after the later of the two.
//   a reason        always, five characters or more, as every reason about the time allowed is.
//
// Who may ask and who may decide, on which tasks, is decided in src/lib/employee-tasks.ts, inside the
// statements that write. This file is kept free of the database and of the clock (today is handed in), so
// a test can hold every rule here without a stand-in.
import {
  TIME_UNITS,
  TIME_REASON_MIN,
  MAX_ALLOWED_US,
  MAX_ALLOWED_DAYS,
  partsToUs,
  formatTimeAllowed,
  cleanTimeReason,
  type TimeUnitKey,
} from '@/lib/task-duration-rule';

/** The names the request forms' own fields carry. The duration parts use the time allowed's fields. */
export const ASK_FIELDS = {
  dueOn: 'ask_due_on',
  reason: 'ask_reason',
  requestId: 'request_id',
  note: 'decide_note',
} as const;

/** How far past the later of the current due date and today a due date may be asked for. */
export const ASK_DUE_MAX_DAYS = 365;

/** What the task carries when a request is asked, or when it is decided. */
export interface AskBaseline {
  us: number | null;
  exception: string | null;
  /** YYYY-MM-DD, or null when the task has no due date. */
  dueOn: string | null;
}

/** What a request asks for. At least one of us and dueOn. */
export interface TimeAsk {
  us: number | null;
  dueOn: string | null;
  reason: string;
}

export type AskResult = { ok: true; ask: TimeAsk } | { ok: false; error: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ZEROS = /^0+$/;

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];

const SAY_WHAT = 'Say what you need: a longer time allowed, a later due date, or both.';
const NOT_A_DATE = 'That due date is not a date. Pick one from the calendar.';
const SAY_WHY_MORE = 'Say why more time is needed, in a few words. The person who decides will read it.';
const NO_DURATION_TO_EXTEND = 'This task has no time allowed set yet, so there is none to extend. '
  + 'The person who assigned it sets it; you can still ask for a later due date.';
const NO_SET_TIME_TO_EXTEND = 'This task has no set time, so there is no time allowed to extend. '
  + 'You can still ask for a later due date.';
const NO_DUE_DATE = 'This task has no due date, so there is none to move.';
const TOO_LONG = 'A time allowed can be at most ' + MAX_ALLOWED_DAYS + ' days. Longer work is better split into several tasks.';
const DATE_PASSED = 'Ask for a date from today on.';
const SAY_WHY_DECLINE = 'Say why the request is declined, in a few words. The person who asked will read it.';

/** A YYYY-MM-DD that names a real calendar day, or null. */
export function isoDay(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!ISO_DAY.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}

/** A YYYY-MM-DD so many days later. The input must already be a valid day. */
export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A day in words: "5 January 2027". An empty string for anything that is not a day. */
export function dayWords(iso: string | null | undefined): string {
  const s = isoDay(iso);
  if (!s) return '';
  const d = new Date(s + 'T00:00:00Z');
  return d.getUTCDate() + ' ' + MONTH_NAMES[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

/** The latest due date a request may ask for: ASK_DUE_MAX_DAYS after the later of the due date and today. */
export function latestDueOn(baselineDueOn: string, todayIso: string | null): string {
  const today = isoDay(todayIso);
  const from = today && today > baselineDueOn ? today : baselineDueOn;
  return addDays(from, ASK_DUE_MAX_DAYS);
}

/**
 * Read a request from a submitted form, without judging it against the task: that needs what the task
 * carries, which the engine reads in the same request as the write. `get` returns a field's value, or ''.
 *
 * The duration parts are the time allowed's own fields. Parts left empty, or holding only zeros, ask for
 * no longer time allowed; anything else typed into them is read as the time allowed asked for, and is
 * refused as the time allowed's own form refuses it (whole numbers only, at most 365 days). An empty due
 * date asks for no later date.
 */
export function readTimeAskForm(get: (field: string) => string): AskResult {
  const parts: Partial<Record<TimeUnitKey, unknown>> = {};
  let typed = false;
  for (const unit of TIME_UNITS) {
    const raw = String(get(unit.field) ?? '').trim();
    parts[unit.key] = raw;
    if (raw !== '' && !ZEROS.test(raw)) typed = true;
  }
  let us: number | null = null;
  if (typed) {
    const p = partsToUs(parts);
    if (!p.ok) return { ok: false, error: p.error };
    us = p.us;
  }
  const dueRaw = String(get(ASK_FIELDS.dueOn) ?? '').trim();
  let dueOn: string | null = null;
  if (dueRaw !== '') {
    dueOn = isoDay(dueRaw);
    if (!dueOn) return { ok: false, error: NOT_A_DATE };
  }
  const reason = cleanTimeReason(get(ASK_FIELDS.reason));
  if (us === null && dueOn === null) return { ok: false, error: SAY_WHAT };
  if (reason.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_MORE };
  return { ok: true, ask: { us, dueOn, reason } };
}

/**
 * Judge a request against what the task carries now. The engine calls this with the values it read in
 * the same request as the write, and the write itself refuses to land if the task changed in between.
 * A request handed in by a caller other than the form is held to the same rules.
 */
export function checkTimeAsk(
  ask: { us?: unknown; dueOn?: unknown; reason?: unknown } | null | undefined,
  baseline: AskBaseline,
  todayIso: string,
): AskResult {
  if (!ask || typeof ask !== 'object') return { ok: false, error: SAY_WHAT };

  let us: number | null = null;
  if (ask.us !== null && ask.us !== undefined) {
    if (typeof ask.us !== 'number' || !Number.isSafeInteger(ask.us) || ask.us <= 0) {
      return { ok: false, error: 'Give the longer time allowed as a whole number of microseconds.' };
    }
    us = ask.us;
  }

  let dueOn: string | null = null;
  if (ask.dueOn !== null && ask.dueOn !== undefined && ask.dueOn !== '') {
    dueOn = isoDay(ask.dueOn);
    if (!dueOn) return { ok: false, error: NOT_A_DATE };
  }

  if (us === null && dueOn === null) return { ok: false, error: SAY_WHAT };

  if (us !== null) {
    if (baseline.us === null) return { ok: false, error: baseline.exception ? NO_SET_TIME_TO_EXTEND : NO_DURATION_TO_EXTEND };
    if (us > MAX_ALLOWED_US) return { ok: false, error: TOO_LONG };
    if (us <= baseline.us) {
      return { ok: false, error: 'Ask for more than the time allowed now, which is ' + formatTimeAllowed(baseline.us) + '.' };
    }
  }

  if (dueOn !== null) {
    const due = isoDay(baseline.dueOn);
    if (!due) return { ok: false, error: NO_DUE_DATE };
    if (!(dueOn > due)) return { ok: false, error: 'Ask for a date after the one it is due now, ' + dayWords(due) + '.' };
    const today = isoDay(todayIso);
    if (today && dueOn < today) return { ok: false, error: DATE_PASSED };
    const latest = latestDueOn(due, today);
    if (dueOn > latest) {
      return { ok: false, error: 'Ask for a date no later than ' + dayWords(latest) + '. Longer work is better split into several tasks.' };
    }
  }

  const reason = cleanTimeReason(ask.reason);
  if (reason.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_MORE };

  return { ok: true, ask: { us, dueOn, reason } };
}

/** Does the task still carry what the request was asked against? Every field must match, null included. */
export function baselineMatches(now: AskBaseline, from: AskBaseline): boolean {
  return now.us === from.us
    && (now.exception ?? null) === (from.exception ?? null)
    && (now.dueOn ?? null) === (from.dueOn ?? null);
}

/**
 * What a request asks for, in words, against what it was asked from: "5 hours instead of 3 hours" and
 * "due 10 January 2027 instead of 5 January 2027". One phrase per thing asked, in that order.
 */
export function askPhrases(asked: { us: number | null; dueOn: string | null }, from: AskBaseline): string[] {
  const out: string[] = [];
  if (asked.us !== null) {
    const was = formatTimeAllowed(from.us);
    out.push(formatTimeAllowed(asked.us) + (was ? ' instead of ' + was : ''));
  }
  if (asked.dueOn !== null) {
    const was = dayWords(from.dueOn);
    out.push('due ' + dayWords(asked.dueOn) + (was ? ' instead of ' + was : ''));
  }
  return out;
}

/** The phrases joined into one sentence's worth: "5 hours instead of 3 hours, and due 10 January 2027 ...". */
export function askWords(asked: { us: number | null; dueOn: string | null }, from: AskBaseline): string {
  return askPhrases(asked, from).join(', and ');
}

/**
 * A decider's note. Declining needs one, so the person who asked knows why; approving may carry one.
 * Trimmed, without NUL characters, at most 2,000 characters.
 */
export function checkDecisionNote(
  decision: 'approve' | 'decline',
  note: unknown,
): { ok: true; note: string | null } | { ok: false; error: string } {
  const n = cleanTimeReason(note);
  if (decision === 'decline' && n.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_DECLINE };
  return { ok: true, note: n || null };
}

/** The reason an approval writes into the record of the time allowed, which everyone on the task can read. */
export const APPROVED_CHANGE_REASON = 'A request for more time was approved.';

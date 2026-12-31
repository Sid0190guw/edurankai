// src/lib/task-duration-rule.ts — THE TIME ALLOWED FOR A TASK, AS NUMBERS AND AS WORDS. No database.
//
// The owner's report of 2026-12-30 said the task-wise durations had not been built, and they had not: a
// task carried a calendar due date and a priority, and nothing said how long the work was expected to
// take. The Enterprise OS directive asks for exactly that (I.4): every executable task carries an
// authorised duration or an explicitly approved exception; the issuer can give it as finely as "1 day,
// 3 hours, 15 minutes, 2 seconds and 250 microseconds"; and it is kept apart from the calendar deadline,
// because a task with three hours of work in it can be due in two days. Durations are stored as whole
// microseconds (I.3.3, II.4.2, II.4.3): an integer, so nothing is lost to floating point.
//
// What this file decides, and nothing else:
//   - how the form's parts (days, hours, minutes, seconds, milliseconds, microseconds) become one whole
//     number of microseconds, and what is refused: a part that is not a whole number, nothing at all,
//     and more than MAX_ALLOWED_DAYS;
//   - how a whole number of microseconds is written back in words;
//   - what "No set time" needs: a reason of at least TIME_REASON_MIN characters;
//   - when a change needs a stated reason (it changes something already set), and when nothing changed.
//
// Who may set it, and on which tasks, is decided in src/lib/employee-tasks.ts, inside the statement that
// writes it. This file is kept free of the database so a test can hold every rule here without a stand-in.

export const US_PER_MS = 1_000;
export const US_PER_SECOND = 1_000_000;
export const US_PER_MINUTE = 60 * US_PER_SECOND;
export const US_PER_HOUR = 60 * US_PER_MINUTE;
export const US_PER_DAY = 24 * US_PER_HOUR;

/**
 * The longest time allowed a task may carry. A year of working time is already far past anything one
 * task should hold; longer work is a project of several tasks. It also keeps every stored value well
 * inside the range a JavaScript number holds exactly (2^53 microseconds is about 285 years).
 */
export const MAX_ALLOWED_DAYS = 365;
export const MAX_ALLOWED_US = MAX_ALLOWED_DAYS * US_PER_DAY;

/** The shortest reason accepted, for "No set time" and for a change. The same as a blocked or cancelled task's. */
export const TIME_REASON_MIN = 5;
export const TIME_REASON_MAX = 2000;

/** The names the form fields carry. One place, so the pages and the reader cannot disagree. */
export const TIME_FIELDS = {
  mode: 'time_mode',
  exception: 'time_exception',
  reason: 'time_reason',
} as const;

export type TimeUnitKey = 'days' | 'hours' | 'minutes' | 'seconds' | 'milliseconds' | 'microseconds';

export interface TimeUnit {
  key: TimeUnitKey;
  /** The form field this part is read from. */
  field: string;
  one: string;
  many: string;
  us: number;
}

/** Largest first. The first three are what most tasks need; the rest are the finer precision. */
export const TIME_UNITS: readonly TimeUnit[] = Object.freeze([
  { key: 'days', field: 'time_days', one: 'day', many: 'days', us: US_PER_DAY },
  { key: 'hours', field: 'time_hours', one: 'hour', many: 'hours', us: US_PER_HOUR },
  { key: 'minutes', field: 'time_minutes', one: 'minute', many: 'minutes', us: US_PER_MINUTE },
  { key: 'seconds', field: 'time_seconds', one: 'second', many: 'seconds', us: US_PER_SECOND },
  { key: 'milliseconds', field: 'time_ms', one: 'millisecond', many: 'milliseconds', us: US_PER_MS },
  { key: 'microseconds', field: 'time_us', one: 'microsecond', many: 'microseconds', us: 1 },
]);

export type TimeParts = { [K in TimeUnitKey]: number };

/** What a task's time allowed is set to: a duration, or no set time with the reason why. */
export type TimeChoice =
  | { kind: 'duration'; us: number }
  | { kind: 'exception'; reason: string };

/** What a task carries now. Both null: nothing has been set yet. */
export interface CurrentTime {
  us: number | null;
  exception: string | null;
}

export type TimeResult = { ok: true; choice: TimeChoice } | { ok: false; error: string };

const WHOLE = /^\d+$/;
const NUL = String.fromCharCode(0);

const SAY_HOW_LONG = 'Give the time allowed, for example 3 hours, or choose No set time and say why.';
const WHOLE_NUMBERS = 'Give each part of the time allowed as a whole number: 1 hour and 30 minutes, not 1.5 hours.';
const TOO_LONG = 'The time allowed can be at most ' + MAX_ALLOWED_DAYS + ' days. Longer work is better split into several tasks.';
const SAY_WHY_NONE = 'Say why this task has no set time, in a few words. The person doing it will read it.';
const SAY_WHY_CHANGE = 'Say why the time allowed is changing. The person doing the work will see it next to the new time.';

/**
 * A reason as stored: trimmed, without NUL characters (which a Postgres text value refuses), and no
 * longer than TIME_REASON_MAX.
 */
export function cleanTimeReason(v: unknown): string {
  return String(v ?? '').split(NUL).join('').trim().slice(0, TIME_REASON_MAX);
}

/**
 * The form's parts as one whole number of microseconds.
 *
 * Every part is optional and an empty part is zero. A part that is anything but digits is refused, so
 * "1.5" hours and "-2" minutes are refused rather than read as something else. The sum is made with
 * BigInt, so a part typed with forty digits is refused as too long instead of losing precision.
 */
export function partsToUs(parts: Partial<Record<TimeUnitKey, unknown>>): { ok: true; us: number } | { ok: false; error: string } {
  let total = BigInt(0);
  for (const unit of TIME_UNITS) {
    const raw = String(parts[unit.key] ?? '').trim();
    if (raw === '') continue;
    if (!WHOLE.test(raw)) return { ok: false, error: WHOLE_NUMBERS };
    // Longer than any value that could fit is refused before it is multiplied out.
    if (raw.replace(/^0+/, '').length > 16) return { ok: false, error: TOO_LONG };
    total += BigInt(raw) * BigInt(unit.us);
  }
  if (total === BigInt(0)) return { ok: false, error: SAY_HOW_LONG };
  if (total > BigInt(MAX_ALLOWED_US)) return { ok: false, error: TOO_LONG };
  return { ok: true, us: Number(total) };
}

/** A whole number of microseconds split into days, hours, minutes, seconds, milliseconds and microseconds. */
export function usToParts(us: number): TimeParts {
  let rest = Math.max(0, Math.floor(Number(us) || 0));
  const out = { days: 0, hours: 0, minutes: 0, seconds: 0, milliseconds: 0, microseconds: 0 } as TimeParts;
  for (const unit of TIME_UNITS) {
    out[unit.key] = Math.floor(rest / unit.us);
    rest -= out[unit.key] * unit.us;
  }
  return out;
}

/**
 * The time allowed in words: "3 hours", "1 hour and 30 minutes", "1 day, 3 hours, 15 minutes, 2 seconds
 * and 250 microseconds". An empty string for anything that is not a positive whole number.
 */
export function formatTimeAllowed(us: number | null | undefined): string {
  const n = Number(us);
  if (!Number.isSafeInteger(n) || n <= 0) return '';
  const parts = usToParts(n);
  const words: string[] = [];
  for (const unit of TIME_UNITS) {
    const v = parts[unit.key];
    if (v > 0) words.push(v + ' ' + (v === 1 ? unit.one : unit.many));
  }
  if (words.length <= 1) return words.join('');
  return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
}

/**
 * A stored BIGINT as a number. postgres-js hands an int8 back as a string, PGlite and a stand-in may hand
 * back a number or a bigint; all three are read the same way. Null for anything that is not a positive
 * whole number a JavaScript number holds exactly.
 */
export function parseStoredUs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  let n: number;
  if (typeof v === 'bigint') {
    if (v <= BigInt(0) || v > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    n = Number(v);
  } else {
    const s = String(v).trim();
    if (!WHOLE.test(s)) return null;
    n = Number(s);
  }
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Read a time choice from a submitted form. `get` returns a field's value, or '' when it is absent.
 *
 * time_mode 'none' means No set time, and then only the reason is read. Anything else means a duration,
 * and then only the parts are read: a reason typed into the other box is not saved by accident.
 */
export function readTimeChoice(get: (field: string) => string): TimeResult {
  const mode = String(get(TIME_FIELDS.mode) || '').trim().toLowerCase();
  if (mode === 'none') {
    const reason = cleanTimeReason(get(TIME_FIELDS.exception));
    if (reason.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_NONE };
    return { ok: true, choice: { kind: 'exception', reason } };
  }
  const parts: Partial<Record<TimeUnitKey, unknown>> = {};
  for (const unit of TIME_UNITS) parts[unit.key] = get(unit.field);
  const r = partsToUs(parts);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, choice: { kind: 'duration', us: r.us } };
}

/**
 * The same checks for a choice that did not come from a form: a whole number of microseconds within the
 * bounds, or a reason long enough. Writers call this, so a caller cannot hand them something the form
 * would have refused.
 */
export function checkTimeChoice(choice: TimeChoice | null | undefined): TimeResult {
  if (!choice || typeof choice !== 'object') return { ok: false, error: SAY_HOW_LONG };
  if (choice.kind === 'exception') {
    const reason = cleanTimeReason(choice.reason);
    if (reason.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_NONE };
    return { ok: true, choice: { kind: 'exception', reason } };
  }
  if (choice.kind === 'duration') {
    const us = choice.us;
    if (typeof us !== 'number' || !Number.isSafeInteger(us) || us <= 0) return { ok: false, error: SAY_HOW_LONG };
    if (us > MAX_ALLOWED_US) return { ok: false, error: TOO_LONG };
    return { ok: true, choice: { kind: 'duration', us } };
  }
  return { ok: false, error: SAY_HOW_LONG };
}

/** Whether a choice would leave the task exactly as it is. */
export function sameTime(current: CurrentTime, next: TimeChoice): boolean {
  if (next.kind === 'duration') return current.us === next.us && !current.exception;
  return current.us === null && cleanTimeReason(current.exception) === cleanTimeReason(next.reason);
}

/** Whether something is already set, so that changing it needs a stated reason. */
export function timeIsSet(current: CurrentTime): boolean {
  return current.us !== null || !!cleanTimeReason(current.exception);
}

/**
 * The refusal for a change that gives no reason, or null when none is needed or one was given. The first
 * time allowed on a task needs no reason: it is the allocation, not a change to one.
 */
export function changeReasonError(current: CurrentTime, reason: unknown): string | null {
  if (!timeIsSet(current)) return null;
  return cleanTimeReason(reason).length < TIME_REASON_MIN ? SAY_WHY_CHANGE : null;
}

/** What a time form shows: what was typed, echoed back after a refusal, or the current setting. */
export interface TimeFormValues {
  mode: 'set' | 'none';
  parts: { [K in TimeUnitKey]: string };
  exception: string;
  reason: string;
}

export function emptyTimeValues(): TimeFormValues {
  return {
    mode: 'set',
    parts: { days: '', hours: '', minutes: '', seconds: '', milliseconds: '', microseconds: '' },
    exception: '',
    reason: '',
  };
}

/** What was submitted, for showing the form again after a refusal. Nothing is parsed or judged here. */
export function timeFormValues(get: (field: string) => string): TimeFormValues {
  const v = emptyTimeValues();
  v.mode = String(get(TIME_FIELDS.mode) || '').trim().toLowerCase() === 'none' ? 'none' : 'set';
  for (const unit of TIME_UNITS) v.parts[unit.key] = String(get(unit.field) || '').trim().slice(0, 20);
  v.exception = cleanTimeReason(get(TIME_FIELDS.exception));
  v.reason = cleanTimeReason(get(TIME_FIELDS.reason));
  return v;
}

/** The form filled in with what a task carries now, so a change starts from the current value. */
export function timeValuesFrom(current: CurrentTime): TimeFormValues {
  const v = emptyTimeValues();
  if (current.us !== null && current.us > 0) {
    const p = usToParts(current.us);
    for (const unit of TIME_UNITS) v.parts[unit.key] = p[unit.key] > 0 ? String(p[unit.key]) : '';
    return v;
  }
  if (cleanTimeReason(current.exception)) {
    v.mode = 'none';
    v.exception = cleanTimeReason(current.exception);
  }
  return v;
}

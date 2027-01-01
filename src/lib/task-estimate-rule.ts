// src/lib/task-estimate-rule.ts — A SUGGESTED TIME FROM FINISHED WORK, AS RULES. No database.
//
// The Enterprise OS directive asks for "a duration estimation engine using historical accepted task data"
// (I.11.1), lets authorised leaders "override suggested durations with recorded justification" (I.11.2), and
// lists "historical duration recommendations" among the steps of every duration (III.5.3). Until now the
// person handing out work typed a time allowed with nothing to go on. This is the first method: it looks at
// how long finished work actually took, and says so.
//
// METHOD finished-work-v1 (ESTIMATE_METHOD; every suggestion is recorded with the method that made it, so a
// later method can sit beside this one without rewriting what was suggested before):
//   - the tasks: approved or completed, whose assignee is in the same department as the person the work is
//     for, finished in the last HISTORY_DAYS days, among the tasks the person setting the time can already
//     see, with time recorded on them (stopped entries that were not voided). The HISTORY_LIMIT most recent;
//   - at least MIN_HISTORY_TASKS of them, or there is no suggestion;
//   - the suggested time is the middle one (the median of each task's total recorded time), and the range is
//     from the 10th to the 90th percentile: "most of them took from A to B";
//   - each is rounded so a person can type it: to 5 minutes under an hour, to 15 minutes under a day, to the
//     hour beyond. The range is widened, never narrowed, by rounding.
// It knows nothing about the task itself: not its size, its dependencies or who is free. The screens say so.
// Those inputs (complexity, dependencies, resource availability, organisational standards) have no fields
// anywhere in this codebase yet; they are listed as remaining work rather than guessed at.
//
// THE OVERRIDE (I.11.2). The suggestion is filled in when nothing is set yet. A first time allowed inside the
// range needs nothing more. One outside it needs a reason, stored with the setting as its justification. A
// CHANGE to a time already set already needs a stated reason (src/lib/task-duration-rule.ts), and that reason
// is its justification; No set time needs its own reason. Nothing here compares a person with anybody or
// follows from a time being outside the range on its own (I.11.3): the reason is recorded and shown.
//
// Which tasks are read, who may see a suggestion and when one is recorded are decided in
// src/lib/employee-tasks.ts, inside the statement that reads the history. This file is free of the database so
// a test can hold every rule here without a stand-in.
import {
  MAX_ALLOWED_US,
  TIME_REASON_MIN,
  TIME_UNITS,
  US_PER_DAY,
  US_PER_HOUR,
  US_PER_MINUTE,
  cleanTimeReason,
  formatTimeAllowed,
  parseStoredUs,
  timeIsSet,
  timeValuesFrom,
  type CurrentTime,
  type TimeChoice,
  type TimeFormValues,
} from '@/lib/task-duration-rule';

/** The names of the two form fields this adds: the reason for a time outside the range, and the Suggest button. */
export const ESTIMATE_FIELDS = {
  override: 'time_override',
  suggest: 'time_suggest',
} as const;

/** The method every suggestion here is made by, recorded with each one. A new method gets a new name. */
export const ESTIMATE_METHOD = 'finished-work-v1';

/** How far back finished work is read. */
export const HISTORY_DAYS = 365;

/** The most finished tasks one suggestion is worked out from: the most recent. */
export const HISTORY_LIMIT = 500;

/** Fewer finished tasks than this and there is no suggestion: a median of two is an anecdote. */
export const MIN_HISTORY_TASKS = 5;

/** The shortest time ever suggested, and the smallest step a suggestion is rounded to. */
export const MIN_SUGGESTED_US = 5 * US_PER_MINUTE;

/** What a suggestion says: the suggested time, the range most of the history fell in, and how many tasks. */
export interface TimeSuggestion {
  us: number;
  lowUs: number;
  highUs: number;
  tasks: number;
}

/** What the history read came to. */
export type SuggestionBuild =
  | { kind: 'ok'; suggestion: TimeSuggestion }
  | { kind: 'too-few'; tasks: number }
  | { kind: 'unreadable' };

/** Why there is no suggestion, as the engine reports it. */
export type NoSuggestionReason =
  | 'too-few'
  | 'no-department'
  | 'not-visible'
  | 'not-available'
  | 'not-set-up'
  | 'no-viewer'
  | 'lookup-failed';

/** The step a time of this length is rounded to: 5 minutes under an hour, 15 under a day, the hour beyond. */
export function stepUs(us: number): number {
  if (us < US_PER_HOUR) return MIN_SUGGESTED_US;
  if (us < US_PER_DAY) return 15 * US_PER_MINUTE;
  return US_PER_HOUR;
}

/** Within the bounds a time allowed may take, and never shorter than the smallest step. */
function clampUs(us: number): number {
  return Math.min(MAX_ALLOWED_US, Math.max(MIN_SUGGESTED_US, us));
}

/** A whole number of microseconds rounded to its step: to the nearest, down, or up. */
export function roundToStep(us: number, how: 'nearest' | 'down' | 'up'): number {
  const n = Math.max(0, Math.floor(Number(us) || 0));
  const step = stepUs(n);
  const k = n / step;
  const m = how === 'down' ? Math.floor(k) : how === 'up' ? Math.ceil(k) : Math.round(k);
  return clampUs(m * step);
}

/**
 * A count as the database returned it: a whole number of at least zero, as a number, a bigint or a string of
 * digits. Null for anything else, a missing count included: no count is not a count of none.
 */
function readCount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v === 'bigint') return v >= BigInt(0) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : null;
  if (typeof v !== 'string' || !/^\d+$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * The suggestion from what the history read returned: the count, and the 10th, 50th and 90th percentiles of
 * each finished task's total recorded time, as the database rounded them to whole microseconds. A count below
 * MIN_HISTORY_TASKS is too few; anything that is not a whole positive number, or percentiles out of order, is
 * unreadable rather than guessed at.
 */
export function buildSuggestion(input: { tasks: unknown; p10: unknown; p50: unknown; p90: unknown }): SuggestionBuild {
  const tasks = readCount(input.tasks);
  if (tasks === null) return { kind: 'unreadable' };
  if (tasks < MIN_HISTORY_TASKS) return { kind: 'too-few', tasks };
  const p10 = parseStoredUs(input.p10);
  const p50 = parseStoredUs(input.p50);
  const p90 = parseStoredUs(input.p90);
  if (p10 === null || p50 === null || p90 === null || p10 > p50 || p50 > p90) return { kind: 'unreadable' };
  const us = roundToStep(p50, 'nearest');
  const lowUs = Math.min(roundToStep(p10, 'down'), us);
  const highUs = Math.max(roundToStep(p90, 'up'), us);
  return { kind: 'ok', suggestion: { us, lowUs, highUs, tasks } };
}

/** Whether a time allowed is within the range the suggestion gives, both ends included. */
export function inSuggestedRange(us: number, s: TimeSuggestion): boolean {
  return us >= s.lowUs && us <= s.highUs;
}

/**
 * Whether this setting needs a reason for leaving the suggestion: it is the first time allowed on the task
 * (a change already needs one), it is a duration (No set time already needs one), there is a suggestion, and
 * the duration is outside its range.
 */
export function needsOverrideReason(current: CurrentTime, choice: TimeChoice, s: TimeSuggestion | null | undefined): boolean {
  if (!s || !choice || choice.kind !== 'duration') return false;
  if (timeIsSet(current)) return false;
  return !inSuggestedRange(choice.us, s);
}

/** The words a range is said in: "from 2 hours to 5 hours", or "3 hours" when both ends are the same. */
export function rangeWords(s: TimeSuggestion): string {
  if (s.lowUs === s.highUs) return formatTimeAllowed(s.lowUs);
  return 'from ' + formatTimeAllowed(s.lowUs) + ' to ' + formatTimeAllowed(s.highUs);
}

/** The refusal for a first time outside the range with no reason, naming the range and the time chosen. */
export function overrideRefusal(s: TimeSuggestion, chosenUs: number): string {
  return 'Most tasks in that department that were approved or completed in the last year took '
    + rangeWords(s) + ', so ' + formatTimeAllowed(s.us) + ' is suggested. Say why '
    + formatTimeAllowed(chosenUs) + ' is right for this one, or choose a time in that range.';
}

/** The refusal for this setting, or null when it needs no reason or has one long enough. */
export function overrideReasonError(
  current: CurrentTime,
  choice: TimeChoice,
  s: TimeSuggestion | null | undefined,
  reason: unknown,
): string | null {
  if (!s || !needsOverrideReason(current, choice, s) || choice.kind !== 'duration') return null;
  return cleanTimeReason(reason).length < TIME_REASON_MIN ? overrideRefusal(s, choice.us) : null;
}

/**
 * The reason to store with the setting: the cleaned reason when the setting needed one, and nothing
 * otherwise, so a reason typed for a time that turned out to be inside the range is not saved by accident.
 */
export function storedOverrideReason(
  current: CurrentTime,
  choice: TimeChoice,
  s: TimeSuggestion | null | undefined,
  reason: unknown,
): string | null {
  if (!needsOverrideReason(current, choice, s)) return null;
  const r = cleanTimeReason(reason);
  return r.length >= TIME_REASON_MIN ? r : null;
}

/** The department as a sentence names it. */
function departmentWords(name: string | null | undefined): string {
  const n = String(name ?? '').trim();
  return n || "this person's department";
}

/** "Suggested: 3 hours" */
export function suggestionHeadline(s: TimeSuggestion): string {
  return 'Suggested: ' + formatTimeAllowed(s.us);
}

/** Where the suggestion comes from, in one paragraph, including what it does not know. */
export function suggestionBasis(s: TimeSuggestion, departmentName: string | null | undefined): string {
  return 'Worked out from the time recorded on ' + s.tasks + ' tasks in ' + departmentWords(departmentName)
    + ' that were approved or completed in the last year, among the tasks you can see. Most of them took '
    + rangeWords(s) + '. It does not know how big this task is; you do.';
}

/** The rule the reason box is there for. */
export function suggestionRangeRule(s: TimeSuggestion): string {
  if (s.lowUs === s.highUs) return 'A time other than ' + formatTimeAllowed(s.lowUs) + ' needs a reason.';
  return 'A time shorter than ' + formatTimeAllowed(s.lowUs) + ' or longer than ' + formatTimeAllowed(s.highUs)
    + ' needs a reason.';
}

/** Why there is no suggestion, for the person setting the time. */
export function noSuggestionWords(
  reason: NoSuggestionReason,
  tasks: number | null | undefined,
  departmentName: string | null | undefined,
): string {
  if (reason === 'too-few') {
    const n = Math.max(0, Math.floor(Number(tasks) || 0));
    const there = n === 0 ? 'there are none yet' : n === 1 ? 'there is 1' : 'there are ' + n;
    return 'No suggestion yet. One needs at least ' + MIN_HISTORY_TASKS + ' tasks in ' + departmentWords(departmentName)
      + ' that were approved or completed in the last year with time recorded on them, among the tasks you can see, and '
      + there + '.';
  }
  if (reason === 'no-department') {
    return 'No suggestion: this person has no department on record, so there is no finished work to compare with.';
  }
  if (reason === 'not-set-up') return 'A suggested time from finished work is not switched on yet.';
  if (reason === 'not-available') return 'There is no suggestion for somebody you cannot assign work to.';
  if (reason === 'not-visible') return 'That task is not available.';
  if (reason === 'no-viewer') return 'Please sign in again to see a suggested time.';
  return 'A suggested time could not be worked out just now. You can still set the time yourself.';
}

/** What a setting's record says about the suggestion it was made with. Empty when it was made with none. */
export function recordedSuggestionWords(r: {
  suggestedUs: number | null;
  lowUs: number | null;
  highUs: number | null;
  tasks: number | null;
}): string {
  if (!r.suggestedUs || !r.lowUs || !r.highUs || !r.tasks) return '';
  const s: TimeSuggestion = { us: r.suggestedUs, lowUs: r.lowUs, highUs: r.highUs, tasks: r.tasks };
  return 'Suggested at the time: ' + formatTimeAllowed(s.us) + ', from ' + s.tasks
    + ' approved or completed tasks, most of which took ' + rangeWords(s) + '.';
}

/** The reason box's value as submitted, cleaned the way every reason here is. */
export function readOverrideReason(get: (field: string) => string): string {
  return cleanTimeReason(get(ESTIMATE_FIELDS.override));
}

/** Whether the form was sent with the Suggest button rather than the one that saves. */
export function wantsSuggestion(get: (field: string) => string): boolean {
  return String(get(ESTIMATE_FIELDS.suggest) || '').trim() === '1';
}

/**
 * The time form with the suggestion filled in, but only where nothing was typed: a duration with every part
 * empty. Anything typed, and No set time, is left exactly as it was.
 */
export function prefillWithSuggestion(values: TimeFormValues, s: TimeSuggestion | null | undefined): TimeFormValues {
  if (!s || values.mode !== 'set') return values;
  if (TIME_UNITS.some((u) => String(values.parts[u.key] || '').trim() !== '')) return values;
  const filled = timeValuesFrom({ us: s.us, exception: null });
  return { ...values, parts: filled.parts };
}

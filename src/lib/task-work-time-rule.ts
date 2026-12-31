// src/lib/task-work-time-rule.ts — THE TIME WORKED ON A TASK, AS RULES. No database, and no clock of its own.
//
// The people doing a task record the time they spend on it themselves (Enterprise OS directive I.5: a ledger
// of "actual recorded execution time", kept apart from attendance and from verified contribution; I.6:
// "maintain separate actual working-time records"). There are two ways, and both are the person's own act:
//
//   a timer      started and stopped by the person on the task's page. Both ends are the database's clock,
//                never the browser's (I.3: "do not rely on client-side clocks"), so all this file does with
//                one is word it.
//   by hand      a day, a start time and an end time, in India time, for work done away from the page. The end
//                comes after the start on the same day, nothing ends later than now, and nothing starts before
//                the day the task was created. An entry made this way says so, and says when it was entered.
//
// Nothing is recorded by being signed in, having a page open, moving a mouse or pressing keys (I.5): time is
// only ever what the person recorded. A mistake is voided with a reason and stays in the record, struck
// through (I.14: corrections are adjustments, never silent alterations); nothing is edited or deleted.
//
// THE TIME LEFT is the time allowed less the time recorded. Nothing follows from it on its own (I.11.3): more
// recorded than allowed is said as a fact, in plain words, and the person doing the work may ask for more time.
//
// Who may record, on which tasks, when, and what counts as overlapping are decided in src/lib/employee-tasks.ts,
// inside the statements that write. Today and the time now are handed in, so a test holds every rule here
// without a stand-in for the clock.
import { TIME_REASON_MIN, US_PER_MINUTE, cleanTimeReason, formatTimeAllowed } from '@/lib/task-duration-rule';
import { dayWords, isoDay } from '@/lib/task-time-request-rule';

/** The names the time-worked forms' fields carry. */
export const WORK_FIELDS = {
  day: 'work_day',
  from: 'work_from',
  to: 'work_to',
  note: 'work_note',
  entryId: 'entry_id',
  voidReason: 'void_reason',
} as const;

/** The zone a time typed by hand is read in, and every time on these screens is shown in. */
export const WORK_TIME_ZONE = 'Asia/Kolkata';

/** Its offset from UTC. India keeps no daylight saving time, so the offset is the same every day of the year. */
export const WORK_ZONE_OFFSET = '+05:30';

/** How an entry was made: a timer started and stopped on the page, or a span typed in by hand. */
export type WorkSource = 'timer' | 'hand';

/** A hand entry as the form gave it, read but not yet judged. */
export interface HandEntryInput {
  day: string;
  from: string;
  to: string;
  note: string;
}

/** A hand entry that passed every rule here: the instants to store, and how long it is. */
export interface HandSpan {
  day: string;
  from: string;
  to: string;
  /** ISO 8601 with the India offset, as Postgres reads a timestamptz. */
  startIso: string;
  endIso: string;
  /** Whole microseconds, always a whole number of minutes. */
  us: number;
  /** The person's own note, cleaned, or null. */
  note: string | null;
}

export type HandEntryRead = { ok: true; entry: HandEntryInput } | { ok: false; error: string };
export type HandEntryCheck = { ok: true; span: HandSpan } | { ok: false; error: string };

/** What the time allowed leaves once the time recorded is taken from it. */
export type TimeLeft =
  | { kind: 'left'; us: number }
  | { kind: 'used'; us: number }
  | { kind: 'over'; us: number };

const HOUR_MINUTE = /^([01]\d|2[0-3]):([0-5]\d)(:00)?$/;

const NOT_A_DAY = 'Pick the day the work was done from the calendar.';
const NOT_A_TIME = 'Give the start and the end as times of day, such as 09:30 and 11:00.';
const END_AFTER_START = 'The end has to be after the start, on the same day. Work that ran past midnight is two '
  + 'entries, one for each day.';
const FUTURE_DAY = 'Time can be entered for today or an earlier day, once it has been worked.';
const FUTURE_TIME = 'That ends later than now. Time can be entered once it has been worked.';
const SAY_WHY_VOID = 'Say why this entry is being voided, in a few words. It stays in the record, struck through, '
  + 'with your reason.';

/** A time of day as HH:MM, or null. A browser's time field may add ":00" seconds, which are dropped. */
export function hourMinute(v: unknown): string | null {
  const s = String(v ?? '').trim();
  const m = HOUR_MINUTE.exec(s);
  return m ? m[1] + ':' + m[2] : null;
}

/** Minutes since midnight of an HH:MM that hourMinute() accepted. */
function minutesOf(hm: string): number {
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
}

/** A day and a time of day in India as an instant Postgres reads exactly: "2027-01-04T09:30:00+05:30". */
export function indiaInstant(day: string, hm: string): string {
  return day + 'T' + hm + ':00' + WORK_ZONE_OFFSET;
}

/** An instant from what a driver hands back: a Date, an ISO string, or a timestamptz's text. Null otherwise. */
function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? null : d;
}

const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: WORK_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: WORK_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The time of day an instant falls on in India, as HH:MM. An empty string for anything that is not an instant. */
export function clockOf(v: unknown): string {
  const d = toDate(v);
  return d ? CLOCK.format(d) : '';
}

/** The day an instant falls on in India, as YYYY-MM-DD. An empty string for anything that is not an instant. */
export function dayOfInstant(v: unknown): string {
  const d = toDate(v);
  return d ? DAY.format(d) : '';
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A YYYY-MM-DD as these screens date it: "4 Jan", with the year when it is not the year of `todayIso`. */
function shortDay(day: string, todayIso: string): string {
  const d = new Date(day + 'T00:00:00Z');
  const today = isoDay(todayIso);
  const y = d.getUTCFullYear();
  return d.getUTCDate() + ' ' + MONTHS_SHORT[d.getUTCMonth()] + (today && Number(today.slice(0, 4)) === y ? '' : ' ' + y);
}

/**
 * When an instant was, in India, as these screens say it: "09:30 today", or "09:30 on 4 Jan", with the year
 * when it is not this year. `todayIso` is India's date now. An empty string for anything that is not an instant.
 */
export function atWords(v: unknown, todayIso: string): string {
  const day = dayOfInstant(v);
  if (!day) return '';
  return clockOf(v) + (day === isoDay(todayIso) ? ' today' : ' on ' + shortDay(day, todayIso));
}

/**
 * A stretch of time, in India, as these screens say it: "09:30 to 11:00 today", "09:30 to 11:00 on 4 Jan",
 * "23:10 on 4 Jan to 00:40 on 5 Jan" for a timer that ran past midnight, and "from 09:30 today" while it is
 * still running (no end). An empty string when the start is not an instant.
 */
export function spanWords(startedAt: unknown, endedAt: unknown, todayIso: string): string {
  const startDay = dayOfInstant(startedAt);
  if (!startDay) return '';
  const endDay = dayOfInstant(endedAt);
  if (!endDay) return 'from ' + atWords(startedAt, todayIso);
  if (endDay !== startDay) return atWords(startedAt, todayIso) + ' to ' + atWords(endedAt, todayIso);
  return clockOf(startedAt) + ' to ' + clockOf(endedAt)
    + (startDay === isoDay(todayIso) ? ' today' : ' on ' + shortDay(startDay, todayIso));
}

/**
 * Read a hand entry from a submitted form, without judging it against the day or the task. `get` returns a
 * field's value, or ''. Only the shapes are checked here: a real calendar day and two times of day.
 */
export function readHandEntryForm(get: (field: string) => string): HandEntryRead {
  const day = isoDay(get(WORK_FIELDS.day));
  if (!day) return { ok: false, error: NOT_A_DAY };
  const from = hourMinute(get(WORK_FIELDS.from));
  const to = hourMinute(get(WORK_FIELDS.to));
  if (!from || !to) return { ok: false, error: NOT_A_TIME };
  return { ok: true, entry: { day, from, to, note: String(get(WORK_FIELDS.note) ?? '') } };
}

/**
 * Judge a hand entry: the end after the start on the same day, nothing on a later day than today or ending
 * later than now, and nothing before the day the task was created. `todayIso` and `nowHm` are India's date and
 * time of day now; `createdDay` is the India day the task was created, when known. The engine calls this with
 * values it read, and its write re-checks the end against the database's own clock and the task's creation.
 */
export function checkHandEntry(
  input: { day?: unknown; from?: unknown; to?: unknown; note?: unknown } | null | undefined,
  ctx: { todayIso: string; nowHm: string; createdDay?: string | null },
): HandEntryCheck {
  if (!input || typeof input !== 'object') return { ok: false, error: NOT_A_DAY };
  const day = isoDay(input.day);
  if (!day) return { ok: false, error: NOT_A_DAY };
  const from = hourMinute(input.from);
  const to = hourMinute(input.to);
  if (!from || !to) return { ok: false, error: NOT_A_TIME };
  if (!(minutesOf(to) > minutesOf(from))) return { ok: false, error: END_AFTER_START };

  const today = isoDay(ctx.todayIso);
  if (!today) return { ok: false, error: FUTURE_DAY };
  if (day > today) return { ok: false, error: FUTURE_DAY };
  if (day === today) {
    const now = hourMinute(ctx.nowHm);
    if (!now || minutesOf(to) > minutesOf(now)) return { ok: false, error: FUTURE_TIME };
  }
  const created = isoDay(ctx.createdDay);
  if (created && day < created) {
    return { ok: false, error: 'This task was created on ' + dayWords(created) + '. Time can be entered from that day on.' };
  }

  const note = cleanTimeReason(input.note);
  return {
    ok: true,
    span: {
      day,
      from,
      to,
      startIso: indiaInstant(day, from),
      endIso: indiaInstant(day, to),
      us: (minutesOf(to) - minutesOf(from)) * US_PER_MINUTE,
      note: note || null,
    },
  };
}

/**
 * A length of time worked, in words, to the minute: "1 hour and 20 minutes", "2 days, 3 hours and 5 minutes".
 * "less than a minute" for anything shorter, and an empty string for nothing at all or anything that is not a
 * number. Seconds are left out on purpose: a timer measures to the microsecond, and nobody reads that.
 */
export function workedWords(us: number | null | undefined): string {
  const n = Number(us);
  if (!Number.isFinite(n) || n <= 0) return '';
  const minutes = Math.floor(n / US_PER_MINUTE);
  if (minutes < 1) return 'less than a minute';
  return formatTimeAllowed(minutes * US_PER_MINUTE);
}

/**
 * The time allowed less the time recorded. Null when the task has no time allowed (none set, or No set time).
 * A total that is not a positive whole number counts as nothing recorded.
 */
export function timeLeft(allocatedUs: number | null | undefined, totalUs: number | null | undefined): TimeLeft | null {
  const allowed = Number(allocatedUs);
  if (allocatedUs === null || allocatedUs === undefined || !Number.isSafeInteger(allowed) || allowed <= 0) return null;
  const total = Number(totalUs);
  const recorded = Number.isSafeInteger(total) && total > 0 ? total : 0;
  const d = allowed - recorded;
  if (d > 0) return { kind: 'left', us: d };
  if (d === 0) return { kind: 'used', us: 0 };
  return { kind: 'over', us: -d };
}

/** The time left, as the task's page says it. Plain words, the same for everybody, and never a warning. */
export function leftWords(left: TimeLeft): string {
  if (left.kind === 'left') {
    const w = workedWords(left.us);
    return w.charAt(0).toUpperCase() + w.slice(1) + ' left of the time allowed.';
  }
  if (left.kind === 'used') return 'All of the time allowed has been recorded.';
  return 'More has been recorded than the time allowed, by ' + workedWords(left.us) + '.';
}

/** A reason for voiding an entry: five characters or more, cleaned as every reason about time is. */
export function checkVoidReason(v: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = cleanTimeReason(v);
  if (reason.length < TIME_REASON_MIN) return { ok: false, error: SAY_WHY_VOID };
  return { ok: true, reason };
}

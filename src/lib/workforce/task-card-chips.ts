// src/lib/workforce/task-card-chips.ts — what a task card's face says about its date, and why.
//
// The decision src/components/workforce/TaskCard.astro used to make in its frontmatter, moved here so
// it is a pure function that a test can call. The card renders exactly what this returns. Nothing in
// here reads a clock: `todayIso` is passed in, and the card passes the India civil date
// (civilToday() in src/lib/page-safety.ts), the same date the task's own page uses.
//
// OVERDUE IS THE ENGINE'S ANSWER, NOT OURS. `isOverdue` comes from employee-tasks.ts, where Postgres
// computes it against CURRENT_DATE in the same query that returned the row. The date arithmetic here
// only chooses the WORDING ("2 days late" rather than "Due 30 Jul"); it never overrules the flag.
// The two clocks do differ: CURRENT_DATE is the UTC date, and the India date runs a day ahead of it
// from midnight to 05:30 in India. That is why the words follow the flag and never the other way.
import { HANDED_IN_STATUSES, type TaskStatus } from '@/lib/employee-tasks';
import { civilDate } from '@/lib/page-safety';

// CLOSED_STATUSES in employee-tasks.ts. Restated because this is a presentational judgement — a
// finished task is drawn calmly — and the engine is still the only thing that decides what closed
// MEANS.
const CLOSED = ['completed', 'cancelled', 'archived'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86400000;

/** A chip on the card's face: the tone picks the colour, the text is what it says. */
export interface CardChip {
  tone: string;
  text: string;
}

/** The due chip, which is drawn muted on a closed task. */
export interface DueChip extends CardChip {
  muted: boolean;
}

export interface CardChipsInput {
  status?: string | null;
  /** From the engine. The authority on lateness; see the note at the top of this file. */
  isOverdue?: boolean;
  dueOn?: string | null;
  /** Today as YYYY-MM-DD. The card passes the India civil date. */
  todayIso: string;
  /** Overrides the computed risk chip. One chip only, whatever is passed. */
  risk?: { tone?: string; text: string } | null;
}

export interface CardChips {
  isClosed: boolean;
  /** The status as the card reads it: trimmed, lower case, 'open' as 'assigned', 'done' as 'completed'. */
  normalisedStatus: string;
  /** Whole days from `todayIso` to the due date; negative once it has passed. Null without both dates. */
  daysLeft: number | null;
  dueChip: DueChip | null;
  riskChip: CardChip | null;
}

/** Midnight UTC of the YYYY-MM-DD at the start of `v`, or null when it does not start with one. */
const parseDay = (v: string | null | undefined): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};

const plural = (n: number, one: string, many: string) => (n === 1 ? '1 ' + one : n + ' ' + many);

/**
 * "24 Dec", or "24 Dec 2027" when the year is not the year of `todayIso`. Empty when `value` does not
 * start with a YYYY-MM-DD. When `todayIso` is not a date either, the year is always shown.
 */
export function shortDate(value: string | null | undefined, todayIso: string): string {
  const ms = parseDay(value);
  if (ms === null) return '';
  const d = new Date(ms);
  const todayMs = parseDay(todayIso);
  const thisYear = todayMs === null ? null : new Date(todayMs).getUTCFullYear();
  const y = d.getUTCFullYear();
  return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + (y === thisYear ? '' : ' ' + y);
}

/**
 * When something happened to a task (created, last moved, completed), as the card dates it: the day
 * that instant fell on in India, then shortDate(). These are timestamps, and their first ten
 * characters are the UTC day, which put anything done between midnight and 05:30 in India on the
 * day before, beside a due chip that already reads the India date.
 *
 * A bare YYYY-MM-DD is that day. A timestamp with no zone is read as UTC, which is the database
 * session's zone, so the answer does not depend on the server's clock settings. Anything that does
 * not parse is left to shortDate(), which reads its first ten characters as before.
 */
export function shortInstant(value: string | null | undefined, todayIso: string, timeZone = 'Asia/Kolkata'): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return shortDate(raw, todayIso);
  const zoneless = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw);
  const day = civilDate(zoneless ? raw.replace(' ', 'T') + 'Z' : raw, timeZone);
  return shortDate(day || raw, todayIso);
}

/**
 * The due chip and the risk chip, and the rule that keeps them to one.
 *
 * If a task is late, "2 days late" replaces the due date rather than sitting next to it: two chips
 * about the same fact is the nineteen-signal card starting again. Blocked keeps its due chip, because
 * a blocked task is still owed on the day it was owed.
 */
export function cardChips(input: CardChipsInput): CardChips {
  const statusKey = String(input.status || '').trim().toLowerCase();
  const normalisedStatus = statusKey === 'open' ? 'assigned' : (statusKey === 'done' ? 'completed' : statusKey);
  const isClosed = CLOSED.indexOf(normalisedStatus) >= 0;

  const dueMs = parseDay(input.dueOn);
  const todayMs = parseDay(input.todayIso);
  const daysLeft = dueMs === null || todayMs === null ? null : Math.round((dueMs - todayMs) / DAY_MS);

  // The engine's flag and nothing else. This used to be `isOverdue || daysLeft < 0`, which put a red
  // "days late" chip on work waiting on review while the board's tally and its "Only tasks past their
  // date" filter left the same task out.
  const late = !isClosed && !!input.isOverdue;

  // Imported, not restated like CLOSED above: these words explain an engine decision (IS_OVERDUE
  // leaves handed-in work out), so they must move when that list does.
  const handedIn = HANDED_IN_STATUSES.indexOf(normalisedStatus as TaskStatus) >= 0;

  let riskChip: CardChip | null = null;
  const risk = input.risk;
  if (risk && risk.text) {
    riskChip = { tone: risk.tone || 'danger', text: risk.text };
  } else if (late) {
    // If this card's date does not see the due date as past yet, it says Overdue, not "0 days late".
    const by = daysLeft !== null && daysLeft < 0 ? -daysLeft : null;
    riskChip = { tone: 'overdue', text: by === null ? 'Overdue' : plural(by, 'day late', 'days late') };
  } else if (normalisedStatus === 'blocked') {
    riskChip = { tone: 'blocked', text: 'Blocked' };
  }

  let dueChip: DueChip | null = null;
  if (dueMs !== null && !late) {
    let text = 'Due ' + shortDate(input.dueOn, input.todayIso);
    let tone = 'draft';
    if (daysLeft === 0) { text = 'Due today'; tone = 'due_soon'; }
    else if (daysLeft === 1) { text = 'Due tomorrow'; tone = 'due_soon'; }
    else if (daysLeft !== null && daysLeft > 1 && daysLeft <= 6) { text = 'Due in ' + daysLeft + ' days'; }
    else if (daysLeft !== null && daysLeft < 0 && handedIn) {
      // Past its date but handed in. Said in words, in the quiet tone, never in the overdue one.
      text += normalisedStatus === 'approved' ? ', approved' : ', with the reviewer';
    }
    dueChip = { tone, text, muted: isClosed };
  }

  return { isClosed, normalisedStatus, daysLeft, dueChip, riskChip };
}

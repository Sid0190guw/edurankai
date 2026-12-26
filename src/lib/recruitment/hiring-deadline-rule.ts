// src/lib/recruitment/hiring-deadline-rule.ts — HOW LONG A HIRING MAY TAKE, AND WHEN THE CLOCK CLOSES IT.
//
// The owner's rule (2026-12-26, docs/enterprise-os/20_MEET_CALENDAR_FORMS.md, XX-H): whoever handles a
// hiring, HR, an executive assistant or a department head, completes it within 15 working days for a
// position up to mid level, and within at most 28 days above that up to C level, depending on the
// position's place in that order and on the hiring's priority. A hiring not completed in time is
// rejected automatically.
//
// This file is the rule and nothing else: no database, no clock, no request. Everything that reads or
// writes lives in hiring-deadlines.ts, and everything here is a pure function of what it is handed.
//
// WHAT "COMPLETED" MEANS. A person recorded an outcome: an offer, a hire, a rejection, or the candidate
// withdrew. Moving an application between submitted, under review, task sent and interview does not
// stop the clock. An offer does: from then on the offer's own acceptance window applies.
//
// WHEN THE CLOCK STARTS. The later of the day the application was submitted (or its fee paid, when
// that came later, because before then nobody could act on it) and the day the owner told the clock
// to count from. Applications already waiting when the owner switches the clock on therefore get the
// whole window from that day, and nobody is closed on the first run for time that passed before the
// rule existed.
//
// WORKING DAYS. Monday to Friday (the default week in src/lib/attendance-lapse.ts), less
// organisation-wide holidays that are not optional (hr_holidays rows with no department). The deadline
// is the Nth working day after the start day. It is the last day to decide, and the application closes
// on the first run after it.
//
// THE NUMBERS. The owner set two: 15 working days up to mid level and at most 28 above it. Those are
// the Normal column below. The steps between (20 for Senior, 24 for Lead) and the shorter High and
// Urgent columns are proposals, shown to the owner and editable on /admin/recruitment/deadlines
// without a code change. "28 days" is read as working days, like the 15: reading it as calendar days
// would close a C-level hiring after about 20 working days, and closing too early is the error that
// cannot be undone.
//
// FAIL SAFE. Nothing closes when the switch, the holiday calendar or the position's level cannot be
// read, when the clock has closed this application once before and a person reopened it, or when the
// owner has not switched the clock on.
//
// NOT A JUDGEMENT. The candidate is told the application closed because no decision was recorded in
// time, not because of anything in it. The person who held it is recorded with the closure, and that
// is reported to the owner. It triggers no sanction of its own, by the accountability rule in
// docs/enterprise-os/MASTER_IMPLEMENTATION_STATUS.md, phase 13.

/** The four bands of the owner's order of positions, lowest first. */
export const BANDS = ['up-to-mid', 'senior', 'lead', 'c-level'] as const;
export type Band = (typeof BANDS)[number];

export const BAND_INFO: readonly { band: Band; label: string; levels: string }[] = Object.freeze([
  { band: 'up-to-mid', label: 'Up to mid level', levels: 'Apprentice, Intern, Junior, Mid' },
  { band: 'senior', label: 'Senior', levels: 'Senior' },
  { band: 'lead', label: 'Lead', levels: 'Lead' },
  { band: 'c-level', label: 'C level', levels: 'C-Level' },
]);

export const PRIORITIES = ['normal', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_INFO: readonly { priority: Priority; label: string; means: string }[] = Object.freeze([
  { priority: 'normal', label: 'Normal', means: 'The full window for the position.' },
  { priority: 'high', label: 'High', means: 'A shorter window, for a hiring that is holding up work.' },
  { priority: 'urgent', label: 'Urgent', means: 'The shortest window, for a seat that must be filled now.' },
]);

export type Policy = Record<Band, Record<Priority, number>>;

/** The owner's numbers in the Normal column; everything else is a proposal the owner can change. */
export const DEFAULT_POLICY: Policy = Object.freeze({
  'up-to-mid': Object.freeze({ normal: 15, high: 10, urgent: 7 }),
  senior: Object.freeze({ normal: 20, high: 15, urgent: 10 }),
  lead: Object.freeze({ normal: 24, high: 18, urgent: 12 }),
  'c-level': Object.freeze({ normal: 28, high: 21, urgent: 14 }),
}) as Policy;

export const MIN_DAYS = 1;
export const MAX_DAYS = 60;
/** At most this many extra working days on one application, granted by the owner with a reason. */
export const MAX_EXTRA_DAYS = 30;
/** "Due soon" means this many working days or fewer are left. */
export const DUE_SOON_WORKING_DAYS = 3;

/** The statuses in which a hiring is still open. Every other status is an outcome. */
export const OPEN_STATUSES: readonly string[] = Object.freeze(['submitted', 'reviewing', 'task_sent', 'interview']);

export const isOpenStatus = (s: unknown): boolean => OPEN_STATUSES.includes(String(s || '').trim());
export const isPriority = (v: unknown): v is Priority => (PRIORITIES as readonly string[]).includes(String(v));
export const isBand = (v: unknown): v is Band => (BANDS as readonly string[]).includes(String(v));

/** The band a role_level value belongs to, or null when it is not a level this rule knows. */
export function bandForLevel(level: unknown): Band | null {
  const l = String(level || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (l === 'apprentice' || l === 'intern' || l === 'junior' || l === 'mid') return 'up-to-mid';
  if (l === 'senior') return 'senior';
  if (l === 'lead') return 'lead';
  if (l === 'c-level' || l === 'clevel') return 'c-level';
  return null;
}

export const bandLabel = (b: Band): string => (BAND_INFO.find((x) => x.band === b) || BAND_INFO[0]).label;
export const priorityLabel = (p: Priority): string => (PRIORITY_INFO.find((x) => x.priority === p) || PRIORITY_INFO[0]).label;

// ---- the policy ---------------------------------------------------------------------------------------

const wholeDays = (v: unknown): number | null => {
  const s = String(v ?? '').trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_DAYS && n <= MAX_DAYS ? n : null;
};

/** What is wrong with a complete policy: a cell out of range, or a priority longer than a lower one. */
export function policyProblems(p: Policy): string[] {
  const out: string[] = [];
  for (const b of BANDS) {
    for (const pr of PRIORITIES) {
      const n = p?.[b]?.[pr];
      if (!Number.isInteger(n) || n < MIN_DAYS || n > MAX_DAYS) {
        out.push(bandLabel(b) + ', ' + priorityLabel(pr) + ': a whole number of working days from ' + MIN_DAYS + ' to ' + MAX_DAYS + '.');
      }
    }
    const row = p?.[b];
    if (row && Number.isInteger(row.urgent) && Number.isInteger(row.high) && row.urgent > row.high) {
      out.push(bandLabel(b) + ': Urgent cannot be longer than High.');
    }
    if (row && Number.isInteger(row.high) && Number.isInteger(row.normal) && row.high > row.normal) {
      out.push(bandLabel(b) + ': High cannot be longer than Normal.');
    }
  }
  return out;
}

/**
 * The stored policy, cell by cell. A cell that is missing or unreadable keeps its default and is named,
 * so a damaged row never shortens a window by accident. A stored policy that breaks the ordering is
 * not used at all: the defaults apply and the problem is reported.
 */
export function readPolicy(raw: unknown): { policy: Policy; problems: string[] } {
  let obj: any = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { obj = null; }
  }
  const problems: string[] = [];
  const policy = {} as Policy;
  for (const b of BANDS) {
    policy[b] = {} as Record<Priority, number>;
    for (const pr of PRIORITIES) {
      const stored = obj && typeof obj === 'object' ? obj?.[b]?.[pr] : undefined;
      const n = stored === undefined ? null : wholeDays(stored);
      if (stored !== undefined && n === null) problems.push(bandLabel(b) + ', ' + priorityLabel(pr) + ': the stored value is not usable, so the default applies.');
      policy[b][pr] = n ?? DEFAULT_POLICY[b][pr];
    }
  }
  const order = policyProblems(policy);
  if (order.length) return { policy: clonePolicy(DEFAULT_POLICY), problems: [...problems, ...order, 'The stored windows were not used; the defaults apply until they are saved again.'] };
  return { policy, problems };
}

export function clonePolicy(p: Policy): Policy {
  const out = {} as Policy;
  for (const b of BANDS) out[b] = { normal: p[b].normal, high: p[b].high, urgent: p[b].urgent };
  return out;
}

/** The form field for one cell of the policy table. */
export const policyField = (b: Band, p: Priority): string => 'days_' + b + '_' + p;

/** A policy read from the owner's form, or the problems with it. Nothing is half-applied. */
export function policyFromForm(get: (name: string) => unknown): { policy: Policy | null; problems: string[] } {
  const policy = {} as Policy;
  const problems: string[] = [];
  for (const b of BANDS) {
    policy[b] = {} as Record<Priority, number>;
    for (const pr of PRIORITIES) {
      const n = wholeDays(get(policyField(b, pr)));
      if (n === null) problems.push(bandLabel(b) + ', ' + priorityLabel(pr) + ': a whole number of working days from ' + MIN_DAYS + ' to ' + MAX_DAYS + '.');
      policy[b][pr] = n ?? 0;
    }
  }
  if (problems.length) return { policy: null, problems };
  const order = policyProblems(policy);
  return order.length ? { policy: null, problems: order } : { policy, problems: [] };
}

// ---- the calendar -------------------------------------------------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: unknown): v is string => {
  const s = String(v ?? '');
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const toDate = (iso: string): Date => new Date(iso + 'T00:00:00Z');
const toIso = (d: Date): string => d.toISOString().slice(0, 10);

export function nextDay(iso: string): string {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + 1);
  return toIso(d);
}

/** ISO weekday, 1 = Monday ... 7 = Sunday. */
export function weekdayOf(iso: string): number {
  const w = toDate(iso).getUTCDay();
  return w === 0 ? 7 : w;
}

export function isWorkingDay(iso: string, holidays: ReadonlySet<string>): boolean {
  const w = weekdayOf(iso);
  return w >= 1 && w <= 5 && !holidays.has(iso);
}

/** A bound on any scan, so a calendar full of holidays cannot hang a request. Three years of days. */
const SCAN_LIMIT = 1100;

/** The Nth working day after `startIso` (the start day itself is not counted), or null past the scan limit. */
export function addWorkingDays(startIso: string, n: number, holidays: ReadonlySet<string>): string | null {
  if (!isIsoDate(startIso) || !Number.isInteger(n) || n < 0) return null;
  let d = startIso;
  let counted = 0;
  for (let i = 0; counted < n; i++) {
    if (i >= SCAN_LIMIT) return null;
    d = nextDay(d);
    if (isWorkingDay(d, holidays)) counted++;
  }
  return d;
}

/** Working days d with fromIso < d <= toIso. Zero when toIso is not after fromIso. */
export function workingDaysAfter(fromIso: string, toIso: string, holidays: ReadonlySet<string>): number {
  if (!isIsoDate(fromIso) || !isIsoDate(toIso) || toIso <= fromIso) return 0;
  let d = fromIso;
  let n = 0;
  for (let i = 0; i < SCAN_LIMIT && d < toIso; i++) {
    d = nextDay(d);
    if (isWorkingDay(d, holidays)) n++;
  }
  return n;
}

export const laterDate = (a: string, b: string | null | undefined): string => (b && isIsoDate(b) && b > a ? b : a);

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue 14 Jan 2027". */
export function formatDay(iso: string): string {
  if (!isIsoDate(iso)) return String(iso || '');
  const d = toDate(iso);
  return WEEKDAYS[weekdayOf(iso) - 1] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

// ---- one application's deadline -----------------------------------------------------------------------

export interface DeadlineInput {
  /** The IST date the application was submitted, or its fee paid when that was later. */
  submittedOn: string | null;
  /** The IST date the owner told the clock to count from, or null when it has never been switched on. */
  countFrom: string | null;
  level: unknown;
  priority: unknown;
  extraDays: number;
  policy: Policy;
  holidays: ReadonlySet<string>;
}

export type Deadline =
  | { timed: true; band: Band; priority: Priority; days: number; extraDays: number; startOn: string; deadlineOn: string }
  | { timed: false; reason: 'level-unknown' | 'date-unknown' | 'calendar-too-long' };

export function deadlineFor(i: DeadlineInput): Deadline {
  const band = bandForLevel(i.level);
  if (!band) return { timed: false, reason: 'level-unknown' };
  if (!isIsoDate(i.submittedOn)) return { timed: false, reason: 'date-unknown' };
  const priority: Priority = isPriority(i.priority) ? i.priority : 'normal';
  const extraDays = Number.isInteger(i.extraDays) && i.extraDays > 0 ? Math.min(i.extraDays, MAX_EXTRA_DAYS) : 0;
  const days = i.policy[band][priority];
  const startOn = laterDate(i.submittedOn, i.countFrom);
  const deadlineOn = addWorkingDays(startOn, days + extraDays, i.holidays);
  if (!deadlineOn) return { timed: false, reason: 'calendar-too-long' };
  return { timed: true, band, priority, days, extraDays, startOn, deadlineOn };
}

export type DeadlineState = 'on-track' | 'due-soon' | 'due-today' | 'overdue';

/** Where today stands against a deadline day, counted in working days. */
export function deadlineState(todayIso: string, deadlineOn: string, holidays: ReadonlySet<string>): { state: DeadlineState; workingDaysLeft: number; workingDaysOver: number } {
  if (todayIso > deadlineOn) return { state: 'overdue', workingDaysLeft: 0, workingDaysOver: Math.max(1, workingDaysAfter(deadlineOn, todayIso, holidays)) };
  if (todayIso === deadlineOn) return { state: 'due-today', workingDaysLeft: 0, workingDaysOver: 0 };
  const left = workingDaysAfter(todayIso, deadlineOn, holidays);
  return { state: left <= DUE_SOON_WORKING_DAYS ? 'due-soon' : 'on-track', workingDaysLeft: left, workingDaysOver: 0 };
}

// ---- whether the clock closes it ----------------------------------------------------------------------

export type ClosingDecision =
  | 'close'          // past its deadline and the clock is on
  | 'switched-off'   // past its deadline, but the owner has not switched the clock on
  | 'not-due'        // still inside its window
  | 'not-open'       // an outcome is recorded, or it is archived or deleted
  | 'reopened'       // the clock closed it once and a person reopened it: the clock leaves it alone
  | 'untimed'        // its level or date cannot be read, so it has no deadline
  | 'unknown';       // the switch or the holiday calendar could not be read

export interface ClosingFacts {
  settingsRead: boolean;
  autoClose: boolean;
  holidaysRead: boolean;
  status: string;
  archived: boolean;
  deleted: boolean;
  closedBefore: boolean;
  deadline: Deadline;
  today: string;
}

export function decideClosing(f: ClosingFacts): ClosingDecision {
  if (!f.settingsRead || !f.holidaysRead || !isIsoDate(f.today)) return 'unknown';
  if (!isOpenStatus(f.status) || f.archived || f.deleted) return 'not-open';
  if (f.closedBefore) return 'reopened';
  if (!f.deadline.timed) return 'untimed';
  if (f.today <= f.deadline.deadlineOn) return 'not-due';
  if (!f.autoClose) return 'switched-off';
  return 'close';
}

// ---- what people are told -----------------------------------------------------------------------------

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const windowWords = (d: { days: number; extraDays: number }): string =>
  (d.days + d.extraDays) + ' working day' + (d.days + d.extraDays === 1 ? '' : 's');

/** The note left in the application's own thread, which the candidate reads in their portal. */
export function threadNote(d: { days: number; extraDays: number; band: Band; deadlineOn: string }): string {
  return 'This application was closed automatically. EduRankAI decides every application for a '
    + bandLabel(d.band).toLowerCase() + ' position within ' + windowWords(d) + ', and no decision was recorded by '
    + formatDay(d.deadlineOn) + '. This is not an assessment of the application or of you. '
    + 'If you believe it should be looked at again, reply here and a person will read it.';
}

/** The email to the candidate. Every value from the database is escaped. */
export function candidateEmail(d: { firstName: string; roleTitle: string; days: number; extraDays: number; band: Band; deadlineOn: string }): { subject: string; preheader: string; heading: string; bodyHtml: string } {
  const name = String(d.firstName || '').trim() || 'there';
  const role = String(d.roleTitle || '').trim() || 'the role you applied for';
  return {
    subject: 'Your EduRankAI application has been closed',
    preheader: 'No decision was recorded within our hiring window.',
    heading: 'Your application has been closed',
    bodyHtml: '<p>Hi ' + escapeHtml(name) + ',</p>'
      + '<p>We decide every application for a ' + escapeHtml(bandLabel(d.band).toLowerCase()) + ' position within '
      + escapeHtml(windowWords(d)) + '. Your application for <strong>' + escapeHtml(role) + '</strong> did not receive a decision by '
      + escapeHtml(formatDay(d.deadlineOn)) + ', so it has now been closed.</p>'
      + '<p>This is not an assessment of your application or of you, and we are sorry it took longer than it should have. '
      + 'You are welcome to apply for any open role. If you believe this application should be looked at again, reply in your application thread and a person will read it.</p>',
  };
}

/** One line for an admin screen about one application's deadline. */
export function deadlineLine(d: Deadline, state: { state: DeadlineState; workingDaysLeft: number; workingDaysOver: number } | null, autoClose: boolean): string {
  if (!d.timed) {
    if (d.reason === 'level-unknown') return 'No deadline: the position\u2019s level cannot be read, so the clock does not close this application. Set the role\u2019s level.';
    if (d.reason === 'date-unknown') return 'No deadline: the submission date cannot be read.';
    return 'No deadline: the holiday calendar leaves no working day in reach.';
  }
  const by = 'Decide by ' + formatDay(d.deadlineOn) + ' (' + windowWords(d) + ', ' + bandLabel(d.band) + ', ' + priorityLabel(d.priority) + ' priority'
    + (d.extraDays ? ', including ' + d.extraDays + ' extra' : '') + ')';
  if (!state) return by + '.';
  if (state.state === 'overdue') {
    return by + '. Past its deadline by ' + state.workingDaysOver + ' working day' + (state.workingDaysOver === 1 ? '' : 's') + '. '
      + (autoClose ? 'The clock will close it unless an outcome is recorded first.' : 'The clock is switched off, so nothing closes it.');
  }
  if (state.state === 'due-today') return by + '. Today is the last day.';
  return by + '. ' + state.workingDaysLeft + ' working day' + (state.workingDaysLeft === 1 ? '' : 's') + ' left.';
}

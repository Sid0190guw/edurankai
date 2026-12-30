// src/lib/hr/absence-switch-rule.ts — THREE WORKING DAYS UNRECORDED IN A ROW, AND THE SIGN-IN IS SWITCHED OFF.
//
// The owner, 2026-12-30: after three working days of absence in a row a person's account is switched off
// on its own, and switching it back on is for their lead or somebody above them. This file is the whole
// judgement, with no database and no clock in it, so the rule can be read in one place and tested against
// fixtures rather than against anybody's real attendance.
//
// WHAT COUNTS AS A DAY OF ABSENCE is decided by src/lib/attendance-lapse.ts and not again here: a working
// day for that person (their roster, else Monday to Friday), not a holiday on their calendar, on or after
// their joining day and before today, with no record of presence, leave or working from home. That module
// also leaves out anybody who has never been recorded present at all, because "no row" for them means
// nobody put them on attendance, not that they stopped coming. This rule adds four more guards:
//
//   1. IT COUNTS FROM THE DAY IT WAS SWITCHED ON, AND FROM THE DAY AFTER A SIGN-IN WAS SWITCHED BACK ON.
//      Days before the owner turned it on do not count, so turning it on cannot switch off half the company
//      at once for weeks nobody was watching. Days before somebody's sign-in was switched back on do not
//      count either: they could not record anything while it was off, and the same three days must not
//      switch it off again the next morning.
//   2. A DAY A LEAVE REQUEST COVERS, OR THAT AN ATTENDANCE CORRECTION ASKS ABOUT, ENDS THE COUNT. Approved
//      leave is already written into attendance; a request still waiting for a decision is not, and a
//      person must not lose their sign-in because their lead has not read their leave request yet. A day
//      somebody has asked to correct is for a human to decide.
//   3. IT WARNS FIRST. At two days the person is told by email that one more working day switches their
//      sign-in off. The switch waits for a warning to have been sent within the same run of days, so a
//      sweep that did not run yesterday warns today rather than switching anybody off unannounced.
//   4. ONLY THE ENGAGEMENTS THAT KEEP A WORKING DAY. Interns and apprentices (whose hours are the thing
//      being certified) and anybody on a scheduled week. Senior people and leads work core hours and
//      directors and officers have no attendance component at all (src/lib/engagement-policy.ts says so
//      in as many words), so a missing clock-in says nothing about them. And never the owner's account:
//      switching that off would take away the one account that can turn this rule off.
//
// WHAT A SWITCH-OFF IS. The sign-in (users.is_active) goes off and every open session ends, so the person
// cannot use the product until somebody switches it back on. The employee record is not touched: it means
// "employed", and pay, leave and the org chart read it. Nothing here ends anybody's engagement, and every
// switch-off can be undone by a person, with a reason that is kept.
//
// `const` IS NOT HOISTED: every constant sits above the first function that reads it.

/** The owner's number: working days in a row with no record of presence. */
export const ABSENCE_SWITCH_DAYS = 3;

/** The warning comes the working day before: one more day and the sign-in is switched off. */
export const ABSENCE_WARN_DAYS = 2;

/** The time models (src/lib/engagement-policy.ts) whose people keep a working day. */
export const SWITCH_TIME_MODELS: readonly string[] = Object.freeze(['counted', 'scheduled']);

/** Never switched off by the sweep. The owner's account turns the rule off; it must not lose its sign-in to it. */
export const NEVER_SWITCHED_ROLES: readonly string[] = Object.freeze(['super_admin']);

/** May switch any sign-in back on, whoever the person reports to. */
export const RESTORE_ROLES: readonly string[] = Object.freeze(['super_admin', 'hr_lead']);

/** A reason is a sentence, not a key press. */
export const MIN_REASON = 10;

/** The rule cannot count from before the day it was written. */
export const EARLIEST_COUNT_FROM = '2026-12-30';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NAMES: readonly string[] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES: readonly string[] = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

const low = (v: unknown): string => String(v ?? '').trim().toLowerCase();

export function isIsoDay(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DAY.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The calendar day after this one. */
export function dayAfter(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** "Monday 28 December 2026". */
export function longDay(day: string): string {
  if (!isIsoDay(day)) return String(day || '');
  const d = new Date(day + 'T00:00:00Z');
  return DAY_NAMES[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTH_NAMES[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

/** "Monday 28 December 2026, Tuesday 29 December 2026 and Wednesday 30 December 2026", oldest first. */
export function dayList(days: readonly string[]): string {
  const names = [...days].sort().map(longDay);
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/**
 * The first day that counts against this person: the day the rule was switched on, or the day after
 * their sign-in was last switched back on, whichever is later.
 */
export function firstCountingDay(countFrom: string, lastRestoredDay: string | null | undefined): string {
  const after = lastRestoredDay && isIsoDay(lastRestoredDay) ? dayAfter(lastRestoredDay) : '';
  return after > countFrom ? after : countFrom;
}

export type SwitchKind = 'switch_off' | 'warn' | 'none';

export interface SwitchCandidate {
  employeeId: string;
  /**
   * From attendance-lapse.ts: consecutive working days with no record of presence, MOST RECENT FIRST,
   * ending yesterday. Consecutive in working days: weekly rest and holidays are skipped, not counted.
   */
  dates: readonly string[];
  /** Why the lapse module did not assess this person at all, when it did not. */
  skipped: string | null;
  /** The person's sign-in account, or null when the record has none. */
  userId: string | null;
  accountActive: boolean;
  accountRole: string | null;
  /** resolveEngagementPolicy(...).timeModel for the person's record. */
  timeModel: string;
  /** Days a pending or approved leave request covers, or an open attendance correction asks about. */
  coveredDays: readonly string[];
  /** The latest day (India time) this person's sign-in was switched back on after a switch-off, or null. */
  lastRestoredDay: string | null;
  /** An earlier switch-off for this person that nobody has switched back on yet. */
  openSwitchOff: boolean;
  /** The latest day a warning was sent for (the most recent day of the run it counted), or null. */
  lastWarnedThrough: string | null;
}

export interface SwitchDecision {
  kind: SwitchKind;
  employeeId: string;
  /** The days that count, most recent first. Empty for 'none' unless some counted. */
  dates: string[];
  /** Why, in a sentence, for the preview and the run's report. */
  why: string;
}

/**
 * The days that count against this person: from the most recent backwards, up to the first one that a
 * leave request or a correction covers, and none before the first counting day. walkBack's dates are
 * already consecutive working days, so stopping at the first covered day keeps them consecutive.
 */
export function countedDays(c: Pick<SwitchCandidate, 'dates' | 'coveredDays' | 'lastRestoredDay'>, countFrom: string): string[] {
  const first = firstCountingDay(countFrom, c.lastRestoredDay);
  const covered = new Set((c.coveredDays || []).map(String));
  const out: string[] = [];
  for (const d of c.dates || []) {
    if (!isIsoDay(d) || d < first || covered.has(d)) break;
    out.push(d);
  }
  return out;
}

/** What tonight's run does for this person. Pure: the same facts always give the same answer. */
export function switchDecision(c: SwitchCandidate, countFrom: string): SwitchDecision {
  const none = (why: string, dates: string[] = []): SwitchDecision => ({ kind: 'none', employeeId: c.employeeId, dates, why });
  if (!isIsoDay(countFrom)) return none('The rule has no day to count from, so it counts nothing.');
  if (c.skipped) return none('Not assessed: ' + c.skipped + '.');
  if (!c.userId) return none('Their record has no sign-in account, so there is nothing to switch off.');
  if (!c.accountActive) return none('Their sign-in is already off.');
  if (NEVER_SWITCHED_ROLES.includes(low(c.accountRole))) return none('The owner\u2019s account is never switched off by this rule.');
  if (!SWITCH_TIME_MODELS.includes(low(c.timeModel))) {
    return none('Their engagement works core hours or has no attendance component, so a missing clock-in says nothing about it.');
  }
  if (c.openSwitchOff) return none('Their sign-in was switched off earlier and has not been switched back on.');

  const days = countedDays(c, countFrom);
  if (days.length >= ABSENCE_SWITCH_DAYS) {
    const warned = !!c.lastWarnedThrough && days.includes(c.lastWarnedThrough);
    if (warned) {
      return { kind: 'switch_off', employeeId: c.employeeId, dates: days, why: days.length + ' working days in a row with nothing recorded, after a warning.' };
    }
    return { kind: 'warn', employeeId: c.employeeId, dates: days, why: days.length + ' working days in a row with nothing recorded, and no warning was sent for them yet, so this run warns and the next one decides.' };
  }
  if (days.length === ABSENCE_WARN_DAYS) {
    if (c.lastWarnedThrough === days[0]) return none('Warned already for these days.', days);
    return { kind: 'warn', employeeId: c.employeeId, dates: days, why: '2 working days in a row with nothing recorded.' };
  }
  return none(days.length ? days.length + ' working day with nothing recorded.' : 'Nothing unrecorded.', days);
}

// -------------------------------------------------------------------------------------------------
// SWITCHING IT BACK ON
// -------------------------------------------------------------------------------------------------

/**
 * How the person asking stands to the person whose sign-in is off. 'line': the person is under them in
 * the reporting line, at any depth (src/lib/workforce/people-under.ts). 'department': they head the
 * person's department. 'none': neither.
 */
export type RestoreRelation = 'line' | 'department' | 'none';

export interface RestoreInput {
  actorUserId: string | null | undefined;
  actorRole: string | null | undefined;
  relation: RestoreRelation;
  /** The sign-in that is off. */
  subjectUserId: string | null | undefined;
  reason: unknown;
  /** The switch-off has not been switched back on yet. */
  open: boolean;
}

/** May this person switch this sign-in back on? Null when they may. */
export function restoreRefusal(i: RestoreInput): string | null {
  if (!String(i.actorUserId || '').trim()) return 'Sign in first. Nothing was changed.';
  if (low(i.actorUserId) === low(i.subjectUserId)) {
    return 'Your own sign-in is switched back on by your lead or the HR lead, not by you. Nothing was changed.';
  }
  if (!mayRestore(i.actorRole, i.relation)) {
    return 'A sign-in switched off for absence is switched back on by somebody above the person in their reporting line, '
      + 'the head of their department, the HR lead or the owner. Nothing was changed.';
  }
  if (!i.open) return 'This sign-in was already switched back on. Nothing was changed.';
  if (String(i.reason ?? '').trim().length < MIN_REASON) {
    return 'Write a sentence on why it is being switched back on, for the record. Nothing was changed.';
  }
  return null;
}

/** The authority alone, for deciding whether to show the button at all. */
export function mayRestore(actorRole: string | null | undefined, relation: RestoreRelation): boolean {
  return RESTORE_ROLES.includes(low(actorRole)) || relation === 'line' || relation === 'department';
}

/** Does this viewer see every switch-off, or only the people under them? */
export function seesEverySwitchOff(actorRole: string | null | undefined): boolean {
  return RESTORE_ROLES.includes(low(actorRole));
}

// -------------------------------------------------------------------------------------------------
// THE OWNER'S SWITCH
// -------------------------------------------------------------------------------------------------

export interface SwitchSettingsInput {
  on: boolean;
  countFrom: string | null;
  reason: unknown;
  actorUserId: string | null | undefined;
  /** Today in India, as YYYY-MM-DD. */
  today: string;
}

/** What is wrong with a change to the switch, before anything is written. */
export function switchSettingsProblems(i: SwitchSettingsInput): string[] {
  const out: string[] = [];
  if (!String(i.actorUserId || '').trim()) out.push('Your account could not be identified.');
  if (String(i.reason ?? '').trim().length < MIN_REASON) out.push('Write a sentence on why, for the record.');
  if (i.on) {
    if (!isIsoDay(i.countFrom)) out.push('Give the day the rule counts from.');
    else if (i.countFrom < EARLIEST_COUNT_FROM) out.push('The rule cannot count from before ' + longDay(EARLIEST_COUNT_FROM) + '.');
    else if (isIsoDay(i.today) && i.countFrom > i.today) out.push('The rule cannot count from a day that has not come yet.');
  }
  return out;
}

// -------------------------------------------------------------------------------------------------
// WHAT PEOPLE ARE TOLD. Plain sentences; the mail module wraps them. Names are escaped for HTML here.
// -------------------------------------------------------------------------------------------------

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface Notice { subject: string; paragraphs: string[] }

const WHO_RESTORES = 'your lead (the person you report to), somebody above them, the head of your department, or the HR lead';

export function warningNotice(name: string, days: readonly string[]): Notice {
  return {
    subject: 'One more unrecorded working day switches your EduRankAI sign-in off',
    paragraphs: [
      'Dear ' + (name || 'colleague') + ',',
      'Nothing was recorded for you on ' + dayList(days) + ': no clock-in, no leave and no working from home.',
      'If the next working day is also unrecorded, your EduRankAI sign-in is switched off automatically, and '
        + WHO_RESTORES + ' switches it back on.',
      'If you were working, clock in today, or ask for an attendance correction for those days from your workspace. '
        + 'If you were away, apply for leave for them. A day with a leave request or a correction waiting is not counted.',
      'People Operations, EduRankAI',
    ],
  };
}

export function switchOffNotice(name: string, days: readonly string[]): Notice {
  return {
    subject: 'Your EduRankAI sign-in has been switched off',
    paragraphs: [
      'Dear ' + (name || 'colleague') + ',',
      'Nothing was recorded for you on ' + dayList(days) + ', so your EduRankAI sign-in has been switched off and '
        + 'every place you were signed in has been signed out.',
      'This is not a disciplinary finding, and your engagement has not changed. It means we have lost track of you '
        + 'and need to hear from you.',
      'Write to ' + WHO_RESTORES + '. Any of them can switch your sign-in back on, and the count of three working '
        + 'days then starts again from the next day.',
      'People Operations, EduRankAI',
    ],
  };
}

export function restoredNotice(name: string): Notice {
  return {
    subject: 'Your EduRankAI sign-in is back on',
    paragraphs: [
      'Dear ' + (name || 'colleague') + ',',
      'Your EduRankAI sign-in has been switched back on. Sign in as usual.',
      'People Operations, EduRankAI',
    ],
  };
}

export function leadNotice(personName: string, days: readonly string[]): Notice {
  return {
    subject: 'A sign-in was switched off for absence: ' + (personName || 'somebody on your team'),
    paragraphs: [
      'Nothing was recorded for ' + (personName || 'somebody who reports to you') + ' on ' + dayList(days)
        + ', so their EduRankAI sign-in has been switched off and they have been told by email.',
      'You can switch it back on, with a sentence on why, from Sign-ins switched off on your team page in the portal.',
      'People Operations, EduRankAI',
    ],
  };
}

/** Paragraphs as HTML, each escaped. */
export function noticeHtml(n: Notice): string {
  return n.paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join('');
}

/** Paragraphs as plain text. */
export function noticeText(n: Notice): string {
  return n.paragraphs.join('\n\n');
}

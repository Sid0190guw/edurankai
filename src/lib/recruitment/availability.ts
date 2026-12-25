// src/lib/recruitment/availability.ts — WHEN A CANDIDATE CAN WORK, IN THEIR OWN WORDS, ADDED UP.
//
// The application asks for a joining date, a time zone, weekly slots, breaks, other commitments and
// what the person can realistically contribute, the last two in their own words rather than picked
// from a list. This file checks that the numbers they give agree with each other: slots do not
// overlap, breaks sit inside slots, the weekly total they state matches the slots they chose, nobody is
// asked for more than the daily ceiling, one day a week is free, and the week meets the engagement's
// requirement. It reports what does not add up; it does not change anything the person wrote.

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type Day = typeof DAYS[number];

export interface TimeBlock { day: Day; start: string; end: string }

export interface AvailabilityInput {
  joiningDate: string;
  timezone: string;
  slots: TimeBlock[];
  breaks: TimeBlock[];
  /** Other commitments, in the candidate's words. */
  commitments: string;
  /** What they can realistically contribute, in their words. */
  contribution: string;
  /** The weekly hours they say they can give. */
  declaredHoursPerWeek: number | null;
}

export interface AvailabilityRule {
  /** An exact weekly requirement, such as an internship's. */
  exactHoursPerWeek?: number | null;
  minHoursPerWeek?: number | null;
  /** The statutory daily ceiling. */
  maxHoursPerDay?: number;
  todayIso: string;
}

export interface AvailabilityCheck {
  ok: boolean;
  netMinutesPerWeek: number;
  breakMinutesPerWeek: number;
  perDay: { day: Day; minutes: number }[];
  problems: string[];
}

const HM = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/;
const minutes = (t: string) => { const m = HM.exec(t.trim())!; return Number(m[1]) * 60 + Number(m[2]); };

export function isTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz.trim() }); return true; } catch { return false; }
}

export function checkAvailability(a: AvailabilityInput, rule: AvailabilityRule): AvailabilityCheck {
  const problems: string[] = [];
  const maxDay = (rule.maxHoursPerDay ?? 9) * 60;
  if (Number.isNaN(Date.parse(a.joiningDate))) problems.push('Give the date you could join.');
  else if (a.joiningDate.slice(0, 10) < rule.todayIso.slice(0, 10)) problems.push('The joining date is in the past.');
  if (!isTimeZone(a.timezone)) problems.push('Choose your time zone from the list.');
  const valid = (b: TimeBlock, what: string, i: number) => {
    if (!DAYS.includes(b.day) || !HM.test(b.start) || !HM.test(b.end)) { problems.push(what + ' ' + (i + 1) + ' needs a day and two times such as 09:00 and 13:00.'); return false; }
    if (minutes(b.end) <= minutes(b.start)) { problems.push(what + ' ' + (i + 1) + ' on ' + b.day + ' ends before it starts. A slot past midnight is two slots.'); return false; }
    return true;
  };
  const slots = a.slots.filter((b, i) => valid(b, 'Slot', i));
  const breaks = a.breaks.filter((b, i) => valid(b, 'Break', i));
  if (!a.slots.length) problems.push('Add at least one weekly slot.');
  const perDay = DAYS.map((d) => {
    const own = slots.filter((s) => s.day === d).map((s) => [minutes(s.start), minutes(s.end)] as [number, number]).sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < own.length; i++) if (own[i][0] < own[i - 1][1]) problems.push('Two slots on ' + d + ' overlap.');
    const span = own.reduce((n, [s, e]) => n + (e - s), 0);
    const ownBreaks = breaks.filter((b) => b.day === d).map((b) => [minutes(b.start), minutes(b.end)] as [number, number]);
    let br = 0;
    for (const [bs, be] of ownBreaks) {
      if (!own.some(([s, e]) => bs >= s && be <= e)) problems.push('A break on ' + d + ' falls outside your slots that day.');
      else br += be - bs;
    }
    return { day: d, span, br, minutes: span - br };
  });
  const net = perDay.reduce((n, d) => n + d.minutes, 0);
  const breakTotal = perDay.reduce((n, d) => n + d.br, 0);
  for (const d of perDay) if (d.minutes > maxDay) problems.push(d.day + ' has ' + fmt(d.minutes) + ' of work; the most in one day is ' + fmt(maxDay) + '.');
  if (perDay.filter((d) => d.span > 0).length > 6) problems.push('Keep at least one day a week free.');
  if (a.declaredHoursPerWeek != null && Math.round(a.declaredHoursPerWeek * 60) !== net) {
    problems.push('You said ' + a.declaredHoursPerWeek + ' hours a week, and your slots add up to ' + fmt(net) + ' after breaks.');
  }
  if (rule.exactHoursPerWeek != null && net !== rule.exactHoursPerWeek * 60) problems.push('This engagement is exactly ' + rule.exactHoursPerWeek + ' hours a week; your slots come to ' + fmt(net) + ' after breaks.');
  if (rule.minHoursPerWeek != null && net < rule.minHoursPerWeek * 60) problems.push('This engagement needs at least ' + rule.minHoursPerWeek + ' hours a week; your slots come to ' + fmt(net) + '.');
  if (a.commitments.trim().length < 3) problems.push('Tell us about your other commitments, in your own words. "None" is a fine answer.');
  if (a.contribution.trim().length < 20) problems.push('Describe, in your own words, what you can realistically contribute.');
  return { ok: problems.length === 0, netMinutesPerWeek: net, breakMinutesPerWeek: breakTotal, perDay: perDay.map((d) => ({ day: d.day, minutes: d.minutes })), problems };
}

function fmt(m: number): string {
  const h = Math.floor(m / 60), r = m % 60;
  return h + 'h' + (r ? ' ' + r + 'm' : '');
}

// src/lib/hrms/capacity.ts — how much qualified time there is, and what fits in it.
//
// From the operating procedures: the 40-hour week (Book 1 p. 5), reviewer capacity (Book 1 p. 45),
// panel effort (Book 2 p. 5) and cross-product slots (Book 2 p. 19). All pure; minutes throughout.
//
// INFEASIBILITY IS REPORTED, never hidden. Every function that plans returns what does not fit,
// because a plan that quietly drops three interviews reads as a plan that covers them.

/** A block of the working week. `kind` decides which total it counts towards, once. */
export interface WeekBlock { day: string; start: string; end: string; kind: 'hiring' | 'specialist' | 'close' | 'meeting' }

const toMin = (t: string): number => {
  const [h, m] = t.split(/[.:]/).map(Number);
  return h * 60 + (m || 0);
};

export interface WeekTotals { hiring: number; specialist: number; close: number; practical: number; meetings: number; total: number }

/**
 * Totals for a weekly plan, in minutes. Practical work is hiring + specialist + close; scheduled
 * meetings are separate and never double-counted with the practical blocks they sit beside.
 */
export function weekTotals(blocks: WeekBlock[]): WeekTotals {
  const sum = (k: WeekBlock['kind']) => blocks.filter((b) => b.kind === k).reduce((n, b) => n + (toMin(b.end) - toMin(b.start)), 0);
  const hiring = sum('hiring'), specialist = sum('specialist'), close = sum('close'), meetings = sum('meeting');
  const practical = hiring + specialist + close;
  return { hiring, specialist, close, practical, meetings, total: practical + meetings };
}

/** The example week from Book 1 p. 5: six days, meetings Monday, Tuesday, Thursday and Saturday. */
export function exampleWeek(): WeekBlock[] {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const blocks: WeekBlock[] = [];
  for (const day of days) {
    blocks.push({ day, start: '09.00', end: '11.00', kind: 'hiring' });
    blocks.push({ day, start: '11.00', end: '13.00', kind: 'specialist' });
    blocks.push({ day, start: '14.00', end: '15.30', kind: 'specialist' });
    blocks.push({ day, start: '15.30', end: '16.00', kind: 'close' });
    if (['Mon', 'Tue', 'Thu', 'Sat'].includes(day)) blocks.push({ day, start: '16.00', end: '17.00', kind: 'meeting' });
  }
  return blocks;
}

// ── interviews ───────────────────────────────────────────────────────────────────────────────────

export interface PanellistEffort { role: string; prepare: number; live: number; score: number }

/**
 * Person-minutes for one interview (Book 2 p. 5). Each panellist's effort is their own; the total is
 * a cost to the organisation and is NEVER entered against any one person.
 */
export function panelEffort(panel: PanellistEffort[], maxPreparation = 15): { perPerson: { role: string; minutes: number; overPreparation: boolean }[]; total: number } {
  const perPerson = panel.map((p) => ({ role: p.role, minutes: p.prepare + p.live + p.score, overPreparation: p.prepare > maxPreparation }));
  return { perPerson, total: perPerson.reduce((n, p) => n + p.minutes, 0) };
}

/** A panel is two or three people with one HR representative and at least one subject expert. */
export function panelProblems(panel: { role: 'hr' | 'expert' | 'other'; trained?: boolean; conflicted?: boolean }[]): string[] {
  const out: string[] = [];
  if (panel.length < 2 || panel.length > 3) out.push('A standard panel has two or three people. A larger panel needs a documented reason and the hiring lead\'s approval.');
  if (!panel.some((p) => p.role === 'hr' && p.trained !== false)) out.push('The panel needs one trained HR representative.');
  if (!panel.some((p) => p.role === 'expert')) out.push('The panel needs a subject expert who can evaluate the work. An observer cannot replace them.');
  if (panel.some((p) => p.conflicted)) out.push('A panellist has a recorded conflict and needs a substitute.');
  return out;
}

export interface ReviewerCapacity {
  /** Interviews each available reviewer can complete. */
  perReviewer: number;
  capacity: number;
  demand: number;
  covered: number;
  uncovered: number;
  /** Qualified minutes needed for the uncovered interviews. */
  shortfallMinutes: number;
}

/**
 * Single-reviewer interview capacity (Book 1 p. 45): reviewers x floor(minutes / (interview + notes)).
 * Two reviewers with 120 minutes and 25 + 5 minute interviews cover eight; demand of ten leaves two,
 * or 60 qualified minutes. With one reviewer absent, six are uncovered.
 */
export function reviewerCapacity(o: { reviewers: number; minutesEach: number; interview: number; notes: number; demand: number }): ReviewerCapacity {
  const slot = o.interview + o.notes;
  const perReviewer = slot > 0 ? Math.floor(o.minutesEach / slot) : 0;
  const capacity = Math.max(0, o.reviewers) * perReviewer;
  const covered = Math.min(capacity, o.demand);
  const uncovered = Math.max(0, o.demand - capacity);
  return { perReviewer, capacity, demand: o.demand, covered, uncovered, shortfallMinutes: uncovered * slot };
}

/**
 * Interviews that need a PAIR of reviewers at the same time. Both reviewers are occupied for the
 * whole slot, so the pair has the minutes of its least available member (Book 1 p. 45: with the
 * same two reviewers only four simultaneous-pair interviews fit).
 */
export function pairPanelCapacity(o: { minutesByReviewer: number[]; interview: number; notes: number }): number {
  if (o.minutesByReviewer.length < 2) return 0;
  const sorted = [...o.minutesByReviewer].sort((a, b) => b - a);
  const pairs = Math.floor(sorted.length / 2);
  let n = 0;
  for (let i = 0; i < pairs; i++) n += Math.floor(Math.min(sorted[2 * i], sorted[2 * i + 1]) / (o.interview + o.notes));
  return n;
}

export interface SlotPlan { needed: number; slotMinutes: number; available: number; complete: number; outstanding: number; unusedMinutes: number }

/**
 * Whole slots only (Book 2 p. 19). Seven interviews of 15 + 30 + 10 minutes need 385 minutes; with
 * 240 available, four complete 55-minute slots fit and three go back to workforce planning. A part
 * of a slot is not a slot: a half-prepared interview is not an interview.
 */
export function planSlots(o: { count: number; prepare: number; live: number; score: number; available: number }): SlotPlan {
  const slotMinutes = o.prepare + o.live + o.score;
  const complete = slotMinutes > 0 ? Math.min(o.count, Math.floor(o.available / slotMinutes)) : 0;
  return {
    needed: o.count * slotMinutes, slotMinutes, available: o.available, complete,
    outstanding: o.count - complete, unusedMinutes: o.available - complete * slotMinutes,
  };
}

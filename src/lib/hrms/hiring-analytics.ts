// src/lib/hrms/hiring-analytics.ts — the HR Analytics slice: funnels, cohorts and status at a cut-off.
//
// From the practical reference (Book 1 pp. 43-46). Three rules a dashboard here must keep:
//   - count DISTINCT applications after joins; a repeated event never counts twice;
//   - never sum overlapping milestones, and derive current status from the latest event rather
//     than by subtracting milestones (which only works when nobody skipped a stage or exited);
//   - a rate with a zero denominator is "no eligible cases", never 0% and never NaN.

export type Stage = 'received' | 'screened' | 'interviewed' | 'offered' | 'accepted' | 'joined' | 'withdrawn' | 'declined';
export const FUNNEL: readonly Stage[] = Object.freeze(['received', 'screened', 'interviewed', 'offered', 'accepted', 'joined']);

export interface StageEvent { eventId: number; appId: string; stage: Stage; at: number }

export type Rate = { numerator: number; denominator: number; percent: number } | { numerator: number; denominator: 0; percent: null; note: 'no eligible cases' };

export function rate(numerator: number, denominator: number): Rate {
  if (denominator === 0) return { numerator, denominator: 0, percent: null, note: 'no eligible cases' };
  return { numerator, denominator, percent: Math.round((numerator / denominator) * 10000) / 100 };
}

/** Remove repeated event IDs. An identical retry is the same event; a conflicting payload is reported. */
export function dedupeEvents(events: StageEvent[]): { events: StageEvent[]; conflicts: number[] } {
  const byId = new Map<number, StageEvent>();
  const conflicts: number[] = [];
  for (const e of events) {
    const prev = byId.get(e.eventId);
    if (!prev) { byId.set(e.eventId, e); continue; }
    if (prev.appId !== e.appId || prev.stage !== e.stage || prev.at !== e.at) conflicts.push(e.eventId);
  }
  return { events: [...byId.values()], conflicts };
}

/** Distinct applications that ever reached each milestone. */
export function milestones(events: StageEvent[]): Record<string, number> {
  const { events: clean } = dedupeEvents(events);
  const reached: Record<string, Set<string>> = {};
  for (const s of FUNNEL) reached[s] = new Set();
  for (const e of clean) if (reached[e.stage]) reached[e.stage].add(e.appId);
  const out: Record<string, number> = {};
  for (const s of FUNNEL) out[s] = reached[s].size;
  return out;
}

/** The latest stage per application at a cut-off. Filter by cut-off BEFORE ranking; higher event ID breaks ties. */
export function statusAt(events: StageEvent[], cutoff: number): Map<string, Stage> {
  const { events: clean } = dedupeEvents(events);
  const latest = new Map<string, StageEvent>();
  for (const e of clean) {
    if (e.at > cutoff) continue;
    const cur = latest.get(e.appId);
    if (!cur || e.at > cur.at || (e.at === cur.at && e.eventId > cur.eventId)) latest.set(e.appId, e);
  }
  return new Map([...latest].map(([k, v]) => [k, v.stage]));
}

/**
 * Current status split when nobody skipped a stage or exited: each milestone minus the next. With
 * 100 / 60 / 30 / 12 / 9 / 6 that is 40, 30, 18, 3, 3 and 6, which sum to 100. With exits, use
 * statusAt() instead; this function refuses a funnel that is not monotonic.
 */
export function statusSplitFromMilestones(m: number[]): number[] {
  for (let i = 1; i < m.length; i++) if (m[i] > m[i - 1]) throw new Error('Milestones must not increase down the funnel.');
  return m.map((v, i) => (i < m.length - 1 ? v - m[i + 1] : v));
}

/** Mean and median side by side: one long wait moves the mean, not the median. */
export function waitSummary(days: number[]): { mean: number; median: number } {
  if (!days.length) throw new Error('No waits.');
  const sorted = [...days].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { mean: days.reduce((a, b) => a + b, 0) / days.length, median };
}

export interface Cohort { applications: number; screened: number; interviewed: number }

/** Compare two cohorts' conversion, in percentage points, with each rate's numerator and denominator kept. */
export function compareCohorts(a: Cohort, b: Cohort) {
  const screenA = rate(a.screened, a.applications), screenB = rate(b.screened, b.applications);
  const interviewA = rate(a.interviewed, a.screened), interviewB = rate(b.interviewed, b.screened);
  const pp = (x: Rate, y: Rate) => (x.percent === null || y.percent === null ? null : Math.round((y.percent - x.percent) * 100) / 100);
  return { screenA, screenB, interviewA, interviewB, screenChangePoints: pp(screenA, screenB), interviewChangePoints: pp(interviewA, interviewB) };
}

// src/lib/hrms/assessment.ts — evidence-weighted seniority and panel disagreement (Book 2 pp. 6-7).
//
// A proposed calibration tool, not a decision. The weighted total does not compensate for a missing
// essential dimension and does not replace a documented level decision by the hiring manager.

/** Anchors: 1 bounded tasks with guidance; 2 owns routine work; 3 handles ambiguity; 4 sets direction. */
export type Rating = 1 | 2 | 3 | 4 | 'unverified';

export interface Dimension { key: string; label: string; weight: number; essential: boolean }

/** The nine dimensions and weights from the procedure, in its order. Weights total 100. */
export const SENIORITY_DIMENSIONS: readonly Dimension[] = Object.freeze([
  { key: 'depth', label: 'Technical or functional depth', weight: 20, essential: true },
  { key: 'judgement', label: 'Complexity and judgement', weight: 10, essential: true },
  { key: 'autonomy', label: 'Autonomy', weight: 10, essential: false },
  { key: 'impact', label: 'Scope and measurable impact', weight: 15, essential: true },
  { key: 'reliability', label: 'Reliability and quality', weight: 10, essential: false },
  { key: 'risk', label: 'Risk and accountability', weight: 10, essential: false },
  { key: 'communication', label: 'Cross-team communication', weight: 10, essential: false },
  { key: 'mentoring', label: 'Mentoring or knowledge transfer', weight: 5, essential: false },
  { key: 'strategy', label: 'Strategic thinking', weight: 10, essential: false },
]);

export type WeightedResult =
  | { complete: true; score: number; scoreText: string }
  | { complete: false; unverified: string[]; reason: string };

/**
 * The weighted rating out of 4. Each rating times its percentage, summed. A dimension marked
 * 'unverified' is a follow-up question, not a zero: when an ESSENTIAL dimension lacks evidence the
 * result is incomplete rather than a lower number.
 */
export function weightedSeniority(ratings: Record<string, Rating>, dims: readonly Dimension[] = SENIORITY_DIMENSIONS): WeightedResult {
  const total = dims.reduce((n, d) => n + d.weight, 0);
  if (total !== 100) return { complete: false, unverified: [], reason: 'The dimension weights must total 100%.' };
  const unverified = dims.filter((d) => ratings[d.key] === undefined || ratings[d.key] === 'unverified').map((d) => d.key);
  const missingEssential = dims.filter((d) => d.essential && unverified.includes(d.key));
  if (unverified.length) {
    return { complete: false, unverified,
      reason: missingEssential.length
        ? 'Essential evidence is missing for ' + missingEssential.map((d) => d.label).join(', ') + '. Ask a follow-up instead of assigning zero.'
        : 'Some dimensions are unverified. Ask a follow-up instead of assigning zero.' };
  }
  // Integer arithmetic in hundredths: rating x weight sums to an integer number of hundredths.
  const hundredths = dims.reduce((n, d) => n + (ratings[d.key] as number) * d.weight, 0);
  const score = hundredths / 100;
  return { complete: true, score, scoreText: score.toFixed(2) };
}

/**
 * Two reviewers 2 or more points apart on a four-point dimension must revisit the evidence: find the
 * conflicting observation, ask one targeted follow-up or involve an independent reviewer. Averaging
 * the two away is exactly what this prevents.
 */
export function disagreements(a: Record<string, Rating>, b: Record<string, Rating>, threshold = 2): string[] {
  const out: string[] = [];
  for (const k of Object.keys(a)) {
    const x = a[k], y = b[k];
    if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) >= threshold) out.push(k);
  }
  return out;
}

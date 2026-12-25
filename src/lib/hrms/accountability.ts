// src/lib/hrms/accountability.ts — preparation records, deadline counting, and what may follow.
//
// From the procedures (Book 2 pp. 23-25). Three rules shape every function here:
//
//   1. URGENT REPORTING IS NEVER BLOCKED. A privacy concern, a safety issue or a grievance is
//      recorded immediately; the preparation record is completed afterwards, once it is safe.
//   2. NOTHING HERE DECIDES A CONSEQUENCE. A confirmed avoidable failure can be REFERRED to an
//      authorised human reviewer. No function returns a warning, a pay change or a rating.
//   3. NO INVENTED REVIEW WINDOW. The fourth verified unjustified deadline failure triggers a
//      management review only inside a review window that somebody approved. Without one, the
//      count is reported and nothing is triggered.

export type RecordKind = 'strategy-proposal' | 'decision-request' | 'blocker' | 'urgent-report';

export interface PreparationRecord {
  kind: RecordKind;
  /** The outcome sought, who asked, by when, constraints and who has authority. */
  decision?: string;
  /** What was checked and who was consulted, with references. */
  evidence?: string[];
  /** Safe actions already tried, and their result. */
  attempts?: string[];
  constraints?: string;
  /** At least one viable alternative, OR a reasoned statement that no safe alternative exists. */
  alternatives?: string[];
  noSafeAlternativeReason?: string;
  /** Plan B and what triggers switching to it. */
  fallback?: string;
  fallbackTrigger?: string;
  /** Plan C: what happens if the fallback also fails. */
  secondFallback?: string;
  nextOwner?: string;
  /** When the next update will be given (ISO). */
  nextUpdateAt?: string;
}

export interface RecordCheck {
  /** True when the record may go forward now. An urgent report always may. */
  accepted: boolean;
  /** Missing items, each as a correction the author can act on. */
  missing: string[];
  /** For an urgent report: the parts to complete afterwards, without delaying the report. */
  completeAfterwards: string[];
}

const blank = (v?: string | null) => !v || !String(v).trim();
const none = (v?: string[]) => !v || !v.some((x) => String(x || '').trim());

/** Check a preparation record. Returns corrections, never a verdict about the person. */
export function checkPreparation(r: PreparationRecord): RecordCheck {
  const missing: string[] = [];
  if (blank(r.decision)) missing.push('State the decision: outcome, requester, deadline, constraints and who has authority.');
  if (none(r.evidence)) missing.push('Show what was checked and who was consulted, with dates and references.');
  if (none(r.attempts)) missing.push('Record the safe actions already tried and their result.');
  if (blank(r.constraints)) missing.push('Name the constraints.');
  if (none(r.alternatives) && blank(r.noSafeAlternativeReason)) missing.push('Compare at least one viable alternative, or explain why no safe alternative exists.');
  if (blank(r.fallback) || blank(r.fallbackTrigger)) missing.push('Name the fallback and the trigger for switching to it.');
  if (blank(r.secondFallback)) missing.push('Say what happens if the fallback also fails.');
  if (blank(r.nextOwner)) missing.push('Name the next owner.');
  if (blank(r.nextUpdateAt) || Number.isNaN(Date.parse(String(r.nextUpdateAt)))) missing.push('Give the time of the next update.');
  if (r.kind === 'urgent-report') return { accepted: true, missing: [], completeAfterwards: missing };
  return { accepted: missing.length === 0, missing, completeAfterwards: [] };
}

// ── after a failure ──────────────────────────────────────────────────────────────────────────────

export interface FailureFacts {
  /** Did the person have instructions, access, reasonable capacity and authority? */
  hadInstructions: boolean;
  hadAccess: boolean;
  hadCapacity: boolean;
  hadAuthority: boolean;
  /** Something outside their control: an external event, an unavailable tool, a late assignment. */
  externalCause: boolean;
  /** Did they report the problem, with evidence, before the deadline? */
  reportedInTime: boolean;
  /** Was the preparation requirement actually unmet (not merely a field left blank)? */
  preparationUnmet: boolean;
}

export type FailureFinding = 'genuine-blocker' | 'avoidable-failure' | 'needs-explanation';

/**
 * Classify what happened, for a human reviewer. A genuine blocker reported in time is protected and
 * counts against nobody. An avoidable failure needs ALL of: instructions, access, capacity,
 * authority, no external cause and an unmet requirement. Anything short of that needs the person's
 * explanation first. The finding is advice to a reviewer; it is not an outcome.
 */
export function classifyFailure(f: FailureFacts): { finding: FailureFinding; reviewerNote: string } {
  if (f.externalCause || !f.hadAccess || !f.hadAuthority || !f.hadCapacity) {
    return { finding: 'genuine-blocker', reviewerNote: f.reportedInTime
      ? 'A legitimate blocker, reported in time. Protected: no adverse record follows from it.'
      : 'A legitimate blocker. It was not reported in time; ask why before drawing any conclusion.' };
  }
  if (f.hadInstructions && f.preparationUnmet && !f.reportedInTime) {
    return { finding: 'avoidable-failure', reviewerNote: 'Instructions, access, capacity and authority were present and the preparation requirement was not met. Refer to an authorised human reviewer with the explanation, evidence, support offered and the appeal route. No automatic warning, pay change or rating.' };
  }
  return { finding: 'needs-explanation', reviewerNote: 'The facts do not establish an avoidable failure. Ask for the person\'s explanation and check for assignment delays or contradictory instructions.' };
}

// ── deadline counting ────────────────────────────────────────────────────────────────────────────

export interface DeadlineFailure {
  id: string;
  at: string;
  /** Verified by a reviewer, not inferred from a timestamp. */
  verified: boolean;
  /** Verified as unjustified after the person's explanation. */
  unjustified: boolean;
  /** Failures that are one event seen twice point at the same root, and count once. */
  relatedTo?: string | null;
  /** A preparation gap is not automatically a missed deadline. */
  kind: 'deadline' | 'preparation-gap';
}

export interface ReviewWindow { from: string; to: string; approvedBy: string | null }

export interface EscalationCheck {
  counted: number;
  /** True only with an approved window and a FOURTH counted failure inside it. */
  managementReview: boolean;
  reason: string;
}

/**
 * Count verified, unjustified deadline failures inside an approved window. More than three triggers
 * a management REVIEW on the fourth (a review, not a sanction). Related events count once;
 * preparation gaps are not deadline failures. With no approved window, nothing is triggered.
 */
export function deadlineEscalation(failures: DeadlineFailure[], window: ReviewWindow | null, threshold = 4): EscalationCheck {
  if (!window || !window.approvedBy || Number.isNaN(Date.parse(window.from)) || Number.isNaN(Date.parse(window.to))) {
    return { counted: 0, managementReview: false, reason: 'No approved review window exists, so no escalation is triggered. A window has to be approved; it is never assumed.' };
  }
  const from = Date.parse(window.from), to = Date.parse(window.to);
  const roots = new Set<string>();
  for (const f of failures) {
    if (f.kind !== 'deadline' || !f.verified || !f.unjustified) continue;
    const t = Date.parse(f.at);
    if (!(t >= from && t <= to)) continue;
    roots.add(f.relatedTo || f.id);
  }
  const counted = roots.size;
  const managementReview = counted >= threshold;
  return { counted, managementReview,
    reason: managementReview
      ? counted + ' verified unjustified deadline failures in the approved window. A management review is due; it decides, and the person is heard first.'
      : counted + ' verified unjustified deadline failure(s) in the approved window. Below the review threshold.' };
}

// ── the fallback ladder ──────────────────────────────────────────────────────────────────────────

export interface PlanStep { name: 'A' | 'B' | 'C'; deadline: number | null; action: string }

/**
 * Which plan is active at a moment (Book 2 p. 24): Plan A until its confirmation deadline, Plan B
 * until its own, then Plan C. A plan that succeeded stops the ladder. Times are seconds since midnight.
 */
export function activePlan(steps: PlanStep[], now: number, succeeded: 'A' | 'B' | 'C' | null): PlanStep['name'] | 'done' {
  if (succeeded) return 'done';
  for (const s of steps) if (s.deadline === null || now <= s.deadline) return s.name;
  return steps[steps.length - 1].name;
}

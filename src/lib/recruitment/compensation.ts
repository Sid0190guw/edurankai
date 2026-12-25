// src/lib/recruitment/compensation.ts — WHAT A CANDIDATE IS TOLD ABOUT PAY BEFORE THEY APPLY, AND HOW
// VARIABLE PAY IS EARNED.
//
// Four rules from the recruitment specification, each a function here:
//
//   1. disclosureBeforeApply(): responsibilities, the schedule, the acceptance criteria and, for every
//      paid role, an APPROVED pay range are shown before the Apply button. A role that cannot show
//      them is not ready to take applications.
//   2. packageProblems(): pay is shown in its parts (fixed, variable including a possible zero,
//      commission, benefits, target and the attainable maximum), never as one figure that hides how
//      much of it is uncertain. A paid range rests on at least three current, linked sources in one
//      currency and period; a stale or unsupported range is held for review. Unpaid is said plainly.
//   3. planProblems() and incentivePayout(): variable pay follows a plan written BEFORE the work, with
//      task weights, evidence, deadlines, a reviewer, partial credit and quality rules. Zero qualifying
//      delivery can mean zero variable pay. External delays move the deadline; a reply outside the
//      person's slot is never penalised. Fixed pay and pay for time worked are never touched here.
//   4. contractProblems(): a genuine independent contract discloses milestone fees, acceptance,
//      revisions and settlement.
//
// Money is integer paise. Nothing here sets anybody's pay: it checks what a person proposes.
import { checkAgainstBand, type BenchmarkSource } from '@/lib/hrms/pay';

export type PayPeriod = 'hour' | 'day' | 'month' | 'year';

export interface PayRange { min: number; max: number }

export interface PayPackage {
  unpaid: boolean;
  currency: string;
  period: PayPeriod;
  fixed: PayRange | null;
  /** Variable pay. The minimum may be 0 and must be stated even then. */
  variable: PayRange | null;
  /** How commission is earned, in words, or null when there is none. */
  commission: string | null;
  benefits: string[];
  /** Total at target. */
  target: number | null;
  /** The most a person can earn, or null for "no cap", which must then be said. */
  attainableMax: number | null;
  approvedBy: string | null;
  approvedOn: string | null;
  /** When the range must be looked at again. */
  reviewBy: string | null;
  sources: BenchmarkSource[];
}

/** Every problem with a package, as a sentence. Empty means it may be shown. */
export function packageProblems(p: PayPackage, todayIso: string): string[] {
  const out: string[] = [];
  if (p.unpaid) {
    if (p.fixed || p.variable || p.commission) out.push('An unpaid role cannot also state pay. Remove the figures or mark it paid.');
    return out;
  }
  if (!p.fixed) out.push('A paid role states its fixed pay range.');
  else if (!(p.fixed.min >= 0 && p.fixed.max >= p.fixed.min)) out.push('The fixed range must run from a minimum up to a maximum.');
  if (p.variable && !(p.variable.min >= 0 && p.variable.max >= p.variable.min)) out.push('The variable range must run from a stated minimum (zero is allowed) up to a maximum.');
  if (p.target != null && p.attainableMax != null && p.target > p.attainableMax) out.push('The target cannot exceed the attainable maximum.');
  if (p.attainableMax == null && (p.variable || p.commission)) out.push('State the attainable maximum, or say plainly that there is no cap.');
  if (p.fixed && p.variable && p.attainableMax != null && !p.commission && p.attainableMax !== p.fixed.max + p.variable.max) {
    out.push('The attainable maximum should equal the top of the fixed range plus the top of the variable range.');
  }
  if (!String(p.approvedBy || '').trim() || Number.isNaN(Date.parse(String(p.approvedOn || '')))) out.push('The range has not been approved by a named person on a date.');
  if (p.reviewBy && String(p.reviewBy).slice(0, 10) < todayIso.slice(0, 10)) out.push('The range was due for review on ' + String(p.reviewBy).slice(0, 10) + '. Hold it until it is reviewed.');
  if (p.fixed) {
    const matched = p.sources.filter((s) => s.currency === p.currency && s.period === p.period);
    if (matched.length < p.sources.length) out.push('Some sources are in another currency or period. Normalise them first.');
    try {
      const band = checkAgainstBand(p.fixed.max, matched, todayIso);
      if (band.stale.length) out.push(band.stale.length + ' source(s) are more than a year old. The band is stale; hold it for review.');
      if (p.fixed.min > band.q3 || p.fixed.max < band.q1) out.push('The fixed range sits outside the middle half of the sources. It needs a reviewed reason.');
    } catch (e: any) {
      out.push(String(e?.message || 'The sources do not support a band.') + ' Hold the figure for review.');
    }
  }
  return out;
}

/** The headline a public page shows first. Unpaid is a word, not an absence. */
export function payHeadline(p: PayPackage | null): string {
  if (!p) return 'Pay not stated';
  if (p.unpaid) return 'Unpaid';
  const f = p.fixed ? p.currency + ' ' + p.fixed.min.toLocaleString('en-IN') + ' to ' + p.fixed.max.toLocaleString('en-IN') + ' a ' + p.period : 'Pay range not set';
  const v = p.variable ? '; variable ' + p.variable.min.toLocaleString('en-IN') + ' to ' + p.variable.max.toLocaleString('en-IN') + (p.variable.min === 0 ? ' (can be zero)' : '') : '';
  return f + v;
}

export interface Disclosure {
  responsibilities: string[];
  schedule: string | null;
  acceptanceCriteria: string[];
  paid: boolean;
  pay: PayPackage | null;
}

export function disclosureBeforeApply(d: Disclosure, todayIso: string): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  const any = (a: string[]) => a.some((x) => String(x || '').trim());
  if (!any(d.responsibilities)) missing.push('Responsibilities');
  if (!String(d.schedule || '').trim()) missing.push('Schedule');
  if (!any(d.acceptanceCriteria)) missing.push('Acceptance criteria: how the work is judged');
  if (d.paid) {
    if (!d.pay || d.pay.unpaid) missing.push('An approved pay range');
    else for (const p of packageProblems(d.pay, todayIso)) missing.push('Pay: ' + p);
  }
  return { complete: missing.length === 0, missing };
}

// ── variable pay ─────────────────────────────────────────────────────────────────────────────────

export interface IncentiveTask {
  key: string;
  title: string;
  /** Percentage of the pool. The weights of a plan total 100. */
  weight: number;
  /** What counts as delivered, observably. */
  evidence: string;
  deadline: string;
  reviewer: string;
  /** 'none': all or nothing. 'proportional': credit in proportion to the accepted share delivered. */
  partialCredit: 'none' | 'proportional';
  qualityRule: string;
}

export interface IncentivePlan {
  /** When the plan was written. It must be before the period starts. */
  definedOn: string;
  periodStart: string;
  poolPaise: number;
  payoutRule: string;
  tasks: IncentiveTask[];
}

export function planProblems(plan: IncentivePlan): string[] {
  const out: string[] = [];
  if (Number.isNaN(Date.parse(plan.definedOn)) || Number.isNaN(Date.parse(plan.periodStart))) out.push('Give the date the plan was written and the date the period starts.');
  else if (plan.definedOn.slice(0, 10) > plan.periodStart.slice(0, 10)) out.push('The plan was written after the period began. Rules for variable pay are set in advance.');
  if (!Number.isInteger(plan.poolPaise) || plan.poolPaise < 0) out.push('The pool is a whole, non-negative amount in paise.');
  if (!plan.payoutRule.trim()) out.push('State when and how the payout is made.');
  if (!plan.tasks.length) out.push('A plan has at least one task.');
  const total = plan.tasks.reduce((n, t) => n + t.weight, 0);
  if (plan.tasks.length && total !== 100) out.push('Task weights total ' + total + '%; they must total 100%.');
  const keys = new Set<string>();
  for (const t of plan.tasks) {
    const name = t.title || t.key;
    if (keys.has(t.key)) out.push('Task key ' + t.key + ' is used twice.');
    keys.add(t.key);
    if (!Number.isInteger(t.weight) || t.weight <= 0) out.push(name + ': the weight is a whole percentage above zero.');
    if (!t.evidence.trim()) out.push(name + ': say what evidence shows it delivered.');
    if (Number.isNaN(Date.parse(t.deadline))) out.push(name + ': give a deadline.');
    if (!t.reviewer.trim()) out.push(name + ': name the reviewer.');
    if (!t.qualityRule.trim()) out.push(name + ': state the quality rule.');
  }
  return out;
}

export interface Delivery {
  taskKey: string;
  /** Accepted share delivered, as a whole percentage 0 to 100. */
  deliveredPercent: number;
  qualityMet: boolean;
  deliveredOn: string | null;
  /** Days of delay caused by something outside the person's control. They move the deadline. */
  externalDelayDays: number;
  /** Responded outside their agreed slot. Recorded, and never a reason to reduce pay. */
  offSlotResponse: boolean;
  /** The reviewer's decision. Null while the review is pending. */
  reviewerAccepted: boolean | null;
}

export interface Payout {
  perTask: { key: string; paise: number; status: 'earned' | 'partly earned' | 'not earned' | 'awaiting review'; reason: string }[];
  totalPaise: number;
  /** Paise left over by whole-paisa division; the signed terms decide what happens to them. */
  remainderNote: string | null;
}

const addDays = (iso: string, days: number) => new Date(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

/**
 * Variable pay for a period under a plan. Only the variable pool is computed: fixed pay and pay for
 * time worked are outside this function and cannot be reduced by it.
 */
export function incentivePayout(plan: IncentivePlan, deliveries: Delivery[]): Payout {
  const problems = planProblems(plan);
  if (problems.length) throw new Error('The plan is not complete: ' + problems[0]);
  const perTask: Payout['perTask'] = [];
  let total = 0n, remainder = 0n;
  for (const t of plan.tasks) {
    const d = deliveries.find((x) => x.taskKey === t.key);
    if (!d || d.deliveredPercent <= 0) { perTask.push({ key: t.key, paise: 0, status: 'not earned', reason: 'Nothing qualifying was delivered, so this task earns no variable pay.' }); continue; }
    if (d.reviewerAccepted === null) { perTask.push({ key: t.key, paise: 0, status: 'awaiting review', reason: 'Waiting for ' + t.reviewer + ' to review the evidence.' }); continue; }
    if (!d.reviewerAccepted || !d.qualityMet) { perTask.push({ key: t.key, paise: 0, status: 'not earned', reason: 'Not accepted against the quality rule: ' + t.qualityRule + ' The person may appeal the review.' }); continue; }
    const due = addDays(t.deadline, Math.max(0, d.externalDelayDays));
    if (!d.deliveredOn || d.deliveredOn.slice(0, 10) > due) {
      perTask.push({ key: t.key, paise: 0, status: 'not earned', reason: 'Delivered after the deadline' + (d.externalDelayDays > 0 ? ', which was already moved by ' + d.externalDelayDays + ' day(s) of external delay' : '') + '.' });
      continue;
    }
    const pct = Math.min(100, Math.max(0, Math.round(d.deliveredPercent)));
    const credit = t.partialCredit === 'proportional' ? pct : (pct >= 100 ? 100 : 0);
    if (credit === 0) { perTask.push({ key: t.key, paise: 0, status: 'not earned', reason: 'This task pays only when delivered in full, and ' + pct + '% was delivered.' }); continue; }
    const num = BigInt(plan.poolPaise) * BigInt(t.weight) * BigInt(credit);
    const paise = num / 10000n;
    remainder += num % 10000n;
    total += paise;
    const notes = [credit === 100 ? 'Delivered and accepted.' : credit + '% credit for the accepted share delivered.'];
    if (d.externalDelayDays > 0) notes.push('The deadline moved by ' + d.externalDelayDays + ' day(s) of external delay.');
    if (d.offSlotResponse) notes.push('A reply outside the agreed slot was recorded and did not reduce anything.');
    perTask.push({ key: t.key, paise: Number(paise), status: credit === 100 ? 'earned' : 'partly earned', reason: notes.join(' ') });
  }
  return { perTask, totalPaise: Number(total), remainderNote: remainder > 0n ? 'A fraction of a paisa remains after whole-paisa division; the signed terms decide its treatment.' : null };
}

// ── independent contracts ────────────────────────────────────────────────────────────────────────

export interface Milestone { name: string; feePaise: number; acceptanceCriteria: string; revisionsIncluded: number | null; dueOn: string | null }

export function contractProblems(c: { milestones: Milestone[]; settlementDays: number | null; currency: string; controlsOwnHoursAndTools: boolean }): string[] {
  const out: string[] = [];
  if (!c.controlsOwnHoursAndTools) out.push('The contractor would not control their own hours and tools, so this is not a genuine independent contract. Use an employment engagement.');
  if (!c.milestones.length) out.push('List the milestones and the fee for each.');
  for (const m of c.milestones) {
    const n = m.name || 'A milestone';
    if (!Number.isInteger(m.feePaise) || m.feePaise <= 0) out.push(n + ': state its fee.');
    if (!m.acceptanceCriteria.trim()) out.push(n + ': state how it is accepted.');
    if (m.revisionsIncluded == null || m.revisionsIncluded < 0) out.push(n + ': state how many revisions are included.');
    if (!m.dueOn || Number.isNaN(Date.parse(m.dueOn))) out.push(n + ': give a due date.');
  }
  if (c.settlementDays == null || c.settlementDays <= 0) out.push('State within how many days an accepted milestone is paid.');
  if (!c.currency.trim()) out.push('State the currency.');
  return out;
}

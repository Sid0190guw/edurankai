// src/lib/decisions/registry-rule.ts — THE RULES OF THE DECISION REGISTRY, AS DATA. (Directive XXII,
// sections 21 to 29; slice B1 of docs/enterprise-os/BUILD_PLAN_XXI_XXII.md.)
//
// PURE. No database, no imports beyond node:crypto and the pure chain arithmetic the mail governance
// log already uses. The writer (recordDecisionEvent() in src/lib/horizon/governance/ledger.ts) asks
// this file every question before it sends a statement, and the verifier asks it again of every row
// it reads back, so the two can never disagree about what a valid entry is.
//
// =================================================================================================
// WHAT A ROW IS
// =================================================================================================
//
// One row of hgov_decision_log is ONE EVENT IN THE LIFE OF ONE DECISION. A decision is every row that
// shares a `decision_key`, numbered by `step` from 1. Moving a decision from "under review" to
// "approved" is a new row with from_state 'under_review' and state 'approved'; the row that said
// "under review" is never touched. That is how "maintain complete transition history" and "do not
// silently overwrite previous decisions" (XXII-24) are met: there is nothing to overwrite.
//
// Rows written by the older recordHumanDecision() in the same file carry no decision_key. They are
// the record of a person deciding on one machine reading, and every reader below tells the two apart.
//
// =================================================================================================
// WHAT THIS FILE DECIDES, AND WHAT IT LEAVES TO THE CALLER
// =================================================================================================
//
// Decided here:  the categories (XXII-22) and what each one needs; the eighteen states and which move
//                to which (XXII-24); when a written reason is required (XXII-26, 28); what an override
//                must carry (XXII-28); the content hash of a row and the verdict over a run of rows
//                (XXII-29).
// Left to the caller: whether the person may take the decision at all. The registry records who
//                acted and under which authority they say they acted (`acted_via`, `authority_ref`);
//                it does not grant or check authority. Permission checks stay where they are, at the
//                screen and in the engine that performs the act.
import { createHash, randomUUID } from 'node:crypto';
import { GENESIS_HASH, canonicalJson, chainHash, verifyChain, type ChainVerdict } from '@/lib/mailgov/audit-chain';

export { GENESIS_HASH };

/** The site switch the writer asks. Added to /admin/feature-flags by the first slice that calls the writer. */
export const DECISION_REGISTRY_SWITCH = 'decisionsRegistry';

/** The shortest reason that counts as one. The same floor as the older decision log (MIN_RATIONALE). */
export const MIN_REASON = 15;

/** The value retention writes over subject_id when it anonymises a row (src/lib/horizon/governance/retention.ts). */
export const ANONYMISED_SUBJECT = 'anonymised';

// -------------------------------------------------------------------------------------------------
// 1. THE LIFECYCLE (XXII-24)
// -------------------------------------------------------------------------------------------------

export const DECISION_STATES = [
  'proposed',
  'under_verification',
  'under_review',
  'awaiting_approval',
  'clarification_requested',
  'revision_requested',
  'conditionally_approved',
  'approved',
  'rejected',
  'deferred',
  'escalated',
  'scheduled',
  'implemented',
  'implementation_failed',
  'under_outcome_review',
  'reversed',
  'superseded',
  'closed',
] as const;
export type DecisionState = (typeof DECISION_STATES)[number];

export const DECISION_STATE_LABELS: { [K in DecisionState]: string } = {
  proposed: 'Proposed',
  under_verification: 'Under verification',
  under_review: 'Under review',
  awaiting_approval: 'Awaiting approval',
  clarification_requested: 'Clarification requested',
  revision_requested: 'Revision requested',
  conditionally_approved: 'Conditionally approved',
  approved: 'Approved',
  rejected: 'Rejected',
  deferred: 'Deferred',
  escalated: 'Escalated',
  scheduled: 'Scheduled',
  implemented: 'Implemented',
  implementation_failed: 'Implementation failed',
  under_outcome_review: 'Under outcome review',
  reversed: 'Reversed',
  superseded: 'Superseded',
  closed: 'Closed',
};

/**
 * from -> the states it may move to. The same shape as TRANSITIONS in src/lib/workflow.ts.
 *
 * Read the absences:
 *   - NOTHING LEAVES `superseded`. A decision replaced by a correction stays replaced; the correction
 *     is a new decision whose `override_of` names this one.
 *   - `closed` moves only to `superseded`. A closed decision can still be corrected (a certificate
 *     issued and later found wrong), and the correction must be able to say what it replaced.
 *   - `reversed` moves only to `closed`. Undoing a decision is itself the end of it; doing something
 *     else afterwards is a new decision.
 *   - There is no edge back to `proposed` except from `revision_requested` and `deferred`, the two
 *     states that hand the decision back to whoever proposed it.
 */
const TRANSITIONS: { [K in DecisionState]: DecisionState[] } = {
  proposed: ['under_verification', 'under_review', 'awaiting_approval', 'clarification_requested', 'revision_requested',
    'conditionally_approved', 'approved', 'rejected', 'deferred', 'escalated', 'superseded', 'closed'],
  under_verification: ['under_review', 'awaiting_approval', 'clarification_requested', 'revision_requested',
    'conditionally_approved', 'approved', 'rejected', 'deferred', 'escalated', 'superseded', 'closed'],
  under_review: ['under_verification', 'awaiting_approval', 'clarification_requested', 'revision_requested',
    'conditionally_approved', 'approved', 'rejected', 'deferred', 'escalated', 'superseded', 'closed'],
  awaiting_approval: ['under_review', 'clarification_requested', 'revision_requested', 'conditionally_approved',
    'approved', 'rejected', 'deferred', 'escalated', 'superseded', 'closed'],
  clarification_requested: ['under_verification', 'under_review', 'awaiting_approval', 'rejected', 'deferred',
    'escalated', 'superseded', 'closed'],
  revision_requested: ['proposed', 'under_verification', 'under_review', 'awaiting_approval', 'rejected', 'deferred',
    'superseded', 'closed'],
  conditionally_approved: ['approved', 'rejected', 'scheduled', 'implemented', 'implementation_failed', 'escalated',
    'reversed', 'superseded', 'closed'],
  approved: ['scheduled', 'implemented', 'implementation_failed', 'reversed', 'superseded', 'closed'],
  rejected: ['escalated', 'reversed', 'superseded', 'closed'],
  deferred: ['proposed', 'under_review', 'awaiting_approval', 'rejected', 'escalated', 'superseded', 'closed'],
  escalated: ['under_review', 'awaiting_approval', 'conditionally_approved', 'approved', 'rejected', 'deferred',
    'superseded', 'closed'],
  scheduled: ['implemented', 'implementation_failed', 'deferred', 'reversed', 'superseded', 'closed'],
  implemented: ['under_outcome_review', 'reversed', 'superseded', 'closed'],
  implementation_failed: ['scheduled', 'implemented', 'escalated', 'reversed', 'superseded', 'closed'],
  under_outcome_review: ['reversed', 'superseded', 'closed'],
  reversed: ['closed'],
  superseded: [],
  closed: ['superseded'],
};

/**
 * The states a decision may START in.
 *
 * A decision opened here starts as `proposed`. One captured from a record that already holds its
 * earlier history (a settled workflow instance, a hiring decision, an issued document) may start
 * where that record now stands, but only when the row names the record (`record_ref` or
 * `workflow_instance_id`), so a reader can follow it back. Never `reversed`, `superseded` or
 * `under_outcome_review`: each of those is about an earlier state the registry would not have.
 */
export const OPENING_STATE: DecisionState = 'proposed';
export const CAPTURED_OPENING_STATES: readonly DecisionState[] = DECISION_STATES.filter(
  (s) => s !== 'reversed' && s !== 'superseded' && s !== 'under_outcome_review',
);

/** States that settle the merits. A person takes these in every category that is not automatable. */
export const DECIDING_STATES: readonly DecisionState[] = [
  'approved', 'conditionally_approved', 'rejected', 'deferred', 'reversed', 'superseded',
];

/** States that always need a written reason, in every category: each says no, not yet, or not as asked. */
export const REASONED_STATES: readonly DecisionState[] = [
  'rejected', 'reversed', 'superseded', 'conditionally_approved', 'deferred', 'escalated',
  'implementation_failed', 'clarification_requested', 'revision_requested',
];

export function isDecisionState(v: unknown): v is DecisionState {
  return typeof v === 'string' && (DECISION_STATES as readonly string[]).indexOf(v) >= 0;
}

export interface DecisionTransitionCheck {
  ok: boolean;
  /** Null when ok. A sentence for a person. */
  reason: string | null;
  /** Where the decision CAN go from here. */
  allowed: DecisionState[];
}

/**
 * May a decision move from one state to the other?
 *
 * Returns an OBJECT, as canTransition() in src/lib/workflow.ts does: `if (canDecisionTransition(a, b))`
 * is always true. Read `.ok`.
 */
export function canDecisionTransition(from: string, to: string): DecisionTransitionCheck {
  if (!isDecisionState(from)) return { ok: false, reason: 'The decision is in a state the registry does not recognise.', allowed: [] };
  if (!isDecisionState(to)) return { ok: false, reason: '"' + String(to) + '" is not a state the registry records.', allowed: [] };
  const allowed = TRANSITIONS[from];
  if (from === to) {
    return { ok: false, reason: 'The decision is already ' + DECISION_STATE_LABELS[to].toLowerCase() + '.', allowed };
  }
  if (allowed.indexOf(to) < 0) {
    return {
      ok: false,
      allowed,
      reason: allowed.length
        ? DECISION_STATE_LABELS[from] + ' does not move to ' + DECISION_STATE_LABELS[to].toLowerCase()
          + '. From here it can go to: ' + allowed.map((s) => DECISION_STATE_LABELS[s].toLowerCase()).join(', ') + '.'
        : DECISION_STATE_LABELS[from] + ' is final; it does not move to ' + DECISION_STATE_LABELS[to].toLowerCase() + '.',
    };
  }
  return { ok: true, reason: null, allowed };
}

// -------------------------------------------------------------------------------------------------
// 2. THE CATEGORIES (XXII-22)
// -------------------------------------------------------------------------------------------------

/** What a category needs, beyond what every row needs. */
export type CategoryField = 'record_ref' | 'effective_at' | 'recommendation_ref' | 'override_of';

export interface DecisionCategory {
  key: string;
  label: string;
  /** For grouping on a screen. */
  group: 'people' | 'work' | 'money' | 'recognition' | 'authority' | 'organisation' | 'governance';
  /** A reason is required on every row of this category, whatever the state (XXII-26). */
  consequential: boolean;
  /**
   * Automation may carry the decision out, but only a person may settle it: a row in a DECIDING
   * state with acted_via 'automation' is refused. The six decisions src/lib/ai-boundary.ts reserves
   * for a person (hiring, rejection, termination, promotion, compensation, discipline) are all here.
   */
  humanOnly: boolean;
  /** The subject must be a person (an employee, an applicant or an account). */
  aboutPerson: boolean;
  /** Required on every row. */
  always: CategoryField[];
  /** Required once the decision is approved or conditionally approved. */
  onApproval: CategoryField[];
}

const c = (
  key: string, label: string, group: DecisionCategory['group'],
  o: { consequential?: boolean; humanOnly?: boolean; aboutPerson?: boolean; always?: CategoryField[]; onApproval?: CategoryField[] } = {},
): DecisionCategory => ({
  key, label, group,
  consequential: o.consequential !== false,
  humanOnly: o.humanOnly !== false,
  aboutPerson: o.aboutPerson === true,
  always: o.always || [],
  onApproval: o.onApproval || [],
});

/**
 * Every category of XXII-22, in its order. The defaults are the strict ones: a reason required, a
 * person to settle it. A category is relaxed only where the entry says why it can be.
 */
export const DECISION_CATEGORIES: readonly DecisionCategory[] = Object.freeze([
  c('workforce_requirement', 'Workforce requirement', 'organisation'),
  c('position_creation', 'Position creation', 'organisation'),
  // The daily vacancy run marks a fully booked vacancy filled (src/lib/recruitment/auto-status.ts).
  c('job_publication', 'Job publication', 'organisation', { consequential: false, humanOnly: false, onApproval: ['record_ref'] }),
  c('applicant_selection', 'Applicant selection', 'people', { aboutPerson: true }),
  c('applicant_rejection', 'Applicant rejection', 'people', { aboutPerson: true }),
  c('interview_evaluation', 'Interview evaluation', 'people', { aboutPerson: true }),
  c('offer_approval', 'Offer approval', 'people', { aboutPerson: true, onApproval: ['record_ref'] }),
  // Journey steps are generated from a template and marked done as they happen.
  c('onboarding', 'Onboarding', 'people', { consequential: false, humanOnly: false, aboutPerson: true }),
  c('team_assignment', 'Team assignment', 'people', { consequential: false, aboutPerson: true }),
  c('receiving_leader_acceptance', 'Receiving-leader acceptance', 'people', { consequential: false, aboutPerson: true }),
  c('task_allocation', 'Task allocation', 'work', { consequential: false, humanOnly: false }),
  c('task_duration_estimation', 'Task duration estimation', 'work', { consequential: false, humanOnly: false }),
  // The hiring clock moves a decision deadline by rule (src/lib/hiring-clock.ts), when switched on.
  c('deadline_modification', 'Deadline modification', 'work', { consequential: false, humanOnly: false }),
  c('task_evaluation', 'Task evaluation', 'work'),
  c('contribution_approval', 'Contribution approval', 'work'),
  c('compensation_approval', 'Compensation approval', 'money', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('financial_allocation', 'Financial allocation', 'money'),
  c('procurement', 'Procurement', 'money'),
  c('professional_recognition', 'Professional recognition', 'recognition', { aboutPerson: true }),
  // The completion engine issues completion certificates when a record closes; whether it may go on
  // doing so with no person approving each one is XXII owner decision 4. Until then it is automatable.
  c('certificate_issuance', 'Certificate issuance', 'recognition', { humanOnly: false, aboutPerson: true, onApproval: ['record_ref'] }),
  c('lor_issuance', 'Letter of recommendation issuance', 'recognition', { aboutPerson: true, onApproval: ['record_ref'] }),
  c('promotion', 'Promotion', 'people', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('leadership_appointment', 'Leadership appointment', 'people', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('delegation', 'Delegation', 'authority', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('permission_modification', 'Permission modification', 'authority'),
  c('warning_issuance', 'Warning issuance', 'people', { aboutPerson: true, onApproval: ['record_ref'] }),
  c('operational_restriction', 'Operational restriction', 'people', { aboutPerson: true }),
  c('access_suspension', 'Access suspension', 'authority', { aboutPerson: true }),
  c('reinstatement', 'Reinstatement', 'people', { aboutPerson: true }),
  c('transfer', 'Transfer', 'people', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('offboarding', 'Offboarding', 'people', { aboutPerson: true, onApproval: ['effective_at'] }),
  c('research', 'Research decision', 'organisation', { consequential: false }),
  c('product', 'Product decision', 'organisation', { consequential: false }),
  c('strategic', 'Strategic decision', 'organisation'),
  c('customer_commitment', 'Customer commitment', 'organisation'),
  c('contractual', 'Contractual decision', 'organisation', { onApproval: ['record_ref'] }),
  // Automatic responses to security events (a locked account after failed sign-ins) are automation.
  c('security', 'Security decision', 'governance', { humanOnly: false }),
  c('policy_change', 'Policy change', 'governance', { onApproval: ['effective_at'] }),
  // A site switch changed on /admin/feature-flags records no reason today (src/lib/feature-flag-change.ts).
  c('system_configuration', 'System configuration change', 'governance', { consequential: false, humanOnly: false }),
  c('ai_recommendation', 'Decision on a recommendation', 'governance', { always: ['recommendation_ref'] }),
  c('manual_override', 'Manual override', 'governance', { always: ['override_of'] }),
  // "Other configurable decision categories": the label is given on the row (details.categoryLabel).
  c('other', 'Other', 'governance'),
]);

const CATEGORY_BY_KEY = new Map<string, DecisionCategory>(DECISION_CATEGORIES.map((x) => [x.key, x]));

export function decisionCategory(key: unknown): DecisionCategory | null {
  return typeof key === 'string' ? CATEGORY_BY_KEY.get(key) || null : null;
}

/** The subject kinds that name a person. */
export const PERSON_SUBJECT_KINDS: readonly string[] = ['employee', 'applicant', 'user', 'person'];

// -------------------------------------------------------------------------------------------------
// 3. AUTHORITY: HOW THE PERSON CAME TO BE ACTING (XXII-23 "delegated authority", XXII-28)
// -------------------------------------------------------------------------------------------------

/**
 * `acted_via`, the answer to "under which authority". The first three are the words
 * src/lib/workflow.ts already writes on a workflow step.
 *
 *   routed      the approver the workflow route named. Needs workflow_instance_id.
 *   delegate    standing in for someone through a temporary_delegate edge. Needs authority_ref.
 *   capability  a standing permission. Needs authority_ref (the permission key).
 *   self        the person's own position or role, with no route (a lead deciding for their team).
 *   automation  a rule carrying out a policy a person switched on or approved. Needs authority_ref
 *               (the switch or policy) and details.engine. `decided_by` is then the person
 *               accountable for that automation, and a screen must say so: it did not decide this row.
 */
export const ACTED_VIA = ['routed', 'delegate', 'capability', 'self', 'automation'] as const;
export type ActedVia = (typeof ACTED_VIA)[number];

// -------------------------------------------------------------------------------------------------
// 4. THE INPUT AND ITS CHECK
// -------------------------------------------------------------------------------------------------

export interface EvidenceRef {
  /** What sort of record: 'document', 'assessment', 'task', 'message', 'meeting', ... */
  kind: string;
  /** Where it is: 'hr_issued_documents:<id>', a path, a link. Never the content. */
  ref: string;
  label: string;
}

/** What a caller supplies. Normalised by checkDecisionEvent() before anything is hashed or written. */
export interface DecisionEventInput {
  /** Omit to open a new decision; the writer makes a key. */
  decisionKey?: string | null;
  category: string;
  state: string;
  title: string;
  description?: string | null;
  subject: { kind: string; id: string; idScheme?: string | null; organisationId?: string | null };
  decidedBy: string;
  actedVia: string;
  authorityRef?: string | null;
  rationale?: string | null;
  recommendationRef?: string | null;
  resultId?: string | null;
  /** Null when no recommendation preceded the decision. */
  agreedWithSystem?: boolean | null;
  overrideOf?: string | null;
  engineVersion?: string | null;
  policyVersion?: string | null;
  impact?: 'informational' | 'advisory' | 'high' | null;
  correlationId?: string | null;
  recordRef?: string | null;
  workflowInstanceId?: string | null;
  previousStateRef?: string | null;
  proposedStateRef?: string | null;
  finalStateRef?: string | null;
  evidence?: EvidenceRef[] | null;
  /** Acting position, department, domain, alternatives, implications, risk, follow-up, ... */
  details?: Record<string, unknown> | null;
  effectiveAt?: string | Date | null;
  reviewDueAt?: string | Date | null;
  /** An exception to a rule or policy. Needs a reason, as an override does, and is recorded on the row as details.exception. */
  exception?: boolean;
}

/** The input after checking: every field present, trimmed, in its stored form. */
export interface NormalisedDecisionEvent {
  decisionKey: string | null;
  category: string;
  state: DecisionState;
  title: string;
  description: string | null;
  subjectKind: string;
  subjectId: string;
  subjectScheme: string;
  organisationId: string;
  decidedBy: string;
  actedVia: ActedVia;
  authorityRef: string | null;
  rationale: string;
  recommendationRef: string | null;
  resultId: string | null;
  agreedWithSystem: boolean | null;
  overrideOf: string | null;
  engineVersion: string | null;
  policyVersion: string | null;
  impact: 'informational' | 'advisory' | 'high';
  correlationId: string | null;
  recordRef: string | null;
  workflowInstanceId: string | null;
  previousStateRef: string | null;
  proposedStateRef: string | null;
  finalStateRef: string | null;
  evidence: EvidenceRef[];
  details: Record<string, unknown>;
  effectiveAt: string | null;
  reviewDueAt: string | null;
  isOverride: boolean;
}

/** The latest row of the decision, as the writer read it. Null for a decision not yet opened. */
export interface DecisionTail {
  step: number;
  state: string;
  category: string;
  subjectKind: string;
  subjectId: string;
  organisationId: string;
}

export type DecisionCheck =
  | { ok: true; event: NormalisedDecisionEvent }
  | { ok: false; refusals: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z][a-z0-9_]{1,39}$/;
/** `kind:id`, the pointer shape: 'hiring_decisions:<uuid>', 'permission:leave.approve', 'feature_flag:x'. */
const REF = /^[A-Za-z][A-Za-z0-9_.-]{0,62}:\S{1,300}$/;
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$/;

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const opt = (v: unknown, max: number): string | null => text(v, max) || null;
/** Prose keeps its line breaks: a reason written in two paragraphs is stored in two. */
const prose = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
/** How long a value is once stored, by the same rule that stores it. */
const flatLength = (v: unknown): number => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().length : 0);
const proseLength = (v: unknown): number => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().length : 0);

/** An ISO timestamp with milliseconds, or null; undefined when the value is present but not a date. */
function isoOrNull(v: unknown): string | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
}

/**
 * A reason that is a reason: at least MIN_REASON characters, and words rather than a mark. "ok",
 * "yes", "approved" and a row of dots are all refused, by length or by having too few letters.
 */
export function isReason(v: unknown): boolean {
  const s = text(v, 8000);
  if (s.length < MIN_REASON) return false;
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (letters < 8) return false;
  if (new Set(s.toLowerCase().replace(/[^\p{L}]/gu, '')).size < 4) return false;
  return s.split(' ').filter((w) => /\p{L}/u.test(w)).length >= 3;
}

/** Does this row need a written reason? */
export function reasonRequired(category: DecisionCategory, state: DecisionState, o: { isOverride: boolean; exception: boolean }): boolean {
  return category.consequential || o.isOverride || o.exception || REASONED_STATES.indexOf(state) >= 0;
}

function cleanEvidence(list: unknown, refusals: string[]): EvidenceRef[] {
  if (list === null || list === undefined) return [];
  if (!Array.isArray(list)) { refusals.push('The evidence must be a list of records it points at.'); return []; }
  if (list.length > 50) { refusals.push('At most 50 pieces of evidence are recorded on one row; point at a record that lists the rest.'); return []; }
  const out: EvidenceRef[] = [];
  for (const raw of list) {
    if (flatLength((raw as any)?.kind) > 60 || flatLength((raw as any)?.ref) > 300 || flatLength((raw as any)?.label) > 500) {
      refusals.push('A piece of evidence is longer than it may be (a kind of 60 characters, a place of 300, a label of 500). Nothing is cut short: shorten it.');
      return [];
    }
    const kind = text((raw as any)?.kind, 60);
    const ref = text((raw as any)?.ref, 300);
    const label = text((raw as any)?.label, 500);
    if (!SLUG.test(kind) || !ref || !label) {
      refusals.push('Each piece of evidence needs a kind (a short word), where it is, and a label a person can read.');
      return [];
    }
    out.push({ kind, ref, label });
  }
  return out;
}

/** Details as plain JSON: no undefined, no functions, dates as strings. Refused when not an object or too large. */
function cleanDetails(v: unknown, refusals: string[]): Record<string, unknown> {
  if (v === null || v === undefined) return {};
  if (typeof v !== 'object' || Array.isArray(v)) { refusals.push('The details must be an object of named fields.'); return {}; }
  let json = '';
  try { json = JSON.stringify(v); } catch { refusals.push('The details could not be written down as data.'); return {}; }
  if (json.length > 16000) { refusals.push('The details are too long for one row; point at a record that holds them.'); return {}; }
  return JSON.parse(json);
}

/**
 * Does any string in the event, or any key of its details, hold a NUL? Postgres stores it in neither
 * TEXT nor JSONB and refuses the whole row; and NUL is the content hash's mark for an empty field
 * (NUL, declared with the hash below), which a stored one would be mistaken for.
 */
function holdsNul(v: unknown, depth = 0): boolean {
  if (typeof v === 'string') return v.indexOf(NUL) >= 0;
  if (depth > 8 || v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some((x) => holdsNul(x, depth + 1));
  return Object.entries(v as Record<string, unknown>).some(([k, x]) => k.indexOf(NUL) >= 0 || holdsNul(x, depth + 1));
}

/**
 * Check one event against every rule that does not need the database, and against the decision's
 * latest row when there is one. Returns every refusal at once, so a screen can show them together.
 *
 * `tail` is null for a decision being opened. The writer reads it inside its retry loop, so a
 * transition another request appended a moment earlier is checked against, not overwritten.
 */
export function checkDecisionEvent(input: DecisionEventInput, tail: DecisionTail | null): DecisionCheck {
  const refusals: string[] = [];
  // Said here, in words, rather than by the database as "invalid byte sequence".
  if (holdsNul(input)) {
    refusals.push('Part of this decision holds an invisible NUL character, usually from pasted text, which cannot be stored. Remove it and send it again.');
  }
  // A value longer than its place is refused, never cut: a cut pointer points somewhere else, a cut
  // key can name another decision, and a cut reason is not the reason that was given.
  const LIMITS: [number, number, string][] = [
    [flatLength(input?.title), 200, 'The title'],
    [proseLength(input?.description), 4000, 'The description'],
    [proseLength(input?.rationale), 8000, 'The reason'],
    [flatLength(input?.subject?.kind), 40, 'The subject\'s kind'],
    [flatLength(input?.subject?.id), 200, 'The subject\'s id'],
    [flatLength(input?.subject?.idScheme), 40, 'The subject\'s id scheme'],
    [flatLength(input?.subject?.organisationId), 80, 'The organisation'],
    [flatLength(input?.decisionKey), 120, 'The decision key'],
    [flatLength(input?.correlationId), 120, 'The correlation id'],
    [flatLength(input?.authorityRef), 360, 'The authority'],
    [flatLength(input?.recordRef), 360, 'The record'],
    [flatLength(input?.previousStateRef), 360, 'The previous state'],
    [flatLength(input?.proposedStateRef), 360, 'The proposed state'],
    [flatLength(input?.finalStateRef), 360, 'The final state'],
    [flatLength(input?.overrideOf), 200, 'What it overrides'],
    [flatLength(input?.recommendationRef), 200, 'The recommendation'],
    [flatLength(input?.engineVersion), 120, 'The engine version'],
    [flatLength(input?.policyVersion), 120, 'The policy version'],
  ];
  for (const [length, max, what] of LIMITS) {
    if (length > max) refusals.push(what + ' is longer than the ' + max + ' characters it may hold. Nothing is cut short: shorten it.');
  }
  const category = decisionCategory(input?.category);
  if (!category) refusals.push('"' + String(input?.category) + '" is not a decision category the registry records.');
  const state = isDecisionState(input?.state) ? input.state : null;
  if (!state) refusals.push('"' + String(input?.state) + '" is not a state the registry records.');

  const title = text(input?.title, 200);
  if (title.length < 3) refusals.push('A decision needs a title a person can read.');

  const subjectKind = text(input?.subject?.kind, 40);
  const subjectId = text(input?.subject?.id, 200);
  if (!SLUG.test(subjectKind) || !subjectId) refusals.push('A decision has to be about something: name its subject.');
  if (category?.aboutPerson && subjectKind && PERSON_SUBJECT_KINDS.indexOf(subjectKind) < 0) {
    refusals.push(category.label + ' is about a person, so its subject has to be one (' + PERSON_SUBJECT_KINDS.join(', ') + ').');
  }
  const subjectScheme = text(input?.subject?.idScheme, 40) || 'employee';
  const organisationId = text(input?.subject?.organisationId, 80) || 'org_edurankai';

  const decidedBy = text(input?.decidedBy, 40).toLowerCase();
  if (!UUID.test(decidedBy)) refusals.push('A decision must name the person who took it, or who is accountable for the automation that did.');

  const actedVia = (ACTED_VIA as readonly string[]).indexOf(String(input?.actedVia)) >= 0 ? (input.actedVia as ActedVia) : null;
  if (!actedVia) refusals.push('Say under which authority this was done: ' + ACTED_VIA.join(', ') + '.');

  const refField = (v: unknown, what: string): string | null => {
    const s = opt(v, 360);
    if (s && !REF.test(s)) refusals.push(what + ' must point at a record, as kind:id.');
    return s;
  };
  const authorityRef = refField(input?.authorityRef, 'The authority');
  const recordRef = refField(input?.recordRef, 'The record');
  const overrideOf = opt(input?.overrideOf, 200);
  const previousStateRef = refField(input?.previousStateRef, 'The previous state');
  const proposedStateRef = refField(input?.proposedStateRef, 'The proposed state');
  const finalStateRef = refField(input?.finalStateRef, 'The final state');
  const recommendationRef = opt(input?.recommendationRef, 200);

  const workflowInstanceId = opt(input?.workflowInstanceId, 40)?.toLowerCase() ?? null;
  if (workflowInstanceId && !UUID.test(workflowInstanceId)) refusals.push('The workflow instance must be named by its id.');
  const resultId = opt(input?.resultId, 40)?.toLowerCase() ?? null;
  if (resultId && !UUID.test(resultId)) refusals.push('The result must be named by its id.');

  let decisionKey: string | null = null;
  if (input?.decisionKey !== null && input?.decisionKey !== undefined && input?.decisionKey !== '') {
    decisionKey = text(input.decisionKey, 120);
    if (!KEY.test(decisionKey)) refusals.push('That is not a decision key the registry makes.');
  }
  let correlationId: string | null = null;
  if (input?.correlationId) {
    correlationId = text(input.correlationId, 120);
    if (!KEY.test(correlationId)) refusals.push('The correlation id may hold only letters, digits and . _ : -');
  }

  const evidence = cleanEvidence(input?.evidence, refusals);
  const details = cleanDetails(input?.details, refusals);

  const effectiveAt = isoOrNull(input?.effectiveAt);
  if (effectiveAt === undefined) refusals.push('The effective date is not a date.');
  const reviewDueAt = isoOrNull(input?.reviewDueAt);
  if (reviewDueAt === undefined) refusals.push('The review date is not a date.');

  const agreedWithSystem = input?.agreedWithSystem === true ? true : input?.agreedWithSystem === false ? false : null;
  if (agreedWithSystem !== null && !recommendationRef) {
    refusals.push('Agreeing or disagreeing with the system needs the recommendation it was shown.');
  }
  const isOverride = !!overrideOf || agreedWithSystem === false;
  // An exception is recorded on the row (details.exception), and a row that says it is one is held to
  // the rule for exceptions, however the caller said so.
  const exception = input?.exception === true || (details as any).exception === true;

  const impactRaw = String(input?.impact || '');
  const impact = impactRaw === 'informational' || impactRaw === 'high' ? impactRaw : 'advisory';

  const rationale = prose(input?.rationale, 8000);

  if (category && state && actedVia) {
    // Authority the row claims must be checkable.
    if (actedVia === 'routed' && !workflowInstanceId) refusals.push('A routed decision names the workflow instance that routed it.');
    if ((actedVia === 'delegate' || actedVia === 'capability' || actedVia === 'automation') && !authorityRef) {
      refusals.push(actedVia === 'delegate'
        ? 'Standing in for someone needs the delegation it rests on.'
        : actedVia === 'capability'
          ? 'Acting on a standing permission needs the permission named.'
          : 'An automated decision needs the switch or policy it runs under.');
    }
    if (actedVia === 'automation' && !text((details as any).engine, 120)) {
      refusals.push('An automated decision names the engine that took it (details.engine).');
    }
    if (actedVia === 'automation' && category.humanOnly && DECIDING_STATES.indexOf(state) >= 0) {
      refusals.push(category.label + ' is settled by a person. Automation may carry it out, not decide it, so it cannot record "'
        + DECISION_STATE_LABELS[state].toLowerCase() + '".');
    }
    if (category.key === 'other' && !text((details as any).categoryLabel, 120)) {
      refusals.push('A decision in "other" names its own category (details.categoryLabel).');
    }

    // The reason.
    if (reasonRequired(category, state, { isOverride, exception }) && !isReason(rationale)) {
      refusals.push(isOverride || exception
        ? 'An override or an exception is recorded with why, in a sentence of at least ' + MIN_REASON + ' characters.'
        : 'Record why, in a sentence of at least ' + MIN_REASON + ' characters, written at the time.');
    }

    // An override (XXII-28): what it overrides, why, and when it is looked at again. What it overrides
    // is `override_of`, or the recommendation it departs from, which the agreement check above already
    // requires; the reason is asked for just above.
    if (isOverride && !reviewDueAt) refusals.push('An override is looked at again: give the date it is reviewed.');

    // What the category needs.
    const need = (f: CategoryField): boolean =>
      f === 'record_ref' ? !recordRef
        : f === 'effective_at' ? !effectiveAt
          : f === 'recommendation_ref' ? !recommendationRef
            : !overrideOf;
    const words: { [K in CategoryField]: string } = {
      record_ref: 'the record it concerns', effective_at: 'the date it takes effect',
      recommendation_ref: 'the recommendation it decides on', override_of: 'what it overrides',
    };
    for (const f of category.always) if (need(f)) refusals.push(category.label + ' needs ' + words[f] + '.');
    if (state === 'approved' || state === 'conditionally_approved') {
      for (const f of category.onApproval) if (need(f)) refusals.push(category.label + ', once approved, needs ' + words[f] + '.');
    }

    // Where the decision is in its life.
    if (!tail) {
      if (state !== OPENING_STATE) {
        if (!recordRef && !workflowInstanceId) {
          refusals.push('A decision starts as proposed, unless it is taken from a record that already holds its history; name that record.');
        } else if (CAPTURED_OPENING_STATES.indexOf(state) < 0) {
          refusals.push('A decision cannot start as ' + DECISION_STATE_LABELS[state].toLowerCase() + ': that state is about an earlier one the registry does not hold.');
        }
      }
    } else {
      if (tail.category !== category.key) refusals.push('This decision is recorded as ' + (decisionCategory(tail.category)?.label || tail.category).toLowerCase() + '; its category does not change.');
      if (tail.subjectKind !== subjectKind || tail.subjectId !== subjectId) refusals.push('This decision is about a different subject; its subject does not change.');
      if (tail.organisationId !== organisationId) refusals.push('This decision belongs to another organisation.');
      const move = canDecisionTransition(tail.state, state);
      if (!move.ok) refusals.push(String(move.reason));
    }
  }

  if (refusals.length) return { ok: false, refusals: Array.from(new Set(refusals)) };
  return {
    ok: true,
    event: {
      decisionKey, category: category!.key, state: state!, title,
      description: prose(input?.description, 4000) || null,
      subjectKind, subjectId, subjectScheme, organisationId, decidedBy, actedVia: actedVia!,
      authorityRef, rationale, recommendationRef, resultId, agreedWithSystem, overrideOf,
      engineVersion: opt(input?.engineVersion, 120), policyVersion: opt(input?.policyVersion, 120), impact,
      correlationId, recordRef, workflowInstanceId, previousStateRef, proposedStateRef, finalStateRef,
      evidence, details: exception ? { ...details, exception: true } : details,
      effectiveAt: effectiveAt ?? null, reviewDueAt: reviewDueAt ?? null, isOverride,
    },
  };
}

/** A fresh decision key. Opaque: nothing reads meaning into it. */
export function newDecisionKey(): string {
  return 'dec_' + randomUUID();
}

// -------------------------------------------------------------------------------------------------
// 5. THE CONTENT HASH AND THE CHAIN (XXII-29)
// -------------------------------------------------------------------------------------------------
//
// The chain is the mail governance log's (src/lib/mailgov/audit-chain.ts): every chained row stores
// a content hash over its own fields, the hash of the row before it, and sha256(prev || content).
// Changing a field of one row, or removing a row, breaks every check after it. That is detection,
// not immutability: someone who can rewrite the table and every hash after a row is caught only by
// an anchor kept outside the database (registryAnchor() below). The database trigger in
// src/lib/horizon/governance/schema.ts refuses UPDATE and DELETE, so no code path here can edit a row.

/** Every stored field the content hash covers, in its stored form. */
export interface DecisionRowContent {
  id: string;
  organisationId: string;
  decisionKey: string;
  step: number;
  fromState: string | null;
  state: string;
  decision: string;
  category: string;
  title: string;
  description: string | null;
  subjectKind: string;
  subjectId: string;
  subjectScheme: string;
  decidedBy: string;
  decidedByName: string | null;
  actedVia: string;
  authorityRef: string | null;
  rationale: string;
  recommendationRef: string | null;
  resultId: string | null;
  agreedWithSystem: boolean | null;
  overrideOf: string | null;
  engineVersion: string | null;
  policyVersion: string | null;
  impact: string;
  actionTaken: string | null;
  correlationId: string;
  recordRef: string | null;
  workflowInstanceId: string | null;
  previousStateRef: string | null;
  proposedStateRef: string | null;
  finalStateRef: string | null;
  evidenceRefs: unknown;
  details: unknown;
  effectiveAt: string | null;
  reviewDueAt: string | null;
  decidedAt: string;
  ipAddress: string | null;
}

/** The format tag, first in every hash. A change to the field list below is a new tag. */
export const DECISION_HASH_FORMAT = 'hgov-decision-v1';

// Written as character codes, as audit-chain.ts does, so no reader has to find an invisible byte.
const NUL = String.fromCharCode(0);
const UNIT = String.fromCharCode(31);

/**
 * The hash over one row's own fields.
 *
 * THE FIELD ORDER IS THE FORMAT. Listed by hand rather than read off the object, so a column added
 * later does not change the hash of a row already written; a field that must be covered goes on the
 * end under a new DECISION_HASH_FORMAT. Null and the empty string hash differently (NUL), and the
 * unit separator keeps 'ab'+'c' apart from 'a'+'bc'.
 */
export function decisionContentHash(r: DecisionRowContent): string {
  const n = (v: string | null | undefined): string => (v === null || v === undefined ? NUL : String(v));
  const b = (v: boolean | null | undefined): string => (v === true ? 'true' : v === false ? 'false' : NUL);
  const parts = [
    DECISION_HASH_FORMAT,
    n(r.id), n(r.organisationId), n(r.decisionKey), String(Number(r.step)), n(r.fromState), n(r.state),
    n(r.decision), n(r.category), n(r.title), n(r.description), n(r.subjectKind), n(r.subjectId),
    n(r.subjectScheme), n(r.decidedBy), n(r.decidedByName), n(r.actedVia), n(r.authorityRef),
    n(r.rationale), n(r.recommendationRef), n(r.resultId), b(r.agreedWithSystem), n(r.overrideOf),
    n(r.engineVersion), n(r.policyVersion), n(r.impact), n(r.actionTaken), n(r.correlationId),
    n(r.recordRef), n(r.workflowInstanceId), n(r.previousStateRef), n(r.proposedStateRef),
    n(r.finalStateRef), canonicalJson(r.evidenceRefs ?? []), canonicalJson(r.details ?? {}),
    n(r.effectiveAt), n(r.reviewDueAt), n(r.decidedAt), n(r.ipAddress),
  ];
  return createHash('sha256').update(parts.join(UNIT), 'utf8').digest('hex');
}

export { chainHash };

/** A chained row as read back: its content plus the four chain columns. */
export interface StoredDecisionRow extends DecisionRowContent {
  chainSeq: number;
  contentHash: string;
  prevHash: string;
  chainHash: string;
}

export interface RegistryVerdict extends ChainVerdict {
  /** Rows whose content was recomputed and matched. */
  contentChecked: number;
  /** Rows retention anonymised: their links are checked, their content cannot be recomputed. */
  anonymised: number;
  /** The chain position of the first row whose fields no longer match its hash, or null. */
  contentMismatchAtSeq: number | null;
}

/**
 * Walk a run of chained rows and say whether it is intact.
 *
 * Two checks, both needed. The links (verifyChain() from the mail governance log): each row's hash
 * is sha256(prev || content) and each row links to the one before. The content: each row's stored
 * fields still hash to its stored content hash, which is what catches a field edited in place with
 * the hashes left alone. A row retention anonymised (subject_id written over with 'anonymised') is
 * linked but cannot have its content recomputed, and is counted rather than called tampered.
 *
 * `expectedFirstPrevHash` is GENESIS_HASH when the run starts at the first row ever written, which
 * is the only strong form: pass null to check a window, and say so where it is shown.
 */
export function verifyDecisionRows(rows: StoredDecisionRow[], expectedFirstPrevHash: string | null = GENESIS_HASH): RegistryVerdict {
  const links = verifyChain(
    rows.map((r) => ({ seq: Number(r.chainSeq), prevHash: r.prevHash, hash: r.chainHash, contentHash: r.contentHash })),
    expectedFirstPrevHash,
  );
  let contentChecked = 0;
  let anonymised = 0;
  let contentMismatchAtSeq: number | null = null;
  for (const r of [...rows].sort((a, b) => Number(a.chainSeq) - Number(b.chainSeq))) {
    if (r.subjectId === ANONYMISED_SUBJECT) { anonymised += 1; continue; }
    if (decisionContentHash(r) !== r.contentHash) { contentMismatchAtSeq = Number(r.chainSeq); break; }
    contentChecked += 1;
  }
  if (!links.ok) return { ...links, contentChecked, anonymised, contentMismatchAtSeq };
  if (contentMismatchAtSeq !== null) {
    return {
      ...links, ok: false, brokenAtSeq: contentMismatchAtSeq,
      reason: 'Entry ' + contentMismatchAtSeq + ' no longer matches its recorded hash. A field of it was changed after it was written.',
      contentChecked, anonymised, contentMismatchAtSeq,
    };
  }
  return { ...links, contentChecked, anonymised, contentMismatchAtSeq };
}

/** The line to keep somewhere this database cannot reach, as auditAnchor() does for mail. */
export function registryAnchor(head: { seq: number; hash: string } | null, at: string): string {
  if (!head) return 'EduRankAI decision registry anchor ' + at + ': chain empty.';
  return 'EduRankAI decision registry anchor ' + at + ': seq=' + head.seq + ' hash=' + head.hash;
}

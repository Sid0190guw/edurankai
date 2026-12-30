// src/lib/needs/requirement-rule.ts — THE RULES OF THE REQUIREMENT REGISTRY, AS DATA (Directive XXIII
// slice N1: XXIII-16, 17, 19, 20, 21 and 47).
//
// PURE. No database. The store (src/lib/needs/requirement-register.ts) asks this file every question
// before it sends a statement, and the pages ask it what to offer, so the two never disagree.
//
// WHAT A REQUIREMENT IS. One need of the organisation or of one person in it: more people, a skill, a
// resource, money, a safeguard. It names the unit it is about (a person, a position, a team, a project,
// a department or the whole organisation), where it came from, what is wrong now and what would be
// right, and it moves through fourteen states until it is closed with a recorded outcome. Every active
// requirement has a person accountable for it and a day by which somebody looks at it again (XXIII-20),
// and the table refuses a row that has not.
//
// WHO SEES IT. The people named on it, and nobody else: whoever raised it, the person it is about, the
// person accountable, the person carrying it out, and the people its route named. There is no standing
// permission over every requirement; the founder's view of them all is slice N5.
//
// WHO DECIDES IT. Only the people its route named approve, reject or defer it: never the person it is
// about, never an internship, and never whoever raised it approving their own. Being accountable for it
// is not enough. The person accountable moves it along, but a requirement cannot be handed to somebody
// chosen to approve it, because who decides comes from the organisation graph, not from whoever holds it.
// Its details change only before it is approved, and nothing reaches the work without an approval.
//
// ROUTING (XXIII-21). Each category names the kinds of authority it goes to, in order; the route module
// finds the actual people from the organisation graph at the time it is raised, never a fixed person.
// A kind with no person behind it says why, and the requirement still has someone accountable: the
// first person the route found, or the person who raised it.
import { isReason, MIN_REASON } from '@/lib/decisions/registry-rule';

export { isReason, MIN_REASON };

// -------------------------------------------------------------------------------------------------
// 1. CATEGORIES (XXIII-16)
// -------------------------------------------------------------------------------------------------

/**
 * The kinds of authority a requirement is routed to. Each is resolved per requirement:
 *
 *   unit_authority    the person who answers for the unit: a person's reporting manager, the head of a
 *                     department (or of the department a team or a position sits in), a project's manager
 *   senior_authority  the person the unit authority reports to; with no unit authority, the owner of the
 *                     'requirements.executive' approval domain
 *   hr_desk           the owner of the HR desk ('helpdesk.hr', then 'helpdesk'), as HR tickets are routed
 *   technical         the owner of the IT desk ('helpdesk.it', then 'helpdesk')
 *   finance           the owner of the finance desk ('helpdesk.finance', then 'helpdesk')
 *   procurement       the owner of the 'procurement' approval domain, as purchases are routed
 *   learning, recognition, security, compliance
 *                     the owner of the 'requirements.<kind>' approval domain. The desks for learning and
 *                     recognition are later slices (D2, R1); until one exists, this edge names who answers.
 */
export const ROUTE_LEGS = [
  'unit_authority', 'senior_authority', 'hr_desk', 'technical', 'finance', 'procurement',
  'learning', 'recognition', 'security', 'compliance',
] as const;
export type RouteLeg = (typeof ROUTE_LEGS)[number];

export interface CategoryDef {
  key: string;
  label: string;
  /** One line for the form. */
  hint: string;
  /** Who it goes to, in order (XXIII-21). */
  legs: readonly RouteLeg[];
  /** The decision registry's category for a decision on it (src/lib/decisions/registry-rule.ts). */
  registryCategory: string;
  /** For the registry's 'other' category, which names its own. */
  registryLabel: string | null;
  /** About people's development rather than the organisation's capacity (XXIII-17's distinction). */
  individualNeed: boolean;
}

const cat = (
  key: string, label: string, hint: string, legs: RouteLeg[], registryCategory: string,
  o: { individualNeed?: boolean } = {},
): CategoryDef => Object.freeze({
  key, label, hint, legs: Object.freeze(legs.slice()), registryCategory,
  registryLabel: registryCategory === 'other' ? label + ' requirement' : null,
  individualNeed: o.individualNeed === true,
});

/** Every category of XXIII-16, in its order. */
export const CATEGORY_DEFS: readonly CategoryDef[] = Object.freeze([
  cat('workforce', 'Workforce', 'More people, or people with different skills, to do the work.', ['unit_authority', 'hr_desk'], 'workforce_requirement'),
  cat('leadership', 'Leadership', 'Somebody to lead a team, a function or a programme.', ['senior_authority', 'hr_desk'], 'workforce_requirement'),
  cat('new_position', 'New position', 'A position that does not exist yet.', ['unit_authority', 'senior_authority', 'hr_desk'], 'position_creation'),
  cat('competencies', 'Professional competencies', 'A skill or competency the work needs and nobody has yet.', ['unit_authority', 'learning'], 'other', { individualNeed: true }),
  cat('training', 'Training', 'Training for a person or a group.', ['unit_authority', 'learning'], 'other', { individualNeed: true }),
  cat('mentorship', 'Mentorship', 'A mentor, or more mentoring time.', ['unit_authority', 'learning'], 'other', { individualNeed: true }),
  cat('recognition', 'Recognition', 'Work that deserves to be recognised.', ['unit_authority', 'recognition'], 'other', { individualNeed: true }),
  cat('resources', 'Resources', 'Equipment, materials or services the work needs.', ['unit_authority', 'procurement'], 'procurement'),
  cat('infrastructure', 'Infrastructure', 'Systems, space or facilities that are missing or not enough.', ['technical', 'procurement'], 'procurement'),
  cat('financial_allocation', 'Financial allocation', 'Money for something that has none.', ['finance', 'senior_authority'], 'financial_allocation'),
  cat('operational_capacity', 'Operational capacity', 'More capacity to keep up with the work.', ['unit_authority', 'senior_authority'], 'workforce_requirement'),
  cat('research', 'Research capabilities', 'People, tools or access a research programme needs.', ['unit_authority', 'senior_authority'], 'research'),
  cat('professional_assistance', 'Professional assistance', 'Help with a professional difficulty.', ['hr_desk'], 'other', { individualNeed: true }),
  cat('succession', 'Succession', 'Somebody ready to step into a role when it falls vacant.', ['senior_authority', 'hr_desk'], 'workforce_requirement'),
  cat('restructuring', 'Organisational restructuring', 'A change to how teams or departments are arranged.', ['senior_authority', 'hr_desk'], 'strategic'),
  cat('process_improvement', 'Process improvement', 'A way of working that should change.', ['unit_authority', 'senior_authority'], 'other'),
  cat('security', 'Security', 'A safeguard that is missing or not enough.', ['security'], 'security'),
  cat('compliance', 'Compliance', 'Something a rule or a law requires that is not in place.', ['compliance', 'senior_authority'], 'other'),
  cat('customer_demand', 'Customer demand', 'More demand than the unit can meet.', ['unit_authority', 'senior_authority'], 'other'),
  cat('technology', 'Technology', 'A technology the work needs.', ['technical', 'unit_authority'], 'other'),
  cat('automation', 'Automation', 'Manual work that should be automated.', ['technical', 'unit_authority'], 'other'),
  cat('professional_development', 'Professional development', 'Growth a person needs in their career.', ['unit_authority', 'learning'], 'other', { individualNeed: true }),
]);

export const REQUIREMENT_CATEGORIES: readonly string[] = Object.freeze(CATEGORY_DEFS.map((c) => c.key));
const CATEGORY_BY_KEY = new Map<string, CategoryDef>(CATEGORY_DEFS.map((c) => [c.key, c]));

export function categoryDef(key: unknown): CategoryDef | null {
  return typeof key === 'string' ? CATEGORY_BY_KEY.get(key) || null : null;
}
export const isCategory = (v: unknown): v is string => categoryDef(v) !== null;
export const categoryLabel = (key: string): string => categoryDef(key)?.label || 'Requirement';

/** XXIII-17's distinction, in its own words: an individual need, or an organisational requirement. */
export function needKindLabel(key: string): string {
  const d = categoryDef(key);
  if (!d) return 'Not known';
  return d.individualNeed ? 'An individual need' : 'An organisational requirement';
}

export function legLabel(leg: string): string {
  if (leg === 'unit_authority') return 'Unit authority';
  if (leg === 'senior_authority') return 'Senior authority';
  if (leg === 'hr_desk') return 'HR desk';
  if (leg === 'technical') return 'Technical authority';
  if (leg === 'finance') return 'Finance';
  if (leg === 'procurement') return 'Procurement';
  if (leg === 'learning') return 'Learning and development';
  if (leg === 'recognition') return 'Recognition';
  if (leg === 'security') return 'Security authority';
  if (leg === 'compliance') return 'Compliance authority';
  return 'Authority';
}

/** The approval domain an approval-owner leg reads, for the sentence that says nobody is recorded. */
export function legDomain(leg: string): string | null {
  if (leg === 'hr_desk') return 'helpdesk.hr';
  if (leg === 'technical') return 'helpdesk.it';
  if (leg === 'finance') return 'helpdesk.finance';
  if (leg === 'procurement') return 'procurement';
  if (leg === 'learning' || leg === 'recognition' || leg === 'security' || leg === 'compliance') return 'requirements.' + leg;
  if (leg === 'senior_authority') return 'requirements.executive';
  return null;
}

// -------------------------------------------------------------------------------------------------
// 2. LEVELS: THE UNIT A REQUIREMENT IS ABOUT (XXIII-17)
// -------------------------------------------------------------------------------------------------

/** Every level XXIII-17 names, most specific first. */
export const REQUIREMENT_LEVELS = [
  'individual', 'position', 'team', 'project', 'domain', 'subdomain', 'department', 'business', 'legal_entity', 'enterprise',
] as const;
export type RequirementLevel = (typeof REQUIREMENT_LEVELS)[number];

/**
 * The levels the organisation graph holds a unit for today. Domains, subdomains, businesses and legal
 * entities are not modelled anywhere; a requirement may not name one as free text, because a unit that
 * is only a word cannot be routed or counted. Domains and subdomains are added once XXIII owner decision 10
 * names them, businesses and legal entities once XXI owner decision 10 does.
 */
export const USABLE_LEVELS = ['individual', 'position', 'team', 'project', 'department', 'enterprise'] as const;
export type UsableLevel = (typeof USABLE_LEVELS)[number];

export const isLevel = (v: unknown): v is RequirementLevel => typeof v === 'string' && (REQUIREMENT_LEVELS as readonly string[]).indexOf(v) >= 0;
export const isUsableLevel = (v: unknown): v is UsableLevel => typeof v === 'string' && (USABLE_LEVELS as readonly string[]).indexOf(v) >= 0;

/** The id an enterprise-wide requirement carries: there is one organisation. */
export const ENTERPRISE_ID = 'organisation';

export function levelLabel(level: string): string {
  if (level === 'individual') return 'One person';
  if (level === 'position') return 'A position';
  if (level === 'team') return 'A team';
  if (level === 'project') return 'A project';
  if (level === 'domain') return 'A domain';
  if (level === 'subdomain') return 'A subdomain';
  if (level === 'department') return 'A department';
  if (level === 'business') return 'A business';
  if (level === 'legal_entity') return 'A legal entity';
  if (level === 'enterprise') return 'The whole organisation';
  return 'A unit';
}

/** Why a level cannot be named yet, or null when it can. */
export function levelNotYet(level: string): string | null {
  if (isUsableLevel(level)) return null;
  if (level === 'domain' || level === 'subdomain' || level === 'business' || level === 'legal_entity') {
    return levelLabel(level) + ' is not a unit of the organisation yet: domains, subdomains, businesses and legal entities are added once the owner names them.';
  }
  return 'That is not a level a requirement can be about.';
}

// -------------------------------------------------------------------------------------------------
// 3. ORIGINS AND URGENCY
// -------------------------------------------------------------------------------------------------

/** Where a requirement came from (XXIII-17). 'engine' is written only by a detector (slice N2). */
export const ORIGINS = ['employee', 'hr', 'reporting_lead', 'manager', 'senior_authority', 'engine'] as const;
export type Origin = (typeof ORIGINS)[number];
export const isOrigin = (v: unknown): v is Origin => typeof v === 'string' && (ORIGINS as readonly string[]).indexOf(v) >= 0;

export function originLabel(origin: string): string {
  if (origin === 'employee') return 'An employee';
  if (origin === 'hr') return 'HR';
  if (origin === 'reporting_lead') return 'Their reporting lead';
  if (origin === 'manager') return 'A manager';
  if (origin === 'senior_authority') return 'A senior authority';
  if (origin === 'engine') return 'A recommendation engine';
  return 'Someone';
}

/** What the raiser may say they raise it as, from facts the store reads. Never 'engine'. */
export interface OriginFacts {
  /** Admitted by the HR desk. */
  hrDesk: boolean;
  /** Has at least one person reporting to them. */
  hasReports: boolean;
  /** Is the reporting manager of the person a requirement is about. */
  leadsSubject: boolean;
  /** Heads at least one department. */
  headsDepartment: boolean;
}

export function allowedOrigins(f: OriginFacts): Origin[] {
  const out: Origin[] = ['employee'];
  if (f.leadsSubject) out.push('reporting_lead');
  if (f.hasReports) out.push('manager');
  if (f.headsDepartment) out.push('senior_authority');
  if (f.hrDesk) out.push('hr');
  return out;
}

export const URGENCIES = ['low', 'medium', 'high', 'critical'] as const;
export type Urgency = (typeof URGENCIES)[number];
export const isUrgency = (v: unknown): v is Urgency => typeof v === 'string' && (URGENCIES as readonly string[]).indexOf(v) >= 0;

export function urgencyLabel(u: string): string {
  if (u === 'low') return 'Low';
  if (u === 'medium') return 'Medium';
  if (u === 'high') return 'High';
  if (u === 'critical') return 'Critical';
  return 'Not set';
}

/** Days until the first review when the raiser gives no date: the more urgent, the sooner. */
export function reviewDaysFor(u: string): number {
  if (u === 'critical') return 3;
  if (u === 'high') return 7;
  if (u === 'medium') return 14;
  return 30;
}

// -------------------------------------------------------------------------------------------------
// 4. THE LIFECYCLE (XXIII-20)
// -------------------------------------------------------------------------------------------------

export const REQUIREMENT_STATES = [
  'detected', 'proposed', 'under_verification', 'under_review', 'approved', 'rejected', 'deferred',
  'assigned', 'in_progress', 'partially_fulfilled', 'fulfilled', 'outcome_review', 'reopened', 'closed',
] as const;
export type RequirementState = (typeof REQUIREMENT_STATES)[number];
export const isState = (v: unknown): v is RequirementState => typeof v === 'string' && (REQUIREMENT_STATES as readonly string[]).indexOf(v) >= 0;

export function stateLabel(s: string): string {
  if (s === 'detected') return 'Detected';
  if (s === 'proposed') return 'Proposed';
  if (s === 'under_verification') return 'Under verification';
  if (s === 'under_review') return 'Under review';
  if (s === 'approved') return 'Approved';
  if (s === 'rejected') return 'Rejected';
  if (s === 'deferred') return 'Deferred';
  if (s === 'assigned') return 'Assigned';
  if (s === 'in_progress') return 'In progress';
  if (s === 'partially_fulfilled') return 'Partially fulfilled';
  if (s === 'fulfilled') return 'Fulfilled';
  if (s === 'outcome_review') return 'Outcome review';
  if (s === 'reopened') return 'Reopened';
  if (s === 'closed') return 'Closed';
  return 'Unknown';
}

/**
 * Settled without being closed: a rejection is a resolution with its reason, and it waits to be closed
 * or reopened. Neither it nor a closed requirement needs a review date.
 */
export const SETTLED_STATES: readonly RequirementState[] = ['rejected', 'closed'];
/** Needs a person accountable and a next review date (XXIII-20). */
export const isActiveState = (s: string): boolean => isState(s) && SETTLED_STATES.indexOf(s) < 0;
/**
 * Waiting for an approval: before one, or sent back to be decided again. Its details may change only
 * here, because once it is approved the approval is of what it said then.
 */
export const BEFORE_APPROVAL_STATES: readonly RequirementState[] = ['detected', 'proposed', 'under_verification', 'under_review', 'deferred', 'reopened'];
export const isBeforeApproval = (s: string): boolean => isState(s) && BEFORE_APPROVAL_STATES.indexOf(s) >= 0;

/**
 * from -> the states it may move to. Read the absences: nothing goes back to `detected` or `proposed`;
 * a closed requirement only reopens; only work in hand reaches `fulfilled`; nothing is deleted, so a
 * requirement can only leave the list of active ones by being rejected with a reason or closed with an
 * outcome (XXIII-20: no requirement disappears without a documented closure). Work starts only from
 * `approved`: a reopened requirement is reviewed again, or closed, so a rejection is never overridden
 * and an approval never skipped by reopening it.
 */
const TRANSITIONS: { [K in RequirementState]: readonly RequirementState[] } = {
  detected: ['proposed', 'under_verification', 'rejected', 'closed'],
  proposed: ['under_verification', 'under_review', 'rejected', 'deferred', 'closed'],
  under_verification: ['under_review', 'rejected', 'deferred', 'closed'],
  under_review: ['under_verification', 'approved', 'rejected', 'deferred'],
  approved: ['assigned', 'in_progress', 'deferred'],
  rejected: ['reopened', 'closed'],
  deferred: ['under_review', 'rejected', 'closed'],
  assigned: ['in_progress', 'deferred'],
  in_progress: ['partially_fulfilled', 'fulfilled', 'deferred'],
  partially_fulfilled: ['in_progress', 'fulfilled', 'outcome_review'],
  fulfilled: ['outcome_review', 'reopened'],
  outcome_review: ['closed', 'reopened'],
  reopened: ['under_review', 'closed'],
  closed: ['reopened'],
};

export function nextStates(from: string): readonly RequirementState[] {
  return isState(from) ? TRANSITIONS[from] : [];
}
export function canMove(from: string, to: string): boolean {
  return isState(from) && isState(to) && TRANSITIONS[from].indexOf(to) >= 0;
}

/** The actions that move a requirement, and the state each moves it to. */
export const MOVE_ACTIONS = [
  'propose', 'verify', 'review', 'approve', 'reject', 'defer', 'assign', 'start', 'partial', 'fulfil',
  'outcome_review', 'close', 'reopen',
] as const;
export type MoveAction = (typeof MOVE_ACTIONS)[number];
export const isMoveAction = (v: unknown): v is MoveAction => typeof v === 'string' && (MOVE_ACTIONS as readonly string[]).indexOf(v) >= 0;

export function targetOf(action: MoveAction): RequirementState {
  if (action === 'propose') return 'proposed';
  if (action === 'verify') return 'under_verification';
  if (action === 'review') return 'under_review';
  if (action === 'approve') return 'approved';
  if (action === 'reject') return 'rejected';
  if (action === 'defer') return 'deferred';
  if (action === 'assign') return 'assigned';
  if (action === 'start') return 'in_progress';
  if (action === 'partial') return 'partially_fulfilled';
  if (action === 'fulfil') return 'fulfilled';
  if (action === 'outcome_review') return 'outcome_review';
  if (action === 'close') return 'closed';
  return 'reopened';
}

export function actionLabel(action: string): string {
  if (action === 'raise') return 'Raised';
  if (action === 'propose') return 'Confirm as a proposal';
  if (action === 'verify') return 'Verify the facts';
  if (action === 'review') return 'Send for review';
  if (action === 'approve') return 'Approve';
  if (action === 'reject') return 'Reject';
  if (action === 'defer') return 'Defer';
  if (action === 'assign') return 'Assign';
  if (action === 'start') return 'Start the work';
  if (action === 'partial') return 'Partly fulfilled';
  if (action === 'fulfil') return 'Fulfilled';
  if (action === 'outcome_review') return 'Review the outcome';
  if (action === 'close') return 'Close';
  if (action === 'reopen') return 'Reopen';
  if (action === 'handover') return 'Accountability handed over';
  if (action === 'review_date') return 'Next review moved';
  if (action === 'update') return 'Details changed';
  if (action === 'note') return 'Note';
  if (action === 'link') return 'Record linked';
  if (action === 'unlink') return 'Record unlinked';
  if (action === 'reroute') return 'Route found again';
  return 'Change';
}

/** The decisions on the merits. Each is recorded in the decision registry (XXIII-47). */
export const DECISION_ACTIONS: readonly MoveAction[] = ['approve', 'reject', 'defer'];
/** A reason is written with each of these: the decisions, and a reopening. */
export const REASONED_ACTIONS: readonly MoveAction[] = ['approve', 'reject', 'defer', 'reopen'];

// -------------------------------------------------------------------------------------------------
// 5. OUTCOMES: A REQUIREMENT CLOSES ONLY WITH ONE (XXIII-19, 20)
// -------------------------------------------------------------------------------------------------

export const OUTCOME_KINDS = ['fulfilled', 'partially_fulfilled', 'not_pursued', 'withdrawn', 'duplicate', 'superseded'] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];
export const isOutcomeKind = (v: unknown): v is OutcomeKind => typeof v === 'string' && (OUTCOME_KINDS as readonly string[]).indexOf(v) >= 0;

export function outcomeLabel(k: string): string {
  if (k === 'fulfilled') return 'Fulfilled';
  if (k === 'partially_fulfilled') return 'Partly fulfilled';
  if (k === 'not_pursued') return 'Not pursued';
  if (k === 'withdrawn') return 'Withdrawn';
  if (k === 'duplicate') return 'A duplicate';
  if (k === 'superseded') return 'Superseded';
  return 'Closed';
}

/** Only work that was done can close as done: "fulfilled" needs a fulfilled requirement behind it. */
export function outcomeFits(kind: string, from: string): boolean {
  if (!isOutcomeKind(kind) || !canMove(from, 'closed')) return false;
  if (kind === 'fulfilled' || kind === 'partially_fulfilled') return from === 'outcome_review';
  return true;
}

// -------------------------------------------------------------------------------------------------
// 6. TEXT, DAYS AND IDS
// -------------------------------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** departments.id is a short text key; the other units are uuids. */
const DEPT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
export const normId = (v: unknown): string => String(v ?? '').trim().toLowerCase();

export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}
export function addDays(day: string, n: number): string {
  const t = Date.parse(day + 'T00:00:00Z');
  return new Date(t + Math.trunc(n) * 86400000).toISOString().slice(0, 10);
}
/** "4 Jan 2027", for a sentence. */
export function dayWords(day: string | null | undefined): string {
  if (!isDay(day)) return String(day || '');
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The longest a review may be put off: a requirement nobody looks at for over a year has disappeared. */
export const REVIEW_AHEAD_DAYS = 366;
export const TITLE_MAX = 200;
export const TEXT_MAX = 4000;
export const SHORT_MAX = 2000;
export const APPROVALS_MAX = 500;
export const REASON_MAX = 1000;
export const DURATION_MAX_DAYS = 3650;
export const COST_MAX = 1e12;

/** NUL removed, line endings made one kind, trimmed; kept one past its limit so an overlong text is refused, not cut. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.split(String.fromCharCode(0)).join('').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max + 1);
}
/** One line: every run of whitespace a single space. */
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.split(String.fromCharCode(0)).join('').replace(/\s+/g, ' ').trim().slice(0, max + 1);
}

/** "REQ-000123". */
export function refLabel(refNo: unknown): string {
  const n = Number(refNo);
  if (!Number.isFinite(n) || n <= 0) return 'REQ-?';
  return 'REQ-' + String(Math.trunc(n)).padStart(6, '0');
}

// -------------------------------------------------------------------------------------------------
// 7. RAISING ONE
// -------------------------------------------------------------------------------------------------

export interface RaiseInput {
  category: string;
  level: string;
  unitId: string;
  origin: string;
  title: string;
  situation: string;
  desiredOutcome: string;
  urgency: string;
  evidence: string;
  expectedImpact: string;
  recommendedAction: string;
  alternatives: string;
  requiredResources: string;
  requiredApprovals: string;
  /** Days, as typed; '' when not given. */
  durationDays: string;
  /** An amount, as typed; '' when not given. */
  cost: string;
  currency: string;
  /** YYYY-MM-DD, or '' for the default by urgency. */
  reviewOn: string;
}

const str = (raw: { [k: string]: unknown }, k: string): unknown => raw[k];

/**
 * The form as sent, cleaned. Nothing is defaulted that the raiser must decide: a missing category, unit
 * or urgency is refused, never guessed. The unit id is lower-cased unless it is a department's key,
 * which is matched as written (departments.id is text).
 */
export function cleanRaiseInput(raw: { [k: string]: unknown }): RaiseInput {
  // One "unit" field may carry "<level>:<id>", so a form with one list of units needs no script.
  const combined = cleanLine(str(raw, 'unit'), 130);
  const cut = combined.indexOf(':');
  const level = cut > 0 ? combined.slice(0, cut) : cleanLine(str(raw, 'level'), 40);
  const rawUnit = cut > 0 ? combined.slice(cut + 1).trim() : cleanLine(str(raw, 'unitId'), 80);
  const unitId = level === 'enterprise' ? ENTERPRISE_ID : (level === 'department' ? rawUnit : rawUnit.toLowerCase());
  return {
    category: cleanLine(str(raw, 'category'), 40),
    level,
    unitId,
    origin: cleanLine(str(raw, 'origin'), 40) || 'employee',
    title: cleanLine(str(raw, 'title'), TITLE_MAX),
    situation: cleanText(str(raw, 'situation'), TEXT_MAX),
    desiredOutcome: cleanText(str(raw, 'desiredOutcome'), TEXT_MAX),
    urgency: cleanLine(str(raw, 'urgency'), 20),
    evidence: cleanText(str(raw, 'evidence'), TEXT_MAX),
    expectedImpact: cleanText(str(raw, 'expectedImpact'), SHORT_MAX),
    recommendedAction: cleanText(str(raw, 'recommendedAction'), SHORT_MAX),
    alternatives: cleanText(str(raw, 'alternatives'), SHORT_MAX),
    requiredResources: cleanText(str(raw, 'requiredResources'), SHORT_MAX),
    requiredApprovals: cleanLine(str(raw, 'requiredApprovals'), APPROVALS_MAX),
    durationDays: cleanLine(str(raw, 'durationDays'), 12),
    cost: cleanLine(str(raw, 'cost'), 24).replace(/,/g, ''),
    currency: cleanLine(str(raw, 'currency'), 8).toUpperCase(),
    reviewOn: cleanLine(str(raw, 'reviewOn'), 10),
  };
}

/** A whole number of days, or null when not given; NaN when given and not one. */
export function parseDuration(v: string): number | null {
  if (v === '') return null;
  if (!/^\d{1,5}$/.test(v)) return NaN;
  return Number(v);
}
/** An amount with at most two decimals, or null when not given; NaN when given and not one. */
export function parseCost(v: string): number | null {
  if (v === '') return null;
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(v)) return NaN;
  return Number(v);
}

export function unitIdProblem(level: string, unitId: string): string | null {
  if (level === 'enterprise') return unitId === ENTERPRISE_ID ? null : 'An organisation-wide requirement is about the whole organisation.';
  if (!unitId) return 'Choose the ' + levelLabel(level).replace(/^(A|One) /, '').toLowerCase() + ' it is about.';
  if (level === 'department') return DEPT_ID_RE.test(unitId) || isUuid(unitId) ? null : 'That is not a department.';
  return isUuid(unitId) ? null : 'That is not a ' + levelLabel(level).replace(/^(A|One) /, '').toLowerCase() + ' of the organisation.';
}

/** Every refusal for a raise, in one list. `origins` is what the raiser may say they raise it as. */
export function raiseProblems(i: RaiseInput, ctx: { today: string; origins: readonly string[] }): string[] {
  const out: string[] = [];
  if (!isCategory(i.category)) out.push('Choose what kind of requirement it is.');
  if (!i.level) out.push('Choose what it is about: a person, a position, a team, a project, a department or the whole organisation.');
  else {
    const notYet = levelNotYet(i.level);
    if (notYet) out.push(notYet);
    else {
      const p = unitIdProblem(i.level, i.unitId);
      if (p) out.push(p);
    }
  }
  if (i.origin === 'engine') out.push('Only a detector records a requirement as coming from a recommendation engine.');
  else if (i.origin === 'reporting_lead' && ctx.origins.indexOf(i.origin) < 0) out.push('You raise it as their reporting lead only about one person who reports to you directly. Choose that person, or another way of raising it.');
  else if (!isOrigin(i.origin) || ctx.origins.indexOf(i.origin) < 0) out.push('You cannot raise it as that. Choose how you are raising it from the list.');
  if (!i.title) out.push('Give it a short title.');
  else if (i.title.length > TITLE_MAX) out.push('The title is longer than ' + TITLE_MAX + ' characters.');
  if (!i.situation) out.push('Say what the situation is now.');
  else if (i.situation.length > TEXT_MAX) out.push('The situation is longer than ' + TEXT_MAX + ' characters.');
  if (!i.desiredOutcome) out.push('Say what would be right instead.');
  else if (i.desiredOutcome.length > TEXT_MAX) out.push('The desired outcome is longer than ' + TEXT_MAX + ' characters.');
  if (!isUrgency(i.urgency)) out.push('Choose how urgent it is.');
  if (i.evidence.length > TEXT_MAX) out.push('The evidence is longer than ' + TEXT_MAX + ' characters.');
  for (const [v, what] of [[i.expectedImpact, 'expected impact'], [i.recommendedAction, 'recommended action'], [i.alternatives, 'alternatives'], [i.requiredResources, 'required resources']] as const) {
    if (v.length > SHORT_MAX) out.push('The ' + what + ' is longer than ' + SHORT_MAX + ' characters.');
  }
  if (i.requiredApprovals.length > APPROVALS_MAX) out.push('The required approvals are longer than ' + APPROVALS_MAX + ' characters.');
  const d = parseDuration(i.durationDays);
  if (d !== null && (!Number.isFinite(d) || d < 1 || d > DURATION_MAX_DAYS)) out.push('The estimated duration is a whole number of days, from 1 to ' + DURATION_MAX_DAYS + '.');
  const c = parseCost(i.cost);
  if (c !== null && (!Number.isFinite(c) || c > COST_MAX)) out.push('The estimated cost is an amount, with at most two decimals.');
  if (c !== null && Number.isFinite(c) && !CURRENCY_RE.test(i.currency)) out.push('Give the currency of the estimated cost as its three-letter code.');
  if (c === null && i.currency && !CURRENCY_RE.test(i.currency)) out.push('That is not a currency code.');
  if (i.reviewOn) out.push(...reviewDayProblems(i.reviewOn, ctx.today));
  return out;
}

/** The next review: a real day, not before today, not more than a year ahead. */
export function reviewDayProblems(day: string, today: string): string[] {
  if (!isDay(day)) return ['The review date is not a date.'];
  if (day < today) return ['The review date has already passed.'];
  if (day > addDays(today, REVIEW_AHEAD_DAYS)) return ['A review can be put off by a year at most.'];
  return [];
}

/** The review date a raise starts with. */
export function firstReviewOn(i: RaiseInput, today: string): string {
  return isDay(i.reviewOn) ? i.reviewOn : addDays(today, reviewDaysFor(i.urgency));
}

// -------------------------------------------------------------------------------------------------
// 8. WHO MAY SEE AND DO WHAT
// -------------------------------------------------------------------------------------------------

/** How the signed-in person stands to one requirement, from fresh reads. */
export interface ActorFacts {
  isRaiser: boolean;
  /** The requirement is about this person (level individual). */
  isSubject: boolean;
  isAccountable: boolean;
  isAssignee: boolean;
  /** Named on the route the requirement was given. */
  onRoute: boolean;
  /**
   * The person accountable can still act: an open record with a switched-on sign-in. When that could not
   * be read it counts as yes, so nobody takes a requirement over on a guess, and accountableUnread says so.
   */
  accountableCanAct: boolean;
  /** Whether the person accountable can still act could not be read just now. */
  accountableUnread?: boolean;
  /** This person's own record is an internship (the employee gate's answer). */
  isIntern: boolean;
}

/** Named on it, in any way. Nobody else sees a requirement. */
export function mayView(f: ActorFacts): boolean {
  return f.isRaiser || f.isSubject || f.isAccountable || f.isAssignee || f.onRoute;
}

/** The capacity a person acts in, written on each history row: who they are to the requirement. */
export type ActingAs = 'accountable' | 'route' | 'assignee' | 'raiser' | 'subject';
export type MayResult = { ok: true; as: ActingAs } | { ok: false; reason: string };

// Each refusal says who may do what was refused, and nothing that is untrue of the person reading it.
export const SUBJECT_DECIDES_NOT = 'It is about you, so somebody else decides it.';
export const INTERN_DECIDES_NOT = 'An internship does not decide a requirement of the organisation; somebody else on its route does.';
export const OWN_APPROVAL = 'You raised this, so somebody else on its route approves it.';
export const ONLY_ROUTE_DECIDES = 'Only the people its route named approve, reject or defer it. Being accountable for it, or having raised it, is not enough.';
export const ONLY_ACCOUNTABLE = 'Only the person accountable for it takes that step.';
export const ONLY_ACCOUNTABLE_OR_ASSIGNEE = 'Only the person accountable for it, or the person carrying it out, takes that step.';
export const ONLY_ACCOUNTABLE_CLOSES = 'Only the person accountable for it closes it now. Whoever raised it can withdraw it only until it is under review.';
export const ONLY_ACCOUNTABLE_CHANGES = 'Only the person accountable for it changes its details now. Whoever raised it can change them only while it is proposed.';
export const REVIEW_NOT_YOURS = 'Only the person accountable for it moves its next review by itself. Whoever moves it on can set the next review with that move.';
export const HANDOVER_NOT_YOURS = 'Only the person accountable for it hands it on. The people its route named can take it over only once that person can no longer act.';
export const LINK_NOT_YOURS = 'Only the person accountable for it, or the people its route named, link a record to it.';
export const UNLINK_NOT_YOURS = 'Only the person accountable for it unlinks a record from it.';
export const REROUTE_NOT_YOURS = 'Only the person accountable for it, or the people its route named, find its route again. Anybody named on it can once the person accountable can no longer act.';
export const ACCOUNTABLE_UNREAD = 'Whether the person accountable for it can still act could not be checked just now, so nothing was saved. Try again in a moment.';

/** Why its details are not changed in a state after its approval, and how they can be. */
export function detailsFrozen(state: string): string {
  const way = state === 'fulfilled' || state === 'outcome_review' ? 'it is reopened'
    : state === 'partially_fulfilled' ? 'the work goes back in progress, and it is deferred' : 'it is deferred';
  return 'It was approved with the details it has, so they are not changed while it is ' + stateLabel(state).toLowerCase() + '. To change them, ' + way + ' and reviewed again.';
}

/** May this person take this action on a requirement in this state? */
export function mayTake(action: string, state: string, f: ActorFacts): MayResult {
  if (!mayView(f)) return { ok: false, reason: 'You are not named on this requirement.' };
  const move = isMoveAction(action) ? action : null;
  if (move) {
    if (!canMove(state, targetOf(move))) return { ok: false, reason: 'A requirement that is ' + stateLabel(state).toLowerCase() + ' cannot be moved to ' + stateLabel(targetOf(move)).toLowerCase() + '.' };
    if (DECISION_ACTIONS.indexOf(move) >= 0) {
      // Nobody decides a requirement about themself, whoever raised it and wherever its route found them.
      if (f.isSubject) return { ok: false, reason: SUBJECT_DECIDES_NOT };
      // An internship is never made accountable for a requirement, and decides none either.
      if (f.isIntern) return { ok: false, reason: INTERN_DECIDES_NOT };
      // Nobody decides their own requirement, as nobody approves their own request.
      if (move === 'approve' && f.isRaiser) return { ok: false, reason: OWN_APPROVAL };
      // Only the route decides. Holding it is not enough: the person accountable can hand it to anybody they
      // can see, so a decision by whoever holds it would let them choose who approves it.
      if (f.onRoute) return { ok: true, as: 'route' };
      return { ok: false, reason: ONLY_ROUTE_DECIDES };
    }
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    const work = move === 'start' || move === 'partial' || move === 'fulfil';
    if (work && f.isAssignee) return { ok: true, as: 'assignee' };
    // The raiser may withdraw it until it is under review.
    if (move === 'close' && f.isRaiser && (state === 'detected' || state === 'proposed' || state === 'under_verification')) return { ok: true, as: 'raiser' };
    if (work) return { ok: false, reason: ONLY_ACCOUNTABLE_OR_ASSIGNEE };
    if (move === 'close' && f.isRaiser) return { ok: false, reason: ONLY_ACCOUNTABLE_CLOSES };
    return { ok: false, reason: ONLY_ACCOUNTABLE };
  }
  if (action === 'note') return { ok: true, as: f.isAccountable ? 'accountable' : f.onRoute ? 'route' : f.isAssignee ? 'assignee' : f.isRaiser ? 'raiser' : 'subject' };
  if (action === 'update') {
    if (!isActiveState(state)) return { ok: false, reason: 'A requirement that is ' + stateLabel(state).toLowerCase() + ' is not changed; reopen it first.' };
    // Once approved, what was approved stands: a change goes back to the people who decide it.
    if (!isBeforeApproval(state)) return { ok: false, reason: detailsFrozen(state) };
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    if (f.isRaiser && (state === 'detected' || state === 'proposed')) return { ok: true, as: 'raiser' };
    return { ok: false, reason: ONLY_ACCOUNTABLE_CHANGES };
  }
  if (action === 'review_date') {
    if (!isActiveState(state)) return { ok: false, reason: 'A requirement that is ' + stateLabel(state).toLowerCase() + ' has no review to move.' };
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    return { ok: false, reason: REVIEW_NOT_YOURS };
  }
  if (action === 'handover') {
    // In every state: a rejected or closed requirement still waits for somebody accountable to close or
    // reopen it. When the person accountable can no longer act, the people on its route can take it
    // over, so it does not sit with somebody who has left. Handing it on decides nothing: only the
    // route decides it, whoever holds it.
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    if (f.onRoute) {
      if (f.accountableUnread) return { ok: false, reason: ACCOUNTABLE_UNREAD };
      if (!f.accountableCanAct) return { ok: true, as: 'route' };
    }
    return { ok: false, reason: HANDOVER_NOT_YOURS };
  }
  if (action === 'link') {
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    if (f.onRoute) return { ok: true, as: 'route' };
    return { ok: false, reason: LINK_NOT_YOURS };
  }
  if (action === 'unlink') {
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    return { ok: false, reason: UNLINK_NOT_YOURS };
  }
  if (action === 'reroute') {
    if (f.isAccountable) return { ok: true, as: 'accountable' };
    if (f.onRoute) return { ok: true, as: 'route' };
    // When the person accountable can no longer act, anybody named on it may find its route again, so
    // that somebody the organisation graph names now can take it over. Finding the route grants nothing
    // beyond what the graph already says.
    if (f.accountableUnread) return { ok: false, reason: ACCOUNTABLE_UNREAD };
    if (!f.accountableCanAct) return { ok: true, as: f.isAssignee ? 'assignee' : f.isRaiser ? 'raiser' : 'subject' };
    return { ok: false, reason: REROUTE_NOT_YOURS };
  }
  return { ok: false, reason: 'That is not something a requirement can do.' };
}

/**
 * Somebody on its route could approve it: named, and neither whoever raised it nor the person it is
 * about. When nobody can, it waits until the people it goes to are recorded and its route is found again.
 */
export function routeHasApprover(legs: readonly ResolvedLeg[], raiserEmployeeId: string | null | undefined, subjectEmployeeId: string | null | undefined): boolean {
  const raiser = normId(raiserEmployeeId);
  const subject = normId(subjectEmployeeId);
  return legs.some((l) => {
    const id = normId(l.employeeId);
    return isUuid(id) && id !== raiser && id !== subject;
  });
}

/** What the page says when its route names nobody yet who could approve it. */
export const NO_APPROVER = 'Nobody on its route can approve it yet: its route names nobody but whoever raised it or the person it is about. It waits until the people it goes to are recorded; finding its route again then names them.';

// -------------------------------------------------------------------------------------------------
// 9. A MOVE AND WHAT IT NEEDS
// -------------------------------------------------------------------------------------------------

export interface MoveInput {
  action: string;
  /** The reason for a decision or a reopening; the outcome sentence for a closing; a note otherwise. */
  note: string;
  /** For a deferral (the day to look again) or any move (the next review), YYYY-MM-DD or ''. */
  reviewOn: string;
  /** For an assignment: who carries it out. */
  assigneeId: string;
  /** For a closing. */
  outcomeKind: string;
}

export function cleanMoveInput(raw: { [k: string]: unknown }): MoveInput {
  return {
    action: cleanLine(raw.action, 40),
    note: cleanText(raw.note, REASON_MAX),
    reviewOn: cleanLine(raw.reviewOn, 10),
    assigneeId: normId(cleanLine(raw.assigneeId, 64)),
    outcomeKind: cleanLine(raw.outcomeKind, 40),
  };
}

/** The current row, as much of it as a move is checked against. */
export interface RowFacts {
  status: string;
  accountableEmployeeId: string | null;
  nextReviewOn: string | null;
}

/** Every refusal for a move, in one list. */
export function moveProblems(i: MoveInput, row: RowFacts, today: string): string[] {
  const out: string[] = [];
  if (!isMoveAction(i.action)) return ['That is not something a requirement can do.'];
  const to = targetOf(i.action);
  if (!canMove(row.status, to)) {
    out.push('A requirement that is ' + stateLabel(row.status).toLowerCase() + ' cannot be moved to ' + stateLabel(to).toLowerCase() + '.');
    return out;
  }
  if (i.note.length > REASON_MAX) out.push('That is longer than ' + REASON_MAX + ' characters.');
  if (REASONED_ACTIONS.indexOf(i.action) >= 0 && !isReason(i.note)) {
    out.push(i.action === 'reopen'
      ? 'Say why it is being reopened, in a sentence.'
      : 'Say why, in a sentence: a decision on a requirement is recorded with its reason.');
  }
  if (i.action === 'defer' && !i.reviewOn) out.push('Say when to look at it again.');
  if (i.reviewOn) out.push(...reviewDayProblems(i.reviewOn, today));
  if (i.action === 'assign' && !isUuid(i.assigneeId)) out.push('Choose who will carry it out.');
  if (i.action === 'close') {
    if (!isOutcomeKind(i.outcomeKind)) out.push('Say how it ended.');
    else if (!outcomeFits(i.outcomeKind, row.status)) out.push('Only a requirement whose outcome has been reviewed can close as ' + outcomeLabel(i.outcomeKind).toLowerCase() + '.');
    if (!isReason(i.note)) out.push('Write down the outcome, in a sentence: a requirement closes only with a recorded outcome.');
  }
  // What it will be afterwards must still have someone accountable and a day to look again.
  if (isActiveState(to)) {
    if (!isUuid(normId(row.accountableEmployeeId))) out.push('Nobody is accountable for it. Hand it to someone first.');
    if (!i.reviewOn && !isDay(row.nextReviewOn)) out.push('Give it a next review date.');
  }
  return out;
}

/** The next review a move leaves: the one given, else the one it had. Null once settled. */
export function reviewAfter(i: MoveInput, row: RowFacts): string | null {
  if (!isMoveAction(i.action) || !isActiveState(targetOf(i.action))) return null;
  return isDay(i.reviewOn) ? i.reviewOn : (isDay(row.nextReviewOn) ? row.nextReviewOn : null);
}

/** Past its review date and still active. */
export function isOverdue(row: { status: string; nextReviewOn: string | null }, today: string): boolean {
  return isActiveState(row.status) && isDay(row.nextReviewOn) && row.nextReviewOn < today;
}

// -------------------------------------------------------------------------------------------------
// 10. THE ROUTE
// -------------------------------------------------------------------------------------------------

/** One kind of authority on a route, as resolved. */
export interface ResolvedLeg {
  leg: RouteLeg;
  employeeId: string | null;
  userId: string | null;
  name: string | null;
  /** Why nobody was found; null when someone was. */
  why: string | null;
}

/**
 * The route, kept to the people it found: the same person named for two kinds is kept at the first.
 * A kind that found nobody stays, with its reason, so the page can say who is missing.
 */
export function dedupeRoute(legs: readonly ResolvedLeg[]): ResolvedLeg[] {
  const seen = new Set<string>();
  const out: ResolvedLeg[] = [];
  for (const l of legs) {
    const id = normId(l.employeeId);
    if (isUuid(id)) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push({ ...l, employeeId: isUuid(id) ? id : null });
  }
  return out;
}

/** The route note when the first people the route found were passed over. It says nothing about why. */
export const PASSED_OVER_NOTE = 'Somebody earlier on its route cannot be made accountable for it, so the next person on its route who can was.';

/**
 * Who is accountable when it is raised: the first person the route found who may be. `passOver` holds
 * the people the store found may not: the person it is about, an internship, somebody who has left or
 * whose sign-in is off. With nobody left, the person who raised it, until they hand it on, and the
 * reason is kept on the requirement. None of the people passed over can decide it either (only the
 * route decides, and none of them can), so the note says it waits. It never says which of those
 * reasons applied to whom.
 */
export function firstAccountable(
  legs: readonly ResolvedLeg[],
  raiserEmployeeId: string,
  passOver: ReadonlySet<string> = new Set<string>(),
): { employeeId: string; viaRoute: boolean; note: string | null } {
  const named = (l: ResolvedLeg) => isUuid(normId(l.employeeId));
  const passed = (l: ResolvedLeg) => named(l) && passOver.has(normId(l.employeeId));
  const found = legs.find((l) => named(l) && !passed(l));
  if (found) return { employeeId: normId(found.employeeId), viaRoute: true, note: legs.some(passed) ? PASSED_OVER_NOTE : null };
  const why = legs.map((l) => legLabel(l.leg) + ': ' + (passed(l) ? 'the person it names cannot be made accountable for it.' : (l.why || 'nobody found'))).join(' ');
  return { employeeId: normId(raiserEmployeeId), viaRoute: false, note: 'Nobody on its route could be found who can be made accountable for it, so the person who raised it is accountable until they hand it on, and nobody can decide it until the people it goes to are recorded and its route is found again. ' + why };
}

/** Is this employee named on the route? */
export function onRoute(legs: readonly ResolvedLeg[], employeeId: string | null | undefined): boolean {
  const id = normId(employeeId);
  return isUuid(id) && legs.some((l) => normId(l.employeeId) === id);
}

/** A stored route, read back defensively: anything that is not a leg is left out. */
export function readRoute(v: unknown): ResolvedLeg[] {
  let arr: unknown = v;
  if (typeof v === 'string') {
    try { arr = JSON.parse(v); } catch { return []; }
  }
  if (!Array.isArray(arr)) return [];
  const out: ResolvedLeg[] = [];
  for (const x of arr as any[]) {
    if (!x || typeof x !== 'object' || (ROUTE_LEGS as readonly string[]).indexOf(String(x.leg)) < 0) continue;
    const id = normId(x.employeeId);
    out.push({
      leg: x.leg as RouteLeg,
      employeeId: isUuid(id) ? id : null,
      userId: isUuid(normId(x.userId)) ? normId(x.userId) : null,
      name: typeof x.name === 'string' && x.name ? x.name.slice(0, 200) : null,
      why: typeof x.why === 'string' && x.why ? x.why.slice(0, 500) : null,
    });
  }
  return out;
}

// -------------------------------------------------------------------------------------------------
// 11. THE DECISION REGISTRY (XXIII-47)
// -------------------------------------------------------------------------------------------------

/** The registry state a decision action settles in, or null when the action is not a decision. */
export function decisionStateOf(action: string): 'approved' | 'rejected' | 'deferred' | null {
  if (action === 'approve') return 'approved';
  if (action === 'reject') return 'rejected';
  if (action === 'defer') return 'deferred';
  return null;
}

// -------------------------------------------------------------------------------------------------
// 12. LINKS: ONE NEED RECORDED ONCE
// -------------------------------------------------------------------------------------------------

/** The registers that already hold a need of their own kind. A record links to one requirement at most. */
export const LINK_KINDS = ['hiring_requisition', 'procurement_request', 'helpdesk_ticket', 'development_plan'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const isLinkKind = (v: unknown): v is LinkKind => typeof v === 'string' && (LINK_KINDS as readonly string[]).indexOf(v) >= 0;

export function linkLabel(kind: string): string {
  if (kind === 'hiring_requisition') return 'Hiring requisition';
  if (kind === 'procurement_request') return 'Purchase request';
  if (kind === 'helpdesk_ticket') return 'Support ticket';
  if (kind === 'development_plan') return 'Development plan';
  return 'Record';
}

/** The table each kind lives in, for the store's existence check. Never interpolated from input. */
export function linkTable(kind: LinkKind): string {
  if (kind === 'hiring_requisition') return 'hiring_requisitions';
  if (kind === 'procurement_request') return 'procurement_requests';
  if (kind === 'helpdesk_ticket') return 'helpdesk_tickets';
  return 'hri_development_plans';
}

export function linkProblems(kind: string, id: string): string[] {
  const out: string[] = [];
  if (!isLinkKind(kind)) out.push('Choose what kind of record it is.');
  if (!isUuid(normId(id))) out.push('Give the record by its id.');
  return out;
}

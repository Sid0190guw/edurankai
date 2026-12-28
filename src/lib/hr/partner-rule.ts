// src/lib/hr/partner-rule.ts — THE HR PARTNER REGISTER'S RULES (Directive XXIII slice J1). Pure: no
// database, no session, no clock. src/lib/hr/partner-register.ts reads and writes; this decides.
//
// WHAT AN ASSIGNMENT IS. A row in hr_partner_assignments says: from this date (and until this date,
// when one is set) <partner> is the <primary | secondary | escalation> HR partner for <a department,
// a team or one person>, shared with other areas or dedicated to this one. The partner is an
// hr_employees row whose account holds the HR desk.
//
// IT IS INFORMATION, NOT ACCESS (AD-7). Naming a partner changes nothing anybody can open. The
// helpdesk and the onboarding journey route a person's HR tickets and onboarding steps by an
// approval-owner edge in the organisation graph (`helpdesk.hr`, `onboarding`); this register writes
// no edge. Whether it ever does is the owner's decision 1 for Directive XXIII.
//
// HOW A PERSON'S PARTNER IS FOUND. For each of the three roles separately, the most specific scope
// that has one in force wins: the person themself, then their team, then that team's parent teams,
// then their department. So a department's partner covers its teams unless a team has its own, and a
// team with its own primary partner can still take its escalation from the department. Two rows are
// passed over: one naming the person as their own partner (an HR partner for the People department
// is not their own HR contact), and one whose partner can no longer act as one (their record closed,
// their account switched off, or the HR desk taken back), which the register lists for replacing.
//
// DATES ARE CIVIL DAYS, BOTH ENDS INCLUSIVE. `effective_from` is the first day, `effective_until`
// the last day or null for open-ended. Naming a partner for a scope and role from a day replaces
// whoever holds it from that day on: a row that started earlier ends the day before, and a row that
// would only have started on or after that day is withdrawn, because it never took effect.
import { isReason } from '@/lib/decisions/registry-rule';

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

export const PARTNER_ROLES = ['primary', 'secondary', 'escalation'] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

/** Most specific first: the order a person's partner is looked for in. */
export const PARTNER_SCOPES = ['person', 'team', 'department'] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];

export const COVERAGE_KINDS = ['shared', 'dedicated'] as const;
export type CoverageKind = (typeof COVERAGE_KINDS)[number];

export type AssignmentStatus = 'active' | 'revoked';

/** How far up a chain of parent teams the search goes. A loop in the teams stops at the repeat. */
export const MAX_TEAM_DEPTH = 8;
/** A partner may be named from up to a year back (recording what was already so) or a year ahead. */
export const BACKDATE_DAYS = 366;
export const AHEAD_DAYS = 366;
export const NOTE_MAX = 500;
export const REASON_MAX = 500;

/**
 * What an HR partner looks after: Directive XXIII-8's list, word for word. An HR partner is the
 * accountable HR contact for all of it, not for recruitment alone, and their workload is read across
 * it (people, HR tickets, onboarding steps), never as a count of hires.
 */
export const PARTNER_RESPONSIBILITIES: readonly string[] = Object.freeze([
  'Recruitment coordination', 'Onboarding', 'Professional integration', 'Employee communication',
  'Leave assistance', 'Workplace difficulties', 'Professional development', 'Training coordination',
  'Recognition coordination', 'Conflict resolution', 'Policy clarification', 'Resource-related escalation',
  'Career development', 'Internal mobility', 'Employee retention', 'Professional documentation',
  'Offboarding', 'Alumni coordination',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** departments.id is a slug in one schema file and a uuid in the other; both shapes are accepted. */
const DEPT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
export const isPartnerRole = (v: unknown): v is PartnerRole => typeof v === 'string' && (PARTNER_ROLES as readonly string[]).indexOf(v) >= 0;
export const isPartnerScope = (v: unknown): v is PartnerScope => typeof v === 'string' && (PARTNER_SCOPES as readonly string[]).indexOf(v) >= 0;
export const isCoverageKind = (v: unknown): v is CoverageKind => typeof v === 'string' && (COVERAGE_KINDS as readonly string[]).indexOf(v) >= 0;

/** Every id is compared trimmed and lower-cased: a uuid is the same in either case, and so is a slug here. */
export const normId = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/** Words, from functions rather than an exported map: a typed map read inside .astro markup is a known trap. */
export function roleLabel(role: string): string {
  if (role === 'primary') return 'Primary HR partner';
  if (role === 'secondary') return 'Secondary HR partner';
  if (role === 'escalation') return 'Escalation';
  return 'HR partner';
}

/** The role inside a sentence: "the primary HR partner for ...". */
export function roleInSentence(role: string): string {
  if (role === 'primary') return 'primary HR partner';
  if (role === 'secondary') return 'secondary HR partner';
  if (role === 'escalation') return 'escalation contact';
  return 'HR partner';
}

export function roleShort(role: string): string {
  if (role === 'primary') return 'Primary';
  if (role === 'secondary') return 'Secondary';
  if (role === 'escalation') return 'Escalation';
  return 'Partner';
}

export function roleHint(role: string): string {
  if (role === 'primary') return 'The accountable HR contact.';
  if (role === 'secondary') return 'Covers when the primary partner is away, and shares the load.';
  if (role === 'escalation') return 'Where something goes when it cannot be settled with the primary partner.';
  return '';
}

export function scopeLabel(scope: string): string {
  if (scope === 'person') return 'Person';
  if (scope === 'team') return 'Team';
  if (scope === 'department') return 'Department';
  return 'Scope';
}

export function coverageLabel(kind: string): string {
  return kind === 'dedicated' ? 'Dedicated' : 'Shared';
}

export function coverageHint(kind: string): string {
  return kind === 'dedicated'
    ? 'This area is the partner\'s own: they are dedicated to it.'
    : 'The partner looks after this area alongside others.';
}

// ---------------------------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------------------------

/** A real calendar day written YYYY-MM-DD (2027-02-30 is not one). */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

export function addDays(day: string, n: number): string {
  const t = Date.parse(day + 'T00:00:00Z');
  return new Date(t + Math.trunc(n) * 86400000).toISOString().slice(0, 10);
}

export const dayBefore = (day: string): string => addDays(day, -1);

/** "4 Jan 2027", for a sentence. The day as written when it is not one. */
export function dayWords(day: string | null | undefined): string {
  if (!isDay(day)) return String(day || '');
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// ---------------------------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------------------------

export interface PartnerAssignment {
  id: string;
  scopeType: PartnerScope;
  scopeId: string;
  role: PartnerRole;
  partnerEmployeeId: string;
  coverage: CoverageKind;
  /** First day, YYYY-MM-DD. */
  effectiveFrom: string;
  /** Last day, YYYY-MM-DD, or null when open-ended. */
  effectiveUntil: string | null;
  status: AssignmentStatus;
}

/** Counts on this day: not withdrawn, started, and not yet past its last day. */
export function inForceOn(a: PartnerAssignment, day: string): boolean {
  return a.status === 'active' && a.effectiveFrom <= day && (a.effectiveUntil === null || a.effectiveUntil >= day);
}

/** In force on this day or on some day after it: what the register lists as standing. */
export function standsFrom(a: PartnerAssignment, day: string): boolean {
  return a.status === 'active' && (a.effectiveUntil === null || a.effectiveUntil >= day);
}

/** Starts after this day: scheduled. */
export function scheduledAfter(a: PartnerAssignment, day: string): boolean {
  return a.status === 'active' && a.effectiveFrom > day;
}

export interface AssignInput {
  scopeType: string;
  scopeId: string;
  role: string;
  partnerEmployeeId: string;
  coverage: string;
  effectiveFrom: string;
  note: string;
}

const flat = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.split(String.fromCharCode(0)).join('').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/**
 * The form as sent, cleaned: trimmed, ids lower-cased, the note flattened to one line. Nothing is
 * defaulted except coverage (shared): a missing role or scope must be refused, never guessed.
 */
export function cleanAssignInput(raw: { [k: string]: unknown }): AssignInput {
  // One "scope" field carries "department:<id>", "team:<id>" or "person:<id>", so a form with one
  // select can name any of the three; separate fields are read when it is absent.
  let scopeType = flat(raw.scopeType, 20).toLowerCase();
  let scopeId = flat(raw.scopeId, 80);
  const combined = flat(raw.scope, 120);
  if (combined && combined.indexOf(':') > 0) {
    scopeType = combined.slice(0, combined.indexOf(':')).toLowerCase();
    scopeId = combined.slice(combined.indexOf(':') + 1).trim();
  }
  const coverage = flat(raw.coverage, 20).toLowerCase();
  return {
    scopeType,
    scopeId: normId(scopeId),
    role: flat(raw.role, 20).toLowerCase(),
    partnerEmployeeId: normId(flat(raw.partnerEmployeeId, 80)),
    coverage: coverage || 'shared',
    effectiveFrom: flat(raw.effectiveFrom, 20),
    // Kept to one more than the limit, so a note that is too long is refused rather than cut short.
    note: typeof raw.note === 'string' ? raw.note.split(String.fromCharCode(0)).join('').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX + 1) : '',
  };
}

/** What is wrong with a new assignment, before anything is read. Empty when nothing is. */
export function assignProblems(i: AssignInput, today: string): string[] {
  const p: string[] = [];
  if (!isPartnerScope(i.scopeType)) p.push('Choose what the partner is for: a department, a team or one person.');
  else if (i.scopeType === 'department' ? !(DEPT_ID_RE.test(i.scopeId) || isUuid(i.scopeId)) : !isUuid(i.scopeId)) {
    p.push('Choose the ' + scopeLabel(i.scopeType).toLowerCase() + ' the partner is for.');
  }
  if (!isPartnerRole(i.role)) p.push('Choose the role: primary, secondary or escalation.');
  if (!isUuid(i.partnerEmployeeId)) p.push('Choose the HR partner.');
  if (!isCoverageKind(i.coverage)) p.push('Choose whether the partner is shared with other areas or dedicated to this one.');
  if (!isDay(i.effectiveFrom)) p.push('Give the first day they are the partner.');
  else if (isDay(today)) {
    if (i.effectiveFrom < addDays(today, -BACKDATE_DAYS)) p.push('The first day is more than a year ago. Record what is true from a later day.');
    if (i.effectiveFrom > addDays(today, AHEAD_DAYS)) p.push('The first day is more than a year ahead.');
  }
  if (i.note.length > NOTE_MAX) p.push('The note is longer than ' + NOTE_MAX + ' characters.');
  if (i.scopeType === 'person' && isUuid(i.scopeId) && normId(i.scopeId) === normId(i.partnerEmployeeId)) {
    p.push('A person cannot be their own HR partner.');
  }
  return p;
}

export interface ReplacementPlan {
  /** Rows that started before the new one: each now ends the day before it. */
  close: { id: string; until: string }[];
  /** Rows that would only have started on or after the new one's first day: they never take effect. */
  withdraw: string[];
}

/**
 * Naming a partner from `from` for one scope and role: what happens to the rows already there.
 * `existing` is every row for that scope and role; anything else in it is ignored.
 */
export function planReplacement(existing: readonly PartnerAssignment[], from: string): ReplacementPlan {
  const close: ReplacementPlan['close'] = [];
  const withdraw: string[] = [];
  for (const e of existing) {
    if (e.status !== 'active') continue;
    if (e.effectiveUntil !== null && e.effectiveUntil < from) continue; // over before the new one starts
    if (e.effectiveFrom < from) close.push({ id: e.id, until: dayBefore(from) });
    else withdraw.push(e.id);
  }
  return { close, withdraw };
}

/**
 * Two refusals that need the rows for the scope. Returns a sentence, or null.
 *
 *   - The same person already holds this role here on that day: naming them again changes nothing.
 *   - The same person holds a different role here on that day or later: one person, one role per
 *     scope. Somebody who is both the primary partner and the escalation has nobody to escalate to.
 */
export function scopeClash(
  existingForScope: readonly PartnerAssignment[],
  i: { role: string; partnerEmployeeId: string; effectiveFrom: string },
  names: { partner: string; scope: string },
): string | null {
  const partner = normId(i.partnerEmployeeId);
  for (const e of existingForScope) {
    if (e.status !== 'active' || normId(e.partnerEmployeeId) !== partner) continue;
    if (e.role === i.role && inForceOn(e, i.effectiveFrom)) {
      return names.partner + ' is already the ' + roleInSentence(e.role) + ' for ' + names.scope
        + ' on ' + dayWords(i.effectiveFrom) + '. Nothing was changed.';
    }
    if (e.role !== i.role && (e.effectiveUntil === null || e.effectiveUntil >= i.effectiveFrom)) {
      return names.partner + ' is the ' + roleInSentence(e.role) + ' for ' + names.scope
        + (e.effectiveFrom > i.effectiveFrom ? ' from ' + dayWords(e.effectiveFrom) : '')
        + '. One person holds one role for a scope: end that first, or choose somebody else. Nothing was changed.';
    }
  }
  return null;
}

/** Ending a standing assignment on its last day. */
export function endProblems(a: PartnerAssignment | null, lastDay: string, reason: string, today: string): string[] {
  if (!a) return ['That assignment could not be found. Nothing was changed.'];
  const p: string[] = [];
  if (a.status !== 'active') p.push('That assignment was withdrawn already. Nothing was changed.');
  if (!isDay(lastDay)) p.push('Give the last day they are the partner.');
  else {
    if (lastDay < a.effectiveFrom) {
      p.push('It starts on ' + dayWords(a.effectiveFrom) + ', so it cannot end before then. If it should never have been made, withdraw it.');
    }
    if (a.effectiveUntil !== null && lastDay >= a.effectiveUntil) {
      p.push('It already ends on ' + dayWords(a.effectiveUntil) + '. To keep them on after that, name them again from the day after.');
    }
    if (isDay(today) && lastDay < addDays(today, -BACKDATE_DAYS)) p.push('The last day is more than a year ago.');
  }
  if (!isReason(reason)) p.push('Say why it ends, in a sentence (at least 15 characters).');
  else if (reason.length > REASON_MAX) p.push('The reason is longer than ' + REASON_MAX + ' characters.');
  return p;
}

/** Withdrawing an assignment entered in error: it then counts on no day at all. */
export function withdrawProblems(a: PartnerAssignment | null, reason: string): string[] {
  if (!a) return ['That assignment could not be found. Nothing was changed.'];
  const p: string[] = [];
  if (a.status !== 'active') p.push('That assignment was withdrawn already. Nothing was changed.');
  if (!isReason(reason)) p.push('Say why it is withdrawn, in a sentence (at least 15 characters).');
  else if (reason.length > REASON_MAX) p.push('The reason is longer than ' + REASON_MAX + ' characters.');
  return p;
}

/** A reason as stored: one line, no NUL, at most REASON_MAX + 1 characters (so an overlong one is refused). */
export const cleanReason = (v: unknown): string => flat(v, REASON_MAX + 1);

// ---------------------------------------------------------------------------------------------
// Can this partner act as one?
// ---------------------------------------------------------------------------------------------

/** Employment statuses that mean the person has left, as the rest of the HR desk reads them. */
const LEFT_STATUSES: ReadonlySet<string> = new Set(['exited', 'terminated', 'resigned', 'inactive']);

export interface PartnerFacts {
  recordFound: boolean;
  recordActive: boolean | null;
  employmentStatus: string | null;
  accountFound: boolean;
  accountActive: boolean | null;
  /** The account's role holds employee.manage in the compiled matrix: the HR desk. */
  holdsDesk: boolean;
}

export type PartnerStanding = 'usable' | 'no-record' | 'record-closed' | 'no-account' | 'account-off' | 'not-on-desk';

/** Whether a named partner can act as one today. Only 'usable' counts when a person's partner is found. */
export function partnerStanding(f: PartnerFacts): PartnerStanding {
  if (!f.recordFound) return 'no-record';
  if (f.recordActive === false || LEFT_STATUSES.has(String(f.employmentStatus || '').trim().toLowerCase())) return 'record-closed';
  if (!f.accountFound) return 'no-account';
  if (f.accountActive === false) return 'account-off';
  if (!f.holdsDesk) return 'not-on-desk';
  return 'usable';
}

export function standingSentence(s: PartnerStanding, name: string): string {
  const who = name || 'This partner';
  if (s === 'no-record') return who + ' no longer has an employee record.';
  if (s === 'record-closed') return who + '\'s employee record is closed.';
  if (s === 'no-account') return who + '\'s employee record has no sign-in linked to it.';
  if (s === 'account-off') return who + '\'s sign-in is switched off.';
  if (s === 'not-on-desk') return who + ' no longer holds the HR desk.';
  return '';
}

// ---------------------------------------------------------------------------------------------
// Finding a person's partner
// ---------------------------------------------------------------------------------------------

export interface PersonPlacement {
  employeeId: string;
  /** hr_employees.department_id, as text. */
  departmentId: string | null;
  /** The team of their open primary posting (org_employee_assignments), when there is one. */
  teamId: string | null;
}

export interface TeamNode {
  id: string;
  parentTeamId: string | null;
  departmentId: string | null;
}

export interface ScopeStep {
  scopeType: PartnerScope;
  scopeId: string;
}

/**
 * Where to look, most specific first: the person, their team and its parents (to MAX_TEAM_DEPTH,
 * stopping at a repeat), then their department, or failing that the nearest team's department.
 */
export function scopeChain(p: PersonPlacement, teams: ReadonlyMap<string, TeamNode>): ScopeStep[] {
  const out: ScopeStep[] = [];
  const person = normId(p.employeeId);
  if (person) out.push({ scopeType: 'person', scopeId: person });
  const seen = new Set<string>();
  let teamDept: string | null = null;
  let t = normId(p.teamId);
  while (t && !seen.has(t) && seen.size < MAX_TEAM_DEPTH) {
    seen.add(t);
    out.push({ scopeType: 'team', scopeId: t });
    const node = teams.get(t);
    if (!node) break;
    if (!teamDept && normId(node.departmentId)) teamDept = normId(node.departmentId);
    t = normId(node.parentTeamId);
  }
  const dept = normId(p.departmentId) || teamDept;
  if (dept) out.push({ scopeType: 'department', scopeId: dept });
  return out;
}

export interface ResolvedRole {
  assignment: PartnerAssignment;
  via: ScopeStep;
}

export interface ResolvedPartners {
  primary: ResolvedRole | null;
  secondary: ResolvedRole | null;
  escalation: ResolvedRole | null;
}

const scopeKey = (scopeType: string, scopeId: string): string => scopeType + ':' + normId(scopeId);

/** The assignments in force on a day, by scope and role, for many lookups. */
export function indexInForce(assignments: readonly PartnerAssignment[], day: string): Map<string, PartnerAssignment[]> {
  const m = new Map<string, PartnerAssignment[]>();
  for (const a of assignments) {
    if (!inForceOn(a, day)) continue;
    const k = scopeKey(a.scopeType, a.scopeId) + ':' + a.role;
    const list = m.get(k);
    if (list) list.push(a); else m.set(k, [a]);
  }
  return m;
}

/**
 * The person's partner in each role on a day. `usable` says whether a named partner can act as one
 * (partnerStanding() === 'usable'); a row whose partner cannot is passed over, as is a row naming the
 * person as their own partner.
 */
export function resolvePartners(
  p: PersonPlacement,
  inForce: ReadonlyMap<string, PartnerAssignment[]>,
  teams: ReadonlyMap<string, TeamNode>,
  usable: (partnerEmployeeId: string) => boolean = () => true,
): ResolvedPartners {
  const chain = scopeChain(p, teams);
  const self = normId(p.employeeId);
  const find = (role: PartnerRole): ResolvedRole | null => {
    for (const step of chain) {
      const list = inForce.get(scopeKey(step.scopeType, step.scopeId) + ':' + role) || [];
      for (const a of list) {
        const partner = normId(a.partnerEmployeeId);
        if (partner === self || !usable(partner)) continue;
        return { assignment: a, via: step };
      }
    }
    return null;
  };
  return { primary: find('primary'), secondary: find('secondary'), escalation: find('escalation') };
}

export interface PartnerLoad {
  primary: number;
  secondary: number;
  escalation: number;
}

export interface CoverageResult {
  /** People counted. */
  people: number;
  withPrimary: number;
  /** hr_employees ids with no primary partner, in the order the people were given. */
  withoutPrimary: string[];
  /** By partner hr_employees id: how many people each covers in each role. */
  byPartner: Map<string, PartnerLoad>;
}

/** Everybody's partners on a day, counted. */
export function coverage(
  people: readonly PersonPlacement[],
  assignments: readonly PartnerAssignment[],
  teams: ReadonlyMap<string, TeamNode>,
  day: string,
  usable: (partnerEmployeeId: string) => boolean = () => true,
): CoverageResult {
  const inForce = indexInForce(assignments, day);
  const byPartner = new Map<string, PartnerLoad>();
  const withoutPrimary: string[] = [];
  let withPrimary = 0;
  const bump = (r: ResolvedRole | null, role: PartnerRole) => {
    if (!r) return;
    const k = normId(r.assignment.partnerEmployeeId);
    const load = byPartner.get(k) || { primary: 0, secondary: 0, escalation: 0 };
    load[role] += 1;
    byPartner.set(k, load);
  };
  for (const p of people) {
    const r = resolvePartners(p, inForce, teams, usable);
    if (r.primary) withPrimary += 1; else withoutPrimary.push(normId(p.employeeId));
    bump(r.primary, 'primary');
    bump(r.secondary, 'secondary');
    bump(r.escalation, 'escalation');
  }
  return { people: people.length, withPrimary, withoutPrimary, byPartner };
}

/**
 * Where a partner came from, in words. `forSelf` writes it to the person ("your team"), otherwise
 * about them ("their team"). `team` and `department` are the names of the scope the partner came
 * from, when known; `ownTeamId` is the person's own team, so a partner found on a parent team says so.
 */
export function basisText(
  via: ScopeStep,
  names: { team?: string | null; department?: string | null; ownTeamId?: string | null },
  forSelf: boolean,
): string {
  const whose = forSelf ? 'your' : 'their';
  if (via.scopeType === 'person') return forSelf ? 'Named for you' : 'Named for them';
  if (via.scopeType === 'team') {
    if (names.ownTeamId && normId(names.ownTeamId) !== normId(via.scopeId)) {
      return 'For ' + (names.team ? 'the ' + names.team + ' team' : 'a wider team') + ', which ' + whose + ' team is part of';
    }
    return 'For ' + whose + ' team' + (names.team ? ', ' + names.team : '');
  }
  return 'For ' + whose + ' department' + (names.department ? ', ' + names.department : '');
}

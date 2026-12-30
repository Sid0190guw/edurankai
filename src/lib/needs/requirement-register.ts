// src/lib/needs/requirement-register.ts — THE REQUIREMENT REGISTRY: its reads and its writes (Directive
// XXIII slice N1). The rules are in src/lib/needs/requirement-rule.ts; the tables in
// src/lib/needs/requirement-schema.ts; the route in src/lib/needs/requirement-route.ts; the screens are
// /portal/employee/requirements and /portal/employee/requirements/<id>.
//
// WHO MAY RAISE ONE. Anybody with an open employee record (requireEmployee), about the whole
// organisation, a department, themself, a person they are responsible for in the organisation graph,
// and the teams, positions and projects they can already see: a team or a position they are placed in, a
// position in a team they are placed in, or one that sits in a department they head (as
// /portal/organization shows them), a project the projects module lets them open. The HR desk may raise
// one about anybody with an open record, and about any team or position. The form offers a part of what
// the store accepts, never more, and the store checks it again. For a person the form offers themself and
// the people who report to them directly (the HR desk: everybody with an open record); the store also
// accepts anybody else isResponsibleFor() covers (further down their reporting line; a direct
// responsibility edge, such as functional manager, project manager, team lead, reviewer or executive
// sponsor; a department they head; or one hop of a delegation in force), so a hand-made POST about such
// a person is accepted, not refused.
//
// WHO SEES AND CHANGES ONE. The people named on it (mayView and mayTake in the rule file), checked again
// from a fresh read of the row, under a lock, at every write. There is no standing permission over every
// requirement. Each write runs the employee gate itself, so a hand-made POST is refused exactly as the
// page would refuse it. Every read of one requirement asks for it only where this person is named on it
// (namedOnSql, in the WHERE clause), so somebody not named on it gets no row: they are told what they
// would be told if it did not exist, before anything else is compared, and nothing about anybody on it
// is looked up for them.
//
// WHO DECIDES IT. Only the people its route named (mayTake): whoever holds it cannot choose who approves
// it by handing it on.
//
// WHO IT CAN BE HANDED TO, OR ASSIGNED TO. The people this person can already see in the organisation
// graph (themself, their reporting line up, everybody under them, the departments they head) and the
// people named on its route; the HR desk, anybody. The list and the check are one SQL fragment
// (peopleScopeSql). The list of who can be made accountable also leaves out internships, read for the
// whole list the way the check reads one person (resolveIsIntern with the conversion), and counts the
// people whose conversion could not be read. Anybody the check refuses gets the one sentence for a
// person who is not offered, whatever the reason, so an id cannot be probed.
//
// HISTORY. Every change appends a row to org_requirement_events in the same transaction as the change,
// with who made it, in which capacity, what changed and why. Nothing here updates or deletes one.
//
// THE DECISION REGISTRY (XXIII-47). Approving, rejecting and deferring are decisions: after the change is
// saved, each is recorded in the decision registry (recordDecisionEvent) as a proposal and how it was
// settled, under one correlation id, and the answer is appended to the history. The registry is switched
// off until slice B3 switches it on; until then the history says it was not recorded there, and why.
//
// WHAT IS READ ABOUT PEOPLE. Names, titles, departments, and whether a record and its sign-in are open;
// and, for the people it goes to or could go to (its route when it is raised, the person accountable, an
// assignee, a person it is handed to, the people offered for that), what decides whether a record is an
// internship: its employment type and classification, when that was last reviewed, the level of the role
// they were hired into, and a conversion out of the internship. Never an email address.
//
// EVERY READ SAYS WHY IT FAILED. A registry that is not set up says so; a read that failed says what
// failed. Neither is shown as "none". postgres-js returns plain arrays; the real Postgres reason is on
// e.cause.
//
// THE ORGANISATION GRAPH FAILS CLOSED, AND THAT IS NOT AN ANSWER HERE. Its readers answer null, false or
// [] when a read fails. Every read of it here runs inside graphReadsChecked(), so "nobody reports to
// you" and "who reports to you could not be read" are told apart: a raise or a route found again is not
// saved on a failed read, and a form says what it could not read instead of offering less in silence.
// That includes whether the graph holds any line at all (isInitialized), which decides whether the
// people-under fragments read it. A graph that is not set up on this database is not a failed read.
import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { logAudit } from '@/lib/audit';
import { requireEmployee } from '@/lib/auth/workspace-access';
import { holdsCapability } from '@/lib/auth/capability';
import type { Permission } from '@/lib/auth/permissions';
import { resolveIsIntern, needsConversionSignal, type InternSignals } from '@/lib/auth/intern-signals';
import { readConversions } from '@/lib/auth/intern-conversion';
import { underViewerIdsSql, headedDepartmentSql } from '@/lib/workforce/people-under';
import { ensureRequirementSchema } from '@/lib/needs/requirement-schema';
import { resolveRequirementRoute, type RouteUnit } from '@/lib/needs/requirement-route';
import {
  cleanRaiseInput, raiseProblems, firstReviewOn, allowedOrigins, cleanMoveInput, moveProblems, reviewAfter,
  mayView, mayTake, targetOf, isMoveAction, firstAccountable, onRoute, readRoute, decisionStateOf, categoryDef,
  cleanText, cleanLine, parseDuration, parseCost, reviewDayProblems, isReason, isUuid, normId, isDay, isUrgency,
  isActiveState, isOrigin, linkProblems, linkTable, isLinkKind, refLabel, stateLabel, outcomeLabel, linkLabel, dayWords,
  ENTERPRISE_ID, TITLE_MAX, TEXT_MAX, SHORT_MAX, APPROVALS_MAX, REASON_MAX, DURATION_MAX_DAYS, COST_MAX,
  type ActorFacts, type ActingAs, type ResolvedLeg, type OriginFacts, type LinkKind, type MoveAction,
} from '@/lib/needs/requirement-rule';

// Declared before every function that uses them: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const constraintOf = (e: any): string => String(e?.cause?.constraint_name || e?.constraint_name || '') + ' ' + reasonOf(e);
const logFail = (where: string, e: any) => console.error('[requirements] ' + where + ':', reasonOf(e));
const textOrNull = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/**
 * The capability that shows somebody the whole organisation: the one /portal/organization and the
 * directory decide by (ORG_FULL_VIEW_CAPABILITY in src/lib/org-chart.ts) and the HR desk opens on
 * (requireHrDesk in src/lib/workforce/hr-desk.ts). Named here so this file loads without the org chart.
 */
export const FULL_VIEW_CAPABILITY: Permission = 'employee.manage';

/** "In force now", for an org_employee_assignments row aliased by a fixed literal. */
const IN_FORCE_NOW = (a: string): SQL => sql.raw(
  a + ".status = 'active' AND " + a + '.effective_from <= NOW() AND (' + a + '.effective_to IS NULL OR ' + a + '.effective_to > NOW())',
);

/** The registry's own tables are missing: 42P01 naming one of them (another missing table is a different fact). */
function registryMissing(e: any): boolean {
  return codeOf(e) === '42P01' && /org_requirement/.test(reasonOf(e));
}
const tableMissing = (e: any): boolean => codeOf(e) === '42P01';

export const PAGE = '/portal/employee/requirements';
export const NOT_SET_UP = 'The requirement registry is not set up on this database yet. Open /admin/setup and press "Create module tables", or paste db/requirement-registry.sql into the SQL editor.';
const CHANGED = 'Somebody changed this requirement while you were looking at it, so nothing was saved. Reload the page and try again.';
/** One sentence for a requirement that does not exist and one this person is not named on, so an id cannot be probed. */
export const NOT_FOUND = 'That requirement could not be found, or you are not named on it.';
/**
 * One sentence for a person who is not offered, whoever they are and whatever the reason (outside what
 * this person can see, a closed record or sign-in, an internship for accountability), so an id cannot
 * be probed for anybody's record. The lists offer none of them.
 */
export const NOT_OFFERED = 'That person is not one of the people offered to you here, so nothing was saved. Choose from the list.';
/** For a person whose conversion out of an internship could not be read: it names nobody and says nothing about them. */
export const TARGET_UNCHECKED = 'Whether that person can be made accountable for it could not be checked just now, so nothing was saved. Try again in a moment.';
/** What the page says about a person accountable who can no longer act. Never which of the reasons it is. */
export const ACCOUNTABLE_CANNOT_ACT = 'Their employee record or their sign-in is no longer open.';

/** The most rows a list shows. Past it the page says so; nothing is cut silently. */
export const LIST_LIMIT = 500;
export const HISTORY_LIMIT = 200;
export const LINK_LIMIT = 100;
export const OPTION_LIMIT = 2000;

class Refusal extends Error {}

export interface WriteResult {
  ok: boolean;
  error: string | null;
  id?: string;
  refNo?: number;
  /** How the decision registry answered, for a decision. */
  registry?: string | null;
  /** For a decision: false when that answer could not be added to the history. */
  registryNoted?: boolean;
  /** False when the change stands and its audit line could not be written. */
  audited?: boolean;
}
const refused = (error: string): WriteResult => ({ ok: false, error });

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------

export interface Requirement {
  id: string;
  refNo: number;
  ref: string;
  category: string;
  level: string;
  unitId: string;
  unitName: string | null;
  unitDepartmentId: string | null;
  origin: string;
  originEngine: string | null;
  raisedByUserId: string | null;
  raisedByEmployeeId: string | null;
  raisedByName: string | null;
  title: string;
  situation: string;
  desiredOutcome: string;
  evidence: string | null;
  urgency: string;
  expectedImpact: string | null;
  recommendedAction: string | null;
  alternatives: string | null;
  requiredResources: string | null;
  requiredApprovals: string | null;
  durationDays: number | null;
  cost: string | null;
  currency: string | null;
  confidence: string | null;
  uncertainty: string | null;
  status: string;
  accountableEmployeeId: string | null;
  accountableName: string | null;
  assigneeEmployeeId: string | null;
  assigneeName: string | null;
  nextReviewOn: string | null;
  route: ResolvedLeg[];
  routeNote: string | null;
  outcomeKind: string | null;
  outcome: string | null;
  version: number;
  createdOn: string | null;
}

const REQ_SELECT = sql`
  SELECT r.id::text AS id, r.ref_no, r.category, r.unit_kind, r.unit_id, r.unit_name, r.unit_department_id,
         r.origin_kind, r.origin_engine, r.raised_by_user_id::text AS raised_by_user_id,
         r.raised_by_employee_id::text AS raised_by_employee_id, r.raised_by_name, r.title, r.current_situation,
         r.desired_outcome, r.evidence, r.urgency, r.expected_impact, r.recommended_action, r.alternatives,
         r.required_resources, r.required_approvals, r.estimated_duration_days, r.estimated_cost::text AS estimated_cost,
         r.cost_currency, r.confidence::text AS confidence, r.uncertainty, r.status,
         r.accountable_employee_id::text AS accountable_employee_id, r.assignee_employee_id::text AS assignee_employee_id,
         to_char(r.next_review_on, 'YYYY-MM-DD') AS next_review_on, r.route, r.route_note, r.outcome_kind, r.outcome,
         r.version, to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS created_on,
         ae.full_name AS accountable_name, se.full_name AS assignee_name
    FROM org_requirements r
    LEFT JOIN hr_employees ae ON ae.id = r.accountable_employee_id
    LEFT JOIN hr_employees se ON se.id = r.assignee_employee_id`;

/**
 * "This person is named on it", over an org_requirements row aliased `r`: the same test as mayView, in
 * SQL, so a read of a requirement returns no row at all to somebody not named on it. Built fresh for
 * each statement (a shared fragment can mis-bind its parameters). Nobody resolvable compiles to `false`.
 */
function namedOnSql(employeeId: string | null | undefined, userId: string | null | undefined): SQL {
  const e = normId(employeeId);
  const u = normId(userId);
  const parts: SQL[] = [];
  if (isUuid(e)) {
    parts.push(sql`r.raised_by_employee_id = ${e}::uuid`);
    parts.push(sql`r.accountable_employee_id = ${e}::uuid`);
    parts.push(sql`r.assignee_employee_id = ${e}::uuid`);
    parts.push(sql`(r.unit_kind = 'individual' AND r.unit_id = ${e})`);
    parts.push(sql`r.route @> ${JSON.stringify([{ employeeId: e }])}::jsonb`);
  }
  // Somebody rehired under a new record still sees what they raised under their sign-in.
  if (isUuid(u)) parts.push(sql`r.raised_by_user_id = ${u}::uuid`);
  return parts.length ? sql`(${sql.join(parts, sql` OR `)})` : sql`false`;
}

function toRequirement(r: any): Requirement {
  const refNo = Number(r.ref_no) || 0;
  const d = r.estimated_duration_days === null || r.estimated_duration_days === undefined ? null : Number(r.estimated_duration_days);
  return {
    id: normId(r.id),
    refNo,
    ref: refLabel(refNo),
    category: String(r.category || ''),
    level: String(r.unit_kind || ''),
    unitId: String(r.unit_id || ''),
    unitName: textOrNull(r.unit_name),
    unitDepartmentId: textOrNull(r.unit_department_id),
    origin: String(r.origin_kind || ''),
    originEngine: textOrNull(r.origin_engine),
    raisedByUserId: textOrNull(r.raised_by_user_id) ? normId(r.raised_by_user_id) : null,
    raisedByEmployeeId: textOrNull(r.raised_by_employee_id) ? normId(r.raised_by_employee_id) : null,
    raisedByName: textOrNull(r.raised_by_name),
    title: String(r.title || ''),
    situation: String(r.current_situation || ''),
    desiredOutcome: String(r.desired_outcome || ''),
    evidence: textOrNull(r.evidence),
    urgency: String(r.urgency || ''),
    expectedImpact: textOrNull(r.expected_impact),
    recommendedAction: textOrNull(r.recommended_action),
    alternatives: textOrNull(r.alternatives),
    requiredResources: textOrNull(r.required_resources),
    requiredApprovals: textOrNull(r.required_approvals),
    durationDays: d !== null && Number.isFinite(d) ? d : null,
    cost: textOrNull(r.estimated_cost),
    currency: textOrNull(r.cost_currency),
    confidence: textOrNull(r.confidence),
    uncertainty: textOrNull(r.uncertainty),
    status: String(r.status || ''),
    accountableEmployeeId: textOrNull(r.accountable_employee_id) ? normId(r.accountable_employee_id) : null,
    accountableName: textOrNull(r.accountable_name),
    assigneeEmployeeId: textOrNull(r.assignee_employee_id) ? normId(r.assignee_employee_id) : null,
    assigneeName: textOrNull(r.assignee_name),
    nextReviewOn: isDay(r.next_review_on) ? r.next_review_on : null,
    route: readRoute(r.route),
    routeNote: textOrNull(r.route_note),
    outcomeKind: textOrNull(r.outcome_kind),
    outcome: textOrNull(r.outcome),
    version: Number(r.version) || 1,
    createdOn: textOrNull(r.created_on),
  };
}

/** Whether the person accountable can still act: 'unknown' when that could not be read, never taken for 'no'. */
type AccountableStanding = 'yes' | 'no' | 'unknown';

/** How this person stands to this requirement. Whether the person accountable can act is read separately when it matters. */
function factsFor(req: Requirement, actor: { userId: string | null; employeeId: string; isIntern?: boolean }, standing: AccountableStanding = 'yes'): ActorFacts {
  const e = normId(actor.employeeId);
  return {
    isRaiser: (!!req.raisedByEmployeeId && req.raisedByEmployeeId === e) || (!!actor.userId && !!req.raisedByUserId && req.raisedByUserId === normId(actor.userId)),
    isSubject: isSubjectOf(req, e),
    isAccountable: !!req.accountableEmployeeId && req.accountableEmployeeId === e,
    isAssignee: !!req.assigneeEmployeeId && req.assigneeEmployeeId === e,
    onRoute: onRoute(req.route, e),
    // Unknown counts as able: nobody takes it over on a guess. accountableUnread says it was not known.
    accountableCanAct: standing !== 'no',
    accountableUnread: standing === 'unknown',
    isIntern: actor.isIntern === true,
  };
}

/** The requirement is about this one person. */
function isSubjectOf(req: Requirement, employeeId: string): boolean {
  return req.level === 'individual' && isUuid(normId(employeeId)) && normId(req.unitId) === normId(employeeId);
}

// ---------------------------------------------------------------------------------------------
// People, as they stand now
// ---------------------------------------------------------------------------------------------

/** Statuses that mean a person has left, as the rest of the HR desk reads them. */
const LEFT_STATUSES: ReadonlySet<string> = new Set(['exited', 'terminated', 'resigned', 'inactive']);

export interface PersonNow {
  found: boolean;
  name: string;
  /** An open record with a switched-on sign-in: someone who can act on a requirement. */
  canAct: boolean;
  /** Counted as an internship. Also true when a conversion out of one could not be read (see conversionUnread). */
  isIntern: boolean;
  /** Whether an internship had ended could not be read, so it is still counted as one. */
  conversionUnread: boolean;
  /** Why they cannot act, in a sentence, for the server log; null when they can. Never shown on a page. */
  why: string | null;
}

/** A person's record and sign-in, read fresh. Throws on a failed read, so a caller can say it failed. */
async function personNow(employeeId: string): Promise<PersonNow> {
  const read = async (withSignals: boolean) => rowsOf(await db.execute(withSignals
    ? sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.is_active, e.employment_status, e.employment_type,
             e.classification, e.classification_reviewed_at, ro.level AS seniority,
             u.id::text AS user_id, u.is_active AS account_active
        FROM hr_employees e
        LEFT JOIN users u ON u.id = e.user_id
        LEFT JOIN applications ap ON ap.id = e.application_id
        LEFT JOIN roles ro ON ro.id = ap.role_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`
    : sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.is_active, e.employment_status, e.employment_type,
             u.id::text AS user_id, u.is_active AS account_active
        FROM hr_employees e
        LEFT JOIN users u ON u.id = e.user_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`))[0];
  let r: any;
  let withSignals = true;
  try {
    r = await read(true);
  } catch (e: any) {
    if (codeOf(e) !== '42703') throw e;
    withSignals = false;
    r = await read(false);
  }
  if (!r) return { found: false, name: 'That person', canAct: false, isIntern: false, conversionUnread: false, why: 'That person has no employee record.' };
  const name = String(r.full_name || 'That person');
  let why: string | null = null;
  if (r.is_active === false || LEFT_STATUSES.has(String(r.employment_status || '').trim().toLowerCase())) why = name + '\'s employee record is closed.';
  else if (!textOrNull(r.user_id)) why = name + ' has no sign-in.';
  else if (r.account_active === false) why = name + '\'s sign-in is switched off.';
  const sig = internSignalsOf(r, withSignals);
  let conversionUnread = false;
  if (needsConversionSignal(sig)) {
    const m = await readConversions([employeeId]);
    // A conversion that could not be read is never taken as one: the record stays an internship here,
    // and the caller says it could not be checked rather than that it is one.
    conversionUnread = !m;
    sig.convertedToEmploymentType = m ? (m.get(employeeId) ?? null) : null;
  }
  return { found: true, name, canAct: why === null, isIntern: resolveIsIntern(sig), conversionUnread, why };
}

/** The signals that decide an internship, from a row read with them (or without, on an older database). */
function internSignalsOf(r: any, withSignals: boolean): InternSignals {
  return withSignals
    ? { classification: r.classification ?? null, classificationReviewedAt: r.classification_reviewed_at ?? null, seniority: r.seniority ?? null, employmentType: r.employment_type ?? null, designation: r.designation ?? null }
    : { employmentType: r.employment_type ?? null, designation: r.designation ?? null };
}

// ---------------------------------------------------------------------------------------------
// The actor, and how far they see
// ---------------------------------------------------------------------------------------------

interface Actor { userId: string | null; employeeId: string; name: string; isIntern: boolean }

function actorOf(user: any, gate: any): Actor {
  return {
    userId: isUuid(normId(user?.id)) ? normId(user.id) : null,
    employeeId: normId(gate?.workspace?.employeeId),
    name: String(gate?.workspace?.fullName || user?.name || 'An employee').trim().slice(0, 200),
    isIntern: gate?.workspace?.isIntern === true,
  };
}

/** As much of the employee gate's answer as the reads need. The department scope comes from the session. */
function wsOf(gate: any): WorkspaceFacts {
  const w = gate?.workspace || {};
  return {
    employeeId: normId(w.employeeId),
    fullName: String(w.fullName || ''),
    isIntern: w.isIntern === true,
    scopeDepartmentId: textOrNull(gate?.scopeDepartmentId ?? w.scopeDepartmentId),
  };
}

/** As much of the employee gate's workspace as these reads need. */
export interface WorkspaceFacts {
  employeeId: string;
  fullName?: string;
  isIntern?: boolean;
  /** From the session, as the employee gate gives it. Never from a form. */
  scopeDepartmentId?: string | null;
}

/** Who a person is, for raising a requirement: what they may raise it as, and how far they see. */
interface Standing extends OriginFacts {
  /** The people who report to them directly, from the organisation graph. */
  reports: Option[];
  /** The departments the graph records them as heading. */
  headedDepartmentIds: string[];
  /**
   * What could not be read: 'hr' is the HR desk's check; 'reports' who reports to them directly and
   * 'headed' the departments they head, each its own read of the organisation graph, so one that failed
   * is told apart from one that answered.
   */
  unread: ('hr' | 'reports' | 'headed')[];
}

/**
 * What the raiser may say they raise it as, and what they can name. A fact that cannot be read counts as
 * no, and is listed in `unread`, so the page and the store can say it could not be checked.
 */
async function standingOf(user: any, ws: WorkspaceFacts): Promise<Standing> {
  const me = normId(ws.employeeId);
  const unread: ('hr' | 'reports' | 'headed')[] = [];
  let hrDesk = false;
  try {
    const { requireHrDesk } = await import('@/lib/workforce/hr-desk');
    hrDesk = (await requireHrDesk(user, PAGE)).ok === true;
  } catch (e: any) { logFail('standing: hr desk', e); }
  // requireHrDesk refuses a holder of the HR permission with an open record that is not an internship
  // only when its own read of that record did not answer: the employee gate has just read it.
  if (!hrDesk && holdsCapability(user, FULL_VIEW_CAPABILITY) && ws.isIntern !== true) unread.push('hr');
  let reports: Option[] = [];
  let headedDepartmentIds: string[] = [];
  // Each read in its own scope: one can fail while the other answers, and the form says which.
  try {
    const g = await import('@/lib/org-graph');
    const r = await g.graphReadsChecked(() => g.getDirectReports(me));
    if (r.failed.length) unread.push('reports');
    else {
      reports = r.value
        .filter((p: any) => isUuid(normId(p?.employeeId)))
        .map((p: any) => ({ id: normId(p.employeeId), name: String(p.fullName || 'Unnamed'), detail: textOrNull(p.designation) }));
    }
    const h = await g.graphReadsChecked(() => g.getHeadedDepartmentIds(me));
    if (h.failed.length) unread.push('headed');
    else headedDepartmentIds = h.value.map((d: any) => String(d)).filter(Boolean);
  } catch (e: any) {
    logFail('standing: graph', e);
    if (unread.indexOf('reports') < 0) unread.push('reports');
    if (unread.indexOf('headed') < 0) unread.push('headed');
    reports = [];
    headedDepartmentIds = [];
  }
  return { hrDesk, hasReports: reports.length > 0, headsDepartment: headedDepartmentIds.length > 0, leadsSubject: false, reports, headedDepartmentIds, unread };
}

/**
 * THE TEAMS OR POSITIONS THIS PERSON MAY NAME, over `t` (teams) or `p` (positions), as /portal/organization
 * shows them: the HR desk, every one; somebody the graph records as heading a department, the ones in it;
 * everybody, the ones they are placed in (a position also counts when it sits in a team they are placed
 * in). An unresolvable person compiles to `false`, which is none, never all.
 */
function unitScopeSql(kind: 'team' | 'position', s: Standing, employeeId: string, withPlacements: boolean): SQL {
  if (s.hrDesk) return sql`true`;
  const a = kind === 'team' ? sql.raw('t') : sql.raw('p');
  const parts: SQL[] = [];
  if (s.headedDepartmentIds.length) parts.push(sql`${a}.department_id::text IN (${sql.join(s.headedDepartmentIds.map((d) => sql`${d}`), sql`, `)})`);
  if (withPlacements && isUuid(employeeId)) {
    parts.push(kind === 'team'
      ? sql`EXISTS (SELECT 1 FROM org_employee_assignments x WHERE x.team_id = t.id AND x.employee_id = ${employeeId}::uuid AND ${IN_FORCE_NOW('x')})`
      : sql`EXISTS (SELECT 1 FROM org_employee_assignments x WHERE (x.position_id = p.id OR (p.team_id IS NOT NULL AND x.team_id = p.team_id)) AND x.employee_id = ${employeeId}::uuid AND ${IN_FORCE_NOW('x')})`);
  }
  return parts.length ? sql`(${sql.join(parts, sql` OR `)})` : sql`false`;
}

/** Run a query built on unitScopeSql; a database without the placements table answers from the departments alone. */
async function scopedUnitRows(kind: 'team' | 'position', s: Standing, employeeId: string, q: (scope: SQL) => SQL): Promise<any[]> {
  try {
    return rowsOf(await db.execute(q(unitScopeSql(kind, s, employeeId, true))));
  } catch (e: any) {
    if (!(tableMissing(e) && /org_employee_assignments/.test(reasonOf(e)))) throw e;
    return rowsOf(await db.execute(q(unitScopeSql(kind, s, employeeId, false))));
  }
}

// ---------------------------------------------------------------------------------------------
// The unit a requirement is about
// ---------------------------------------------------------------------------------------------

export interface UnitNow {
  name: string;
  departmentId: string | null;
  subjectEmployeeId: string | null;
}

type UnitAnswer = { ok: true; unit: UnitNow } | { ok: false; error: string };

const COULD_NOT_CHECK_UNIT = 'What it is about could not be checked just now, so nothing was saved. Try again in a moment.';

/**
 * The unit as it stands now: it exists, it is active, and the raiser may name it. Whether they may name
 * it is asked first, so the answer about a unit they may not name is the same whether or not it exists.
 */
async function unitNow(level: string, unitId: string, ctx: { user: any; actorEmployeeId: string; standing: Standing }): Promise<UnitAnswer> {
  const s = ctx.standing;
  const me = ctx.actorEmployeeId;
  try {
    if (level === 'enterprise') return { ok: true, unit: { name: 'The whole organisation', departmentId: null, subjectEmployeeId: null } };
    if (level === 'department') {
      // departments is small, and its id is a short key or a uuid depending on the database: compared as text.
      const r = rowsOf(await db.execute(sql`SELECT id::text AS id, name FROM departments WHERE lower(id::text) = ${unitId.toLowerCase()} LIMIT 1`))[0];
      return r ? { ok: true, unit: { name: String(r.name || unitId), departmentId: String(r.id), subjectEmployeeId: null } } : { ok: false, error: 'That department could not be found. Nothing was saved.' };
    }
    if (level === 'team' || level === 'position') {
      const word = level === 'team' ? 'team' : 'position';
      const r = (await scopedUnitRows(level, s, me, (scope) => level === 'team'
        ? sql`SELECT t.name AS name, t.department_id AS department_id, t.is_active AS is_active FROM org_teams t WHERE t.id = ${unitId}::uuid AND ${scope} LIMIT 1`
        : sql`SELECT p.title AS name, p.department_id AS department_id, p.is_active AS is_active FROM org_positions p WHERE p.id = ${unitId}::uuid AND ${scope} LIMIT 1`))[0];
      if (!r) {
        // The HR desk may name every one, so for it no row means there is no such team or position.
        if (s.hrDesk) return { ok: false, error: 'That ' + word + ' could not be found. Nothing was saved.' };
        // Not among the ones they can name. When which departments they head, or whether they hold the HR
        // desk, could not be read, that is not known.
        if (s.unread.indexOf('headed') >= 0 || s.unread.indexOf('hr') >= 0) return { ok: false, error: COULD_NOT_CHECK_UNIT };
        return { ok: false, error: 'That ' + word + ' is not one you can raise a requirement about: one you are placed in, or one in a department you head. Nothing was saved.' };
      }
      if (r.is_active === false) return { ok: false, error: 'That ' + word + ' is no longer active. Nothing was saved.' };
      return { ok: true, unit: { name: String(r.name || (level === 'team' ? 'Unnamed team' : 'Untitled position')), departmentId: textOrNull(r.department_id), subjectEmployeeId: null } };
    }
    if (level === 'project') {
      // The projects module decides who may see a project; this asks it, and never widens its answer.
      const { projectAuthority } = await import('@/lib/projects');
      const g = await import('@/lib/org-graph');
      const seen = await g.graphReadsChecked(() => projectAuthority(ctx.user, unitId));
      if (!seen.value.maySee) {
        // Its own membership read failing is not "you may not see it" either.
        if (seen.failed.length || seen.value.readFailed === true) return { ok: false, error: COULD_NOT_CHECK_UNIT };
        return { ok: false, error: 'That project is not one you can see, so a requirement cannot be raised about it here. Nothing was saved.' };
      }
      const r = rowsOf(await db.execute(sql`SELECT name, code, department_id FROM projects WHERE id = ${unitId}::uuid LIMIT 1`))[0];
      if (!r) return { ok: false, error: 'That project could not be found. Nothing was saved.' };
      return { ok: true, unit: { name: String(r.name || r.code || 'Unnamed project'), departmentId: textOrNull(r.department_id), subjectEmployeeId: null } };
    }
    // One person: themself, somebody they are responsible for in the graph, or anybody for the HR desk.
    if (unitId !== me && !s.hrDesk) {
      const g = await import('@/lib/org-graph');
      const c = await g.graphReadsChecked(() => g.isResponsibleFor(me, unitId));
      if (!c.value) {
        if (c.failed.length || s.unread.indexOf('hr') >= 0) return { ok: false, error: 'Whether you are responsible for them could not be checked just now, so nothing was saved. Try again in a moment.' };
        return { ok: false, error: 'You can raise a requirement about yourself, or about someone you are responsible for. Nothing was saved.' };
      }
    }
    const r = rowsOf(await db.execute(sql`SELECT full_name, is_active, department_id::text AS department_id FROM hr_employees WHERE id = ${unitId}::uuid LIMIT 1`))[0];
    if (!r) return { ok: false, error: 'That person\'s record could not be found. Nothing was saved.' };
    if (r.is_active === false) return { ok: false, error: String(r.full_name || 'That person') + '\'s record is closed. Nothing was saved.' };
    return { ok: true, unit: { name: String(r.full_name || 'This person'), departmentId: textOrNull(r.department_id), subjectEmployeeId: unitId } };
  } catch (e: any) {
    if (tableMissing(e) && level !== 'individual' && level !== 'department' && !registryMissing(e)) {
      return { ok: false, error: (level === 'project' ? 'Projects' : level === 'team' ? 'Teams' : 'Positions') + ' are not set up on this database, so a requirement cannot name one. Nothing was saved.' };
    }
    logFail('unit check', e);
    return { ok: false, error: COULD_NOT_CHECK_UNIT };
  }
}

// ---------------------------------------------------------------------------------------------
// Writing the history
// ---------------------------------------------------------------------------------------------

interface EventInput {
  requirementId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: Actor;
  actedAs: string;
  note: string | null;
  changes: Record<string, unknown>;
  correlationId: string;
}

/** One history row, numbered after the last one in the same statement. */
async function appendEvent(runner: any, ev: EventInput): Promise<void> {
  await runner.execute(sql`
    INSERT INTO org_requirement_events
      (requirement_id, seq, action, from_status, to_status, actor_user_id, actor_employee_id, actor_name, acted_as, note, changes, correlation_id)
    SELECT ${ev.requirementId}::uuid, COALESCE(MAX(seq), 0) + 1, ${ev.action}, ${ev.fromStatus}, ${ev.toStatus},
           ${ev.actor.userId}::uuid, ${isUuid(ev.actor.employeeId) ? ev.actor.employeeId : null}::uuid, ${ev.actor.name},
           ${ev.actedAs}, ${ev.note}, ${JSON.stringify(ev.changes || {})}::jsonb, ${ev.correlationId}
      FROM org_requirement_events
     WHERE requirement_id = ${ev.requirementId}::uuid`);
}

/**
 * A history row written after a change's transaction (the registry's answer). It takes the requirement's
 * row lock first, as every change does, so it is numbered after a change in flight and never beside it:
 * without the lock both would read the same last number, and the change would be the one refused.
 * Tried again if it still lost its number.
 */
async function appendEventAlone(ev: EventInput): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db.transaction(async (tx: any) => {
        await tx.execute(sql`SELECT id FROM org_requirements WHERE id = ${ev.requirementId}::uuid FOR UPDATE`);
        await appendEvent(tx, ev);
      });
      return true;
    } catch (e: any) {
      if (codeOf(e) === '23505') continue;
      logFail('history', e);
      return false;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// READS
// ---------------------------------------------------------------------------------------------

export type ListAnswer =
  | { state: 'not-installed' }
  | { state: 'failed'; reason: string }
  | { state: 'ok'; rows: (Requirement & { mine: { raised: boolean; accountable: boolean; assigned: boolean; routed: boolean; about: boolean } })[]; limited: boolean };

/** Every requirement this person is named on, active ones first, the soonest review first. */
export async function readMyRequirements(employeeId: string, userId: string | null): Promise<ListAnswer> {
  const e = normId(employeeId);
  if (!isUuid(e)) return { state: 'failed', reason: 'Your employee record could not be identified.' };
  const u = isUuid(normId(userId)) ? normId(userId) : null;
  try {
    await ensureRequirementSchema();
    const rows = rowsOf(await db.execute(sql`
      ${REQ_SELECT}
       WHERE ${namedOnSql(e, u)}
       ORDER BY (r.status IN ('rejected', 'closed')) ASC, r.next_review_on ASC NULLS LAST, r.created_at DESC
       LIMIT ${LIST_LIMIT + 1}`));
    const limited = rows.length > LIST_LIMIT;
    const out = rows.slice(0, LIST_LIMIT).map(toRequirement).map((req) => {
      const f = factsFor(req, { userId: u, employeeId: e });
      return { ...req, mine: { raised: f.isRaiser, accountable: f.isAccountable, assigned: f.isAssignee, routed: f.onRoute, about: f.isSubject } };
    });
    return { state: 'ok', rows: out, limited };
  } catch (err: any) {
    if (registryMissing(err)) return { state: 'not-installed' };
    logFail('my requirements', err);
    return { state: 'failed', reason: reasonOf(err) };
  }
}

export interface HistoryRow {
  seq: number;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorName: string | null;
  actedAs: string | null;
  note: string | null;
  changes: Record<string, unknown>;
  at: string | null;
}

export interface LinkRow {
  id: string;
  kind: string;
  linkId: string;
  status: string;
  linkedByName: string | null;
  linkedOn: string | null;
  removedByName: string | null;
  removedReason: string | null;
}

export type DetailAnswer =
  | { state: 'not-installed' }
  | { state: 'failed'; reason: string }
  /** There is no such requirement, or this person is not named on it: the same answer, so an id cannot be probed. */
  | { state: 'not-found' }
  | {
    state: 'ok';
    req: Requirement;
    facts: ActorFacts;
    /** Why the person accountable can no longer act; null when they can. */
    accountableWhy: string | null;
    history: HistoryRow[];
    historyLimited: boolean;
    /** The history could not be read: the page says so instead of showing none. */
    historyFailed: boolean;
    /** Why, in a sentence, when it could not be read. */
    historyProblem: string | null;
    links: LinkRow[];
    /** More links than LINK_LIMIT: the page says only the latest are shown. */
    linksLimited: boolean;
    linksFailed: boolean;
    linksProblem: string | null;
    /** Set when part of the page could not be read: the history or the links, in a sentence. */
    partFailed: string | null;
  };

const parseChanges = (v: any): Record<string, unknown> => {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string') { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } }
  return {};
};

/**
 * One requirement, for someone named on it, with its history and links. The read asks for it only where
 * this person is named on it, so anybody else gets no row, and the answer for a requirement that does not
 * exist: nothing about it, or about anybody on it, is read for them.
 */
export async function readRequirement(id: unknown, viewer: { userId: string | null; employeeId: string; isIntern?: boolean }): Promise<DetailAnswer> {
  const rid = normId(id);
  if (!isUuid(rid)) return { state: 'not-found' };
  let req: Requirement;
  try {
    await ensureRequirementSchema();
    const r = rowsOf(await db.execute(sql`${REQ_SELECT} WHERE r.id = ${rid}::uuid AND ${namedOnSql(viewer.employeeId, viewer.userId)} LIMIT 1`))[0];
    if (!r) return { state: 'not-found' };
    req = toRequirement(r);
  } catch (e: any) {
    if (registryMissing(e)) return { state: 'not-installed' };
    logFail('requirement', e);
    return { state: 'failed', reason: reasonOf(e) };
  }
  // The same test again, in code: the condition above and mayView never disagree, and if they ever did,
  // the narrower answer wins.
  if (!mayView(factsFor(req, viewer))) return { state: 'not-found' };
  // The page says that they can no longer act, never which reason it is: a closed record and a
  // switched-off sign-in are HR facts about a person, and everybody named on it reads this. A read that
  // failed is unknown, never "cannot act": nobody may take it over on a guess, and the page says so.
  const standing = await accountableCanAct(req);
  const accountableWhy = standing === 'no' && req.accountableEmployeeId ? ACCOUNTABLE_CANNOT_ACT : null;
  const facts = factsFor(req, viewer, standing);

  const failures: string[] = [];
  let history: HistoryRow[] = [];
  let historyLimited = false;
  let historyFailed = false;
  let linksFailed = false;
  let historyProblem: string | null = null;
  let linksProblem: string | null = null;
  try {
    const rows = rowsOf(await db.execute(sql`
      SELECT seq, action, from_status, to_status, actor_name, acted_as, note, changes,
             to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS at
        FROM org_requirement_events
       WHERE requirement_id = ${rid}::uuid
       ORDER BY seq DESC
       LIMIT ${HISTORY_LIMIT + 1}`));
    historyLimited = rows.length > HISTORY_LIMIT;
    history = rows.slice(0, HISTORY_LIMIT).map((x: any) => ({
      seq: Number(x.seq) || 0, action: String(x.action || ''), fromStatus: textOrNull(x.from_status), toStatus: textOrNull(x.to_status),
      actorName: textOrNull(x.actor_name), actedAs: textOrNull(x.acted_as), note: textOrNull(x.note), changes: parseChanges(x.changes), at: textOrNull(x.at),
    }));
  } catch (e: any) {
    logFail('history read', e);
    historyFailed = true;
    historyProblem = registryMissing(e)
      ? 'The registry\'s history table is not set up on this database, so the history cannot be shown. ' + NOT_SET_UP
      : 'The history could not be read just now, so it is not shown here. That does not mean nothing happened.';
    failures.push(historyProblem);
  }
  let links: LinkRow[] = [];
  let linksLimited = false;
  try {
    const rows = rowsOf(await db.execute(sql`
      SELECT id::text AS id, link_kind, link_id::text AS link_id, status, linked_by_name,
             to_char(linked_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS linked_on, removed_by_name, removed_reason
        FROM org_requirement_links
       WHERE requirement_id = ${rid}::uuid
       ORDER BY linked_at DESC
       LIMIT ${LINK_LIMIT + 1}`));
    linksLimited = rows.length > LINK_LIMIT;
    links = rows.slice(0, LINK_LIMIT).filter((x: any) => isLinkKind(x.link_kind)).map((x: any) => ({
      id: normId(x.id), kind: String(x.link_kind), linkId: normId(x.link_id), status: String(x.status || 'active'),
      linkedByName: textOrNull(x.linked_by_name), linkedOn: textOrNull(x.linked_on), removedByName: textOrNull(x.removed_by_name), removedReason: textOrNull(x.removed_reason),
    }));
  } catch (e: any) {
    logFail('links read', e);
    linksFailed = true;
    linksProblem = registryMissing(e)
      ? 'The registry\'s links table is not set up on this database, so linked records cannot be shown. ' + NOT_SET_UP
      : 'The linked records could not be read just now, so none are shown here. That does not mean there are none.';
    failures.push(linksProblem);
  }
  return {
    state: 'ok', req, facts, accountableWhy, history, historyLimited, historyFailed, historyProblem, links, linksLimited, linksFailed, linksProblem,
    partFailed: failures.length ? failures.join(' ') : null,
  };
}

export interface Option { id: string; name: string; detail: string | null }

export interface RaiseOptions {
  departments: Option[];
  teams: Option[];
  positions: Option[];
  projects: Option[];
  /** The raiser and the people who report to them directly; for the HR desk, everybody with an open record. */
  people: Option[];
  /** Admitted by the HR desk, so it may raise one about anybody with an open record, and any team or position. */
  hrDesk: boolean;
  origins: string[];
  /** Each list that could not be read, or was cut, in a sentence. */
  unread: string[];
}

/** The most projects the projects module gives in one read. */
export const PROJECT_OPTION_LIMIT = 500;

/** "Is this person here": an open record, as the HR desk reads one. Over an hr_employees row aliased `e`. */
const OPEN_RECORD_SQL = sql`e.is_active IS NOT FALSE AND lower(COALESCE(e.employment_status, '')) NOT IN ('exited', 'terminated', 'resigned', 'inactive')`;

export const STANDING_UNREAD_HR = 'Whether you hold the HR desk could not be checked just now, so only what you can see yourself is offered, and raising it for HR is not offered until it can be.';
export const STANDING_UNREAD_REPORTS = 'Who reports to you could not be read just now, so the people who report to you are not offered, and raising it as their reporting lead or as a manager is not offered until it can be.';
/** The HR desk is offered everybody whatever its reports, so only the ways of raising it are missing. */
export const STANDING_UNREAD_REPORTS_DESK = 'Who reports to you could not be read just now, so raising it as their reporting lead or as a manager is not offered until it can be.';
export const STANDING_UNREAD_HEADED = 'Which departments you head could not be read just now, so the teams and positions in them are not offered, and raising it as a senior authority is not offered until it can be.';
/** The HR desk is offered every team and position whatever it heads. */
export const STANDING_UNREAD_HEADED_DESK = 'Which departments you head could not be read just now, so raising it as a senior authority is not offered until it can be.';

/**
 * What the raise form offers this person: the units the store accepts from them, read the same way, and among
 * people themself and their direct reports (the store also accepts anybody else the graph makes them
 * responsible for; see the header). A list that cannot be read is said to be missing, never shown empty in
 * silence.
 */
export async function readRaiseOptions(user: any, ws: WorkspaceFacts): Promise<RaiseOptions> {
  const me = normId(ws.employeeId);
  const unread: string[] = [];
  const s = await standingOf(user, ws);
  if (s.unread.indexOf('hr') >= 0) unread.push(STANDING_UNREAD_HR);
  if (s.unread.indexOf('reports') >= 0) unread.push(s.hrDesk ? STANDING_UNREAD_REPORTS_DESK : STANDING_UNREAD_REPORTS);
  if (s.unread.indexOf('headed') >= 0) unread.push(s.hrDesk ? STANDING_UNREAD_HEADED_DESK : STANDING_UNREAD_HEADED);
  const list = async (what: string, run: () => Promise<any[]>, map: (x: any) => Option, missingOk = true): Promise<Option[]> => {
    try {
      return (await run()).map(map);
    } catch (e: any) {
      if (missingOk && tableMissing(e) && !registryMissing(e)) return [];
      logFail('options: ' + what, e);
      unread.push('The ' + what + ' could not be read just now, so none are offered.');
      return [];
    }
  };
  const departments = await list('departments',
    async () => rowsOf(await db.execute(sql`SELECT id::text AS id, name FROM departments ORDER BY name LIMIT ${OPTION_LIMIT}`)),
    (x) => ({ id: String(x.id), name: String(x.name || x.id), detail: null }), false);
  const teams = await list('teams',
    () => scopedUnitRows('team', s, me, (scope) => sql`SELECT t.id::text AS id, t.name AS name FROM org_teams t WHERE t.is_active = true AND ${scope} ORDER BY t.name LIMIT ${OPTION_LIMIT}`),
    (x) => ({ id: normId(x.id), name: String(x.name || 'Unnamed team'), detail: null }));
  const positions = await list('positions',
    () => scopedUnitRows('position', s, me, (scope) => sql`SELECT p.id::text AS id, p.title AS title FROM org_positions p WHERE p.is_active = true AND ${scope} ORDER BY p.title LIMIT ${OPTION_LIMIT}`),
    (x) => ({ id: normId(x.id), name: String(x.title || 'Untitled position'), detail: null }));

  // The projects module decides which projects this person sees; this offers exactly its list.
  let projects: Option[] = [];
  try {
    const { listProjects } = await import('@/lib/projects');
    const g = await import('@/lib/org-graph');
    const c = await g.graphReadsChecked(() => listProjects(user, { limit: PROJECT_OPTION_LIMIT }));
    if (!c.value.ok) unread.push('The projects you can see could not be read just now, so none are offered.');
    else {
      projects = c.value.projects
        .filter((p: any) => isUuid(normId(p?.id)))
        .map((p: any) => ({ id: normId(p.id), name: String(p.name || p.code || 'Unnamed project'), detail: textOrNull(p.code) }));
      if (c.failed.length) unread.push('Which projects you can see could not all be checked just now, so some may be missing from the list.');
      if (c.value.projects.length >= PROJECT_OPTION_LIMIT) unread.push('Only the first ' + PROJECT_OPTION_LIMIT + ' projects you can see are offered.');
    }
  } catch (e: any) {
    logFail('options: projects', e);
    unread.push('The projects you can see could not be read just now, so none are offered.');
  }

  const people: Option[] = [{ id: me, name: (ws.fullName || 'You') + ' (you)', detail: null }];
  const add = (o: Option) => {
    if (isUuid(o.id) && !people.some((x) => x.id === o.id)) people.push(o);
  };
  for (const p of s.reports) add(p);
  if (s.hrDesk) {
    try {
      const rows = rowsOf(await db.execute(sql`
        SELECT e.id::text AS id, e.full_name, e.designation
          FROM hr_employees e
         WHERE ${OPEN_RECORD_SQL}
         ORDER BY e.full_name
         LIMIT ${OPTION_LIMIT + 1}`));
      for (const x of rows.slice(0, OPTION_LIMIT)) add({ id: normId(x.id), name: String(x.full_name || 'Unnamed'), detail: textOrNull(x.designation) });
      if (rows.length > OPTION_LIMIT) unread.push('Only the first ' + OPTION_LIMIT + ' people are offered.');
    } catch (e: any) {
      logFail('options: everybody', e);
      unread.push('The list of everybody with an open record could not be read just now, so only you and the people who report to you are offered.');
    }
  }
  // 'reporting_lead' is about one person who reports to them directly, so it is offered when anybody does.
  const origins = allowedOrigins({ ...s, leadsSubject: s.reports.length > 0 });
  return { departments, teams, positions, projects, people, hrDesk: s.hrDesk, origins, unread };
}

// ---------------------------------------------------------------------------------------------
// WHO IT CAN BE HANDED TO, OR ASSIGNED TO
// ---------------------------------------------------------------------------------------------

interface PeopleScope {
  /** The HR desk: anybody. */
  everyone: boolean;
  viewerUserId: string | null;
  /** From the session, as the employee gate gives it. Never from a form. */
  scopeDepartmentId: string | null;
  graphReady: boolean;
  /** Themself, their reporting line up, and everybody named on the requirement. */
  extra: string[];
  /**
   * What could not be read: the scope is narrower than it should be, never wider. 'hr' the HR desk's check;
   * 'line' their reporting line up; 'tree' whether the organisation chart holds anybody, which decides
   * whether the people under them and the departments they head are read from it.
   */
  unread: ('hr' | 'line' | 'tree')[];
}

/**
 * The people this person may hand a requirement to, or assign it to: the people they can already see in the
 * organisation graph (/portal/organization and the directory decide the same way), and everybody named on
 * the requirement. The HR desk sees everybody, as it does on the desk.
 */
async function peopleScope(user: any, ws: WorkspaceFacts, req: Requirement): Promise<PeopleScope> {
  const me = normId(ws.employeeId);
  const unread: ('hr' | 'line' | 'tree')[] = [];
  let everyone = false;
  try {
    const { requireHrDesk } = await import('@/lib/workforce/hr-desk');
    everyone = (await requireHrDesk(user, PAGE)).ok === true;
  } catch (e: any) { logFail('people scope: hr desk', e); }
  if (!everyone && holdsCapability(user, FULL_VIEW_CAPABILITY) && ws.isIntern !== true) unread.push('hr');
  const extra = new Set<string>();
  const add = (v: unknown) => {
    const x = normId(v);
    if (isUuid(x)) extra.add(x);
  };
  add(me);
  add(req.raisedByEmployeeId);
  add(req.accountableEmployeeId);
  add(req.assigneeEmployeeId);
  if (req.level === 'individual') add(req.unitId);
  for (const l of req.route) add(l.employeeId);
  let graphReady = false;
  if (!everyone) {
    let g: any = null;
    try {
      g = await import('@/lib/org-graph');
    } catch (e: any) {
      logFail('people scope: organisation graph', e);
      unread.push('line', 'tree');
    }
    if (g) {
      try {
        const c = await g.graphReadsChecked(() => g.getReportingChain(me));
        for (const l of c.value) add(l.employeeId);
        if (c.failed.length) unread.push('line');
      } catch (e: any) {
        logFail('people scope: reporting line', e);
        unread.push('line');
      }
      // Read here, not from people-under's cached answer, which keeps a failed read as "nobody recorded" for
      // a minute: a chart that could not be read is said to be, never taken as empty. Its edges all require
      // an active relationship, so one active row is what decides whether it is read from at all.
      try {
        const t = await g.graphReadsChecked(() => g.isInitialized());
        graphReady = t.value === true;
        if (t.failed.length) unread.push('tree');
      } catch (e: any) {
        logFail('people scope: organisation chart', e);
        unread.push('tree');
      }
    }
  }
  return {
    everyone, viewerUserId: isUuid(normId(user?.id)) ? normId(user.id) : null,
    scopeDepartmentId: textOrNull(ws.scopeDepartmentId), graphReady, extra: Array.from(extra), unread,
  };
}

/** The scope as one condition over an hr_employees row aliased `e`: the list and the check are both built on it. */
function peopleScopeSql(s: PeopleScope): SQL {
  if (s.everyone) return sql`true`;
  const parts: SQL[] = [];
  if (s.viewerUserId) {
    parts.push(sql`e.user_id = ${s.viewerUserId}::uuid`);
    parts.push(sql`e.id IN (${underViewerIdsSql(s.viewerUserId, s.graphReady)})`);
  }
  parts.push(headedDepartmentSql(s.viewerUserId || '', s.scopeDepartmentId, s.graphReady));
  if (s.extra.length) parts.push(sql`e.id IN (${sql.join(s.extra.map((x) => sql`${x}::uuid`), sql`, `)})`);
  return sql`(${sql.join(parts, sql` OR `)})`;
}

export interface PeopleOptions {
  ok: boolean;
  /** Everybody in the scope: who a requirement can be assigned to. */
  people: Option[];
  /** Of them, who can be made accountable for it: not an internship, and not one whose ending could not be read. */
  accountable: Option[];
  /** How many were left out of `accountable` because whether their internship had ended could not be read. Names nobody. */
  accountableUnchecked: number;
  limited: boolean;
  /** What could not be read, in sentences: the list is narrower than it should be, and says so. */
  unread: string[];
  error: string | null;
}

/**
 * The people a requirement can be handed to, or assigned to, by this person: open records with a switched-on
 * sign-in, within the scope above.
 */
export const PEOPLE_UNREAD_HR = 'Whether you hold the HR desk could not be checked just now, so only the people you can see in the organisation chart are offered.';
export const PEOPLE_UNREAD_LINE = 'Your reporting line could not be read just now, so the people above you may be missing from the list.';
export const PEOPLE_UNREAD_TREE = 'The organisation chart could not be read just now, so the people under you and in the departments you head may be missing from the list.';

/**
 * The people a requirement can be handed to, or assigned to, by this person: open records with a switched-on
 * sign-in, within the scope above. Who can be made accountable is read for the whole list the way the
 * handover reads one person (resolveIsIntern, with one read of the conversions for everybody it needs), so
 * the list never offers somebody the handover would refuse.
 */
export async function readPeopleOptions(user: any, ws: WorkspaceFacts, req: Requirement): Promise<PeopleOptions> {
  const s = await peopleScope(user, ws, req);
  const unread: string[] = [];
  if (s.unread.indexOf('hr') >= 0) unread.push(PEOPLE_UNREAD_HR);
  if (s.unread.indexOf('line') >= 0) unread.push(PEOPLE_UNREAD_LINE);
  if (s.unread.indexOf('tree') >= 0) unread.push(PEOPLE_UNREAD_TREE);
  // A fresh fragment for each query: one shared between two can bind its parameters wrongly.
  const read = async (withSignals: boolean) => rowsOf(await db.execute(withSignals
    ? sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.employment_type,
             e.classification, e.classification_reviewed_at, ro.level AS seniority
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN applications ap ON ap.id = e.application_id
        LEFT JOIN roles ro ON ro.id = ap.role_id
       WHERE ${OPEN_RECORD_SQL} AND u.is_active IS NOT FALSE AND ${peopleScopeSql(s)}
       ORDER BY e.full_name
       LIMIT ${OPTION_LIMIT + 1}`
    : sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.employment_type
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
       WHERE ${OPEN_RECORD_SQL} AND u.is_active IS NOT FALSE AND ${peopleScopeSql(s)}
       ORDER BY e.full_name
       LIMIT ${OPTION_LIMIT + 1}`));
  let rows: any[];
  let withSignals = true;
  try {
    try {
      rows = await read(true);
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      withSignals = false;
      rows = await read(false);
    }
  } catch (e: any) {
    logFail('people options', e);
    return { ok: false, people: [], accountable: [], accountableUnchecked: 0, limited: false, unread, error: 'The list of people could not be read just now.' };
  }
  const limited = rows.length > OPTION_LIMIT;
  rows = rows.slice(0, OPTION_LIMIT);
  const signals = rows.map((r) => internSignalsOf(r, withSignals));
  const needing = rows.filter((_, i) => needsConversionSignal(signals[i])).map((r) => normId(r.id));
  // One read for the list. If it fails, everybody it was asked about is left out of who can be made
  // accountable, and counted, so the page says some could not be checked; the handover reads each again.
  let conversions: Map<string, string> | null = null;
  let conversionsRead = true;
  if (needing.length) {
    try {
      conversions = await readConversions(needing);
    } catch (e: any) {
      logFail('people options: conversions', e);
      conversions = null;
    }
    conversionsRead = conversions !== null;
  }
  const people: Option[] = [];
  const accountable: Option[] = [];
  let accountableUnchecked = 0;
  rows.forEach((r, i) => {
    const o: Option = { id: normId(r.id), name: String(r.full_name || 'Unnamed'), detail: textOrNull(r.designation) };
    people.push(o);
    const sig = signals[i];
    if (needsConversionSignal(sig)) {
      if (!conversionsRead) { accountableUnchecked += 1; return; }
      sig.convertedToEmploymentType = conversions ? (conversions.get(o.id) ?? null) : null;
    }
    if (!resolveIsIntern(sig)) accountable.push(o);
  });
  return { ok: true, people, accountable, accountableUnchecked, limited, unread, error: null };
}

const SCOPE_UNKNOWN = 'Whether that person is one of the people offered to you could not be checked just now, so nothing was saved. Try again in a moment.';

/** Is this person within the scope the list is drawn from? 'unknown' when a read the scope needs failed. Throws on a failed read. */
async function inPeopleScope(user: any, ws: WorkspaceFacts, req: Requirement, targetId: string): Promise<'yes' | 'no' | 'unknown'> {
  const s = await peopleScope(user, ws, req);
  const r = rowsOf(await db.execute(sql`SELECT 1 AS one FROM hr_employees e WHERE e.id = ${targetId}::uuid AND ${peopleScopeSql(s)} LIMIT 1`));
  if (r.length) return 'yes';
  return s.unread.length ? 'unknown' : 'no';
}

// ---------------------------------------------------------------------------------------------
// WRITES
// ---------------------------------------------------------------------------------------------

async function audit(actor: Actor, action: string, id: string, diff: Record<string, unknown>): Promise<boolean> {
  try {
    const r = await logAudit({ userId: actor.userId, action, entity: 'org_requirement', entityId: id, diff });
    return (r as any)?.ok !== false;
  } catch (e: any) {
    logFail('audit', e);
    return false;
  }
}

const COULD_NOT_CHECK_ORIGIN = 'Whether you can raise it as that could not be checked just now, so nothing was saved. Try again in a moment.';
export const ROUTE_UNREAD_AT_RAISE = 'Who it goes to could not be worked out just now, because the organisation chart could not be read. Nothing was saved. Try again in a moment.';
const ROUTE_PEOPLE_UNREAD = 'Whether the people on its route can be made accountable for it could not be checked just now, so nothing was saved. Try again in a moment.';

/**
 * RAISE A REQUIREMENT. It starts as proposed, routed from the organisation graph, with the first person on
 * its route who can be made accountable for it (an open record, a switched-on sign-in, not an internship and
 * not the person it is about), or the raiser when the route names nobody who can, and a first review date.
 * Nothing is saved on a read that failed.
 */
export async function raiseRequirement(args: { user: any; input: { [k: string]: unknown }; today: string }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const ws = wsOf(gate);
  const i = cleanRaiseInput(args.input || {});
  const s = await standingOf(args.user, ws);
  let leadsSubject = false;
  let leadUnread = false;
  if (i.level === 'individual' && isUuid(i.unitId) && i.unitId !== actor.employeeId) {
    try {
      const g = await import('@/lib/org-graph');
      const c = await g.graphReadsChecked(() => g.getManager(i.unitId));
      leadsSubject = normId(c.value?.employeeId) === actor.employeeId;
      if (c.failed.length) leadUnread = true;
    } catch (e: any) {
      logFail('origin: lead', e);
      leadUnread = true;
    }
  }
  const origins = allowedOrigins({ ...s, leadsSubject });
  // A way of raising it that is missing only because what decides it could not be read is not refused as
  // not allowed: that would be a guess, told as a fact.
  if (isOrigin(i.origin) && origins.indexOf(i.origin) < 0) {
    const unknown = (i.origin === 'hr' && s.unread.indexOf('hr') >= 0)
      || (i.origin === 'manager' && s.unread.indexOf('reports') >= 0)
      || (i.origin === 'senior_authority' && s.unread.indexOf('headed') >= 0)
      || (i.origin === 'reporting_lead' && leadUnread);
    if (unknown) return refused(COULD_NOT_CHECK_ORIGIN);
  }
  const problems = raiseProblems(i, { today: args.today, origins });
  if (problems.length) return refused(problems.join(' '));

  const unit = await unitNow(i.level, i.unitId, { user: args.user, actorEmployeeId: actor.employeeId, standing: s });
  if (!unit.ok) return refused(unit.error);

  const routeUnit: RouteUnit = { level: i.level, unitId: i.unitId, departmentId: unit.unit.departmentId, subjectEmployeeId: unit.unit.subjectEmployeeId };
  const route = await resolveRequirementRoute(i.category, routeUnit);
  if (route.unread) return refused(ROUTE_UNREAD_AT_RAISE);
  // Who on the route can be made accountable, in its order. Each is read fresh; a read that fails saves nothing.
  const passOver = new Set<string>();
  const subject = normId(unit.unit.subjectEmployeeId);
  for (const l of route.legs) {
    const e = normId(l.employeeId);
    if (!isUuid(e) || passOver.has(e)) continue;
    if (e === subject) { passOver.add(e); continue; }
    let p: PersonNow;
    try {
      p = await personNow(e);
    } catch (err: any) {
      logFail('route person', err);
      return refused(ROUTE_PEOPLE_UNREAD);
    }
    if (p.conversionUnread) return refused(ROUTE_PEOPLE_UNREAD);
    if (!p.found || !p.canAct || p.isIntern) { passOver.add(e); continue; }
    break;
  }
  const first = firstAccountable(route.legs, actor.employeeId, passOver);
  // With nobody on its route who can be, the raiser is made accountable, and an internship is never made
  // accountable for a requirement (a handover to one is refused below): an intern's raise like that is not saved.
  if (!first.viaRoute && actor.isIntern) {
    return refused('Nobody on its route could be found who can be made accountable for it, and an internship is not made accountable for a requirement, so nothing was saved. Ask your reporting lead to raise it, or raise it again once the people it goes to are recorded.');
  }
  const reviewOn = firstReviewOn(i, args.today);
  const duration = parseDuration(i.durationDays);
  const cost = parseCost(i.cost);
  // A department is stored under its own key as the departments table writes it; the others as given.
  const unitKey = i.level === 'enterprise' ? ENTERPRISE_ID : (i.level === 'department' ? String(unit.unit.departmentId || i.unitId) : i.unitId);
  const correlationId = randomUUID();
  let newId = '';
  let refNo = 0;
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      const ins = rowsOf(await tx.execute(sql`
        INSERT INTO org_requirements
          (category, unit_kind, unit_id, unit_name, unit_department_id, origin_kind, raised_by_user_id, raised_by_employee_id,
           raised_by_name, title, current_situation, desired_outcome, evidence, urgency, expected_impact, recommended_action,
           alternatives, required_resources, required_approvals, estimated_duration_days, estimated_cost, cost_currency,
           status, accountable_employee_id, next_review_on, route, route_note)
        VALUES (${i.category}, ${i.level}, ${unitKey}, ${unit.unit.name}, ${unit.unit.departmentId},
                ${i.origin}, ${actor.userId}::uuid, ${actor.employeeId}::uuid, ${actor.name}, ${i.title}, ${i.situation},
                ${i.desiredOutcome}, ${i.evidence || null}, ${i.urgency}, ${i.expectedImpact || null}, ${i.recommendedAction || null},
                ${i.alternatives || null}, ${i.requiredResources || null}, ${i.requiredApprovals || null}, ${duration},
                ${cost === null ? null : String(cost)}::numeric, ${cost === null ? null : i.currency}, 'proposed',
                ${first.employeeId}::uuid, ${reviewOn}::date, ${JSON.stringify(route.legs)}::jsonb, ${first.note || route.note})
        RETURNING id::text AS id, ref_no`))[0];
      if (!ins?.id) throw new Error('the requirement row was not written');
      newId = normId(ins.id);
      refNo = Number(ins.ref_no) || 0;
      await appendEvent(tx, {
        requirementId: newId, action: 'raise', fromStatus: null, toStatus: 'proposed', actor, actedAs: 'raiser',
        note: null, correlationId,
        changes: { category: i.category, level: i.level, unit: unit.unit.name, origin: i.origin, urgency: i.urgency, accountable: first.employeeId, viaRoute: first.viaRoute, nextReviewOn: reviewOn, route: route.legs.map((l) => ({ leg: l.leg, employeeId: l.employeeId })) },
      });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('raise', e);
    return refused('The requirement could not be saved just now, so nothing was recorded. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.raise', newId, { correlationId, ref: refLabel(refNo), category: i.category, level: i.level, unitId: unitKey, accountable: first.employeeId });
  return { ok: true, error: null, id: newId, refNo, audited };
}

/**
 * The row, locked, inside a transaction, read only if this person is named on it: a stranger is told what
 * they would be told if it did not exist, and its contents never reach this server's memory for them. What
 * they may do with it is admit()'s question, asked next.
 */
async function lockRow(tx: any, id: string, actor: Actor): Promise<Requirement> {
  const r = rowsOf(await tx.execute(sql`${REQ_SELECT} WHERE r.id = ${id}::uuid AND ${namedOnSql(actor.employeeId, actor.userId)} FOR UPDATE OF r`))[0];
  if (!r) throw new Refusal(NOT_FOUND);
  return toRequirement(r);
}

/**
 * MAY THIS PERSON DO THIS TO THIS ROW, in this order: somebody not named on it is told what they would be
 * told if it did not exist, before its version or its state is compared; then a row changed under the page
 * is refused; then the rule. Throws a Refusal; answers the capacity they act in.
 */
function admit(row: Requirement, f: ActorFacts, action: string, version: number | null): ActingAs {
  if (!mayView(f)) throw new Refusal(NOT_FOUND);
  if (version !== null && row.version !== version) throw new Refusal(CHANGED);
  const may = mayTake(action, row.status, f);
  if (!may.ok) throw new Refusal(may.reason);
  return may.as;
}

/** admit(), before a transaction, as a sentence or null: nothing about anybody is looked up for somebody it refuses. */
function preAdmit(row: Requirement, f: ActorFacts, action: string, version: number | null): string | null {
  try {
    admit(row, f, action, version);
    return null;
  } catch (e: any) {
    if (e instanceof Refusal) return e.message;
    throw e;
  }
}

/** The row as it is, unlocked, for the checks made before a transaction; read, like lockRow, only for somebody named on it. */
async function peekRow(id: string, actor: Actor): Promise<{ ok: true; row: Requirement } | { ok: false; error: string }> {
  try {
    await ensureRequirementSchema();
    const r = rowsOf(await db.execute(sql`${REQ_SELECT} WHERE r.id = ${id}::uuid AND ${namedOnSql(actor.employeeId, actor.userId)} LIMIT 1`))[0];
    if (!r) return { ok: false, error: NOT_FOUND };
    return { ok: true, row: toRequirement(r) };
  } catch (e: any) {
    if (registryMissing(e)) return { ok: false, error: NOT_SET_UP };
    logFail('read', e);
    return { ok: false, error: 'The requirement could not be read just now, so nothing was saved. Try again in a moment.' };
  }
}

const versionOf = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Whether the person accountable for this row can still act, read fresh. 'unknown' when the read failed: a
 * move that needs them gone is then refused as not checked, never allowed on a guess, and one that does not
 * goes on as if they could.
 */
async function accountableCanAct(row: Requirement): Promise<AccountableStanding> {
  if (!row.accountableEmployeeId) return 'no';
  try {
    return (await personNow(row.accountableEmployeeId)).canAct ? 'yes' : 'no';
  } catch (e: any) {
    logFail('accountable check', e);
    return 'unknown';
  }
}

/**
 * The registry's answer as the history keeps it. Everybody named on a requirement reads its history, so a
 * database reason the registry appends after "recorded:" or "recorded." goes to the server log, not there.
 * The registry's own sentences all end there (a test reads its source to keep it so).
 */
export function plainRegistryAnswer(msg: string): string {
  const text = String(msg || '');
  const m = /\brecorded\s*[:.]/i.exec(text);
  if (!m) return text;
  const end = m.index + m[0].length;
  if (!text.slice(end).trim()) return text;
  console.error('[requirements] decision registry answered:', text);
  return text.slice(0, end).replace(/\s*:$/, '.').trim();
}

/** Record a decision on a requirement in the decision registry, and say how it answered. */
async function recordDecision(row: Requirement, action: MoveAction, note: string, actor: Actor, actedAs: string, correlationId: string): Promise<string> {
  const state = decisionStateOf(action);
  if (!state) return 'Not a decision, so nothing was recorded in the decision registry.';
  const def = categoryDef(row.category);
  if (!def) return 'Not recorded in the decision registry: its category is not one this release knows.';
  if (!actor.userId) return 'Not recorded in the decision registry: the person who decided could not be identified.';
  try {
    const { checkDecisionEvent } = await import('@/lib/decisions/registry-rule');
    const ledger = await import('@/lib/horizon/governance/ledger');
    const proposal: any = {
      category: def.registryCategory,
      state: 'proposed',
      // The title is a label for the registry's list, cut to its place; the full title stays on the
      // requirement, which recordRef points to. The description is sent whole: the form holds it to
      // TEXT_MAX, the registry's own limit, and the registry refuses a longer one rather than cut it.
      title: (def.label + ' requirement: ' + row.title).slice(0, 200),
      description: row.desiredOutcome,
      subject: { kind: 'requirement', id: row.id, idScheme: 'org_requirements' },
      decidedBy: actor.userId,
      // 'routed' names a workflow instance, and a requirement's route is not one: the capacity they decided
      // in (accountable, or a person on its route) is in details.actedAs.
      actedVia: 'self',
      rationale: note,
      recordRef: 'org_requirements:' + row.id,
      correlationId,
      impact: 'advisory',
      details: def.registryLabel
        ? { categoryLabel: def.registryLabel, requirement: row.ref, actedAs, level: row.level, unitId: row.unitId }
        : { requirement: row.ref, actedAs, level: row.level, unitId: row.unitId },
    };
    const settling: any = { ...proposal, state };
    const first = checkDecisionEvent(proposal, null);
    const second = checkDecisionEvent({ ...settling, decisionKey: 'dec_precheck' }, {
      step: 1, state: 'proposed', category: def.registryCategory, subjectKind: 'requirement', subjectId: row.id, organisationId: 'org_edurankai',
    } as any);
    const refusals = [...(first.ok ? [] : first.refusals), ...(second.ok ? [] : second.refusals)];
    if (refusals.length) return 'Not recorded in the decision registry: ' + Array.from(new Set(refusals)).join(' ');
    const requestActor = { id: actor.userId, name: actor.name };
    const opened = await ledger.recordDecisionEvent({ ...proposal, actor: requestActor });
    if (!opened.ok || !opened.data) return 'Not recorded in the decision registry: ' + (opened.ok ? 'it returned no decision.' : plainRegistryAnswer(opened.error));
    const settled = await ledger.recordDecisionEvent({ ...settling, decisionKey: opened.data.decisionKey, actor: requestActor });
    if (!settled.ok || !settled.data) return 'Opened in the decision registry as ' + opened.data.decisionKey + ', but how it was settled was not recorded: ' + (settled.ok ? 'it returned no row.' : plainRegistryAnswer(settled.error));
    return 'Recorded in the decision registry as ' + opened.data.decisionKey + '.';
  } catch (e: any) {
    // The reason goes to the server log; the history, which everybody named on it reads, says it plainly.
    logFail('decision registry', e);
    return 'Not recorded in the decision registry: it could not be reached just now.';
  }
}

/**
 * MOVE A REQUIREMENT through its lifecycle: confirm, verify, review, approve, reject, defer, assign,
 * start, report progress, fulfil, review the outcome, close, reopen. Checked against the row as it is,
 * locked, and against who the person is to it.
 */
export async function moveRequirement(args: { user: any; id: unknown; input: { [k: string]: unknown }; today: string }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const m = cleanMoveInput(args.input || {});
  if (!isMoveAction(m.action)) return refused('That is not something a requirement can do.');
  const action = m.action as MoveAction;
  const version = versionOf((args.input || {}).version);

  // Assigning names somebody: whether this person may name them is asked only after they are admitted
  // to the requirement, and from the requirement as it was then (its version is held to it).
  let assignee: PersonNow | null = null;
  let pinned = version;
  if (action === 'assign') {
    if (!isUuid(m.assigneeId)) return refused('Choose who will carry it out.');
    const peek = await peekRow(id, actor);
    if (!peek.ok) return refused(peek.error);
    const pre = preAdmit(peek.row, factsFor(peek.row, actor), action, version);
    if (pre) return refused(pre);
    try {
      const inScope = await inPeopleScope(args.user, wsOf(gate), peek.row, m.assigneeId);
      if (inScope === 'unknown') return refused(SCOPE_UNKNOWN);
      if (inScope === 'no') return refused(NOT_OFFERED);
      assignee = await personNow(m.assigneeId);
    } catch (e: any) {
      logFail('assignee check', e);
      return refused('Who will carry it out could not be checked just now, so nothing was saved. Try again in a moment.');
    }
    // Somebody who cannot act is not offered, and is told apart from nobody else the list leaves out.
    if (!assignee.found || !assignee.canAct) return refused(NOT_OFFERED);
    pinned = version ?? peek.row.version;
  }

  const correlationId = randomUUID();
  let before: Requirement | null = null;
  let actedAs = '';
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      // Everything that decides the move, read under the lock.
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), action, pinned);
      const problems = moveProblems(m, row, args.today);
      if (problems.length) throw new Refusal(problems.join(' '));
      const to = targetOf(action);
      const review = reviewAfter(m, row);
      const closing = to === 'closed';
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirements
           SET status = ${to},
               next_review_on = ${review}::date,
               assignee_employee_id = ${action === 'assign' ? m.assigneeId : row.assigneeEmployeeId}::uuid,
               outcome_kind = ${closing ? m.outcomeKind : (action === 'reopen' ? null : row.outcomeKind)},
               outcome = ${closing ? m.note : (action === 'reopen' ? null : row.outcome)},
               closed_at = ${closing ? sql`NOW()` : (action === 'reopen' ? sql`NULL` : sql`closed_at`)},
               closed_by_user_id = ${closing ? actor.userId : null}::uuid,
               version = version + 1,
               updated_at = NOW()
         WHERE id = ${id}::uuid AND version = ${row.version} AND status = ${row.status}
        RETURNING version`));
      if (!done.length) throw new Refusal(CHANGED);
      const changes: Record<string, unknown> = { status: { from: row.status, to } };
      if (review !== row.nextReviewOn) changes.nextReviewOn = { from: row.nextReviewOn, to: review };
      if (action === 'assign') changes.assignee = { from: row.assigneeEmployeeId, to: m.assigneeId, name: assignee?.name || null };
      if (closing) changes.outcome = { kind: m.outcomeKind };
      if (action === 'reopen' && row.outcomeKind) changes.outcome = { from: row.outcomeKind, text: row.outcome };
      await appendEvent(tx, { requirementId: id, action, fromStatus: row.status, toStatus: to, actor, actedAs: as, note: m.note || null, changes, correlationId });
      before = row;
      actedAs = as;
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    if (codeOf(e) === '23514') return refused('That would leave the requirement without someone accountable, a review date or its outcome, so nothing was saved.');
    logFail('move', e);
    return refused('The change could not be saved just now, so nothing was changed. Try again in a moment.');
  }
  const row = before as unknown as Requirement;
  let registry: string | null = null;
  let registryNoted: boolean | undefined;
  if (decisionStateOf(action)) {
    registry = await recordDecision(row, action, m.note, actor, actedAs, correlationId);
    registryNoted = await appendEventAlone({ requirementId: id, action: 'registry', fromStatus: null, toStatus: null, actor, actedAs, note: registry, changes: { decision: action }, correlationId });
  }
  const audited = await audit(actor, 'requirement.' + action, id, { correlationId, ref: row.ref, from: row.status, to: targetOf(action), registry });
  return { ok: true, error: null, id, refNo: row.refNo, registry, registryNoted, audited };
}

/**
 * HAND IT TO SOMEONE ELSE to be accountable for: somebody this person can see (peopleScopeSql), with an open
 * record and a switched-on sign-in, not an internship and not the person it is about. In any state.
 */
export async function handOverRequirement(args: { user: any; id: unknown; input: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const to = normId(cleanLine((args.input || {}).toEmployeeId, 64));
  const reason = cleanText((args.input || {}).reason, REASON_MAX);
  const version = versionOf((args.input || {}).version);
  if (!isUuid(to)) return refused('Choose who it goes to.');
  if (!isReason(reason)) return refused('Say why it is handed over, in a sentence.');
  if (reason.length > REASON_MAX) return refused('The reason is longer than ' + REASON_MAX + ' characters.');

  const peek = await peekRow(id, actor);
  if (!peek.ok) return refused(peek.error);
  // Nothing about the person accountable is read for somebody not named on it.
  if (!mayView(factsFor(peek.row, actor))) return refused(NOT_FOUND);
  const standing = await accountableCanAct(peek.row);
  const pre = preAdmit(peek.row, factsFor(peek.row, actor, standing), 'handover', version);
  if (pre) return refused(pre);
  if (isSubjectOf(peek.row, to)) return refused('It is about them, so somebody else is made accountable for it. Nothing was saved.');
  let target: PersonNow;
  try {
    const inScope = await inPeopleScope(args.user, wsOf(gate), peek.row, to);
    if (inScope === 'unknown') return refused(SCOPE_UNKNOWN);
    if (inScope === 'no') return refused(NOT_OFFERED);
    target = await personNow(to);
  } catch (e: any) {
    logFail('handover check', e);
    return refused('That person could not be checked just now, so nothing was saved. Try again in a moment.');
  }
  // Nobody the list leaves out is told apart from another by the answer: whether they have left, cannot sign
  // in or are on an internship is not this person's to learn from it.
  if (!target.found || !target.canAct) return refused(NOT_OFFERED);
  if (target.conversionUnread) return refused(TARGET_UNCHECKED);
  if (target.isIntern) return refused(NOT_OFFERED);

  const correlationId = randomUUID();
  let ref = '';
  try {
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      // Held to the version the checks above were made on, so they hold for the row it changes.
      const as = admit(row, factsFor(row, actor, standing), 'handover', version ?? peek.row.version);
      if (row.accountableEmployeeId === to) throw new Refusal(target.name + ' is already accountable for it. Nothing changed.');
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirements SET accountable_employee_id = ${to}::uuid, version = version + 1, updated_at = NOW()
         WHERE id = ${id}::uuid AND version = ${row.version}
        RETURNING version`));
      if (!done.length) throw new Refusal(CHANGED);
      await appendEvent(tx, {
        requirementId: id, action: 'handover', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note: reason,
        changes: { accountable: { from: row.accountableEmployeeId, to, name: target.name } }, correlationId,
      });
      ref = row.ref;
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('handover', e);
    return refused('It could not be handed over just now, so nothing was changed. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.handover', id, { correlationId, ref, to });
  return { ok: true, error: null, id, audited };
}

/** MOVE THE NEXT REVIEW to another day, with a note of why. */
export async function setReviewDate(args: { user: any; id: unknown; input: { [k: string]: unknown }; today: string }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const day = cleanLine((args.input || {}).reviewOn, 10);
  const note = cleanText((args.input || {}).note, REASON_MAX);
  const version = versionOf((args.input || {}).version);
  const problems = reviewDayProblems(day, args.today);
  if (problems.length) return refused(problems.join(' '));
  if (note.length > REASON_MAX) return refused('The note is longer than ' + REASON_MAX + ' characters.');
  const correlationId = randomUUID();
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), 'review_date', version);
      if (row.nextReviewOn === day) throw new Refusal('It is already due for review on ' + dayWords(day) + '. Nothing changed.');
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirements SET next_review_on = ${day}::date, version = version + 1, updated_at = NOW()
         WHERE id = ${id}::uuid AND version = ${row.version}
        RETURNING version`));
      if (!done.length) throw new Refusal(CHANGED);
      await appendEvent(tx, {
        requirementId: id, action: 'review_date', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note: note || null,
        changes: { nextReviewOn: { from: row.nextReviewOn, to: day } }, correlationId,
      });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('review date', e);
    return refused('The review date could not be saved just now, so nothing was changed. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.review_date', id, { correlationId, reviewOn: day });
  return { ok: true, error: null, id, audited };
}

/** The fields a requirement's details may be changed in, and the column each is stored in. */
const DETAIL_FIELDS: readonly { key: string; column: string; max: number; line?: boolean }[] = Object.freeze([
  { key: 'title', column: 'title', max: TITLE_MAX, line: true },
  { key: 'situation', column: 'current_situation', max: TEXT_MAX },
  { key: 'desiredOutcome', column: 'desired_outcome', max: TEXT_MAX },
  { key: 'evidence', column: 'evidence', max: TEXT_MAX },
  { key: 'expectedImpact', column: 'expected_impact', max: SHORT_MAX },
  { key: 'recommendedAction', column: 'recommended_action', max: SHORT_MAX },
  { key: 'alternatives', column: 'alternatives', max: SHORT_MAX },
  { key: 'requiredResources', column: 'required_resources', max: SHORT_MAX },
  { key: 'requiredApprovals', column: 'required_approvals', max: APPROVALS_MAX, line: true },
]);

/**
 * CHANGE ITS DETAILS: what the situation is, what would be right, the evidence, the estimates. Every
 * field that changed is kept in the history, before and after.
 */
export async function updateRequirement(args: { user: any; id: unknown; input: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const raw = args.input || {};
  const version = versionOf(raw.version);
  const next: { [k: string]: string } = {};
  const problems: string[] = [];
  for (const f of DETAIL_FIELDS) {
    const v = f.line ? cleanLine(raw[f.key], f.max) : cleanText(raw[f.key], f.max);
    if (v.length > f.max) problems.push('One of the fields is longer than ' + f.max + ' characters.');
    next[f.key] = v;
  }
  if (!next.title) problems.push('Give it a short title.');
  if (!next.situation) problems.push('Say what the situation is now.');
  if (!next.desiredOutcome) problems.push('Say what would be right instead.');
  const urgency = cleanLine(raw.urgency, 20);
  if (!isUrgency(urgency)) problems.push('Choose how urgent it is.');
  const duration = parseDuration(cleanLine(raw.durationDays, 12));
  if (duration !== null && (!Number.isFinite(duration) || duration < 1 || duration > DURATION_MAX_DAYS)) problems.push('The estimated duration is a whole number of days, from 1 to ' + DURATION_MAX_DAYS + '.');
  const cost = parseCost(cleanLine(raw.cost, 24).replace(/,/g, ''));
  const currency = cleanLine(raw.currency, 8).toUpperCase();
  if (cost !== null && (!Number.isFinite(cost) || cost > COST_MAX)) problems.push('The estimated cost is an amount, with at most two decimals.');
  if (cost !== null && Number.isFinite(cost) && !/^[A-Z]{3}$/.test(currency)) problems.push('Give the currency of the estimated cost as its three-letter code.');
  if (problems.length) return refused(Array.from(new Set(problems)).join(' '));

  const correlationId = randomUUID();
  let changedKeys: string[] = [];
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), 'update', version);
      const old: { [k: string]: string } = {
        title: row.title, situation: row.situation, desiredOutcome: row.desiredOutcome, evidence: row.evidence || '',
        expectedImpact: row.expectedImpact || '', recommendedAction: row.recommendedAction || '', alternatives: row.alternatives || '',
        requiredResources: row.requiredResources || '', requiredApprovals: row.requiredApprovals || '',
      };
      const changes: Record<string, unknown> = {};
      for (const f of DETAIL_FIELDS) if (old[f.key] !== next[f.key]) changes[f.key] = { from: old[f.key] || null, to: next[f.key] || null };
      if (row.urgency !== urgency) changes.urgency = { from: row.urgency, to: urgency };
      if ((row.durationDays ?? null) !== duration) changes.durationDays = { from: row.durationDays, to: duration };
      const newCost = cost === null ? null : String(cost);
      const oldCost = row.cost === null ? null : String(Number(row.cost));
      if (oldCost !== newCost || (newCost !== null && (row.currency || '') !== currency)) changes.cost = { from: row.cost === null ? null : row.cost + ' ' + (row.currency || ''), to: newCost === null ? null : newCost + ' ' + currency };
      changedKeys = Object.keys(changes);
      if (!changedKeys.length) throw new Refusal('Nothing was different, so nothing changed.');
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirements
           SET title = ${next.title}, current_situation = ${next.situation}, desired_outcome = ${next.desiredOutcome},
               evidence = ${next.evidence || null}, expected_impact = ${next.expectedImpact || null},
               recommended_action = ${next.recommendedAction || null}, alternatives = ${next.alternatives || null},
               required_resources = ${next.requiredResources || null}, required_approvals = ${next.requiredApprovals || null},
               urgency = ${urgency}, estimated_duration_days = ${duration}, estimated_cost = ${newCost}::numeric,
               cost_currency = ${newCost === null ? null : currency}, version = version + 1, updated_at = NOW()
         WHERE id = ${id}::uuid AND version = ${row.version}
        RETURNING version`));
      if (!done.length) throw new Refusal(CHANGED);
      await appendEvent(tx, { requirementId: id, action: 'update', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note: null, changes, correlationId });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('update', e);
    return refused('The details could not be saved just now, so nothing was changed. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.update', id, { correlationId, fields: changedKeys });
  return { ok: true, error: null, id, audited };
}

/** ADD A NOTE to its history. Anybody named on it may. */
export async function addRequirementNote(args: { user: any; id: unknown; input: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const note = cleanText((args.input || {}).note, REASON_MAX);
  if (!note) return refused('Write the note first.');
  if (note.length > REASON_MAX) return refused('The note is longer than ' + REASON_MAX + ' characters.');
  const correlationId = randomUUID();
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), 'note', null);
      await appendEvent(tx, { requirementId: id, action: 'note', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note, changes: {}, correlationId });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('note', e);
    return refused('The note could not be saved just now. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.note', id, { correlationId });
  return { ok: true, error: null, id, audited };
}

/** The unique index that holds a record on one requirement at a time (requirement-schema.ts). */
const ONE_LINK_INDEX = 'org_requirement_links_one_uq';

/**
 * LINK A RECORD of another register that holds the same need: a hiring requisition, a purchase request, a
 * support ticket or a development plan. A record links to one requirement at a time. Only the person
 * accountable and the people on its route may, and whether the record exists is asked only for them.
 */
export async function linkRecord(args: { user: any; id: unknown; input: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const kind = cleanLine((args.input || {}).kind, 40);
  const linkId = normId(cleanLine((args.input || {}).linkId, 64));
  const problems = linkProblems(kind, linkId);
  if (problems.length) return refused(problems.join(' '));
  const k = kind as LinkKind;
  const peek = await peekRow(id, actor);
  if (!peek.ok) return refused(peek.error);
  const pre = preAdmit(peek.row, factsFor(peek.row, actor), 'link', null);
  if (pre) return refused(pre);
  // Does the record exist? The table name comes from a fixed list, never from the request.
  try {
    const found = rowsOf(await db.execute(sql`SELECT 1 AS one FROM ${sql.raw(linkTable(k))} WHERE id = ${linkId}::uuid LIMIT 1`));
    if (!found.length) return refused('No ' + linkLabel(k).toLowerCase() + ' has that id. Nothing was linked.');
  } catch (e: any) {
    if (tableMissing(e) && !registryMissing(e)) return refused(linkLabel(k) + 's are not set up on this database, so none can be linked.');
    logFail('link check', e);
    return refused('That record could not be checked just now, so nothing was linked. Try again in a moment.');
  }
  const correlationId = randomUUID();
  try {
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), 'link', null);
      // Which requirement holds it is read as a number and whether this person is named on it, and nothing
      // else: the other requirement's contents never reach this server's memory for them.
      const held = rowsOf(await tx.execute(sql`
        SELECT r.id::text AS id, r.ref_no, ${namedOnSql(actor.employeeId, actor.userId)} AS named
          FROM org_requirements r
          JOIN org_requirement_links l ON l.requirement_id = r.id
         WHERE l.link_kind = ${k} AND l.link_id = ${linkId}::uuid AND l.status = 'active'
         LIMIT 1`))[0];
      if (held) {
        // Its number is told only to somebody named on it as well.
        const where = normId(held.id) === row.id ? 'this requirement' : held.named === true ? refLabel(Number(held.ref_no) || 0) : 'another requirement';
        throw new Refusal('That ' + linkLabel(k).toLowerCase() + ' is already linked to ' + where + '. A record holds one requirement; nothing was linked.');
      }
      await tx.execute(sql`
        INSERT INTO org_requirement_links (requirement_id, link_kind, link_id, linked_by_user_id, linked_by_name)
        VALUES (${id}::uuid, ${k}, ${linkId}::uuid, ${actor.userId}::uuid, ${actor.name})`);
      await appendEvent(tx, { requirementId: id, action: 'link', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note: null, changes: { link: { kind: k, id: linkId } }, correlationId });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    if (codeOf(e) === '23505' && constraintOf(e).indexOf(ONE_LINK_INDEX) >= 0) return refused('That record was linked to a requirement at the same moment, so nothing was linked here. Reload the page to see where it went.');
    logFail('link', e);
    return refused('The record could not be linked just now, so nothing was linked. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.link', id, { correlationId, kind: k, linkId });
  return { ok: true, error: null, id, audited };
}

/** UNLINK A RECORD linked in error, with a reason. The link row stays, marked removed. */
export async function unlinkRecord(args: { user: any; id: unknown; input: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  const linkRowId = normId(cleanLine((args.input || {}).linkRowId, 64));
  const reason = cleanText((args.input || {}).reason, REASON_MAX);
  if (!isUuid(id) || !isUuid(linkRowId)) return refused('That link could not be identified. Nothing was changed.');
  if (!isReason(reason)) return refused('Say why it is unlinked, in a sentence.');
  if (reason.length > REASON_MAX) return refused('The reason is longer than ' + REASON_MAX + ' characters.');
  const correlationId = randomUUID();
  try {
    await ensureRequirementSchema();
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      const as = admit(row, factsFor(row, actor), 'unlink', null);
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirement_links
           SET status = 'removed', removed_by_user_id = ${actor.userId}::uuid, removed_by_name = ${actor.name},
               removed_at = NOW(), removed_reason = ${reason}
         WHERE id = ${linkRowId}::uuid AND requirement_id = ${id}::uuid AND status = 'active'
        RETURNING link_kind, link_id::text AS link_id`))[0];
      if (!done) throw new Refusal('That link is not on this requirement any more. Nothing was changed.');
      await appendEvent(tx, { requirementId: id, action: 'unlink', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note: reason, changes: { link: { kind: done.link_kind, id: done.link_id } }, correlationId });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('unlink', e);
    return refused('The link could not be removed just now. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.unlink', id, { correlationId, linkRowId });
  return { ok: true, error: null, id, audited };
}

/** The department the unit sits in now: a team or a position moves between departments, a person too. */
async function unitDepartmentNow(row: Requirement): Promise<{ ok: true; departmentId: string | null } | { ok: false }> {
  const uid = normId(row.unitId);
  if (row.level === 'enterprise') return { ok: true, departmentId: null };
  if (row.level === 'department') return { ok: true, departmentId: row.unitDepartmentId || row.unitId };
  if (!isUuid(uid)) return { ok: true, departmentId: row.unitDepartmentId };
  const q = row.level === 'team' ? sql`SELECT department_id::text AS d FROM org_teams WHERE id = ${uid}::uuid LIMIT 1`
    : row.level === 'position' ? sql`SELECT department_id::text AS d FROM org_positions WHERE id = ${uid}::uuid LIMIT 1`
    : row.level === 'project' ? sql`SELECT department_id::text AS d FROM projects WHERE id = ${uid}::uuid LIMIT 1`
    : row.level === 'individual' ? sql`SELECT department_id::text AS d FROM hr_employees WHERE id = ${uid}::uuid LIMIT 1`
    : null;
  if (!q) return { ok: true, departmentId: row.unitDepartmentId };
  try {
    const r = rowsOf(await db.execute(q))[0];
    // Gone from its own table: the department it was raised in is the last one known.
    return { ok: true, departmentId: r ? textOrNull(r.d) : row.unitDepartmentId };
  } catch (e: any) {
    logFail('reroute: unit department', e);
    return { ok: false };
  }
}

export const ROUTE_UNREAD_AT_REROUTE = 'The organisation graph could not be read just now, so the route was not found again. Nothing was changed. Try again in a moment.';
export const ROUTE_NOBODY = 'Nobody on its route could be found, so nobody can decide it yet. It stays with the person accountable for it, who can find its route again once the people it goes to are recorded; if they can no longer act, anybody named on it can.';

/**
 * FIND THE ROUTE AGAIN, from the organisation graph and the unit's department as they are now. Who is
 * accountable does not change. The person accountable and the people its route named may; once the person
 * accountable can no longer act, anybody named on it may as well, so that somebody the graph names now can
 * take it over. Whether they can still act is read fresh, and a read that fails refuses that, never allows
 * it on a guess. Nothing is saved on a read that failed.
 */
export async function rerouteRequirement(args: { user: any; id: unknown; input?: { [k: string]: unknown } }): Promise<WriteResult> {
  const gate = await requireEmployee(args.user, PAGE);
  if (!gate.ok) return refused(gate.reason || 'Your employee record is not available, so nothing was saved.');
  const actor = actorOf(args.user, gate);
  const id = normId(args.id);
  if (!isUuid(id)) return refused(NOT_FOUND);
  const version = versionOf((args.input || {}).version);
  const peek = await peekRow(id, actor);
  if (!peek.ok) return refused(peek.error);
  if (!mayView(factsFor(peek.row, actor))) return refused(NOT_FOUND);
  const standing = await accountableCanAct(peek.row);
  const pre = preAdmit(peek.row, factsFor(peek.row, actor, standing), 'reroute', version);
  if (pre) return refused(pre);
  const dept = await unitDepartmentNow(peek.row);
  if (!dept.ok) return refused('Where it sits in the organisation could not be read just now, so the route was not found again. Nothing was changed. Try again in a moment.');
  const unit: RouteUnit = {
    level: peek.row.level, unitId: peek.row.unitId, departmentId: dept.departmentId,
    subjectEmployeeId: peek.row.level === 'individual' && isUuid(normId(peek.row.unitId)) ? normId(peek.row.unitId) : null,
  };
  const route = await resolveRequirementRoute(peek.row.category, unit);
  if (route.unread) return refused(ROUTE_UNREAD_AT_REROUTE);
  const note = route.note || (route.legs.some((l) => isUuid(normId(l.employeeId))) ? null : ROUTE_NOBODY);
  const correlationId = randomUUID();
  try {
    await db.transaction(async (tx: any) => {
      const row = await lockRow(tx, id, actor);
      // Held to the version the route was found for.
      const as = admit(row, factsFor(row, actor, standing), 'reroute', version ?? peek.row.version);
      const done = rowsOf(await tx.execute(sql`
        UPDATE org_requirements
           SET route = ${JSON.stringify(route.legs)}::jsonb, route_note = ${note}, unit_department_id = ${dept.departmentId},
               version = version + 1, updated_at = NOW()
         WHERE id = ${id}::uuid AND version = ${row.version}
        RETURNING version`));
      if (!done.length) throw new Refusal(CHANGED);
      const changes: Record<string, unknown> = {
        route: { from: row.route.map((l) => ({ leg: l.leg, employeeId: l.employeeId })), to: route.legs.map((l) => ({ leg: l.leg, employeeId: l.employeeId })) },
      };
      if ((row.unitDepartmentId || null) !== (dept.departmentId || null)) changes.unitDepartmentId = { from: row.unitDepartmentId, to: dept.departmentId };
      await appendEvent(tx, { requirementId: id, action: 'reroute', fromStatus: row.status, toStatus: row.status, actor, actedAs: as, note, changes, correlationId });
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registryMissing(e)) return refused(NOT_SET_UP);
    logFail('reroute', e);
    return refused('The route could not be saved just now, so nothing was changed. Try again in a moment.');
  }
  const audited = await audit(actor, 'requirement.reroute', id, { correlationId });
  return { ok: true, error: null, id, audited };
}

// ---------------------------------------------------------------------------------------------
// Words for a page
// ---------------------------------------------------------------------------------------------

/** One history row in a sentence. */
export function historyLine(h: HistoryRow): string {
  const who = h.actorName || 'Someone';
  if (h.action === 'raise') return who + ' raised it.';
  if (h.action === 'registry') return h.note || 'The decision registry answered.';
  if (h.action === 'handover') {
    const to = (h.changes as any)?.accountable?.name;
    return who + ' handed it to ' + (to || 'someone else') + '.';
  }
  if (h.action === 'review_date') {
    const to = (h.changes as any)?.nextReviewOn?.to;
    return who + ' moved the next review to ' + (to ? dayWords(String(to)) : 'another day') + '.';
  }
  if (h.action === 'update') return who + ' changed ' + Object.keys(h.changes || {}).length + ' of its details.';
  if (h.action === 'note') return who + ' added a note.';
  if (h.action === 'link') return who + ' linked a ' + linkLabel(String((h.changes as any)?.link?.kind || '')).toLowerCase() + '.';
  if (h.action === 'unlink') return who + ' unlinked a ' + linkLabel(String((h.changes as any)?.link?.kind || '')).toLowerCase() + '.';
  if (h.action === 'reroute') return who + ' found its route again.';
  if (h.toStatus === 'closed') return who + ' closed it: ' + outcomeLabel(String((h.changes as any)?.outcome?.kind || '')).toLowerCase() + '.';
  return who + ' moved it to ' + stateLabel(String(h.toStatus || '')).toLowerCase() + '.';
}

export { isActiveState };

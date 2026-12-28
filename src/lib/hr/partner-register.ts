// src/lib/hr/partner-register.ts — THE HR PARTNER REGISTER: its reads and its three writes
// (Directive XXIII slice J1). The rules are in src/lib/hr/partner-rule.ts; the table is in
// src/lib/hr/partner-schema.ts; the screen is /portal/hr/partners.
//
// INFORMATION, NOT ACCESS (AD-7). Nothing here writes to org_relationships, helpdesk_tickets or the
// onboarding journey, and nothing here is read by anything that decides what a person may open. The
// partner's name is shown to the people they look after and on the HR desk; that is all it does until
// the owner's decision 1 for Directive XXIII says otherwise.
//
// WHO MAY CHANGE IT. Anybody the HR desk admits (requireHrDesk: employee.manage in the compiled matrix,
// and not an internship or a closed record). Each write runs that gate itself, so a hand-made POST is
// refused exactly as the page would refuse it. Every change records who made it and why on the row,
// and writes an audit line; an audit line that could not be written is reported, never hidden.
//
// WHO MAY BE NAMED. An open employee record whose sign-in is switched on and holds the HR desk, and
// which is not an internship. Checked again, from fresh reads, at every write.
//
// WHAT IS READ. Names, titles and departments of the people concerned, and counts. Never an email
// address, and nothing else from anybody's record.
//
// EVERY READ SAYS WHY IT FAILED. A register that is not set up says so; a read that failed says what
// failed. Neither is shown as "nobody". postgres-js returns plain arrays; the real Postgres reason is
// on e.cause.
import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { logAudit } from '@/lib/audit';
import { rolesHolding } from '@/lib/auth/capability';
import { resolveIsIntern, needsConversionSignal, type InternSignals } from '@/lib/auth/intern-signals';
import { readConversions } from '@/lib/auth/intern-conversion';
import { requireHrDesk } from '@/lib/workforce/hr-desk';
import { ensureHrPartnerSchema } from '@/lib/hr/partner-schema';
import {
  cleanAssignInput, assignProblems, planReplacement, scopeClash, endProblems, withdrawProblems, cleanReason,
  partnerStanding, standingSentence, resolvePartners, indexInForce, coverage, basisText, scopeLabel,
  dayWords, isUuid, normId, isPartnerRole, isPartnerScope, isCoverageKind, MAX_TEAM_DEPTH,
  type PartnerAssignment, type PartnerStanding, type PartnerRole, type PartnerScope, type CoverageKind,
  type PersonPlacement, type TeamNode, type ResolvedRole, type PartnerLoad,
} from '@/lib/hr/partner-rule';

// Declared before every function that uses them: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const logFail = (where: string, e: any) => console.error('[hr-partners] ' + where + ':', reasonOf(e));
const textOrNull = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const idList = (ids: readonly string[]): SQL => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
const textList = (vals: readonly string[]): SQL => sql.join(vals.map((v) => sql`${v}`), sql`, `);

/** The register's own table is missing: 42P01 naming it (another missing table is a different fact). */
function registerMissing(e: any): boolean {
  return codeOf(e) === '42P01' && /hr_partner_assignments/.test(reasonOf(e));
}
const tableMissing = (e: any): boolean => codeOf(e) === '42P01';

export const NOT_SET_UP = 'The HR partner register is not set up on this database yet. Open /admin/setup and press "Create module tables", or paste db/hr-partner-register.sql into the SQL editor.';
const RACED = 'Somebody changed the partner for this at the same moment, so nothing was saved. Reload the page and try again.';
const CHANGED = 'That assignment changed while you were looking at it, so nothing was saved. Reload the page and try again.';

/** The most rows a list shows. Past it the page says so; nothing is cut silently. */
export const STANDING_LIMIT = 1000;
export const PEOPLE_LIMIT = 5000;
export const TEAMS_LIMIT = 2000;
export const CANDIDATE_LIMIT = 200;
export const HISTORY_LIMIT = 50;
/** One person's read takes every team row in force; three roles for every team is far below this. */
export const PERSON_ROW_LIMIT = 10000;

/** Roles whose holders the HR desk admits, from the compiled matrix: the people who may be named. */
const deskRoles = (): string[] => rolesHolding('employee.manage');

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------

export interface StandingAssignment extends PartnerAssignment {
  note: string | null;
  createdByName: string | null;
  createdOn: string | null;
  partnerName: string;
  partnerDesignation: string | null;
  partnerStanding: PartnerStanding;
  /** The department, team or person the assignment is for, by name, once looked up. */
  scopeName: string | null;
}

/**
 * A row this register wrote. Only its own writer writes the table, but a row in a vocabulary it does
 * not know (a hand edit) is left out of every answer rather than read as something it is not.
 */
const known = (r: any): boolean =>
  isPartnerScope(r?.scope_type) && isPartnerRole(r?.role) && isUuid(normId(r?.partner_employee_id))
  && (r?.status === 'active' || r?.status === 'revoked');

function toAssignment(r: any): PartnerAssignment {
  return {
    id: String(r.id),
    scopeType: r.scope_type as PartnerScope,
    scopeId: normId(r.scope_id),
    role: r.role as PartnerRole,
    partnerEmployeeId: normId(r.partner_employee_id),
    coverage: (isCoverageKind(r.coverage) ? r.coverage : 'shared') as CoverageKind,
    effectiveFrom: String(r.effective_from || ''),
    effectiveUntil: textOrNull(r.effective_until),
    status: r.status === 'revoked' ? 'revoked' : 'active',
  };
}

function standingOf(r: any, holders: ReadonlySet<string>): PartnerStanding {
  return partnerStanding({
    recordFound: r.partner_found === true || r.partner_found === 't',
    recordActive: r.partner_active === null || r.partner_active === undefined ? null : r.partner_active !== false,
    employmentStatus: textOrNull(r.partner_status),
    accountFound: !!textOrNull(r.partner_user_id),
    accountActive: r.partner_account_active === null || r.partner_account_active === undefined ? null : r.partner_account_active !== false,
    holdsDesk: holders.has(String(r.partner_role || '').trim().toLowerCase()),
  });
}

function toStanding(r: any, holders: ReadonlySet<string>): StandingAssignment {
  return {
    ...toAssignment(r),
    note: textOrNull(r.note),
    createdByName: textOrNull(r.created_by_name),
    createdOn: textOrNull(r.created_on),
    partnerName: String(r.partner_name || 'A removed record'),
    partnerDesignation: textOrNull(r.partner_designation),
    partnerStanding: standingOf(r, holders),
    scopeName: null,
  };
}

/** The columns every assignment read selects, from hr_partner_assignments `a`, the partner `p` and their account `u`. */
const ASSIGNMENT_COLUMNS = (): SQL => sql`
  a.id::text AS id, a.scope_type, a.scope_id, a.role, a.partner_employee_id::text AS partner_employee_id,
  a.coverage, to_char(a.effective_from, 'YYYY-MM-DD') AS effective_from,
  to_char(a.effective_until, 'YYYY-MM-DD') AS effective_until, a.status, a.note, a.created_by_name,
  to_char(a.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS created_on,
  (p.id IS NOT NULL) AS partner_found, p.full_name AS partner_name, p.designation AS partner_designation,
  p.is_active AS partner_active, p.employment_status AS partner_status,
  u.id::text AS partner_user_id, u.role::text AS partner_role, u.is_active AS partner_account_active`;

const ASSIGNMENT_JOINS = (): SQL => sql`
  FROM hr_partner_assignments a
  LEFT JOIN hr_employees p ON p.id = a.partner_employee_id
  LEFT JOIN users u ON u.id = p.user_id`;

// ---------------------------------------------------------------------------------------------
// Reads for the register page
// ---------------------------------------------------------------------------------------------

export interface RegisterRead<T> {
  ok: boolean;
  /** The register's table exists. False: nothing can be named until it does. */
  installed: boolean;
  rows: T[];
  reason: string | null;
  /** More rows exist than the list holds. */
  capped: boolean;
}

const failed = <T>(reason: string, installed = true): RegisterRead<T> => ({ ok: false, installed, rows: [], reason, capped: false });

/** Every assignment in force on `today` or due to start after it, with its partner and their standing. */
export async function readStanding(today: string): Promise<RegisterRead<StandingAssignment>> {
  const holders = new Set(deskRoles());
  try {
    await ensureHrPartnerSchema();
    const raw = rowsOf(await db.execute(sql`
      SELECT ${ASSIGNMENT_COLUMNS()}
      ${ASSIGNMENT_JOINS()}
       WHERE a.status = 'active' AND (a.effective_until IS NULL OR a.effective_until >= ${today}::date)
       ORDER BY a.scope_type, a.scope_id, a.role, a.effective_from
       LIMIT ${STANDING_LIMIT + 1}`));
    return {
      ok: true, installed: true, reason: null, capped: raw.length > STANDING_LIMIT,
      rows: raw.slice(0, STANDING_LIMIT).filter(known).map((r) => toStanding(r, holders)),
    };
  } catch (e: any) {
    if (registerMissing(e)) return { ok: true, installed: false, rows: [], reason: null, capped: false };
    logFail('standing', e);
    return failed(reasonOf(e));
  }
}

export interface HistoryRow extends StandingAssignment {
  endedByName: string | null;
  endReason: string | null;
  endedOn: string | null;
  revokedByName: string | null;
  revokeReason: string | null;
  revokedOn: string | null;
}

/** The last assignments that ended or were withdrawn, newest first. */
export async function readHistory(today: string, limit = HISTORY_LIMIT): Promise<RegisterRead<HistoryRow>> {
  const holders = new Set(deskRoles());
  const n = Math.max(1, Math.min(200, Math.floor(Number(limit) || HISTORY_LIMIT)));
  try {
    await ensureHrPartnerSchema();
    const raw = rowsOf(await db.execute(sql`
      SELECT ${ASSIGNMENT_COLUMNS()}, a.ended_by_name, a.end_reason, a.revoked_by_name, a.revoke_reason,
             to_char(a.ended_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS ended_on,
             to_char(a.revoked_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS revoked_on
      ${ASSIGNMENT_JOINS()}
       WHERE a.status = 'revoked' OR a.effective_until < ${today}::date
       ORDER BY COALESCE(a.revoked_at, a.ended_at, a.created_at) DESC, a.id
       LIMIT ${n + 1}`));
    return {
      ok: true, installed: true, reason: null, capped: raw.length > n,
      rows: raw.slice(0, n).filter(known).map((r) => ({
        ...toStanding(r, holders),
        endedByName: textOrNull(r.ended_by_name),
        endReason: textOrNull(r.end_reason),
        endedOn: textOrNull(r.ended_on),
        revokedByName: textOrNull(r.revoked_by_name),
        revokeReason: textOrNull(r.revoke_reason),
        revokedOn: textOrNull(r.revoked_on),
      })),
    };
  } catch (e: any) {
    if (registerMissing(e)) return { ok: true, installed: false, rows: [], reason: null, capped: false };
    logFail('history', e);
    return failed(reasonOf(e));
  }
}

export interface DepartmentOption { id: string; name: string }
export interface TeamOption { id: string; name: string; parentTeamId: string | null; departmentId: string | null; isActive: boolean }

export interface ScopeOptions {
  departments: RegisterRead<DepartmentOption>;
  /** installed false: the organisation graph's team table is not on this database. */
  teams: RegisterRead<TeamOption>;
}

/** The departments and teams a partner can be named for. Two small tables, each read on its own. */
export async function readScopeOptions(): Promise<ScopeOptions> {
  let departments: RegisterRead<DepartmentOption>;
  try {
    const raw = rowsOf(await db.execute(sql`SELECT id::text AS id, name FROM departments ORDER BY name ASC LIMIT 301`));
    departments = {
      ok: true, installed: true, reason: null, capped: raw.length > 300,
      rows: raw.slice(0, 300).map((r: any) => ({ id: normId(r.id), name: String(r.name || r.id) })),
    };
  } catch (e: any) {
    logFail('departments', e);
    departments = failed(reasonOf(e));
  }
  let teams: RegisterRead<TeamOption>;
  try {
    const raw = rowsOf(await db.execute(sql`
      SELECT id::text AS id, name, parent_team_id::text AS parent_team_id, department_id::text AS department_id, is_active
        FROM org_teams ORDER BY is_active DESC, name ASC LIMIT ${TEAMS_LIMIT + 1}`));
    teams = {
      ok: true, installed: true, reason: null, capped: raw.length > TEAMS_LIMIT,
      rows: raw.slice(0, TEAMS_LIMIT).map((r: any) => ({
        id: normId(r.id), name: String(r.name || 'Unnamed team'), parentTeamId: textOrNull(r.parent_team_id) ? normId(r.parent_team_id) : null,
        departmentId: textOrNull(r.department_id) ? normId(r.department_id) : null, isActive: r.is_active !== false,
      })),
    };
  } catch (e: any) {
    if (tableMissing(e)) teams = { ok: true, installed: false, rows: [], reason: null, capped: false };
    else { logFail('teams', e); teams = failed(reasonOf(e)); }
  }
  return { departments, teams };
}

export interface PersonOption {
  id: string;
  fullName: string;
  designation: string | null;
  departmentName: string | null;
  isActive: boolean;
}

/** One person, for naming a partner for them. Null when there is no such record. */
export async function readPersonOption(employeeId: string): Promise<{ ok: boolean; person: PersonOption | null; reason: string | null }> {
  const id = normId(employeeId);
  if (!isUuid(id)) return { ok: true, person: null, reason: null };
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.is_active, d.name AS department_name
        FROM hr_employees e
        LEFT JOIN departments d ON d.id::text = e.department_id::text
       WHERE e.id = ${id}::uuid
       LIMIT 1`))[0];
    if (!r) return { ok: true, person: null, reason: null };
    return {
      ok: true, reason: null,
      person: { id: normId(r.id), fullName: String(r.full_name || 'Unnamed record'), designation: textOrNull(r.designation), departmentName: textOrNull(r.department_name), isActive: r.is_active !== false },
    };
  } catch (e: any) {
    logFail('person', e);
    return { ok: false, person: null, reason: reasonOf(e) };
  }
}

/**
 * Fill in the name of the department, team or person each row is for: departments and teams from
 * the options the page read, people in one read. A name that could not be found stays null and the
 * page shows the scope's kind instead; a failed person read is returned, not hidden.
 */
export async function nameScopes(rows: StandingAssignment[], options: ScopeOptions): Promise<{ ok: boolean; reason: string | null }> {
  const depts = new Map(options.departments.rows.map((d) => [d.id, d.name]));
  const teams = new Map(options.teams.rows.map((t) => [t.id, t.name]));
  for (const r of rows) {
    if (r.scopeType === 'department') r.scopeName = depts.get(r.scopeId) || null;
    if (r.scopeType === 'team') r.scopeName = teams.get(r.scopeId) || null;
  }
  const ids = Array.from(new Set(rows.filter((r) => r.scopeType === 'person').map((r) => r.scopeId).filter(isUuid))).slice(0, 2000);
  if (!ids.length) return { ok: true, reason: null };
  try {
    const found = new Map<string, string>();
    for (const r of rowsOf(await db.execute(sql`SELECT id::text AS id, full_name FROM hr_employees WHERE id IN (${idList(ids)})`))) {
      found.set(normId(r.id), String(r.full_name || 'Unnamed record'));
    }
    for (const r of rows) if (r.scopeType === 'person') r.scopeName = found.get(r.scopeId) || null;
    return { ok: true, reason: null };
  } catch (e: any) {
    logFail('scope names', e);
    return { ok: false, reason: reasonOf(e) };
  }
}

export interface PartnerCandidate {
  employeeId: string;
  name: string;
  designation: string | null;
  departmentName: string | null;
}

/**
 * Who can be named: open records, not an internship, whose sign-in is on and holds the HR desk.
 * `excludedInterns` counts desk holders left out because their record is an internship.
 */
export async function readPartnerCandidates(): Promise<RegisterRead<PartnerCandidate> & { excludedInterns: number }> {
  const roles = deskRoles();
  const where = (): SQL => sql`
       WHERE e.is_active = true
         AND lower(COALESCE(e.employment_status, 'active')) NOT IN ('exited', 'terminated', 'resigned', 'inactive')
         AND u.is_active = true
         AND lower(u.role::text) IN (${textList(roles)})`;
  const read = async (withSignals: boolean) => rowsOf(await db.execute(withSignals
    ? sql`
      SELECT e.id::text AS employee_id, e.full_name, e.designation, e.employment_type, d.name AS department_name,
             e.classification, e.classification_reviewed_at, ro.level AS seniority
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id::text = e.department_id::text
        LEFT JOIN applications ap ON ap.id = e.application_id
        LEFT JOIN roles ro ON ro.id = ap.role_id
      ${where()}
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${CANDIDATE_LIMIT + 1}`
    : sql`
      SELECT e.id::text AS employee_id, e.full_name, e.designation, e.employment_type, d.name AS department_name
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id::text = e.department_id::text
      ${where()}
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${CANDIDATE_LIMIT + 1}`));
  let base: any[];
  let withSignals = true;
  try {
    try {
      base = await read(true);
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      withSignals = false;
      base = await read(false);
    }
  } catch (e: any) {
    logFail('candidates', e);
    return { ...failed<PartnerCandidate>(reasonOf(e)), excludedInterns: 0 };
  }
  const capped = base.length > CANDIDATE_LIMIT;
  base = base.slice(0, CANDIDATE_LIMIT);
  const signals = base.map((r): InternSignals => (withSignals
    ? { classification: r.classification ?? null, classificationReviewedAt: r.classification_reviewed_at ?? null, seniority: r.seniority ?? null, employmentType: r.employment_type ?? null, designation: r.designation ?? null }
    : { employmentType: r.employment_type ?? null, designation: r.designation ?? null }));
  const needing = base.filter((_, i) => needsConversionSignal(signals[i])).map((r) => normId(r.employee_id));
  // One read for the list. If it fails, everybody it was asked about stays an internship here, which
  // only leaves them off the list: the write reads each person again.
  const conversions = needing.length ? await readConversions(needing) : null;
  const rows: PartnerCandidate[] = [];
  let excludedInterns = 0;
  base.forEach((r, i) => {
    const id = normId(r.employee_id);
    const sig = signals[i];
    if (conversions && needsConversionSignal(sig)) sig.convertedToEmploymentType = conversions.get(id) ?? null;
    if (resolveIsIntern(sig)) { excludedInterns += 1; return; }
    rows.push({ employeeId: id, name: String(r.full_name || 'Unnamed record'), designation: textOrNull(r.designation), departmentName: textOrNull(r.department_name) });
  });
  return { ok: true, installed: true, rows, reason: null, capped, excludedInterns };
}

// ---------------------------------------------------------------------------------------------
// Coverage and workload
// ---------------------------------------------------------------------------------------------

export interface UncoveredPerson {
  id: string;
  fullName: string;
  designation: string | null;
  departmentName: string | null;
  /** What they do have, in words ("Secondary: Asha Rao"), when they have a secondary or escalation. */
  partial: string | null;
}

export interface CoverageRead {
  ok: boolean;
  installed: boolean;
  reason: string | null;
  /** Open records counted. */
  people: number;
  /** More open records exist than were counted. */
  peopleCapped: boolean;
  withPrimary: number;
  withoutPrimary: UncoveredPerson[];
  byPartner: Map<string, PartnerLoad>;
  /** Team postings could not be read (or are not on this database): team partners were not applied. */
  teamsUnread: boolean;
}

const emptyCoverage = (over: Partial<CoverageRead>): CoverageRead => ({
  ok: true, installed: true, reason: null, people: 0, peopleCapped: false, withPrimary: 0,
  withoutPrimary: [], byPartner: new Map(), teamsUnread: false, ...over,
});

/**
 * Everybody with an open record, and whose partner each one has on `today`, counted per partner.
 * `standing` and `teams` are what the page has already read, so nothing is read twice.
 */
export async function readCoverage(today: string, standing: readonly StandingAssignment[], teams: readonly TeamOption[], teamsReadable: boolean): Promise<CoverageRead> {
  let people: any[];
  try {
    people = rowsOf(await db.execute(sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.department_id::text AS department_id, d.name AS department_name
        FROM hr_employees e
        LEFT JOIN departments d ON d.id::text = e.department_id::text
       WHERE e.is_active = true
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${PEOPLE_LIMIT + 1}`));
  } catch (e: any) {
    logFail('coverage people', e);
    return emptyCoverage({ ok: false, reason: reasonOf(e) });
  }
  const peopleCapped = people.length > PEOPLE_LIMIT;
  people = people.slice(0, PEOPLE_LIMIT);

  // Team postings, only when any team has a partner: otherwise they cannot change any answer.
  const postings = new Map<string, string>();
  let teamsUnread = false;
  const anyTeamRows = standing.some((a) => a.scopeType === 'team');
  if (anyTeamRows) {
    if (!teamsReadable) teamsUnread = true;
    else {
      try {
        const raw = rowsOf(await db.execute(sql`
          SELECT employee_id::text AS employee_id, team_id::text AS team_id
            FROM org_employee_assignments
           WHERE is_primary = TRUE AND status = 'active' AND effective_to IS NULL AND team_id IS NOT NULL
           LIMIT 50000`));
        for (const r of raw) postings.set(normId(r.employee_id), normId(r.team_id));
      } catch (e: any) {
        if (!tableMissing(e)) logFail('coverage postings', e);
        teamsUnread = true;
      }
    }
  }
  const teamMap = new Map<string, TeamNode>(teams.map((t) => [t.id, { id: t.id, parentTeamId: t.parentTeamId, departmentId: t.departmentId }]));
  const usable = new Set(standing.filter((a) => a.partnerStanding === 'usable').map((a) => a.partnerEmployeeId));
  const placements: PersonPlacement[] = people.map((p) => ({
    employeeId: normId(p.id),
    departmentId: textOrNull(p.department_id) ? normId(p.department_id) : null,
    teamId: postings.get(normId(p.id)) || null,
  }));
  const result = coverage(placements, standing, teamMap, today, (id) => usable.has(id));

  const inForce = indexInForce(standing, today);
  const names = new Map(standing.map((a) => [a.partnerEmployeeId, a.partnerName]));
  const byId = new Map(people.map((p) => [normId(p.id), p]));
  const placementOf = new Map(placements.map((p) => [p.employeeId, p]));
  const withoutPrimary: UncoveredPerson[] = result.withoutPrimary.map((id) => {
    const p = byId.get(id);
    const r = resolvePartners(placementOf.get(id) || { employeeId: id, departmentId: null, teamId: null }, inForce, teamMap, (x) => usable.has(x));
    const partial = [r.secondary ? 'Secondary: ' + (names.get(r.secondary.assignment.partnerEmployeeId) || 'named') : '',
      r.escalation ? 'Escalation: ' + (names.get(r.escalation.assignment.partnerEmployeeId) || 'named') : ''].filter(Boolean).join(' · ');
    return {
      id,
      fullName: String(p?.full_name || 'Unnamed record'),
      designation: textOrNull(p?.designation),
      departmentName: textOrNull(p?.department_name),
      partial: partial || null,
    };
  });
  return {
    ok: true, installed: true, reason: null, people: result.people, peopleCapped, withPrimary: result.withPrimary,
    withoutPrimary, byPartner: result.byPartner, teamsUnread,
  };
}

export interface CountRead {
  ok: boolean;
  /** The table it counts is on this database. */
  installed: boolean;
  counts: Map<string, number>;
  reason: string | null;
}

async function countBy(tag: string, run: () => Promise<any[]>): Promise<CountRead> {
  try {
    const counts = new Map<string, number>();
    for (const r of await run()) counts.set(normId(r.id), Number(r.n || 0));
    return { ok: true, installed: true, counts, reason: null };
  } catch (e: any) {
    if (tableMissing(e)) return { ok: true, installed: false, counts: new Map(), reason: null };
    logFail(tag, e);
    return { ok: false, installed: true, counts: new Map(), reason: reasonOf(e) };
  }
}

export interface WorkloadRead {
  /** HR tickets assigned to each partner and not yet resolved (assigned or in progress). */
  tickets: CountRead;
  /** Onboarding steps each partner owns that are not done (pending or blocked). */
  onboarding: CountRead;
}

/** What each partner holds today, besides the people they cover. Counts only. */
export async function readWorkload(partnerIds: readonly string[]): Promise<WorkloadRead> {
  const ids = Array.from(new Set(partnerIds.map(normId).filter(isUuid))).slice(0, 500);
  if (!ids.length) {
    const none: CountRead = { ok: true, installed: true, counts: new Map(), reason: null };
    return { tickets: none, onboarding: { ...none, counts: new Map() } };
  }
  const tickets = await countBy('workload tickets', async () => rowsOf(await db.execute(sql`
    SELECT assignee_employee_id::text AS id, COUNT(*)::int AS n
      FROM helpdesk_tickets
     WHERE category = 'hr' AND status IN ('assigned', 'in_progress') AND assignee_employee_id IN (${idList(ids)})
     GROUP BY assignee_employee_id`)));
  const onboarding = await countBy('workload onboarding', async () => rowsOf(await db.execute(sql`
    SELECT owner_employee_id::text AS id, COUNT(*)::int AS n
      FROM hr_onboarding_journey_items
     WHERE state IN ('pending', 'blocked') AND owner_employee_id IN (${idList(ids)})
     GROUP BY owner_employee_id`)));
  return { tickets, onboarding };
}

// ---------------------------------------------------------------------------------------------
// One person's partners: the portal card, the track portals and the HR desk record
// ---------------------------------------------------------------------------------------------

export interface PartnerCardEntry {
  role: PartnerRole;
  name: string;
  designation: string | null;
  coverage: CoverageKind;
  /** Where it came from, in words: "Named for you", "For your team, Platform". */
  basis: string;
  scopeType: PartnerScope;
  from: string;
  until: string | null;
}

export type PersonPartners =
  | { state: 'not-installed' }
  | { state: 'failed'; reason: string }
  | { state: 'no-record' }
  | {
    state: 'ok';
    primary: PartnerCardEntry | null;
    secondary: PartnerCardEntry | null;
    escalation: PartnerCardEntry | null;
    /** A team has a partner but this person's team could not be read, so a team's partner may be missing. */
    teamsUnread: boolean;
  };

/**
 * Who this person's HR partners are on `today`. `forSelf` words the basis for the person ("your
 * team"); otherwise about them, for the HR desk. Usually two reads: the person, and the assignments in
 * force for any department or team or for them. Their team is read only when some team has a partner.
 */
export async function partnersForPerson(employeeId: string, today: string, opts: { forSelf?: boolean } = {}): Promise<PersonPartners> {
  const id = normId(employeeId);
  if (!isUuid(id)) return { state: 'no-record' };
  const forSelf = opts.forSelf !== false;
  const holders = new Set(deskRoles());

  let person: any;
  try {
    person = rowsOf(await db.execute(sql`
      SELECT e.id::text AS id, e.department_id::text AS department_id, d.name AS department_name
        FROM hr_employees e
        LEFT JOIN departments d ON d.id::text = e.department_id::text
       WHERE e.id = ${id}::uuid
       LIMIT 1`))[0];
  } catch (e: any) {
    logFail('person partners: record', e);
    return { state: 'failed', reason: reasonOf(e) };
  }
  if (!person) return { state: 'no-record' };
  const deptId = textOrNull(person.department_id) ? normId(person.department_id) : null;

  let raw: any[];
  try {
    raw = rowsOf(await db.execute(sql`
      SELECT ${ASSIGNMENT_COLUMNS()}
      ${ASSIGNMENT_JOINS()}
       WHERE a.status = 'active'
         AND a.effective_from <= ${today}::date
         AND (a.effective_until IS NULL OR a.effective_until >= ${today}::date)
         AND ((a.scope_type = 'person' AND a.scope_id = ${id})
              OR a.scope_type = 'team'
              OR (a.scope_type = 'department' AND ${deptId ? sql`a.scope_id = ${deptId}` : sql`TRUE`}))
       ORDER BY a.effective_from DESC
       LIMIT ${PERSON_ROW_LIMIT + 1}`));
  } catch (e: any) {
    if (registerMissing(e)) return { state: 'not-installed' };
    logFail('person partners: assignments', e);
    return { state: 'failed', reason: reasonOf(e) };
  }
  // More rows than this would mean some could be missing from the answer: said, not guessed.
  if (raw.length > PERSON_ROW_LIMIT) {
    console.error('[hr-partners] person partners: more than ' + PERSON_ROW_LIMIT + ' assignments in force');
    return { state: 'failed', reason: 'more assignments are in force than one read takes' };
  }
  const rows = raw.filter(known).map((r) => toStanding(r, holders));
  const usable = new Set(rows.filter((a) => a.partnerStanding === 'usable').map((a) => a.partnerEmployeeId));

  // The team chain: read only when it can change the answer.
  const teams = new Map<string, TeamNode & { name: string }>();
  let teamId: string | null = null;
  let teamsUnread = false;
  if (rows.some((a) => a.scopeType === 'team') || (!deptId && rows.some((a) => a.scopeType === 'department'))) {
    try {
      const post = rowsOf(await db.execute(sql`
        SELECT team_id::text AS team_id
          FROM org_employee_assignments
         WHERE employee_id = ${id}::uuid AND is_primary = TRUE AND status = 'active' AND effective_to IS NULL AND team_id IS NOT NULL
         ORDER BY effective_from DESC
         LIMIT 1`))[0];
      teamId = post?.team_id ? normId(post.team_id) : null;
      let next = teamId;
      for (let depth = 0; next && depth < MAX_TEAM_DEPTH && !teams.has(next); depth++) {
        const t = rowsOf(await db.execute(sql`
          SELECT id::text AS id, name, parent_team_id::text AS parent_team_id, department_id::text AS department_id
            FROM org_teams WHERE id = ${next}::uuid LIMIT 1`))[0];
        if (!t) break;
        const node = {
          id: normId(t.id), name: String(t.name || ''), parentTeamId: textOrNull(t.parent_team_id) ? normId(t.parent_team_id) : null,
          departmentId: textOrNull(t.department_id) ? normId(t.department_id) : null,
        };
        teams.set(node.id, node);
        next = node.parentTeamId;
      }
    } catch (e: any) {
      if (!tableMissing(e)) logFail('person partners: team', e);
      teamsUnread = true;
    }
  }

  const placement: PersonPlacement = { employeeId: id, departmentId: deptId, teamId };
  const resolved = resolvePartners(placement, indexInForce(rows, today), teams, (x) => usable.has(x));
  const byId = new Map(rows.map((a) => [a.id, a]));
  const entry = (r: ResolvedRole | null): PartnerCardEntry | null => {
    if (!r) return null;
    const a = byId.get(r.assignment.id)!;
    const teamName = r.via.scopeType === 'team' ? (teams.get(r.via.scopeId)?.name || null) : null;
    return {
      role: a.role, name: a.partnerName, designation: a.partnerDesignation, coverage: a.coverage,
      basis: basisText(r.via, { team: teamName, department: textOrNull(person.department_name), ownTeamId: teamId }, forSelf),
      scopeType: r.via.scopeType, from: a.effectiveFrom, until: a.effectiveUntil,
    };
  };
  return {
    state: 'ok',
    primary: entry(resolved.primary),
    secondary: entry(resolved.secondary),
    escalation: entry(resolved.escalation),
    teamsUnread,
  };
}

// ---------------------------------------------------------------------------------------------
// The three writes
// ---------------------------------------------------------------------------------------------

export interface PartnerWrite {
  ok: boolean;
  /** A sentence for the person who pressed the button. */
  error: string | null;
  id: string | null;
  /** Rows that now end the day before the new one starts. */
  ended: number;
  /** Rows withdrawn because they would only have started on or after it. */
  withdrawn: number;
  /** The audit line was written. False: the change stands, and the page says the line is missing. */
  audited: boolean;
}

const refused = (error: string): PartnerWrite => ({ ok: false, error, id: null, ended: 0, withdrawn: 0, audited: false });

/** A refusal raised inside a transaction, so it rolls back and is reported in its own words. */
class Refusal extends Error {}

function actorOf(user: any, gate: any): { id: string | null; name: string } {
  const id = isUuid(normId(user?.id)) ? normId(user.id) : null;
  const name = String(gate?.workspace?.fullName || user?.name || 'The HR desk').trim().slice(0, 200);
  return { id, name };
}

/** The partner as they stand now, from fresh reads, and whether they can be named. */
async function partnerNow(employeeId: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const holders = new Set(deskRoles());
  const read = async (withSignals: boolean) => rowsOf(await db.execute(withSignals
    ? sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.is_active, e.employment_status, e.employment_type,
             e.classification, e.classification_reviewed_at, ro.level AS seniority,
             u.id::text AS user_id, u.role::text AS role, u.is_active AS account_active
        FROM hr_employees e
        LEFT JOIN users u ON u.id = e.user_id
        LEFT JOIN applications ap ON ap.id = e.application_id
        LEFT JOIN roles ro ON ro.id = ap.role_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`
    : sql`
      SELECT e.id::text AS id, e.full_name, e.designation, e.is_active, e.employment_status, e.employment_type,
             u.id::text AS user_id, u.role::text AS role, u.is_active AS account_active
        FROM hr_employees e
        LEFT JOIN users u ON u.id = e.user_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`))[0];
  let r: any;
  let withSignals = true;
  try {
    try {
      r = await read(true);
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      withSignals = false;
      r = await read(false);
    }
  } catch (e: any) {
    logFail('partner check', e);
    return { ok: false, error: 'The partner\'s record could not be checked just now, so nothing was saved. Try again in a moment.' };
  }
  const name = String(r?.full_name || 'That person');
  const standing = partnerStanding({
    recordFound: !!r,
    recordActive: r ? r.is_active !== false : null,
    employmentStatus: r ? textOrNull(r.employment_status) : null,
    accountFound: !!textOrNull(r?.user_id),
    accountActive: r && r.account_active !== null && r.account_active !== undefined ? r.account_active !== false : null,
    holdsDesk: holders.has(String(r?.role || '').trim().toLowerCase()),
  });
  if (standing !== 'usable') return { ok: false, error: standingSentence(standing, name) + ' Only somebody on the HR desk can be named an HR partner. Nothing was saved.' };
  const sig: InternSignals = withSignals
    ? { classification: r.classification ?? null, classificationReviewedAt: r.classification_reviewed_at ?? null, seniority: r.seniority ?? null, employmentType: r.employment_type ?? null, designation: r.designation ?? null }
    : { employmentType: r.employment_type ?? null, designation: r.designation ?? null };
  if (needsConversionSignal(sig)) {
    const m = await readConversions([employeeId]);
    // A conversion that could not be read is never taken as one: the record stays an internship here.
    sig.convertedToEmploymentType = m ? (m.get(employeeId) ?? null) : null;
  }
  if (resolveIsIntern(sig)) return { ok: false, error: name + '\'s record is an internship. An HR partner is somebody on the HR team, not an internship. Nothing was saved.' };
  return { ok: true, name };
}

/** The department, team or person named, if it exists and can have a partner, with its name. */
async function scopeNow(scopeType: PartnerScope, scopeId: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    if (scopeType === 'department') {
      // departments is small, and its id is a slug or a uuid depending on the database: compared as text.
      const r = rowsOf(await db.execute(sql`SELECT name FROM departments WHERE lower(id::text) = ${scopeId} LIMIT 1`))[0];
      return r ? { ok: true, name: 'the ' + String(r.name || scopeId) + ' department' } : { ok: false, error: 'That department could not be found. Nothing was saved.' };
    }
    if (scopeType === 'team') {
      const r = rowsOf(await db.execute(sql`SELECT name, is_active FROM org_teams WHERE id = ${scopeId}::uuid LIMIT 1`))[0];
      if (!r) return { ok: false, error: 'That team could not be found. Nothing was saved.' };
      if (r.is_active === false) return { ok: false, error: 'That team is no longer active. Nothing was saved.' };
      return { ok: true, name: 'the ' + String(r.name || 'unnamed') + ' team' };
    }
    const r = rowsOf(await db.execute(sql`SELECT full_name, is_active FROM hr_employees WHERE id = ${scopeId}::uuid LIMIT 1`))[0];
    if (!r) return { ok: false, error: 'That person\'s record could not be found. Nothing was saved.' };
    if (r.is_active === false) return { ok: false, error: String(r.full_name || 'That person') + '\'s record is closed, so no partner is named for them. Nothing was saved.' };
    return { ok: true, name: String(r.full_name || 'this person') };
  } catch (e: any) {
    if (scopeType === 'team' && tableMissing(e)) return { ok: false, error: 'Teams are not set up on this database, so a partner cannot be named for one. Name one for the department instead.' };
    logFail('scope check', e);
    return { ok: false, error: 'The ' + scopeLabel(scopeType).toLowerCase() + ' could not be checked just now, so nothing was saved. Try again in a moment.' };
  }
}

/**
 * NAME AN HR PARTNER for a department, a team or one person, in one role, from a day. Whoever holds
 * that scope and role from that day on is replaced, in the same transaction (planReplacement()).
 */
export async function assignPartner(args: { user: any; input: { [k: string]: unknown }; today: string }): Promise<PartnerWrite> {
  const gate = await requireHrDesk(args.user, '/portal/hr/partners');
  if (!gate.ok) return refused(gate.reason);
  const i = cleanAssignInput(args.input || {});
  const problems = assignProblems(i, args.today);
  if (problems.length) return refused(problems.join(' '));
  const scopeType = i.scopeType as PartnerScope;
  const role = i.role as PartnerRole;

  const partner = await partnerNow(i.partnerEmployeeId);
  if (!partner.ok) return refused(partner.error);
  const scope = await scopeNow(scopeType, i.scopeId);
  if (!scope.ok) return refused(scope.error);

  const actor = actorOf(args.user, gate);
  const correlationId = randomUUID();
  let newId = '';
  let plan = { close: [] as { id: string; until: string }[], withdraw: [] as string[] };
  try {
    await ensureHrPartnerSchema();
    await db.transaction(async (tx: any) => {
      // Every standing row for the scope, locked: what the plan and the clash check are worked out from.
      const existing = rowsOf(await tx.execute(sql`
        SELECT id::text AS id, scope_type, scope_id, role, partner_employee_id::text AS partner_employee_id, coverage,
               to_char(effective_from, 'YYYY-MM-DD') AS effective_from, to_char(effective_until, 'YYYY-MM-DD') AS effective_until, status
          FROM hr_partner_assignments
         WHERE scope_type = ${scopeType} AND scope_id = ${i.scopeId} AND status = 'active'
         FOR UPDATE`)).map(toAssignment);
      const clash = scopeClash(existing, i, { partner: partner.name, scope: scope.name });
      if (clash) throw new Refusal(clash);
      plan = planReplacement(existing.filter((e) => e.role === role), i.effectiveFrom);
      const why = 'Replaced by ' + partner.name + ' from ' + dayWords(i.effectiveFrom) + '.';
      for (const c of plan.close) {
        const done = rowsOf(await tx.execute(sql`
          UPDATE hr_partner_assignments
             SET effective_until = ${c.until}::date, ended_at = NOW(), ended_by = ${actor.id}::uuid,
                 ended_by_name = ${actor.name}, end_reason = ${why}
           WHERE id = ${c.id}::uuid AND status = 'active'
          RETURNING id`));
        if (!done.length) throw new Refusal(CHANGED);
      }
      for (const w of plan.withdraw) {
        const done = rowsOf(await tx.execute(sql`
          UPDATE hr_partner_assignments
             SET status = 'revoked', revoked_at = NOW(), revoked_by = ${actor.id}::uuid,
                 revoked_by_name = ${actor.name}, revoke_reason = ${'Replaced by ' + partner.name + ' from ' + dayWords(i.effectiveFrom) + ', before it took effect.'}
           WHERE id = ${w}::uuid AND status = 'active'
          RETURNING id`));
        if (!done.length) throw new Refusal(CHANGED);
      }
      const ins = rowsOf(await tx.execute(sql`
        INSERT INTO hr_partner_assignments
          (scope_type, scope_id, role, partner_employee_id, coverage, effective_from, note, created_by, created_by_name)
        VALUES (${scopeType}, ${i.scopeId}, ${role}, ${i.partnerEmployeeId}::uuid, ${i.coverage}, ${i.effectiveFrom}::date,
                ${i.note || null}, ${actor.id}::uuid, ${actor.name})
        RETURNING id::text AS id`))[0];
      if (!ins?.id) throw new Error('the assignment row was not written');
      newId = String(ins.id);
    });
  } catch (e: any) {
    if (e instanceof Refusal) return refused(e.message);
    if (registerMissing(e)) return refused(NOT_SET_UP);
    if (codeOf(e) === '23505') return refused(RACED);
    logFail('assign', e);
    return refused('The partner could not be saved just now, so nothing was changed. Try again in a moment.');
  }
  const audit = await logAudit({
    userId: actor.id, action: 'hr_partner.assign', entity: 'hr_partner_assignment', entityId: newId,
    diff: {
      correlationId, scopeType, scopeId: i.scopeId, role, partnerEmployeeId: i.partnerEmployeeId, coverage: i.coverage,
      effectiveFrom: i.effectiveFrom, ended: plan.close.map((c) => c.id), withdrawn: plan.withdraw,
    },
  });
  return { ok: true, error: null, id: newId, ended: plan.close.length, withdrawn: plan.withdraw.length, audited: audit.ok };
}

async function readOne(id: string): Promise<{ ok: true; row: PartnerAssignment | null } | { ok: false; error: string }> {
  try {
    await ensureHrPartnerSchema();
    const r = rowsOf(await db.execute(sql`
      SELECT id::text AS id, scope_type, scope_id, role, partner_employee_id::text AS partner_employee_id, coverage,
             to_char(effective_from, 'YYYY-MM-DD') AS effective_from, to_char(effective_until, 'YYYY-MM-DD') AS effective_until, status
        FROM hr_partner_assignments WHERE id = ${id}::uuid LIMIT 1`))[0];
    return { ok: true, row: r ? toAssignment(r) : null };
  } catch (e: any) {
    if (registerMissing(e)) return { ok: false, error: NOT_SET_UP };
    logFail('read one', e);
    return { ok: false, error: 'That assignment could not be read just now, so nothing was changed. Try again in a moment.' };
  }
}

/** END AN ASSIGNMENT on its last day. It stays on record, true for the days it covered. */
export async function endPartnerAssignment(args: { user: any; id: unknown; lastDay: unknown; reason: unknown; today: string }): Promise<PartnerWrite> {
  const gate = await requireHrDesk(args.user, '/portal/hr/partners');
  if (!gate.ok) return refused(gate.reason);
  const id = normId(args.id);
  if (!isUuid(id)) return refused('That assignment could not be identified. Nothing was changed.');
  const lastDay = String(args.lastDay ?? '').trim();
  const reason = cleanReason(args.reason);
  const one = await readOne(id);
  if (!one.ok) return refused(one.error);
  const problems = endProblems(one.row, lastDay, reason, args.today);
  if (problems.length) return refused(problems.join(' '));
  const actor = actorOf(args.user, gate);
  try {
    // The WHERE restates what was checked, so a change made meanwhile loses rather than being overwritten.
    const done = rowsOf(await db.execute(sql`
      UPDATE hr_partner_assignments
         SET effective_until = ${lastDay}::date, ended_at = NOW(), ended_by = ${actor.id}::uuid,
             ended_by_name = ${actor.name}, end_reason = ${reason}
       WHERE id = ${id}::uuid AND status = 'active' AND effective_from <= ${lastDay}::date
         AND (effective_until IS NULL OR effective_until > ${lastDay}::date)
      RETURNING id`));
    if (!done.length) return refused(CHANGED);
  } catch (e: any) {
    logFail('end', e);
    return refused('The assignment could not be ended just now, so nothing was changed. Try again in a moment.');
  }
  const audit = await logAudit({
    userId: actor.id, action: 'hr_partner.end', entity: 'hr_partner_assignment', entityId: id,
    diff: { correlationId: randomUUID(), lastDay, reason, role: one.row!.role, scopeType: one.row!.scopeType, scopeId: one.row!.scopeId },
  });
  return { ok: true, error: null, id, ended: 1, withdrawn: 0, audited: audit.ok };
}

/** WITHDRAW AN ASSIGNMENT entered in error. It then counts on no day at all; the row and its reason stay. */
export async function withdrawPartnerAssignment(args: { user: any; id: unknown; reason: unknown }): Promise<PartnerWrite> {
  const gate = await requireHrDesk(args.user, '/portal/hr/partners');
  if (!gate.ok) return refused(gate.reason);
  const id = normId(args.id);
  if (!isUuid(id)) return refused('That assignment could not be identified. Nothing was changed.');
  const reason = cleanReason(args.reason);
  const one = await readOne(id);
  if (!one.ok) return refused(one.error);
  const problems = withdrawProblems(one.row, reason);
  if (problems.length) return refused(problems.join(' '));
  const actor = actorOf(args.user, gate);
  try {
    const done = rowsOf(await db.execute(sql`
      UPDATE hr_partner_assignments
         SET status = 'revoked', revoked_at = NOW(), revoked_by = ${actor.id}::uuid,
             revoked_by_name = ${actor.name}, revoke_reason = ${reason}
       WHERE id = ${id}::uuid AND status = 'active'
      RETURNING id`));
    if (!done.length) return refused(CHANGED);
  } catch (e: any) {
    logFail('withdraw', e);
    return refused('The assignment could not be withdrawn just now, so nothing was changed. Try again in a moment.');
  }
  const audit = await logAudit({
    userId: actor.id, action: 'hr_partner.withdraw', entity: 'hr_partner_assignment', entityId: id,
    diff: { correlationId: randomUUID(), reason, role: one.row!.role, scopeType: one.row!.scopeType, scopeId: one.row!.scopeId },
  });
  return { ok: true, error: null, id, ended: 0, withdrawn: 1, audited: audit.ok };
}

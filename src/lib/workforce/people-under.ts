// src/lib/workforce/people-under.ts — WHO IS UNDER THIS PERSON, AND WHO MAY THEY GIVE WORK TO.
//
// ONE ANSWER, USED BY EVERY SCREEN THAT ASKS. The task board drew its assignee list from one query and
// createTask() authorised the write with a DIFFERENT, narrower one: the board offered the whole company
// to anybody who may manage employee records, and the engine then refused every one of those people
// with "That task is not available". Both halves now build their WHERE clause from assignableScopeSql()
// below, so the list and the check cannot disagree again.
//
// WHERE "UNDER ME" COMES FROM. Reporting lines live in two places and both are read:
//
//   hr_employees.reporting_manager_id   a USERS id. The older field; still what leave routes on.
//   org_relationships (reporting_manager)   EMPLOYEE ids. The Organization Graph, written together
//                                       with the column by setReportingLine() since it shipped.
//
// They are read as a UNION, because a line recorded in either is a line HR recorded, and a person who
// is in one and not the other is exactly the person a manager reports as "missing". The graph table is
// bootstrap-created and may not exist on a deployment; then the column alone answers, and nothing
// throws.
//
// IT FOLLOWS THE CHAIN. Somebody who reports to somebody who reports to you is under you: a Chief
// Officer's people are the whole subtree, not only the first row of it. Depth is capped at eight.
//
// PEOPLE WHO HAVE LEFT ARE NOT UNDER ANYBODY. engagedSql() is the record-level test (record open, no
// exit date in the past, status not a closed one). endedEngagements() adds the engagement-level one the
// record does not carry: an internship whose completion certificate was issued, or whose end date
// (from the offer's duration, shifted for leave) has passed. Before this, a concluded intern stayed on
// every manager's list until somebody remembered to close their record by hand.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const isMissingColumn = (e: any) => String(e?.cause?.code || e?.code || '') === '42703';

/** Employment statuses that mean the person is no longer engaged. Compared lower-cased. */
export const CLOSED_EMPLOYMENT_STATUSES: readonly string[] = [
  'inactive', 'exited', 'separated', 'terminated', 'resigned', 'completed', 'concluded', 'offboarded', 'alumni',
];

// -------------------------------------------------------------------------------------------------
// Is the Organization Graph's edge table on this database? Asked once a minute, not once a request.
// -------------------------------------------------------------------------------------------------
let graphCache: { at: number; ready: boolean } | null = null;

export async function orgGraphReady(): Promise<boolean> {
  const now = Date.now();
  if (graphCache && now - graphCache.at < 60_000) return graphCache.ready;
  try {
    const r = rowsOf(await db.execute(sql`SELECT to_regclass('public.org_relationships') IS NOT NULL AS ok`))[0];
    graphCache = { at: now, ready: r?.ok === true };
  } catch (e: any) {
    console.error('[people-under] orgGraphReady', why(e));
    graphCache = { at: now, ready: false };
  }
  return graphCache.ready;
}

/** Test hook: forget the cached answer. */
export function _resetGraphCache(): void { graphCache = null; }

// -------------------------------------------------------------------------------------------------
// SQL FRAGMENTS — all over an hr_employees row aliased `e`.
// -------------------------------------------------------------------------------------------------

/**
 * The record says this person is still here. `narrow` drops the two lifecycle columns for a database
 * that never had them added, leaving the one column every reader of "is this person here" relies on.
 */
export function engagedSql(narrow = false): SQL {
  if (narrow) return sql`e.is_active = true`;
  const closed = sql.join(CLOSED_EMPLOYMENT_STATUSES.map((s) => sql`${s}`), sql`, `);
  return sql`e.is_active = true
    AND (e.exit_date IS NULL OR e.exit_date > CURRENT_DATE)
    AND lower(COALESCE(e.employment_status, 'active')) NOT IN (${closed})`;
}

const IN_FORCE_NOW = (a: string) => sql.raw(
  `${a}.status = 'active' AND ${a}.effective_from <= NOW() AND (${a}.effective_to IS NULL OR ${a}.effective_to > NOW())`,
);

/**
 * Every employee id under this viewer, at any depth, as a complete SELECT for `e.id IN (...)`.
 *
 * The recursive member references the tree exactly once (a Postgres rule) by putting both kinds of
 * line into one `edges` set first: a column line knows its manager by USERS id, a graph line by
 * EMPLOYEE id, and the step matches a manager row on either.
 */
export function underViewerIdsSql(viewerUserId: string, graphReady: boolean): SQL {
  const viewer = String(viewerUserId || '').trim();
  if (!UUID_RE.test(viewer)) return sql`SELECT NULL::uuid WHERE false`;
  return sql`${treeCte(viewer, graphReady)} SELECT emp_id FROM tree`;
}

/**
 * (emp_id, depth) for everybody under the viewer, closest depth per person, for a LEFT JOIN that
 * labels a list by how far down the chain each person sits.
 */
export function underWithDepthSql(viewerUserId: string, graphReady: boolean): SQL {
  const viewer = String(viewerUserId || '').trim();
  if (!UUID_RE.test(viewer)) return sql`SELECT NULL::uuid AS emp_id, NULL::int AS depth WHERE false`;
  return sql`${treeCte(viewer, graphReady)} SELECT emp_id, MIN(depth) AS depth FROM tree GROUP BY emp_id`;
}

/** The shared recursive part: `edges` (both kinds of line) and `tree` (emp_id, depth). */
function treeCte(viewer: string, graphReady: boolean): SQL {
  const graphEdges = graphReady
    ? sql`UNION ALL
        SELECT r.object_employee_id, r.subject_employee_id, NULL::uuid
          FROM org_relationships r
         WHERE r.type = 'reporting_manager'
           AND r.object_employee_id IS NOT NULL
           AND ${IN_FORCE_NOW('r')}`
    : sql``;
  return sql`WITH RECURSIVE
    edges(report_id, mgr_emp, mgr_user) AS (
      SELECT x.id, NULL::uuid, x.reporting_manager_id
        FROM hr_employees x
       WHERE x.reporting_manager_id IS NOT NULL
      ${graphEdges}
    ),
    tree(emp_id, depth) AS (
      SELECT ed.report_id, 1
        FROM edges ed
       WHERE ed.mgr_user = ${viewer}
          OR ed.mgr_emp IN (SELECT me.id FROM hr_employees me WHERE me.user_id = ${viewer})
      UNION
      SELECT ed.report_id, t.depth + 1
        FROM tree t
        JOIN hr_employees m ON m.id = t.emp_id
        JOIN edges ed ON ed.mgr_emp = m.id OR (m.user_id IS NOT NULL AND ed.mgr_user = m.user_id)
       WHERE t.depth < 8
    )`;
}

/**
 * The departments this viewer heads: the one on their session (a department head's
 * users.assigned_department_id, passed in as `scopeDepartmentId`) and any department the
 * Organization Graph records them as heading. Compared as TEXT: departments.id is a slug in one
 * schema and a UUID in the other.
 */
export function headedDepartmentSql(viewerUserId: string, scopeDepartmentId: string | null | undefined, graphReady: boolean): SQL {
  const viewer = String(viewerUserId || '').trim();
  const scope = String(scopeDepartmentId || '').trim();
  const parts: SQL[] = [];
  if (scope) parts.push(sql`e.department_id::text = ${scope}`);
  if (graphReady && UUID_RE.test(viewer)) {
    parts.push(sql`e.department_id::text IN (
      SELECT r.scope_id FROM org_relationships r
        JOIN hr_employees h ON h.id = r.subject_employee_id
       WHERE r.type = 'department_head' AND r.scope_type = 'department'
         AND h.user_id = ${viewer} AND ${IN_FORCE_NOW('r')})`);
  }
  if (!parts.length) return sql`false`;
  return sql`(${sql.join(parts, sql` OR `)})`;
}

export interface AssignScopeInput {
  viewerUserId: string;
  /** From the SESSION (gate.scopeDepartmentId). Never from a form or a query string. */
  scopeDepartmentId?: string | null;
  /** True only for somebody who may manage employee records (can(user, 'employee.manage')). */
  orgWide?: boolean;
  graphReady: boolean;
}

/**
 * WHO THIS PERSON MAY PUT WORK ON, over `e`. Themselves; everybody under them at any depth; the
 * departments they head; and, for somebody who may change employee records, anybody at all
 * (assigning a task is a smaller act than editing someone's employment terms). Unresolvable viewer:
 * `false`, which is nobody, never everybody.
 */
export function assignableScopeSql(i: AssignScopeInput): SQL {
  const viewer = String(i.viewerUserId || '').trim();
  if (!UUID_RE.test(viewer)) return sql`false`;
  const org = i.orgWide ? sql`OR true` : sql``;
  return sql`(e.user_id = ${viewer}
    OR e.id IN (${underViewerIdsSql(viewer, i.graphReady)})
    OR ${headedDepartmentSql(viewer, i.scopeDepartmentId, i.graphReady)}
    ${org})`;
}

// -------------------------------------------------------------------------------------------------
// ENGAGEMENTS THAT HAVE ENDED, though the record is still open.
// -------------------------------------------------------------------------------------------------

export interface EndedEngagement {
  reason: 'certificate' | 'end-date';
  endDate: string | null;
  /**
   * Where the end date came from, as the completion engine says: a date HR set by hand ('override'),
   * the offer's duration ('offer'), or neither. Absent when the caller did not say.
   */
  source?: 'override' | 'offer' | 'none';
}

/**
 * Pure: has this engagement ended? A completion certificate ends it. So does an end date in the past,
 * UNLESS the lead put the completion on hold — a held internship is still running.
 */
export function engagementEnded(
  e: { outcome?: string | null; endDate?: string | null },
  today: string,
): EndedEngagement | null {
  if (e.outcome === 'certificate_issued') return { reason: 'certificate', endDate: e.endDate || null };
  if (e.endDate && e.endDate < today && e.outcome !== 'held') return { reason: 'end-date', endDate: e.endDate };
  return null;
}

/**
 * Pure: does a conversion out of the internship mean this person is still engaged, although the term
 * the completion engine knows about has ended?
 *
 * An intern who graduates into a new role on /admin/hr/promotions keeps the same employee record, and
 * the completion engine keeps measuring the INTERNSHIP term on it: its end date comes from the original
 * offer's duration, and its certificate is the internship's. Without this, every graduate dropped off
 * their new lead's list the day the internship ended, and stayed off it.
 *
 * `conv` is the LATEST applied change that set an employment type. In order:
 *   - 'Intern' (a further term) or anything unknown converts nothing: the ended term stands.
 *   - An end no later than the day of the conversion belongs to the internship before it: still engaged.
 *   - After the conversion, an OPEN-ENDED role (Full-time, Part-time) has no end of its own, so a later
 *     end computed from the old offer is still the internship's: still engaged. Only an end date HR set
 *     by hand ('override') after the conversion means the person is leaving.
 *   - A Contract carries its own end date (startNewTerm), and when that passes the person has left.
 */
export function conversionKeepsEngaged(
  conv: { type?: string | null; appliedOn?: string | null } | null | undefined,
  ended: EndedEngagement | null | undefined,
): boolean {
  if (!conv || !ended) return false;
  const type = String(conv.type ?? '').trim().toLowerCase();
  const openEnded = type === 'full-time' || type === 'part-time';
  if (!openEnded && type !== 'contract') return false;
  const on = String(conv.appliedOn ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return false;
  const end = String(ended.endDate ?? '').trim();
  if (!end || end <= on) return true;
  return openEnded && ended.source !== 'override';
}

/**
 * Every open record whose engagement has ended. `ok: false` when it could not be worked out (the
 * completion table is not on this database, or the read failed): callers then hide nobody on these
 * grounds and say nothing, because a guess here would hide people who are still working.
 */
export async function endedEngagements(onlyEmployeeId?: string): Promise<{ ok: boolean; ended: Map<string, EndedEngagement> }> {
  const ended = new Map<string, EndedEngagement>();
  try {
    const { listEngagements } = await import('@/lib/hr/completion-engine');
    const { civilToday } = await import('@/lib/page-safety');
    const today = civilToday();
    const res = await listEngagements(onlyEmployeeId ? { employeeId: onlyEmployeeId } : {});
    if (!res.ready) return { ok: false, ended };
    for (const e of res.value) {
      const hit = engagementEnded(e, today);
      if (hit) ended.set(e.employeeId, { ...hit, source: e.endSource });
    }
    // A person converted out of the internship is still engaged: see conversionKeepsEngaged(). One
    // read for every ended record. If it does not answer, nobody is kept on these grounds, which is
    // the list exactly as it was before conversions were read.
    if (ended.size) {
      const { readConversionFacts } = await import('@/lib/auth/intern-conversion');
      const facts = await readConversionFacts(Array.from(ended.keys()));
      if (facts) {
        for (const [id, hit] of Array.from(ended.entries())) {
          if (conversionKeepsEngaged(facts.get(String(id).toLowerCase()), hit)) ended.delete(id);
        }
      }
    }
    return { ok: true, ended };
  } catch (e: any) {
    console.error('[people-under] endedEngagements', why(e));
    return { ok: false, ended };
  }
}

// -------------------------------------------------------------------------------------------------
// THE LIST
// -------------------------------------------------------------------------------------------------

export type UnderRelation = 'direct' | 'indirect' | 'department';

export interface PersonUnder {
  id: string;
  name: string;
  designation: string;
  departmentId: string;
  employmentType: string;
  relation: UnderRelation;
  /** Their recorded manager's name, for somebody further down the chain. */
  managerName: string;
}

export interface PeopleUnderView {
  ok: boolean;
  people: PersonUnder[];
  /** Open records left off because the engagement has ended (see endedEngagements). */
  endedHidden: number;
  /** Whether the Organization Graph could be read as well as the employee records. */
  graphReady: boolean;
  truncated: boolean;
  error?: string;
}

/**
 * Everybody under this viewer, closest first: their direct reports, then the rest of their chain,
 * then the departments they head. Names, titles and engagement only — no personal fields.
 */
export async function peopleUnder(
  viewerUserId: string,
  opts: { scopeDepartmentId?: string | null; limit?: number } = {},
): Promise<PeopleUnderView> {
  const viewer = String(viewerUserId || '').trim();
  const graphReady = await orgGraphReady();
  const empty: PeopleUnderView = { ok: false, people: [], endedHidden: 0, graphReady, truncated: false };
  if (!UUID_RE.test(viewer)) return { ...empty, ok: true };
  const limit = Math.max(1, Math.min(1000, Number(opts.limit) || 400));

  const run = async (narrow: boolean) => rowsOf(await db.execute(sql`
    WITH under AS (
      SELECT t.emp_id, MIN(t.depth) AS depth
        FROM (${treeCte(viewer, graphReady)} SELECT emp_id, depth FROM tree) t
       GROUP BY t.emp_id
    )
    SELECT e.id::text AS id, e.full_name, e.designation, e.department_id::text AS department_id,
           e.employment_type, u.depth,
           (SELECT m.full_name FROM hr_employees m WHERE m.user_id = e.reporting_manager_id
             ORDER BY m.is_active DESC LIMIT 1) AS manager_name
      FROM hr_employees e
      LEFT JOIN under u ON u.emp_id = e.id
     WHERE (u.emp_id IS NOT NULL OR ${headedDepartmentSql(viewer, opts.scopeDepartmentId, graphReady)})
       AND (e.user_id IS NULL OR e.user_id <> ${viewer})
       AND ${engagedSql(narrow)}
     ORDER BY COALESCE(u.depth, 99), e.full_name
     LIMIT ${limit + 1}`));

  let list: any[];
  try {
    list = await run(false);
  } catch (e: any) {
    if (!isMissingColumn(e)) {
      console.error('[people-under] peopleUnder', why(e));
      return { ...empty, error: why(e) };
    }
    try { list = await run(true); } catch (e2: any) {
      console.error('[people-under] peopleUnder (narrow)', why(e2));
      return { ...empty, error: why(e2) };
    }
  }

  const truncated = list.length > limit;
  const ended = await endedEngagements();
  const people: PersonUnder[] = [];
  let endedHidden = 0;
  for (const r of list.slice(0, limit)) {
    const id = String(r.id || '');
    if (!id) continue;
    if (ended.ok && ended.ended.has(id)) { endedHidden++; continue; }
    const depth = r.depth === null || r.depth === undefined ? null : Number(r.depth);
    people.push({
      id,
      name: String(r.full_name || '').trim() || 'Name not recorded',
      designation: String(r.designation || '').trim(),
      departmentId: String(r.department_id || '').trim(),
      employmentType: String(r.employment_type || '').trim(),
      relation: depth === 1 ? 'direct' : depth !== null ? 'indirect' : 'department',
      managerName: String(r.manager_name || '').trim(),
    });
  }
  return { ok: true, people, endedHidden, graphReady, truncated };
}

/**
 * How many people are under this viewer, from the records alone: one SQL count, no engagement-end
 * reading. For deciding whether somebody gets the Leadership portal, where a person whose internship
 * just ended but whose record is still open counting once more changes nothing.
 */
export async function countPeopleUnder(
  viewerUserId: string,
  scopeDepartmentId?: string | null,
): Promise<{ ok: boolean; n: number }> {
  const viewer = String(viewerUserId || '').trim();
  if (!UUID_RE.test(viewer)) return { ok: true, n: 0 };
  const graphReady = await orgGraphReady();
  const run = async (narrow: boolean) => rowsOf(await db.execute(sql`
    SELECT COUNT(*)::int AS n
      FROM hr_employees e
     WHERE (e.id IN (${underViewerIdsSql(viewer, graphReady)})
            OR ${headedDepartmentSql(viewer, scopeDepartmentId, graphReady)})
       AND (e.user_id IS NULL OR e.user_id <> ${viewer})
       AND ${engagedSql(narrow)}`))[0];
  try {
    return { ok: true, n: Number((await run(false))?.n) || 0 };
  } catch (e: any) {
    if (isMissingColumn(e)) {
      try { return { ok: true, n: Number((await run(true))?.n) || 0 }; } catch (e2: any) { console.error('[people-under] count (narrow)', why(e2)); }
    } else {
      console.error('[people-under] count', why(e));
    }
    return { ok: false, n: 0 };
  }
}

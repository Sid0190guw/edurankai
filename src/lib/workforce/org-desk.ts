// src/lib/workforce/org-desk.ts — THE OPERATIONS DESK FOR WHO LEADS WHOM: its gate, its lists, and the
// two changes it hands to the console's own writer.
//
// The rule and every sentence about it are in src/lib/workforce/org-desk-rule.ts (pure). This file
// reads the facts the rule asks for and, when it allows a change, calls setDepartmentHead() or
// setReportingLine() in src/lib/org-assignment.ts, the only code that changes who reports to whom or
// who heads what. Those functions write the graph first and the column second, refuse on their own
// account as well, and write the audit row; nothing here writes either record directly.
//
// THREE RULES THIS FILE KEEPS.
//
//   1. EVERY CHANGE RUNS THE WHOLE GATE AGAIN. assignHead() and assignLine() take the signed-in user,
//      not a yes from the page, and call requireOrgDesk() before reading anything else.
//
//   2. EVERY FACT IS READ FRESH FOR THE CHANGE. The lists on the page are a view; the decision is made
//      from reads taken inside the change, so a list that is a minute old cannot carry a stale yes.
//
//   3. A FAILED READ IS SAID, NEVER SHOWN AS NOTHING. Each reader returns { ok, rows, reason }.
//
// WHAT IS READ ABOUT PEOPLE: name, employee code, title, department, who they report to, whether the
// record is an internship, whether a sign-in is linked, and whether that sign-in (or the sign-in of the
// person they report to) opens the console. The console answer only keeps a choice off the page and
// a change refused; the page never says who has it. Never an email address, pay, leave, or anything
// personal.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { holdsCapability } from '@/lib/auth/capability';
import { requireEmployee } from '@/lib/auth/workspace-access';
import { resolveIsIntern, needsConversionSignal, type InternSignals } from '@/lib/auth/intern-signals';
import { readConversions } from '@/lib/auth/intern-conversion';
import { setDepartmentHead, setReportingLine } from '@/lib/org-assignment';
import { readIsIntern, type RecordRead } from '@/lib/workforce/desk-role-grant';
import { recordIsOpen } from '@/lib/workforce/desk-role-rule';
import { orgGraphReady } from '@/lib/workforce/people-under';
import {
  ORG_NOTE_PREFIX, ORG_SURFACE, cleanReason, decideHeadChange, decideLineChange, headChangeSentence,
  lineChangeSentence, type OrgPerson,
} from '@/lib/workforce/org-desk-rule';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const logFail = (where: string, e: any) => console.error('[org-desk] ' + where + ':', reasonOf(e));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return UUID_RE.test(s) ? s.toLowerCase() : null;
};
const textOrNull = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const isTrue = (v: any) => v === true || v === 't';
/** A department id as the register spells it: a slug in one schema, a uuid in the other. */
const DEPT_RE = /^[A-Za-z0-9_-]{1,80}$/;
/** Opens the admin console, by the compiled matrix, for an account's role as read. */
const opensConsole = (role: unknown): boolean => holdsCapability({ role: String(role || ''), isActive: true }, 'admin.access');
/** The graph's rows in force right now: the same test the graph's own readers use. */
const IN_FORCE_NOW = (a: string): SQL => sql.raw(
  `${a}.status = 'active' AND ${a}.effective_from <= NOW() AND (${a}.effective_to IS NULL OR ${a}.effective_to > NOW())`,
);
/** How far down a reporting line the loop check looks. Far deeper than any team here. */
const LOOP_DEPTH = 40;

/** How many people the lists hold. The organisation is a few hundred records. */
export const ORG_LIST_LIMIT = 600;

// ---------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------

export type OrgDeskGate =
  | { ok: true; title: null; reason: null; redirect: null }
  | { ok: false; title: string; reason: string; redirect: string | null };

const refuse = (title: string, reason: string, redirect: string | null = null): OrgDeskGate =>
  ({ ok: false, title, reason, redirect });

/**
 * MAY THIS PERSON USE /portal/organization/assign? org.assign in the compiled matrix (the Operations
 * coordinator and the founder), and, when they have an employee record, that record open, unambiguous
 * and not an internship. Somebody with no employee record (the founder) is admitted on the capability,
 * as the HR desk admits. A record lookup that did not answer refuses.
 */
export async function requireOrgDesk(user: any, next: string = ORG_SURFACE): Promise<OrgDeskGate> {
  if (!user?.id) {
    return refuse('Please sign in', 'Recording who leads whom needs you signed in.',
      '/portal/login?next=' + encodeURIComponent(next));
  }
  if (!holdsCapability(user, 'org.assign')) {
    return refuse('This page is for Operations coordinators',
      'Recording department heads and reporting lines from the portal needs the Operations coordinator role, which your account does not hold. Your own reporting line is at /portal/organization. If this is part of your work, ask the owner.');
  }
  let own: Awaited<ReturnType<typeof requireEmployee>>;
  try {
    own = await requireEmployee(user, next);
  } catch (e: any) {
    logFail('requireOrgDesk', e);
    return refuse('We could not confirm your record just now',
      'This page checks your own employee record before it opens. That check did not answer. Nothing has changed; reload in a moment.');
  }
  if (own.ok) {
    if (own.workspace.isIntern) {
      return refuse('Not open to an internship',
        'Your employee record is an internship, and an internship does not assign leads. If your internship has ended and you now hold a new role, HR records the move on the promotions register with the employment type you now have (Full-time, Part-time or Contract) and a title that no longer says intern; this page opens on your next visit after it is applied.');
    }
    return { ok: true, title: null, reason: null, redirect: null };
  }
  if (own.code === 'no-employee-record') return { ok: true, title: null, reason: null, redirect: null };
  if (own.code === 'inactive') {
    return refuse('Your employee record is closed',
      'This page belongs to people currently working here. Your own record is no longer active, so it stays closed. If that is not right, ask the owner to check your record.');
  }
  if (own.code === 'not-signed-in') return refuse(own.title, own.reason, own.redirect);
  return refuse(own.title, own.reason);
}

// ---------------------------------------------------------------------------------------------
// The lists
// ---------------------------------------------------------------------------------------------

export interface OrgRead<T> {
  ok: boolean;
  rows: T[];
  reason: string | null;
  /** More rows exist than the list holds. */
  capped: boolean;
}

export interface DepartmentRow {
  id: string;
  name: string;
  headEmployeeId: string | null;
  headName: string | null;
  headDesignation: string | null;
  /** The head's sign-in opens the console: only the owner changes this headship. */
  headLocked: boolean;
  /** The reader heads it: somebody else changes this headship. */
  headIsViewer: boolean;
}

/**
 * Every department and who the graph says heads it now. Without the graph on this database, the
 * departments alone: nobody is shown as a head the graph could not have recorded.
 */
export async function readDepartmentHeads(graphReady: boolean, viewerUserId: string = ''): Promise<OrgRead<DepartmentRow>> {
  const viewer = uuidOrNull(viewerUserId);
  try {
    const rows = rowsOf(await db.execute(graphReady
      ? sql`
      SELECT d.id::text AS id, d.name,
             h.id::text AS head_employee_id, h.full_name AS head_name, h.designation AS head_designation,
             h.account_id AS head_account, h.role AS head_role
        FROM departments d
        LEFT JOIN LATERAL (
          SELECT e.id, e.full_name, e.designation, hu.id::text AS account_id, hu.role::text AS role
            FROM org_relationships r
            JOIN hr_employees e ON e.id = r.subject_employee_id
            LEFT JOIN users hu ON hu.id = e.user_id
           WHERE r.type = 'department_head' AND r.scope_type = 'department'
             AND r.scope_id = d.id::text AND ${IN_FORCE_NOW('r')}
           ORDER BY r.effective_from DESC
           LIMIT 1) h ON true
       ORDER BY d.name ASC, d.id ASC
       LIMIT 301`
      : sql`SELECT d.id::text AS id, d.name FROM departments d ORDER BY d.name ASC, d.id ASC LIMIT 301`));
    return {
      ok: true,
      reason: null,
      capped: rows.length > 300,
      rows: rows.slice(0, 300).map((r) => {
        const account = uuidOrNull(r.head_account);
        return {
          id: String(r.id),
          name: String(r.name || r.id),
          headEmployeeId: textOrNull(r.head_employee_id),
          headName: textOrNull(r.head_name),
          headDesignation: textOrNull(r.head_designation),
          headLocked: !!account && opensConsole(r.head_role),
          headIsViewer: !!viewer && account === viewer,
        };
      }),
    };
  } catch (e: any) {
    logFail('departments', e);
    return { ok: false, rows: [], reason: reasonOf(e), capped: false };
  }
}

export interface OrgPersonRow {
  employeeId: string;
  name: string;
  employeeCode: string | null;
  designation: string | null;
  departmentName: string | null;
  /** Who the graph says they report to, by name; or the older field's answer, marked as such. */
  managerName: string | null;
  managerFromOlderField: boolean;
  /** They report to the reader: somebody else changes their line. */
  managerIsViewer: boolean;
  /** They report to a console account: only the owner moves them off that line. */
  managerLocked: boolean;
  isIntern: boolean;
  /** A switched-on sign-in is linked to the record. */
  hasSignIn: boolean;
  /** That sign-in opens the admin console. */
  console: boolean;
  /** The reader's own record. */
  own: boolean;
}

/**
 * EVERY OPEN RECORD, with who they report to and what the desk needs to know to offer them in a list.
 * The intern answer is the desk's own (resolveIsIntern, with the conversion arm), read in one pass.
 */
export async function readOrgPeople(viewerUserId: string, graphReady: boolean): Promise<OrgRead<OrgPersonRow>> {
  const viewer = uuidOrNull(viewerUserId);
  // Fresh fragments for each statement: one SQL object shared between two queries has mis-bound its
  // parameters here before.
  const open = (): SQL => sql`e.is_active = true AND lower(COALESCE(e.employment_status, 'active')) <> 'inactive'`;
  const graphManager = (): SQL => (graphReady
    ? sql`LEFT JOIN LATERAL (
        SELECT m.id::text AS employee_id, m.full_name, mu.id::text AS account_id, mu.role::text AS role
          FROM org_relationships r
          JOIN hr_employees m ON m.id = r.subject_employee_id
          LEFT JOIN users mu ON mu.id = m.user_id
         WHERE r.type = 'reporting_manager' AND r.object_employee_id = e.id AND ${IN_FORCE_NOW('r')}
         ORDER BY r.effective_from DESC
         LIMIT 1) gm ON true`
    : sql`LEFT JOIN LATERAL (SELECT NULL::text AS employee_id, NULL::text AS full_name, NULL::text AS account_id, NULL::text AS role) gm ON true`);
  const full = () => sql`
    SELECT e.id::text AS employee_id, e.full_name, e.employee_code, e.designation, e.employment_type,
           e.user_id::text AS user_id, u.id::text AS account_id, u.role::text AS role, u.is_active AS account_active,
           d.name AS department_name,
           e.classification, e.classification_reviewed_at, ro.level AS seniority,
           gm.employee_id AS graph_manager_id, gm.full_name AS graph_manager,
           gm.account_id AS graph_manager_account, gm.role AS graph_manager_role,
           COALESCE(cm.full_name, cu.name) AS column_manager,
           cu.id::text AS column_manager_account, cu.role::text AS column_manager_role
      FROM hr_employees e
      LEFT JOIN users u ON u.id = e.user_id
      LEFT JOIN departments d ON d.id::text = e.department_id::text
      LEFT JOIN applications a ON a.id = e.application_id
      LEFT JOIN roles ro ON ro.id = a.role_id
      ${graphManager()}
      LEFT JOIN users cu ON cu.id = e.reporting_manager_id
      LEFT JOIN LATERAL (
        SELECT m.full_name FROM hr_employees m
         WHERE e.reporting_manager_id IS NOT NULL AND m.user_id = e.reporting_manager_id
         ORDER BY m.is_active DESC, m.id
         LIMIT 1) cm ON true
     WHERE ${open()}
     ORDER BY e.full_name ASC, e.id ASC
     LIMIT ${ORG_LIST_LIMIT + 1}`;
  // A database missing one of the optional columns (classification, roles.level, the older manager
  // field): the record's own text answers the intern question, and the graph alone the manager one.
  const narrow = () => sql`
    SELECT e.id::text AS employee_id, e.full_name, e.employee_code, e.designation, e.employment_type,
           e.user_id::text AS user_id, u.id::text AS account_id, u.role::text AS role, u.is_active AS account_active,
           d.name AS department_name,
           gm.employee_id AS graph_manager_id, gm.full_name AS graph_manager,
           gm.account_id AS graph_manager_account, gm.role AS graph_manager_role
      FROM hr_employees e
      LEFT JOIN users u ON u.id = e.user_id
      LEFT JOIN departments d ON d.id::text = e.department_id::text
      ${graphManager()}
     WHERE ${open()}
     ORDER BY e.full_name ASC, e.id ASC
     LIMIT ${ORG_LIST_LIMIT + 1}`;
  let base: any[];
  let wide = true;
  try {
    try {
      base = rowsOf(await db.execute(full()));
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      wide = false;
      base = rowsOf(await db.execute(narrow()));
    }
  } catch (e: any) {
    logFail('people', e);
    return { ok: false, rows: [], reason: reasonOf(e), capped: false };
  }
  const capped = base.length > ORG_LIST_LIMIT;
  base = base.slice(0, ORG_LIST_LIMIT);

  const signals: InternSignals[] = base.map((r) => (wide
    ? {
      classification: r.classification ?? null,
      classificationReviewedAt: r.classification_reviewed_at ?? null,
      seniority: r.seniority ?? null,
      employmentType: r.employment_type ?? null,
      designation: r.designation ?? null,
    }
    : { employmentType: r.employment_type ?? null, designation: r.designation ?? null }));
  const needing = base.filter((_, i) => needsConversionSignal(signals[i])).map((r) => String(r.employee_id));
  // One read for the whole list. Null (it failed) leaves those it was asked about interns here, which
  // only keeps them out of the lead choices: every change reads each person again.
  const conversions = needing.length ? await readConversions(needing) : null;

  const rows: OrgPersonRow[] = base.map((r, i) => {
    const id = String(r.employee_id);
    const sig = signals[i];
    if (conversions && needsConversionSignal(sig)) sig.convertedToEmploymentType = conversions.get(id) ?? null;
    const hasAccount = !!r.account_id;
    // The graph's line first, the older field's only when the graph names nobody: the precedence the
    // writer and readCurrentManager() use.
    const inGraph = !!textOrNull(r.graph_manager_id);
    const columnManager = textOrNull(r.column_manager);
    const managerAccount = uuidOrNull(inGraph ? r.graph_manager_account : r.column_manager_account);
    const managerRole = inGraph ? r.graph_manager_role : r.column_manager_role;
    return {
      employeeId: id,
      name: String(r.full_name || 'Unnamed record'),
      employeeCode: textOrNull(r.employee_code),
      designation: textOrNull(r.designation),
      departmentName: textOrNull(r.department_name),
      managerName: inGraph ? (textOrNull(r.graph_manager) || 'Unnamed record') : columnManager,
      managerFromOlderField: !inGraph && !!columnManager,
      managerIsViewer: !!viewer && managerAccount === viewer,
      managerLocked: !!managerAccount && opensConsole(managerRole),
      isIntern: resolveIsIntern(sig),
      hasSignIn: hasAccount && r.account_active === true,
      console: hasAccount && opensConsole(r.role),
      own: !!viewer && hasAccount && String(r.account_id).toLowerCase() === viewer,
    };
  });
  return { ok: true, rows, reason: null, capped };
}

// ---------------------------------------------------------------------------------------------
// Fresh reads for one change
// ---------------------------------------------------------------------------------------------

const NOBODY: OrgPerson = { found: null, open: null, isIntern: null, userId: null, accountActive: null, console: null, name: null };

/** One person, read the way every desk reads them. Never throws; a failed read is all nulls. */
export async function readOrgPerson(employeeId: string): Promise<OrgPerson> {
  let r: any;
  try {
    r = rowsOf(await db.execute(sql`
      SELECT e.full_name, e.is_active, e.employment_status, e.employment_type, e.designation,
             e.user_id::text AS user_id, u.id::text AS account_id, u.role::text AS role, u.is_active AS account_active
        FROM hr_employees e
        LEFT JOIN users u ON u.id = e.user_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`))[0];
  } catch (e: any) {
    logFail('person', e);
    return NOBODY;
  }
  if (!r) return { ...NOBODY, found: false };
  const open = recordIsOpen(r.is_active, r.employment_status);
  const rec: RecordRead = {
    found: true, open, userId: uuidOrNull(r.user_id), employmentType: textOrNull(r.employment_type),
    designation: textOrNull(r.designation), departmentId: null, fullName: textOrNull(r.full_name),
  };
  const isIntern = await readIsIntern(employeeId, rec);
  const hasAccount = !!r.account_id;
  return {
    found: true,
    open,
    isIntern,
    // An id on the record with no account behind it is no sign-in at all.
    userId: hasAccount ? uuidOrNull(r.account_id) : null,
    accountActive: hasAccount ? r.account_active === true : null,
    console: hasAccount ? opensConsole(r.role) : false,
    name: textOrNull(r.full_name),
  };
}

/**
 * WOULD MAKING `managerId` THE MANAGER OF `subjectId` CLOSE A LOOP? True when the manager already sits
 * under the subject at any depth, by either kind of line (the graph's edges, and the older column,
 * which names a manager by sign-in). Null when it could not be read: the caller refuses on null.
 */
export async function readWouldLoop(subjectId: string, managerId: string): Promise<boolean | null> {
  const run = async (withColumn: boolean) => rowsOf(await db.execute(sql`
    WITH RECURSIVE
      edges(report_id, mgr_emp, mgr_user) AS (
        SELECT r.object_employee_id, r.subject_employee_id, NULL::uuid
          FROM org_relationships r
         WHERE r.type = 'reporting_manager' AND r.object_employee_id IS NOT NULL AND ${IN_FORCE_NOW('r')}
        ${withColumn ? sql`UNION ALL
        SELECT x.id, NULL::uuid, x.reporting_manager_id
          FROM hr_employees x
         WHERE x.reporting_manager_id IS NOT NULL` : sql``}
      ),
      subject(id, user_id) AS (
        SELECT s.id, s.user_id FROM hr_employees s WHERE s.id = ${subjectId}::uuid
      ),
      tree(emp_id, depth) AS (
        SELECT ed.report_id, 1
          FROM edges ed, subject s
         WHERE ed.mgr_emp = s.id
            OR (s.user_id IS NOT NULL AND ed.mgr_user = s.user_id)
            OR ed.mgr_emp IN (SELECT o.id FROM hr_employees o WHERE s.user_id IS NOT NULL AND o.user_id = s.user_id)
        UNION
        SELECT ed.report_id, t.depth + 1
          FROM tree t
          JOIN hr_employees m ON m.id = t.emp_id
          JOIN edges ed ON ed.mgr_emp = m.id OR (m.user_id IS NOT NULL AND ed.mgr_user = m.user_id)
         WHERE t.depth < ${LOOP_DEPTH}
      )
    SELECT EXISTS (
      SELECT 1
        FROM tree t
        JOIN hr_employees x ON x.id = t.emp_id
        LEFT JOIN hr_employees mg ON mg.id = ${managerId}::uuid
       WHERE t.emp_id = ${managerId}::uuid
          OR (mg.user_id IS NOT NULL AND x.user_id = mg.user_id)
    ) AS loops`))[0];
  try {
    let r: any;
    try {
      r = await run(true);
    } catch (e: any) {
      // A database without the older column: the graph's lines alone.
      if (codeOf(e) !== '42703') throw e;
      r = await run(false);
    }
    if (!r) return null;
    return isTrue(r.loops);
  } catch (e: any) {
    logFail('loop check', e);
    return null;
  }
}

export interface CurrentManager {
  /** False: the line in force now could not be read. */
  read: boolean;
  /** The graph's manager now. Null when the graph names nobody. */
  employeeId: string | null;
  /** The manager's sign-in: the graph's manager's, or the older field's when the graph names nobody. */
  userId: string | null;
  /** That sign-in opens the admin console. False with no sign-in; null when not read. */
  console: boolean | null;
  name: string | null;
}

const NO_LINE: CurrentManager = { read: true, employeeId: null, userId: null, console: false, name: null };

/**
 * WHO DOES THIS PERSON REPORT TO NOW? The graph's manager in force now, or the older field's when the
 * graph names nobody (the precedence the writer and the lists use), with that manager's sign-in and
 * whether it opens the console, so a line that runs to the coordinator or to a console account is
 * never changed from here. Never throws; a failed read is read: false, and the change refuses on it.
 */
export async function readCurrentManager(subjectId: string): Promise<CurrentManager> {
  const run = async (withColumn: boolean) => rowsOf(await db.execute(sql`
    SELECT gm.employee_id AS graph_manager_id, gm.full_name AS graph_name, gm.account_id AS graph_account, gm.role AS graph_role,
           ${withColumn
    ? sql`COALESCE(cn.full_name, cu.name) AS column_name, cu.id::text AS column_account, cu.role::text AS column_role`
    : sql`NULL::text AS column_name, NULL::text AS column_account, NULL::text AS column_role`}
      FROM hr_employees e
      LEFT JOIN LATERAL (
        SELECT m.id::text AS employee_id, m.full_name, mu.id::text AS account_id, mu.role::text AS role
          FROM org_relationships r
          JOIN hr_employees m ON m.id = r.subject_employee_id
          LEFT JOIN users mu ON mu.id = m.user_id
         WHERE r.type = 'reporting_manager' AND r.object_employee_id = e.id AND ${IN_FORCE_NOW('r')}
         ORDER BY r.effective_from DESC
         LIMIT 1) gm ON true
      ${withColumn
    ? sql`LEFT JOIN users cu ON cu.id = e.reporting_manager_id
      LEFT JOIN LATERAL (
        SELECT m.full_name FROM hr_employees m
         WHERE e.reporting_manager_id IS NOT NULL AND m.user_id = e.reporting_manager_id
         ORDER BY m.is_active DESC, m.id
         LIMIT 1) cn ON true`
    : sql``}
     WHERE e.id = ${subjectId}::uuid
     LIMIT 1`))[0];
  let r: any;
  try {
    try {
      r = await run(true);
    } catch (e: any) {
      // A database without the older column: the graph's line alone, which is then the only one.
      if (codeOf(e) !== '42703') throw e;
      r = await run(false);
    }
  } catch (e: any) {
    logFail('current manager', e);
    return { read: false, employeeId: null, userId: null, console: null, name: null };
  }
  if (!r) return NO_LINE;
  const graphId = uuidOrNull(r.graph_manager_id);
  if (graphId) {
    const account = uuidOrNull(r.graph_account);
    return { read: true, employeeId: graphId, userId: account, console: account ? opensConsole(r.graph_role) : false, name: textOrNull(r.graph_name) };
  }
  const account = uuidOrNull(r.column_account);
  if (!account) return { ...NO_LINE, name: textOrNull(r.column_name) };
  return { read: true, employeeId: null, userId: account, console: opensConsole(r.column_role), name: textOrNull(r.column_name) };
}

// ---------------------------------------------------------------------------------------------
// The two changes
// ---------------------------------------------------------------------------------------------

export interface OrgChange {
  ok: boolean;
  message: string;
}

const GRAPH_MISSING = 'The Organization Graph is not set up on this database yet, so nothing can be recorded here. The owner presses Create module tables on /admin/setup first. Nothing was changed.';

/**
 * RECORD WHO HEADS A DEPARTMENT, or that it has no recorded head. The gate, fresh reads of the
 * department, its current head and the new one, then decideHeadChange(); only 'set' and 'clear' reach
 * setDepartmentHead(), which refuses on its own account too and writes the audit row. Never throws.
 */
export async function assignHead(input: { user: any; departmentId: unknown; headEmployeeId: unknown; reason: unknown }): Promise<OrgChange> {
  const gate = await requireOrgDesk(input.user);
  if (!gate.ok) return { ok: false, message: gate.reason };
  const actor = uuidOrNull(input.user?.id);
  if (!actor) return { ok: false, message: headChangeSentence('unknown') };
  const departmentId = String(input.departmentId ?? '').trim();
  if (!DEPT_RE.test(departmentId)) return { ok: false, message: headChangeSentence('no-department') };
  const rawHead = String(input.headEmployeeId ?? '').trim();
  const headEmployeeId = rawHead ? uuidOrNull(rawHead) : null;
  if (rawHead && !headEmployeeId) return { ok: false, message: headChangeSentence('new-not-found') };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, message: headChangeSentence('no-reason') };
  if (!(await orgGraphReady())) return { ok: false, message: GRAPH_MISSING };

  let departmentKnown: boolean | null = null;
  let departmentName = '';
  try {
    const d = rowsOf(await db.execute(sql`
      SELECT id::text AS id, name FROM departments WHERE id::text = ${departmentId} LIMIT 1`))[0];
    departmentKnown = !!d;
    departmentName = d ? String(d.name || d.id) : '';
  } catch (e: any) {
    logFail('department', e);
  }

  let currentHeadRead = true;
  let currentHeadEmployeeId: string | null = null;
  try {
    const h = rowsOf(await db.execute(sql`
      SELECT r.subject_employee_id::text AS id
        FROM org_relationships r
       WHERE r.type = 'department_head' AND r.scope_type = 'department'
         AND r.scope_id = ${departmentId} AND ${IN_FORCE_NOW('r')}
       ORDER BY r.effective_from DESC
       LIMIT 1`))[0];
    currentHeadEmployeeId = h ? uuidOrNull(h.id) : null;
  } catch (e: any) {
    logFail('current head', e);
    currentHeadRead = false;
  }
  const currentHead = currentHeadEmployeeId ? await readOrgPerson(currentHeadEmployeeId) : null;
  const newHead = headEmployeeId ? await readOrgPerson(headEmployeeId) : null;

  const decision = decideHeadChange({
    actorUserId: actor, reason, departmentKnown, currentHeadRead, currentHeadEmployeeId, currentHead,
    newHeadEmployeeId: headEmployeeId, newHead,
  });
  const names = { department: departmentName, current: currentHead?.name ?? null, head: newHead?.name ?? null };
  if (decision !== 'set' && decision !== 'clear') {
    return { ok: decision === 'same', message: headChangeSentence(decision, names) };
  }

  const res = await setDepartmentHead({
    departmentId,
    headEmployeeId: decision === 'clear' ? null : headEmployeeId,
    actorUserId: actor,
    note: ORG_NOTE_PREFIX + reason,
  });
  if (!res.ok) return { ok: false, message: res.error || 'The department head was not changed. Nothing else was changed either.' };
  const dept = departmentName || 'The department';
  if (decision === 'clear') {
    return { ok: true, message: dept + ' has no recorded head now. The change and your reason are in the audit log.' };
  }
  return {
    ok: true,
    message: (res.headName || names.head || 'They') + ' now heads ' + (departmentName || 'the department')
      + '. Their department appears on their lead page from their next visit. The change and your reason are in the audit log.',
  };
}

/**
 * RECORD WHO SOMEBODY REPORTS TO, or clear the line. The gate, fresh reads of the person, the line
 * they are on now, the new manager and the loop check, then decideLineChange(); only 'set' and 'clear'
 * reach setReportingLine(), which writes the graph and the column together, refuses on its own account
 * too, and writes the audit row.
 */
export async function assignLine(input: { user: any; employeeId: unknown; managerEmployeeId: unknown; reason: unknown }): Promise<OrgChange> {
  const gate = await requireOrgDesk(input.user);
  if (!gate.ok) return { ok: false, message: gate.reason };
  const actor = uuidOrNull(input.user?.id);
  if (!actor) return { ok: false, message: lineChangeSentence('unknown') };
  const subjectId = uuidOrNull(input.employeeId);
  if (!subjectId) return { ok: false, message: lineChangeSentence('subject-not-found') };
  const rawManager = String(input.managerEmployeeId ?? '').trim();
  const managerId = rawManager ? uuidOrNull(rawManager) : null;
  if (rawManager && !managerId) return { ok: false, message: lineChangeSentence('manager-not-found') };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, message: lineChangeSentence('no-reason') };
  if (!(await orgGraphReady())) return { ok: false, message: GRAPH_MISSING };

  const subject = await readOrgPerson(subjectId);
  const current = await readCurrentManager(subjectId);
  const newManager = managerId ? await readOrgPerson(managerId) : null;
  const loops = managerId ? await readWouldLoop(subjectId, managerId) : false;

  const decision = decideLineChange({
    actorUserId: actor, reason, subjectEmployeeId: subjectId, subject,
    currentManagerRead: current.read, currentManagerEmployeeId: current.employeeId,
    currentManagerUserId: current.userId, currentManagerConsole: current.console,
    newManagerEmployeeId: managerId, newManager, loops,
  });
  const names = { subject: subject.name, manager: newManager?.name ?? null, current: current.name };
  if (decision !== 'set' && decision !== 'clear') {
    return { ok: decision === 'same', message: lineChangeSentence(decision, names) };
  }

  const res = await setReportingLine({
    employeeId: subjectId,
    managerEmployeeId: decision === 'clear' ? null : managerId,
    actorUserId: actor,
    note: ORG_NOTE_PREFIX + reason,
  });
  if (!res.ok) return { ok: false, message: res.error || 'The reporting line was not changed. Nothing else was changed either.' };
  const who = subject.name || 'They';
  if (decision === 'clear') {
    return { ok: true, message: who + ' has no recorded reporting manager now. The change and your reason are in the audit log.' };
  }
  return {
    ok: true,
    message: who + ' now reports to ' + (res.managerName || names.manager || 'the person chosen')
      + '. The line is in force now, and the change and your reason are in the audit log.',
  };
}

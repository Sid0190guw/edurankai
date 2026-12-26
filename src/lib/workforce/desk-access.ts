// src/lib/workforce/desk-access.ts — THE HR LEAD'S DESK-ACCESS PAGE: its gate, its two lists, and the
// two changes it can make.
//
// The rule and every sentence about it are in src/lib/workforce/desk-access-rule.ts (pure). This file
// reads the facts the rule asks for and makes the one change it allows; /portal/hr/access is the page.
//
// FOUR RULES THIS FILE KEEPS.
//
//   1. EVERY WRITE RUNS THE WHOLE GATE AGAIN. giveDeskRole() and takeBackDeskRole() take the signed-in
//      user, not a yes from the page, and call requireDeskAccess() before reading anything else. A page
//      that forgot its own check would still change nothing.
//
//   2. THE ROLE, THE REGISTER ROW AND THE AUDIT ROW ARE ONE STATEMENT. A grant with no trail, or a trail
//      for a grant that did not happen, cannot exist: the database applies all three or none.
//
//   3. EVERY CONDITION THAT CAN CHANGE UNDERNEATH THE DECISION IS ASKED AGAIN INSIDE THE WRITE: the role
//      still reads `applicant`, the account is on, no grant is open, and the record is still open, still
//      linked to that account and still in one of the two departments. A role edited a moment ago on
//      /admin/users is never overwritten.
//
//   4. A FAILED READ IS SAID, NEVER SHOWN AS NOTHING. "Nobody holds the desk" printed because a query
//      failed is the defect class this project has shipped most often.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { holdsCapability } from '@/lib/auth/capability';
import { resolveIsIntern, needsConversionSignal, type InternSignals } from '@/lib/auth/intern-signals';
import { readConversions } from '@/lib/auth/intern-conversion';
import { requireHrDesk } from '@/lib/workforce/hr-desk';
import { DESK_ROLE, PERSON_ROLE, type GrantRecordState } from '@/lib/workforce/desk-role-rule';
import {
  ACCESS_SURFACE, LEAD_GRANT_DEPARTMENTS, LEAD_ROLE, LEAD_SOURCE, REASON_MIN, cleanReason, decideLeadGrant,
  decideLeadTakeBack, leadGrantSentence, leadTakeBackSentence, type HolderSource,
} from '@/lib/workforce/desk-access-rule';
import {
  notInstalled, readAccount, readGrantRecord, readIsIntern, readRecord, type AccountRead,
} from '@/lib/workforce/desk-role-grant';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const logFail = (where: string, e: any) => console.error('[desk-access] ' + where + ':', reasonOf(e));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return UUID_RE.test(s) ? s.toLowerCase() : null;
};
const textOrNull = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/** The two departments as bound parameters, for an IN list. Never a JS array handed to the driver. */
const scopeList = (): SQL => sql.join(LEAD_GRANT_DEPARTMENTS.map((d) => sql`${d}`), sql`, `);
const idList = (ids: readonly string[]): SQL => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/** How many rows either list shows. The HR team and the executive office are a few dozen people. */
export const ACCESS_LIST_LIMIT = 200;

// ---------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------

export type DeskAccessGate =
  | { ok: true; decidesLeave: boolean; title: null; reason: null; redirect: null }
  | { ok: false; decidesLeave: false; title: string; reason: string; redirect: string | null };

/**
 * MAY THIS PERSON USE /portal/hr/access? The HR desk's own gate first (signed in, employee.manage, and
 * an own record that is open, unambiguous and not an internship), then hr_desk.grant in the compiled
 * matrix: the HR lead and the founder, nobody else.
 */
export async function requireDeskAccess(user: any, next: string = ACCESS_SURFACE): Promise<DeskAccessGate> {
  const desk = await requireHrDesk(user, next);
  if (!desk.ok) return { ok: false, decidesLeave: false, title: desk.title, reason: desk.reason, redirect: desk.redirect };
  if (!holdsCapability(user, 'hr_desk.grant')) {
    return {
      ok: false,
      decidesLeave: false,
      title: 'Desk access is for the HR lead',
      reason: 'Giving and taking back the HR desk needs the HR lead role, which your account does not hold. The rest of the HR desk is open to you as before. If this is part of your work, ask the owner.',
      redirect: null,
    };
  }
  return { ok: true, decidesLeave: desk.decidesLeave, title: null, reason: null, redirect: null };
}

/**
 * Was this form sent from another site? Browsers name the origin of every request in Sec-Fetch-Site.
 * The session cookie is SameSite=Lax already, so a cross-site POST arrives signed out; this refuses
 * it by name as well, because the form it would forge changes somebody's access. A request without the
 * header (an older browser) is left to the cookie rule.
 */
export function crossSitePost(request: Request): boolean {
  const site = String(request.headers.get('sec-fetch-site') || '').trim().toLowerCase();
  return site !== '' && site !== 'same-origin' && site !== 'none';
}

// ---------------------------------------------------------------------------------------------
// Reads. Each returns { ok, rows, reason } and never throws.
// ---------------------------------------------------------------------------------------------

export interface AccessRead<T> {
  ok: boolean;
  rows: T[];
  /** Why the read failed, in the database's words. Null when it worked. */
  reason: string | null;
  /** The grant register exists. False: nothing can be given or taken back until it does. */
  installed: boolean;
  /** More rows exist than the list shows. */
  capped: boolean;
}

export interface DeskHolder {
  userId: string;
  name: string;
  designation: string | null;
  departmentName: string | null;
  /** 'hr_staff' or 'hr_lead'. */
  role: string;
  /** The record the open grant is on: what a take-back ends. Null when the desk was set by hand. */
  grantEmployeeId: string | null;
  source: HolderSource;
  /** The lead's reason, for a desk a lead gave. */
  reason: string | null;
  grantedOn: string | null;
  grantedByName: string | null;
  /** The signed-in lead's own account. */
  own: boolean;
  /** A desk this page may take back: a register row, the HR staff role, not the reader's own. */
  mayTakeBack: boolean;
}

/**
 * EVERYBODY WHO HOLDS THE HR DESK NOW, and how they came to hold it. Names, titles and departments
 * only: never an email address, never anything from the record beyond its title.
 */
export async function readDeskHolders(actorUserId: string): Promise<AccessRead<DeskHolder>> {
  const out: AccessRead<DeskHolder> = { ok: true, rows: [], reason: null, installed: true, capped: false };
  const actor = uuidOrNull(actorUserId);
  let base: any[];
  try {
    // users.role is compared as text so a database without the hr_lead label yet still answers.
    base = rowsOf(await db.execute(sql`
      SELECT u.id::text AS user_id, u.name AS account_name, u.role::text AS role,
             e.full_name, e.designation, d.name AS department_name
        FROM users u
        LEFT JOIN LATERAL (
          SELECT he.full_name, he.designation, he.department_id
            FROM hr_employees he
           WHERE he.user_id = u.id
           ORDER BY he.is_active DESC, he.id
           LIMIT 1) e ON true
        LEFT JOIN departments d ON d.id::text = e.department_id::text
       WHERE u.role::text IN (${DESK_ROLE}, ${LEAD_ROLE})
       ORDER BY lower(COALESCE(e.full_name, u.name, '')), u.id
       LIMIT ${ACCESS_LIST_LIMIT + 1}`));
  } catch (e: any) {
    logFail('holders', e);
    return { ...out, ok: false, reason: reasonOf(e) };
  }
  out.capped = base.length > ACCESS_LIST_LIMIT;
  base = base.slice(0, ACCESS_LIST_LIMIT);

  // The open grant of each holder, when the register exists. A register made before grant_source
  // existed (42703) holds only automatic grants.
  const grants = new Map<string, any>();
  const ids = base.map((r) => uuidOrNull(r.user_id)).filter((v): v is string => !!v);
  if (ids.length) {
    const read = async (withSource: boolean) => rowsOf(await db.execute(withSource
      ? sql`SELECT g.user_id::text AS user_id, g.employee_id::text AS employee_id, g.grant_source, g.grant_reason,
                   to_char(g.granted_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS granted_on,
                   gb.name AS granted_by_name
              FROM hr_desk_role_grants g
              LEFT JOIN users gb ON gb.id = g.granted_by
             WHERE g.revoked_at IS NULL AND g.user_id IN (${idList(ids)})`
      : sql`SELECT g.user_id::text AS user_id, g.employee_id::text AS employee_id,
                   to_char(g.granted_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS granted_on,
                   gb.name AS granted_by_name
              FROM hr_desk_role_grants g
              LEFT JOIN users gb ON gb.id = g.granted_by
             WHERE g.revoked_at IS NULL AND g.user_id IN (${idList(ids)})`));
    try {
      let rows: any[];
      try {
        rows = await read(true);
      } catch (e: any) {
        if (codeOf(e) !== '42703') throw e;
        rows = await read(false);
      }
      for (const g of rows) grants.set(String(g.user_id), g);
    } catch (e: any) {
      if (notInstalled(e)) {
        out.installed = false;
      } else {
        logFail('holder grants', e);
        return { ...out, ok: false, reason: reasonOf(e), rows: [] };
      }
    }
  }

  out.rows = base.map((r) => {
    const userId = String(r.user_id);
    const g = grants.get(userId);
    const source: HolderSource = g ? (String(g.grant_source || '') === LEAD_SOURCE ? 'lead' : 'onboarding') : 'by-hand';
    const role = String(r.role || '').trim().toLowerCase();
    const own = !!actor && userId.toLowerCase() === actor;
    return {
      userId,
      name: String(r.full_name || r.account_name || 'Unnamed account'),
      designation: textOrNull(r.designation),
      departmentName: textOrNull(r.department_name),
      role,
      grantEmployeeId: g ? uuidOrNull(g.employee_id) : null,
      source,
      reason: g ? textOrNull(g.grant_reason) : null,
      grantedOn: g ? textOrNull(g.granted_on) : null,
      grantedByName: g ? textOrNull(g.granted_by_name) : null,
      own,
      mayTakeBack: out.installed && !!g && role === DESK_ROLE && !own && !!uuidOrNull(g.employee_id),
    };
  });
  return out;
}

export interface GrantCandidate {
  employeeId: string;
  name: string;
  designation: string | null;
  departmentName: string | null;
  /** An internship by the desk's own rule. The page lists them, and gives them nothing. */
  isIntern: boolean;
  /** The signed-in lead's own record. */
  own: boolean;
}

/**
 * WHO THE DESK MAY BE GIVEN TO: open records in People & Talent or the Founder's & Executive Office
 * whose sign-in holds the applicant role and is switched on. The intern answer is the desk's own
 * (resolveIsIntern, with the conversion arm), read in one pass for the whole list.
 *
 * The list is a view. The give button runs every check again, from fresh reads, before it writes.
 */
export async function readGrantCandidates(actorUserId: string): Promise<AccessRead<GrantCandidate>> {
  const out: AccessRead<GrantCandidate> = { ok: true, rows: [], reason: null, installed: true, capped: false };
  const actor = uuidOrNull(actorUserId);
  // A fresh fragment for each statement: one SQL object shared between two queries has mis-bound
  // its parameters here before.
  const where = (): SQL => sql`
       WHERE e.is_active = true
         AND lower(COALESCE(e.employment_status, 'active')) <> 'inactive'
         AND lower(trim(e.department_id::text)) IN (${scopeList()})
         AND u.role::text = ${PERSON_ROLE}
         AND u.is_active = true`;
  const read = async (withSignals: boolean) => rowsOf(await db.execute(withSignals
    ? sql`
      SELECT e.id::text AS employee_id, e.full_name, e.designation, e.employment_type,
             d.name AS department_name, u.id::text AS user_id,
             e.classification, e.classification_reviewed_at, ro.level AS seniority
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id::text = e.department_id::text
        LEFT JOIN applications a ON a.id = e.application_id
        LEFT JOIN roles ro ON ro.id = a.role_id
      ${where()}
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${ACCESS_LIST_LIMIT + 1}`
    : sql`
      SELECT e.id::text AS employee_id, e.full_name, e.designation, e.employment_type,
             d.name AS department_name, u.id::text AS user_id
        FROM hr_employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id::text = e.department_id::text
      ${where()}
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${ACCESS_LIST_LIMIT + 1}`));
  let base: any[];
  let withSignals = true;
  try {
    try {
      base = await read(true);
    } catch (e: any) {
      // A database without the classification column, or roles.level: answered from the record's own
      // text, the way readIsIntern() answers it.
      if (codeOf(e) !== '42703') throw e;
      withSignals = false;
      base = await read(false);
    }
  } catch (e: any) {
    logFail('candidates', e);
    return { ...out, ok: false, reason: reasonOf(e) };
  }
  out.capped = base.length > ACCESS_LIST_LIMIT;
  base = base.slice(0, ACCESS_LIST_LIMIT);

  const signalsOf = (r: any): InternSignals => (withSignals
    ? {
      classification: r.classification ?? null,
      classificationReviewedAt: r.classification_reviewed_at ?? null,
      seniority: r.seniority ?? null,
      employmentType: r.employment_type ?? null,
      designation: r.designation ?? null,
    }
    : { employmentType: r.employment_type ?? null, designation: r.designation ?? null });
  const signals = base.map(signalsOf);
  const needing = base.filter((_, i) => needsConversionSignal(signals[i])).map((r) => String(r.employee_id));
  // One read for the whole list. Null (it failed) leaves everybody it was asked about an intern here,
  // which only hides a button: the give button reads each person again.
  const conversions = needing.length ? await readConversions(needing) : null;

  out.rows = base.map((r, i) => {
    const id = String(r.employee_id);
    const sig = signals[i];
    if (conversions && needsConversionSignal(sig)) sig.convertedToEmploymentType = conversions.get(id) ?? null;
    const userId = String(r.user_id || '').toLowerCase();
    return {
      employeeId: id,
      name: String(r.full_name || 'Unnamed record'),
      designation: textOrNull(r.designation),
      departmentName: textOrNull(r.department_name),
      isIntern: resolveIsIntern(sig),
      own: !!actor && userId === actor,
    };
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// The two changes
// ---------------------------------------------------------------------------------------------

export interface AccessChange {
  ok: boolean;
  message: string;
}

const REASON_NEEDED = 'Write why, in at least ' + REASON_MIN + ' characters. The reason is kept with the change, and the owner reads it. Nothing was changed.';

/**
 * GIVE THE HR DESK. The gate, then fresh reads of the record, its intern answer, its account and the
 * register, then decideLeadGrant(); only 'grant' writes. Never throws.
 */
export async function giveDeskRole(input: { user: any; employeeId: unknown; reason: unknown }): Promise<AccessChange> {
  const gate = await requireDeskAccess(input.user);
  if (!gate.ok) return { ok: false, message: gate.reason };
  const actor = uuidOrNull(input.user?.id);
  const employeeId = uuidOrNull(input.employeeId);
  if (!actor) return { ok: false, message: leadGrantSentence('unknown') };
  if (!employeeId) return { ok: false, message: leadGrantSentence('no-record') };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, message: REASON_NEEDED };

  const rec = await readRecord(employeeId);
  const inScope = rec.found === true && rec.open === true;
  const isIntern = inScope ? await readIsIntern(employeeId, rec) : null;
  const account: AccountRead = rec.userId ? await readAccount(rec.userId) : { exists: false, role: null, active: null };
  const grantRecord: GrantRecordState = rec.userId && account.exists ? await readGrantRecord(rec.userId) : 'none';
  const decision = decideLeadGrant({
    actorUserId: actor,
    recordFound: rec.found,
    recordOpen: rec.open,
    departmentId: rec.departmentId,
    isIntern,
    accountId: rec.userId,
    accountExists: account.exists,
    accountRole: account.role,
    accountActive: account.active,
    grantRecord,
  });
  const name = rec.fullName;
  if (decision !== 'grant') {
    return { ok: decision === 'already', message: leadGrantSentence(decision, { name, role: account.role }) };
  }

  const accountId = rec.userId as string;
  try {
    const r = rowsOf(await db.execute(sql`
      WITH flipped AS (
        UPDATE users SET role = 'hr_staff', updated_at = NOW()
         WHERE id = ${accountId}::uuid
           AND role = 'applicant'
           AND is_active = true
           AND NOT EXISTS (
             SELECT 1 FROM hr_desk_role_grants g
              WHERE g.user_id = ${accountId}::uuid AND g.revoked_at IS NULL)
           AND EXISTS (
             SELECT 1 FROM hr_employees e
              WHERE e.id = ${employeeId}::uuid
                AND e.user_id = ${accountId}::uuid
                AND e.is_active = true
                AND lower(COALESCE(e.employment_status, 'active')) <> 'inactive'
                AND lower(trim(e.department_id::text)) IN (${scopeList()}))
        RETURNING id
      ), granted AS (
        INSERT INTO hr_desk_role_grants (user_id, employee_id, granted_by, grant_surface, grant_source, grant_reason)
        SELECT id, ${employeeId}::uuid, ${actor}::uuid, ${ACCESS_SURFACE}, ${LEAD_SOURCE}, ${reason} FROM flipped
        RETURNING id, user_id
      ), audited AS (
        INSERT INTO audit_log (user_id, action, entity, entity_id, diff)
        SELECT ${actor}::uuid, 'user.role_change', 'user', granted.user_id::text,
               jsonb_build_object(
                 'role', 'hr_staff', 'from', 'applicant', 'by', 'hr-lead',
                 'employeeId', ${employeeId}::text, 'grantId', granted.id::text,
                 'surface', ${ACCESS_SURFACE}::text, 'reason', ${reason}::text,
                 'rule', 'open record; People & Talent or the Founder''s & Executive Office; not an internship')
          FROM granted
        RETURNING id
      )
      SELECT (SELECT id::text FROM granted LIMIT 1) AS grant_id,
             (SELECT COUNT(*) FROM audited)::int AS audited`));
    const grantId = r[0]?.grant_id ? String(r[0].grant_id) : null;
    if (!grantId) {
      return { ok: false, message: (name || 'This person') + '\u2019s account or record changed while this was being decided, so nothing was changed. Reload and look again.' };
    }
    return {
      ok: true,
      message: (name || 'This person') + ' now has the HR desk. It opens at /portal/hr on their next page, and it is taken back automatically if their record closes, leaves these two departments or becomes an internship.',
    };
  } catch (e: any) {
    if (notInstalled(e) || codeOf(e) === '42703') return { ok: false, message: leadGrantSentence('not-installed') };
    logFail('give', e);
    return { ok: false, message: 'The HR desk could not be given: ' + reasonOf(e) + '. Nothing was changed.' };
  }
}

/**
 * TAKE THE HR DESK BACK. Only a desk the register gave, only while the account still holds exactly
 * `hr_staff`, never the reader's own. The register row ends with the lead's reason and this page's
 * name on it, so the next onboarding completion does not give it again (desk-role-rule.ts
 * 'taken-back-on-desk'). Never throws.
 */
export async function takeBackDeskRole(input: { user: any; employeeId: unknown; reason: unknown }): Promise<AccessChange> {
  const gate = await requireDeskAccess(input.user);
  if (!gate.ok) return { ok: false, message: gate.reason };
  const actor = uuidOrNull(input.user?.id);
  const employeeId = uuidOrNull(input.employeeId);
  if (!actor || !employeeId) return { ok: false, message: leadTakeBackSentence('unknown') };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, message: REASON_NEEDED };

  let installed = true;
  let grantFound: boolean | null = null;
  let grantUserId: string | null = null;
  let name: string | null = null;
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT g.user_id::text AS user_id, e.full_name
        FROM hr_desk_role_grants g
        LEFT JOIN hr_employees e ON e.id = g.employee_id
       WHERE g.employee_id = ${employeeId}::uuid AND g.revoked_at IS NULL
       LIMIT 1`));
    grantFound = r.length > 0;
    grantUserId = r.length ? uuidOrNull(r[0].user_id) : null;
    name = r.length ? textOrNull(r[0].full_name) : null;
  } catch (e: any) {
    if (notInstalled(e)) installed = false;
    else logFail('take-back read', e);
  }
  const account: AccountRead = grantUserId ? await readAccount(grantUserId) : { exists: null, role: null, active: null };
  const decision = decideLeadTakeBack({ actorUserId: actor, installed, grantFound, grantUserId, accountRole: account.role });
  if (decision !== 'take-back') return { ok: false, message: leadTakeBackSentence(decision, { name, role: account.role }) };

  const stored = 'Taken back on the HR desk: ' + reason;
  try {
    const r = rowsOf(await db.execute(sql`
      WITH ended AS (
        UPDATE hr_desk_role_grants
           SET revoked_at = NOW(), revoked_by = ${actor}::uuid, revoke_reason = ${stored},
               revoke_surface = ${ACCESS_SURFACE}
         WHERE employee_id = ${employeeId}::uuid
           AND user_id = ${grantUserId}::uuid
           AND revoked_at IS NULL
        RETURNING user_id
      ), returned AS (
        UPDATE users u SET role = 'applicant', updated_at = NOW()
          FROM ended
         WHERE u.id = ended.user_id
           AND u.role::text = 'hr_staff'
           AND NOT EXISTS (
             SELECT 1 FROM hr_desk_role_grants o
              WHERE o.user_id = ended.user_id AND o.revoked_at IS NULL AND o.employee_id <> ${employeeId}::uuid)
        RETURNING u.id
      ), audited AS (
        INSERT INTO audit_log (user_id, action, entity, entity_id, diff)
        SELECT ${actor}::uuid,
               CASE WHEN EXISTS (SELECT 1 FROM returned) THEN 'user.role_change' ELSE 'hr.desk_grant.ended' END,
               'user', ended.user_id::text,
               jsonb_build_object(
                 'role', CASE WHEN EXISTS (SELECT 1 FROM returned) THEN 'applicant' END,
                 'from', 'hr_staff', 'by', 'hr-lead', 'employeeId', ${employeeId}::text,
                 'surface', ${ACCESS_SURFACE}::text, 'reason', ${reason}::text,
                 'roleMoved', EXISTS (SELECT 1 FROM returned))
          FROM ended
        RETURNING id
      )
      SELECT (SELECT COUNT(*) FROM ended)::int AS ended,
             (SELECT COUNT(*) FROM returned)::int AS returned,
             (SELECT COUNT(*) FROM audited)::int AS audited`))[0] || {};
    const ended = Number(r.ended || 0);
    const returned = Number(r.returned || 0);
    const who = name || 'This person';
    if (!ended) return { ok: false, message: who + '\u2019s desk changed while this was being decided, so nothing was changed. Reload and look again.' };
    if (!returned) {
      return { ok: true, message: 'The register entry for ' + who + ' has ended. Their account role was left as it is: another open record of theirs still carries the desk, or it no longer reads HR staff.' };
    }
    return { ok: true, message: who + '\u2019s HR desk is taken back. Their account is on the applicant role again from their next page.' };
  } catch (e: any) {
    if (notInstalled(e) || codeOf(e) === '42703') return { ok: false, message: leadTakeBackSentence('not-installed') };
    logFail('take back', e);
    return { ok: false, message: 'The HR desk could not be taken back: ' + reasonOf(e) + '. Nothing was changed.' };
  }
}


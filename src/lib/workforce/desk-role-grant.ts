// src/lib/workforce/desk-role-grant.ts — THE HR DESK ROLE, GIVEN WHEN ONBOARDING FINISHES AND TAKEN
// BACK WHEN THE RECORD STOPS QUALIFYING.
//
// The rule and every sentence about it are in src/lib/workforce/desk-role-rule.ts (pure). This file
// reads the facts the rule asks for and makes the one change it allows.
//
// EVERY GRANT IS RECORDED in hr_desk_role_grants, and only a recorded grant is ever taken back. A role
// the owner gave by hand on /admin/users has no row here, so nothing in this file can remove it.
//
// ONE STATEMENT PER CHANGE. The role and the grant row move together in one data-modifying statement,
// so a database without the table (42P01) or without the hr_staff label (22P02) changes nothing at all
// rather than half of it. Both arrive from the "Create module tables" button: modules `hr-staff-role`
// and `hr-desk-grants`.
//
// TAKEN BACK by recheckDeskGrant(), which every path that closes a record or changes its department or
// engagement calls after its own write (a test lists those paths), and by sweepDeskGrants(), which the
// daily engagement-completion run calls as the net under all of them. The role goes back to
// `applicant` only while it still reads `hr_staff`: if somebody has since given the account another
// role by hand, that role stays.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { operatorRun } from '@/lib/schema-bootstrap';
import { resolveIsIntern, needsConversionSignal, type InternSignals } from '@/lib/auth/intern-signals';
import { readConversion } from '@/lib/auth/intern-conversion';
import {
  BY_HAND_SURFACE, DESK_ROLE, PERSON_ROLE, RECHECK_REASON, decideDeskGrant, recheckVerdict, recordIsOpen,
  type DeskGrantOutcome, type DeskGrantResult, type DeskRecheckVerdict, type GrantRecordState, type DeskGrantSource,
} from '@/lib/workforce/desk-role-rule';
import { ACCESS_SURFACE, LEAD_SOURCE, inLeadGrantScope } from '@/lib/workforce/desk-access-rule';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const logFail = (where: string, e: any) => console.error('[desk-role-grant] ' + where + ':', reasonOf(e));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return UUID_RE.test(s) ? s.toLowerCase() : null;
};

/**
 * Is this the database saying it is not set up for grants yet, rather than that something broke?
 * 42P01: the grant table does not exist. 22P02 naming user_role: the hr_staff label does not exist.
 */
export function notInstalled(e: any): boolean {
  const code = codeOf(e);
  return code === '42P01' || (code === '22P02' && /user_role/i.test(reasonOf(e)));
}

export const DESK_GRANT_DDL: readonly string[] = Object.freeze([
  `CREATE TABLE IF NOT EXISTS hr_desk_role_grants (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        uuid NOT NULL,
    employee_id    uuid NOT NULL,
    granted_at     timestamptz NOT NULL DEFAULT NOW(),
    granted_by     uuid,
    grant_surface  text,
    revoked_at     timestamptz,
    revoked_by     uuid,
    revoke_reason  text
  )`,
  // One open grant per record: the same completion pressed twice cannot record two.
  `CREATE UNIQUE INDEX IF NOT EXISTS hr_desk_role_grants_open_record
     ON hr_desk_role_grants (employee_id) WHERE revoked_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS hr_desk_role_grants_open_user
     ON hr_desk_role_grants (user_id) WHERE revoked_at IS NULL`,
  // WHERE A GRANT CAME FROM, and the lead's own words for it (/portal/hr/access, 2026-12-26). Additive
  // and defaulted, so every row written before reads as the automatic grant it was. revoke_surface
  // says which screen ended a grant, so a take-back on the desk is not undone by the next onboarding
  // completion (desk-role-rule.ts 'taken-back-on-desk'), and a grant that ended after the owner moved
  // the role by hand keeps that decision (BY_HAND_SURFACE, 'taken-back-by-hand').
  `ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS grant_source text NOT NULL DEFAULT 'onboarding'`,
  `ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS grant_reason text`,
  `ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS revoke_surface text`,
]);

let _schema: Promise<void> | null = null;

/**
 * The grant register. Run by the "Create module tables" button (module `hr-desk-grants`); production
 * runs no DDL on a visitor's request. Clears its memo on failure so the next press tries again.
 */
export function ensureDeskGrantSchema(): Promise<void> {
  if (_schema && !operatorRun()) return _schema;
  _schema = (async () => {
    try {
      for (const stmt of DESK_GRANT_DDL) await db.execute(sql.raw(stmt));
    } catch (e: any) {
      _schema = null;
      logFail('ensureDeskGrantSchema', e);
      throw e;
    }
  })();
  return _schema;
}

// ---------------------------------------------------------------------------------------------
// Reads. Each answers null (or 'unreadable') when the database did not, and never throws.
// ---------------------------------------------------------------------------------------------

export interface RecordRead {
  found: boolean | null;
  open: boolean | null;
  userId: string | null;
  employmentType: string | null;
  designation: string | null;
  /** hr_employees.department_id, as text. */
  departmentId: string | null;
  fullName: string | null;
}

export async function readRecord(employeeId: string): Promise<RecordRead> {
  const none: RecordRead = { found: null, open: null, userId: null, employmentType: null, designation: null, departmentId: null, fullName: null };
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT is_active, employment_status, user_id::text AS user_id, employment_type, designation,
             department_id::text AS department_id, full_name
        FROM hr_employees
       WHERE id = ${employeeId}::uuid
       LIMIT 1`))[0];
    if (!r) return { ...none, found: false, open: false };
    return {
      found: true,
      open: recordIsOpen(r.is_active, r.employment_status),
      userId: uuidOrNull(r.user_id),
      employmentType: r.employment_type ? String(r.employment_type) : null,
      designation: r.designation ? String(r.designation) : null,
      departmentId: r.department_id ? String(r.department_id) : null,
      fullName: r.full_name ? String(r.full_name) : null,
    };
  } catch (e: any) {
    logFail('record', e);
    return none;
  }
}

/**
 * Is this record an internship? The same signals, in the same order, as the workspace gate that the
 * desk refuses interns on. A column this database never had (42703) is answered the way that gate
 * answers it, from the record's own text; any other failure is no answer at all, because this read
 * decides whether access is GIVEN.
 */
export async function readIsIntern(employeeId: string, rec: RecordRead): Promise<boolean | null> {
  const own = { employmentType: rec.employmentType, designation: rec.designation };
  try {
    const sig = rowsOf(await db.execute(sql`
      SELECT e.classification, e.classification_reviewed_at, ro.level AS seniority
        FROM hr_employees e
        LEFT JOIN applications a ON a.id = e.application_id
        LEFT JOIN roles ro ON ro.id = a.role_id
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`))[0];
    const signals: InternSignals = {
      classification: sig?.classification ?? null,
      classificationReviewedAt: sig?.classification_reviewed_at ?? null,
      seniority: sig?.seniority ?? null,
      ...own,
    };
    // The same conversion arm the workspace gate reads (resolveIsIntern arm 2), so the desk role is
    // given and kept on the same answer the desk itself opens on. Null on any failure: still an intern.
    if (needsConversionSignal(signals)) signals.convertedToEmploymentType = await readConversion(employeeId);
    return resolveIsIntern(signals);
  } catch (e: any) {
    if (codeOf(e) === '42703') return resolveIsIntern(own);
    logFail('intern signals', e);
    return null;
  }
}

/** People & Talent, by the rule the workbench opens on. Null when it could not be read. */
async function readInHrDepartment(employeeId: string): Promise<boolean | null> {
  try {
    const { featuresOpenedBy } = await import('@/lib/workforce/hr-workbench-gate');
    const opened = await featuresOpenedBy(employeeId);
    return opened ? opened.hrWorkbench : null;
  } catch (e: any) {
    logFail('department', e);
    return null;
  }
}

export interface AccountRead {
  /** False: the record names an account id that has no account behind it. */
  exists: boolean | null;
  role: string | null;
  active: boolean | null;
}

export async function readAccount(userId: string): Promise<AccountRead> {
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT role::text AS role, is_active FROM users WHERE id = ${userId}::uuid LIMIT 1`))[0];
    if (!r) return { exists: false, role: null, active: null };
    return { exists: true, role: String(r.role || ''), active: r.is_active === true };
  } catch (e: any) {
    logFail('account', e);
    return { exists: null, role: null, active: null };
  }
}

export async function readGrantRecord(userId: string): Promise<GrantRecordState> {
  const isTrue = (v: any) => v === true || v === 't';
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT EXISTS (
               SELECT 1 FROM hr_desk_role_grants WHERE user_id = ${userId}::uuid AND revoked_at IS NULL
             ) AS open,
             (SELECT g.revoke_surface FROM hr_desk_role_grants g
               WHERE g.user_id = ${userId}::uuid
               ORDER BY g.granted_at DESC LIMIT 1) AS last_revoke_surface`))[0];
    if (r && isTrue(r.open)) return 'open';
    const last = String(r?.last_revoke_surface || '');
    if (last === ACCESS_SURFACE) return 'taken-back-on-desk';
    if (last === BY_HAND_SURFACE) return 'taken-back-by-hand';
    return 'none';
  } catch (e: any) {
    // A register made before revoke_surface existed: asked the way it always was. Nothing on it can
    // have been taken back on the desk, which did not exist yet.
    if (codeOf(e) === '42703') {
      try {
        const r = rowsOf(await db.execute(sql`
          SELECT EXISTS (
            SELECT 1 FROM hr_desk_role_grants WHERE user_id = ${userId}::uuid AND revoked_at IS NULL
          ) AS open`))[0];
        return r && isTrue(r.open) ? 'open' : 'none';
      } catch (e2: any) {
        if (notInstalled(e2)) return 'not-installed';
        logFail('grant register', e2);
        return 'unreadable';
      }
    }
    if (notInstalled(e)) return 'not-installed';
    logFail('grant register', e);
    return 'unreadable';
  }
}

// ---------------------------------------------------------------------------------------------
// Giving it
// ---------------------------------------------------------------------------------------------

export type { DeskGrantResult };

const result = (outcome: DeskGrantOutcome, extra: Partial<DeskGrantResult> = {}): DeskGrantResult =>
  ({ outcome, accountRole: null, grantId: null, audited: null, error: null, ...extra });

/**
 * GIVE THE HR DESK ROLE IF THIS RECORD QUALIFIES. Called by setOnboardingStatus() straight after a
 * write to 'complete', with the People & Talent answer it has already read for the person's sentence.
 *
 * Never throws: every outcome, including a failed write, comes back as an outcome to be said.
 */
export async function grantDeskRoleOnCompletion(input: {
  employeeId: string;
  actorUserId: string | null;
  surface?: string | null;
  /** From featuresOpenedBy(): the record's People & Talent answer. Null when it could not be read. */
  inHrDepartment: boolean | null;
}): Promise<DeskGrantResult> {
  const employeeId = uuidOrNull(input.employeeId);
  if (!employeeId) return result('unknown');
  const actor = uuidOrNull(input.actorUserId);

  const rec = await readRecord(employeeId);
  const isIntern = rec.found ? await readIsIntern(employeeId, rec) : null;
  const account: AccountRead = rec.userId ? await readAccount(rec.userId) : { exists: false, role: null, active: null };
  const grantRecord: GrantRecordState = rec.userId && account.exists ? await readGrantRecord(rec.userId) : 'none';

  const decision = decideDeskGrant({
    recordOpen: rec.found === false ? false : rec.open,
    inHrDepartment: input.inHrDepartment,
    isIntern,
    // An id with no account behind it is nobody to give anything to. One that could not be read is
    // still an account: its role reads null below, and the decision says it could not tell.
    accountId: account.exists === false ? null : rec.userId,
    accountRole: account.role,
    accountActive: account.active,
    grantRecord,
    actorId: actor,
  });
  if (decision !== 'grant') return result(decision, { accountRole: account.role });

  const accountId = rec.userId as string;
  let grantId: string | null = null;
  try {
    // The role and the grant row in one statement. Every condition the decision relied on that can
    // change underneath it is asked again here, so a role edited a moment ago is not overwritten.
    const r = rowsOf(await db.execute(sql`
      WITH flipped AS (
        UPDATE users SET role = 'hr_staff', updated_at = NOW()
         WHERE id = ${accountId}::uuid
           AND role = 'applicant'
           AND is_active = true
           AND NOT EXISTS (
             SELECT 1 FROM hr_desk_role_grants g
              WHERE g.user_id = ${accountId}::uuid AND g.revoked_at IS NULL)
        RETURNING id
      )
      INSERT INTO hr_desk_role_grants (user_id, employee_id, granted_by, grant_surface)
      SELECT id, ${employeeId}::uuid, ${actor}::uuid, ${input.surface ? String(input.surface) : null} FROM flipped
      RETURNING id::text AS id`));
    grantId = r[0]?.id ? String(r[0].id) : null;
  } catch (e: any) {
    if (notInstalled(e)) return result('not-installed', { accountRole: account.role });
    logFail('grant', e);
    return result('failed', { accountRole: account.role, error: reasonOf(e) });
  }
  if (!grantId) return result('raced', { accountRole: account.role });

  let audited = false;
  try {
    const { logAudit } = await import('@/lib/audit');
    const a = await logAudit({
      userId: actor, action: 'user.role_change', entity: 'user', entityId: accountId,
      diff: {
        role: DESK_ROLE, from: PERSON_ROLE, automatic: 'hr-desk-grant', employeeId, grantId,
        surface: input.surface ? String(input.surface) : null,
        rule: 'onboarding complete; People & Talent; not an internship',
      },
    });
    audited = !!(a && (a as any).ok);
    if (!audited) logFail('grant audit', { message: String((a as any)?.error || 'audit row not written') });
  } catch (e: any) {
    logFail('grant audit', e);
  }
  return result('granted', { accountRole: DESK_ROLE, grantId, audited });
}

// ---------------------------------------------------------------------------------------------
// Taking it back
// ---------------------------------------------------------------------------------------------

export interface DeskRecheckResult {
  /** The grant register exists. False: nothing could have been granted, so nothing was checked. */
  installed: boolean;
  /** An open grant was found for this record. */
  hadGrant: boolean;
  verdict: DeskRecheckVerdict | null;
  /** Grant rows closed by this call. */
  ended: number;
  /** Accounts moved back to `applicant` by this call. */
  returned: number;
  error: string | null;
}

/**
 * END THE OPEN GRANT ON A RECORD, and move its account back to `applicant` while it still holds
 * `hr_staff` and no other open grant. One statement; the role is never moved without the row.
 *
 * A GRANT THAT ENDS TO FIND THE ROLE ALREADY GONE IS MARKED as taken back by hand (BY_HAND_SURFACE in
 * desk-role-rule.ts). Without the mark, a closed row reads as "nothing open, nothing taken back", and a
 * lead or the next onboarding completion could give back a desk the owner removed by hand.
 */
async function endGrant(employeeId: string, actor: string | null, reason: string, surface: string | null):
  Promise<{ ended: number; returned: number; byHand: number; userId: string | null }> {
  // The NOT EXISTS and the role in the mark both read the tables as they were before this statement:
  // the grant being ended is still open there (which is why the NOT EXISTS skips this record's own
  // row), and the role is the one it held before `returned` moves it.
  const run = async (marked: boolean) => rowsOf(await db.execute(sql`
    WITH ended AS (
      UPDATE hr_desk_role_grants g
         SET revoked_at = NOW(), revoked_by = ${actor}::uuid, revoke_reason = ${reason}${marked ? sql`,
             revoke_surface = CASE
               WHEN EXISTS (SELECT 1 FROM users h WHERE h.id = g.user_id AND h.role::text = 'hr_staff') THEN NULL
               ELSE ${BY_HAND_SURFACE} END` : sql``}
       WHERE g.employee_id = ${employeeId}::uuid AND g.revoked_at IS NULL
      RETURNING g.user_id, ${marked ? sql`g.revoke_surface` : sql`NULL::text AS revoke_surface`}
    ), returned AS (
      UPDATE users u SET role = 'applicant', updated_at = NOW()
        FROM ended
       WHERE u.id = ended.user_id
         AND u.role::text = 'hr_staff'
         AND NOT EXISTS (
           SELECT 1 FROM hr_desk_role_grants o
            WHERE o.user_id = ended.user_id AND o.revoked_at IS NULL AND o.employee_id <> ${employeeId}::uuid)
      RETURNING u.id
    )
    SELECT (SELECT COUNT(*) FROM ended)::int AS ended,
           (SELECT COUNT(*) FROM returned)::int AS returned,
           (SELECT COUNT(*) FROM ended WHERE ended.revoke_surface IS NOT NULL)::int AS by_hand,
           (SELECT MIN(user_id::text) FROM ended) AS user_id`))[0] || {};
  let r: any;
  try {
    r = await run(true);
  } catch (e: any) {
    // A register made before revoke_surface existed: ended the way it always was, with no mark.
    if (codeOf(e) !== '42703') throw e;
    r = await run(false);
  }
  const ended = Number(r.ended || 0);
  const returned = Number(r.returned || 0);
  const byHand = Number(r.by_hand || 0);
  const userId = uuidOrNull(r.user_id);
  if (ended > 0) {
    try {
      const { logAudit } = await import('@/lib/audit');
      await logAudit(returned > 0
        ? {
          userId: actor, action: 'user.role_change', entity: 'user', entityId: userId || undefined,
          diff: { role: PERSON_ROLE, from: DESK_ROLE, automatic: 'hr-desk-grant-ended', employeeId, reason, surface },
        }
        : {
          // The grant row closed, but the account no longer held hr_staff (somebody changed it by
          // hand, and the row is marked so), or another open record still carries it, so no role moved.
          userId: actor, action: 'hr.desk_grant.ended', entity: 'user', entityId: userId || undefined,
          diff: { employeeId, reason, surface, roleMoved: false, takenBackByHand: byHand > 0 },
        });
    } catch (e: any) {
      logFail('end audit', e);
    }
  }
  return { ended, returned, byHand, userId };
}

/**
 * DOES THE GRANT ON THIS RECORD STILL STAND? Call after any write that can close a record or change
 * its department or engagement. Cheap when there is nothing to do: one read of the grant register.
 *
 * `closed: true` is for a caller that has just closed the record itself and knows it: the grant ends
 * without reading the record back, so a read that blinks cannot leave a departed person holding the
 * role. Without it, only a definite "no longer qualifies" ends the grant.
 *
 * Never throws. A failure is in the result and the server log, and the daily sweep tries again; the
 * caller's own write has already happened and must not be reported as failed because of this.
 */
export async function recheckDeskGrant(employeeIdRaw: string, opts: {
  actorUserId?: string | null;
  surface?: string | null;
  closed?: boolean;
  reason?: string | null;
} = {}): Promise<DeskRecheckResult> {
  const out: DeskRecheckResult = { installed: true, hadGrant: false, verdict: null, ended: 0, returned: 0, error: null };
  const employeeId = uuidOrNull(employeeIdRaw);
  if (!employeeId) return out;
  const actor = uuidOrNull(opts.actorUserId);
  const surface = opts.surface ? String(opts.surface) : null;
  // WHICH KIND OF GRANT IS OPEN decides the department it is kept in (desk-role-rule.ts DeskGrantSource).
  // A register made before grant_source existed holds only automatic grants, so 42703 reads as those.
  let source: DeskGrantSource = 'onboarding';
  const openRead = async (withSource: boolean) => rowsOf(await db.execute(withSource
    ? sql`SELECT grant_source FROM hr_desk_role_grants
           WHERE employee_id = ${employeeId}::uuid AND revoked_at IS NULL
           LIMIT 1`
    : sql`SELECT 1 AS hit FROM hr_desk_role_grants
           WHERE employee_id = ${employeeId}::uuid AND revoked_at IS NULL
           LIMIT 1`));
  try {
    let open: any[];
    try {
      open = await openRead(true);
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      open = await openRead(false);
    }
    if (!open.length) return out;
    if (String(open[0]?.grant_source || '') === LEAD_SOURCE) source = 'lead';
  } catch (e: any) {
    if (notInstalled(e)) return { ...out, installed: false };
    logFail('recheck read', e);
    return { ...out, error: reasonOf(e) };
  }
  out.hadGrant = true;

  let verdict: DeskRecheckVerdict;
  let reason: string;
  if (opts.closed) {
    verdict = 'record-closed';
    reason = opts.reason ? String(opts.reason) : RECHECK_REASON['record-closed'];
  } else {
    const rec = await readRecord(employeeId);
    // A lead's grant is kept by the record's own department (People & Talent or the Founder's &
    // Executive Office), the test it was given on; an automatic one by the workbench's People & Talent
    // rule, as before.
    const inHr = rec.found && rec.open
      ? (source === 'lead' ? inLeadGrantScope(rec.departmentId) : await readInHrDepartment(employeeId))
      : null;
    const isIntern = rec.found && rec.open && inHr ? await readIsIntern(employeeId, rec) : null;
    verdict = recheckVerdict({ recordFound: rec.found, recordOpen: rec.open, inHrDepartment: inHr, isIntern, source });
    if (verdict === 'keeps' || verdict === 'unknown') return { ...out, verdict };
    reason = (opts.reason ? String(opts.reason) + ': ' : '') + RECHECK_REASON[verdict];
  }
  out.verdict = verdict;
  try {
    const done = await endGrant(employeeId, actor, reason, surface);
    return { ...out, ended: done.ended, returned: done.returned };
  } catch (e: any) {
    logFail('end grant', e);
    return { ...out, error: reasonOf(e) };
  }
}

export interface DeskSweepResult {
  installed: boolean;
  checked: number;
  ended: number;
  returned: number;
  /** Grants whose record could not be read; they stand until a read answers. */
  unknown: number;
  errors: string[];
}

/** At most this many open grants are checked in one run; the HR team is a few dozen people at most. */
const SWEEP_LIMIT = 500;

/**
 * THE DAILY NET. Every open grant is checked against its record as it is now. Catches what no hook
 * saw: a department edited on a screen this file does not know, a classification changed, a record
 * closed by a path added after this was written.
 */
export async function sweepDeskGrants(): Promise<DeskSweepResult> {
  const out: DeskSweepResult = { installed: true, checked: 0, ended: 0, returned: 0, unknown: 0, errors: [] };
  let ids: string[] = [];
  try {
    ids = rowsOf(await db.execute(sql`
      SELECT DISTINCT employee_id::text AS employee_id FROM hr_desk_role_grants
       WHERE revoked_at IS NULL
       ORDER BY 1
       LIMIT ${SWEEP_LIMIT}`)).map((r: any) => String(r.employee_id));
  } catch (e: any) {
    if (notInstalled(e)) return { ...out, installed: false };
    logFail('sweep read', e);
    return { ...out, errors: [reasonOf(e)] };
  }
  for (const id of ids) {
    const r = await recheckDeskGrant(id, { surface: 'daily check' });
    out.checked += 1;
    out.ended += r.ended;
    out.returned += r.returned;
    if (r.verdict === 'unknown') out.unknown += 1;
    if (r.error) out.errors.push(r.error);
  }
  return out;
}

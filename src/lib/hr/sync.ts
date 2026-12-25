// src/lib/hr/sync.ts
// Automatically syncs application status changes to HR employees
//
// IT RETURNS ITS FAILURE. This module used to catch every exception, write it to console with
// `err.message` — which for a Postgres error is only the failed SQL, never the reason — and return
// as if it had worked. Its one caller (/admin/applications/[id]) then wrapped the call in its own
// empty catch and told the reviewer "Status updated". So an applicant could read Hired while no
// employee row existed and nothing anywhere said so: the eleven-day silent hire.
//
// The contract now: this never throws (a failed HR sync must not roll back a status change the
// reviewer already made and can see), but it always REPORTS, and the caller is expected to put that
// report in front of the human who pressed the button.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { logEvent } from '@/lib/logger';
import { withEmployeeCode } from '@/lib/hr/employee-code';
// A JOINING DATE AND AN EXIT DATE ARE CIVIL DATES, NOT UTC INSTANTS.
// Both were `new Date().toISOString().split('T')[0]`, which is the date in UTC. This process runs
// in UTC and the people it records live in IST (UTC+05:30), so every hire confirmed between
// 00:00 and 05:29 IST was written onto the register as having joined YESTERDAY — and every
// offboarding in that window as having left yesterday. Those two columns are read by probation
// end, notice period, leave accrual and the full-and-final settlement, so a day out is not
// cosmetic. civilToday() asks Intl for the date in the zone the company works in.
import { civilToday } from '@/lib/page-safety';

export type HrSyncResult = {
  ok: boolean;
  /** What actually happened, so a caller can say "already on the register" rather than "created". */
  action: 'none' | 'created' | 'already_exists' | 'reinstated' | 'offboarded' | 'no_application';
  employeeCode?: string;
  /** Present only when ok is false. The Postgres reason, not the failed statement. */
  error?: string;
};

export async function onApplicationStatusChange(
  applicationId: string,
  newStatus: string,
  oldStatus: string,
  actorUserId: string
): Promise<HrSyncResult> {
  // HIRED → Create employee record if not exists
  if (newStatus === 'hired' && oldStatus !== 'hired') {
    return await syncHiredToEmployee(applicationId, actorUserId);
  }

  // WITHDRAWN or REJECTED → If employee exists, mark as offboarded
  if ((newStatus === 'withdrawn' || newStatus === 'rejected') && oldStatus === 'hired') {
    return await syncOffboardEmployee(applicationId, newStatus, actorUserId);
  }

  return { ok: true, action: 'none' };
}

async function syncHiredToEmployee(applicationId: string, actorUserId: string): Promise<HrSyncResult> {
  try {
    // Get application details
    const app = await db.execute(sql`
      SELECT a.*, r.department_id, d.name as dept_name
      FROM applications a
      LEFT JOIN roles r ON a.role_id = r.id
      LEFT JOIN departments d ON r.department_id = d.id
      WHERE a.id = ${applicationId}
      LIMIT 1
    `);

    const _appRows = Array.isArray(app) ? app : (app?.rows || []);
    // NOT ok. The status was set on an application this query cannot find, which means the two
    // reads disagree about what exists — silence here is how a hire disappears.
    if (_appRows.length === 0) {
      logEvent('error', 'hr.sync.application_missing', { applicationId });
      return { ok: false, action: 'no_application', error: 'The application row could not be read back, so no employee record was created.' };
    }
    const a = _appRows[0] as any;

    // Check if employee already exists for this application
    const existing = await db.execute(sql`
      SELECT id, employee_code FROM hr_employees WHERE application_id = ${applicationId} LIMIT 1
    `);
    const _existingRows = Array.isArray(existing) ? existing : (existing?.rows || []);
    if (_existingRows.length > 0) {
      // Set back to Hired after a withdrawal closed the record: open it again rather than report a
      // closed record as "already on the register".
      const back = await reinstateClosedHire(applicationId, actorUserId || null);
      if (!back.ok) return { ok: false, action: 'none', error: 'The employee record exists but is closed, and reopening it failed: ' + (back.error || 'unknown') };
      if (back.action === 'separated') {
        return { ok: false, action: 'already_exists', employeeCode: back.employeeCode,
          error: 'The employee record ' + (back.employeeCode || '') + ' was closed by a completed separation, so it was not reopened from here. Reopen it on the employee record if this person is returning.' };
      }
      return { ok: true, action: back.action === 'reinstated' ? 'reinstated' : 'already_exists', employeeCode: String((_existingRows[0] as any)?.employee_code || '') };
    }

    const fullName = ((a.first_name || '') + ' ' + (a.last_name || '')).trim();
    const joinDate = civilToday();

    // Create employee record. Column names must match the real hr_employees
    // schema: email (NOT NULL) + personal_email + joining_date (not work_email
    // / join_date, which do not exist). Existence already checked above.
    //
    // The code is minted by src/lib/hr/employee-code.ts and the INSERT is retried if a concurrent
    // hire took that number first. The old COUNT(*)+1 reused a code after any deletion and handed
    // the same code to two simultaneous hires — a UNIQUE violation on employee_code that was then
    // swallowed, losing the hire outright.
    const empCode = await withEmployeeCode(async (code) => {
      await db.execute(sql`
        INSERT INTO hr_employees (
          employee_code, full_name, email, personal_email,
          phone, designation, department_id, joining_date,
          employment_type, application_id, is_active, onboarding_status,
          created_at, updated_at
        ) VALUES (
          ${code}, ${fullName},
          ${a.email}, ${a.email},
          ${a.phone || null},
          ${a.role_title_snapshot || 'Employee'},
          ${a.department_id || null},
          ${joinDate}::date,
          'full_time',
          ${applicationId},
          true, 'pending',
          NOW(), NOW()
        )
      `);
      return code;
    });

    // Leave allocation used to be seeded into hr_leave_types / hr_leave_balances here. Those
    // tables have no writer in the live leave workflow and no reader any more: entitlement comes
    // from LEAVE_TYPES in src/lib/hr-leave.ts and consumption is derived from hr_leave_request,
    // so every new employee starts with the correct allowance without a per-employee seed row.
    // Seeding them again would only recreate the split that left the Leave tab blank.

    logEvent('info', 'hr.sync.employee_created', { applicationId, employeeCode: empCode });
    return { ok: true, action: 'created', employeeCode: empCode };
  } catch (err: any) {
    // e.cause carries the real Postgres reason; err.message is only the failed statement.
    const reason = err?.cause?.message || err?.message || 'unknown';
    logEvent('error', 'hr.sync.employee_create_failed', { applicationId, reason });
    return { ok: false, action: 'none', error: reason };
  }
}

export type ReinstateResult = {
  ok: boolean;
  /**
   * 'reinstated'  the record was closed and is open again.
   * 'open'        it was never closed; nothing to do.
   * 'separated'   it was closed by a completed exit, which a status flip must not undo.
   * 'none'        there is no record for this application.
   */
  action: 'reinstated' | 'open' | 'separated' | 'none';
  employeeId?: string;
  employeeCode?: string;
  /** The exit that was undone, so the screen can say what it reversed. */
  closedOn?: string | null;
  error?: string;
};

/**
 * PUT A HIRE BACK ON THE REGISTER WHEN THE APPLICATION IS SET BACK TO HIRED.
 *
 * Hired -> Withdrawn closes the employee record (syncOffboardEmployee above: is_active false, an exit
 * date, an exit reason). Withdrawn -> Hired then found that same record, said "already on the
 * employee register", and left it CLOSED — so the person read Hired on their application while they
 * were missing from every employee list, every directory and every task picker. This is the other
 * half of that pair.
 *
 * It reopens only the record that belongs to THIS application, and never one closed by a completed
 * separation: an exit with clearances, an interview and a settlement behind it is a decision, and a
 * dropdown on the application must not quietly reverse it. That case comes back as 'separated' so
 * the screen says where to go instead.
 */
export async function reinstateClosedHire(applicationId: string, actorUserId: string | null): Promise<ReinstateResult> {
  try {
    const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
    const rec = rowsOf(await db.execute(sql`
      SELECT id, employee_code, is_active, exit_date
        FROM hr_employees
       WHERE application_id = ${applicationId}::uuid
       ORDER BY is_active DESC, created_at DESC
       LIMIT 1`))[0];
    if (!rec) return { ok: true, action: 'none' };
    const employeeId = String(rec.id);
    const employeeCode = rec.employee_code ? String(rec.employee_code) : undefined;
    if (rec.is_active !== false) return { ok: true, action: 'open', employeeId, employeeCode };

    // hr_separations is created by a bootstrap, so on a database where it was never created there is
    // no completed exit to protect and the question is simply not asked.
    const sepReady = rowsOf(await db.execute(sql`SELECT to_regclass('public.hr_separations') IS NOT NULL AS ok`))[0]?.ok === true;
    if (sepReady) {
      const sep = rowsOf(await db.execute(sql`
        SELECT 1 AS hit FROM hr_separations
         WHERE employee_id = ${employeeId}::uuid AND status = 'closed'
         LIMIT 1`));
      if (sep.length) return { ok: true, action: 'separated', employeeId, employeeCode };
    }

    const closedOn = rec.exit_date ? String(rec.exit_date instanceof Date ? rec.exit_date.toISOString() : rec.exit_date).slice(0, 10) : null;
    try {
      await db.execute(sql`
        UPDATE hr_employees SET
          is_active = true,
          employment_status = 'active',
          exit_date = NULL,
          exit_reason = NULL,
          last_working_day = NULL,
          updated_at = NOW()
        WHERE id = ${employeeId}::uuid AND is_active = false`);
    } catch (e: any) {
      // 42703: one of the lifecycle columns was never added on this database. Reopen with the two
      // columns every reader of "is this person here" checks, rather than leave them closed.
      if (String(e?.cause?.code || e?.code || '') !== '42703') throw e;
      await db.execute(sql`
        UPDATE hr_employees SET is_active = true, exit_date = NULL, updated_at = NOW()
         WHERE id = ${employeeId}::uuid AND is_active = false`);
    }
    try {
      const { logAudit } = await import('@/lib/audit');
      await logAudit({
        userId: actorUserId || null, action: 'hr.employee.reinstated', entity: 'hr_employee', entityId: employeeId,
        diff: { applicationId, employeeCode, closedOn, reason: 'application set back to hired' },
      });
    } catch (e: any) {
      console.error('[hr/sync] reinstate audit', e?.cause?.message || e?.message);
    }
    logEvent('info', 'hr.sync.employee_reinstated', { applicationId, employeeCode });
    return { ok: true, action: 'reinstated', employeeId, employeeCode, closedOn };
  } catch (err: any) {
    const reason = err?.cause?.message || err?.message || 'unknown';
    logEvent('error', 'hr.sync.employee_reinstate_failed', { applicationId, reason });
    return { ok: false, action: 'none', error: reason };
  }
}

async function syncOffboardEmployee(applicationId: string, reason: string, actorUserId: string): Promise<HrSyncResult> {
  try {
    // The header of this file says BOTH of these dates are civil dates in the company's zone. The
    // joining date was moved to civilToday(); this one was left on `new Date().toISOString()`, the
    // date in UTC, so every offboarding confirmed between 00:00 and 05:29 IST was written onto the
    // register as having happened YESTERDAY. exit_date drives notice period and the full-and-final
    // settlement, so a day out here is money, not formatting.
    const offboardDate = civilToday();
    const asRows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
    const closed = asRows(await db.execute(sql`
      UPDATE hr_employees SET
        is_active = false,
        exit_date = ${offboardDate},
        exit_reason = ${reason === 'withdrawn' ? 'resignation' : 'termination'},
        updated_at = NOW()
      WHERE application_id = ${applicationId}
        AND is_active = true
      RETURNING id::text AS id
    `));
    // Each record closed here ends any automatic HR desk grant on it. Never throws.
    if (closed.length) {
      const { recheckDeskGrant } = await import('@/lib/workforce/desk-role-grant');
      for (const c of closed) {
        await recheckDeskGrant(String(c.id), { actorUserId, surface: 'application ' + reason, closed: true, reason: 'application ' + reason });
      }
    }
    logEvent('info', 'hr.sync.employee_offboarded', { applicationId, reason });
    return { ok: true, action: 'offboarded' };
  } catch (err: any) {
    // A person who still has an active employee record — and therefore still holds whatever that
    // record grants — after being marked withdrawn is an access fact, not a bookkeeping one.
    const detail = err?.cause?.message || err?.message || 'unknown';
    logEvent('error', 'hr.sync.employee_offboard_failed', { applicationId, reason, detail });
    return { ok: false, action: 'none', error: detail };
  }
}

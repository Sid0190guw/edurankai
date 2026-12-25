// src/lib/workforce/hr-workbench-gate.ts — the reads behind the HR workbench's decision.
//
// Two reads and no more: the person's own employee record (requireEmployee, the gate every personal
// workforce screen uses) and the role that record was hired into. Both are about the person signed in
// and nobody else. The decision itself is pure and lives in src/lib/workforce/position-access.ts.
//
// NOT requireHrDesk, canAccessSection('hr'), can('applications.view') or AdminLayout: each of those
// refuses an internship, and nearly every HR hire is one. The workbench reads no record, which is why
// an intern may open it.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { holdsCapability } from '@/lib/auth/capability';
import { requireEmployee, type Workspace, type WorkspaceUser } from '@/lib/auth/workspace-access';
import {
  decideWorkbench, inHrDepartment, departmentDecides, type HiredRole, type RecordState, type WorkbenchDecision,
} from '@/lib/workforce/position-access';
import { specialisationForSlug, specialisationCard } from '@/lib/hrms/hr-workbench';
import type { OnboardingOpened } from '@/lib/hire-completion';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');

export interface HiredRoleRead {
  read: 'ok' | 'none' | 'failed';
  role: HiredRole | null;
}

/**
 * THE ROLE THIS RECORD WAS HIRED INTO: hr_employees.application_id, then applications.role_id, then the
 * roles row. Self-scoped by the record id, bounded to one row. A database without application_id (42703)
 * answers "none" rather than failing, because a hand-added record has no application either.
 */
export async function hiredRoleFor(employeeId: string): Promise<HiredRoleRead> {
  const id = String(employeeId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { read: 'none', role: null };
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT ro.slug, ro.title, ro.department_id::text AS department_id
        FROM hr_employees e
        JOIN applications a ON a.id = e.application_id
        JOIN roles ro ON ro.id = a.role_id
       WHERE e.id = ${id}::uuid
       LIMIT 1`))[0];
    if (!r) return { read: 'none', role: null };
    return {
      read: 'ok',
      role: {
        slug: r.slug ? String(r.slug) : null,
        title: r.title ? String(r.title) : null,
        departmentId: r.department_id ? String(r.department_id) : null,
      },
    };
  } catch (e: any) {
    if (codeOf(e) === '42703') return { read: 'none', role: null };
    console.error('[hr-workbench] hired role', reasonOf(e));
    return { read: 'failed', role: null };
  }
}

/**
 * WHAT COMPLETING THIS RECORD'S ONBOARDING OPENS, for the sentence told to the person and to whoever
 * pressed the button. The same rule the workbench page applies (inHrDepartment), read for one record
 * by its id: its own department and whether it is open, then the role it was hired into.
 *
 * Never throws. Null when a read did not answer, and the callers then say nothing about features
 * rather than promise or deny one. A closed record opens nothing.
 */
export async function featuresOpenedBy(employeeId: string): Promise<OnboardingOpened | null> {
  const id = String(employeeId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  let recordDepartmentId: string | null = null;
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT department_id::text AS department_id, is_active
        FROM hr_employees
       WHERE id = ${id}::uuid
       LIMIT 1`))[0];
    if (!r) return null;
    if (r.is_active === false) return { hrWorkbench: false, specialisation: null };
    recordDepartmentId = r.department_id ? String(r.department_id) : null;
  } catch (e: any) {
    console.error('[hr-workbench] record department', reasonOf(e));
    return null;
  }
  const hired = await hiredRoleFor(id);
  // A failed role read is not "not in HR". Only the record's own department can still answer it.
  if (hired.read === 'failed' && !departmentDecides(recordDepartmentId)) return null;
  const hrWorkbench = inHrDepartment({ hiredRole: hired.role, recordDepartmentId });
  // A specialisation is named only alongside the workbench it opens.
  const matched = hrWorkbench && hired.role ? specialisationForSlug(hired.role.slug) : null;
  const card = matched ? specialisationCard(matched.key) : null;
  return { hrWorkbench, specialisation: card ? card.key + ' ' + card.name : null };
}

export type HrWorkbenchGate = WorkbenchDecision & { workspace?: Workspace | null };

/**
 * MAY THIS PERSON OPEN THE HR WORKBENCH? Call it first on /portal/employee/workbench, above any read.
 * Never throws: a read that does not answer is a refusal that says so.
 */
export async function requireHrWorkbench(
  user: (WorkspaceUser & { role?: string | null; isActive?: boolean | null }) | null | undefined,
  next = '/portal/employee/workbench',
): Promise<HrWorkbenchGate> {
  const holdsEmployeeManage = holdsCapability(user, 'employee.manage');
  if (!user?.id) {
    return decideWorkbench({ holdsEmployeeManage: false, record: 'not-signed-in', isIntern: false, onboardingStatus: null,
      recordDepartmentId: null, designation: null, hiredRole: null, hiredRoleRead: 'none' }, next);
  }

  let own: Awaited<ReturnType<typeof requireEmployee>>;
  try {
    own = await requireEmployee(user, next);
  } catch (e: any) {
    console.error('[hr-workbench] requireEmployee', reasonOf(e));
    return decideWorkbench({ holdsEmployeeManage, record: 'failed', isIntern: false, onboardingStatus: null,
      recordDepartmentId: null, designation: null, hiredRole: null, hiredRoleRead: 'none' }, next);
  }

  if (!own.ok) {
    const record: RecordState =
      own.code === 'no-employee-record' ? 'none'
        : own.code === 'inactive' ? 'inactive'
          : own.code === 'ambiguous-record' ? 'ambiguous'
            : own.code === 'not-signed-in' ? 'not-signed-in'
              : 'failed';
    return {
      ...decideWorkbench({ holdsEmployeeManage, record, isIntern: false, onboardingStatus: null, recordDepartmentId: null,
        designation: null, hiredRole: null, hiredRoleRead: 'none', denial: { title: own.title, reason: own.reason } }, next),
      workspace: null,
    };
  }

  const ws = own.workspace;
  const hired = await hiredRoleFor(ws.employeeId);
  return {
    ...decideWorkbench({
      holdsEmployeeManage,
      record: 'ok',
      isIntern: ws.isIntern,
      onboardingStatus: ws.onboardingStatus,
      recordDepartmentId: ws.department ? ws.department.id : null,
      designation: ws.designation,
      hiredRole: hired.role,
      hiredRoleRead: hired.read,
    }, next),
    workspace: ws,
  };
}

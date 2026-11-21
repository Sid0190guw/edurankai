// ADDITIONAL ROLES: one person contributing in more than one area at once, for example an intern
// onboarded into HR who also does real Full-stack work.
//
// WHY THIS IS NOT A SECOND INTERNSHIP ENROLMENT. A person has one employee record and, by design,
// one open internship enrolment (src/lib/eims-programme.ts): one hours ceiling and one credit
// conversion per week, so the same hour is never credited twice. A second contribution is recorded
// here instead, with its own title, team and dates. It appears on the promotions desk and is offered
// as a line on the person's experience letter; it never changes their pay, hours or credit.
//
// NOT CREATED ON A REQUEST IN PRODUCTION. "Create module tables" on /admin/setup creates it
// (BOOTSTRAP_MODULE_LIST), or by hand: psql -v ON_ERROR_STOP=1 -f db/hr-additional-roles-schema.sql

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureBatch } from '@/lib/ensure-once';
import { longDate } from '@/lib/hr/brand-doc';

export const ADDITIONAL_ROLES_DDL = `
CREATE TABLE IF NOT EXISTS hr_additional_roles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id     UUID NOT NULL,
  title           TEXT NOT NULL,
  team            TEXT,
  start_date      DATE NOT NULL,
  end_date        DATE,
  status          TEXT NOT NULL DEFAULT 'active',
  note            TEXT,
  created_by      UUID,
  created_by_name TEXT,
  ended_by_name   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_additional_roles_emp_idx ON hr_additional_roles (employee_id, start_date DESC);
`;

export function ensureAdditionalRolesSchema(): Promise<void> {
  return ensureBatch('hr_additional_roles_v1', ADDITIONAL_ROLES_DDL);
}

/** At most this many additional roles open at once for one person. */
export const MAX_OPEN_ADDITIONAL = 3;

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const isMissing = (e: any): boolean => String(e?.cause?.code || e?.code) === '42P01';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: any): string => (!v ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export const NOT_SET_UP = 'Additional roles are not set up on this database yet. Open /admin/setup and press "Create module tables".';

export interface AdditionalRole {
  id: string; employeeId: string; employeeName: string; title: string; team: string;
  startDate: string; endDate: string; status: 'active' | 'ended'; note: string; createdByName: string;
}

export interface AdditionalRoleInput { employeeId: string; title: string; team: string; startDate: string; endDate: string; note: string }

/** PURE. What is wrong with an additional role before it is recorded. */
export function additionalRoleProblems(i: AdditionalRoleInput): string[] {
  const p: string[] = [];
  if (!/^[0-9a-f-]{36}$/i.test(i.employeeId)) p.push('Choose the person.');
  if (i.title.trim().length < 2) p.push('Give the additional role a title, for example "Full-stack Intern".');
  if (!DATE.test(i.startDate)) p.push('Give the date the additional role starts.');
  if (i.endDate && !DATE.test(i.endDate)) p.push('The end date is not a valid date.');
  if (DATE.test(i.startDate) && DATE.test(i.endDate) && i.endDate < i.startDate) p.push('The additional role cannot end before it starts.');
  return p;
}

/** PURE. The line an experience letter can carry for one additional role. */
export function additionalRoleLine(r: Pick<AdditionalRole, 'title' | 'team' | 'startDate' | 'endDate'>): string {
  const span = r.endDate ? 'from ' + longDate(r.startDate) + ' to ' + longDate(r.endDate) : 'since ' + longDate(r.startDate);
  return 'Also contributed as ' + r.title + (r.team ? ' in the ' + r.team + ' team' : '') + ', ' + span;
}

function toRole(r: any): AdditionalRole {
  return {
    id: String(r.id), employeeId: String(r.employee_id), employeeName: String(r.full_name || ''), title: String(r.title || ''),
    team: String(r.team || ''), startDate: day(r.start_date), endDate: day(r.end_date), status: r.status === 'ended' ? 'ended' : 'active',
    note: String(r.note || ''), createdByName: String(r.created_by_name || ''),
  };
}

export type Read<T> = { ok: true; value: T } | { ok: false; error: string };

export async function listAdditionalRoles(opts: { employeeId?: string; limit?: number } = {}): Promise<Read<AdditionalRole[]>> {
  const emp = /^[0-9a-f-]{36}$/i.test(String(opts.employeeId || '')) ? String(opts.employeeId) : null;
  try {
    await ensureAdditionalRolesSchema();
    const r = rows(await db.execute(sql`
      SELECT a.*, e.full_name FROM hr_additional_roles a
        LEFT JOIN hr_employees e ON e.id = a.employee_id
       WHERE (${emp}::uuid IS NULL OR a.employee_id = ${emp}::uuid)
       ORDER BY (a.status = 'active') DESC, a.start_date DESC
       LIMIT ${Math.min(Math.max(Number(opts.limit) || 100, 1), 500)}`));
    return { ok: true, value: r.map(toRole) };
  } catch (e: any) {
    if (isMissing(e)) return { ok: false, error: NOT_SET_UP };
    console.error('[additional-roles] list failed:', why(e));
    return { ok: false, error: 'Additional roles could not be read just now.' };
  }
}

export async function addAdditionalRole(i: AdditionalRoleInput, who: { id: string | null; name: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const problems = additionalRoleProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  try {
    await ensureAdditionalRolesSchema();
    const emp = rows(await db.execute(sql`SELECT id, is_active, designation FROM hr_employees WHERE id = ${i.employeeId}::uuid LIMIT 1`))[0];
    if (!emp) return { ok: false, error: 'That employee record could not be found.' };
    if (emp.is_active === false) return { ok: false, error: 'That record is closed. Promote or convert the person first, then add the additional role.' };
    if (String(emp.designation || '').trim().toLowerCase() === i.title.trim().toLowerCase()) {
      return { ok: false, error: 'That is the person\'s main designation already. An additional role is a different area of work.' };
    }
    const open = rows(await db.execute(sql`SELECT COUNT(*)::int AS n FROM hr_additional_roles WHERE employee_id = ${i.employeeId}::uuid AND status = 'active'`))[0];
    if (Number(open?.n || 0) >= MAX_OPEN_ADDITIONAL) {
      return { ok: false, error: 'This person already has ' + MAX_OPEN_ADDITIONAL + ' additional roles open. End one before adding another.' };
    }
    const r = rows(await db.execute(sql`
      INSERT INTO hr_additional_roles (employee_id, title, team, start_date, end_date, note, created_by, created_by_name)
      VALUES (${i.employeeId}::uuid, ${i.title.trim().slice(0, 200)}, ${i.team.trim().slice(0, 200) || null}, ${i.startDate}::date,
              ${i.endDate || null}::date, ${i.note.trim().slice(0, 1000) || null}, ${who.id}::uuid, ${who.name.slice(0, 200)})
      RETURNING id`))[0];
    return { ok: true, id: String(r?.id) };
  } catch (e: any) {
    if (isMissing(e)) return { ok: false, error: NOT_SET_UP };
    console.error('[additional-roles] add failed:', why(e));
    return { ok: false, error: 'The additional role could not be saved. Nothing was changed.' };
  }
}

export async function endAdditionalRole(id: string, endDate: string, who: { name: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Unknown additional role.' };
  if (!DATE.test(endDate)) return { ok: false, error: 'Give the date the additional role ended.' };
  try {
    const done = rows(await db.execute(sql`
      UPDATE hr_additional_roles SET status = 'ended', end_date = ${endDate}::date, ended_by_name = ${who.name.slice(0, 200)}, updated_at = NOW()
       WHERE id = ${id}::uuid AND status = 'active' AND start_date <= ${endDate}::date RETURNING id`));
    return done.length ? { ok: true } : { ok: false, error: 'It was already ended, or the end date is before it started.' };
  } catch (e: any) {
    console.error('[additional-roles] end failed:', why(e));
    return { ok: false, error: 'The additional role could not be ended just now.' };
  }
}

// src/lib/workforce/hr-desk.ts — THE HR DESK INSIDE THE PORTAL: its gate, its readers, its arithmetic.
//
// WHY THIS EXISTS. People who work in HR asked for the HR system in their own dashboard, without being
// handed the admin console. The console is the wrong tool for them: admin.access opens the applicant
// pipeline, offers, refunds, payroll and every section in ROLE_SECTIONS. So the `hr_staff` role holds
// `employee.manage` and `leave.approve` (src/lib/auth/permissions.ts), and this module is the desk those
// two keys open at /portal/hr. Two later grants add one desk each, behind their own key: job postings
// (`roles.edit`, /portal/hr/postings, 2026-12-25) and offer letters for candidates at the offer stage
// (`offers.edit`, /portal/hr/offers, 2026-12-26; src/lib/hr/offer-desk.ts):
//
//   /portal/hr             the desk: what needs HR today, in counts, each a door to the page behind it
//   /portal/hr/people      the register — find anybody, by name, code, title or department
//   /portal/hr/people/[id] one person's working record: role, dates, leave, this month's attendance,
//                          contracts and probation
//   /portal/hr/today       today's attendance across the company, and who has nothing recorded yet
//   /portal/hr/ending      contracts, probations and last working days coming due, banded at
//                          90 / 60 / 30 / 15 / 7 / 1 days
//
// Leave DECISIONS are not here. /portal/approvals already lists every pending request for a holder of
// leave.approve and decides through decideLeave(), which re-checks that key at the write. A second
// place to approve leave would be a second implementation of the one act that must not drift.
//
// FOUR RULES THIS FILE KEEPS.
//
//   1. THE GATE IS THE MATRIX. requireHrDesk() asks holdsCapability(user, 'employee.manage') — the
//      compiled PERMS_BY_ROLE, never the registry — because requireHr() and every engine behind the desk
//      ask that way. A custom role granted the key in the registry is refused here, exactly as it is
//      refused by the engines; letting it in would offer screens whose writes then fail.
//
//   2. IT REFUSES AN INTERNSHIP AND A CLOSED RECORD. canOpenAdmin() refuses an internship record whatever
//      the role says, because the escalation this codebase already suffered began with a role value
//      being wrong. The same second signal applies here. A closed employee record refuses too: somebody
//      who has left HR keeps no HR desk because an account still carries a role. One exception, the
//      owner's of 2026-12-30: the HR lead's account opens the desk on an internship record, because
//      `hr_lead` is set only by the owner, by hand (internshipOpensDesk in desk-access-rule.ts).
//
//   3. IT READS WORK FACTS ONLY, BY NAME. Every SELECT lists its columns. Never gender, date of birth,
//      identity numbers, bank details, salary, address, emergency contacts, leave REASONS, attendance
//      notes, or anything from hr_clock_events (GPS, IP, device and a selfie per punch) or any wellness_*
//      table. A screen that needs one of those does not belong on this desk.
//
//   4. A FAILED READ IS SAID, NEVER SHOWN AS NOTHING. Every reader returns { ok, rows, reason }. "Nobody
//      is due to leave" printed because a query failed is the defect class this project has shipped
//      most often; the pages print the reason instead.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { holdsCapability, decidesEveryRequest } from '@/lib/auth/capability';
import { requireEmployee, type Workspace, type WorkspaceUser } from '@/lib/auth/workspace-access';
import { idEq, isUuid } from '@/lib/workforce/scale';
import { internshipOpensDesk } from '@/lib/workforce/desk-access-rule';

// postgres-js resolves to a plain array, never a { rows } object. Declared first: `const` is not
// hoisted, and a handler reaching a later declaration has taken pages down here before.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
// The real Postgres reason is on e.cause; e.message is only the failed SQL.
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const logFail = (tag: string, e: any) => console.error('[workforce/hr-desk] ' + tag, reasonOf(e));

// ---------------------------------------------------------------------------------------------
// Pure arithmetic — tested in hr-desk.test.ts
// ---------------------------------------------------------------------------------------------

/**
 * The alert points for anything with an end date: a contract, a probation, a last working day.
 * Directive X sets them at 90, 60, 30, 15, 7 and 1 days before the date.
 */
export const ALERT_THRESHOLDS: readonly number[] = [90, 60, 30, 15, 7, 1];

/** The furthest ahead the desk looks. Anything later is not "coming due" yet. */
export const ALERT_HORIZON_DAYS = 90;

export type AlertKey = 'overdue' | 'today' | 'd1' | 'd7' | 'd15' | 'd30' | 'd60' | 'd90';

export interface AlertBand {
  key: AlertKey;
  label: string;
  /** Lower is more urgent. Sorts the list and decides the tone. */
  rank: number;
}

const plural = (n: number, one: string, many: string): string => n + ' ' + (n === 1 ? one : many);

/**
 * Which alert band a date falls in, from the number of whole days until it.
 *
 * Negative means the date has passed and nothing has closed it — that is the most urgent band, not
 * the least. Beyond the 90-day horizon there is no band: the date is not coming due yet.
 */
export function alertBand(daysUntil: number | null | undefined): AlertBand | null {
  if (daysUntil === null || daysUntil === undefined || !Number.isFinite(daysUntil)) return null;
  const d = Math.trunc(daysUntil);
  if (d < 0) return { key: 'overdue', label: 'Passed ' + plural(-d, 'day', 'days') + ' ago', rank: 0 };
  if (d === 0) return { key: 'today', label: 'Today', rank: 1 };
  const ascending = [...ALERT_THRESHOLDS].sort((a, b) => a - b);
  for (let i = 0; i < ascending.length; i++) {
    const t = ascending[i];
    if (d <= t) return { key: ('d' + t) as AlertKey, label: 'Within ' + plural(t, 'day', 'days'), rank: 2 + i };
  }
  return null;
}

/** Whole civil days from one YYYY-MM-DD to another. Null when either is not a date. */
export function daysBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  const a = String(fromIso || '').slice(0, 10);
  const b = String(toIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const x = Date.parse(a + 'T00:00:00Z');
  const y = Date.parse(b + 'T00:00:00Z');
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return Math.round((y - x) / 86400000);
}

/** The first day of the month a YYYY-MM-DD falls in. */
export function monthStartOf(iso: string): string {
  return String(iso || '').slice(0, 7) + '-01';
}

/** Escape a search term for ILIKE, so a typed % or _ is a character and not a wildcard. */
export function likeEscape(term: string): string {
  return String(term || '').replace(/[\\%_]/g, (c) => '\\' + c);
}

export type RegisterStatus = 'active' | 'left' | 'all';

export interface RegisterFilter {
  q: string;
  department: string;
  status: RegisterStatus;
  /** hr_employees.id of the last row on the previous page, or '' for the first page. */
  after: string;
}

/**
 * Read the register's filters off a URL. Everything is clamped: the search to 80 characters, the
 * department to a slug-or-uuid shape, the status to three words, the cursor to a well-formed uuid.
 * Nothing the browser sends reaches SQL except as a bound parameter, and nothing here can widen a
 * query — an unrecognised status is 'active', an unrecognised department is no filter.
 */
export function parseRegisterFilter(params: URLSearchParams | { get: (k: string) => string | null }): RegisterFilter {
  const q = String(params.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const dep = String(params.get('department') || '').trim().slice(0, 64);
  const department = /^[A-Za-z0-9_-]+$/.test(dep) ? dep : '';
  const st = String(params.get('status') || 'active').trim().toLowerCase();
  const status: RegisterStatus = st === 'left' || st === 'all' ? st : 'active';
  const af = String(params.get('after') || '').trim();
  const after = isUuid(af) ? af : '';
  return { q, department, status, after };
}

/** The register URL for a filter, so the pages never assemble a query string by hand. */
export function registerHref(f: Partial<RegisterFilter>): string {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.department) p.set('department', f.department);
  if (f.status && f.status !== 'active') p.set('status', f.status);
  if (f.after) p.set('after', f.after);
  const qs = p.toString();
  return '/portal/hr/people' + (qs ? '?' + qs : '');
}

/** What a stored attendance status is called on the desk. Unknown values are shown as they are. */
export function attendanceLabel(status: string | null | undefined): string {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'present') return 'Present';
  if (s === 'wfh') return 'Working from home';
  if (s === 'on_leave') return 'On leave';
  if (s === 'absent') return 'Absent';
  if (s === 'holiday') return 'Holiday';
  return s ? s.replace(/_/g, ' ') : 'Not recorded';
}

// ---------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------

export type HrDeskGate =
  | {
      ok: true;
      /** The viewer's own employee record, when they have one. Never used to scope a desk read. */
      workspace: Workspace | null;
      /** Holds leave.approve in the matrix — the same test decideLeave() applies at the write. */
      decidesLeave: boolean;
      title: null;
      reason: null;
      redirect: null;
    }
  | { ok: false; workspace: null; decidesLeave: false; title: string; reason: string; redirect: string | null };

const refuse = (title: string, reason: string, redirect: string | null = null): HrDeskGate =>
  ({ ok: false, workspace: null, decidesLeave: false, title, reason, redirect });

/**
 * MAY THIS PERSON OPEN THE HR DESK? Call it first in every /portal/hr page, above any read or POST.
 *
 * Signed in, holding employee.manage in the compiled matrix (super_admin, hr, hr_staff, hr_lead), and
 * — when they have an employee record — that record is open, unambiguous and not an internship, unless
 * the account is the HR lead (internshipOpensDesk). A person with
 * no employee record at all (an HR account or a founder) is admitted on the capability alone, which is
 * what requireHr() has always done.
 *
 * Fails closed: a record lookup that did not answer refuses, because whether this is an intern is
 * exactly what the lookup was asked. The refusal says what happened and what to do.
 */
export async function requireHrDesk(user: (WorkspaceUser & { role?: string | null; isActive?: boolean | null }) | null | undefined, next = '/portal/hr'): Promise<HrDeskGate> {
  if (!user?.id) {
    return refuse('Please sign in', 'The HR desk shows employee records, so it needs you signed in.',
      '/portal/login?next=' + encodeURIComponent(next));
  }
  if (!holdsCapability(user, 'employee.manage')) {
    return refuse('The HR desk is for the people team',
      'Your account does not hold HR permissions. Your own workspace is at /portal/employee. If you work in HR or the executive office and should have this desk, the HR lead can give it to you from Desk access on the HR desk, or ask the owner.');
  }
  let own: Awaited<ReturnType<typeof requireEmployee>>;
  try {
    own = await requireEmployee(user, next);
  } catch (e: any) {
    logFail('requireHrDesk', e);
    return refuse('We could not confirm your record just now',
      'The desk checks your own employee record before it opens. That check did not answer. Nothing has changed; reload in a moment.');
  }
  if (own.ok) {
    if (own.workspace.isIntern && !internshipOpensDesk(user.role)) {
      return refuse('The HR desk is not open to internships',
        'Your employee record is an internship. HR records, attendance and leave across the company are not opened to an internship engagement, unless the owner has made your account the HR lead. If you lead the HR team, ask the owner to set your account to HR lead on the users page. If your internship has ended and you now hold a new role, HR records the move on the promotions register with the employment type you now have (Full-time, Part-time or Contract) and a title that no longer says intern; the desk opens on your next visit after it is applied. If your record is wrong in some other way, ask HR to correct it.');
    }
    return { ok: true, workspace: own.workspace, decidesLeave: decidesEveryRequest(user, 'leave.approve'), title: null, reason: null, redirect: null };
  }
  if (own.code === 'no-employee-record') {
    return { ok: true, workspace: null, decidesLeave: decidesEveryRequest(user, 'leave.approve'), title: null, reason: null, redirect: null };
  }
  if (own.code === 'inactive') {
    return refuse('Your employee record is closed',
      'The HR desk belongs to people currently in the HR team. Your own record is no longer active, so the desk stays closed. If that is not right, ask the owner to check your record.');
  }
  if (own.code === 'not-signed-in') return refuse(own.title, own.reason, own.redirect);
  // lookup-failed and ambiguous-record: we cannot tell whether this is an internship, so we do not open.
  return refuse(own.title, own.reason);
}

// ---------------------------------------------------------------------------------------------
// Readers. Every one returns { ok, rows, reason } and never throws.
// ---------------------------------------------------------------------------------------------

export interface DeskRead<T> {
  ok: boolean;
  rows: T[];
  /** Why the read failed, in the database's words. Null when it worked. */
  reason: string | null;
}

async function attempt<T>(tag: string, run: () => Promise<T[]>): Promise<DeskRead<T>> {
  try {
    return { ok: true, rows: await run(), reason: null };
  } catch (e: any) {
    logFail(tag, e);
    return { ok: false, rows: [], reason: reasonOf(e) };
  }
}

export interface RegisterRow {
  id: string;
  fullName: string;
  employeeCode: string | null;
  designation: string | null;
  employmentType: string | null;
  employmentStatus: string | null;
  onboardingStatus: string | null;
  isActive: boolean;
  joiningDate: string | null;
  departmentName: string | null;
}

const dateText = (v: any): string | null => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const textOrNull = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));

function mapRegister(r: any): RegisterRow {
  return {
    id: String(r.id),
    fullName: String(r.full_name || ''),
    employeeCode: textOrNull(r.employee_code),
    designation: textOrNull(r.designation),
    employmentType: textOrNull(r.employment_type),
    employmentStatus: textOrNull(r.employment_status),
    onboardingStatus: textOrNull(r.onboarding_status),
    isActive: r.is_active !== false,
    joiningDate: dateText(r.joining_date),
    departmentName: textOrNull(r.department_name),
  };
}

/** One page of the register size. The page asks for one more to know whether there is a next page. */
export const REGISTER_PAGE = 50;

/**
 * THE REGISTER, one page at a time, in name order.
 *
 * Keyset-paged on (full_name, id), which hr_employees_name_id_idx answers, so page 400 costs what page
 * 1 costs. Search is ILIKE on name and title (both carry trigram indexes in db/hr-scale-indexes.sql)
 * or an exact employee code.
 */
export async function readRegister(f: RegisterFilter): Promise<DeskRead<RegisterRow> & { more: boolean }> {
  const status: SQL = f.status === 'left' ? sql`e.is_active = false` : f.status === 'all' ? sql`true` : sql`e.is_active = true`;
  const term = f.q ? '%' + likeEscape(f.q) + '%' : '';
  const search: SQL = f.q
    ? sql`(e.full_name ILIKE ${term} OR e.designation ILIKE ${term} OR lower(e.employee_code) = lower(${f.q}))`
    : sql`true`;
  const dept: SQL = f.department ? idEq(sql`e.department_id`, f.department) : sql`true`;
  const after: SQL = f.after
    ? sql`(e.full_name, e.id) > (SELECT a.full_name, a.id FROM hr_employees a WHERE a.id = ${f.after}::uuid)`
    : sql`true`;
  const read = await attempt('readRegister', async () => rowsOf(await db.execute(sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, e.employment_type,
           e.employment_status, e.onboarding_status, e.is_active, e.joining_date,
           d.name AS department_name
      FROM hr_employees e
      LEFT JOIN departments d ON d.id::text = e.department_id::text
     WHERE ${status} AND ${search} AND ${dept} AND ${after}
     ORDER BY e.full_name ASC, e.id ASC
     LIMIT ${REGISTER_PAGE + 1}`)).map(mapRegister));
  const more = read.rows.length > REGISTER_PAGE;
  return { ...read, rows: read.rows.slice(0, REGISTER_PAGE), more };
}

export interface DepartmentOption { id: string; name: string }

/** The departments the register can filter by. Small table; capped anyway. */
export async function readDepartments(): Promise<DeskRead<DepartmentOption>> {
  return attempt('readDepartments', async () => rowsOf(await db.execute(sql`
    SELECT id::text AS id, name FROM departments ORDER BY name ASC LIMIT 300`))
    .map((r: any) => ({ id: String(r.id), name: String(r.name || r.id) })));
}

/** How many open records there are. A count, never a list. */
export async function readActiveHeadcount(): Promise<DeskRead<number>> {
  return attempt('readActiveHeadcount', async () => {
    const r = rowsOf(await db.execute(sql`SELECT COUNT(*)::int AS n FROM hr_employees WHERE is_active = true`));
    return [Number(r[0]?.n ?? 0)];
  });
}

export interface DeskRecord {
  id: string;
  fullName: string;
  employeeCode: string | null;
  designation: string | null;
  employmentType: string | null;
  employmentStatus: string | null;
  onboardingStatus: string | null;
  workMode: string | null;
  isActive: boolean;
  joiningDate: string | null;
  probationEndDate: string | null;
  confirmationDate: string | null;
  lastWorkingDay: string | null;
  exitDate: string | null;
  noticePeriodDays: number | null;
  departmentName: string | null;
  /** hr_employees.department_id as text. A slug or a UUID, depending on the database (see position-access.ts). */
  departmentId: string | null;
  /** users.id of the reporting manager — the column holds a USERS id, not an hr_employees id. */
  reportingManagerUserId: string | null;
  managerName: string | null;
  /** True when the manager's name could not be read — distinct from "no employee record carries it". */
  managerUnread: boolean;
  /** True when the read fell back to the columns certain to exist; the dates below it are then null. */
  narrow: boolean;
}

/**
 * ONE PERSON'S WORKING RECORD, by hr_employees.id. Work facts only — see rule 3 at the top.
 *
 * Two attempts: the full column list, then on 42703 (a column this database does not have) the
 * columns db/hr-schema.sql created the table with. The manager's name is a second, index-usable read,
 * because reporting_manager_id holds a users id and joining on a cast column would scan.
 */
export async function readRecord(id: string): Promise<DeskRead<DeskRecord>> {
  if (!isUuid(id)) return { ok: true, rows: [], reason: null };
  const full = sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, e.employment_type,
           e.employment_status, e.onboarding_status, e.work_mode, e.is_active, e.joining_date,
           e.probation_end_date, e.confirmation_date, e.last_working_day, e.exit_date,
           e.notice_period_days, e.reporting_manager_id::text AS reporting_manager_id,
           e.department_id::text AS department_id, d.name AS department_name
      FROM hr_employees e
      LEFT JOIN departments d ON d.id::text = e.department_id::text
     WHERE e.id = ${id}::uuid
     LIMIT 1`;
  const narrowSql = sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, e.employment_type,
           e.employment_status, e.is_active, e.joining_date,
           e.department_id::text AS department_id, d.name AS department_name
      FROM hr_employees e
      LEFT JOIN departments d ON d.id::text = e.department_id::text
     WHERE e.id = ${id}::uuid
     LIMIT 1`;
  let narrow = false;
  let raw: any[] = [];
  try {
    raw = rowsOf(await db.execute(full));
  } catch (e: any) {
    if (codeOf(e) !== '42703') {
      logFail('readRecord', e);
      return { ok: false, rows: [], reason: reasonOf(e) };
    }
    narrow = true;
    try {
      raw = rowsOf(await db.execute(narrowSql));
    } catch (e2: any) {
      logFail('readRecord (narrow)', e2);
      return { ok: false, rows: [], reason: reasonOf(e2) };
    }
  }
  const r = raw[0];
  if (!r) return { ok: true, rows: [], reason: null };
  const managerUserId = textOrNull(r.reporting_manager_id);
  let managerName: string | null = null;
  let managerUnread = false;
  if (managerUserId && isUuid(managerUserId)) {
    try {
      const m = rowsOf(await db.execute(sql`
        SELECT full_name FROM hr_employees WHERE ${idEq(sql`user_id`, managerUserId)}
         ORDER BY is_active DESC LIMIT 1`))[0];
      managerName = m ? textOrNull(m.full_name) : null;
    } catch (e: any) {
      // The record still renders; the manager line says it could not be read.
      logFail('readRecord manager', e);
      managerName = null;
      managerUnread = true;
    }
  }
  return {
    ok: true,
    reason: null,
    rows: [{
      id: String(r.id),
      fullName: String(r.full_name || ''),
      employeeCode: textOrNull(r.employee_code),
      designation: textOrNull(r.designation),
      employmentType: textOrNull(r.employment_type),
      employmentStatus: textOrNull(r.employment_status),
      onboardingStatus: textOrNull(r.onboarding_status),
      workMode: textOrNull(r.work_mode),
      isActive: r.is_active !== false,
      joiningDate: dateText(r.joining_date),
      probationEndDate: dateText(r.probation_end_date),
      confirmationDate: dateText(r.confirmation_date),
      lastWorkingDay: dateText(r.last_working_day),
      exitDate: dateText(r.exit_date),
      noticePeriodDays: r.notice_period_days === null || r.notice_period_days === undefined ? null : Number(r.notice_period_days),
      departmentName: textOrNull(r.department_name),
      departmentId: textOrNull(r.department_id),
      reportingManagerUserId: managerUserId,
      managerName,
      managerUnread,
      narrow,
    }],
  };
}

export interface StatusCount { status: string; days: number; hours: number }

/** One person's attendance from the first of the month to today: status and hours, nothing else. */
export async function readAttendanceMonth(employeeId: string, today: string): Promise<DeskRead<StatusCount>> {
  if (!isUuid(employeeId)) return { ok: true, rows: [], reason: null };
  const from = monthStartOf(today);
  return attempt('readAttendanceMonth', async () => rowsOf(await db.execute(sql`
    SELECT status, COUNT(*)::int AS days, COALESCE(SUM(work_hours), 0)::float AS hours
      FROM hr_attendance
     WHERE employee_id = ${employeeId}::uuid AND date >= ${from}::date AND date <= ${today}::date
     GROUP BY status
     ORDER BY COUNT(*) DESC`)).map((r: any) => ({
      status: String(r.status || ''),
      days: Number(r.days) || 0,
      hours: Math.round((Number(r.hours) || 0) * 10) / 10,
    })));
}

export interface LeaveLine {
  id: string;
  leaveType: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
  units: number | null;
}

/**
 * One person's recent leave requests: the type, the dates, the status and the cost. NEVER THE REASON.
 * A leave reason is where somebody writes that they are unwell, and it is not read by this desk.
 */
export async function readLeaveLines(employeeId: string): Promise<DeskRead<LeaveLine>> {
  if (!isUuid(employeeId)) return { ok: true, rows: [], reason: null };
  // day_units is the part-day column db/hr-schema.sql adds to an older table; `days` is certain to
  // exist. Asked for the first, and on 42703 for the second, so a database behind on that ALTER still
  // shows the lines rather than an error.
  const read = (units: SQL) => db.execute(sql`
    SELECT id::text AS id, leave_type, start_date, end_date, status, ${units} AS units
      FROM hr_leave_request
     WHERE employee_id = ${employeeId}::uuid
     ORDER BY start_date DESC
     LIMIT 12`);
  return attempt('readLeaveLines', async () => {
    let r: any;
    try {
      r = await read(sql`COALESCE(day_units, days)`);
    } catch (e: any) {
      if (codeOf(e) !== '42703') throw e;
      r = await read(sql`days`);
    }
    return rowsOf(r);
  }).then((res) => ({ ...res, rows: res.rows.map((r: any) => ({
      id: String(r.id),
      leaveType: String(r.leave_type || ''),
      startDate: dateText(r.start_date),
      endDate: dateText(r.end_date),
      status: String(r.status || ''),
      units: r.units === null || r.units === undefined ? null : Number(r.units),
    } as LeaveLine)) }));
}

export interface DayLine {
  id: string;
  fullName: string;
  employeeCode: string | null;
  designation: string | null;
  status: string;
  hours: number | null;
}

export interface TodaySnapshot {
  /** Open records. */
  active: number;
  /** Recorded attendance today, per status, for open records. */
  counts: { status: string; n: number }[];
  /** Open records with no attendance row today. NOT "absent" — nothing has been recorded yet. */
  notRecorded: number;
  /** On leave or marked absent today, capped at DAY_LIST_CAP. */
  away: DayLine[];
  /** The first DAY_LIST_CAP open records with nothing recorded, in name order. */
  unrecorded: DayLine[];
}

export const DAY_LIST_CAP = 200;

/**
 * TODAY ACROSS THE COMPANY, from hr_attendance: status and hours. Never the punch log.
 *
 * "Nothing recorded yet" is its own number and is never called absence. A person who has not clocked in
 * by ten has not been absent; they have not been recorded. Calling them absent would be an automated
 * finding about a person, and nothing on this desk makes one.
 */
export async function readToday(today: string): Promise<DeskRead<TodaySnapshot>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return { ok: false, rows: [], reason: 'No day to read.' };
  return attempt('readToday', async () => {
    const active = Number(rowsOf(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM hr_employees WHERE is_active = true`))[0]?.n ?? 0);
    const counts = rowsOf(await db.execute(sql`
      SELECT a.status, COUNT(*)::int AS n
        FROM hr_attendance a
        JOIN hr_employees e ON e.id = a.employee_id
       WHERE a.date = ${today}::date AND e.is_active = true
       GROUP BY a.status
       ORDER BY COUNT(*) DESC`)).map((r: any) => ({ status: String(r.status || ''), n: Number(r.n) || 0 }));
    const notRecorded = Number(rowsOf(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM hr_employees e
       WHERE e.is_active = true
         AND NOT EXISTS (SELECT 1 FROM hr_attendance a WHERE a.employee_id = e.id AND a.date = ${today}::date)`))[0]?.n ?? 0);
    const line = (r: any): DayLine => ({
      id: String(r.id),
      fullName: String(r.full_name || ''),
      employeeCode: textOrNull(r.employee_code),
      designation: textOrNull(r.designation),
      status: String(r.status || ''),
      hours: r.work_hours === null || r.work_hours === undefined ? null : Number(r.work_hours),
    });
    const away = rowsOf(await db.execute(sql`
      SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, a.status, a.work_hours
        FROM hr_attendance a
        JOIN hr_employees e ON e.id = a.employee_id
       WHERE a.date = ${today}::date AND e.is_active = true AND a.status IN ('on_leave', 'absent')
       ORDER BY a.status ASC, e.full_name ASC
       LIMIT ${DAY_LIST_CAP}`)).map(line);
    const unrecorded = rowsOf(await db.execute(sql`
      SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, '' AS status, NULL::numeric AS work_hours
        FROM hr_employees e
       WHERE e.is_active = true
         AND NOT EXISTS (SELECT 1 FROM hr_attendance a WHERE a.employee_id = e.id AND a.date = ${today}::date)
       ORDER BY e.full_name ASC, e.id ASC
       LIMIT ${DAY_LIST_CAP}`)).map(line);
    return [{ active, counts, notRecorded, away, unrecorded }];
  });
}

export interface DatedLine {
  id: string;
  fullName: string;
  employeeCode: string | null;
  designation: string | null;
  date: string | null;
}

/**
 * Open records whose last working day falls inside the horizon — including ones that have already
 * passed while the record is still open, which is an exit nobody has finished.
 */
export async function readLastWorkingDays(today: string, horizonDays = ALERT_HORIZON_DAYS): Promise<DeskRead<DatedLine>> {
  const days = Math.min(Math.max(Math.trunc(Number(horizonDays) || ALERT_HORIZON_DAYS), 1), 365);
  return attempt('readLastWorkingDays', async () => rowsOf(await db.execute(sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, e.last_working_day AS date
      FROM hr_employees e
     WHERE e.is_active = true
       AND e.last_working_day IS NOT NULL
       AND e.last_working_day <= ${today}::date + ${days}::int
     ORDER BY e.last_working_day ASC, e.full_name ASC
     LIMIT ${DAY_LIST_CAP}`)).map((r: any) => ({
      id: String(r.id),
      fullName: String(r.full_name || ''),
      employeeCode: textOrNull(r.employee_code),
      designation: textOrNull(r.designation),
      date: dateText(r.date),
    })));
}

/** Open records whose joining date is in the next 30 days. */
export async function readJoiners(today: string, aheadDays = 30): Promise<DeskRead<DatedLine>> {
  const days = Math.min(Math.max(Math.trunc(Number(aheadDays) || 30), 1), 120);
  return attempt('readJoiners', async () => rowsOf(await db.execute(sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation, e.joining_date AS date
      FROM hr_employees e
     WHERE e.is_active = true
       AND e.joining_date IS NOT NULL
       AND e.joining_date >= ${today}::date
       AND e.joining_date <= ${today}::date + ${days}::int
     ORDER BY e.joining_date ASC, e.full_name ASC
     LIMIT ${DAY_LIST_CAP}`)).map((r: any) => ({
      id: String(r.id),
      fullName: String(r.full_name || ''),
      employeeCode: textOrNull(r.employee_code),
      designation: textOrNull(r.designation),
      date: dateText(r.date),
    })));
}

// ---------------------------------------------------------------------------------------------
// Onboarding the desk can finish
// ---------------------------------------------------------------------------------------------

export interface OnboardingLine {
  id: string;
  fullName: string;
  employeeCode: string | null;
  designation: string | null;
  /** 'verified' (Checked: the desk can finish it) or 'submitted' (waiting for the check in the console). */
  stage: 'verified' | 'submitted';
}

export const ONBOARDING_LIST_CAP = 50;

/**
 * Open records whose onboarding is waiting on the people team: Checked ones first (the desk finishes
 * those, on the person's record), then Submitted ones (their bank and identity details are checked in
 * the admin console, which the desk never shows). The stage only: never the details themselves.
 * `total` is the whole count, so a list cut at the cap says how many it did not show.
 */
export async function readOnboardingQueue(): Promise<DeskRead<OnboardingLine> & { total: number; checked: number }> {
  let total = 0;
  let checked = 0;
  const r = await attempt('readOnboardingQueue', async () => rowsOf(await db.execute(sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.designation,
           COALESCE(e.onboarding_status, 'pending') AS stage,
           COUNT(*) OVER () AS total,
           COUNT(*) FILTER (WHERE COALESCE(e.onboarding_status, 'pending') = 'verified') OVER () AS checked
      FROM hr_employees e
     WHERE e.is_active = true
       AND COALESCE(e.onboarding_status, 'pending') IN ('verified', 'submitted')
     ORDER BY CASE WHEN COALESCE(e.onboarding_status, 'pending') = 'verified' THEN 0 ELSE 1 END, e.full_name ASC
     LIMIT ${ONBOARDING_LIST_CAP}`)).map((row: any) => {
      total = Number(row.total) || 0;
      checked = Number(row.checked) || 0;
      return {
        id: String(row.id),
        fullName: String(row.full_name || ''),
        employeeCode: textOrNull(row.employee_code),
        designation: textOrNull(row.designation),
        stage: (String(row.stage) === 'verified' ? 'verified' : 'submitted') as OnboardingLine['stage'],
      };
    }));
  return { ...r, total: r.ok ? total : 0, checked: r.ok ? checked : 0 };
}

// ---------------------------------------------------------------------------------------------
// The "coming due" list: contracts, probations and exits on one scale
// ---------------------------------------------------------------------------------------------

export type DueKind = 'contract' | 'probation' | 'exit';

export interface DueItem {
  kind: DueKind;
  /** hr_employees.id, so the line links to the record. */
  employeeId: string;
  name: string;
  code: string | null;
  /** What falls due, in words: "Contract ends", "Contract renewal due", "Probation ends", "Last working day". */
  what: string;
  date: string;
  daysUntil: number;
  band: AlertBand;
  /** A fact worth saying beside the line, such as "a decision is already routed". */
  note: string | null;
}

export interface DueSource {
  kind: DueKind;
  employeeId: string;
  name: string | null;
  code: string | null;
  what: string;
  date: string | null;
  note?: string | null;
}

/**
 * Put contracts, probations and last working days on one banded list, most urgent first.
 *
 * Pure. Anything with no date, or a date beyond the horizon, drops out; everything that has passed
 * stays, at the top, because a date that went by with nothing done is the one that needs somebody.
 */
export function buildDueList(sources: readonly DueSource[], today: string): DueItem[] {
  const out: DueItem[] = [];
  for (const s of sources) {
    const days = daysBetween(today, s.date);
    if (days === null) continue;
    const band = alertBand(days);
    if (!band) continue;
    out.push({
      kind: s.kind,
      employeeId: s.employeeId,
      name: s.name || 'Unnamed record',
      code: s.code,
      what: s.what,
      date: String(s.date).slice(0, 10),
      daysUntil: days,
      band,
      note: s.note ?? null,
    });
  }
  return out.sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name));
}

/** How many items fall in each band, in band order, bands with nothing omitted. */
export function bandCounts(items: readonly DueItem[]): { band: AlertBand; n: number }[] {
  const by = new Map<AlertKey, { band: AlertBand; n: number }>();
  for (const it of items) {
    const hit = by.get(it.band.key);
    if (hit) hit.n += 1; else by.set(it.band.key, { band: it.band, n: 1 });
  }
  return [...by.values()].sort((a, b) => a.band.rank - b.band.rank);
}

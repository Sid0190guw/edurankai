// src/lib/recruitment/hiring-deadlines.ts — THE HIRING CLOCK: WHAT IT READS, WHAT IT WRITES, AND ITS DAILY RUN.
//
// The rule itself (windows, working days, when an application closes, what people are told) is in
// hiring-deadline-rule.ts. This file reads the facts the rule needs, stores the owner's settings, and
// runs the daily sweep that /api/cron/hiring-deadlines calls.
//
// FOUR TABLES, created by Create module tables on /admin/setup (module 'hiring-deadlines'), never on
// a request in production:
//
//   hiring_deadline_settings    One row. Whether the clock closes anything, the day it counts from,
//                               the windows, and a version number every save increases.
//   hiring_role_priorities      A posting's priority (Normal, High, Urgent) and why.
//   hiring_deadline_extensions  Extra working days on one application, and why.
//   hiring_deadline_closures    Every application the clock closed: its window, its deadline, the
//                               status it was in, who held it, and whether the email reached the
//                               candidate. The applications table records the status; this records why.
//
// ONLY THE OWNER CHANGES ANY OF IT. The page checks settings.edit (super_admin alone) before it calls a
// writer here. Letting HR set priorities or grant extensions would be an access change for the owner
// to approve first.
//
// ONE STATEMENT CLOSES AN APPLICATION. The status change and the closure row are written together,
// and the statement asks again, at the moment of writing, everything the decision rested on: the
// status it was read in, the settings version, the extension, the priority and the level. Anything
// that changed since the read leaves the application alone until the next run.
//
// WHAT FOLLOWS A CLOSURE is the same as when a person closes one on /admin/applications/[id]: a note in
// the application's thread, the candidate's tracker moved to Closed, an email and a push to the
// candidate, and an audit row. Each is reported; none of them can undo the closure. hr/sync is not
// called: it acts on a rejection only when the application was hired, and the clock never closes one.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureOnce } from '@/lib/ensure-once';
import { civilToday } from '@/lib/page-safety';
import {
  OPEN_STATUSES, MAX_EXTRA_DAYS, DEFAULT_POLICY,
  readPolicy, policyProblems, clonePolicy, isIsoDate, isPriority, deadlineFor, deadlineState, decideClosing,
  threadNote, candidateEmail, formatDay, deadlineLine, nextDay,
  type Policy, type Priority, type Deadline, type DeadlineState, type ClosingDecision,
} from './hiring-deadline-rule';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const missingTable = (e: any): boolean => codeOf(e) === '42P01' || /relation "[^"]+" does not exist/i.test(reasonOf(e));
const missingColumn = (e: any): boolean => codeOf(e) === '42703';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null => (UUID.test(String(v || '')) ? String(v).toLowerCase() : null);
const logFail = (tag: string, e: any) => console.error('[hiring-deadlines] ' + tag + ':', reasonOf(e));

export const DEADLINES_PAGE = '/admin/recruitment/deadlines';
/** How many applications one run closes at most, so the emails stay inside what the mail server takes. */
export const CLOSE_LIMIT = 40;
/** How many open applications one read considers. More than this is reported, never silently dropped. */
export const READ_LIMIT = 2000;
/** The earliest day the owner may tell the clock to count from. */
export const EARLIEST_COUNT_FROM = '2024-01-01';

export interface Actor { userId: string; name: string }

export function ensureHiringDeadlineSchema(): Promise<void> {
  return ensureOnce('hiring_deadlines_v1', async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS hiring_deadline_settings (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      auto_close BOOLEAN NOT NULL DEFAULT FALSE,
      count_from DATE,
      policy JSONB NOT NULL DEFAULT '{}'::jsonb,
      version INT NOT NULL DEFAULT 0,
      updated_by UUID,
      updated_by_name VARCHAR(200),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS hiring_role_priorities (
      role_id UUID PRIMARY KEY,
      priority VARCHAR(10) NOT NULL,
      reason TEXT NOT NULL,
      set_by UUID,
      set_by_name VARCHAR(200),
      set_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS hiring_deadline_extensions (
      application_id UUID PRIMARY KEY,
      extra_days INT NOT NULL,
      reason TEXT NOT NULL,
      set_by UUID,
      set_by_name VARCHAR(200),
      set_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS hiring_deadline_closures (
      application_id UUID PRIMARY KEY,
      role_id UUID,
      department_id VARCHAR(50),
      level VARCHAR(20),
      band VARCHAR(12) NOT NULL,
      priority VARCHAR(10) NOT NULL,
      working_days INT NOT NULL,
      deadline_on DATE NOT NULL,
      from_status VARCHAR(20) NOT NULL,
      handler_user_id UUID,
      closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      email_sent BOOLEAN,
      email_error TEXT
    )`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS hiring_deadline_closures_closed_idx ON hiring_deadline_closures (closed_at DESC)`);
  });
}

// ---- settings -----------------------------------------------------------------------------------------

export interface DeadlineSettings {
  /** False when the row could not be read. The clock then closes nothing. */
  read: boolean;
  /** The tables do not exist yet: Create module tables has not been pressed since this shipped. */
  tableMissing: boolean;
  autoClose: boolean;
  countFrom: string | null;
  policy: Policy;
  problems: string[];
  version: number;
  updatedByName: string | null;
  updatedAt: string | null;
  reason: string | null;
}

const NOT_SET_UP = (reason: string | null): DeadlineSettings => ({
  read: true, tableMissing: true, autoClose: false, countFrom: null, policy: clonePolicy(DEFAULT_POLICY),
  problems: [], version: 0, updatedByName: null, updatedAt: null, reason,
});

export async function readSettings(): Promise<DeadlineSettings> {
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT auto_close, to_char(count_from, 'YYYY-MM-DD') AS count_from, policy, version, updated_by_name,
             to_char(updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS updated_at
        FROM hiring_deadline_settings WHERE id = 1`));
    const row = r[0];
    if (!row) return { ...NOT_SET_UP(null), tableMissing: false };
    const { policy, problems } = readPolicy(row.policy);
    const countFrom = isIsoDate(row.count_from) ? String(row.count_from) : null;
    const switchedOn = row.auto_close === true;
    // On without a day to count from would close applications for time that passed before the rule
    // existed. Treated as off, and said.
    const autoClose = switchedOn && countFrom !== null;
    const extra = switchedOn && !countFrom ? ['The clock is switched on but has no day to count from, so it closes nothing. Save the settings again.'] : [];
    return {
      read: true, tableMissing: false, autoClose, countFrom, policy, problems: [...problems, ...extra],
      version: Number.isInteger(Number(row.version)) ? Number(row.version) : 0,
      updatedByName: row.updated_by_name ? String(row.updated_by_name) : null,
      updatedAt: row.updated_at ? String(row.updated_at) : null,
      reason: null,
    };
  } catch (e: any) {
    if (missingTable(e)) return NOT_SET_UP('The hiring clock\u2019s tables do not exist yet. Press Create module tables on /admin/setup.');
    logFail('readSettings', e);
    return { ...NOT_SET_UP(reasonOf(e)), read: false, tableMissing: false };
  }
}

export interface SettingsInput { autoClose: boolean; countFrom: string | null; policy: Policy; actor: Actor; today: string }

/** What is wrong with a save, before anything is written. */
export function settingsProblems(i: SettingsInput): string[] {
  const out = [...policyProblems(i.policy)];
  if (!uuidOrNull(i.actor?.userId)) out.push('Your account could not be identified.');
  if (i.autoClose || i.countFrom) {
    if (!isIsoDate(i.countFrom)) out.push('Give the day the clock counts from.');
    else if (i.countFrom < EARLIEST_COUNT_FROM) out.push('The clock cannot count from before ' + formatDay(EARLIEST_COUNT_FROM) + '.');
    else if (isIsoDate(i.today) && i.countFrom > i.today) out.push('The clock cannot count from a day that has not come yet.');
  }
  return out;
}

export async function saveSettings(i: SettingsInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const problems = settingsProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') + ' Nothing was changed.' };
  const before = await readSettings();
  try {
    await db.execute(sql`
      INSERT INTO hiring_deadline_settings (id, auto_close, count_from, policy, version, updated_by, updated_by_name, updated_at)
      VALUES (1, ${i.autoClose}, ${i.countFrom}::date, ${JSON.stringify(i.policy)}::jsonb, 1, ${i.actor.userId}::uuid, ${i.actor.name || null}, NOW())
      ON CONFLICT (id) DO UPDATE SET
        auto_close = EXCLUDED.auto_close,
        count_from = EXCLUDED.count_from,
        policy = EXCLUDED.policy,
        version = hiring_deadline_settings.version + 1,
        updated_by = EXCLUDED.updated_by,
        updated_by_name = EXCLUDED.updated_by_name,
        updated_at = NOW()`);
  } catch (e: any) {
    if (missingTable(e)) return { ok: false, error: 'The hiring clock\u2019s tables do not exist yet. Press Create module tables on /admin/setup first. Nothing was changed.' };
    logFail('saveSettings', e);
    return { ok: false, error: 'The settings could not be saved (' + reasonOf(e) + '). Nothing was changed.' };
  }
  await audit(i.actor.userId, 'hiring_deadlines.settings', 'hiring_deadline_settings', '1', {
    before: before.read ? { autoClose: before.autoClose, countFrom: before.countFrom, policy: before.policy } : 'unread',
    after: { autoClose: i.autoClose, countFrom: i.countFrom, policy: i.policy },
  });
  return { ok: true };
}

async function audit(userId: string | null, action: string, entity: string, entityId: string, diff: Record<string, unknown>): Promise<void> {
  try {
    const { logAudit } = await import('@/lib/audit');
    const r = await logAudit({ userId, action, entity, entityId, diff });
    if (!r.ok) console.error('[hiring-deadlines] audit row not written for', action, entityId);
  } catch (e: any) {
    logFail('audit ' + action, e);
  }
}

// ---- priorities and extensions ------------------------------------------------------------------------

export interface PriorityRow { roleId: string; priority: Priority; reason: string; setByName: string | null; setAt: string | null }

export async function readRolePriorities(): Promise<{ read: boolean; tableMissing: boolean; rows: PriorityRow[]; reason: string | null }> {
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT role_id::text AS role_id, priority, reason, set_by_name,
             to_char(set_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS set_at
        FROM hiring_role_priorities`));
    return {
      read: true, tableMissing: false, reason: null,
      rows: r.filter((x) => isPriority(x.priority) && uuidOrNull(x.role_id)).map((x) => ({
        roleId: String(x.role_id).toLowerCase(), priority: x.priority as Priority, reason: String(x.reason || ''),
        setByName: x.set_by_name ? String(x.set_by_name) : null, setAt: x.set_at ? String(x.set_at) : null,
      })),
    };
  } catch (e: any) {
    if (missingTable(e)) return { read: true, tableMissing: true, rows: [], reason: null };
    logFail('readRolePriorities', e);
    return { read: false, tableMissing: false, rows: [], reason: reasonOf(e) };
  }
}

const reasonProblem = (reason: string): string | null =>
  reason.trim().length < 5 ? 'Write the reason (at least five characters).' : reason.length > 500 ? 'Keep the reason under 500 characters.' : null;

export async function setRolePriority(i: { roleId: string; priority: unknown; reason: string; actor: Actor }): Promise<{ ok: true } | { ok: false; error: string }> {
  const roleId = uuidOrNull(i.roleId);
  if (!roleId) return { ok: false, error: 'That posting could not be identified. Nothing was changed.' };
  if (!isPriority(i.priority)) return { ok: false, error: 'Choose Normal, High or Urgent. Nothing was changed.' };
  if (!uuidOrNull(i.actor?.userId)) return { ok: false, error: 'Your account could not be identified. Nothing was changed.' };
  const reason = String(i.reason || '');
  const rp = reasonProblem(reason);
  if (rp) return { ok: false, error: rp + ' Nothing was changed.' };
  try {
    const r = rowsOf(await db.execute(sql`
      INSERT INTO hiring_role_priorities (role_id, priority, reason, set_by, set_by_name, set_at)
      SELECT r.id, ${i.priority}, ${reason.trim()}, ${i.actor.userId}::uuid, ${i.actor.name || null}, NOW()
        FROM roles r WHERE r.id = ${roleId}::uuid
      ON CONFLICT (role_id) DO UPDATE SET priority = EXCLUDED.priority, reason = EXCLUDED.reason,
        set_by = EXCLUDED.set_by, set_by_name = EXCLUDED.set_by_name, set_at = NOW()
      RETURNING role_id::text AS role_id`));
    if (!r.length) return { ok: false, error: 'That posting no longer exists. Nothing was changed.' };
  } catch (e: any) {
    if (missingTable(e)) return { ok: false, error: 'The hiring clock\u2019s tables do not exist yet. Press Create module tables on /admin/setup first. Nothing was changed.' };
    logFail('setRolePriority', e);
    return { ok: false, error: 'The priority could not be saved (' + reasonOf(e) + '). Nothing was changed.' };
  }
  await audit(i.actor.userId, 'hiring_deadlines.priority', 'role', roleId, { priority: i.priority, reason: reason.trim() });
  return { ok: true };
}

export async function setExtension(i: { applicationId: string; extraDays: unknown; reason: string; actor: Actor }): Promise<{ ok: true; removed: boolean } | { ok: false; error: string }> {
  const appId = uuidOrNull(i.applicationId);
  if (!appId) return { ok: false, error: 'That application could not be identified. Nothing was changed.' };
  const s = String(i.extraDays ?? '').trim();
  const n = /^\d{1,2}$/.test(s) ? Number(s) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MAX_EXTRA_DAYS) return { ok: false, error: 'Give from 0 to ' + MAX_EXTRA_DAYS + ' extra working days (0 removes the extension). Nothing was changed.' };
  if (!uuidOrNull(i.actor?.userId)) return { ok: false, error: 'Your account could not be identified. Nothing was changed.' };
  const reason = String(i.reason || '');
  const rp = reasonProblem(reason);
  if (rp) return { ok: false, error: rp + ' Nothing was changed.' };
  try {
    if (n === 0) {
      await db.execute(sql`DELETE FROM hiring_deadline_extensions WHERE application_id = ${appId}::uuid`);
    } else {
      // Only for an application that is still open: an outcome already recorded has no deadline left.
      const r = rowsOf(await db.execute(sql`
        INSERT INTO hiring_deadline_extensions (application_id, extra_days, reason, set_by, set_by_name, set_at)
        SELECT a.id, ${n}, ${reason.trim()}, ${i.actor.userId}::uuid, ${i.actor.name || null}, NOW()
          FROM applications a
         WHERE a.id = ${appId}::uuid AND a.status::text IN (${sql.join(OPEN_STATUSES.map((x) => sql`${x}`), sql`, `)})
        ON CONFLICT (application_id) DO UPDATE SET extra_days = EXCLUDED.extra_days, reason = EXCLUDED.reason,
          set_by = EXCLUDED.set_by, set_by_name = EXCLUDED.set_by_name, set_at = NOW()
        RETURNING application_id::text AS application_id`));
      if (!r.length) return { ok: false, error: 'That application is not open any more (an outcome is recorded), so it has no deadline to extend. Nothing was changed.' };
    }
  } catch (e: any) {
    if (missingTable(e)) return { ok: false, error: 'The hiring clock\u2019s tables do not exist yet. Press Create module tables on /admin/setup first. Nothing was changed.' };
    logFail('setExtension', e);
    return { ok: false, error: 'The extension could not be saved (' + reasonOf(e) + '). Nothing was changed.' };
  }
  await audit(i.actor.userId, 'hiring_deadlines.extension', 'application', appId, { extraDays: n, reason: reason.trim() });
  return { ok: true, removed: n === 0 };
}

// ---- the facts ----------------------------------------------------------------------------------------

export async function readHolidaySet(fromIso: string, toIso: string): Promise<{ read: boolean; days: Set<string>; reason: string | null }> {
  if (!isIsoDate(fromIso) || !isIsoDate(toIso)) return { read: false, days: new Set(), reason: 'no date range' };
  const run = async (withOptional: boolean) => rowsOf(await db.execute(withOptional
    ? sql`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d FROM hr_holidays
           WHERE department_id IS NULL AND is_optional = false
             AND holiday_date BETWEEN ${fromIso}::date AND ${toIso}::date`
    : sql`SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d FROM hr_holidays
           WHERE department_id IS NULL
             AND holiday_date BETWEEN ${fromIso}::date AND ${toIso}::date`));
  try {
    return { read: true, days: new Set((await run(true)).map((r) => String(r.d))), reason: null };
  } catch (e: any) {
    // No holiday table means no holiday was ever recorded: every weekday is a working day.
    if (missingTable(e)) return { read: true, days: new Set(), reason: null };
    if (missingColumn(e)) {
      // An older table without is_optional. Every organisation-wide holiday then counts, which only
      // ever lengthens a window.
      try { return { read: true, days: new Set((await run(false)).map((r) => String(r.d))), reason: null }; } catch (e2: any) { logFail('readHolidaySet (narrow)', e2); return { read: false, days: new Set(), reason: reasonOf(e2) }; }
    }
    logFail('readHolidaySet', e);
    return { read: false, days: new Set(), reason: reasonOf(e) };
  }
}

export interface OpenApplication {
  id: string;
  number: string | null;
  name: string;
  firstName: string;
  email: string;
  applicantUserId: string | null;
  roleId: string | null;
  roleTitle: string;
  departmentId: string | null;
  level: string | null;
  submittedOn: string | null;
  status: string;
  handlerUserId: string | null;
  handlerName: string | null;
  priority: Priority;
  extraDays: number;
  closedBefore: boolean;
}

function mapApplication(r: any): OpenApplication {
  const extra = Number(r.extra_days);
  return {
    id: String(r.id).toLowerCase(),
    number: r.application_number ? String(r.application_number) : null,
    name: ((r.first_name || '') + ' ' + (r.last_name || '')).trim() || 'Applicant',
    firstName: String(r.first_name || '').trim(),
    email: String(r.email || '').trim(),
    applicantUserId: uuidOrNull(r.applicant_user_id),
    roleId: uuidOrNull(r.role_id),
    roleTitle: String(r.role_title || r.role_title_snapshot || '').trim(),
    departmentId: r.department_id ? String(r.department_id) : null,
    level: r.level ? String(r.level) : null,
    submittedOn: isIsoDate(r.submitted_on) ? String(r.submitted_on) : null,
    status: String(r.status || ''),
    handlerUserId: uuidOrNull(r.handler_user_id),
    handlerName: r.handler_name ? String(r.handler_name) : null,
    priority: isPriority(r.priority) ? (r.priority as Priority) : 'normal',
    extraDays: Number.isInteger(extra) && extra > 0 ? Math.min(extra, MAX_EXTRA_DAYS) : 0,
    closedBefore: r.closed_before === true,
  };
}

const OPEN_IN = () => sql.join(OPEN_STATUSES.map((x) => sql`${x}`), sql`, `);

/**
 * Every open application with what its deadline depends on. `complete` is false when the clock's own
 * tables could not be joined, so priorities, extensions and earlier closures are unknown: the
 * deadlines shown are then the plain windows, and the sweep closes nothing.
 */
export async function readOpenApplications(onlyId?: string): Promise<{ read: boolean; complete: boolean; rows: OpenApplication[]; truncated: boolean; reason: string | null }> {
  const only = onlyId ? uuidOrNull(onlyId) : null;
  if (onlyId && !only) return { read: true, complete: true, rows: [], truncated: false, reason: null };
  const where = only ? sql`a.id = ${only}::uuid AND ` : sql``;
  const full = sql`
    SELECT a.id::text AS id, a.application_number, a.first_name, a.last_name, a.email,
           a.applicant_user_id::text AS applicant_user_id, a.status::text AS status,
           to_char(GREATEST(a.created_at, COALESCE(a.fee_paid_at, a.created_at)) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS submitted_on,
           a.role_id::text AS role_id, r.title AS role_title, a.role_title_snapshot, r.department_id,
           COALESCE(r.level::text, a.level::text) AS level,
           COALESCE(a.assigned_reviewer_id, a.reviewed_by_user_id)::text AS handler_user_id, hu.name AS handler_name,
           p.priority, x.extra_days, (c.application_id IS NOT NULL) AS closed_before
      FROM applications a
      LEFT JOIN roles r ON r.id = a.role_id
      LEFT JOIN users hu ON hu.id = COALESCE(a.assigned_reviewer_id, a.reviewed_by_user_id)
      LEFT JOIN hiring_role_priorities p ON p.role_id = a.role_id
      LEFT JOIN hiring_deadline_extensions x ON x.application_id = a.id
      LEFT JOIN hiring_deadline_closures c ON c.application_id = a.id
     WHERE ${where}a.status::text IN (${OPEN_IN()}) AND a.is_archived = false AND a.deleted_at IS NULL
     ORDER BY a.created_at ASC
     LIMIT ${READ_LIMIT + 1}`;
  const plain = sql`
    SELECT a.id::text AS id, a.application_number, a.first_name, a.last_name, a.email,
           a.applicant_user_id::text AS applicant_user_id, a.status::text AS status,
           to_char(GREATEST(a.created_at, COALESCE(a.fee_paid_at, a.created_at)) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS submitted_on,
           a.role_id::text AS role_id, r.title AS role_title, a.role_title_snapshot, r.department_id,
           COALESCE(r.level::text, a.level::text) AS level,
           COALESCE(a.assigned_reviewer_id, a.reviewed_by_user_id)::text AS handler_user_id, hu.name AS handler_name,
           NULL::text AS priority, NULL::int AS extra_days, false AS closed_before
      FROM applications a
      LEFT JOIN roles r ON r.id = a.role_id
      LEFT JOIN users hu ON hu.id = COALESCE(a.assigned_reviewer_id, a.reviewed_by_user_id)
     WHERE ${where}a.status::text IN (${OPEN_IN()}) AND a.is_archived = false AND a.deleted_at IS NULL
     ORDER BY a.created_at ASC
     LIMIT ${READ_LIMIT + 1}`;
  const shape = (r: any[], complete: boolean, reason: string | null) => ({
    read: true, complete, truncated: r.length > READ_LIMIT, reason,
    rows: r.slice(0, READ_LIMIT).map(mapApplication),
  });
  try {
    return shape(rowsOf(await db.execute(full)), true, null);
  } catch (e: any) {
    if (!missingTable(e)) {
      logFail('readOpenApplications', e);
      return { read: false, complete: false, rows: [], truncated: false, reason: reasonOf(e) };
    }
    try {
      return shape(rowsOf(await db.execute(plain)), false, 'The hiring clock\u2019s tables do not exist yet, so priorities and extensions are not applied.');
    } catch (e2: any) {
      logFail('readOpenApplications (plain)', e2);
      return { read: false, complete: false, rows: [], truncated: false, reason: reasonOf(e2) };
    }
  }
}

// ---- the assessment both the page and the sweep use ---------------------------------------------------

export interface AssessedApplication extends OpenApplication {
  deadline: Deadline;
  state: { state: DeadlineState; workingDaysLeft: number; workingDaysOver: number } | null;
  decision: ClosingDecision;
}

export interface Assessment {
  today: string;
  settings: DeadlineSettings;
  holidaysRead: boolean;
  holidays: Set<string>;
  apps: { read: boolean; complete: boolean; truncated: boolean; reason: string | null };
  rows: AssessedApplication[];
}

function addDays(iso: string, n: number): string {
  let d = iso;
  for (let i = 0; i < n; i++) d = nextDay(d);
  return d;
}

export async function assess(today: string, onlyId?: string): Promise<Assessment> {
  const settings = await readSettings();
  const apps = await readOpenApplications(onlyId);
  const starts = apps.rows.map((a) => a.submittedOn).filter((d): d is string => !!d);
  if (settings.countFrom) starts.push(settings.countFrom);
  const from = starts.length ? starts.reduce((m, d) => (d < m ? d : m)) : today;
  const latest = starts.length ? starts.reduce((m, d) => (d > m ? d : m), today) : today;
  // The longest window is 60 working days plus 30 extra: 200 calendar days covers it with holidays.
  const hol = apps.rows.length ? await readHolidaySet(from, addDays(latest, 200)) : { read: true, days: new Set<string>(), reason: null };
  const rows: AssessedApplication[] = apps.rows.map((a) => {
    const deadline = deadlineFor({
      submittedOn: a.submittedOn, countFrom: settings.countFrom, level: a.level, priority: a.priority,
      extraDays: a.extraDays, policy: settings.policy, holidays: hol.days,
    });
    const state = deadline.timed ? deadlineState(today, deadline.deadlineOn, hol.days) : null;
    const decision = decideClosing({
      settingsRead: settings.read, autoClose: settings.autoClose, holidaysRead: hol.read,
      status: a.status, archived: false, deleted: false, closedBefore: a.closedBefore, deadline, today,
    });
    return { ...a, deadline, state, decision };
  });
  return {
    today, settings, holidaysRead: hol.read, holidays: hol.days,
    apps: { read: apps.read, complete: apps.complete, truncated: apps.truncated, reason: apps.reason }, rows,
  };
}

/** One sentence for the application page, or null when the application has no deadline to show. */
export async function deadlineNoteFor(applicationId: string, today = civilToday()): Promise<{ tone: 'ok' | 'warn' | 'bad' | 'muted'; text: string } | null> {
  const id = uuidOrNull(applicationId);
  if (!id) return null;
  try {
    const c = rowsOf(await db.execute(sql`
      SELECT to_char(closed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS closed_on,
             to_char(deadline_on, 'YYYY-MM-DD') AS deadline_on, working_days
        FROM hiring_deadline_closures WHERE application_id = ${id}::uuid`));
    if (c[0]) {
      return {
        tone: 'muted',
        text: 'Closed by the hiring clock on ' + formatDay(String(c[0].closed_on)) + ': no decision was recorded by '
          + formatDay(String(c[0].deadline_on)) + ' (' + Number(c[0].working_days) + ' working days). If a person reopened it since, the clock leaves it alone.',
      };
    }
  } catch (e: any) {
    if (!missingTable(e)) logFail('deadlineNoteFor (closure)', e);
  }
  const a = await assess(today, id);
  // Asked before the row: a failed read returns no row, and silence would look like "no deadline".
  // Unread settings would mean the default windows, which may not be the owner's.
  if (!a.apps.read || !a.settings.read) return { tone: 'muted', text: 'The hiring deadline could not be worked out just now.' };
  const row = a.rows[0];
  if (!row) return null;
  if (!a.holidaysRead) return { tone: 'muted', text: 'The hiring deadline could not be worked out just now.' };
  const text = deadlineLine(row.deadline, row.state, a.settings.autoClose);
  const tone = !row.deadline.timed ? 'warn' : row.state?.state === 'overdue' ? 'bad' : row.state?.state === 'on-track' ? 'ok' : 'warn';
  return { tone, text };
}

// ---- the daily run ------------------------------------------------------------------------------------

export interface SweepReport {
  ok: boolean;
  dryRun: boolean;
  today: string;
  notSetUp: boolean;
  autoClose: boolean;
  examined: number;
  overdue: number;
  closed: number;
  wouldClose: number;
  raced: number;
  failed: number;
  /** Past their deadline and left for the next run because of CLOSE_LIMIT. */
  remaining: number;
  untimed: number;
  dueSoon: number;
  emailed: number;
  emailFailed: number;
  notified: number;
  truncated: boolean;
  errors: string[];
}

export async function runHiringDeadlineSweep(opts: { today?: string; dryRun?: boolean; limit?: number } = {}): Promise<SweepReport> {
  const today = opts.today && isIsoDate(opts.today) ? opts.today : civilToday();
  const dryRun = opts.dryRun === true;
  const limit = Number.isInteger(opts.limit) && (opts.limit as number) > 0 ? Math.min(opts.limit as number, CLOSE_LIMIT) : CLOSE_LIMIT;
  const report: SweepReport = {
    ok: true, dryRun, today, notSetUp: false, autoClose: false, examined: 0, overdue: 0, closed: 0, wouldClose: 0,
    raced: 0, failed: 0, remaining: 0, untimed: 0, dueSoon: 0, emailed: 0, emailFailed: 0, notified: 0, truncated: false, errors: [],
  };
  const a = await assess(today);
  report.notSetUp = a.settings.tableMissing;
  report.autoClose = a.settings.autoClose;
  report.truncated = a.apps.truncated;
  if (!a.settings.read) { report.ok = false; report.errors.push('settings could not be read: ' + (a.settings.reason || 'unknown')); return report; }
  if (!a.apps.read) { report.ok = false; report.errors.push('open applications could not be read: ' + (a.apps.reason || 'unknown')); return report; }
  if (!a.holidaysRead) { report.ok = false; report.errors.push('the holiday calendar could not be read, so nothing was closed'); }
  if (a.apps.truncated) report.errors.push('more than ' + READ_LIMIT + ' open applications: only the oldest ' + READ_LIMIT + ' were examined');

  report.examined = a.rows.length;
  const toClose = a.rows.filter((r) => r.decision === 'close');
  report.overdue = a.rows.filter((r) => r.state?.state === 'overdue' && r.decision !== 'reopened').length;
  report.wouldClose = a.rows.filter((r) => r.decision === 'switched-off').length;
  report.untimed = a.rows.filter((r) => r.decision === 'untimed').length;
  const dueSoon = a.rows.filter((r) => r.decision === 'not-due' && (r.state?.state === 'due-soon' || r.state?.state === 'due-today'));
  report.dueSoon = dueSoon.length;
  if (dryRun) { report.wouldClose += toClose.length; return report; }

  if (toClose.length && !a.apps.complete) {
    report.errors.push('priorities, extensions and earlier closures could not be read, so nothing was closed');
  } else if (toClose.length) {
    const ordered = toClose.slice().sort((x, y) => ((x.deadline.timed ? x.deadline.deadlineOn : '') < (y.deadline.timed ? y.deadline.deadlineOn : '') ? -1 : 1));
    const batch = ordered.slice(0, limit);
    report.remaining = ordered.length - batch.length;
    for (const row of batch) {
      const r = await closeOne(row, a.settings.version);
      if (r.outcome === 'closed') {
        report.closed++;
        if (r.emailed === true) report.emailed++;
        else if (r.emailed === false) report.emailFailed++;
        report.errors.push(...r.warnings);
      } else if (r.outcome === 'raced') {
        report.raced++;
      } else {
        report.failed++;
        report.errors.push(row.id + ': ' + (r.error || 'not closed'));
      }
    }
  }

  if (a.settings.autoClose) report.notified = await headsUp(dueSoon, report.closed);
  if (report.failed > 0) report.ok = false;
  return report;
}

type CloseResult = { outcome: 'closed'; emailed: boolean | null; warnings: string[] } | { outcome: 'raced' } | { outcome: 'failed'; error: string };

/** Closes one application in one statement that re-asks everything the decision rested on. */
export async function closeOne(row: AssessedApplication, settingsVersion: number): Promise<CloseResult> {
  const d = row.deadline;
  if (!d.timed) return { outcome: 'failed', error: 'no deadline' };
  let closedId: string | null = null;
  try {
    const r = rowsOf(await db.execute(sql`
      WITH closed AS (
        UPDATE applications SET status = 'rejected', updated_at = NOW()
         WHERE id = ${row.id}::uuid
           AND status::text = ${row.status}
           AND is_archived = false
           AND deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM hiring_deadline_closures c WHERE c.application_id = ${row.id}::uuid)
           AND EXISTS (SELECT 1 FROM hiring_deadline_settings s WHERE s.id = 1 AND s.auto_close = true AND s.version = ${settingsVersion})
           AND COALESCE((SELECT x.extra_days FROM hiring_deadline_extensions x WHERE x.application_id = ${row.id}::uuid), 0) = ${row.extraDays}
           AND COALESCE((SELECT p.priority FROM hiring_role_priorities p WHERE p.role_id = applications.role_id), 'normal') = ${row.priority}
           AND COALESCE((SELECT rr.level::text FROM roles rr WHERE rr.id = applications.role_id), applications.level::text) IS NOT DISTINCT FROM ${row.level}
         RETURNING id, role_id
      )
      INSERT INTO hiring_deadline_closures
        (application_id, role_id, department_id, level, band, priority, working_days, deadline_on, from_status, handler_user_id)
      SELECT closed.id, closed.role_id, ${row.departmentId}, ${row.level}, ${d.band}, ${d.priority}, ${d.days + d.extraDays},
             ${d.deadlineOn}::date, ${row.status}, ${row.handlerUserId}::uuid
        FROM closed
      RETURNING application_id::text AS application_id`));
    closedId = r[0]?.application_id ? String(r[0].application_id) : null;
  } catch (e: any) {
    logFail('closeOne ' + row.id, e);
    return { outcome: 'failed', error: reasonOf(e) };
  }
  if (!closedId) return { outcome: 'raced' };

  const warnings: string[] = [];
  const note = threadNote(d);
  try {
    await db.execute(sql`
      INSERT INTO application_messages (application_id, sender_user_id, sender_role, sender_name, body, is_system)
      VALUES (${row.id}::uuid, NULL, 'system', 'System', ${note}, true)`);
  } catch (e: any) {
    logFail('thread note ' + row.id, e);
    warnings.push(row.id + ': closed, but the note in its thread was not written (' + reasonOf(e) + ')');
  }
  try {
    const { advanceStage } = await import('@/lib/application-stages');
    const moved = await advanceStage({ applicationId: row.id, toStage: 'decision_no', actorUserId: null, actorName: 'Hiring clock', note: 'Closed automatically: no decision by ' + formatDay(d.deadlineOn) + '.' });
    if (!moved.ok) warnings.push(row.id + ': closed, but the candidate\u2019s tracker did not move (' + (moved.error || 'unknown') + ')');
  } catch (e: any) {
    logFail('tracker ' + row.id, e);
    warnings.push(row.id + ': closed, but the candidate\u2019s tracker did not move (' + reasonOf(e) + ')');
  }

  let emailed: boolean | null = null;
  let emailError: string | null = null;
  if (row.email) {
    try {
      const { sendEmail, brandedEmail } = await import('@/lib/email');
      const { publicUrl } = await import('@/lib/public-origin');
      const m = candidateEmail({ firstName: row.firstName, roleTitle: row.roleTitle, days: d.days, extraDays: d.extraDays, band: d.band, deadlineOn: d.deadlineOn });
      const sent = await sendEmail({
        to: row.email,
        subject: m.subject,
        html: brandedEmail({ preheader: m.preheader, heading: m.heading, body: m.bodyHtml, ctaText: 'Open my application', ctaUrl: publicUrl('/portal/applications/' + row.id) }),
      });
      emailed = sent.ok === true;
      if (!emailed) emailError = sent.error || 'the mail server did not accept it';
    } catch (e: any) {
      emailed = false;
      emailError = reasonOf(e);
    }
  } else {
    emailError = 'no email address on the application';
  }
  try {
    await db.execute(sql`UPDATE hiring_deadline_closures SET email_sent = ${emailed}, email_error = ${emailError} WHERE application_id = ${row.id}::uuid`);
  } catch (e: any) {
    logFail('email outcome ' + row.id, e);
  }
  if (row.applicantUserId) {
    try {
      const { pushApplicant } = await import('@/lib/push');
      await pushApplicant.statusChanged(row.applicantUserId, row.roleTitle || 'Your application', 'Closed', row.id);
    } catch (e: any) {
      logFail('push ' + row.id, e);
    }
  }
  await audit(null, 'application.closed_by_deadline', 'application', row.id, {
    fromStatus: row.status, band: d.band, priority: d.priority, workingDays: d.days + d.extraDays,
    deadlineOn: d.deadlineOn, handlerUserId: row.handlerUserId, emailed,
  });
  return { outcome: 'closed', emailed, warnings };
}

/**
 * The heads-up: each person holding applications due within the next few working days is told once a
 * day, and applications nobody holds go to the people who receive new applications. Counts and the
 * earliest day only; the names are on the page behind the link.
 */
async function headsUp(dueSoon: AssessedApplication[], closedToday: number): Promise<number> {
  let sent = 0;
  try {
    const { notifyUser, notifyAllAdmins } = await import('@/lib/notify');
    const byHandler = new Map<string, AssessedApplication[]>();
    const unheld: AssessedApplication[] = [];
    for (const r of dueSoon) {
      if (r.handlerUserId) byHandler.set(r.handlerUserId, [...(byHandler.get(r.handlerUserId) || []), r]);
      else unheld.push(r);
    }
    const earliest = (rows: AssessedApplication[]) => rows.map((r) => (r.deadline.timed ? r.deadline.deadlineOn : '')).filter(Boolean).sort()[0] || '';
    for (const [userId, rows] of byHandler) {
      const ok = await notifyUser(userId, {
        title: rows.length + ' application' + (rows.length === 1 ? '' : 's') + ' to decide soon',
        body: 'The earliest must be decided by ' + formatDay(earliest(rows)) + '. An application with no decision by its deadline closes automatically.',
        type: 'application', actionUrl: DEADLINES_PAGE + '?show=due', entityType: 'hiring_deadline',
      });
      if (ok) sent++;
    }
    if (unheld.length) {
      await notifyAllAdmins({
        title: unheld.length + ' unassigned application' + (unheld.length === 1 ? '' : 's') + ' near the hiring deadline',
        body: 'The earliest must be decided by ' + formatDay(earliest(unheld)) + '. Nobody is assigned to them.',
        type: 'application', audience: 'new_application', actionUrl: DEADLINES_PAGE + '?show=due', entityType: 'hiring_deadline',
      });
      sent++;
    }
    if (closedToday > 0) {
      await notifyAllAdmins({
        title: 'The hiring clock closed ' + closedToday + ' application' + (closedToday === 1 ? '' : 's'),
        body: 'No decision was recorded within the window. Each candidate was told why; see the list for any email that did not go.',
        type: 'application', audience: 'new_application', actionUrl: DEADLINES_PAGE + '?show=closed', entityType: 'hiring_deadline',
      });
      sent++;
    }
  } catch (e: any) {
    logFail('headsUp', e);
  }
  return sent;
}

// ---- what the page lists besides the open applications ------------------------------------------------

export interface ClosureRow {
  applicationId: string;
  name: string;
  roleTitle: string;
  departmentId: string | null;
  band: string;
  priority: string;
  workingDays: number;
  deadlineOn: string;
  closedOn: string;
  fromStatus: string;
  handlerUserId: string | null;
  handlerName: string | null;
  emailSent: boolean | null;
  emailError: string | null;
  statusNow: string;
}

export async function readClosures(sinceIso: string): Promise<{ read: boolean; tableMissing: boolean; rows: ClosureRow[]; reason: string | null }> {
  if (!isIsoDate(sinceIso)) return { read: false, tableMissing: false, rows: [], reason: 'no date' };
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT c.application_id::text AS application_id, a.first_name, a.last_name,
             COALESCE(ro.title, a.role_title_snapshot) AS role_title, c.department_id, c.band, c.priority,
             c.working_days, to_char(c.deadline_on, 'YYYY-MM-DD') AS deadline_on,
             to_char(c.closed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS closed_on, c.from_status,
             c.handler_user_id::text AS handler_user_id, hu.name AS handler_name, c.email_sent, c.email_error,
             a.status::text AS status_now
        FROM hiring_deadline_closures c
        LEFT JOIN applications a ON a.id = c.application_id
        LEFT JOIN roles ro ON ro.id = c.role_id
        LEFT JOIN users hu ON hu.id = c.handler_user_id
       WHERE c.closed_at >= ${sinceIso}::date
       ORDER BY c.closed_at DESC
       LIMIT 500`));
    return {
      read: true, tableMissing: false, reason: null,
      rows: r.map((x) => ({
        applicationId: String(x.application_id), name: ((x.first_name || '') + ' ' + (x.last_name || '')).trim() || 'Applicant',
        roleTitle: String(x.role_title || ''), departmentId: x.department_id ? String(x.department_id) : null,
        band: String(x.band || ''), priority: String(x.priority || ''), workingDays: Number(x.working_days) || 0,
        deadlineOn: String(x.deadline_on || ''), closedOn: String(x.closed_on || ''), fromStatus: String(x.from_status || ''),
        handlerUserId: uuidOrNull(x.handler_user_id), handlerName: x.handler_name ? String(x.handler_name) : null,
        emailSent: x.email_sent === true ? true : x.email_sent === false ? false : null,
        emailError: x.email_error ? String(x.email_error) : null, statusNow: String(x.status_now || ''),
      })),
    };
  } catch (e: any) {
    if (missingTable(e)) return { read: true, tableMissing: true, rows: [], reason: null };
    logFail('readClosures', e);
    return { read: false, tableMissing: false, rows: [], reason: reasonOf(e) };
  }
}

export interface PostingRow { roleId: string; title: string; departmentId: string | null; level: string | null; isOpen: boolean; openApplications: number }

/** Postings that are open or still hold open applications: the ones a priority can matter for. */
export async function readPostings(): Promise<{ read: boolean; rows: PostingRow[]; reason: string | null }> {
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT r.id::text AS id, r.title, r.department_id, r.level::text AS level, r.is_open,
             COUNT(a.id) FILTER (WHERE a.status::text IN (${OPEN_IN()}) AND a.is_archived = false AND a.deleted_at IS NULL)::int AS open_applications
        FROM roles r
        LEFT JOIN applications a ON a.role_id = r.id
       GROUP BY r.id, r.title, r.department_id, r.level, r.is_open
      HAVING r.is_open OR COUNT(a.id) FILTER (WHERE a.status::text IN (${OPEN_IN()}) AND a.is_archived = false AND a.deleted_at IS NULL) > 0
       ORDER BY 6 DESC, r.title ASC
       LIMIT 400`));
    return {
      read: true, reason: null,
      rows: r.map((x) => ({
        roleId: String(x.id).toLowerCase(), title: String(x.title || ''), departmentId: x.department_id ? String(x.department_id) : null,
        level: x.level ? String(x.level) : null, isOpen: x.is_open === true, openApplications: Number(x.open_applications) || 0,
      })),
    };
  } catch (e: any) {
    logFail('readPostings', e);
    return { read: false, rows: [], reason: reasonOf(e) };
  }
}

/** Department ids to names, for display. An unreadable list leaves the ids showing. */
export async function readDepartmentNames(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    for (const r of rowsOf(await db.execute(sql`SELECT id, name FROM departments`))) out.set(String(r.id), String(r.name || r.id));
  } catch (e: any) {
    logFail('readDepartmentNames', e);
  }
  return out;
}

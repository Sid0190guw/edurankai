// src/lib/hr/absence-switch.ts — THE ABSENCE SWITCH: WHO IS WARNED, WHOSE SIGN-IN GOES OFF, AND WHO PUTS IT BACK.
//
// The judgement is in src/lib/hr/absence-switch-rule.ts and the counting of days in
// src/lib/attendance-lapse.ts. This file reads what those two need, does what they decide, and keeps the
// record. Three callers:
//
//   /api/cron/hr-sweep                       runAbsenceSwitch() every morning, after the lapse sweep, with
//                                            the same assessment, so the two can never disagree about a day.
//   /admin/hr/attendance/absence-switch      the owner's switch, a preview, and every switch-off.
//   /portal/manager/sign-ins                 the lead's list, and the button that switches a sign-in back on.
//
// IT DOES NOTHING UNTIL THE OWNER TURNS IT ON, and it counts no day before the day it was turned on.
//
// NOTHING HERE THROWS. Every read and write returns a sentence on failure. A read that fails stops the
// run before anybody is switched off: a leave request that could not be read must not turn into a day of
// absence. Every wait is bounded, because nobody is watching when the sweep runs.
//
// `const` IS NOT HOISTED: every constant and helper sits above its first reader.
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { withDbTimeout } from '@/lib/db-timeout';
import { idIn } from '@/lib/workforce/scale';
import { assessAll, DEFAULT_LAPSE_DAYS, type AssessAllResult } from '@/lib/attendance-lapse';
import { resolveEngagementPolicy } from '@/lib/engagement-policy';
import { underViewerIdsSql, headedDepartmentSql, orgGraphReady } from '@/lib/workforce/people-under';
import { sendEmail, brandedEmail } from '@/lib/email';
import { notifyUser } from '@/lib/notify';
import { logAudit } from '@/lib/audit';
import { publicUrl } from '@/lib/public-origin';
import {
  ABSENCE_WARN_DAYS, isIsoDay, switchDecision, switchSettingsProblems, restoreRefusal, seesEverySwitchOff,
  warningNotice, switchOffNotice, restoredNotice, leadNotice, noticeHtml, noticeText, escapeHtml,
  type SwitchDecision, type SwitchCandidate, type RestoreRelation, type Notice,
} from '@/lib/hr/absence-switch-rule';

const SWITCH_DB_MS = 5000;
const IDS_PER_STATEMENT = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEAD_PAGE = '/portal/manager/sign-ins';
const REPLY_TO = 'hr@edurankai.in';

export const NOT_SET_UP = 'The absence switch\u2019s tables do not exist yet. The owner presses Create module tables on /admin/setup.';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const missingTable = (e: any): boolean => codeOf(e) === '42P01';
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Up to two distinct addresses, in the order given: the person's own address first. */
function addresses(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of list) {
    const a = str(v).trim();
    if (a.includes('@') && !out.some((x) => x.toLowerCase() === a.toLowerCase())) out.push(a);
    if (out.length >= 2) break;
  }
  return out;
}

function logFail(where: string, e: any): void {
  console.error('[absence-switch] ' + where + ':', why(e), codeOf(e) ? 'sqlstate=' + codeOf(e) : '');
}

// -------------------------------------------------------------------------------------------------
// THE OWNER'S SWITCH
// -------------------------------------------------------------------------------------------------

export interface SwitchSettings {
  /** False when the row could not be read. The run then does nothing, and says so. */
  read: boolean;
  /** The tables do not exist yet. */
  tableMissing: boolean;
  /** On AND with a day to count from. On without one counts nothing, so it is reported as off. */
  on: boolean;
  countFrom: string | null;
  reason: string | null;
  /** 0 when there is no row yet. */
  version: number;
  updatedByName: string | null;
  updatedAt: string | null;
  error: string | null;
}

const OFF_SETTINGS: SwitchSettings = {
  read: true, tableMissing: false, on: false, countFrom: null, reason: null, version: 0, updatedByName: null, updatedAt: null, error: null,
};

export async function readSwitchSettings(): Promise<SwitchSettings> {
  try {
    const row = rowsOf(await withDbTimeout(db.execute(sql`
      SELECT switched_on, to_char(count_from, 'YYYY-MM-DD') AS count_from, reason, version, updated_by_name,
             to_char(updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS updated_at
        FROM hr_absence_switch_settings
       WHERE id = 1`), 'absence-switch.settings', SWITCH_DB_MS))[0];
    if (!row) return { ...OFF_SETTINGS };
    const countFrom = isIsoDay(row.count_from) ? String(row.count_from) : null;
    return {
      read: true, tableMissing: false,
      on: row.switched_on === true && countFrom !== null,
      countFrom,
      reason: row.reason ? String(row.reason) : null,
      version: Number.isInteger(Number(row.version)) ? Number(row.version) : 0,
      updatedByName: row.updated_by_name ? String(row.updated_by_name) : null,
      updatedAt: row.updated_at ? String(row.updated_at) : null,
      error: null,
    };
  } catch (e: any) {
    if (missingTable(e)) return { ...OFF_SETTINGS, tableMissing: true, error: NOT_SET_UP };
    logFail('readSwitchSettings', e);
    return { ...OFF_SETTINGS, read: false, error: 'The switch could not be read just now (' + why(e) + ').' };
  }
}

export interface SaveSwitchInput {
  on: boolean;
  countFrom: string | null;
  reason: string;
  actor: { userId: string; name: string };
  /** Today in India, YYYY-MM-DD. */
  today: string;
  /** The version the form was drawn from, so two people changing it at once cannot both win. */
  expectVersion: number;
}

export async function saveSwitchSettings(i: SaveSwitchInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const problems = switchSettingsProblems({ on: i.on, countFrom: i.countFrom, reason: i.reason, actorUserId: i.actor?.userId, today: i.today });
  if (!problems.length && !isUuid(i.actor?.userId)) problems.push('Your account could not be identified.');
  if (problems.length) return { ok: false, error: problems.join(' ') + ' Nothing was changed.' };
  const countFrom = i.on ? String(i.countFrom) : null;
  const reason = String(i.reason || '').trim().slice(0, 1000);
  const name = String(i.actor.name || '').trim().slice(0, 200) || null;
  try {
    const r = rowsOf(await withDbTimeout(db.execute(sql`
      INSERT INTO hr_absence_switch_settings AS s (id, switched_on, count_from, reason, version, updated_by, updated_by_name, updated_at)
      VALUES (1, ${i.on}, ${countFrom}::date, ${reason}, 1, ${i.actor.userId}::uuid, ${name}, NOW())
      ON CONFLICT (id) DO UPDATE
         SET switched_on = EXCLUDED.switched_on, count_from = EXCLUDED.count_from, reason = EXCLUDED.reason,
             version = s.version + 1, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name,
             updated_at = NOW()
       WHERE s.version = ${Math.max(0, Math.trunc(Number(i.expectVersion) || 0))}
      RETURNING version`), 'absence-switch.saveSettings', SWITCH_DB_MS));
    if (!r.length) return { ok: false, error: 'Somebody changed the switch while you were reading it. Reload the page and try again. Nothing was changed.' };
    await safeAudit({
      userId: i.actor.userId, action: i.on ? 'hr.absence_switch.on' : 'hr.absence_switch.off', entity: 'hr_absence_switch', entityId: '1',
      diff: { on: i.on, countFrom, reason, version: Number(r[0].version) || null },
    });
    return { ok: true };
  } catch (e: any) {
    if (missingTable(e)) return { ok: false, error: NOT_SET_UP + ' Nothing was changed.' };
    logFail('saveSwitchSettings', e);
    return { ok: false, error: 'The switch could not be saved (' + why(e) + '). Nothing was changed.' };
  }
}

async function safeAudit(a: Parameters<typeof logAudit>[0]): Promise<void> {
  try {
    const r: any = await logAudit(a);
    if (r && r.ok === false) console.error('[absence-switch] audit line not written:', a.action);
  } catch (e: any) {
    console.error('[absence-switch] audit line not written:', a.action, why(e));
  }
}

// -------------------------------------------------------------------------------------------------
// THE PLAN: what a run would do, read and decided, with nothing written
// -------------------------------------------------------------------------------------------------

/** What the plan knows about one person, for the notices and the preview. */
export interface PersonFacts {
  employeeId: string;
  name: string;
  code: string;
  designation: string;
  userId: string | null;
  /** Where the person is written to, their own address first. Never more than two. */
  emails: string[];
  /** The users id their record reports to, when it names one. */
  managerUserId: string | null;
}

export interface SwitchPlan {
  ok: boolean;
  error: string | null;
  /** The day the plan counted from. */
  countFrom: string | null;
  /** People the lapse assessment looked at. */
  assessed: number;
  /** True when the lapse assessment stopped short of everybody; its note says how far it got. */
  truncated: boolean;
  note: string | null;
  /** One per person with at least two days that could count, the 'none' ones included, with why. */
  decisions: SwitchDecision[];
  people: Map<string, PersonFacts>;
}

function planFail(error: string, countFrom: string | null): SwitchPlan {
  return { ok: false, error, countFrom, assessed: 0, truncated: false, note: null, decisions: [], people: new Map() };
}

/** Dates on or after `from`, most recent first, as walkBack returned them. */
function datesFrom(dates: readonly string[], from: string): string[] {
  const out: string[] = [];
  for (const d of dates || []) {
    if (d < from) break;
    out.push(d);
  }
  return out;
}

/**
 * Read and decide, writing nothing. `pre` is the lapse assessment the sweep already made; `countFrom` is
 * the day to count from (the stored one for a run, any day for a preview).
 */
export async function planAbsenceSwitch(opts: { pre?: AssessAllResult; countFrom: string | null }): Promise<SwitchPlan> {
  const countFrom = isIsoDay(opts.countFrom) ? opts.countFrom : null;
  if (!countFrom) return planFail('There is no day to count from, so nothing was counted.', null);

  let pre: AssessAllResult;
  try {
    pre = opts.pre ?? await assessAll(DEFAULT_LAPSE_DAYS);
  } catch (e: any) {
    logFail('assessAll', e);
    return planFail('The attendance assessment could not run (' + why(e) + '), so nobody was counted.', countFrom);
  }
  if (pre.error) return planFail('The attendance assessment could not run (' + pre.error + '), so nobody was counted.', countFrom);

  // Only somebody with two days or more that could count is read about at all.
  const maybe = pre.rows.filter((a) => !a.skipped && datesFrom(a.dates, countFrom).length >= ABSENCE_WARN_DAYS);
  const base: SwitchPlan = {
    ok: true, error: null, countFrom, assessed: pre.rows.length, truncated: pre.truncated, note: pre.note,
    decisions: [], people: new Map(),
  };
  if (!maybe.length) return base;

  try {
    for (let i = 0; i < maybe.length; i += IDS_PER_STATEMENT) {
      const chunk = maybe.slice(i, i + IDS_PER_STATEMENT);
      const ids = chunk.map((a) => a.employeeId);
      const facts = await readFacts(ids);
      for (const a of chunk) {
        const f = facts.get(a.employeeId);
        if (!f) {
          base.decisions.push({ kind: 'none', employeeId: a.employeeId, dates: [], why: 'Their record could not be found.' });
          continue;
        }
        base.people.set(a.employeeId, f.person);
        const c: SwitchCandidate = {
          employeeId: a.employeeId,
          dates: a.dates,
          skipped: a.skipped,
          userId: f.person.userId,
          accountActive: f.accountActive,
          accountRole: f.accountRole,
          timeModel: f.timeModel,
          coveredDays: a.dates.filter((d) => f.correctionDays.has(d) || f.leave.some(([s, e]) => s <= d && d <= e)),
          lastRestoredDay: f.lastRestoredDay,
          openSwitchOff: f.openSwitchOff,
          lastWarnedThrough: f.lastWarnedThrough,
        };
        base.decisions.push(switchDecision(c, countFrom));
      }
    }
  } catch (e: any) {
    logFail('planAbsenceSwitch', e);
    return planFail('What the rule needs could not be read just now (' + why(e) + '), so nobody was switched off or warned.', countFrom);
  }
  return base;
}

interface Facts {
  person: PersonFacts;
  accountActive: boolean;
  accountRole: string | null;
  timeModel: string;
  /** [first, last] days of each pending or approved leave request. */
  leave: Array<[string, string]>;
  /** Days an open attendance correction asks about. */
  correctionDays: Set<string>;
  lastRestoredDay: string | null;
  openSwitchOff: boolean;
  lastWarnedThrough: string | null;
}

/**
 * Everything the rule needs about these records, in five statements, one after another (never two at
 * once: a shared fragment in concurrent statements can bind the wrong parameters under prepare:false).
 * A table that does not exist answers "nothing": no leave table means nobody has asked for leave. Any
 * other failure throws to the caller, which stops the run.
 */
async function readFacts(ids: readonly string[]): Promise<Map<string, Facts>> {
  const out = new Map<string, Facts>();

  for (const r of rowsOf(await withDbTimeout(db.execute(sql`
    SELECT e.id::text AS id, e.full_name, e.employee_code, e.employment_type, e.designation,
           e.personal_email, e.email AS record_email, e.work_email, e.reporting_manager_id::text AS manager_user_id,
           u.id::text AS user_id, u.is_active AS account_active, u.role::text AS account_role, u.email AS account_email
      FROM hr_employees e
      LEFT JOIN users u ON u.id = e.user_id
     WHERE ${idIn(sql`e.id`, ids)}`), 'absence-switch.facts.people', SWITCH_DB_MS))) {
    const id = str(r.id);
    const emails = addresses([r.personal_email, r.account_email, r.record_email, r.work_email]);
    const policy = resolveEngagementPolicy({ employmentType: r.employment_type || null, roleTitle: r.designation || null });
    out.set(id, {
      person: {
        employeeId: id, name: str(r.full_name), code: str(r.employee_code), designation: str(r.designation),
        userId: isUuid(r.user_id) ? str(r.user_id) : null,
        emails,
        managerUserId: isUuid(r.manager_user_id) ? str(r.manager_user_id) : null,
      },
      accountActive: r.account_active === true,
      accountRole: r.account_role ? str(r.account_role) : null,
      timeModel: policy.timeModel,
      leave: [],
      correctionDays: new Set<string>(),
      lastRestoredDay: null,
      openSwitchOff: false,
      lastWarnedThrough: null,
    });
  }
  if (!out.size) return out;
  const known = [...out.keys()];

  try {
    for (const r of rowsOf(await withDbTimeout(db.execute(sql`
      SELECT employee_id::text AS employee_id, to_char(start_date, 'YYYY-MM-DD') AS s, to_char(end_date, 'YYYY-MM-DD') AS e
        FROM hr_leave_request
       WHERE status IN ('pending', 'approved')
         AND end_date >= CURRENT_DATE - INTERVAL '120 days'
         AND ${idIn(sql`employee_id`, known)}`), 'absence-switch.facts.leave', SWITCH_DB_MS))) {
      const f = out.get(str(r.employee_id));
      if (f && isIsoDay(r.s) && isIsoDay(r.e)) f.leave.push([String(r.s), String(r.e)]);
    }
  } catch (e: any) {
    if (!missingTable(e)) throw e;
  }

  try {
    for (const r of rowsOf(await withDbTimeout(db.execute(sql`
      SELECT employee_id::text AS employee_id, to_char(work_date, 'YYYY-MM-DD') AS d
        FROM hr_attendance_corrections
       WHERE applied_at IS NULL AND withdrawn_at IS NULL
         AND work_date >= CURRENT_DATE - INTERVAL '120 days'
         AND ${idIn(sql`employee_id`, known)}`), 'absence-switch.facts.corrections', SWITCH_DB_MS))) {
      const f = out.get(str(r.employee_id));
      if (f && isIsoDay(r.d)) f.correctionDays.add(String(r.d));
    }
  } catch (e: any) {
    if (!missingTable(e)) throw e;
  }

  try {
    for (const r of rowsOf(await withDbTimeout(db.execute(sql`
      SELECT employee_id::text AS employee_id,
             bool_or(restored_at IS NULL) AS open,
             to_char(max(restored_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS last_restored
        FROM hr_absence_switch_offs
       WHERE ${idIn(sql`employee_id`, known)}
       GROUP BY employee_id`), 'absence-switch.facts.history', SWITCH_DB_MS))) {
      const f = out.get(str(r.employee_id));
      if (!f) continue;
      f.openSwitchOff = r.open === true;
      f.lastRestoredDay = isIsoDay(r.last_restored) ? String(r.last_restored) : null;
    }
  } catch (e: any) {
    if (!missingTable(e)) throw e;
  }

  try {
    for (const r of rowsOf(await withDbTimeout(db.execute(sql`
      SELECT employee_id::text AS employee_id, to_char(max(through_day), 'YYYY-MM-DD') AS last
        FROM hr_absence_switch_warnings
       WHERE ${idIn(sql`employee_id`, known)}
       GROUP BY employee_id`), 'absence-switch.facts.warnings', SWITCH_DB_MS))) {
      const f = out.get(str(r.employee_id));
      if (f && isIsoDay(r.last)) f.lastWarnedThrough = String(r.last);
    }
  } catch (e: any) {
    if (!missingTable(e)) throw e;
  }

  return out;
}

// -------------------------------------------------------------------------------------------------
// THE RUN
// -------------------------------------------------------------------------------------------------

export interface SwitchRunReport {
  ok: boolean;
  /** The switch was on for this run. */
  on: boolean;
  /** The tables exist. */
  setUp: boolean;
  assessed: number;
  switchedOff: number;
  warned: number;
  /** Already done by another run, or nothing left to do (the sign-in was already off). Not a failure. */
  alreadyDone: number;
  failed: number;
  errors: string[];
  note: string | null;
}

/**
 * The morning run. Reads the switch; does nothing while it is off or not set up; otherwise plans and acts
 * on each decision. One person's failure is counted and the run goes on to the next.
 */
export async function runAbsenceSwitch(opts: { pre?: AssessAllResult } = {}): Promise<SwitchRunReport> {
  const settings = await readSwitchSettings();
  const report: SwitchRunReport = {
    ok: true, on: settings.on, setUp: !settings.tableMissing, assessed: 0, switchedOff: 0, warned: 0, alreadyDone: 0, failed: 0,
    errors: [], note: null,
  };
  if (settings.tableMissing) return { ...report, note: 'Not set up, so nobody was switched off. ' + NOT_SET_UP };
  if (!settings.read) return { ...report, ok: false, errors: [(settings.error || 'The switch could not be read.') + ' Nobody was switched off.'] };
  if (!settings.on) return { ...report, note: 'The switch is off, so nobody was switched off or warned.' };

  const plan = await planAbsenceSwitch({ pre: opts.pre, countFrom: settings.countFrom });
  if (!plan.ok) return { ...report, ok: false, errors: [plan.error || 'The run could not be planned.'] };
  report.assessed = plan.assessed;
  report.note = plan.truncated ? plan.note : null;

  for (const d of plan.decisions) {
    if (d.kind === 'none') continue;
    const person = plan.people.get(d.employeeId);
    if (!person) continue;
    const r = d.kind === 'switch_off' ? await switchOff(d, person) : await warn(d, person);
    if (!r.ok) {
      report.failed++;
      report.errors.push(d.employeeId + ': ' + (r.error || 'not done'));
    } else if (!r.done) {
      report.alreadyDone++;
    } else if (d.kind === 'switch_off') {
      report.switchedOff++;
    } else {
      report.warned++;
    }
  }
  report.ok = report.failed === 0;
  return report;
}

interface ActResult { ok: boolean; done: boolean; error?: string; id?: string }

async function mailPerson(person: PersonFacts, n: Notice): Promise<{ mailed: boolean; error: string | null }> {
  if (!person.emails.length) return { mailed: false, error: 'There is no address on their record.' };
  try {
    const r = await sendEmail({
      to: person.emails.length === 1 ? person.emails[0] : person.emails,
      subject: n.subject,
      html: brandedEmail({ heading: escapeHtml(n.subject), body: noticeHtml(n) }),
      text: noticeText(n),
      replyTo: REPLY_TO,
    });
    return r.ok ? { mailed: true, error: null } : { mailed: false, error: String(r.error || 'The mail server did not accept the message.').slice(0, 300) };
  } catch (e: any) {
    return { mailed: false, error: why(e).slice(0, 300) };
  }
}

/** Switch one sign-in off: the record, the account and its sessions in one statement; then tell people. */
async function switchOff(d: SwitchDecision, person: PersonFacts): Promise<ActResult> {
  if (!isUuid(person.employeeId) || !isUuid(person.userId)) return { ok: false, done: false, error: 'The record or its sign-in could not be identified.' };
  const dates = [...d.dates].sort();
  let id = '';
  let ended = 0;
  try {
    // ONE STATEMENT, so the record of the switch-off and the switch itself cannot come apart: either the
    // row is written, the sign-in is off and the sessions are gone, or nothing is. The NOT EXISTS and the
    // partial unique index make a second run at the same moment do nothing.
    const r = rowsOf(await withDbTimeout(db.execute(sql`
      WITH added AS (
        INSERT INTO hr_absence_switch_offs (employee_id, user_id, days, dates)
        SELECT ${person.employeeId}::uuid, u.id, ${dates.length}, ${dates.join(',')}
          FROM users u
         WHERE u.id = ${person.userId}::uuid
           AND u.is_active = true
           AND NOT EXISTS (
             SELECT 1 FROM hr_absence_switch_offs o
              WHERE o.employee_id = ${person.employeeId}::uuid AND o.restored_at IS NULL)
        RETURNING id, user_id
      ), stopped AS (
        UPDATE users SET is_active = false, updated_at = NOW()
          FROM added
         WHERE users.id = added.user_id
        RETURNING users.id
      ), ended AS (
        DELETE FROM sessions USING stopped
         WHERE sessions.user_id = stopped.id
        RETURNING sessions.id
      )
      SELECT (SELECT id::text FROM added) AS id,
             (SELECT COUNT(*)::int FROM stopped) AS stopped,
             (SELECT COUNT(*)::int FROM ended) AS ended`), 'absence-switch.off', SWITCH_DB_MS));
    id = str(r[0]?.id);
    ended = Number(r[0]?.ended) || 0;
  } catch (e: any) {
    if (codeOf(e) === '23505') return { ok: true, done: false };
    logFail('switchOff', e);
    return { ok: false, done: false, error: why(e) };
  }
  if (!id) return { ok: true, done: false };

  const mail = await mailPerson(person, switchOffNotice(person.name, dates));
  try {
    await withDbTimeout(db.execute(sql`
      UPDATE hr_absence_switch_offs
         SET sessions_ended = ${ended}, mailed = ${mail.mailed}, mail_error = ${mail.error}
       WHERE id = ${id}::uuid`), 'absence-switch.off.mailed', SWITCH_DB_MS);
  } catch (e: any) {
    logFail('switchOff.mailed', e);
  }
  await tellLeads(person, dates, id);
  await safeAudit({
    userId: null, action: 'hr.absence.sign_in_off', entity: 'hr_employee', entityId: person.employeeId,
    diff: { switchOffId: id, days: dates.length, dates, sessionsEnded: ended, mailed: mail.mailed, mailError: mail.error },
  });
  return { ok: true, done: true, id };
}

/** The person's reporting manager by email and in the portal, and the HR leads in the portal. */
async function tellLeads(person: PersonFacts, dates: readonly string[], switchOffId: string): Promise<void> {
  const n = leadNotice(person.name, dates);
  const told = new Set<string>();
  const inApp = async (userId: string) => {
    if (told.has(userId) || userId === person.userId) return;
    told.add(userId);
    await notifyUser(userId, {
      title: n.subject, body: n.paragraphs[0], type: 'system', actionUrl: LEAD_PAGE,
      entityType: 'absence_switch_off', entityId: switchOffId,
    });
  };
  try {
    if (person.managerUserId) {
      const m = rowsOf(await withDbTimeout(db.execute(sql`
        SELECT id::text AS id, email, is_active FROM users WHERE ${idIn(sql`id`, [person.managerUserId])}`),
        'absence-switch.lead', SWITCH_DB_MS))[0];
      if (m && m.is_active === true) {
        await inApp(str(m.id));
        if (str(m.email).includes('@')) {
          const link = '<p><a href="' + escapeHtml(publicUrl(LEAD_PAGE)) + '">' + escapeHtml(publicUrl(LEAD_PAGE)) + '</a></p>';
          await sendEmail({
            to: str(m.email), subject: n.subject,
            html: brandedEmail({ heading: escapeHtml(n.subject), body: noticeHtml(n) + link }),
            text: noticeText(n) + '\n\n' + publicUrl(LEAD_PAGE), replyTo: REPLY_TO,
          }).catch((e: any) => { console.error('[absence-switch] lead email', why(e)); });
        }
      }
    }
  } catch (e: any) {
    logFail('tellLeads.manager', e);
  }
  try {
    for (const r of rowsOf(await withDbTimeout(db.execute(sql`
      SELECT id::text AS id FROM users WHERE role = 'hr_lead' AND is_active = true ORDER BY created_at ASC LIMIT 20`),
      'absence-switch.hrLeads', SWITCH_DB_MS))) {
      await inApp(str(r.id));
    }
  } catch (e: any) {
    // An enum without hr_lead yet (22P02) means there is no HR lead to tell.
    if (codeOf(e) !== '22P02') logFail('tellLeads.hrLeads', e);
  }
}

/** Warn one person, once for the same days. */
async function warn(d: SwitchDecision, person: PersonFacts): Promise<ActResult> {
  if (!isUuid(person.employeeId) || !isIsoDay(d.dates[0])) return { ok: false, done: false, error: 'The record could not be identified.' };
  try {
    const r = rowsOf(await withDbTimeout(db.execute(sql`
      INSERT INTO hr_absence_switch_warnings (employee_id, through_day, days)
      VALUES (${person.employeeId}::uuid, ${d.dates[0]}::date, ${d.dates.length})
      ON CONFLICT (employee_id, through_day) DO NOTHING
      RETURNING employee_id::text AS employee_id`), 'absence-switch.warn', SWITCH_DB_MS));
    if (!r.length) return { ok: true, done: false };
  } catch (e: any) {
    logFail('warn', e);
    return { ok: false, done: false, error: why(e) };
  }
  const mail = await mailPerson(person, warningNotice(person.name, d.dates));
  try {
    await withDbTimeout(db.execute(sql`
      UPDATE hr_absence_switch_warnings SET mailed = ${mail.mailed}, mail_error = ${mail.error}
       WHERE employee_id = ${person.employeeId}::uuid AND through_day = ${d.dates[0]}::date`), 'absence-switch.warn.mailed', SWITCH_DB_MS);
  } catch (e: any) {
    logFail('warn.mailed', e);
  }
  await safeAudit({
    userId: null, action: 'hr.absence.warned', entity: 'hr_employee', entityId: person.employeeId,
    diff: { days: d.dates.length, dates: [...d.dates].sort(), mailed: mail.mailed, mailError: mail.error },
  });
  return { ok: true, done: true };
}

// -------------------------------------------------------------------------------------------------
// WHO SEES WHICH SWITCH-OFFS, AND SWITCHING ONE BACK ON
// -------------------------------------------------------------------------------------------------

export interface SwitchViewer {
  userId: string;
  role: string | null;
  /** From the session: a department head's users.assigned_department_id. Never from a form. */
  scopeDepartmentId: string | null;
}

export interface SwitchOffRow {
  id: string;
  employeeId: string;
  userId: string;
  name: string;
  code: string;
  designation: string;
  days: number;
  dates: string[];
  switchedAt: string;
  sessionsEnded: number;
  mailed: boolean | null;
  mailError: string | null;
  restoredAt: string | null;
  restoredByName: string | null;
  restoredReason: string | null;
  restoredSignIn: boolean | null;
}

export type SwitchOffList = { ok: true; rows: SwitchOffRow[]; seesAll: boolean } | { ok: false; error: string; tableMissing: boolean };

/** The rows this viewer may act on, over hr_employees aliased e. A fresh fragment for every statement. */
function scopeSql(viewer: SwitchViewer, graphReady: boolean): SQL {
  if (seesEverySwitchOff(viewer.role)) return sql`TRUE`;
  if (!isUuid(viewer.userId)) return sql`FALSE`;
  return sql`(e.id IN (${underViewerIdsSql(viewer.userId, graphReady)}) OR ${headedDepartmentSql(viewer.userId, viewer.scopeDepartmentId, graphReady)})`;
}

/**
 * Open switch-offs, or the ones switched back on in the last thirty days, that this viewer may see.
 * `everyone` is for /admin/hr/attendance/absence-switch alone, after its own gate (the attendance desk or
 * the owner): it reads every row, and switching one back on still asks restoreSignIn().
 */
export async function listSwitchOffs(viewer: SwitchViewer, opts: { open: boolean; limit?: number; everyone?: boolean }): Promise<SwitchOffList> {
  const limit = Math.min(Math.max(Math.trunc(Number(opts.limit) || 200), 1), 500);
  const seesAll = opts.everyone === true || seesEverySwitchOff(viewer.role);
  try {
    const graph = seesAll ? false : await orgGraphReady();
    // Somebody's own switch-off is never on their own list: they switch nothing of theirs back on.
    const notMine = isUuid(viewer.userId) ? sql`o.user_id <> ${viewer.userId}::uuid` : sql`TRUE`;
    const which = opts.open
      ? sql`o.restored_at IS NULL`
      : sql`o.restored_at IS NOT NULL AND o.restored_at > NOW() - INTERVAL '30 days'`;
    const r = rowsOf(await withDbTimeout(db.execute(sql`
      SELECT o.id::text AS id, o.employee_id::text AS employee_id, o.user_id::text AS user_id,
             e.full_name, e.employee_code, e.designation, o.days, o.dates,
             to_char(o.switched_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS switched_at,
             o.sessions_ended, o.mailed, o.mail_error,
             to_char(o.restored_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS restored_at,
             o.restored_by_name, o.restored_reason, o.restored_sign_in
        FROM hr_absence_switch_offs o
        LEFT JOIN hr_employees e ON e.id = o.employee_id
       WHERE ${which}
         AND ${notMine}
         AND ${opts.everyone === true ? sql`TRUE` : scopeSql(viewer, graph)}
       ORDER BY ${opts.open ? sql`o.switched_at` : sql`o.restored_at`} DESC
       LIMIT ${limit}`), 'absence-switch.list', SWITCH_DB_MS));
    return { ok: true, seesAll, rows: r.map(toRow) };
  } catch (e: any) {
    if (missingTable(e)) return { ok: false, tableMissing: true, error: NOT_SET_UP };
    logFail('listSwitchOffs', e);
    return { ok: false, tableMissing: false, error: 'The switched-off sign-ins could not be read just now (' + why(e) + ').' };
  }
}

function toRow(x: any): SwitchOffRow {
  return {
    id: str(x.id), employeeId: str(x.employee_id), userId: str(x.user_id),
    name: str(x.full_name) || 'A record no longer on the register', code: str(x.employee_code), designation: str(x.designation),
    days: Number(x.days) || 0,
    dates: str(x.dates).split(',').map((d) => d.trim()).filter(isIsoDay),
    switchedAt: str(x.switched_at), sessionsEnded: Number(x.sessions_ended) || 0,
    mailed: x.mailed === true ? true : x.mailed === false ? false : null,
    mailError: x.mail_error ? str(x.mail_error) : null,
    restoredAt: x.restored_at ? str(x.restored_at) : null,
    restoredByName: x.restored_by_name ? str(x.restored_by_name) : null,
    restoredReason: x.restored_reason ? str(x.restored_reason) : null,
    restoredSignIn: x.restored_sign_in === true ? true : x.restored_sign_in === false ? false : null,
  };
}

/** How the viewer stands to this record. Read fresh, never taken from a form. */
async function relationTo(viewer: SwitchViewer, employeeId: string): Promise<RestoreRelation> {
  if (!isUuid(viewer.userId) || !isUuid(employeeId)) return 'none';
  const graph = await orgGraphReady();
  const r = rowsOf(await withDbTimeout(db.execute(sql`
    SELECT EXISTS (
             SELECT 1 FROM hr_employees e
              WHERE e.id = ${employeeId}::uuid AND e.id IN (${underViewerIdsSql(viewer.userId, graph)})) AS line,
           EXISTS (
             SELECT 1 FROM hr_employees e
              WHERE e.id = ${employeeId}::uuid AND ${headedDepartmentSql(viewer.userId, viewer.scopeDepartmentId, graph)}) AS dept`),
    'absence-switch.relation', SWITCH_DB_MS))[0];
  if (r?.line === true) return 'line';
  if (r?.dept === true) return 'department';
  return 'none';
}

export interface RestoreResult { ok: boolean; message: string; signInBack: boolean }

/** Switch a sign-in back on, by somebody allowed to, with a reason that is kept. */
export async function restoreSignIn(i: { id: string; viewer: SwitchViewer; actorName: string; reason: string }): Promise<RestoreResult> {
  const refuse = (message: string): RestoreResult => ({ ok: false, message, signInBack: false });
  if (!isUuid(i.id)) return refuse('That is not a switched-off sign-in. Nothing was changed.');
  let rec: any;
  try {
    rec = rowsOf(await withDbTimeout(db.execute(sql`
      SELECT o.id::text AS id, o.employee_id::text AS employee_id, o.user_id::text AS user_id, (o.restored_at IS NULL) AS open,
             e.full_name, e.personal_email, e.email AS record_email, u.email AS account_email
        FROM hr_absence_switch_offs o
        LEFT JOIN hr_employees e ON e.id = o.employee_id
        LEFT JOIN users u ON u.id = o.user_id
       WHERE o.id = ${i.id}::uuid`), 'absence-switch.restore.read', SWITCH_DB_MS))[0];
  } catch (e: any) {
    if (missingTable(e)) return refuse(NOT_SET_UP + ' Nothing was changed.');
    logFail('restoreSignIn.read', e);
    return refuse('That switch-off could not be read just now (' + why(e) + '). Nothing was changed.');
  }
  if (!rec) return refuse('There is no such switched-off sign-in. Nothing was changed.');

  let relation: RestoreRelation = 'none';
  if (!seesEverySwitchOff(i.viewer.role)) {
    try {
      relation = await relationTo(i.viewer, str(rec.employee_id));
    } catch (e: any) {
      logFail('restoreSignIn.relation', e);
      return refuse('Your reporting line could not be read just now (' + why(e) + '). Nothing was changed.');
    }
  }
  const refusal = restoreRefusal({
    actorUserId: i.viewer.userId, actorRole: i.viewer.role, relation, subjectUserId: str(rec.user_id), reason: i.reason, open: rec.open === true,
  });
  if (refusal) return refuse(refusal);

  const reason = String(i.reason || '').trim().slice(0, 1000);
  const name = String(i.actorName || '').trim().slice(0, 200) || null;
  let back = false;
  try {
    // The sign-in comes back on only if it is still off AND the employee record is still open: somebody
    // who has left since is not let back in by closing their switch-off.
    const r = rowsOf(await withDbTimeout(db.execute(sql`
      WITH done AS (
        UPDATE hr_absence_switch_offs
           SET restored_at = NOW(), restored_by = ${i.viewer.userId}::uuid, restored_by_name = ${name}, restored_reason = ${reason}
         WHERE id = ${i.id}::uuid AND restored_at IS NULL
        RETURNING id, user_id, employee_id
      ), back AS (
        UPDATE users SET is_active = true, updated_at = NOW()
          FROM done
         WHERE users.id = done.user_id
           AND users.is_active = false
           AND EXISTS (SELECT 1 FROM hr_employees e WHERE e.id = done.employee_id AND e.is_active = true)
        RETURNING users.id
      )
      SELECT (SELECT COUNT(*)::int FROM done) AS done, (SELECT COUNT(*)::int FROM back) AS back`),
      'absence-switch.restore', SWITCH_DB_MS))[0];
    if (!(Number(r?.done) > 0)) return refuse('This sign-in was already switched back on. Nothing was changed.');
    back = Number(r?.back) > 0;
  } catch (e: any) {
    logFail('restoreSignIn.write', e);
    return refuse('The sign-in could not be switched back on (' + why(e) + '). Nothing was changed.');
  }

  try {
    await withDbTimeout(db.execute(sql`
      UPDATE hr_absence_switch_offs SET restored_sign_in = ${back} WHERE id = ${i.id}::uuid`), 'absence-switch.restore.flag', SWITCH_DB_MS);
  } catch (e: any) {
    logFail('restoreSignIn.flag', e);
  }
  if (back) {
    const person: PersonFacts = {
      employeeId: str(rec.employee_id), name: str(rec.full_name), code: '', designation: '', userId: str(rec.user_id), managerUserId: null,
      emails: addresses([rec.personal_email, rec.account_email, rec.record_email]),
    };
    await mailPerson(person, restoredNotice(person.name));
  }
  await safeAudit({
    userId: i.viewer.userId, action: 'hr.absence.sign_in_on', entity: 'hr_employee', entityId: str(rec.employee_id),
    diff: { switchOffId: i.id, reason, relation, signInBack: back },
  });
  const who = str(rec.full_name) || 'This person';
  return back
    ? { ok: true, signInBack: true, message: who + '\u2019s sign-in is back on, and they have been told by email. The count of three working days starts again tomorrow.' }
    : { ok: true, signInBack: false, message: 'The switch-off is closed, but ' + who + '\u2019s sign-in stays off: their employee record is closed, or their account was already back on.' };
}

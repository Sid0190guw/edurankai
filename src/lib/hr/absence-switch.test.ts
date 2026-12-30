// src/lib/hr/absence-switch.test.ts — the absence switch's reads and writes (the owner, 2026-12-30),
// against a fake database that records each statement and answers by what it asks. Nothing here opens
// a connection; every id, name and address is synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string } | ((params: unknown[]) => any[]);

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  routes: [] as { match: RegExp; answer: any }[],
  assessment: null as any,
  assessCalls: 0,
  graphCalls: 0,
  mailOk: true,
  mails: [] as any[],
  notices: [] as any[],
  audits: [] as any[],
}));

function answerFor(text: string, params: unknown[]): any[] {
  const hit = world.routes.find((x) => x.match.test(text));
  const answer = hit ? hit.answer : [];
  if (typeof answer === 'function') return answer(params);
  if (!Array.isArray(answer)) {
    const err: any = new Error('Failed query: ' + text);
    err.cause = { code: answer.code, message: answer.message };
    throw err;
  }
  return answer;
}

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      return answerFor(text, r.params);
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));
vi.mock('@/lib/attendance-lapse', () => ({
  DEFAULT_LAPSE_DAYS: 9,
  assessAll: async () => {
    world.assessCalls += 1;
    return world.assessment;
  },
}));
// The reporting-line fragments are tested in src/lib/workforce/people-under.test.ts; here they are markers.
vi.mock('@/lib/workforce/people-under', async () => {
  const { sql } = await import('drizzle-orm');
  return {
    orgGraphReady: async () => { world.graphCalls += 1; return true; },
    underViewerIdsSql: (id: string, g: boolean) => sql`SELECT under_marker(${id}, ${g})`,
    headedDepartmentSql: (id: string, dept: string | null, g: boolean) => sql`dept_marker(${id}, ${dept}, ${g})`,
  };
});
vi.mock('@/lib/email', () => ({
  sendEmail: async (p: any) => {
    world.mails.push(p);
    return world.mailOk ? { ok: true } : { ok: false, error: 'refused' };
  },
  brandedEmail: (o: any) => '<main><h1>' + o.heading + '</h1>' + o.body + '</main>',
}));
vi.mock('@/lib/notify', () => ({
  notifyUser: async (userId: string, o: any) => { world.notices.push({ userId, ...o }); return true; },
}));
vi.mock('@/lib/audit', () => ({
  logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; },
}));
vi.mock('@/lib/public-origin', () => ({ publicUrl: (p: string) => 'https://www.example.org' + p }));

import {
  readSwitchSettings, saveSwitchSettings, planAbsenceSwitch, runAbsenceSwitch, listSwitchOffs, restoreSignIn, NOT_SET_UP,
  type SwitchViewer,
} from './absence-switch';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const E1 = U(11), E2 = U(12), E3 = U(13), E4 = U(14), E5 = U(15);
const A1 = U(21), A2 = U(22), A3 = U(23);
const M1 = U(31), H1 = U(41), OFF1 = U(51), ACTOR = U(61);
const MON = '2027-01-04', TUE = '2027-01-05', WED = '2027-01-06';
const FROM = '2027-01-01';
const REASON = 'They were unwell and have applied for leave for those days.';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
const ran = (re: RegExp) => world.queries.filter((q) => re.test(q.text));
const writes = () => world.queries.filter((q) => /^(WITH|INSERT|UPDATE|DELETE)\b/.test(q.text));
const MISSING = (t: string) => ({ code: '42P01', message: 'relation "' + t + '" does not exist' });
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout' };

const lapse = (employeeId: string, dates: string[], skipped: string | null = null) => ({
  employeeId, days: dates.length, state: 'clear', dates, skipped, threshold: 9,
});

function personRow(id: string, userId: string | null, o: Record<string, unknown> = {}) {
  const n = id.slice(-2);
  return {
    id, full_name: 'Person ' + n, employee_code: 'EMP-' + n, employment_type: 'internship', designation: 'Product Intern',
    personal_email: 'p' + n + '@example.org', record_email: null, work_email: 'w' + n + '@example.org', manager_user_id: null,
    user_id: userId, account_active: true, account_role: 'hr_staff', account_email: 'a' + n + '@example.org', ...o,
  };
}

/** The switch on from FROM, and a register where E1 is due a switch-off, E2 a warning, and nobody else anything. */
function onWorld() {
  route(/FROM hr_absence_switch_settings WHERE id = 1/, [{
    switched_on: true, count_from: FROM, reason: 'Agreed with the leads.', version: 3, updated_by_name: 'Owner', updated_at: '2027-01-01 09:00',
  }]);
  route(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, [
    personRow(E1, A1, { manager_user_id: M1 }),
    personRow(E2, A2),
    personRow(E3, A3, { employment_type: 'full_time', designation: 'Senior Engineer' }),
  ]);
  route(/FROM hr_leave_request/, []);
  route(/FROM hr_attendance_corrections/, []);
  route(/bool_or\(restored_at IS NULL\)/, []);
  route(/max\(through_day\)/, [{ employee_id: E1, last: TUE }]);
  route(/^WITH added AS/, [{ id: OFF1, stopped: 1, ended: 2 }]);
  route(/^SELECT id::text AS id, email, is_active FROM users/, [{ id: M1, email: 'lead@example.org', is_active: true }]);
  // A1 is E1's own sign-in, listed as an HR lead too: they are never told about their own switch-off as a lead.
  route(/WHERE role = 'hr_lead'/, [{ id: H1 }, { id: A1 }]);
  route(/^INSERT INTO hr_absence_switch_warnings/, (p) => [{ employee_id: p[0] }]);
  world.assessment = {
    rows: [
      lapse(E1, [WED, TUE, MON]),
      lapse(E2, [TUE, MON]),
      lapse(E3, [WED, TUE, MON]),
      lapse(E4, [WED, TUE, MON], 'has never been recorded present'),
      lapse(E5, [WED]),
    ],
    error: null, truncated: false, note: null,
  };
}

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.assessment = { rows: [], error: null, truncated: false, note: null };
  world.assessCalls = 0;
  world.graphCalls = 0;
  world.mailOk = true;
  world.mails = [];
  world.notices = [];
  world.audits = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the owner\u2019s switch', () => {
  it('no row is off, and on without a day to count from is off too', async () => {
    expect(await readSwitchSettings()).toMatchObject({ read: true, tableMissing: false, on: false, version: 0 });
    route(/FROM hr_absence_switch_settings/, [{ switched_on: true, count_from: null, reason: 'x', version: 2 }]);
    expect(await readSwitchSettings()).toMatchObject({ read: true, on: false, countFrom: null, version: 2 });
  });

  it('reads on, the day and who changed it', async () => {
    onWorld();
    expect(await readSwitchSettings()).toMatchObject({ read: true, on: true, countFrom: FROM, version: 3, updatedByName: 'Owner' });
  });

  it('says not set up when the table is missing, and could-not-read on any other failure', async () => {
    route(/FROM hr_absence_switch_settings/, MISSING('hr_absence_switch_settings'));
    expect(await readSwitchSettings()).toMatchObject({ tableMissing: true, on: false, error: NOT_SET_UP });
    world.routes = [];
    route(/FROM hr_absence_switch_settings/, TIMEOUT);
    const s = await readSwitchSettings();
    expect(s).toMatchObject({ read: false, on: false, tableMissing: false });
    expect(s.error).toContain('canceling statement due to statement timeout');
  });

  const save = (o: any = {}) => saveSwitchSettings({
    on: true, countFrom: '2027-01-04', reason: 'Turning it on as agreed with the leads.', actor: { userId: ACTOR, name: 'Owner' },
    today: '2027-01-08', expectVersion: 3, ...o,
  });

  it('saves against the version the form was drawn from, and audits it', async () => {
    route(/^INSERT INTO hr_absence_switch_settings/, [{ version: 4 }]);
    expect(await save()).toEqual({ ok: true });
    const [q] = ran(/^INSERT INTO hr_absence_switch_settings AS s/);
    expect(q.text).toContain('ON CONFLICT (id) DO UPDATE');
    expect(q.text).toContain('version = s.version + 1');
    expect(q.text).toMatch(/WHERE s\.version = \$\d+ RETURNING version$/);
    expect(q.params).toEqual([true, '2027-01-04', 'Turning it on as agreed with the leads.', ACTOR, 'Owner', 3]);
    expect(world.audits).toEqual([expect.objectContaining({
      userId: ACTOR, action: 'hr.absence_switch.on', entity: 'hr_absence_switch', entityId: '1',
      diff: { on: true, countFrom: '2027-01-04', reason: 'Turning it on as agreed with the leads.', version: 4 },
    })]);
  });

  it('turning it off stores no day', async () => {
    route(/^INSERT INTO hr_absence_switch_settings/, [{ version: 5 }]);
    expect(await save({ on: false, countFrom: '2027-01-04' })).toEqual({ ok: true });
    expect(ran(/^INSERT INTO hr_absence_switch_settings/)[0].params[1]).toBeNull();
    expect(world.audits[0].action).toBe('hr.absence_switch.off');
  });

  it('two people changing it at once cannot both win', async () => {
    route(/^INSERT INTO hr_absence_switch_settings/, []);
    const r = await save();
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/Somebody changed the switch/);
    expect(world.audits).toEqual([]);
  });

  it('writes nothing when the change is wrong', async () => {
    for (const o of [{ reason: 'short' }, { countFrom: '2026-12-01' }, { countFrom: '2027-01-09' }, { actor: { userId: 'not-a-uuid', name: 'x' } }]) {
      const r = await save(o);
      expect(r.ok, JSON.stringify(o)).toBe(false);
      expect((r as any).error).toMatch(/Nothing was changed\.$/);
    }
    expect(world.queries).toEqual([]);
  });
});

describe('the morning run', () => {
  it('does nothing and reads nothing more while not set up, unreadable or off', async () => {
    route(/FROM hr_absence_switch_settings/, MISSING('hr_absence_switch_settings'));
    const a = await runAbsenceSwitch();
    expect(a).toMatchObject({ ok: true, setUp: false, on: false, switchedOff: 0, warned: 0 });
    expect(a.note).toContain(NOT_SET_UP);

    world.routes = [];
    route(/FROM hr_absence_switch_settings/, TIMEOUT);
    const b = await runAbsenceSwitch();
    expect(b.ok).toBe(false);
    expect(b.errors[0]).toMatch(/Nobody was switched off\.$/);

    world.routes = [];
    route(/FROM hr_absence_switch_settings/, [{ switched_on: false, count_from: FROM, version: 2 }]);
    const c = await runAbsenceSwitch();
    expect(c).toMatchObject({ ok: true, setUp: true, on: false });
    expect(c.note).toMatch(/switch is off/);

    expect(world.assessCalls).toBe(0);
    expect(world.queries.every((q) => /FROM hr_absence_switch_settings/.test(q.text))).toBe(true);
  });

  it('switches off at three days after a warning, warns at two, and leaves everybody else alone', async () => {
    onWorld();
    const r = await runAbsenceSwitch();
    expect(r).toEqual({
      ok: true, on: true, setUp: true, assessed: 5, switchedOff: 1, warned: 1, alreadyDone: 0, failed: 0, errors: [], note: null,
    });
    // Read about: only the people with two days or more that could count, never the skipped one.
    expect(ran(/FROM hr_employees e LEFT JOIN users u/)[0].params).toEqual([E1, E2, E3]);
    // Nothing touches the senior engineer, on core hours, or anybody who was not read.
    for (const q of writes()) for (const id of [E3, E4, E5, A3]) expect(q.params).not.toContain(id);
  });

  it('switches the sign-in off, ends the sessions and records it in ONE statement', async () => {
    onWorld();
    await runAbsenceSwitch();
    const off = ran(/^WITH added AS/);
    expect(off).toHaveLength(1);
    const t = off[0].text;
    expect(t).toContain('INSERT INTO hr_absence_switch_offs (employee_id, user_id, days, dates) SELECT $1::uuid, u.id, $2, $3 FROM users u WHERE u.id = $4::uuid AND u.is_active = true AND NOT EXISTS ( SELECT 1 FROM hr_absence_switch_offs o WHERE o.employee_id = $5::uuid AND o.restored_at IS NULL)');
    expect(t).toContain('stopped AS ( UPDATE users SET is_active = false, updated_at = NOW() FROM added WHERE users.id = added.user_id RETURNING users.id )');
    expect(t).toContain('ended AS ( DELETE FROM sessions USING stopped WHERE sessions.user_id = stopped.id RETURNING sessions.id )');
    expect(off[0].params).toEqual([E1, 3, [MON, TUE, WED].join(','), A1, E1]);
    // Nothing else switches a sign-in off or ends a session, and the employee record is never written.
    expect(world.queries.filter((q) => /UPDATE users|DELETE FROM sessions/.test(q.text))).toHaveLength(1);
    expect(world.queries.filter((q) => /UPDATE hr_employees/.test(q.text))).toEqual([]);
    expect(ran(/^UPDATE hr_absence_switch_offs SET sessions_ended/)[0].params).toEqual([2, true, null, OFF1]);
  });

  it('tells the person, their lead and the HR leads, and never the person as their own lead', async () => {
    onWorld();
    await runAbsenceSwitch();
    const [toPerson, toLead, warning] = world.mails;
    expect(toPerson).toMatchObject({ to: ['p11@example.org', 'a11@example.org'], subject: 'Your EduRankAI sign-in has been switched off', replyTo: 'hr@edurankai.in' });
    expect(toPerson.text).toContain('Monday 4 January 2027, Tuesday 5 January 2027 and Wednesday 6 January 2027');
    expect(toLead.to).toBe('lead@example.org');
    expect(toLead.text).toContain('https://www.example.org/portal/manager/sign-ins');
    expect(warning).toMatchObject({ to: ['p12@example.org', 'a12@example.org'], subject: 'One more unrecorded working day switches your EduRankAI sign-in off' });
    expect(world.mails).toHaveLength(3);
    expect(world.notices.map((n) => n.userId)).toEqual([M1, H1]);
    for (const n of world.notices) expect(n).toMatchObject({ actionUrl: '/portal/manager/sign-ins', entityType: 'absence_switch_off', entityId: OFF1, type: 'system' });
  });

  it('audits the switch-off and the warning, with days and outcomes and no name or address', async () => {
    onWorld();
    await runAbsenceSwitch();
    expect(world.audits).toEqual([
      {
        userId: null, action: 'hr.absence.sign_in_off', entity: 'hr_employee', entityId: E1,
        diff: { switchOffId: OFF1, days: 3, dates: [MON, TUE, WED], sessionsEnded: 2, mailed: true, mailError: null },
      },
      { userId: null, action: 'hr.absence.warned', entity: 'hr_employee', entityId: E2, diff: { days: 2, dates: [MON, TUE], mailed: true, mailError: null } },
    ]);
    expect(JSON.stringify(world.audits)).not.toMatch(/@|Person /);
  });

  it('warns once for the same days', async () => {
    onWorld();
    await runAbsenceSwitch();
    const [w] = ran(/^INSERT INTO hr_absence_switch_warnings/);
    expect(w.text).toBe('INSERT INTO hr_absence_switch_warnings (employee_id, through_day, days) VALUES ($1::uuid, $2::date, $3) ON CONFLICT (employee_id, through_day) DO NOTHING RETURNING employee_id::text AS employee_id');
    expect(w.params).toEqual([E2, TUE, 2]);
    expect(ran(/^UPDATE hr_absence_switch_warnings/)[0].params).toEqual([true, null, E2, TUE]);

    // The next morning: the warning row is there already, and the sign-in went off in between.
    world.queries = []; world.mails = []; world.audits = []; world.notices = []; world.routes = [];
    onWorld();
    world.routes.unshift({ match: /^INSERT INTO hr_absence_switch_warnings/, answer: [] });
    world.routes.unshift({ match: /^WITH added AS/, answer: [{ id: null, stopped: 0, ended: 0 }] });
    const r = await runAbsenceSwitch();
    expect(r).toMatchObject({ ok: true, switchedOff: 0, warned: 0, alreadyDone: 2, failed: 0 });
    expect(world.mails).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('a second run at the same moment is a run that found it done, not a failure', async () => {
    onWorld();
    world.routes.unshift({ match: /^WITH added AS/, answer: { code: '23505', message: 'duplicate key value violates unique constraint "hr_absence_switch_one_open_uq"' } });
    const r = await runAbsenceSwitch();
    expect(r).toMatchObject({ ok: true, switchedOff: 0, warned: 1, alreadyDone: 1, failed: 0 });
    expect(world.mails.map((m) => m.subject)).toEqual(['One more unrecorded working day switches your EduRankAI sign-in off']);
    expect(world.notices).toEqual([]);
  });

  it('a leave request that cannot be read stops the run before anybody is switched off or warned', async () => {
    onWorld();
    world.routes.unshift({ match: /FROM hr_leave_request/, answer: TIMEOUT });
    const r = await runAbsenceSwitch();
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/nobody was switched off or warned/);
    expect(writes()).toEqual([]);
    expect(world.mails).toEqual([]);
  });

  it('so does an assessment that could not run', async () => {
    onWorld();
    world.assessment = { rows: [], error: 'the register could not be read', truncated: false, note: null };
    const r = await runAbsenceSwitch();
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/attendance assessment could not run \(the register could not be read\)/);
    expect(ran(/FROM hr_employees/)).toEqual([]);
    expect(writes()).toEqual([]);
  });

  it('a leave or correction table that does not exist yet means nobody asked', async () => {
    onWorld();
    world.routes.unshift({ match: /FROM hr_leave_request/, answer: MISSING('hr_leave_request') });
    world.routes.unshift({ match: /FROM hr_attendance_corrections/, answer: MISSING('hr_attendance_corrections') });
    expect(await runAbsenceSwitch()).toMatchObject({ ok: true, switchedOff: 1, warned: 1 });
  });

  it('a day with a leave request waiting, or a correction asked for, ends the count', async () => {
    onWorld();
    world.routes.unshift({ match: /FROM hr_leave_request/, answer: [{ employee_id: E1, s: TUE, e: TUE }] });
    expect(await runAbsenceSwitch()).toMatchObject({ switchedOff: 0, warned: 1 });
    const leave = ran(/FROM hr_leave_request/)[0].text;
    expect(leave).toContain("WHERE status IN ('pending', 'approved')");

    world.queries = [];
    world.routes.shift();
    world.routes.unshift({ match: /FROM hr_attendance_corrections/, answer: [{ employee_id: E1, d: WED }] });
    expect(await runAbsenceSwitch()).toMatchObject({ switchedOff: 0, warned: 1 });
    expect(ran(/FROM hr_attendance_corrections/)[0].text).toContain('WHERE applied_at IS NULL AND withdrawn_at IS NULL');
  });

  it('nobody is switched off twice, and days before a switch back on do not count', async () => {
    onWorld();
    world.routes.unshift({ match: /bool_or\(restored_at IS NULL\)/, answer: [{ employee_id: E1, open: true, last_restored: null }] });
    expect(await runAbsenceSwitch()).toMatchObject({ switchedOff: 0, warned: 1 });
    world.routes.shift();
    world.routes.unshift({ match: /bool_or\(restored_at IS NULL\)/, answer: [{ employee_id: E1, open: false, last_restored: TUE }] });
    expect(await runAbsenceSwitch()).toMatchObject({ switchedOff: 0, warned: 1 });
  });

  it('a switch-off whose email did not go out is still a switch-off, and says the email failed', async () => {
    onWorld();
    world.mailOk = false;
    expect(await runAbsenceSwitch()).toMatchObject({ ok: true, switchedOff: 1, warned: 1 });
    expect(ran(/^UPDATE hr_absence_switch_offs SET sessions_ended/)[0].params).toEqual([2, false, 'refused', OFF1]);
    expect(world.audits[0].diff).toMatchObject({ mailed: false, mailError: 'refused' });
    expect(world.notices.map((n) => n.userId)).toEqual([M1, H1]);
  });

  it('a record with no address is switched off and says so', async () => {
    onWorld();
    world.routes.unshift({
      match: /FROM hr_employees e LEFT JOIN users u/,
      answer: [personRow(E1, A1, { personal_email: null, account_email: null, record_email: null, work_email: null })],
    });
    expect(await runAbsenceSwitch()).toMatchObject({ switchedOff: 1 });
    expect(ran(/^UPDATE hr_absence_switch_offs SET sessions_ended/)[0].params).toEqual([2, false, 'There is no address on their record.', OFF1]);
    expect(world.mails.map((m) => m.subject)).not.toContain('Your EduRankAI sign-in has been switched off');
  });

  it('uses the assessment the sweep already made, and says when it was cut short', async () => {
    onWorld();
    const pre = { ...world.assessment, truncated: true, note: 'Assessed 2000 of 2400 records.' };
    const r = await runAbsenceSwitch({ pre });
    expect(world.assessCalls).toBe(0);
    expect(r.note).toBe('Assessed 2000 of 2400 records.');
  });
});

describe('the preview', () => {
  it('counts nothing without a day to count from', async () => {
    const p = await planAbsenceSwitch({ countFrom: 'yesterday' });
    expect(p.ok).toBe(false);
    expect(world.queries).toEqual([]);
    expect(world.assessCalls).toBe(0);
  });

  it('reads nobody whose days all fall before the day it counts from, and writes nothing', async () => {
    onWorld();
    const p = await planAbsenceSwitch({ countFrom: WED });
    expect(p).toMatchObject({ ok: true, assessed: 5, decisions: [] });
    expect(ran(/FROM hr_employees/)).toEqual([]);
  });

  it('gives every decision a reason, and writes nothing', async () => {
    onWorld();
    const p = await planAbsenceSwitch({ countFrom: FROM });
    expect(p.decisions.map((d) => [d.employeeId, d.kind])).toEqual([[E1, 'switch_off'], [E2, 'warn'], [E3, 'none']]);
    for (const d of p.decisions) expect(d.why.length).toBeGreaterThan(10);
    expect(p.people.get(E1)).toMatchObject({ name: 'Person 11', userId: A1, managerUserId: M1, emails: ['p11@example.org', 'a11@example.org'] });
    expect(writes()).toEqual([]);
  });
});

describe('who sees which switch-offs', () => {
  const V = (o: Partial<SwitchViewer> = {}): SwitchViewer => ({ userId: ACTOR, role: 'hr_staff', scopeDepartmentId: null, ...o });

  it('a lead sees the people under them and in a department they head, and never their own', async () => {
    const r = await listSwitchOffs(V({ role: 'department_head', scopeDepartmentId: 'engineering' }), { open: true });
    expect(r).toEqual({ ok: true, seesAll: false, rows: [] });
    const [q] = ran(/FROM hr_absence_switch_offs o LEFT JOIN hr_employees e/);
    expect(q.text).toContain('WHERE o.restored_at IS NULL AND o.user_id <> $1::uuid AND (e.id IN (SELECT under_marker($2, $3)) OR dept_marker($4, $5, $6)) ORDER BY o.switched_at DESC LIMIT $7');
    expect(q.params).toEqual([ACTOR, ACTOR, true, ACTOR, 'engineering', true, 200]);
    expect(world.graphCalls).toBe(1);
  });

  it('the HR lead and the owner see everybody\u2019s but their own', async () => {
    for (const role of ['hr_lead', 'super_admin']) {
      world.queries = [];
      const r = await listSwitchOffs(V({ role }), { open: true });
      expect(r.ok && r.seesAll, role).toBe(true);
      const [q] = world.queries;
      expect(q.text).toContain('WHERE o.restored_at IS NULL AND o.user_id <> $1::uuid AND TRUE ORDER BY');
      expect(q.text).not.toContain('under_marker');
    }
    expect(world.graphCalls).toBe(0);
  });

  it('everyone is for the admin page alone and reads every row', async () => {
    const r = await listSwitchOffs(V({ role: 'hr' }), { open: false, everyone: true, limit: 9999 });
    expect(r.ok && r.seesAll).toBe(true);
    const [q] = world.queries;
    expect(q.text).toContain("WHERE o.restored_at IS NOT NULL AND o.restored_at > NOW() - INTERVAL '30 days' AND o.user_id <> $1::uuid AND TRUE ORDER BY o.restored_at DESC LIMIT $2");
    expect(q.params).toEqual([ACTOR, 500]);
  });

  it('a viewer with no account id sees nothing', async () => {
    await listSwitchOffs(V({ userId: '' }), { open: true });
    expect(world.queries[0].text).toContain('WHERE o.restored_at IS NULL AND TRUE AND FALSE ORDER BY');
  });

  it('reads rows as the page needs them, and says when the tables are missing', async () => {
    route(/FROM hr_absence_switch_offs o/, [{
      id: OFF1, employee_id: E1, user_id: A1, full_name: null, employee_code: null, designation: null, days: 3,
      dates: [MON, TUE].join(',') + ',bad', switched_at: '2027-01-07 09:40', sessions_ended: 2, mailed: null, mail_error: null,
      restored_at: null, restored_by_name: null, restored_reason: null, restored_sign_in: null,
    }]);
    const r = await listSwitchOffs(V(), { open: true });
    expect(r.ok && r.rows[0]).toMatchObject({ id: OFF1, name: 'A record no longer on the register', dates: [MON, TUE], mailed: null, sessionsEnded: 2, restoredAt: null });
    world.routes = [];
    route(/FROM hr_absence_switch_offs o/, MISSING('hr_absence_switch_offs'));
    expect(await listSwitchOffs(V(), { open: true })).toEqual({ ok: false, tableMissing: true, error: NOT_SET_UP });
  });
});

describe('switching a sign-in back on', () => {
  const V = (o: Partial<SwitchViewer> = {}): SwitchViewer => ({ userId: ACTOR, role: 'hr_staff', scopeDepartmentId: null, ...o });
  const restore = (o: any = {}) => restoreSignIn({ id: OFF1, viewer: V(), actorName: 'Lead Name', reason: REASON, ...o });

  function restoreWorld(rec: Record<string, unknown> = {}, rel = { line: true, dept: false }, cte = { done: 1, back: 1 }) {
    route(/\(o\.restored_at IS NULL\) AS open/, [{
      id: OFF1, employee_id: E1, user_id: A1, open: true, full_name: 'Person 11', personal_email: 'p11@example.org', record_email: null,
      account_email: 'a11@example.org', ...rec,
    }]);
    route(/^SELECT EXISTS \(/, [rel]);
    route(/^WITH done AS/, [cte]);
  }

  it('somebody above them in the line switches it back on, with the reason kept, and the person is told', async () => {
    restoreWorld();
    const r = await restore();
    expect(r).toMatchObject({ ok: true, signInBack: true });
    expect(r.message).toMatch(/Person 11\u2019s sign-in is back on/);
    expect(r.message).toMatch(/starts again tomorrow/);
    const rel = ran(/^SELECT EXISTS \(/)[0];
    expect(rel.text).toContain('e.id IN (SELECT under_marker(');
    expect(rel.text).toContain('dept_marker(');
    const [cte] = ran(/^WITH done AS/);
    expect(cte.text).toContain('UPDATE hr_absence_switch_offs SET restored_at = NOW(), restored_by = $1::uuid, restored_by_name = $2, restored_reason = $3 WHERE id = $4::uuid AND restored_at IS NULL');
    expect(cte.text).toContain('UPDATE users SET is_active = true, updated_at = NOW() FROM done WHERE users.id = done.user_id AND users.is_active = false AND EXISTS (SELECT 1 FROM hr_employees e WHERE e.id = done.employee_id AND e.is_active = true)');
    expect(cte.params).toEqual([ACTOR, 'Lead Name', REASON, OFF1]);
    expect(ran(/^UPDATE hr_absence_switch_offs SET restored_sign_in/)[0].params).toEqual([true, OFF1]);
    expect(world.mails).toEqual([expect.objectContaining({ to: ['p11@example.org', 'a11@example.org'], subject: 'Your EduRankAI sign-in is back on' })]);
    expect(world.audits).toEqual([{
      userId: ACTOR, action: 'hr.absence.sign_in_on', entity: 'hr_employee', entityId: E1,
      diff: { switchOffId: OFF1, reason: REASON, relation: 'line', signInBack: true },
    }]);
  });

  it('so does the head of their department', async () => {
    restoreWorld({}, { line: false, dept: true });
    expect(await restore({ viewer: V({ role: 'department_head', scopeDepartmentId: 'engineering' }) })).toMatchObject({ ok: true });
    expect(world.audits[0].diff.relation).toBe('department');
  });

  it('the HR lead and the owner do not need a line to the person', async () => {
    for (const role of ['hr_lead', 'super_admin']) {
      world.routes = []; world.queries = [];
      restoreWorld({}, { line: false, dept: false });
      expect(await restore({ viewer: V({ role }) }), role).toMatchObject({ ok: true });
      expect(ran(/^SELECT EXISTS \(/)).toEqual([]);
    }
  });

  it('nobody else may, and nothing is written when they try', async () => {
    restoreWorld({}, { line: false, dept: false });
    const r = await restore();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/reporting line/);
    expect(writes()).toEqual([]);
    expect(world.mails).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('never the person themselves, whatever their role', async () => {
    restoreWorld();
    const r = await restore({ viewer: V({ userId: A1, role: 'super_admin' }) });
    expect(r.message).toMatch(/not by you/);
    expect(writes()).toEqual([]);
  });

  it('needs a sentence, a real switch-off and an open one', async () => {
    restoreWorld();
    expect((await restore({ reason: 'ok' })).message).toMatch(/Write a sentence/);
    expect((await restore({ id: 'not-an-id' })).message).toMatch(/not a switched-off sign-in/);
    world.routes = [];
    restoreWorld({ open: false });
    expect((await restore()).message).toMatch(/already switched back on/);
    world.routes = [];
    route(/\(o\.restored_at IS NULL\) AS open/, []);
    expect((await restore()).message).toMatch(/no such switched-off sign-in/);
    expect(writes()).toEqual([]);
  });

  it('a switch-off closed by somebody else a moment earlier changes nothing more', async () => {
    restoreWorld({}, { line: true, dept: false }, { done: 0, back: 0 });
    const r = await restore();
    expect(r).toMatchObject({ ok: false, signInBack: false });
    expect(r.message).toMatch(/already switched back on/);
    expect(world.mails).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('a closed employee record is not let back in by closing its switch-off', async () => {
    restoreWorld({}, { line: true, dept: false }, { done: 1, back: 0 });
    const r = await restore();
    expect(r).toMatchObject({ ok: true, signInBack: false });
    expect(r.message).toMatch(/stays off/);
    expect(ran(/^UPDATE hr_absence_switch_offs SET restored_sign_in/)[0].params).toEqual([false, OFF1]);
    expect(world.mails).toEqual([]);
    expect(world.audits[0].diff.signInBack).toBe(false);
  });

  it('a reporting line that cannot be read refuses, and so do missing tables', async () => {
    restoreWorld();
    world.routes.unshift({ match: /^SELECT EXISTS \(/, answer: TIMEOUT });
    expect((await restore()).message).toMatch(/reporting line could not be read/);
    world.routes = [];
    route(/\(o\.restored_at IS NULL\) AS open/, MISSING('hr_absence_switch_offs'));
    expect((await restore()).message).toContain(NOT_SET_UP);
    expect(writes()).toEqual([]);
  });
});

describe('the screens', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const repo = resolve(here, '..', '..', '..');
  const read = (p: string): string => readFileSync(resolve(repo, p), 'utf8').replace(/\r\n/g, '\n');
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

  it('the lead\u2019s page signs out visitors first, checks the origin before reading the form, and takes the scope from the session', () => {
    const src = read('src/pages/portal/manager/sign-ins.astro');
    const signIn = src.indexOf("if (!user) return Astro.redirect('/portal/login?next='");
    const origin = src.indexOf('if (crossSitePost(Astro.request))');
    const form = src.indexOf('await Astro.request.formData()');
    expect(signIn).toBeGreaterThan(0);
    expect(origin).toBeGreaterThan(signIn);
    expect(form).toBeGreaterThan(origin);
    expect(src).toContain("scopeDepartmentId: user.role === 'department_head' && user.assignedDepartmentId ? String(user.assignedDepartmentId) : null,");
    expect(src).not.toMatch(/fd\.get\('(role|scope|department|userId|viewer)/);
    expect(src).not.toContain('everyone');
    expect(src).toContain('minlength={MIN_REASON}');
  });

  it('the admin page is the attendance desk\u2019s or the owner\u2019s, and only the owner turns the rule on or off', () => {
    const src = read('src/pages/admin/hr/attendance/absence-switch.astro');
    const gate = src.indexOf("if (!isOwner && !attendanceDesk) return Astro.redirect('/admin?denied=attendance');");
    expect(src).toContain("const isOwner = can(user, 'settings.edit');");
    expect(src).toContain("const attendanceDesk = await canAccessSection(user, 'attendance', 'edit');");
    expect(gate).toBeGreaterThan(0);
    expect(src.indexOf("if (Astro.request.method === 'POST')")).toBeGreaterThan(gate);
    expect(src.indexOf('if (crossSitePost(Astro.request))')).toBeLessThan(src.indexOf('await Astro.request.formData()'));
    expect(src).toMatch(/if \(action === 'switch'\) \{\s*if \(!isOwner\) \{/);
  });

  it('every way in exists: the team page, the HR desk for the HR lead, the attendance desk and the admin menu', () => {
    expect(read('src/pages/portal/manager/index.astro')).toContain('<a href="/portal/manager/sign-ins">Sign-ins switched off</a>');
    const desk = read('src/pages/portal/hr/index.astro');
    expect(desk).toContain('const mayRestoreSignIns = gate.ok && seesEverySwitchOff(user?.role);');
    expect(desk).toMatch(/\{mayRestoreSignIns && \(\s*<a class="hd-tile" href="\/portal\/manager\/sign-ins">/);
    expect(read('src/pages/admin/hr/attendance/index.astro')).toContain('<a href="/admin/hr/attendance/absence-switch"');
    expect(read('src/lib/admin-nav.ts')).toContain("{ id: 'hr-absence-switch', label: 'Absence switch', href: '/admin/hr/attendance/absence-switch', icon: 'calendar', section: 'attendance' }");
  });

  it('nothing in the switch has an emoji or an arrow character', () => {
    for (const p of [
      'src/pages/portal/manager/sign-ins.astro', 'src/pages/admin/hr/attendance/absence-switch.astro', 'src/lib/hr/absence-switch.ts',
      'src/lib/hr/absence-switch-rule.ts', 'src/lib/hr/absence-switch-schema.ts', 'db/hr-absence-switch.sql', 'db/hr-absence-switch-rollback.sql',
    ]) {
      const src = read(p);
      expect(EMOJI.test(src), p).toBe(false);
      expect(/[\u2190-\u21FF]/.test(src), p).toBe(false);
    }
  });
});

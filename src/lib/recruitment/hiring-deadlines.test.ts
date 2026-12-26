// The hiring clock against a fake database that records each statement and answers by what it asks.
// Nothing here opens a connection, sends an email or pushes a notification. Every name and address is
// made up.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string } | ((params: unknown[], text: string) => any[]);

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  routes: [] as { match: RegExp; answer: any }[],
  audits: [] as any[],
  emails: [] as any[],
  emailResult: { ok: true, id: 'm-1' } as { ok: boolean; id?: string; error?: string },
  stages: [] as any[],
  pushes: [] as any[],
  notified: [] as any[],
  broadcasts: [] as any[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      const hit = world.routes.find((x) => x.match.test(text));
      const answer = hit ? (typeof hit.answer === 'function' ? hit.answer(r.params, text) : hit.answer) : [];
      if (!Array.isArray(answer)) {
        const err: any = new Error('Failed query: ' + text);
        err.cause = { code: answer.code, message: answer.message };
        throw err;
      }
      return answer;
    },
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; } }));
vi.mock('@/lib/email', () => ({
  sendEmail: async (m: any) => { world.emails.push(m); return world.emailResult; },
  brandedEmail: (o: any) => '<html>' + o.heading + '|' + o.body + '|' + o.ctaUrl + '</html>',
}));
vi.mock('@/lib/public-origin', () => ({ publicUrl: (p: string) => 'https://www.example.test' + p }));
vi.mock('@/lib/push', () => ({ pushApplicant: { statusChanged: async (...a: any[]) => { world.pushes.push(a); } } }));
vi.mock('@/lib/notify', () => ({
  notifyUser: async (userId: string, o: any) => { world.notified.push({ userId, ...o }); return true; },
  notifyAllAdmins: async (o: any) => { world.broadcasts.push(o); },
}));
vi.mock('@/lib/application-stages', () => ({
  advanceStage: async (o: any) => { world.stages.push(o); return { ok: true, changed: true }; },
}));

import {
  readSettings, saveSettings, readHolidaySet, readOpenApplications, runHiringDeadlineSweep, setRolePriority, setExtension,
  deadlineNoteFor, CLOSE_LIMIT,
} from './hiring-deadlines';
import { DEFAULT_POLICY, clonePolicy } from './hiring-deadline-rule';

const APP = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const ROLE = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const HANDLER = '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f';
const CANDIDATE = '4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80';
const OWNER = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
const SETTINGS_SQL = /FROM hiring_deadline_settings WHERE id = 1/;
const FULL_SQL = /^SELECT a\.id::text AS id.*LEFT JOIN hiring_role_priorities/;
const PLAIN_SQL = /^SELECT a\.id::text AS id.*NULL::text AS priority/;
const HOLIDAY_SQL = /FROM hr_holidays/;
const CLOSE_SQL = /^WITH closed AS \( UPDATE applications SET status = 'rejected'/;
const closes = () => world.queries.filter((q) => CLOSE_SQL.test(q.text));
const writes = () => world.queries.filter((q) => /^(INSERT|UPDATE|DELETE|WITH closed)/.test(q.text));

const settingsOn = (over: Record<string, unknown> = {}) => ({ auto_close: true, count_from: '2026-12-28', policy: {}, version: 3, updated_by_name: 'Owner', updated_at: '2026-12-28 10:00', ...over });
const app = (over: Record<string, unknown> = {}) => ({
  id: APP, application_number: 'APP-0001', first_name: 'Test', last_name: 'Candidate', email: 'candidate@example.test',
  applicant_user_id: CANDIDATE, status: 'reviewing', submitted_on: '2026-12-28', role_id: ROLE, role_title: 'Quality Engineer',
  role_title_snapshot: 'Quality Engineer', department_id: 'engineering', level: 'Mid', handler_user_id: HANDLER,
  handler_name: 'Handler One', priority: null, extra_days: null, closed_before: false, ...over,
});

/** The clock on, one mid-level application submitted Mon 28 Dec 2026: its deadline is Mon 18 Jan 2027. */
function world1(opts: { settings?: any; apps?: any[]; close?: Answer } = {}) {
  route(SETTINGS_SQL, opts.settings === undefined ? [settingsOn()] : opts.settings);
  route(FULL_SQL, opts.apps ?? [app()]);
  route(HOLIDAY_SQL, []);
  route(CLOSE_SQL, opts.close ?? ((params) => [{ application_id: params[0] }]));
}

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.audits = [];
  world.emails = [];
  world.emailResult = { ok: true, id: 'm-1' };
  world.stages = [];
  world.pushes = [];
  world.notified = [];
  world.broadcasts = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('readSettings', () => {
  it('reads no row as a clock that is off, with the default windows', async () => {
    route(SETTINGS_SQL, []);
    const s = await readSettings();
    expect(s).toMatchObject({ read: true, tableMissing: false, autoClose: false, countFrom: null, version: 0 });
    expect(s.policy).toEqual(clonePolicy(DEFAULT_POLICY));
  });

  it('reads the switch, the day it counts from and the version', async () => {
    route(SETTINGS_SQL, [settingsOn({ policy: { senior: { normal: 18 } } })]);
    const s = await readSettings();
    expect(s).toMatchObject({ read: true, autoClose: true, countFrom: '2026-12-28', version: 3 });
    expect(s.policy.senior.normal).toBe(18);
  });

  it('treats a clock switched on without a day to count from as off, and says so', async () => {
    route(SETTINGS_SQL, [settingsOn({ count_from: null })]);
    const s = await readSettings();
    expect(s.autoClose).toBe(false);
    expect(s.problems.join(' ')).toContain('no day to count from');
  });

  it('knows the difference between tables not set up and a read that failed', async () => {
    route(SETTINGS_SQL, { code: '42P01', message: 'relation "hiring_deadline_settings" does not exist' });
    expect(await readSettings()).toMatchObject({ read: true, tableMissing: true, autoClose: false });
    world.routes = [];
    route(SETTINGS_SQL, { code: '57014', message: 'canceling statement due to statement timeout' });
    expect(await readSettings()).toMatchObject({ read: false, autoClose: false });
  });
});

describe('saveSettings', () => {
  const actor = { userId: OWNER, name: 'Owner' };

  it('refuses a day to count from that has not come yet, and writes nothing', async () => {
    route(SETTINGS_SQL, []);
    const r = await saveSettings({ autoClose: true, countFrom: '2026-12-29', policy: clonePolicy(DEFAULT_POLICY), actor, today: '2026-12-28' });
    expect(r).toEqual({ ok: false, error: 'The clock cannot count from a day that has not come yet. Nothing was changed.' });
    expect(writes()).toEqual([]);
  });

  it('refuses a table where a higher priority waits longer', async () => {
    const p = clonePolicy(DEFAULT_POLICY);
    p.lead.urgent = 20;
    const r = await saveSettings({ autoClose: false, countFrom: null, policy: p, actor, today: '2026-12-28' });
    expect(r.ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('saves in one statement that raises the version, and records before and after', async () => {
    route(SETTINGS_SQL, []);
    const r = await saveSettings({ autoClose: true, countFrom: '2026-12-28', policy: clonePolicy(DEFAULT_POLICY), actor, today: '2026-12-28' });
    expect(r).toEqual({ ok: true });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].text).toContain('ON CONFLICT (id) DO UPDATE SET');
    expect(w[0].text).toContain('version = hiring_deadline_settings.version + 1');
    expect(w[0].params).toContain('2026-12-28');
    expect(world.audits[0]).toMatchObject({ userId: OWNER, action: 'hiring_deadlines.settings', entityId: '1' });
    expect(world.audits[0].diff.after).toMatchObject({ autoClose: true, countFrom: '2026-12-28' });
  });
});

describe('readHolidaySet', () => {
  it('reads organisation-wide holidays that are not optional', async () => {
    route(HOLIDAY_SQL, [{ d: '2027-01-26' }]);
    const r = await readHolidaySet('2026-12-01', '2027-06-01');
    expect(r.read).toBe(true);
    expect([...r.days]).toEqual(['2027-01-26']);
    expect(world.queries[0].text).toContain('department_id IS NULL AND is_optional = false');
  });

  it('counts every organisation-wide holiday on an older table without is_optional', async () => {
    route(HOLIDAY_SQL, (_p, text) => (text.includes('is_optional') ? ({ code: '42703', message: 'column "is_optional" does not exist' } as any) : [{ d: '2027-01-26' }]));
    const r = await readHolidaySet('2026-12-01', '2027-06-01');
    expect(r).toMatchObject({ read: true });
    expect([...r.days]).toEqual(['2027-01-26']);
  });

  it('reads no holiday table as no holidays, and a failed read as unread', async () => {
    route(HOLIDAY_SQL, { code: '42P01', message: 'relation "hr_holidays" does not exist' });
    expect((await readHolidaySet('2026-12-01', '2027-06-01')).read).toBe(true);
    world.routes = [];
    route(HOLIDAY_SQL, { code: '08006', message: 'connection failure' });
    expect((await readHolidaySet('2026-12-01', '2027-06-01')).read).toBe(false);
  });
});

describe('readOpenApplications', () => {
  it('asks only for open, unarchived, undeleted applications, with the clock\u2019s own facts joined', async () => {
    route(FULL_SQL, [app({ priority: 'urgent', extra_days: 4, closed_before: true })]);
    const r = await readOpenApplications();
    expect(r).toMatchObject({ read: true, complete: true, truncated: false });
    expect(r.rows[0]).toMatchObject({ id: APP, priority: 'urgent', extraDays: 4, closedBefore: true, handlerUserId: HANDLER, level: 'Mid' });
    const q = world.queries[0];
    expect(q.text).toContain("a.status::text IN ($1, $2, $3, $4) AND a.is_archived = false AND a.deleted_at IS NULL");
    expect(q.params.slice(0, 4)).toEqual(['submitted', 'reviewing', 'task_sent', 'interview']);
    expect(q.text).toContain('COALESCE(a.assigned_reviewer_id, a.reviewed_by_user_id)');
    expect(q.text).toContain('GREATEST(a.created_at, COALESCE(a.fee_paid_at, a.created_at))');
  });

  it('falls back to the plain windows when the clock\u2019s tables do not exist, and says it is incomplete', async () => {
    route(FULL_SQL, { code: '42P01', message: 'relation "hiring_role_priorities" does not exist' });
    route(PLAIN_SQL, [app()]);
    const r = await readOpenApplications();
    expect(r).toMatchObject({ read: true, complete: false });
    expect(r.rows[0].priority).toBe('normal');
  });
});

describe('the daily run', () => {
  it('closes nothing with the clock off, and counts what it would close', async () => {
    world1({ settings: [settingsOn({ auto_close: false })] });
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ ok: true, autoClose: false, examined: 1, overdue: 1, wouldClose: 1, closed: 0 });
    expect(writes()).toEqual([]);
    expect(world.emails).toEqual([]);
  });

  it('closes an application past its deadline in one statement that re-asks what the decision rested on', async () => {
    world1();
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ ok: true, closed: 1, emailed: 1, emailFailed: 0, raced: 0, failed: 0 });
    const [c] = closes();
    expect(c.text).toContain('status::text = $2');
    expect(c.text).toContain('AND is_archived = false AND deleted_at IS NULL');
    expect(c.text).toContain('NOT EXISTS (SELECT 1 FROM hiring_deadline_closures c WHERE c.application_id = $3::uuid)');
    expect(c.text).toContain('s.auto_close = true AND s.version = $4');
    expect(c.text).toContain('FROM hiring_deadline_extensions x WHERE x.application_id = $5::uuid), 0) = $6');
    expect(c.text).toContain("FROM hiring_role_priorities p WHERE p.role_id = applications.role_id), 'normal') = $7");
    expect(c.text).toContain('IS NOT DISTINCT FROM $8');
    expect(c.text).toContain('INSERT INTO hiring_deadline_closures');
    expect(c.params.slice(0, 8)).toEqual([APP, 'reviewing', APP, 3, APP, 0, 'normal', 'Mid']);
    expect(c.params).toContain('2027-01-18');
    expect(c.params).toContain(HANDLER);
  });

  it('then does what a person closing it would: thread note, tracker, email, push and audit', async () => {
    world1();
    await runHiringDeadlineSweep({ today: '2027-01-19' });
    const note = world.queries.find((q) => /^INSERT INTO application_messages/.test(q.text));
    expect(note?.params).toContain(APP);
    expect(String(note?.params.find((p) => typeof p === 'string' && p.includes('closed automatically')))).toContain('Mon 18 Jan 2027');
    expect(world.stages).toEqual([expect.objectContaining({ applicationId: APP, toStage: 'decision_no', actorUserId: null })]);
    expect(world.emails).toHaveLength(1);
    expect(world.emails[0].to).toBe('candidate@example.test');
    expect(world.emails[0].html).toContain('This is not an assessment of your application or of you');
    expect(world.emails[0].html).toContain('https://www.example.test/portal/applications/' + APP);
    const outcome = world.queries.find((q) => /^UPDATE hiring_deadline_closures SET email_sent/.test(q.text));
    expect(outcome?.params.slice(0, 2)).toEqual([true, null]);
    expect(world.pushes).toEqual([[CANDIDATE, 'Quality Engineer', 'Closed', APP]]);
    expect(world.audits).toEqual([expect.objectContaining({ userId: null, action: 'application.closed_by_deadline', entityId: APP })]);
  });

  it('leaves an application alone when something changed between the read and the write', async () => {
    world1({ close: [] });
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ closed: 0, raced: 1, ok: true });
    expect(world.emails).toEqual([]);
    expect(world.queries.some((q) => /application_messages/.test(q.text))).toBe(false);
  });

  it('reports a statement that failed, and is not ok', async () => {
    world1({ close: { code: '40001', message: 'could not serialize access' } });
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ closed: 0, failed: 1, ok: false });
    expect(r.errors.join(' ')).toContain('could not serialize access');
  });

  it('never closes on the deadline day itself', async () => {
    world1();
    const r = await runHiringDeadlineSweep({ today: '2027-01-18' });
    expect(r.closed).toBe(0);
    expect(closes()).toEqual([]);
  });

  it('closes nothing when the holiday calendar or the settings cannot be read', async () => {
    world1();
    world.routes = world.routes.filter((x) => x.match !== HOLIDAY_SQL);
    route(HOLIDAY_SQL, { code: '08006', message: 'connection failure' });
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ ok: false, closed: 0 });
    expect(closes()).toEqual([]);

    world.queries = [];
    world.routes = [];
    world1({ settings: { code: '57014', message: 'statement timeout' } });
    const r2 = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r2).toMatchObject({ ok: false, closed: 0, examined: 0 });
    expect(closes()).toEqual([]);
  });

  it('closes nothing when priorities, extensions or earlier closures could not be joined', async () => {
    route(SETTINGS_SQL, [settingsOn()]);
    route(FULL_SQL, { code: '42P01', message: 'relation "hiring_deadline_closures" does not exist' });
    route(PLAIN_SQL, [app()]);
    route(HOLIDAY_SQL, []);
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r.closed).toBe(0);
    expect(r.errors.join(' ')).toContain('nothing was closed');
    expect(closes()).toEqual([]);
  });

  it('leaves alone an application a person reopened after the clock closed it', async () => {
    world1({ apps: [app({ closed_before: true })] });
    const r = await runHiringDeadlineSweep({ today: '2027-02-15' });
    expect(r.closed).toBe(0);
    expect(closes()).toEqual([]);
  });

  it('gives an application already waiting its whole window from the day the clock counts from', async () => {
    world1({ apps: [app({ submitted_on: '2026-10-01' })] });
    const r = await runHiringDeadlineSweep({ today: '2027-01-18' });
    expect(r.closed).toBe(0);
    expect(closes()).toEqual([]);
  });

  it('previews without writing anything, even with the clock on', async () => {
    world1();
    const r = await runHiringDeadlineSweep({ today: '2027-01-19', dryRun: true });
    expect(r).toMatchObject({ dryRun: true, wouldClose: 1, closed: 0 });
    expect(writes()).toEqual([]);
  });

  it('closes at most CLOSE_LIMIT in a run, oldest deadline first, and counts the rest', async () => {
    const start = Date.parse('2026-10-01T00:00:00Z');
    const many = Array.from({ length: CLOSE_LIMIT + 5 }, (_, i) => app({
      id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'),
      submitted_on: new Date(start + i * 86400000).toISOString().slice(0, 10),
      applicant_user_id: null, email: '',
    })).reverse();
    world1({ settings: [settingsOn({ count_from: '2026-09-01' })], apps: many });
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ closed: CLOSE_LIMIT, remaining: 5 });
    expect(closes()[0].params[0]).toBe('00000000-0000-4000-8000-000000000000');
  });

  it('records an email the mail server refused, and a candidate with no address', async () => {
    world1();
    world.emailResult = { ok: false, error: 'SMTP 550 mailbox unavailable' };
    const r = await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(r).toMatchObject({ closed: 1, emailed: 0, emailFailed: 1 });
    const outcome = world.queries.find((q) => /^UPDATE hiring_deadline_closures SET email_sent/.test(q.text));
    expect(outcome?.params.slice(0, 2)).toEqual([false, 'SMTP 550 mailbox unavailable']);

    world.queries = []; world.routes = []; world.emails = [];
    world1({ apps: [app({ email: '' })] });
    await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(world.emails).toEqual([]);
    const none = world.queries.find((q) => /^UPDATE hiring_deadline_closures SET email_sent/.test(q.text));
    expect(none?.params.slice(0, 2)).toEqual([null, 'no email address on the application']);
  });

  it('tells each holder about applications due soon, and the recruiters about unassigned ones', async () => {
    world1({ apps: [app(), app({ id: '5e6f7a8b-9c0d-4e1f-8a2b-4c5d6e7f8091', handler_user_id: null, handler_name: null })] });
    const r = await runHiringDeadlineSweep({ today: '2027-01-14' });
    expect(r).toMatchObject({ dueSoon: 2, closed: 0 });
    expect(world.notified).toEqual([expect.objectContaining({ userId: HANDLER, title: '1 application to decide soon', actionUrl: '/admin/recruitment/deadlines?show=due' })]);
    expect(world.notified[0].body).toContain('Mon 18 Jan 2027');
    expect(world.broadcasts).toEqual([expect.objectContaining({ audience: 'new_application', title: '1 unassigned application near the hiring deadline' })]);
  });

  it('tells nobody anything with the clock off', async () => {
    world1({ settings: [settingsOn({ auto_close: false })] });
    await runHiringDeadlineSweep({ today: '2027-01-14' });
    expect(world.notified).toEqual([]);
    expect(world.broadcasts).toEqual([]);
  });

  it('says how many it closed, once', async () => {
    world1();
    await runHiringDeadlineSweep({ today: '2027-01-19' });
    expect(world.broadcasts).toEqual([expect.objectContaining({ title: 'The hiring clock closed 1 application', actionUrl: '/admin/recruitment/deadlines?show=closed' })]);
  });
});

describe('the owner\u2019s changes', () => {
  const actor = { userId: OWNER, name: 'Owner' };

  it('records a posting\u2019s priority with a reason, only for a posting that exists', async () => {
    expect(await setRolePriority({ roleId: ROLE, priority: 'soon', reason: 'Holding up the release', actor })).toMatchObject({ ok: false });
    expect(await setRolePriority({ roleId: ROLE, priority: 'urgent', reason: 'no', actor })).toMatchObject({ ok: false });
    expect(writes()).toEqual([]);
    route(/^INSERT INTO hiring_role_priorities/, []);
    expect(await setRolePriority({ roleId: ROLE, priority: 'urgent', reason: 'Holding up the release', actor })).toEqual({ ok: false, error: 'That posting no longer exists. Nothing was changed.' });
    world.routes = [];
    route(/^INSERT INTO hiring_role_priorities/, [{ role_id: ROLE }]);
    expect(await setRolePriority({ roleId: ROLE, priority: 'urgent', reason: 'Holding up the release', actor })).toEqual({ ok: true });
    expect(world.queries.at(-1)?.text).toContain('FROM roles r WHERE r.id = $');
    expect(world.audits.at(-1)).toMatchObject({ action: 'hiring_deadlines.priority', entityId: ROLE, diff: { priority: 'urgent' } });
  });

  it('extends only an open application, removes an extension with 0, and refuses more than 30', async () => {
    expect(await setExtension({ applicationId: APP, extraDays: '31', reason: 'Candidate exams', actor })).toMatchObject({ ok: false });
    route(/^INSERT INTO hiring_deadline_extensions/, []);
    expect(await setExtension({ applicationId: APP, extraDays: '5', reason: 'Candidate exams', actor })).toMatchObject({ ok: false });
    world.routes = [];
    route(/^INSERT INTO hiring_deadline_extensions/, [{ application_id: APP }]);
    expect(await setExtension({ applicationId: APP, extraDays: '5', reason: 'Candidate exams', actor })).toEqual({ ok: true, removed: false });
    expect(world.queries.at(-1)?.text).toContain('a.status::text IN (');
    expect(await setExtension({ applicationId: APP, extraDays: '0', reason: 'Exams moved', actor })).toEqual({ ok: true, removed: true });
    expect(world.queries.at(-1)?.text).toContain('DELETE FROM hiring_deadline_extensions WHERE application_id = $1::uuid');
    expect(world.audits.map((x) => x.action)).toEqual(['hiring_deadlines.extension', 'hiring_deadlines.extension']);
  });
});

describe('deadlineNoteFor', () => {
  it('says when the clock closed an application', async () => {
    route(/FROM hiring_deadline_closures WHERE application_id/, [{ closed_on: '2027-01-19', deadline_on: '2027-01-18', working_days: 15 }]);
    const n = await deadlineNoteFor(APP, '2027-01-20');
    expect(n?.tone).toBe('muted');
    expect(n?.text).toContain('Closed by the hiring clock on Tue 19 Jan 2027');
  });

  it('gives an open application its deadline and how close it is', async () => {
    world1();
    route(/FROM hiring_deadline_closures WHERE application_id/, []);
    const n = await deadlineNoteFor(APP, '2027-01-11');
    expect(n).toEqual({ tone: 'ok', text: 'Decide by Mon 18 Jan 2027 (15 working days, Up to mid level, Normal priority). 5 working days left.' });
    expect(world.queries.find((q) => FULL_SQL.test(q.text))?.text).toContain('a.id = $1::uuid AND');
  });

  it('says the deadline could not be worked out when a read fails, instead of showing nothing or the default windows', async () => {
    const couldNot = { tone: 'muted', text: 'The hiring deadline could not be worked out just now.' };
    world1({ apps: { code: '57014', message: 'canceling statement due to statement timeout' } as any });
    route(/FROM hiring_deadline_closures WHERE application_id/, []);
    expect(await deadlineNoteFor(APP, '2027-01-11')).toEqual(couldNot);

    world.routes = [];
    world1({ settings: { code: '57014', message: 'canceling statement due to statement timeout' } as any });
    route(/FROM hiring_deadline_closures WHERE application_id/, []);
    expect(await deadlineNoteFor(APP, '2027-01-11')).toEqual(couldNot);
  });

  it('shows nothing for an application the clock never held', async () => {
    world1({ apps: [] });
    route(/FROM hiring_deadline_closures WHERE application_id/, []);
    expect(await deadlineNoteFor(APP, '2027-01-11')).toBeNull();
  });
});

describe('wiring', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');

  it('opens the page on applications.view and takes changes from the owner alone, before reading the form', () => {
    const src = read('src/pages/admin/recruitment/deadlines.astro');
    const view = src.indexOf("if (!can(user, 'applications.view'))");
    const post = src.indexOf("if (Astro.request.method === 'POST')");
    const owner = src.indexOf('if (!isOwner)');
    const form = src.indexOf('await Astro.request.formData()');
    expect(src).toContain("const isOwner = can(user, 'settings.edit');");
    expect(view).toBeGreaterThan(0);
    expect(post).toBeGreaterThan(view);
    expect(owner).toBeGreaterThan(post);
    expect(form).toBeGreaterThan(owner);
    expect(src).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('is in the menu under the same door, created by the setup button, and run every day', () => {
    expect(read('src/lib/admin-nav.ts')).toContain("{ id: 'recruitment-deadlines', label: 'Hiring deadlines', href: '/admin/recruitment/deadlines', icon: 'calendar', section: 'applications' }");
    expect(read('src/pages/admin/recruitment/deadlines.astro')).toContain('activeNav="recruitment-deadlines"');
    expect(read('src/lib/bootstrap-modules.ts')).toContain("{ name: 'hiring-deadlines', run: async () => (await import('@/lib/recruitment/hiring-deadlines')).ensureHiringDeadlineSchema() }");
    const crons = JSON.parse(read('vercel.json')).crons as { path: string }[];
    expect(crons.some((c) => c.path === '/api/cron/hiring-deadlines')).toBe(true);
    expect(existsSync(resolve(__dirname, '../../..', 'src/pages/api/cron/hiring-deadlines.ts'))).toBe(true);
  });

  it('checks the cron secret before it records a run or reads anything', () => {
    const src = read('src/pages/api/cron/hiring-deadlines.ts');
    const auth = src.indexOf('if (!isCronAuthorized(request, url))');
    expect(auth).toBeGreaterThan(0);
    expect(src.indexOf('runHiringDeadlineSweep(')).toBeGreaterThan(auth);
    expect(src.indexOf('withCronRun(CRON_ID')).toBeGreaterThan(auth);
  });

  it('shows the deadline on the application page', () => {
    const src = read('src/pages/admin/applications/[id].astro');
    expect(src).toContain('deadlineNote = await deadlineNoteFor(id);');
    expect(src).toContain('{deadlineNote && <div role="note"');
  });
});

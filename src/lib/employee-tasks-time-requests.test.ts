// Asking for more time on a task (the fifth pass of src/lib/employee-tasks.ts), over a stand-in database that
// answers by statement. Nothing here opens a connection. What Postgres itself makes of these statements (the
// lock, the guards, who reads a reason) is checked separately, against a real in-memory Postgres; see
// TEST_EVIDENCE.md.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  ASSIGNER: 'a0000000-0000-4000-8000-000000000001',
  WORKER: 'a0000000-0000-4000-8000-000000000003',
  EMP: 'e0000000-0000-4000-8000-000000000001',
  TASK: 'f0000000-0000-4000-8000-000000000001',
  REQ: 'b0000000-0000-4000-8000-000000000001',
}));

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  answer: (_text: string, _params: unknown[]): any => [],
  audits: [] as any[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.sent.push({ text, params: r.params });
      return world.answer(text, r.params);
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; } }));
vi.mock('@/lib/workforce/people-under', async () => {
  const { sql } = await import('drizzle-orm');
  return {
    assignableScopeSql: () => sql`(SCOPE)`,
    engagedSql: () => sql`(ENGAGED)`,
    orgGraphReady: async () => false,
    endedEngagements: async () => ({ ok: true, ended: new Set<string>() }),
  };
});

import {
  askForMoreTime,
  decideTimeRequest,
  getTaskTimeRequests,
  listTaskActivity,
  listTimeRequestsWaitingOn,
  withdrawTimeRequest,
  TIME_ASKABLE_STATUSES,
} from './employee-tasks';
import { US_PER_HOUR } from './task-duration-rule';
import { APPROVED_CHANGE_REASON } from './task-time-request-rule';

const TODAY = '2027-01-04';
const H3 = String(3 * US_PER_HOUR);
const H5 = 5 * US_PER_HOUR;
const REASON = 'The review found two more cases to cover.';
const NUL = String.fromCharCode(0);

const fail = (code: string) => { throw Object.assign(new Error('stand-in failure ' + code), { code }); };
const failWrapped = (code: string) => { throw Object.assign(new Error('Failed query'), { cause: { code, message: 'x' } }); };

/** The task as the snapshot selects it: an assignee's view by default. */
const snapRow = (over: any = {}) => ({
  id: ids.TASK,
  title: 'Write the brief',
  canonical_status: 'in_progress',
  allocated_us: H3,
  duration_exception: null,
  due_on: '2027-01-05',
  is_assignee: true,
  is_assigner: false,
  is_lead: false,
  collab_roles: '',
  has_open: false,
  deciders_exist: true,
  ...over,
});

/** A request as the list and the open-request read select it. */
const reqRow = (over: any = {}) => ({
  id: ids.REQ,
  asked_by_user_id: ids.WORKER,
  asked_us: String(H5),
  asked_due_on: '2027-01-10',
  from_us: H3,
  from_exception: null,
  from_due_on: '2027-01-05',
  asked_at: '2027-01-03T10:00:00.000Z',
  outcome: null,
  closed_at: null,
  asked_by_name: 'A. Worker',
  closed_by_name: null,
  asked_by_viewer: false,
  reason: REASON,
  closing_note: null,
  ...over,
});

const isSnapshot = (t: string) => t.startsWith('SELECT t.id, t.title, ') && t.includes('t.allocated_us, t.duration_exception, t.due_on') && t.includes('AS has_open');
const isList = (t: string) => t.startsWith('SELECT q.id, q.asked_us, q.asked_due_on');
const isOpenRead = (t: string) => t.startsWith('SELECT q.id, q.asked_by_user_id, q.asked_us');
const isAsk = (t: string) => t.startsWith('INSERT INTO employee_task_time_requests');
const isApprove = (t: string) => t.startsWith('WITH lk AS ( SELECT q.id, q.task_id');
const isDecline = (t: string) => t.startsWith("UPDATE employee_task_time_requests AS q SET outcome = 'declined'");
const isWithdraw = (t: string) => t.startsWith("UPDATE employee_task_time_requests AS q SET outcome = 'withdrawn'");
const writes = () => world.sent.filter((s) => /^(WITH|INSERT|UPDATE)\b/.test(s.text));

/**
 * The statuses a statement's guard lets through: the bound list right after the canonical reading of
 * t.status. The reading itself binds every status name, 'draft' included, so the whole parameter list
 * says nothing about the guard.
 */
function guardStatuses(s: { text: string; params: unknown[] }): unknown[] {
  const m = s.text.match(/ELSE 'assigned' END\) IN \(((?:\$\d+(?:, )?)+)\)/);
  if (!m) return [];
  return m[1].split(', ').map((ph) => s.params[Number(ph.slice(1)) - 1]);
}

/** Answer the snapshot, the list or the open read, and each write, from these. */
function answers(o: { snap?: any; list?: any[]; open?: any; write?: any; throwOn?: (t: string) => boolean; code?: string }) {
  world.answer = (text) => {
    if (o.throwOn && o.throwOn(text)) failWrapped(o.code || '57014');
    if (isSnapshot(text)) return o.snap === undefined ? [snapRow()] : (o.snap ? [o.snap] : []);
    if (isList(text)) return o.list || [];
    if (isOpenRead(text)) return o.open === undefined ? [reqRow()] : (o.open ? [o.open] : []);
    if (isAsk(text) || isApprove(text) || isDecline(text) || isWithdraw(text)) return o.write === undefined ? [{ id: ids.REQ, request_id: ids.REQ }] : o.write;
    return [];
  };
}

beforeEach(() => {
  world.sent = [];
  world.audits = [];
  world.answer = () => [];
});

describe('the statuses more time may be asked in', () => {
  it('are the ones given out and still to be done: no draft, never handed in or closed', () => {
    expect(TIME_ASKABLE_STATUSES).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
  });
});

describe('askForMoreTime', () => {
  const ask = { us: H5, dueOn: '2027-01-10', reason: REASON };

  it('refuses malformed ids before anything is sent', async () => {
    for (const [task, actor] of [['nope', ids.WORKER], [ids.TASK, 'nope'], ['', ids.WORKER], [ids.TASK, '']]) {
      expect(await askForMoreTime(task, actor, ask, { todayIso: TODAY })).toEqual({ ok: false, error: 'That task is not available.' });
    }
    expect(world.sent).toHaveLength(0);
  });

  it('writes the request, copying what the task carries from the row itself, under every guard, and audits it without the reason', async () => {
    answers({});
    const res = await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY, ipAddress: '203.0.113.9' });
    expect(res).toEqual({ ok: true, requestId: ids.REQ });
    const w = writes();
    expect(w).toHaveLength(1);
    const t = w[0].text;
    expect(t).toContain('INSERT INTO employee_task_time_requests (task_id, asked_by_user_id, asked_us, asked_due_on, from_us, from_exception, from_due_on, reason) SELECT t.id, $');
    expect(t).toContain('t.allocated_us, t.duration_exception, t.due_on, $');
    expect(guardStatuses(w[0])).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
    expect(t).toContain('AND NOT (');
    expect(t).toMatch(/AND t\.allocated_us IS NOT DISTINCT FROM \$\d+::bigint AND t\.duration_exception IS NOT DISTINCT FROM \$\d+::text AND t\.due_on IS NOT DISTINCT FROM \$\d+::date RETURNING id$/);
    const p = w[0].params;
    expect(p).toEqual(expect.arrayContaining([ids.WORKER, String(H5), '2027-01-10', REASON, H3, '2027-01-05']));
    expect(world.audits).toHaveLength(1);
    const a = world.audits[0];
    expect(a).toMatchObject({
      userId: ids.WORKER, action: 'task.time.ask', entity: 'employee_task', entityId: ids.TASK, ipAddress: '203.0.113.9',
      diff: { requestId: ids.REQ, asked: { allocatedUs: H5, dueOn: '2027-01-10' }, from: { allocatedUs: 3 * US_PER_HOUR, dueOn: '2027-01-05' }, roles: ['assignee'] },
    });
    expect(JSON.stringify(a)).not.toContain('two more cases');
  });

  it('lets somebody named as working on it ask too', async () => {
    answers({ snap: snapRow({ is_assignee: false, collab_roles: 'co_assignee' }) });
    expect((await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY })).ok).toBe(true);
  });

  it('checks again in the write that the asker is doing the task, as the assignee or as somebody named as working on it', async () => {
    answers({});
    await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY });
    const w = writes()[0];
    const doing = w.text.slice(0, w.text.indexOf('AND NOT ('));
    const roles = Array.from(doing.matchAll(/c\.role = \$(\d+)\)/g)).map((m) => w.params[Number(m[1]) - 1]);
    expect(roles.slice().sort()).toEqual(['assignee', 'co_assignee']);
    expect(doing).toMatch(/t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae WHERE ae\.user_id::text = \$\d+\)/);
  });

  it('writes the reason as the rule cleaned it, never as it was typed', async () => {
    answers({});
    await askForMoreTime(ids.TASK, ids.WORKER, { us: H5, reason: '  Two more' + NUL + ' cases turned up.  ' }, { todayIso: TODAY });
    const p = writes()[0].params;
    expect(p).toContain('Two more cases turned up.');
    expect(p.some((x) => typeof x === 'string' && x.indexOf(NUL) >= 0)).toBe(false);
  });

  it('reads from the row what it decides on: a request counts as open only while open, and a decider only while active', async () => {
    answers({});
    await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY });
    const t = world.sent.find((x) => isSnapshot(x.text))!.text;
    expect(t).toContain('EXISTS (SELECT 1 FROM employee_task_time_requests o WHERE o.task_id = t.id AND o.closed_at IS NULL) AS has_open');
    const deciders = t.slice(t.indexOf('AS has_open,'), t.indexOf('AS deciders_exist'));
    expect(deciders).toContain('SELECT 1 FROM users du WHERE du.id = t.assigned_by_user_id AND du.is_active = true');
    // A lead counts only while active, and only over the department of the person doing the task.
    expect(deciders).toContain('WHERE le.id = t.employee_id AND lu.is_active = true AND lower(lu.role::text) IN (');
    expect(deciders).toContain('AND lu.assigned_department_id::text = le.department_id::text)');
  });

  it('refuses whoever governs the task, whoever is not doing it, a draft, handed-in or closed work, an open request, and a task nobody can decide', async () => {
    const cases: [any, RegExp][] = [
      [snapRow({ is_assigner: true }), /change it directly on this page/],
      [snapRow({ is_assignee: false, is_lead: true }), /change it directly on this page/],
      [snapRow({ is_assignee: false, collab_roles: 'watcher' }), /asked for by the person doing this task/],
      [snapRow({ is_assignee: false, collab_roles: 'reviewer' }), /asked for by the person doing this task/],
      [snapRow({ canonical_status: 'draft' }), /not been given out yet/],
      [snapRow({ canonical_status: 'under_review' }), /handed in or closed/],
      [snapRow({ canonical_status: 'completed' }), /handed in or closed/],
      [snapRow({ has_open: true }), /already open on this task/],
      [snapRow({ deciders_exist: false }), /Nobody can decide a request on this task yet/],
      [snapRow({ allocated_us: null, due_on: null }), /nothing to extend/],
    ];
    for (const [snap, msg] of cases) {
      world.sent = [];
      answers({ snap });
      const res = await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY });
      expect(res.ok, String(msg)).toBe(false);
      expect(res.error, String(msg)).toMatch(msg);
      expect(writes(), String(msg)).toHaveLength(0);
    }
    expect(world.audits).toHaveLength(0);
  });

  it('says a task it cannot see is not available, in the words a missing one gets', async () => {
    answers({ snap: null });
    expect(await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY })).toEqual({ ok: false, error: 'That task is not available.' });
    expect(writes()).toHaveLength(0);
  });

  it('judges what is asked against what the task carries, before anything is written', async () => {
    answers({});
    const same = await askForMoreTime(ids.TASK, ids.WORKER, { us: 3 * US_PER_HOUR, reason: REASON }, { todayIso: TODAY });
    expect(same).toEqual({ ok: false, error: 'Ask for more than the time allowed now, which is 3 hours.' });
    const early = await askForMoreTime(ids.TASK, ids.WORKER, { dueOn: '2027-01-05', reason: REASON }, { todayIso: TODAY });
    expect(early.ok).toBe(false);
    const passed = await askForMoreTime(ids.TASK, ids.WORKER, { dueOn: '2027-01-06', reason: REASON }, { todayIso: '2027-01-07' });
    expect(passed).toEqual({ ok: false, error: 'Ask for a date from today on.' });
    const short = await askForMoreTime(ids.TASK, ids.WORKER, { us: H5, reason: 'abc' }, { todayIso: TODAY });
    expect(short.ok).toBe(false);
    expect(writes()).toHaveLength(0);
  });

  it('says the task changed when the guarded write lands on nothing, and that one is already open when the index refuses it', async () => {
    answers({ write: [] });
    expect(await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY })).toEqual({
      ok: false, error: 'That task changed while this page was open. Reload it and try again.',
    });
    for (const thrower of [() => fail('23505'), () => failWrapped('23505')]) {
      world.answer = (text) => (isAsk(text) ? thrower() : (isSnapshot(text) ? [snapRow()] : []));
      const res = await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY });
      expect(res).toEqual({ ok: false, error: expect.stringMatching(/already open on this task/) });
    }
    expect(world.audits).toHaveLength(0);
  });

  it('says not switched on for a database without the table or the columns, and never passes on the database\'s words', async () => {
    for (const code of ['42P01', '42703']) {
      answers({ throwOn: isSnapshot, code });
      expect(await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY })).toEqual({
        ok: false, error: 'Asking for more time is not switched on yet, so nothing was sent.',
      });
    }
    answers({ throwOn: isAsk, code: '57014' });
    expect(await askForMoreTime(ids.TASK, ids.WORKER, ask, { todayIso: TODAY })).toEqual({
      ok: false, error: 'Something went wrong saving that. Nothing was changed. Try again in a moment.',
    });
  });
});

describe('getTaskTimeRequests', () => {
  it('reads nothing for a malformed viewer, and says not found for a task this viewer cannot see', async () => {
    expect((await getTaskTimeRequests(ids.TASK, 'nope', { todayIso: TODAY })).reason).toBe('no-viewer');
    expect(world.sent).toHaveLength(0);
    answers({ snap: null });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ ok: true, reason: 'not-visible', open: null, past: [], mayAsk: false });
    expect(world.sent.filter((s) => isList(s.text))).toHaveLength(0);
  });

  it('lets the person doing it ask, and bounds the calendar, when nothing is open', async () => {
    answers({ list: [] });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({
      ok: true, reason: 'ok', mayAsk: true, askNote: null, decides: false, mayWithdraw: false, mayDecline: false,
      mayApprove: false, latestDueOn: '2028-01-05', today: TODAY,
      now: { us: 3 * US_PER_HOUR, exception: null, dueOn: '2027-01-05' },
    });
  });

  it('reads the requests under the task\'s visibility clause, newest first, with the reason and the note only for the asker and the deciders', async () => {
    answers({ list: [] });
    await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    const q = world.sent.find((s) => isList(s.text))!;
    expect(q.text).toMatch(/FROM employee_task_time_requests q JOIN employee_tasks t ON t\.id = q\.task_id WHERE t\.id = \$\d+::uuid AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae WHERE ae\.user_id::text = \$\d+\)\)/);
    expect(q.text).toMatch(/CASE WHEN q\.asked_by_user_id = \$\d+::uuid OR \(\(t\.assigned_by_user_id IS NOT NULL AND t\.assigned_by_user_id::text = \$\d+\) OR EXISTS \([^]*?\)\) THEN q\.reason END AS reason/);
    expect(q.text).toMatch(/THEN q\.closing_note END AS closing_note/);
    expect(q.text).toMatch(/ORDER BY q\.asked_at DESC, q\.id DESC LIMIT 50$/);
    const mine = q.text.match(/\(q\.asked_by_user_id = \$(\d+)::uuid\) AS asked_by_viewer/);
    expect(mine).not.toBeNull();
    expect(q.params[Number(mine![1]) - 1]).toBe(ids.WORKER);
    // The reason is never selected bare.
    expect(q.text).not.toMatch(/SELECT[^]*\bq\.reason\b(?! END)/);
    expect(q.params.filter((p) => p === ids.WORKER).length).toBeGreaterThanOrEqual(3);
  });

  it('shows the asker their own open request with a withdraw, and says nothing more about asking', async () => {
    answers({ snap: snapRow({ has_open: true }), list: [reqRow({ asked_by_viewer: true })] });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.open).toMatchObject({ id: ids.REQ, askedByViewer: true, askedUs: H5, askedDueOn: '2027-01-10', reason: REASON, outcome: null });
    expect(v.open!.from).toEqual({ us: 3 * US_PER_HOUR, exception: null, dueOn: '2027-01-05' });
    expect(v).toMatchObject({ mayAsk: false, askNote: null, mayWithdraw: true, mayDecline: false, mayApprove: false });
  });

  it('tells somebody else doing the work that a request is open, without its reason', async () => {
    answers({ snap: snapRow({ has_open: true }), list: [reqRow({ reason: null })] });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.open!.reason).toBeNull();
    expect(v).toMatchObject({ mayAsk: false, mayWithdraw: false, mayDecline: false });
    expect(v.askNote).toMatch(/already open on this task/);
  });

  it('lets a decider approve or decline, and says why not approve when the work is handed in, the task changed, or the date passed', async () => {
    const decider = snapRow({ is_assignee: false, is_assigner: true, has_open: true });
    answers({ snap: decider, list: [reqRow()] });
    let v = await getTaskTimeRequests(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v).toMatchObject({ decides: true, mayAsk: false, askNote: null, mayDecline: true, mayApprove: true, approveNote: null });

    answers({ snap: { ...decider, canonical_status: 'under_review' }, list: [reqRow()] });
    v = await getTaskTimeRequests(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v).toMatchObject({ mayDecline: true, mayApprove: false });
    expect(v.approveNote).toMatch(/handed in or closed/);

    answers({ snap: { ...decider, allocated_us: String(4 * US_PER_HOUR) }, list: [reqRow()] });
    v = await getTaskTimeRequests(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v.mayApprove).toBe(false);
    expect(v.approveNote).toMatch(/changed since this was asked/);

    answers({ snap: { ...decider, due_on: '2027-01-06' }, list: [reqRow()] });
    v = await getTaskTimeRequests(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v.approveNote).toMatch(/changed since this was asked/);

    answers({ snap: decider, list: [reqRow()] });
    v = await getTaskTimeRequests(ids.TASK, ids.ASSIGNER, { todayIso: '2027-01-11' });
    expect(v.mayApprove).toBe(false);
    expect(v.approveNote).toMatch(/already passed/);
  });

  it('never lets a decider decide a request they asked themselves', async () => {
    answers({ snap: snapRow({ is_assigner: true, has_open: true }), list: [reqRow({ asked_by_viewer: true })] });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ decides: true, mayDecline: false, mayApprove: false, mayWithdraw: true });
  });

  it('keeps closed requests apart, newest first, with how each ended', async () => {
    answers({
      list: [
        reqRow({ id: 'b0000000-0000-4000-8000-000000000003', outcome: 'declined', closed_at: '2027-01-02T09:00:00Z', closed_by_name: 'The Lead', closing_note: 'Budget is fixed.' }),
        reqRow({ id: 'b0000000-0000-4000-8000-000000000002', outcome: 'withdrawn', closed_at: '2027-01-01T09:00:00Z' }),
      ],
    });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.open).toBeNull();
    expect(v.past.map((q) => q.outcome)).toEqual(['declined', 'withdrawn']);
    expect(v.past[0]).toMatchObject({ closedByName: 'The Lead', note: 'Budget is fixed.' });
    expect(v.mayAsk).toBe(true);
  });

  it('says not set up for a database without the table or the columns, and a failed read is never an empty record', async () => {
    for (const [throwOn, code] of [[isSnapshot, '42703'], [isList, '42P01']] as const) {
      answers({ throwOn, code });
      expect((await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY })).reason).toBe('not-set-up');
    }
    answers({ throwOn: isList, code: '57014' });
    const v = await getTaskTimeRequests(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ ok: false, reason: 'lookup-failed', mayAsk: false, open: null });
  });
});

describe('decideTimeRequest', () => {
  const decider = () => snapRow({ is_assignee: false, is_assigner: true, has_open: true });

  it('refuses a decline without a reason, and malformed ids, before anything is sent', async () => {
    expect(await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'decline', { note: ' no ', todayIso: TODAY })).toEqual({
      ok: false, error: 'Say why the request is declined, in a few words. The person who asked will read it.',
    });
    expect(await decideTimeRequest(ids.TASK, ids.ASSIGNER, 'nope', 'approve', { todayIso: TODAY })).toEqual({ ok: false, error: 'That task is not available.' });
    expect(await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'maybe' as any, { todayIso: TODAY })).toEqual({ ok: false, error: 'That task is not available.' });
    expect(world.sent).toHaveLength(0);
  });

  it('refuses somebody who does not govern the task, a request that is no longer open, and one they asked themselves', async () => {
    answers({});
    expect((await decideTimeRequest(ids.TASK, ids.WORKER, ids.REQ, 'approve', { todayIso: TODAY })).error).toMatch(/decided by the person who assigned this task or by the department lead/);
    answers({ snap: decider(), open: null });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).error).toMatch(/already been decided or withdrawn/);
    answers({ snap: decider(), open: reqRow({ asked_by_user_id: ids.ASSIGNER }) });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'decline', { note: 'Not this time.', todayIso: TODAY })).error).toBe('A request you made yourself is decided by somebody else.');
    expect(writes()).toHaveLength(0);
  });

  it('declines in one guarded statement and audits it without the note', async () => {
    answers({ snap: decider() });
    const res = await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'decline', { note: 'Budget is fixed this quarter.', todayIso: TODAY });
    expect(res).toEqual({ ok: true });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].text).toMatch(/^UPDATE employee_task_time_requests AS q SET outcome = 'declined', closed_by_user_id = \$\d+::uuid, closed_at = NOW\(\), closing_note = \$\d+ WHERE q\.id = \$\d+::uuid AND q\.task_id = \$\d+::uuid AND q\.closed_at IS NULL AND q\.asked_by_user_id <> \$\d+::uuid AND EXISTS \(SELECT 1 FROM employee_tasks t WHERE t\.id = q\.task_id AND \(/);
    expect(w[0].params).toEqual(expect.arrayContaining([ids.ASSIGNER, 'Budget is fixed this quarter.', ids.REQ, ids.TASK]));
    expect(world.audits).toHaveLength(1);
    expect(world.audits[0]).toMatchObject({ action: 'task.time.decline', entityId: ids.TASK, diff: { requestId: ids.REQ, asked: { allocatedUs: H5, dueOn: '2027-01-10' } } });
    expect(JSON.stringify(world.audits[0])).not.toMatch(/Budget|two more cases/);
  });

  it('says the request was already decided when the guarded decline lands on nothing', async () => {
    answers({ snap: decider(), write: [] });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'decline', { note: 'Budget is fixed.', todayIso: TODAY })).error).toMatch(/already been decided or withdrawn/);
    expect(world.audits).toHaveLength(0);
  });

  it('refuses to approve handed-in work, a request the task has moved on from, and a date that has passed, before anything is written', async () => {
    answers({ snap: { ...decider(), canonical_status: 'approved' } });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).error).toMatch(/handed in or closed/);
    answers({ snap: { ...decider(), allocated_us: String(6 * US_PER_HOUR) } });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).error).toMatch(/changed since this was asked/);
    answers({ snap: decider() });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: '2027-01-11' })).error).toMatch(/already passed/);
    expect(writes()).toHaveLength(0);
  });

  it('approves in one statement: the request locked, the task set under the same guards, the request closed from the update, and the record written', async () => {
    answers({ snap: decider() });
    const res = await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { note: 'Fine, thanks.', todayIso: TODAY, ipAddress: '203.0.113.9' });
    expect(res).toEqual({ ok: true });
    const w = writes();
    expect(w).toHaveLength(1);
    const t = w[0].text;
    expect(t).toMatch(/^WITH lk AS \( SELECT q\.id, q\.task_id, q\.asked_us, q\.asked_due_on, q\.from_us, q\.from_exception, q\.from_due_on FROM employee_task_time_requests q WHERE q\.id = \$\d+::uuid AND q\.task_id = \$\d+::uuid AND q\.closed_at IS NULL AND q\.asked_by_user_id <> \$\d+::uuid FOR UPDATE \)/);
    expect(t).toContain('UPDATE employee_tasks AS t SET allocated_us = CASE WHEN lk.asked_us IS NULL THEN t.allocated_us ELSE lk.asked_us END');
    expect(t).toContain('due_on = CASE WHEN lk.asked_due_on IS NULL THEN t.due_on ELSE lk.asked_due_on END');
    expect(t).toContain('FROM lk WHERE t.id = lk.task_id AND');
    expect(t).toContain('AND t.allocated_us IS NOT DISTINCT FROM lk.from_us AND t.duration_exception IS NOT DISTINCT FROM lk.from_exception AND t.due_on IS NOT DISTINCT FROM lk.from_due_on RETURNING');
    expect(t).toMatch(/dec AS \( UPDATE employee_task_time_requests AS q SET outcome = 'approved', closed_by_user_id = \$\d+::uuid, closed_at = NOW\(\), closing_note = \$\d+ FROM upd WHERE q\.id = upd\.request_id RETURNING q\.id \)/);
    expect(t).toContain('rec AS ( INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at) SELECT upd.id, upd.allocated_us, upd.duration_exception, $');
    expect(t).toContain('FROM upd WHERE upd.asked_us IS NOT NULL RETURNING task_id )');
    // The status guard sits in the task update's own WHERE, where a concurrent change is re-checked.
    expect(guardStatuses(w[0])).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
    expect(t.indexOf("ELSE 'assigned' END) IN (")).toBeGreaterThan(t.indexOf('upd AS ( UPDATE employee_tasks'));
    expect(t.indexOf("ELSE 'assigned' END) IN (")).toBeLessThan(t.indexOf('), dec AS ('));
    expect(w[0].params).toEqual(expect.arrayContaining([ids.REQ, ids.TASK, ids.ASSIGNER, 'Fine, thanks.', APPROVED_CHANGE_REASON]));
    // The asker's reason is never written into the record everyone on the task reads.
    expect(w[0].params).not.toContain(REASON);
    expect(world.audits).toHaveLength(1);
    expect(world.audits[0]).toMatchObject({
      userId: ids.ASSIGNER, action: 'task.time.approve', entityId: ids.TASK, ipAddress: '203.0.113.9',
      diff: { requestId: ids.REQ, asked: { allocatedUs: H5, dueOn: '2027-01-10' }, from: { allocatedUs: 3 * US_PER_HOUR, dueOn: '2027-01-05' }, roles: ['assigner'] },
    });
    expect(JSON.stringify(world.audits[0])).not.toMatch(/Fine, thanks|two more cases/);
  });

  it('finds the request only open, only on this task, and only under the task\'s visibility clause', async () => {
    answers({ snap: decider() });
    await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY });
    const o = world.sent.find((x) => isOpenRead(x.text))!;
    const m = o.text.match(/WHERE q\.id = \$(\d+)::uuid AND t\.id = \$(\d+)::uuid AND q\.closed_at IS NULL AND \(\(t\.employee_id IN/);
    expect(m).not.toBeNull();
    expect(o.params[Number(m![1]) - 1]).toBe(ids.REQ);
    expect(o.params[Number(m![2]) - 1]).toBe(ids.TASK);
  });

  it('moves who set the time and when only with the time, keeps the task\'s no-set-time reason for a date alone, and checks the decider again in the update', async () => {
    answers({ snap: decider() });
    await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY });
    const w = writes()[0];
    const t = w.text;
    expect(t).toContain('duration_exception = CASE WHEN lk.asked_us IS NULL THEN t.duration_exception ELSE NULL END');
    expect(t).toMatch(/duration_set_by_user_id = CASE WHEN lk\.asked_us IS NULL THEN t\.duration_set_by_user_id ELSE \$\d+::uuid END/);
    expect(t).toContain('duration_set_at = CASE WHEN lk.asked_us IS NULL THEN t.duration_set_at ELSE NOW() END');
    const upd = t.slice(t.indexOf('upd AS ( UPDATE employee_tasks'), t.indexOf('), dec AS ('));
    const gov = upd.match(/AND \(\(t\.assigned_by_user_id IS NOT NULL AND t\.assigned_by_user_id::text = \$(\d+)\) OR EXISTS/);
    expect(gov).not.toBeNull();
    expect(w.params[Number(gov![1]) - 1]).toBe(ids.ASSIGNER);
    // The record row names the decider and the fixed sentence, at the instant the task was set.
    const rec = t.match(/SELECT upd\.id, upd\.allocated_us, upd\.duration_exception, \$(\d+), \$(\d+)::uuid, upd\.duration_set_at FROM upd WHERE upd\.asked_us IS NOT NULL/);
    expect(rec).not.toBeNull();
    expect(w.params[Number(rec![1]) - 1]).toBe(APPROVED_CHANGE_REASON);
    expect(w.params[Number(rec![2]) - 1]).toBe(ids.ASSIGNER);
  });

  it('approves a due date asked for on the day itself', async () => {
    answers({ snap: decider() });
    expect(await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: '2027-01-10' })).toEqual({ ok: true });
  });

  it('says the task changed when the approval lands on nothing, and writes no audit', async () => {
    answers({ snap: decider(), write: [] });
    expect(await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).toEqual({
      ok: false, error: 'That task changed while this page was open. Reload it and try again.',
    });
    expect(world.audits).toHaveLength(0);
  });

  it('lets the department lead decide too, and says not switched on for a database without the table', async () => {
    answers({ snap: snapRow({ is_assignee: false, is_lead: true, has_open: true }) });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).ok).toBe(true);
    answers({ throwOn: isOpenRead, code: '42P01', snap: decider() });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).error).toBe('Asking for more time is not switched on yet, so nothing was sent.');
    answers({ throwOn: isApprove, code: '40001', snap: decider() });
    expect((await decideTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ, 'approve', { todayIso: TODAY })).error).toBe('Something went wrong saving that. Nothing was changed. Try again in a moment.');
  });
});

describe('withdrawTimeRequest', () => {
  it('lets only the person who asked withdraw it, in one guarded statement, audited', async () => {
    // Asked by the worker; the person who assigned the task tries to withdraw it.
    answers({ open: reqRow(), snap: snapRow({ is_assignee: false, is_assigner: true, has_open: true }) });
    expect((await withdrawTimeRequest(ids.TASK, ids.ASSIGNER, ids.REQ)).error).toBe('Only the person who asked for more time can withdraw the request.');
    expect(writes()).toHaveLength(0);

    answers({});
    expect(await withdrawTimeRequest(ids.TASK, ids.WORKER, ids.REQ, { ipAddress: '203.0.113.9' })).toEqual({ ok: true });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].text).toMatch(/^UPDATE employee_task_time_requests AS q SET outcome = 'withdrawn', closed_by_user_id = \$\d+::uuid, closed_at = NOW\(\) WHERE q\.id = \$\d+::uuid AND q\.task_id = \$\d+::uuid AND q\.closed_at IS NULL AND q\.asked_by_user_id = \$\d+::uuid AND EXISTS \(SELECT 1 FROM employee_tasks t WHERE t\.id = q\.task_id AND \(/);
    expect(world.audits[0]).toMatchObject({ action: 'task.time.withdraw', userId: ids.WORKER, diff: { requestId: ids.REQ } });
  });

  it('says it was already decided when the guarded write lands on nothing or the request is not open', async () => {
    answers({ write: [] });
    expect((await withdrawTimeRequest(ids.TASK, ids.WORKER, ids.REQ)).error).toMatch(/already been decided or withdrawn/);
    answers({ open: null });
    expect((await withdrawTimeRequest(ids.TASK, ids.WORKER, ids.REQ)).error).toMatch(/already been decided or withdrawn/);
    expect(world.audits).toHaveLength(0);
  });
});

describe('listTimeRequestsWaitingOn', () => {
  it('reads the open requests on tasks this viewer decides, asked by somebody else, oldest first', async () => {
    expect((await listTimeRequestsWaitingOn('nope')).reason).toBe('no-viewer');
    expect(world.sent).toHaveLength(0);
    world.answer = () => [{ id: ids.REQ, task_id: ids.TASK, title: 'Write the brief', asked_at: '2027-01-03T10:00:00Z', asked_by_name: 'A. Worker' }];
    const v = await listTimeRequestsWaitingOn(ids.ASSIGNER);
    expect(v).toEqual({ ok: true, reason: 'ok', more: false, items: [{ requestId: ids.REQ, taskId: ids.TASK, title: 'Write the brief', askedByName: 'A. Worker', askedAt: '2027-01-03T10:00:00Z' }] });
    const t = world.sent[0].text;
    expect(t).toMatch(/WHERE q\.closed_at IS NULL AND q\.asked_by_user_id <> \$\d+::uuid AND \(\(t\.assigned_by_user_id IS NOT NULL AND t\.assigned_by_user_id::text = \$\d+\) OR EXISTS/);
    expect(t).toMatch(/ORDER BY q\.asked_at ASC, q\.id ASC LIMIT \$\d+$/);
    expect(world.sent[0].params[world.sent[0].params.length - 1]).toBe(51);
  });

  it('lists fifty and says there were more, and tells not set up from a failed read', async () => {
    world.answer = () => Array.from({ length: 51 }, (_, i) => ({ id: ids.REQ, task_id: ids.TASK, title: 'T' + i, asked_at: '2027-01-03T10:00:00Z', asked_by_name: null }));
    const v = await listTimeRequestsWaitingOn(ids.ASSIGNER);
    expect(v.items).toHaveLength(50);
    expect(v.more).toBe(true);
    world.answer = () => failWrapped('42P01');
    expect((await listTimeRequestsWaitingOn(ids.ASSIGNER)).reason).toBe('not-set-up');
    world.answer = () => fail('57014');
    expect(await listTimeRequestsWaitingOn(ids.ASSIGNER)).toEqual({ ok: false, reason: 'lookup-failed', items: [], more: false });
  });
});

describe('the activity trail', () => {
  const entry = (action: string, diff: any) => ({ action, diff, created_at: '2027-01-03T10:00:00Z', actor_name: 'A. Worker', target_name: null });

  it('says who asked, approved, declined or withdrew, what was asked, and never a reason or a note', async () => {
    const asked = { allocatedUs: H5, dueOn: '2027-01-10' };
    const from = { allocatedUs: 3 * US_PER_HOUR, dueOn: '2027-01-05' };
    world.answer = () => [
      entry('task.time.ask', { asked, from, roles: ['assignee'], reason: 'SECRET' }),
      entry('task.time.approve', { asked, from, roles: ['assigner'], note: 'SECRET' }),
      entry('task.time.decline', { asked: { allocatedUs: null, dueOn: '2027-01-10' }, from, roles: ['lead'] }),
      entry('task.time.withdraw', { asked: { allocatedUs: H5, dueOn: null }, from, roles: ['assignee'] }),
    ];
    const v = await listTaskActivity(ids.TASK, ids.WORKER);
    expect(v.ok).toBe(true);
    expect(v.entries.map((e) => [e.action, e.actorRole, e.note])).toEqual([
      ['asked for more time', 'the assignee', 'Asked for 5 hours instead of 3 hours, and due 10 January 2027 instead of 5 January 2027.'],
      ['approved more time', 'the person who assigned it', 'Time allowed now 5 hours. Due 10 January 2027.'],
      ['declined a request for more time', 'the department lead', 'It asked for due 10 January 2027 instead of 5 January 2027.'],
      ['withdrew a request for more time', 'the assignee', 'It asked for 5 hours instead of 3 hours.'],
    ]);
    expect(JSON.stringify(v.entries)).not.toContain('SECRET');
  });
});

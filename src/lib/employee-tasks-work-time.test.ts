// The time worked on a task (the sixth pass of src/lib/employee-tasks.ts), over a stand-in database that answers
// by statement. Nothing here opens a connection. What Postgres itself makes of these statements (the index, the
// lock, the overlap and the clock) is checked separately, against a real in-memory Postgres; see TEST_EVIDENCE.md.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  ASSIGNER: 'a0000000-0000-4000-8000-000000000001',
  WORKER: 'a0000000-0000-4000-8000-000000000003',
  TASK: 'f0000000-0000-4000-8000-000000000001',
  OTHER_TASK: 'f0000000-0000-4000-8000-000000000002',
  ENTRY: 'c0000000-0000-4000-8000-000000000001',
}));

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[]; tx: boolean }[],
  answer: (_text: string, _params: unknown[]): any => [],
  audits: [] as any[],
}));

vi.mock('@/lib/db', () => {
  const run = async (q: any, tx: boolean) => {
    const r = new PgDialect().sqlToQuery(q);
    const text = r.sql.replace(/\s+/g, ' ').trim();
    world.sent.push({ text, params: r.params, tx });
    return world.answer(text, r.params);
  };
  return {
    db: {
      execute: (q: any) => run(q, false),
      transaction: async (fn: (tx: any) => Promise<any>) => {
        world.sent.push({ text: 'BEGIN', params: [], tx: true });
        try {
          const out = await fn({ execute: (q: any) => run(q, true) });
          world.sent.push({ text: 'COMMIT', params: [], tx: true });
          return out;
        } catch (e) {
          world.sent.push({ text: 'ROLLBACK', params: [], tx: true });
          throw e;
        }
      },
    },
  };
});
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
  addHandTime,
  getMyRunningTimer,
  getTaskWorkTime,
  readTaskWorkTotals,
  startTaskTimer,
  stopTaskTimer,
  voidTimeEntry,
  TIME_ASKABLE_STATUSES,
  TIME_RECORDABLE_STATUSES,
} from './employee-tasks';
import { US_PER_HOUR, US_PER_MINUTE } from './task-duration-rule';

const TODAY = '2027-01-04';
// 10:00 UTC is 15:30 in India.
const NOW = new Date('2027-01-04T10:00:00.000Z');
const H3 = String(3 * US_PER_HOUR);
const NUL = String.fromCharCode(0);

const failWrapped = (code: string) => { throw Object.assign(new Error('Failed query'), { cause: { code, message: 'x' } }); };

/** The task as a write's snapshot selects it: the worker's view by default. */
const snapRow = (over: any = {}) => ({
  id: ids.TASK,
  title: 'Write the brief',
  canonical_status: 'in_progress',
  created_day: '2027-01-01',
  is_assignee: true,
  is_assigner: false,
  is_lead: false,
  collab_roles: '',
  ...over,
});

/** The task as the page's first read selects it, with its totals. */
const headRow = (over: any = {}) => ({
  id: ids.TASK,
  canonical_status: 'in_progress',
  allocated_us: H3,
  duration_exception: null,
  created_day: '2027-01-01',
  is_assignee: true,
  is_assigner: false,
  is_lead: false,
  collab_roles: '',
  total_us: String(90 * US_PER_MINUTE),
  people: 1,
  first_started_at: '2027-01-03 04:00:00+00',
  mine_us: String(90 * US_PER_MINUTE),
  ...over,
});

const entryRow = (over: any = {}) => ({
  id: ids.ENTRY,
  source: 'hand',
  started_at: '2027-01-03 04:00:00+00',
  ended_at: '2027-01-03 05:30:00+00',
  worked_us: String(90 * US_PER_MINUTE),
  note: 'On the train',
  recorded_at: '2027-01-04 06:00:00+00',
  voided_at: null,
  void_reason: null,
  running_us: null,
  mine: true,
  who_name: 'W. Orker',
  voided_by_name: null,
  ...over,
});

const runningRow = (over: any = {}) => ({
  id: ids.ENTRY,
  task_id: ids.TASK,
  started_at: '2027-01-04 09:00:00+00',
  running_us: String(60 * US_PER_MINUTE),
  title: 'Write the brief',
  ...over,
});

const isHead = (t: string) => t.startsWith('SELECT t.id, (CASE') && t.includes('AS total_us');
const isSnapshot = (t: string) => t.startsWith('SELECT t.id, t.title, (CASE') && t.includes('AS created_day');
const isList = (t: string) => t.startsWith('SELECT e.id, e.source, e.started_at');
const isByPerson = (t: string) => t.startsWith('SELECT (e.user_id = ') && t.includes('GROUP BY e.user_id');
const isRunning = (t: string) => t.startsWith('SELECT e.id, e.task_id, e.started_at, GREATEST(0');
const isLock = (t: string) => t.startsWith('SELECT pg_advisory_xact_lock(hashtextextended(');
const isStart = (t: string) => t.startsWith('INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at) SELECT');
const isHand = (t: string) => t.startsWith('INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at, ended_at, worked_us, note)');
const isStop = (t: string) => t.startsWith('UPDATE employee_task_time_entries AS e SET ended_at');
const isVoid = (t: string) => t.startsWith('UPDATE employee_task_time_entries AS e SET voided_at');
const isClash = (t: string) => t.startsWith('SELECT o.started_at, o.ended_at');
const isClock = (t: string) => t.includes('::timestamptz <= NOW()) AS over');
const isVoidLeft = (t: string) => t.startsWith('SELECT (e.ended_at IS NULL) AS running');
const isTotals = (t: string) => t.startsWith('SELECT e.task_id, COALESCE(SUM(e.worked_us), 0)::bigint AS total_us');
const writes = () => world.sent.filter((s) => /^(WITH|INSERT|UPDATE)\b/.test(s.text));
const sentOne = (pred: (t: string) => boolean) => {
  const all = world.sent.filter((s) => pred(s.text));
  expect(all).toHaveLength(1);
  return all[0];
};

/** The statuses a statement's guard lets through: the bound list right after the canonical reading of t.status. */
function guardStatuses(s: { text: string; params: unknown[] }): unknown[] {
  const m = s.text.match(/ELSE 'assigned' END\) IN \(((?:\$\d+(?:, )?)+)\)/);
  if (!m) return [];
  return m[1].split(', ').map((ph) => s.params[Number(ph.slice(1)) - 1]);
}

/** Every collaborator role a statement binds, in order. */
function collabRoles(s: { text: string; params: unknown[] }): unknown[] {
  return [...s.text.matchAll(/c\.role = \$(\d+)/g)].map((m) => s.params[Number(m[1]) - 1]);
}

/** The value bound at the first placeholder after `marker` in a statement. */
function boundAfter(s: { text: string; params: unknown[] }, marker: string): unknown {
  const i = s.text.indexOf(marker);
  expect(i, marker).toBeGreaterThanOrEqual(0);
  const m = s.text.slice(i + marker.length).match(/\$(\d+)/);
  return m ? s.params[Number(m[1]) - 1] : undefined;
}

function answers(o: {
  snap?: any; head?: any; list?: any[]; byPerson?: any[]; running?: any; write?: any; clash?: any; over?: boolean;
  left?: any; totals?: any[]; throwOn?: (t: string) => boolean; code?: string;
}) {
  world.answer = (text) => {
    if (o.throwOn && o.throwOn(text)) failWrapped(o.code || '57014');
    if (isHead(text)) return o.head === undefined ? [headRow()] : (o.head ? [o.head] : []);
    if (isSnapshot(text)) return o.snap === undefined ? [snapRow()] : (o.snap ? [o.snap] : []);
    if (isList(text)) return o.list || [];
    if (isByPerson(text)) return o.byPerson || [];
    if (isRunning(text)) return o.running ? [o.running] : [];
    if (isLock(text)) return [{ pg_advisory_xact_lock: '' }];
    if (isStart(text) || isHand(text) || isStop(text) || isVoid(text)) {
      return o.write === undefined ? [{ id: ids.ENTRY, task_id: ids.TASK, worked_us: String(90 * US_PER_MINUTE), source: 'timer' }] : o.write;
    }
    if (isClash(text)) return o.clash ? [o.clash] : [];
    if (isClock(text)) return [{ over: o.over === undefined ? true : o.over }];
    if (isVoidLeft(text)) return o.left ? [o.left] : [];
    if (isTotals(text)) return o.totals || [];
    return [];
  };
}

beforeEach(() => {
  world.sent = [];
  world.audits = [];
  world.answer = () => [];
});

describe('the statuses time may be recorded in', () => {
  it('are the ones more time may be asked in: given out and still to be done', () => {
    expect(TIME_RECORDABLE_STATUSES).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
    expect(TIME_RECORDABLE_STATUSES).toEqual(TIME_ASKABLE_STATUSES);
    expect(TIME_RECORDABLE_STATUSES).not.toBe(TIME_ASKABLE_STATUSES);
  });
});

describe('reading a task\'s time worked', () => {
  it('reads nothing for a viewer that is not one, and says the task is not there when it cannot be seen', async () => {
    expect((await getTaskWorkTime(ids.TASK, 'nobody')).reason).toBe('no-viewer');
    expect(world.sent).toHaveLength(0);
    answers({ head: null });
    const v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ ok: true, reason: 'not-visible', entries: [], totalUs: 0 });
    expect(world.sent).toHaveLength(1);
    expect(world.sent[0].text).toContain('WHERE t.id = $');
    expect(world.sent[0].text).toMatch(/AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae/);
    // A malformed task id reads nothing at all: the statement says WHERE false, so no cast can throw.
    world.sent = [];
    answers({ head: null });
    expect((await getTaskWorkTime('not-a-uuid', ids.WORKER)).reason).toBe('not-visible');
    expect(world.sent).toHaveLength(1);
    expect(world.sent[0].text).toContain('WHERE false AND');
    expect(world.sent[0].params).not.toContain('not-a-uuid');
  });

  it('counts only stopped entries that are not voided, by everybody, and the viewer\'s own apart', async () => {
    answers({ head: headRow({ total_us: String(150 * US_PER_MINUTE), people: 2, mine_us: String(90 * US_PER_MINUTE) }) });
    const v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({
      ok: true, reason: 'ok', totalUs: 150 * US_PER_MINUTE, people: 2, mineUs: 90 * US_PER_MINUTE,
      allocatedUs: 3 * US_PER_HOUR, noSetTime: false, firstStartedAt: '2027-01-03 04:00:00+00', firstDay: '2027-01-01', today: TODAY,
    });
    const head = sentOne(isHead);
    const stoppedLive = 'w.voided_at IS NULL AND w.ended_at IS NOT NULL';
    expect(head.text.split(stoppedLive).length - 1).toBe(3);
    expect(head.text).toContain('(SELECT MIN(w.started_at) FROM employee_task_time_entries w WHERE w.task_id = t.id AND w.voided_at IS NULL) AS first_started_at');
    expect(boundAfter(head, 'AND w.user_id = ')).toBe(ids.WORKER);
    expect(head.text).toContain('((t.created_at AT TIME ZONE $');
    expect(head.params).toContain('Asia/Kolkata');
  });

  it('reads the entries newest first, only the viewer\'s own unless they govern the task, and maps each', async () => {
    answers({
      list: [
        entryRow({ id: 'c0000000-0000-4000-8000-000000000002', source: 'timer', ended_at: null, worked_us: null, running_us: String(5 * US_PER_MINUTE), note: null }),
        entryRow({ note: 'On the train' + NUL, voided_at: '2027-01-04 07:00:00+00', void_reason: 'Typed the wrong day', voided_by_name: 'W. Orker' }),
      ],
    });
    const v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    const list = sentOne(isList);
    expect(list.text).toMatch(/AND \(e\.user_id = \$\d+::uuid OR \(/);
    expect(boundAfter(list, 'AND (e.user_id = ')).toBe(ids.WORKER);
    // Everybody's entries only for whoever governs the task, the assigner or the lead: never for somebody else
    // doing it, so no collaborator role is asked for.
    expect(list.text).toMatch(/AND \(e\.user_id = \$\d+::uuid OR \(\(t\.assigned_by_user_id IS NOT NULL AND t\.assigned_by_user_id::text = \$\d+\) OR EXISTS \( SELECT 1 FROM users lu, hr_employees le /);
    expect(collabRoles(list)).toEqual([]);
    // Under the task's own visibility clause as well as the head's.
    expect(list.text).toMatch(/JOIN employee_tasks t ON t\.id = e\.task_id WHERE t\.id = \$\d+::uuid AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae/);
    expect(list.text).toMatch(/ORDER BY e\.started_at DESC, e\.id DESC LIMIT \$\d+$/);
    expect(list.params[list.params.length - 1]).toBe(101);
    expect(v.entries).toEqual([
      {
        id: 'c0000000-0000-4000-8000-000000000002', whoName: 'W. Orker', mine: true, source: 'timer',
        startedAt: '2027-01-03 04:00:00+00', endedAt: null, workedUs: null, runningUs: 5 * US_PER_MINUTE,
        recordedAt: '2027-01-04 06:00:00+00', note: null, voidedAt: null, voidedByName: null, voidReason: null,
      },
      {
        id: ids.ENTRY, whoName: 'W. Orker', mine: true, source: 'hand',
        startedAt: '2027-01-03 04:00:00+00', endedAt: '2027-01-03 05:30:00+00', workedUs: 90 * US_PER_MINUTE, runningUs: null,
        recordedAt: '2027-01-04 06:00:00+00', note: 'On the train', voidedAt: '2027-01-04 07:00:00+00', voidedByName: 'W. Orker',
        voidReason: 'Typed the wrong day',
      },
    ]);
    expect(v.entriesMore).toBe(false);
    // The person doing it is not shown the time per person.
    expect(world.sent.filter((s) => isByPerson(s.text))).toHaveLength(0);
    expect(v.byPerson).toEqual([]);
    expect(v.seesEveryone).toBe(false);
  });

  it('says there were more than a hundred entries, and shows a hundred', async () => {
    answers({ list: Array.from({ length: 101 }, (_, i) => entryRow({ id: 'c0000000-0000-4000-8000-' + String(i).padStart(12, '0') })) });
    const v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.entries).toHaveLength(100);
    expect(v.entriesMore).toBe(true);
  });

  it('gives whoever governs the task everybody\'s time, per person in name order, never ranked', async () => {
    answers({
      head: headRow({ is_assignee: false, is_assigner: true, collab_roles: 'approver' }),
      byPerson: [
        { mine: false, who_name: 'A. Helper', total_us: '0', running: true },
        { mine: false, who_name: 'W. Orker', total_us: String(90 * US_PER_MINUTE), running: false },
      ],
    });
    const v = await getTaskWorkTime(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v.seesEveryone).toBe(true);
    expect(v.doing).toBe(false);
    expect(v.mayRecord).toBe(false);
    expect(v.recordNote).toBeNull();
    expect(v.byPerson).toEqual([
      { name: 'A. Helper', mine: false, totalUs: 0, running: true },
      { name: 'W. Orker', mine: false, totalUs: 90 * US_PER_MINUTE, running: false },
    ]);
    const by = sentOne(isByPerson);
    expect(by.text).toContain('COALESCE(SUM(e.worked_us) FILTER (WHERE e.ended_at IS NOT NULL), 0)::bigint AS total_us');
    expect(by.text).toContain('BOOL_OR(e.ended_at IS NULL) AS running');
    expect(by.text).toContain('AND e.voided_at IS NULL GROUP BY e.user_id ORDER BY who_name ASC NULLS LAST, e.user_id ASC');
    expect(by.text).toMatch(/AND \(\(t\.assigned_by_user_id IS NOT NULL AND t\.assigned_by_user_id::text = \$\d+\) OR EXISTS/);
    expect(by.text).not.toMatch(/ORDER BY [^,]*total/);
  });

  it('lets the person doing the work record while it is to be done, and says why not otherwise', async () => {
    answers({});
    let v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ doing: true, mayRecord: true, recordNote: null });
    answers({ head: headRow({ canonical_status: 'draft' }) });
    v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ doing: true, mayRecord: false, recordNote: 'This task has not been given out yet, so there is no work to record time on.' });
    for (const status of ['under_review', 'approved', 'completed', 'cancelled', 'archived']) {
      answers({ head: headRow({ canonical_status: status }) });
      v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
      expect(v.recordNote, status).toBe('Time is recorded while the work is still to be done. This task has been handed in or closed.');
      expect(v.mayRecord).toBe(false);
    }
    // Somebody named as working on it records too; a watcher or a reviewer does not, and is told nothing.
    answers({ head: headRow({ is_assignee: false, collab_roles: 'co_assignee' }) });
    expect((await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY })).mayRecord).toBe(true);
    for (const role of ['watcher', 'reviewer', 'approver']) {
      answers({ head: headRow({ is_assignee: false, collab_roles: role }) });
      v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
      expect(v, role).toMatchObject({ doing: false, mayRecord: false, recordNote: null });
    }
  });

  it('shows the viewer\'s running timer here, or where else it runs to somebody doing this task', async () => {
    answers({ running: runningRow() });
    let v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.running).toEqual({
      entryId: ids.ENTRY, taskId: ids.TASK, title: 'Write the brief', startedAt: '2027-01-04 09:00:00+00', runningUs: 60 * US_PER_MINUTE,
    });
    expect(v.runningElsewhere).toBeNull();
    const run = sentOne(isRunning);
    expect(run.text).toContain('FROM employee_task_time_entries e WHERE e.user_id = $');
    expect(run.text).toContain('AND e.ended_at IS NULL ORDER BY e.started_at DESC, e.id DESC LIMIT 1');
    expect(boundAfter(run, 'WHERE e.user_id = ')).toBe(ids.WORKER);
    // The title comes only from a task the viewer can still see.
    expect(run.text).toMatch(/\(SELECT COALESCE\(t\.title, ''\) FROM employee_tasks t WHERE t\.id = e\.task_id AND \(\(t\.employee_id IN/);

    answers({ running: runningRow({ task_id: ids.OTHER_TASK, title: null }) });
    v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v.running).toBeNull();
    expect(v.runningElsewhere).toMatchObject({ taskId: ids.OTHER_TASK, title: null });

    answers({ head: headRow({ is_assignee: false, is_assigner: true }), running: runningRow({ task_id: ids.OTHER_TASK }) });
    v = await getTaskWorkTime(ids.TASK, ids.ASSIGNER, { todayIso: TODAY });
    expect(v.runningElsewhere).toBeNull();
  });

  it('reads No set time and none set apart, and nothing recorded as zero', async () => {
    answers({ head: headRow({ allocated_us: null, duration_exception: 'Ongoing support', total_us: '0', people: 0, mine_us: '0', first_started_at: null }) });
    let v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ allocatedUs: null, noSetTime: true, totalUs: 0, people: 0, mineUs: 0, firstStartedAt: null });
    answers({ head: headRow({ allocated_us: null, duration_exception: null }) });
    v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
    expect(v).toMatchObject({ allocatedUs: null, noSetTime: false });
  });

  it('says not switched on for a database without the table or the columns, and never reads a failure as nothing', async () => {
    for (const code of ['42P01', '42703']) {
      answers({ throwOn: isHead, code });
      expect((await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY })).reason, code).toBe('not-set-up');
    }
    answers({ throwOn: isList, code: '42P01' });
    expect((await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY })).reason).toBe('not-set-up');
    const errors: string[] = [];
    const orig = console.error;
    console.error = (...a: any[]) => { errors.push(a.join(' ')); };
    try {
      answers({ throwOn: isList, code: '57014' });
      const v = await getTaskWorkTime(ids.TASK, ids.WORKER, { todayIso: TODAY });
      expect(v).toMatchObject({ ok: false, reason: 'lookup-failed', entries: [], totalUs: 0 });
    } finally {
      console.error = orig;
    }
    expect(errors.some((e) => e.includes('getTaskWorkTime'))).toBe(true);
  });
});

describe('starting a timer', () => {
  it('refuses malformed ids before anything is sent', async () => {
    expect(await startTaskTimer('nope', ids.WORKER)).toEqual({ ok: false, error: 'That task is not available.' });
    expect(await startTaskTimer(ids.TASK, 'nope')).toEqual({ ok: false, error: 'That task is not available.' });
    expect(world.sent).toHaveLength(0);
  });

  it('refuses, in its own words and with nothing written, anybody not doing the work and work not to be done', async () => {
    const cases: [any, string][] = [
      [null, 'That task is not available.'],
      [snapRow({ is_assignee: false, collab_roles: 'watcher' }), 'Time on a task is recorded by the people doing it, each for themselves.'],
      [snapRow({ is_assignee: false, is_assigner: true, collab_roles: 'approver' }), 'Time on a task is recorded by the people doing it, each for themselves.'],
      [snapRow({ canonical_status: 'draft' }), 'This task has not been given out yet, so there is no work to record time on.'],
      [snapRow({ canonical_status: 'under_review' }), 'Time is recorded while the work is still to be done. This task has been handed in or closed.'],
      [snapRow({ canonical_status: 'completed' }), 'Time is recorded while the work is still to be done. This task has been handed in or closed.'],
    ];
    for (const [snap, error] of cases) {
      world.sent = [];
      answers({ snap });
      expect(await startTaskTimer(ids.TASK, ids.WORKER), error).toEqual({ ok: false, error });
      expect(writes()).toHaveLength(0);
      expect(world.sent.filter((s) => s.tx)).toHaveLength(0);
    }
  });

  it('refuses a second timer: here, on another task by its title, or on a task the person is no longer on', async () => {
    answers({ running: runningRow() });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({ ok: false, error: 'Your timer is already running on this task.' });
    answers({ running: runningRow({ task_id: ids.OTHER_TASK, title: 'Fix the form' }) });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({
      ok: false, error: 'Your timer is running on another task, "Fix the form". Only one timer runs at a time: stop that one first.',
    });
    answers({ running: runningRow({ task_id: ids.OTHER_TASK, title: null }) });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({
      ok: false, error: 'Your timer is running on a task you are no longer on. Only one timer runs at a time: stop it from your task board first.',
    });
    answers({ running: runningRow({ task_id: ids.OTHER_TASK, title: '' }) });
    expect((await startTaskTimer(ids.TASK, ids.WORKER)).error).toContain('"Untitled task"');
    expect(writes()).toHaveLength(0);
  });

  it('takes the person\'s lock, then writes the timer in one guarded statement in the same transaction, and audits it', async () => {
    answers({});
    const r = await startTaskTimer(ids.TASK, ids.WORKER, { ipAddress: '203.0.113.9' });
    expect(r).toEqual({ ok: true, entryId: ids.ENTRY });
    const inTx = world.sent.filter((s) => s.tx).map((s) => s.text);
    expect(inTx[0]).toBe('BEGIN');
    expect(isLock(inTx[1])).toBe(true);
    expect(isStart(inTx[2])).toBe(true);
    expect(inTx[3]).toBe('COMMIT');
    const lock = sentOne(isLock);
    expect(lock.text).toBe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))');
    expect(lock.params).toEqual(['task-work-time:' + ids.WORKER]);

    const w = sentOne(isStart);
    expect(w.text).toContain("SELECT t.id, $");
    expect(w.text).toMatch(/SELECT t\.id, \$\d+::uuid, 'timer', NOW\(\) FROM employee_tasks t WHERE t\.id = \$\d+::uuid/);
    expect(guardStatuses(w)).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
    expect(collabRoles(w)).toEqual(['assignee', 'co_assignee']);
    expect(w.text).toContain('AND NOT EXISTS ( SELECT 1 FROM employee_task_time_entries o WHERE o.user_id = $');
    expect(w.text).toContain('AND o.voided_at IS NULL AND (o.ended_at IS NULL OR o.ended_at > NOW())) RETURNING id');
    expect(boundAfter(w, 'WHERE o.user_id = ')).toBe(ids.WORKER);
    expect(w.params).toContain(ids.WORKER);
    expect(w.params).toContain(ids.TASK);

    expect(world.audits).toEqual([{
      userId: ids.WORKER, action: 'task.work.start', entity: 'employee_task_time_entry', entityId: ids.ENTRY,
      diff: { taskId: ids.TASK, title: 'Write the brief', source: 'timer', roles: ['assignee'] }, ipAddress: '203.0.113.9',
    }]);
  });

  it('says a timer was started a moment ago when the unique index refuses, and what changed when nothing was written', async () => {
    answers({ throwOn: isStart, code: '23505' });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({
      ok: false, error: 'A timer of yours was started a moment ago, perhaps in another tab. Only one timer runs at a time: stop that one first.',
    });
    expect(world.sent.map((s) => s.text)).toContain('ROLLBACK');
    expect(world.audits).toHaveLength(0);

    let calls = 0;
    answers({ write: [] });
    const base = world.answer;
    world.answer = (text, params) => {
      if (isRunning(text)) { calls += 1; return calls > 1 ? [runningRow({ task_id: ids.OTHER_TASK, title: 'Fix the form' })] : []; }
      return base(text, params);
    };
    expect((await startTaskTimer(ids.TASK, ids.WORKER)).error).toContain('"Fix the form"');

    answers({ write: [] });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({ ok: false, error: 'That task changed while this page was open. Reload it and try again.' });
    expect(world.audits).toHaveLength(0);
  });

  it('says not switched on for a database without the table, and never shows the database\'s words', async () => {
    answers({ throwOn: isSnapshot, code: '42P01' });
    expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({ ok: false, error: 'Recording time worked is not switched on yet, so nothing was saved.' });
    const orig = console.error;
    console.error = () => {};
    try {
      answers({ throwOn: isStart, code: '57014' });
      expect(await startTaskTimer(ids.TASK, ids.WORKER)).toEqual({ ok: false, error: 'Something went wrong saving that. Nothing was changed. Try again in a moment.' });
    } finally {
      console.error = orig;
    }
  });
});

describe('stopping a timer', () => {
  it('refuses malformed ids before anything is sent', async () => {
    expect((await stopTaskTimer(ids.WORKER, 'nope')).ok).toBe(false);
    expect((await stopTaskTimer('nope', ids.ENTRY)).ok).toBe(false);
    expect((await stopTaskTimer(ids.WORKER, ids.ENTRY, { taskId: 'nope' })).ok).toBe(false);
    expect(world.sent).toHaveLength(0);
  });

  it('stops only the person\'s own running timer, by the database\'s clock, never shorter than zero, and audits it', async () => {
    answers({ write: [{ id: ids.ENTRY, task_id: ids.TASK, started_at: '2027-01-04 09:00:00+00', ended_at: '2027-01-04 10:00:00+00', worked_us: String(US_PER_HOUR) }] });
    const r = await stopTaskTimer(ids.WORKER, ids.ENTRY, { taskId: ids.TASK, ipAddress: '203.0.113.9' });
    expect(r).toEqual({ ok: true, taskId: ids.TASK, workedUs: US_PER_HOUR });
    const w = sentOne(isStop);
    expect(w.tx).toBe(false);
    expect(w.text).toContain('SET ended_at = GREATEST(NOW(), e.started_at), worked_us = GREATEST(0, (EXTRACT(EPOCH FROM (NOW() - e.started_at)) * 1000000)::bigint)');
    expect(w.text).toMatch(/WHERE e\.id = \$\d+::uuid AND e\.user_id = \$\d+::uuid AND e\.ended_at IS NULL AND e\.task_id = \$\d+::uuid RETURNING/);
    expect(boundAfter(w, 'WHERE e.id = ')).toBe(ids.ENTRY);
    expect(boundAfter(w, 'AND e.user_id = ')).toBe(ids.WORKER);
    expect(boundAfter(w, 'AND e.task_id = ')).toBe(ids.TASK);
    expect(world.audits).toEqual([{
      userId: ids.WORKER, action: 'task.work.stop', entity: 'employee_task_time_entry', entityId: ids.ENTRY,
      diff: { taskId: ids.TASK, source: 'timer', startedAt: '2027-01-04 09:00:00+00', endedAt: '2027-01-04 10:00:00+00', workedUs: US_PER_HOUR },
      ipAddress: '203.0.113.9',
    }]);
  });

  it('from the board, stops it on whichever task it runs, with no status or visibility asked', async () => {
    answers({});
    expect((await stopTaskTimer(ids.WORKER, ids.ENTRY)).ok).toBe(true);
    const w = sentOne(isStop);
    expect(w.text).not.toContain('e.task_id =');
    expect(w.text).not.toContain('employee_tasks');
    expect(world.sent.filter((s) => isSnapshot(s.text))).toHaveLength(0);
  });

  it('says the timer is not running any more when nothing was stopped', async () => {
    answers({ write: [] });
    expect(await stopTaskTimer(ids.WORKER, ids.ENTRY)).toEqual({ ok: false, error: 'That timer is not running any more. Reload the page to see what was recorded.' });
    expect(world.audits).toHaveLength(0);
  });
});

describe('entering time by hand', () => {
  const entry = (o: any = {}) => ({ day: '2027-01-03', from: '09:30', to: '11:00', note: '  On the train' + NUL + '  ', ...o });

  it('judges the span before anything is written, with today and the time now in India', async () => {
    answers({});
    expect(await addHandTime(ids.TASK, ids.WORKER, entry({ to: '09:00' }), { now: NOW })).toEqual({
      ok: false, error: 'The end has to be after the start, on the same day. Work that ran past midnight is two entries, one for each day.',
    });
    // 10:00 UTC is 15:30 in India: up to then is fine, a minute later is not.
    expect(await addHandTime(ids.TASK, ids.WORKER, entry({ day: TODAY, from: '15:00', to: '15:31' }), { now: NOW })).toEqual({
      ok: false, error: 'That ends later than now. Time can be entered once it has been worked.',
    });
    expect(await addHandTime(ids.TASK, ids.WORKER, entry({ day: '2027-01-05' }), { now: NOW })).toEqual({
      ok: false, error: 'Time can be entered for today or an earlier day, once it has been worked.',
    });
    answers({ snap: snapRow({ created_day: '2027-01-04' }) });
    expect(await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).toEqual({
      ok: false, error: 'This task was created on 4 January 2027. Time can be entered from that day on.',
    });
    expect(writes()).toHaveLength(0);
    expect(world.sent.filter((s) => s.tx)).toHaveLength(0);
  });

  it('refuses anybody not doing the work, and work not to be done, before judging the span', async () => {
    answers({ snap: snapRow({ is_assignee: false, collab_roles: 'reviewer' }) });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry({ to: '09:00' }), { now: NOW })).error)
      .toBe('Time on a task is recorded by the people doing it, each for themselves.');
    answers({ snap: snapRow({ canonical_status: 'approved' }) });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error)
      .toBe('Time is recorded while the work is still to be done. This task has been handed in or closed.');
    answers({ snap: null });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error).toBe('That task is not available.');
    expect(writes()).toHaveLength(0);
  });

  it('writes the span after the person\'s lock, in one statement holding every guard, and audits it without the note', async () => {
    answers({});
    const r = await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW, ipAddress: '203.0.113.9' });
    expect(r).toEqual({ ok: true, entryId: ids.ENTRY, workedUs: 90 * US_PER_MINUTE });
    const inTx = world.sent.filter((s) => s.tx).map((s) => s.text);
    expect(inTx[0]).toBe('BEGIN');
    expect(isLock(inTx[1])).toBe(true);
    expect(isHand(inTx[2])).toBe(true);
    expect(inTx[3]).toBe('COMMIT');
    expect(sentOne(isLock).params).toEqual(['task-work-time:' + ids.WORKER]);

    const w = sentOne(isHand);
    expect(w.text).toMatch(/SELECT t\.id, \$\d+::uuid, 'hand', \$\d+::timestamptz, \$\d+::timestamptz, \$\d+::bigint, \$\d+ FROM employee_tasks t/);
    expect(w.params).toContain('2027-01-03T09:30:00+05:30');
    expect(w.params).toContain('2027-01-03T11:00:00+05:30');
    expect(w.params).toContain(String(90 * US_PER_MINUTE));
    expect(w.params).toContain('On the train');
    expect(guardStatuses(w)).toEqual(['assigned', 'accepted', 'in_progress', 'blocked']);
    expect(collabRoles(w)).toEqual(['assignee', 'co_assignee']);
    expect(w.text).toMatch(/AND \$\d+::timestamptz >= \(\(t\.created_at AT TIME ZONE \$\d+\)::date::timestamp AT TIME ZONE \$\d+\)/);
    const zones = [...w.text.matchAll(/AT TIME ZONE \$(\d+)/g)].map((m) => w.params[Number(m[1]) - 1]);
    expect(zones).toEqual(['Asia/Kolkata', 'Asia/Kolkata']);
    expect(w.text).toMatch(/AND NOT EXISTS \( SELECT 1 FROM employee_task_time_entries o WHERE o\.user_id = \$\d+::uuid AND o\.voided_at IS NULL AND o\.started_at < \$\d+::timestamptz AND \(o\.ended_at IS NULL OR o\.ended_at > \$\d+::timestamptz\)\) RETURNING id$/);
    expect(boundAfter(w, 'WHERE o.user_id = ')).toBe(ids.WORKER);
    expect(boundAfter(w, 'AND o.started_at < ')).toBe('2027-01-03T11:00:00+05:30');
    expect(boundAfter(w, 'OR o.ended_at > ')).toBe('2027-01-03T09:30:00+05:30');
    const endGuard = w.text.match(/AND \$(\d+)::timestamptz <= NOW\(\)/)!;
    expect(w.params[Number(endGuard[1]) - 1]).toBe('2027-01-03T11:00:00+05:30');
    const startGuard = w.text.match(/AND \$(\d+)::timestamptz >= \(\(t\.created_at/)!;
    expect(w.params[Number(startGuard[1]) - 1]).toBe('2027-01-03T09:30:00+05:30');

    expect(world.audits).toEqual([{
      userId: ids.WORKER, action: 'task.work.add', entity: 'employee_task_time_entry', entityId: ids.ENTRY,
      diff: {
        taskId: ids.TASK, title: 'Write the brief', source: 'hand',
        startedAt: '2027-01-03T09:30:00+05:30', endedAt: '2027-01-03T11:00:00+05:30', workedUs: 90 * US_PER_MINUTE, roles: ['assignee'],
      },
      ipAddress: '203.0.113.9',
    }]);
    expect(JSON.stringify(world.audits)).not.toContain('train');
  });

  it('says what the span overlaps when nothing was written: this task, another by its title, or one no longer theirs', async () => {
    const tail = '. That overlaps this entry, and a stretch of time is recorded once.';
    answers({ write: [], clash: { started_at: '2027-01-03 04:30:00+00', ended_at: '2027-01-03 05:00:00+00', same_task: true, title: 'Write the brief' } });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error)
      .toBe('You already recorded time from 10:00 to 10:30 on 3 January 2027, on this task' + tail);
    const clash = sentOne(isClash);
    expect(clash.text).toContain('AND o.voided_at IS NULL AND o.started_at < $');
    expect(boundAfter(clash, 'AND o.started_at < ')).toBe('2027-01-03T11:00:00+05:30');
    expect(boundAfter(clash, 'OR o.ended_at > ')).toBe('2027-01-03T09:30:00+05:30');
    expect(boundAfter(clash, 'WHERE o.user_id = ')).toBe(ids.WORKER);
    // The other task is named only while the person can still see it; otherwise they are no longer on it.
    expect(clash.text).toMatch(/\(SELECT COALESCE\(t\.title, ''\) FROM employee_tasks t WHERE t\.id = o\.task_id AND \(\(t\.employee_id IN/);

    answers({ write: [], clash: { started_at: '2027-01-03 04:30:00+00', ended_at: '2027-01-03 05:00:00+00', same_task: false, title: 'Fix the form' } });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error)
      .toBe('You already recorded time from 10:00 to 10:30 on 3 January 2027, on another task, "Fix the form"' + tail);
    answers({ write: [], clash: { started_at: '2027-01-02 18:00:00+00', ended_at: '2027-01-02 19:15:00+00', same_task: false, title: null } });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error)
      .toBe('You already recorded time from 23:30 on 2 January 2027 to 00:45 on 3 January 2027, on a task you are no longer on' + tail);
    answers({ write: [], clash: { started_at: '2027-01-03 05:00:00+00', ended_at: null, same_task: true, title: 'Write the brief' } });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error)
      .toBe('Your timer has been running since 10:30 on 3 January 2027, on this task' + tail);
    expect(world.audits).toHaveLength(0);
  });

  it('says the span is not over yet by the database\'s clock, or that the task changed, when nothing overlaps', async () => {
    answers({ write: [], over: false });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error).toBe('That ends later than now. Time can be entered once it has been worked.');
    const clock = sentOne(isClock);
    expect(clock.params).toEqual(['2027-01-03T11:00:00+05:30']);
    answers({ write: [], over: true });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error).toBe('That task changed while this page was open. Reload it and try again.');
  });

  it('says not switched on for a database without the table', async () => {
    answers({ throwOn: isHand, code: '42P01' });
    expect((await addHandTime(ids.TASK, ids.WORKER, entry(), { now: NOW })).error).toBe('Recording time worked is not switched on yet, so nothing was saved.');
  });
});

describe('voiding an entry', () => {
  it('needs a reason and well-formed ids before anything is sent', async () => {
    expect(await voidTimeEntry(ids.TASK, ids.WORKER, ids.ENTRY, 'oops')).toEqual({
      ok: false, error: 'Say why this entry is being voided, in a few words. It stays in the record, struck through, with your reason.',
    });
    expect((await voidTimeEntry(ids.TASK, ids.WORKER, 'nope', 'Typed the wrong day')).error).toBe('That task is not available.');
    expect(world.sent).toHaveLength(0);
  });

  it('voids only the person\'s own stopped entry on this task, still unvoided and on a task they can see, and audits it without the reason', async () => {
    answers({ write: [{ id: ids.ENTRY, source: 'hand', started_at: '2027-01-03 04:00:00+00', ended_at: '2027-01-03 05:30:00+00', worked_us: String(90 * US_PER_MINUTE) }] });
    expect(await voidTimeEntry(ids.TASK, ids.WORKER, ids.ENTRY, '  Typed the wrong day' + NUL + ' ', { ipAddress: '203.0.113.9' })).toEqual({ ok: true });
    const w = sentOne(isVoid);
    expect(w.text).toMatch(/SET voided_at = NOW\(\), voided_by_user_id = \$\d+::uuid, void_reason = \$\d+ WHERE e\.id = \$\d+::uuid AND e\.task_id = \$\d+::uuid AND e\.user_id = \$\d+::uuid AND e\.ended_at IS NOT NULL AND e\.voided_at IS NULL AND EXISTS \(SELECT 1 FROM employee_tasks t WHERE t\.id = e\.task_id AND \(\(t\.employee_id IN/);
    expect(boundAfter(w, 'voided_by_user_id = ')).toBe(ids.WORKER);
    expect(boundAfter(w, 'void_reason = ')).toBe('Typed the wrong day');
    expect(boundAfter(w, 'AND e.user_id = ')).toBe(ids.WORKER);
    expect(boundAfter(w, 'AND e.task_id = ')).toBe(ids.TASK);
    expect(world.audits).toEqual([{
      userId: ids.WORKER, action: 'task.work.void', entity: 'employee_task_time_entry', entityId: ids.ENTRY,
      diff: { taskId: ids.TASK, source: 'hand', startedAt: '2027-01-03 04:00:00+00', endedAt: '2027-01-03 05:30:00+00', workedUs: 90 * US_PER_MINUTE },
      ipAddress: '203.0.113.9',
    }]);
    expect(JSON.stringify(world.audits)).not.toContain('wrong day');
  });

  it('says to stop a running timer first, and otherwise that it is not one they can void', async () => {
    answers({ write: [], left: { running: true } });
    expect((await voidTimeEntry(ids.TASK, ids.WORKER, ids.ENTRY, 'Left it running')).error)
      .toBe('That entry is a timer that is still running. Stop it first, then void it if it was a mistake.');
    const left = sentOne(isVoidLeft);
    expect(boundAfter(left, 'AND e.user_id = ')).toBe(ids.WORKER);
    expect(left.text).toContain('AND e.voided_at IS NULL');
    answers({ write: [], left: null });
    expect((await voidTimeEntry(ids.TASK, ids.WORKER, ids.ENTRY, 'Left it running')).error)
      .toBe('That is not an entry you can void. It may have been voided already: reload the page to see where it stands.');
    expect(world.audits).toHaveLength(0);
  });
});

describe('the board\'s reads', () => {
  it('reads the viewer\'s running timer wherever it is, and says not set up or a failed read apart', async () => {
    expect((await getMyRunningTimer('nope')).reason).toBe('no-viewer');
    answers({ running: runningRow({ task_id: ids.OTHER_TASK, title: null }) });
    expect(await getMyRunningTimer(ids.WORKER)).toEqual({
      ok: true, reason: 'ok',
      running: { entryId: ids.ENTRY, taskId: ids.OTHER_TASK, title: null, startedAt: '2027-01-04 09:00:00+00', runningUs: 60 * US_PER_MINUTE },
    });
    answers({});
    expect(await getMyRunningTimer(ids.WORKER)).toEqual({ ok: true, reason: 'ok', running: null });
    answers({ throwOn: isRunning, code: '42P01' });
    expect((await getMyRunningTimer(ids.WORKER)).reason).toBe('not-set-up');
    const orig = console.error;
    console.error = () => {};
    try {
      answers({ throwOn: isRunning, code: '57014' });
      expect(await getMyRunningTimer(ids.WORKER)).toEqual({ ok: false, reason: 'lookup-failed', running: null });
    } finally {
      console.error = orig;
    }
  });

  it('reads each card\'s total by uuid, under the visibility clause, stopped and unvoided, at most a thousand, and says not set up or a failed read apart', async () => {
    answers({});
    expect(await readTaskWorkTotals(ids.WORKER, [])).toEqual({ ok: true, reason: 'ok', byId: {} });
    expect(await readTaskWorkTotals(ids.WORKER, ['nope'])).toEqual({ ok: true, reason: 'ok', byId: {} });
    expect(world.sent).toHaveLength(0);
    answers({ totals: [{ task_id: ids.TASK, total_us: String(90 * US_PER_MINUTE) }, { task_id: ids.OTHER_TASK, total_us: '0' }] });
    const many = Array.from({ length: 1200 }, (_, i) => 'f1000000-0000-4000-8000-' + String(i).padStart(12, '0'));
    const v = await readTaskWorkTotals(ids.WORKER, [ids.TASK, ids.TASK, ...many]);
    expect(v).toEqual({ ok: true, reason: 'ok', byId: { [ids.TASK]: 90 * US_PER_MINUTE } });
    const q = sentOne(isTotals);
    expect((q.text.match(/::uuid/g) || []).length).toBeGreaterThanOrEqual(1000);
    expect(q.params.filter((p) => typeof p === 'string' && /^f/.test(p))).toHaveLength(1000);
    expect(q.text).toContain('AND e.voided_at IS NULL AND e.ended_at IS NOT NULL AND ((t.employee_id IN');
    expect(q.text).toMatch(/GROUP BY e\.task_id$/);

    // A database without the table is not set up, so a card says nothing; a failed read is not an empty one.
    answers({ throwOn: isTotals, code: '42P01' });
    expect(await readTaskWorkTotals(ids.WORKER, [ids.TASK])).toEqual({ ok: false, reason: 'not-set-up', byId: {} });
    answers({ throwOn: isTotals, code: '42703' });
    expect((await readTaskWorkTotals(ids.WORKER, [ids.TASK])).reason).toBe('not-set-up');
    const orig = console.error;
    console.error = () => {};
    try {
      answers({ throwOn: isTotals, code: '57014' });
      expect(await readTaskWorkTotals(ids.WORKER, [ids.TASK])).toEqual({ ok: false, reason: 'lookup-failed', byId: {} });
    } finally {
      console.error = orig;
    }
  });
});

describe('what the trail and the audit see', () => {
  it('keeps every time-worked audit record off the task\'s own entity, so the activity trail does not fill up', async () => {
    answers({});
    await startTaskTimer(ids.TASK, ids.WORKER);
    await stopTaskTimer(ids.WORKER, ids.ENTRY);
    await addHandTime(ids.TASK, ids.WORKER, { day: '2027-01-03', from: '09:30', to: '11:00' }, { now: NOW });
    answers({ write: [{ id: ids.ENTRY, source: 'timer', worked_us: '5' }] });
    await voidTimeEntry(ids.TASK, ids.WORKER, ids.ENTRY, 'Left it running');
    expect(world.audits.map((a) => a.action)).toEqual(['task.work.start', 'task.work.stop', 'task.work.add', 'task.work.void']);
    expect(new Set(world.audits.map((a) => a.entity))).toEqual(new Set(['employee_task_time_entry']));
  });
});

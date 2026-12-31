// The time allowed for a task (the fourth pass of src/lib/employee-tasks.ts), over a stand-in database that
// answers by statement. Nothing here opens a connection. What Postgres itself makes of these statements is
// checked separately, against a real in-memory Postgres; see TEST_EVIDENCE.md.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  ASSIGNER: 'a0000000-0000-4000-8000-000000000001',
  OTHER: 'a0000000-0000-4000-8000-000000000002',
  EMP: 'e0000000-0000-4000-8000-000000000001',
  TASK: 'f0000000-0000-4000-8000-000000000001',
  TASK2: 'f0000000-0000-4000-8000-000000000002',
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
  createTask,
  createProjectTask,
  getTaskTimeView,
  listTaskActivity,
  readTaskTimes,
  setTaskTime,
  taskTimeReadiness,
  TIME_SETTABLE_STATUSES,
} from './employee-tasks';
import { US_PER_HOUR, US_PER_MINUTE } from './task-duration-rule';

const fail = (code: string) => { throw Object.assign(new Error('stand-in failure ' + code), { code }); };
const failWrapped = (code: string) => { throw Object.assign(new Error('Failed query'), { cause: { code, message: 'x' } }); };

/** A task row as the snapshot and the detail read select it. */
const taskRow = (over: any = {}) => ({
  id: ids.TASK,
  employee_id: ids.EMP,
  title: 'Write the brief',
  canonical_status: 'in_progress',
  allocated_us: null,
  duration_exception: null,
  duration_set_by_user_id: null,
  duration_set_at: null,
  time_set_by_name: null,
  time_set_by_self: false,
  is_assignee: false,
  is_assigner: true,
  is_lead: false,
  collab_roles: '',
  ...over,
});

const isSnapshot = (t: string) => t.startsWith('SELECT t.id, t.employee_id, t.title,') && t.includes('t.allocated_us, t.duration_exception') && t.includes('FROM employee_tasks t WHERE t.id = $');
const isTimeWrite = (t: string) => t.startsWith('WITH upd AS ( UPDATE employee_tasks AS t SET allocated_us =');
const writes = () => world.sent.filter((s) => /^(WITH|INSERT|UPDATE)\b/.test(s.text));

beforeEach(() => {
  world.sent = [];
  world.audits = [];
  world.answer = () => [];
});

describe('the statuses a time may be set in', () => {
  it('are the ones still to be done: never handed in, never closed', () => {
    expect(TIME_SETTABLE_STATUSES).toEqual(['draft', 'assigned', 'accepted', 'in_progress', 'blocked']);
  });
});

describe('taskTimeReadiness', () => {
  it('is ready when one statement naming every column and the record table reads', async () => {
    expect(await taskTimeReadiness()).toBe('ready');
    expect(world.sent).toHaveLength(1);
    const t = world.sent[0].text;
    expect(t).toMatch(/^SELECT t\.allocated_us, t\.duration_exception, t\.duration_set_by_user_id, t\.duration_set_at, c\.id AS change_id/);
    expect(t).toContain('FROM employee_tasks t, employee_task_duration_changes c WHERE false');
  });

  it('is not set up when a column or the table is missing, however the driver wraps the error', async () => {
    for (const thrower of [() => fail('42703'), () => fail('42P01'), () => failWrapped('42703'), () => failWrapped('42P01')]) {
      world.answer = thrower;
      expect(await taskTimeReadiness()).toBe('not-set-up');
    }
  });

  it('is unknown, never ready, when the check itself failed for another reason', async () => {
    world.answer = () => fail('57014');
    expect(await taskTimeReadiness()).toBe('unknown');
    world.answer = () => { throw new Error('connection reset'); };
    expect(await taskTimeReadiness()).toBe('unknown');
  });
});

describe('createTask and createProjectTask with a time allowed', () => {
  const base = { employeeId: ids.EMP, assignedByUserId: ids.ASSIGNER, title: 'Write the brief', dueOn: '2027-01-05' };

  it('without one, send the statement they always sent, naming none of the new columns', async () => {
    world.answer = (t) => (t.startsWith('INSERT INTO employee_tasks') ? [{ id: ids.TASK, employee_id: ids.EMP }] : []);
    expect(await createTask(base)).toEqual({ ok: true, id: ids.TASK });
    const ins = writes().find((s) => s.text.startsWith('INSERT INTO employee_tasks'))!;
    expect(ins.text).toMatch(/^INSERT INTO employee_tasks \(employee_id, assigned_by_user_id, title, description, priority, status, due_on\) SELECT e\.id, \$1::uuid/);
    expect(ins.text).toMatch(/RETURNING id, employee_id$/);
    expect(ins.text).not.toMatch(/allocated_us|duration_|employee_task_duration_changes/);
    expect(world.audits[0].diff).not.toHaveProperty('allocatedUs');
  });

  it('with a duration, write the task and its first record in ONE statement', async () => {
    world.answer = (t) => (t.startsWith('WITH ins AS') ? [{ id: ids.TASK, employee_id: ids.EMP }] : []);
    const r = await createTask({ ...base, time: { kind: 'duration', us: 3 * US_PER_HOUR } });
    expect(r).toEqual({ ok: true, id: ids.TASK });
    const w = writes().filter((s) => s.text.startsWith('WITH ins AS'));
    expect(w).toHaveLength(1);
    const { text, params } = w[0];
    expect(text).toContain('INSERT INTO employee_tasks (employee_id, assigned_by_user_id, title, description, priority, status, due_on, allocated_us, duration_exception, duration_set_by_user_id, duration_set_at) SELECT e.id,');
    expect(text).toMatch(/\$\d+::bigint, \$\d+, \$\d+::uuid, NOW\(\) FROM hr_employees e WHERE e\.id::text = \$\d+ AND \(ENGAGED\) AND \(SCOPE\)/);
    expect(text).toContain('RETURNING id, employee_id, allocated_us, duration_exception, duration_set_at ), rec AS ( INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at) SELECT ins.id, ins.allocated_us, ins.duration_exception, NULL, $');
    expect(text).toMatch(/SELECT ins\.id, ins\.employee_id FROM ins$/);
    expect(params).toContain(String(3 * US_PER_HOUR));
    expect(params.filter((p) => p === ids.ASSIGNER).length).toBeGreaterThanOrEqual(3);
    expect(world.audits[0].action).toBe('task.assign');
    expect(world.audits[0].diff.allocatedUs).toBe(3 * US_PER_HOUR);
  });

  it('with No set time, write the reason and no duration', async () => {
    world.answer = (t) => (t.startsWith('WITH ins AS') ? [{ id: ids.TASK, employee_id: ids.EMP }] : []);
    await createTask({ ...base, time: { kind: 'exception', reason: '  Ongoing cover  ' } });
    const { params } = writes().find((s) => s.text.startsWith('WITH ins AS'))!;
    expect(params).toContain('Ongoing cover');
    expect(params).toContain(null);
    expect(world.audits[0].diff.timeException).toBe('Ongoing cover');
  });

  it('refuse a time the form would have refused, before anything is sent', async () => {
    for (const time of [{ kind: 'duration', us: 0 }, { kind: 'duration', us: 1.5 }, { kind: 'exception', reason: 'no' }]) {
      world.sent = [];
      const r = await createTask({ ...base, time: time as any });
      expect(r.ok).toBe(false);
      expect(world.sent).toHaveLength(0);
    }
  });

  it('keep the lifecycle-column retry: a 42703 asks again with the narrowed clause, time and all', async () => {
    let calls = 0;
    world.answer = (t) => {
      if (!t.startsWith('WITH ins AS')) return [];
      calls++;
      if (calls === 1) fail('42703');
      return [{ id: ids.TASK, employee_id: ids.EMP }];
    };
    expect((await createTask({ ...base, time: { kind: 'duration', us: US_PER_MINUTE } })).ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('a project task carries the time and its record the same way, with its project', async () => {
    world.answer = (t) => (t.startsWith('WITH ins AS') ? [{ id: ids.TASK, employee_id: ids.EMP }] : []);
    const r = await createProjectTask({ ...base, projectId: ids.TASK2, time: { kind: 'duration', us: 45 * US_PER_MINUTE } });
    expect(r.ok).toBe(true);
    const { text, params } = writes().find((s) => s.text.startsWith('WITH ins AS'))!;
    expect(text).toContain('due_on, project_id, allocated_us, duration_exception, duration_set_by_user_id, duration_set_at)');
    expect(text).toContain('INSERT INTO employee_task_duration_changes');
    expect(params).toContain(String(45 * US_PER_MINUTE));
    expect(world.audits[0].diff.allocatedUs).toBe(45 * US_PER_MINUTE);
  });

  it('say the time allowed is not switched on when it was removed after the page checked, and only then', async () => {
    const notOn = 'Recording a time allowed is not switched on yet, so nothing was saved.';
    const generic = 'Something went wrong saving that. Nothing was changed. Try again in a moment.';
    const isProbe = (t: string) => t.includes('FROM employee_tasks t, employee_task_duration_changes c WHERE false');
    const cases: Array<{ write: string; probe: string | null; want: string }> = [
      { write: '42703', probe: '42703', want: notOn },
      { write: '42P01', probe: '42P01', want: notOn },
      // The columns are there after all: whatever failed, it was not the setup, so the plain sentence.
      { write: '42703', probe: null, want: generic },
      { write: '23505', probe: '42703', want: generic },
    ];
    for (const c of cases) {
      world.sent = [];
      world.answer = (t) => {
        if (t.startsWith('WITH ins AS')) fail(c.write);
        if (isProbe(t) && c.probe) failWrapped(c.probe);
        return [];
      };
      expect(await createTask({ ...base, time: { kind: 'duration', us: US_PER_HOUR } })).toEqual({ ok: false, error: c.want });
      expect(await createProjectTask({ ...base, projectId: ids.TASK2, time: { kind: 'duration', us: US_PER_HOUR } }))
        .toEqual({ ok: false, error: c.want });
      // A 23505 is not a missing setup, so nobody looks.
      if (c.write === '23505') expect(world.sent.some((s) => isProbe(s.text))).toBe(false);
    }
    // Without a time the question never arises: the plain sentence, and no probe.
    world.sent = [];
    world.answer = (t) => (t.startsWith('INSERT INTO employee_tasks') ? fail('42703') : []);
    expect(await createTask(base)).toEqual({ ok: false, error: generic });
    expect(world.sent.some((s) => isProbe(s.text))).toBe(false);
  });
});

describe('setTaskTime', () => {
  const threeHours = { kind: 'duration' as const, us: 3 * US_PER_HOUR };

  it('refuses malformed ids without sending anything', async () => {
    expect((await setTaskTime('not-a-uuid', ids.ASSIGNER, threeHours)).error).toBe('That task is not available.');
    expect((await setTaskTime(ids.TASK, 'nobody', threeHours)).error).toBe('That task is not available.');
    expect(world.sent).toHaveLength(0);
  });

  it('refuses a task the viewer cannot see, in the same words as one that does not exist', async () => {
    const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours);
    expect(r).toEqual({ ok: false, error: 'That task is not available.' });
    expect(writes()).toHaveLength(0);
  });

  it('refuses anybody who does not govern the task, and names who does', async () => {
    world.answer = (t) => (isSnapshot(t) ? [taskRow({ is_assigner: false, is_assignee: true, collab_roles: 'approver,reviewer' })] : []);
    const r = await setTaskTime(ids.TASK, ids.OTHER, threeHours);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/set by the person who assigned this task or by the department lead/);
    expect(writes()).toHaveLength(0);
  });

  it('lets the department lead set it as well as the assigner', async () => {
    world.answer = (t) => {
      if (isSnapshot(t)) return [taskRow({ is_assigner: false, is_lead: true })];
      if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
      return [];
    };
    expect(await setTaskTime(ids.TASK, ids.OTHER, threeHours)).toEqual({ ok: true, changed: true });
  });

  it('refuses once the work has been handed in or closed', async () => {
    for (const status of ['under_review', 'approved', 'completed', 'cancelled', 'archived']) {
      world.sent = [];
      world.answer = (t) => (isSnapshot(t) ? [taskRow({ canonical_status: status })] : []);
      const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours);
      expect(r.ok, status).toBe(false);
      expect(r.error).toMatch(/fixed once the work has been handed in or closed/);
      expect(writes()).toHaveLength(0);
    }
  });

  it('writes nothing when the choice leaves the task as it is', async () => {
    world.answer = (t) => (isSnapshot(t) ? [taskRow({ allocated_us: String(3 * US_PER_HOUR) })] : []);
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours)).toEqual({ ok: true, changed: false });
    expect(writes()).toHaveLength(0);
    expect(world.audits).toHaveLength(0);
  });

  it('needs no reason the first time, and records none', async () => {
    world.answer = (t) => {
      if (isSnapshot(t)) return [taskRow()];
      if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
      return [];
    };
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours, { reason: 'ignored the first time' })).toEqual({ ok: true, changed: true });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].params).not.toContain('ignored the first time');
    expect(world.audits[0].diff.reason).toBeNull();
    expect(world.audits[0].diff.from).toEqual({ allocatedUs: null, exception: null });
    expect(world.audits[0].diff.to).toEqual({ allocatedUs: 3 * US_PER_HOUR, exception: null });
  });

  it('refuses a change without a reason, and writes nothing', async () => {
    world.answer = (t) => (isSnapshot(t) ? [taskRow({ allocated_us: String(2 * US_PER_HOUR) })] : []);
    const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours, { reason: '  ' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Say why the time allowed is changing/);
    expect(writes()).toHaveLength(0);
  });

  it('writes a change and its record in one guarded statement, and audits it', async () => {
    world.answer = (t) => {
      if (isSnapshot(t)) return [taskRow({ allocated_us: String(2 * US_PER_HOUR) })];
      if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
      return [];
    };
    const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours, { reason: 'Scope grew', ipAddress: '203.0.113.9' });
    expect(r).toEqual({ ok: true, changed: true });
    const w = writes();
    expect(w).toHaveLength(1);
    const { text, params } = w[0];
    // The guards: the id as a uuid, a status still to be done, the governing roles, and the values the
    // checks were made against.
    expect(text).toMatch(/WHERE t\.id = \$\d+::uuid AND \(CASE WHEN lower\(btrim\(t\.status\)\)/);
    expect(text).toMatch(/ELSE 'assigned' END\) IN \(\$\d+, \$\d+, \$\d+, \$\d+, \$\d+\)/);
    expect(text).toContain('t.assigned_by_user_id IS NOT NULL AND t.assigned_by_user_id::text = $');
    expect(text).toMatch(/AND t\.allocated_us IS NOT DISTINCT FROM \$\d+::bigint AND t\.duration_exception IS NOT DISTINCT FROM \$\d+::text RETURNING/);
    expect(text).toContain('INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at) SELECT upd.id, upd.allocated_us, upd.duration_exception, $');
    expect(text).toMatch(/FROM upd RETURNING task_id$/);
    for (const s of TIME_SETTABLE_STATUSES) expect(params).toContain(s);
    expect(params).toContain(String(3 * US_PER_HOUR));
    expect(params).toContain(String(2 * US_PER_HOUR));
    expect(params).toContain('Scope grew');
    const a = world.audits[0];
    expect(a.action).toBe('task.duration.set');
    expect(a.entityId).toBe(ids.TASK);
    expect(a.diff.from).toEqual({ allocatedUs: 2 * US_PER_HOUR, exception: null });
    expect(a.diff.reason).toBe('Scope grew');
    expect(a.diff.roles).toEqual(['assigner']);
    expect(a.ipAddress).toBe('203.0.113.9');
  });

  it('records No set time in place of a duration, with both reasons', async () => {
    world.answer = (t) => {
      if (isSnapshot(t)) return [taskRow({ allocated_us: String(2 * US_PER_HOUR) })];
      if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
      return [];
    };
    expect((await setTaskTime(ids.TASK, ids.ASSIGNER, { kind: 'exception', reason: 'Ongoing cover' }, { reason: 'Became open-ended' })).ok).toBe(true);
    const { params } = writes()[0];
    expect(params).toContain('Ongoing cover');
    expect(params).toContain('Became open-ended');
    expect(world.audits[0].diff.to).toEqual({ allocatedUs: null, exception: 'Ongoing cover' });
  });

  it('says the task changed when the guarded write matches nothing, and audits nothing', async () => {
    world.answer = (t) => (isSnapshot(t) ? [taskRow()] : []);
    const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours);
    expect(r).toEqual({ ok: false, error: 'That task changed while this page was open. Reload it and try again.' });
    expect(world.audits).toHaveLength(0);
  });

  it('guards with the stored values as they are, even ones it would not show', async () => {
    world.answer = (t) => {
      if (isSnapshot(t)) return [taskRow({ allocated_us: '0', duration_exception: '  ' })];
      if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
      return [];
    };
    // Read as nothing set, so no reason is asked for; guarded on what is really stored.
    expect((await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours)).ok).toBe(true);
    const { params } = writes()[0];
    expect(params).toContain('0');
    expect(params).toContain('  ');
  });

  it('says it is not switched on when the columns are missing, and the database error never reaches the page', async () => {
    world.answer = () => failWrapped('42703');
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours)).toEqual({ ok: false, error: 'Recording a time allowed is not switched on yet, so nothing was saved.' });
    world.answer = () => fail('08006');
    const r = await setTaskTime(ids.TASK, ids.ASSIGNER, threeHours);
    expect(r.error).toBe('Something went wrong saving that. Nothing was changed. Try again in a moment.');
  });
});

describe('readTaskTimes', () => {
  it('reads nothing for no ids, and drops ids that are not uuids', async () => {
    expect(await readTaskTimes(ids.ASSIGNER, [])).toEqual({ ok: true, reason: 'ok', byId: {} });
    expect(await readTaskTimes(ids.ASSIGNER, ['x', "'; drop table"])).toEqual({ ok: true, reason: 'ok', byId: {} });
    expect(world.sent).toHaveLength(0);
    expect((await readTaskTimes('', [ids.TASK])).reason).toBe('no-viewer');
  });

  it('reads the ids as uuids, scoped by who may see them, and maps what comes back', async () => {
    const when = new Date('2026-12-30T10:00:00Z');
    world.answer = (t) => (t.includes('FROM employee_tasks t WHERE t.id IN (') ? [
      { id: ids.TASK, allocated_us: String(3 * US_PER_HOUR), duration_exception: null, duration_set_by_user_id: ids.ASSIGNER, duration_set_at: when, time_set_by_name: 'Assigner Example', time_set_by_self: false },
      { id: ids.TASK2, allocated_us: null, duration_exception: 'Ongoing cover', duration_set_by_user_id: ids.OTHER, duration_set_at: when, time_set_by_name: null, time_set_by_self: true },
    ] : []);
    const v = await readTaskTimes(ids.ASSIGNER, [ids.TASK, ids.TASK2, ids.TASK]);
    expect(v.ok).toBe(true);
    const { text, params } = world.sent[0];
    expect(text).toMatch(/WHERE t\.id IN \(\$\d+::uuid, \$\d+::uuid\) AND \(/);
    expect(params.filter((p) => p === ids.TASK)).toHaveLength(1);
    expect(v.byId[ids.TASK]).toEqual({ taskId: ids.TASK, allocatedUs: 3 * US_PER_HOUR, exception: null, setByUserId: ids.ASSIGNER, setByName: 'Assigner Example', setBySelf: false, setAt: '2026-12-30T10:00:00.000Z' });
    expect(v.byId[ids.TASK2].exception).toBe('Ongoing cover');
    expect(v.byId[ids.TASK2].setBySelf).toBe(true);
  });

  it('reads at most a thousand tasks in one statement', async () => {
    const many = Array.from({ length: 1005 }, (_, i) => 'c0000000-0000-4000-8000-' + String(i).padStart(12, '0'));
    await readTaskTimes(ids.ASSIGNER, many);
    expect(world.sent).toHaveLength(1);
    const asked = world.sent[0].params.filter((p) => typeof p === 'string' && p.startsWith('c0000000-'));
    expect(asked).toHaveLength(1000);
    expect(asked).toEqual(many.slice(0, 1000));
  });

  it('says not set up, or that the read failed, and never claims there is nothing set', async () => {
    world.answer = () => fail('42703');
    expect(await readTaskTimes(ids.ASSIGNER, [ids.TASK])).toEqual({ ok: false, reason: 'not-set-up', byId: {} });
    world.answer = () => fail('08006');
    expect(await readTaskTimes(ids.ASSIGNER, [ids.TASK])).toEqual({ ok: false, reason: 'lookup-failed', byId: {} });
  });
});

describe('getTaskTimeView', () => {
  const isDetail = (t: string) => t.startsWith('SELECT t.id, t.allocated_us') && t.includes('AS canonical_status');
  const isChanges = (t: string) => t.startsWith('SELECT c.allocated_us, c.exception_reason, c.change_reason, c.set_at');

  it('lets the assigner change it while the work is to be done, with the record newest first', async () => {
    world.answer = (t) => {
      if (isDetail(t)) return [taskRow({ allocated_us: String(3 * US_PER_HOUR), time_set_by_name: 'Assigner Example', duration_set_at: '2026-12-30 10:00:00+00' })];
      if (isChanges(t)) return [
        { allocated_us: String(3 * US_PER_HOUR), exception_reason: null, change_reason: 'Scope grew', set_at: '2026-12-30 10:00:00+00', set_by_name: 'Assigner Example', set_by_self: false },
        { allocated_us: String(2 * US_PER_HOUR), exception_reason: null, change_reason: null, set_at: '2026-12-29 10:00:00+00', set_by_name: 'Assigner Example', set_by_self: false },
      ];
      return [];
    };
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.ok).toBe(true);
    expect(v.mayChange).toBe(true);
    expect(v.lockedReason).toBeNull();
    expect(v.current!.allocatedUs).toBe(3 * US_PER_HOUR);
    expect(v.changes.map((c) => c.changeReason)).toEqual(['Scope grew', null]);
    const changes = world.sent.find((s) => isChanges(s.text))!;
    expect(changes.text).toContain('JOIN employee_tasks t ON t.id = c.task_id WHERE t.id = $');
    expect(changes.text).toMatch(/ORDER BY c\.set_at DESC, c\.id DESC LIMIT 50$/);
    // The record is read under the same visibility clause as the task, not only because the task was readable
    // a moment before.
    expect(changes.text).toMatch(/WHERE t\.id = \$\d+::uuid AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae WHERE ae\.user_id::text = \$\d+\)\) OR \(t\.assigned_by_user_id IS NOT NULL/);
    expect(changes.params).toContain(ids.ASSIGNER);
  });

  it('reads a malformed id as no task, without casting it', async () => {
    const v = await getTaskTimeView('not-a-uuid', ids.ASSIGNER);
    expect(v.reason).toBe('not-visible');
    expect(world.sent).toHaveLength(1);
    expect(world.sent[0].text).toContain('FROM employee_tasks t WHERE false AND');
    expect(world.sent[0].params).not.toContain('not-a-uuid');
  });

  it('shows the assignee the time and offers them no change', async () => {
    world.answer = (t) => (isDetail(t) ? [taskRow({ is_assigner: false, is_assignee: true })] : []);
    const v = await getTaskTimeView(ids.TASK, ids.OTHER);
    expect(v.ok).toBe(true);
    expect(v.mayChange).toBe(false);
    expect(v.lockedReason).toBeNull();
  });

  it('tells the assigner why it is fixed once the work is handed in', async () => {
    world.answer = (t) => (isDetail(t) ? [taskRow({ canonical_status: 'under_review' })] : []);
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.mayChange).toBe(false);
    expect(v.lockedReason).toMatch(/fixed once the work has been handed in or closed/);
    // The person doing the work was never offered a change, so nothing is explained to them.
    world.answer = (t) => (isDetail(t) ? [taskRow({ canonical_status: 'under_review', is_assigner: false, is_assignee: true })] : []);
    const w = await getTaskTimeView(ids.TASK, ids.OTHER);
    expect(w.mayChange).toBe(false);
    expect(w.lockedReason).toBeNull();
  });

  it('tells apart a task that is not visible, a setup that is missing or half-applied, and a failed read', async () => {
    expect((await getTaskTimeView(ids.TASK, ids.ASSIGNER)).reason).toBe('not-visible');
    world.answer = () => fail('42703');
    expect((await getTaskTimeView(ids.TASK, ids.ASSIGNER)).reason).toBe('not-set-up');
    world.answer = (t) => (isDetail(t) ? [taskRow()] : (isChanges(t) ? fail('42P01') : []));
    const half = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(half.reason).toBe('not-set-up');
    expect(half.mayChange).toBe(false);
    world.answer = (t) => (isDetail(t) ? [taskRow()] : (isChanges(t) ? fail('08006') : []));
    const partial = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(partial.ok).toBe(true);
    expect(partial.changesOk).toBe(false);
    world.answer = () => fail('08006');
    expect((await getTaskTimeView(ids.TASK, ids.ASSIGNER)).reason).toBe('lookup-failed');
  });
});

describe('the activity trail', () => {
  it('says who set or changed the time allowed, from what to what, and why', async () => {
    world.answer = (t) => (t.includes('FROM audit_log a JOIN employee_tasks t') ? [
      { action: 'task.assign', diff: { status: 'assigned', allocatedUs: 3 * US_PER_HOUR }, created_at: '2026-12-29', actor_name: 'Assigner Example' },
      { action: 'task.assign', diff: { status: 'assigned', timeException: 'Ongoing cover' }, created_at: '2026-12-29', actor_name: 'Assigner Example' },
      { action: 'task.duration.set', diff: { from: { allocatedUs: null, exception: null }, to: { allocatedUs: 2 * US_PER_HOUR, exception: null }, reason: null, roles: ['assigner'] }, created_at: '2026-12-29', actor_name: 'Assigner Example' },
      { action: 'task.duration.set', diff: { from: { allocatedUs: 2 * US_PER_HOUR, exception: null }, to: { allocatedUs: null, exception: 'Ongoing cover' }, reason: 'Became open-ended', roles: ['lead'] }, created_at: '2026-12-30', actor_name: 'Lead Example' },
    ] : []);
    const v = await listTaskActivity(ids.TASK, ids.ASSIGNER);
    expect(v.ok).toBe(true);
    const [made, madeNone, first, change] = v.entries;
    expect(made.note).toBe('Time allowed 3 hours.');
    expect(madeNone.note).toBe('No set time: Ongoing cover');
    expect(first).toMatchObject({ action: 'set the time allowed', from: null, to: '2 hours', kind: 'text', note: null, actorRole: 'the person who assigned it' });
    expect(change).toMatchObject({
      action: 'changed the time allowed',
      from: '2 hours',
      to: 'No set time',
      note: 'No set time: Ongoing cover Why it changed: Became open-ended',
      actorRole: 'the department lead',
    });
  });
});

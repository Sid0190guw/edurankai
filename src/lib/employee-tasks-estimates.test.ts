// A suggested time from finished work (the seventh pass of src/lib/employee-tasks.ts), over a stand-in database that
// answers by statement. Nothing here opens a connection. What Postgres itself makes of the history read (the
// percentiles, the window, the department, the scope and who can see what) is checked separately, against a real
// in-memory Postgres; see TEST_EVIDENCE.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  ASSIGNER: 'a0000000-0000-4000-8000-000000000001',
  OTHER: 'a0000000-0000-4000-8000-000000000002',
  EMP: 'e0000000-0000-4000-8000-000000000001',
  TASK: 'f0000000-0000-4000-8000-000000000001',
  PROJECT: 'b0000000-0000-4000-8000-000000000001',
}));

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  answer: (_text: string, _params: unknown[]): any => [],
  audits: [] as any[],
  scopes: [] as any[],
  graphReady: async (): Promise<boolean> => false,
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
    assignableScopeSql: (o: any) => { world.scopes.push(o); return sql`(SCOPE)`; },
    engagedSql: (narrow?: boolean) => (narrow ? sql`(ENGAGED NARROW)` : sql`(ENGAGED)`),
    orgGraphReady: async () => world.graphReady(),
    endedEngagements: async () => ({ ok: true, ended: new Set<string>() }),
  };
});

import {
  createProjectTask,
  createTask,
  getTaskTimeView,
  setTaskTime,
  suggestTimeForAssignee,
  suggestTimeForTask,
} from './employee-tasks';
import { ESTIMATE_METHOD, overrideRefusal, type TimeSuggestion } from './task-estimate-rule';
import { US_PER_HOUR, US_PER_MINUTE, type TimeChoice } from './task-duration-rule';

const HOUR = US_PER_HOUR;
const MIN = US_PER_MINUTE;
const fail = (code: string) => { throw Object.assign(new Error('stand-in failure ' + code), { code }); };
const failWrapped = (code: string) => { throw Object.assign(new Error('Failed query'), { cause: { code, message: 'stand-in ' + code } }); };

/** Two hours suggested, most of the history from one hour to five, from twelve tasks. */
const S: TimeSuggestion = { us: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 12 };
const dur = (us: number): TimeChoice => ({ kind: 'duration', us });

/** What the history read returns, as postgres-js hands it back: counts as numbers, int8 as strings. */
const estimateRow = (over: any = {}) => ({
  probe: 0,
  targets: 1,
  department_id: 'dept-eng',
  tasks: 12,
  p10: String(HOUR),
  p50: String(2 * HOUR),
  p90: String(5 * HOUR),
  ...over,
});

/** A task row as the snapshot and the detail read select it: the assigner's view, nothing set yet. */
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

const PROBE = 'SELECT (SELECT COUNT(*)::int FROM ( SELECT c.suggested_us, c.suggested_low_us, c.suggested_high_us, c.suggestion_tasks, c.suggestion_method, c.suggestion_department_id, c.override_reason FROM employee_task_duration_changes c WHERE false) probe) AS probe, tg.targets, tg.department_id, h.tasks, h.p10, h.p50, h.p90 FROM (SELECT COUNT(*)::int AS targets, MAX(x.department_id) AS department_id FROM (';
const isEstimate = (t: string) => t.startsWith(PROBE);
const isDeptName = (t: string) => t === 'SELECT name FROM departments WHERE id::text = $1 LIMIT 1';
const isInsert = (t: string) => t.startsWith('WITH ins AS');
const isSnapshot = (t: string) => t.startsWith('SELECT t.id, t.employee_id, t.title,') && t.includes('t.allocated_us, t.duration_exception') && t.includes('FROM employee_tasks t WHERE t.id = $');
const isTimeWrite = (t: string) => t.startsWith('WITH upd AS ( UPDATE employee_tasks AS t SET allocated_us =');
const isDetail = (t: string) => t.startsWith('SELECT t.id, t.allocated_us') && t.includes('AS canonical_status');
const isChanges = (t: string) => t.startsWith('SELECT c.allocated_us, c.exception_reason, c.change_reason, c.set_at');
const writes = () => world.sent.filter((s) => /^(WITH|INSERT|UPDATE)\b/.test(s.text));
const estimates = () => world.sent.filter((s) => isEstimate(s.text));

const COLUMNS = ', suggested_us, suggested_low_us, suggested_high_us, suggestion_tasks, suggestion_method, suggestion_department_id, override_reason)';
const VALUES = /, \$(\d+)::bigint, \$(\d+)::bigint, \$(\d+)::bigint, \$(\d+)::int, \$(\d+), \$(\d+), \$(\d+) FROM (ins|upd) RETURNING task_id/;

/** The seven values a record was written with, in column order. */
function recorded(w: { text: string; params: unknown[] }): unknown[] {
  const m = w.text.match(VALUES);
  if (!m) throw new Error('no suggestion values in: ' + w.text);
  return m.slice(1, 8).map((n) => w.params[Number(n) - 1]);
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  world.sent = [];
  world.audits = [];
  world.scopes = [];
  world.answer = () => [];
  world.graphReady = async () => false;
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
});

describe('the one statement a suggestion is made from', () => {
  it('is a read, names every new column in a probe that reads nothing, and finds the task under this viewer', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    await suggestTimeForTask(ids.TASK, ids.ASSIGNER);
    expect(world.sent).toHaveLength(1);
    const { text, params } = world.sent[0];
    expect(text.startsWith('SELECT ')).toBe(true);
    expect(text).toContain(PROBE + 'SELECT (SELECT he.department_id::text FROM hr_employees he WHERE he.id = t.employee_id LIMIT 1) AS department_id FROM employee_tasks t WHERE t.id = $1::uuid AND ((t.employee_id IN (SELECT ae.id FROM hr_employees ae WHERE ae.user_id::text = $');
    expect(text).toMatch(/ LIMIT 1\) x\) tg CROSS JOIN LATERAL \( SELECT COUNT\(\*\)::int AS tasks, /);
    expect(params[0]).toBe(ids.TASK);
  });

  it('reads the median and the 10th and 90th percentiles of the time recorded on each finished task', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    await suggestTimeForTask(ids.TASK, ids.ASSIGNER);
    const { text } = world.sent[0];
    expect(text).toContain('round(percentile_cont(0.1) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p10, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p50, round(percentile_cont(0.9) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p90');
    // Stopped entries that were not voided: a running timer and a voided entry count for nothing.
    expect(text).toContain('CROSS JOIN LATERAL ( SELECT COALESCE(SUM(w.worked_us), 0)::bigint AS total_us FROM employee_task_time_entries w WHERE w.task_id = t.id AND w.voided_at IS NULL AND w.ended_at IS NOT NULL ) s');
    expect(text).toMatch(/\) hist \) h$/);
  });

  it('counts only approved or completed work in the same department, from the last year, with time on it, that this viewer can see', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    await suggestTimeForTask(ids.TASK, ids.ASSIGNER);
    const { text, params } = world.sent[0];
    const m = text.match(/END\) IN \(\$(\d+), \$(\d+)\) AND he\.department_id IS NOT NULL AND he\.department_id::text = tg\.department_id AND COALESCE\(t\.completed_at, t\.status_changed_at, t\.updated_at\) >= NOW\(\) - \(\$(\d+)::int \* INTERVAL '1 day'\) AND s\.total_us > 0 AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae WHERE ae\.user_id::text = \$(\d+)\)\)/);
    expect(m).not.toBeNull();
    expect([params[Number(m![1]) - 1], params[Number(m![2]) - 1]]).toEqual(['approved', 'completed']);
    expect(params[Number(m![3]) - 1]).toBe(365);
    expect(params[Number(m![4]) - 1]).toBe(ids.ASSIGNER);
    const tail = text.match(/ORDER BY COALESCE\(t\.completed_at, t\.status_changed_at, t\.updated_at\) DESC, t\.id DESC LIMIT \$(\d+) \) hist \) h$/);
    expect(tail).not.toBeNull();
    expect(params[Number(tail![1]) - 1]).toBe(500);
    // A department id is a UUID in one schema and a slug in the other: compared as text, never cast.
    expect(text).not.toMatch(/department_id::uuid|::uuid = he\.department_id/);
    // Nobody's own history: nothing narrows it to one person.
    expect(text).not.toMatch(/t\.employee_id = \$|e\.user_id = \$\d+ AND he\./);
  });
});

describe('suggestTimeForTask', () => {
  it('returns the suggestion, the count and the department, and reads no name: the task page has it', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    expect(await suggestTimeForTask(ids.TASK, ids.ASSIGNER)).toEqual({
      ok: true, reason: 'ok', suggestion: S, tasks: 12, departmentId: 'dept-eng', departmentName: null,
    });
    expect(world.sent.filter((s) => isDeptName(s.text))).toHaveLength(0);
  });

  it('says too few, with how many, and no department when there is none on record', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ tasks: 3, p10: String(HOUR), p50: String(HOUR), p90: String(HOUR) })] : []);
    expect(await suggestTimeForTask(ids.TASK, ids.ASSIGNER)).toEqual({
      ok: true, reason: 'too-few', suggestion: null, tasks: 3, departmentId: 'dept-eng', departmentName: null,
    });
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ department_id: null, tasks: 0, p10: null, p50: null, p90: null })] : []);
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER)).reason).toBe('no-department');
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ department_id: '   ', tasks: 0, p10: null, p50: null, p90: null })] : []);
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER)).reason).toBe('no-department');
  });

  it('says not visible for a task this viewer cannot see, and sends nothing for a malformed id or viewer', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ targets: 0, department_id: null, tasks: 0, p10: null, p50: null, p90: null })] : []);
    expect(await suggestTimeForTask(ids.TASK, ids.OTHER)).toEqual({
      ok: true, reason: 'not-visible', suggestion: null, tasks: null, departmentId: null, departmentName: null,
    });
    world.sent = [];
    expect((await suggestTimeForTask('not-a-uuid', ids.ASSIGNER)).reason).toBe('not-visible');
    expect((await suggestTimeForTask(ids.TASK, '')).reason).toBe('no-viewer');
    expect((await suggestTimeForTask(ids.TASK, 'nobody')).reason).toBe('no-viewer');
    expect(world.sent).toHaveLength(0);
  });

  it('says not set up for a missing column or table, however wrapped, and asks only once', async () => {
    for (const thrower of [() => failWrapped('42703'), () => fail('42703'), () => failWrapped('42P01'), () => fail('42P01')]) {
      world.sent = [];
      world.answer = thrower;
      expect(await suggestTimeForTask(ids.TASK, ids.ASSIGNER)).toEqual({
        ok: false, reason: 'not-set-up', suggestion: null, tasks: null, departmentId: null, departmentName: null,
      });
      expect(world.sent).toHaveLength(1);
    }
  });

  it('says it could not be worked out for a failed, unconfirmed or unreadable read, and logs the real reason', async () => {
    world.answer = () => failWrapped('08006');
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER))).toMatchObject({ ok: false, reason: 'lookup-failed', suggestion: null });
    expect(logged.mock.calls.some((c: any[]) => String(c[0]).includes('readEstimate') && c[1] === 'stand-in 08006')).toBe(true);
    world.answer = () => [];
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER))).toMatchObject({ ok: false, reason: 'lookup-failed' });
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ p10: String(3 * HOUR) })] : []);
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER))).toMatchObject({ ok: false, reason: 'lookup-failed', suggestion: null });
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ tasks: null })] : []);
    expect((await suggestTimeForTask(ids.TASK, ids.ASSIGNER))).toMatchObject({ ok: false, reason: 'lookup-failed' });
  });
});

describe('suggestTimeForAssignee', () => {
  const ask = { employeeId: ids.EMP, assignedByUserId: ids.ASSIGNER };

  it('reads the person under exactly the scope an assignment inserts under, then names their department', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : isDeptName(t) ? [{ name: 'Engineering' }] : []);
    expect(await suggestTimeForAssignee(ask)).toEqual({
      ok: true, reason: 'ok', suggestion: S, tasks: 12, departmentId: 'dept-eng', departmentName: 'Engineering',
    });
    const est = estimates()[0];
    expect(est.text).toContain(PROBE + 'SELECT e.department_id::text AS department_id FROM hr_employees e WHERE e.id::text = $1 AND (ENGAGED) AND (SCOPE) LIMIT 1) x) tg');
    expect(est.params[0]).toBe(ids.EMP);
    const dept = world.sent.find((s) => isDeptName(s.text))!;
    expect(dept.params).toEqual(['dept-eng']);
    expect(world.scopes).toEqual([{ viewerUserId: ids.ASSIGNER, scopeDepartmentId: null, orgWide: false, graphReady: false }]);
  });

  it('keeps the suggestion when the department name cannot be read', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : isDeptName(t) ? fail('08006') : []);
    expect(await suggestTimeForAssignee(ask)).toMatchObject({ ok: true, reason: 'ok', suggestion: S, departmentName: null });
  });

  it('says not available for somebody outside the scope, and gives not even a department', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow({ targets: 0, department_id: null, tasks: 0, p10: null, p50: null, p90: null })] : []);
    expect(await suggestTimeForAssignee(ask)).toEqual({
      ok: true, reason: 'not-available', suggestion: null, tasks: null, departmentId: null, departmentName: null,
    });
    expect(world.sent.filter((s) => isDeptName(s.text))).toHaveLength(0);
    world.sent = [];
    expect((await suggestTimeForAssignee({ ...ask, employeeId: '' })).reason).toBe('not-available');
    expect((await suggestTimeForAssignee({ ...ask, projectId: 'not-a-uuid' })).reason).toBe('not-available');
    expect((await suggestTimeForAssignee({ ...ask, assignedByUserId: 'nobody' })).reason).toBe('no-viewer');
    expect(world.sent).toHaveLength(0);
  });

  it('says it could not be worked out when the scope itself cannot be read, logs why, and reads no history', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    world.graphReady = async () => failWrapped('08006');
    expect(await suggestTimeForAssignee(ask)).toEqual({
      ok: false, reason: 'lookup-failed', suggestion: null, tasks: null, departmentId: null, departmentName: null,
    });
    expect(world.sent).toHaveLength(0);
    expect(logged.mock.calls.some((c: any[]) => String(c[0]).includes('suggestTimeForAssignee scope') && c[1] === 'stand-in 08006')).toBe(true);
  });

  it('asks again with the narrowed engagement clause on a missing lifecycle column, as the insert does', async () => {
    world.answer = (t) => {
      if (!isEstimate(t)) return isDeptName(t) ? [{ name: 'Engineering' }] : [];
      return t.includes('(ENGAGED NARROW)') ? [estimateRow()] : failWrapped('42703');
    };
    expect((await suggestTimeForAssignee(ask)).suggestion).toEqual(S);
    expect(estimates().map((s) => s.text.includes('(ENGAGED NARROW)'))).toEqual([false, true]);
    world.sent = [];
    world.answer = () => failWrapped('42703');
    expect((await suggestTimeForAssignee(ask)).reason).toBe('not-set-up');
    expect(estimates()).toHaveLength(2);
  });

  it('grants the organisation-wide arm only to the session user who is the assigner and manages people, and never on a project', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    const hr = { id: ids.ASSIGNER, role: 'hr', isActive: true };
    await suggestTimeForAssignee({ ...ask, actor: hr });
    await suggestTimeForAssignee({ ...ask, actor: { ...hr, id: ids.OTHER } });
    await suggestTimeForAssignee({ ...ask, actor: hr, projectId: ids.PROJECT });
    await suggestTimeForAssignee({ ...ask, actor: { ...hr, role: 'employee' } });
    expect(world.scopes.map((s) => s.orgWide)).toEqual([true, false, false, false]);
  });

  it('on a project, adds the arm for whoever runs it, as a project assignment does', async () => {
    world.answer = (t) => (isEstimate(t) ? [estimateRow()] : []);
    await suggestTimeForAssignee({ ...ask, projectId: ids.PROJECT, scopeDepartmentId: 'dept-eng' });
    const est = estimates()[0];
    expect(est.text).toContain("AND (ENGAGED) AND ( (SCOPE) OR EXISTS ( SELECT 1 FROM org_relationships r JOIN hr_employees pe ON pe.id = r.subject_employee_id WHERE r.type = 'project_manager' AND r.scope_type = 'project' AND r.scope_id = $");
    expect(est.params).toContain(ids.PROJECT);
    expect(world.scopes[0].scopeDepartmentId).toBe('dept-eng');
  });
});

describe('createTask with a time allowed and a suggestion', () => {
  const base = { employeeId: ids.EMP, assignedByUserId: ids.ASSIGNER, title: 'Write the brief' };
  const standIn = (row: any = estimateRow()) => (t: string) => {
    if (isEstimate(t)) return row === null ? [] : [row];
    if (isDeptName(t)) return [{ name: 'Engineering' }];
    if (isInsert(t)) return [{ id: ids.TASK, employee_id: ids.EMP }];
    return [];
  };

  it('reads no history when no time is given', async () => {
    world.answer = (t) => (t.startsWith('INSERT INTO employee_tasks') ? [{ id: ids.TASK, employee_id: ids.EMP }] : []);
    expect(await createTask(base)).toEqual({ ok: true, id: ids.TASK });
    expect(estimates()).toHaveLength(0);
  });

  it('records the suggestion with a first time inside its range, in the one statement that creates the task', async () => {
    world.answer = standIn();
    expect(await createTask({ ...base, time: dur(3 * HOUR), overrideReason: 'Typed, then a time in the range' })).toEqual({ ok: true, id: ids.TASK });
    const order = world.sent.filter((s) => isEstimate(s.text) || isInsert(s.text) || isDeptName(s.text)).map((s) => (isEstimate(s.text) ? 'history' : isInsert(s.text) ? 'insert' : 'name'));
    expect(order).toEqual(['history', 'insert']);
    const ins = world.sent.find((s) => isInsert(s.text))!;
    expect(ins.text).toContain('INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at' + COLUMNS + ' SELECT ins.id, ins.allocated_us, ins.duration_exception, NULL, $');
    expect(recorded(ins)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', null]);
    expect(world.audits[0].diff).toMatchObject({
      allocatedUs: 3 * HOUR,
      suggestion: { us: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 12 },
      suggestionTasks: 12,
      suggestionMethod: ESTIMATE_METHOD,
      overrideReason: null,
    });
  });

  it('reads the history under the same scope as the insert', async () => {
    world.answer = standIn();
    await createTask({ ...base, time: dur(3 * HOUR) });
    const est = estimates()[0];
    expect(est.text).toContain('FROM hr_employees e WHERE e.id::text = $1 AND (ENGAGED) AND (SCOPE) LIMIT 1) x) tg');
    expect(est.params[0]).toBe(ids.EMP);
    expect(world.sent.find((s) => isInsert(s.text))!.text).toMatch(/FROM hr_employees e WHERE e\.id::text = \$\d+ AND \(ENGAGED\) AND \(SCOPE\) RETURNING/);
    expect(world.scopes).toHaveLength(1);
  });

  it('refuses a first time outside the range without a reason, says the suggestion and the department, and writes nothing', async () => {
    world.answer = standIn();
    for (const reason of [undefined, '', '    ', 'abcd']) {
      world.sent = [];
      const r = await createTask({ ...base, time: dur(30 * MIN), overrideReason: reason });
      expect(r).toEqual({ ok: false, error: overrideRefusal(S, 30 * MIN), suggestion: S, departmentName: 'Engineering' });
      expect(writes()).toHaveLength(0);
    }
    expect(world.audits).toHaveLength(0);
    const r = await createTask({ ...base, time: dur(8 * HOUR) });
    expect(r.error).toBe(overrideRefusal(S, 8 * HOUR));
  });

  it('stores the reason with a first time outside the range, and audits it', async () => {
    world.answer = standIn();
    expect(await createTask({ ...base, time: dur(30 * MIN), overrideReason: '  A two-line fix in one file  ' })).toEqual({ ok: true, id: ids.TASK });
    expect(recorded(world.sent.find((s) => isInsert(s.text))!)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', 'A two-line fix in one file']);
    expect(world.audits[0].diff.overrideReason).toBe('A two-line fix in one file');
  });

  it('asks nothing for No set time, and records the suggestion it was chosen beside', async () => {
    world.answer = standIn();
    expect(await createTask({ ...base, time: { kind: 'exception', reason: 'Ongoing cover for the quarter' } })).toEqual({ ok: true, id: ids.TASK });
    expect(recorded(world.sent.find((s) => isInsert(s.text))!)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', null]);
  });

  it('with too little history, asks nothing and records how many tasks there were', async () => {
    world.answer = standIn(estimateRow({ tasks: 3, p10: String(HOUR), p50: String(HOUR), p90: String(HOUR) }));
    expect(await createTask({ ...base, time: dur(30 * MIN) })).toEqual({ ok: true, id: ids.TASK });
    expect(recorded(world.sent.find((s) => isInsert(s.text))!)).toEqual([null, null, null, '3', ESTIMATE_METHOD, 'dept-eng', null]);
    expect(world.audits[0].diff).toMatchObject({ suggestion: null, suggestionTasks: 3, suggestionMethod: ESTIMATE_METHOD });
  });

  it('with no department on record, asks nothing and records that there was nothing to compare with', async () => {
    world.answer = standIn(estimateRow({ department_id: null, tasks: 0, p10: null, p50: null, p90: null }));
    expect(await createTask({ ...base, time: dur(30 * MIN) })).toEqual({ ok: true, id: ids.TASK });
    expect(recorded(world.sent.find((s) => isInsert(s.text))!)).toEqual([null, null, null, null, ESTIMATE_METHOD, null, null]);
  });

  it('sends the statement it always sent when suggestions are not set up, the read failed or nobody answered', async () => {
    const cases: [string, (t: string) => any][] = [
      ['not set up', (t) => (isEstimate(t) ? failWrapped('42703') : standIn()(t))],
      ['table missing', (t) => (isEstimate(t) ? fail('42P01') : standIn()(t))],
      ['failed', (t) => (isEstimate(t) ? failWrapped('08006') : standIn()(t))],
      ['unconfirmed', standIn(null)],
      ['unreadable', standIn(estimateRow({ p50: String(9 * HOUR) }))],
      ['not in scope', standIn(estimateRow({ targets: 0, department_id: null, tasks: 0, p10: null, p50: null, p90: null }))],
    ];
    for (const [name, answer] of cases) {
      world.sent = [];
      world.audits = [];
      world.answer = answer;
      expect(await createTask({ ...base, time: dur(30 * MIN) }), name).toEqual({ ok: true, id: ids.TASK });
      const ins = world.sent.find((s) => isInsert(s.text))!;
      expect(ins.text, name).toContain('set_by_user_id, set_at) SELECT ins.id, ins.allocated_us, ins.duration_exception, NULL, $');
      expect(ins.text, name).not.toMatch(/suggest|override_reason/);
      expect(world.audits[0].diff, name).not.toHaveProperty('suggestionMethod');
    }
  });

  it('asks again with the narrowed engagement clause, then inserts the same way', async () => {
    world.answer = (t) => {
      if (isEstimate(t)) return t.includes('(ENGAGED NARROW)') ? [estimateRow()] : failWrapped('42703');
      if (isInsert(t)) return t.includes('(ENGAGED NARROW)') ? [{ id: ids.TASK, employee_id: ids.EMP }] : failWrapped('42703');
      return [];
    };
    expect(await createTask({ ...base, time: dur(3 * HOUR) })).toEqual({ ok: true, id: ids.TASK });
    expect(estimates()).toHaveLength(2);
    const inserts = world.sent.filter((s) => isInsert(s.text));
    expect(inserts).toHaveLength(2);
    expect(recorded(inserts[1])[0]).toBe(String(2 * HOUR));
  });
});

describe('createProjectTask with a suggestion', () => {
  const base = { projectId: ids.PROJECT, employeeId: ids.EMP, assignedByUserId: ids.ASSIGNER, title: 'Write the brief' };
  const standIn = (t: string) => {
    if (isEstimate(t)) return [estimateRow()];
    if (isDeptName(t)) return [{ name: 'Engineering' }];
    if (isInsert(t)) return [{ id: ids.TASK, employee_id: ids.EMP }];
    return [];
  };

  it('reads the history under the project scope and refuses a first time outside the range the same way', async () => {
    world.answer = standIn;
    const r = await createProjectTask({ ...base, time: dur(30 * MIN) });
    expect(r).toEqual({ ok: false, error: overrideRefusal(S, 30 * MIN), suggestion: S, departmentName: 'Engineering' });
    expect(writes()).toHaveLength(0);
    const est = estimates()[0];
    expect(est.text).toContain('AND (ENGAGED) AND ( (SCOPE) OR EXISTS ( SELECT 1 FROM org_relationships r');
    expect(est.params).toContain(ids.PROJECT);
    expect(world.scopes[0].orgWide).toBe(false);
  });

  it('records the suggestion and the reason with the project task', async () => {
    world.answer = standIn;
    expect(await createProjectTask({ ...base, time: dur(30 * MIN), overrideReason: 'Only the copy changes' })).toEqual({ ok: true, id: ids.TASK });
    const ins = world.sent.find((s) => isInsert(s.text))!;
    expect(ins.text).toContain('due_on, project_id, allocated_us, duration_exception, duration_set_by_user_id, duration_set_at)');
    expect(recorded(ins)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', 'Only the copy changes']);
    expect(world.audits[0].diff).toMatchObject({ projectId: ids.PROJECT, overrideReason: 'Only the copy changes', suggestionTasks: 12 });
  });

  it('drops a reason typed beside a first time inside the range, as createTask does', async () => {
    world.answer = standIn;
    expect(await createProjectTask({ ...base, time: dur(3 * HOUR), overrideReason: 'Typed, then a time in the range' })).toEqual({ ok: true, id: ids.TASK });
    const ins = world.sent.find((s) => isInsert(s.text))!;
    expect(recorded(ins)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', null]);
    expect(world.audits[0].diff).toMatchObject({ projectId: ids.PROJECT, overrideReason: null });
  });
});

describe('setTaskTime with a suggestion', () => {
  const standIn = (snap: any = taskRow(), row: any = estimateRow()) => (t: string) => {
    if (isSnapshot(t)) return [snap];
    if (isEstimate(t)) return row === null ? [] : [row];
    if (isTimeWrite(t)) return [{ task_id: ids.TASK }];
    return [];
  };

  it('refuses a first time outside the range without a reason, with the suggestion, and writes nothing', async () => {
    world.answer = standIn();
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN))).toEqual({ ok: false, error: overrideRefusal(S, 30 * MIN), suggestion: S });
    expect(writes()).toHaveLength(0);
    expect(world.audits).toHaveLength(0);
    expect(world.sent.filter((s) => isDeptName(s.text))).toHaveLength(0);
  });

  it('records the reason with a first time outside the range, in the statement that sets it', async () => {
    world.answer = standIn();
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN), { overrideReason: 'A two-line fix in one file' })).toEqual({ ok: true, changed: true });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].text).toContain('INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at' + COLUMNS + ' SELECT upd.id, upd.allocated_us, upd.duration_exception, $');
    expect(recorded(w[0])).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', 'A two-line fix in one file']);
    expect(world.audits[0].diff).toMatchObject({ overrideReason: 'A two-line fix in one file', suggestionMethod: ESTIMATE_METHOD, reason: null });
  });

  it('asks nothing more of a change, whose own reason is its justification, and still records the suggestion', async () => {
    world.answer = standIn(taskRow({ allocated_us: String(2 * HOUR) }));
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN), { reason: 'Scope shrank', overrideReason: 'not needed here' })).toEqual({ ok: true, changed: true });
    const w = writes()[0];
    expect(w.params).toContain('Scope shrank');
    expect(recorded(w)).toEqual([String(2 * HOUR), String(HOUR), String(5 * HOUR), '12', ESTIMATE_METHOD, 'dept-eng', null]);
  });

  it('reads the task\'s own history under this person\'s visibility, once, with no narrowed retry', async () => {
    world.answer = (t) => (isEstimate(t) ? failWrapped('42703') : standIn()(t));
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN))).toEqual({ ok: true, changed: true });
    const est = estimates();
    expect(est).toHaveLength(1);
    expect(est[0].text).toContain('FROM employee_tasks t WHERE t.id = $1::uuid AND ((t.employee_id IN (SELECT ae.id FROM hr_employees ae WHERE ae.user_id::text = $');
    expect(est[0].params[0]).toBe(ids.TASK);
    const viewerAt = est[0].text.match(/FROM employee_tasks t WHERE t\.id = \$1::uuid AND \(\(t\.employee_id IN \(SELECT ae\.id FROM hr_employees ae WHERE ae\.user_id::text = \$(\d+)/);
    expect(viewerAt).not.toBeNull();
    expect(est[0].params[Number(viewerAt![1]) - 1]).toBe(ids.ASSIGNER);
    expect(est[0].params).not.toContain(ids.EMP);
    // Not set up: the setting goes through exactly as before.
    expect(writes()[0].text).not.toMatch(/suggest|override_reason/);
  });

  it('reads no history for anybody it refuses first, or for a time that changes nothing', async () => {
    world.answer = standIn(taskRow({ is_assigner: false, is_assignee: true }));
    expect((await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN))).ok).toBe(false);
    world.answer = standIn(taskRow({ canonical_status: 'under_review' }));
    expect((await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN))).ok).toBe(false);
    world.answer = standIn(taskRow({ allocated_us: String(30 * MIN) }));
    expect(await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN))).toEqual({ ok: true, changed: false });
    world.answer = standIn(taskRow({ allocated_us: String(2 * HOUR) }));
    expect((await setTaskTime(ids.TASK, ids.ASSIGNER, dur(30 * MIN), { reason: '  ' })).ok).toBe(false);
    expect(estimates()).toHaveLength(0);
    expect(writes()).toHaveLength(0);
  });
});

describe('getTaskTimeView: what each setting was made with', () => {
  const change = (over: any = {}) => ({
    allocated_us: String(30 * MIN),
    exception_reason: null,
    change_reason: null,
    set_at: '2026-12-31 10:00:00+00',
    set_by_name: 'Assigner Example',
    set_by_self: false,
    ...over,
  });

  it('reads the suggestion and the reason for leaving it, as numbers and words', async () => {
    world.answer = (t) => {
      if (isDetail(t)) return [taskRow({ allocated_us: String(30 * MIN) })];
      if (isChanges(t)) return [change({ suggested_us: String(2 * HOUR), suggested_low_us: String(HOUR), suggested_high_us: String(5 * HOUR), suggestion_tasks: '12', override_reason: '  A two-line fix  ' })];
      return [];
    };
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.changes).toEqual([{
      allocatedUs: 30 * MIN, exception: null, changeReason: null, setByName: 'Assigner Example', setBySelf: false,
      setAt: v.changes[0].setAt,
      suggestedUs: 2 * HOUR, suggestedLowUs: HOUR, suggestedHighUs: 5 * HOUR, suggestionTasks: 12, overrideReason: 'A two-line fix',
    }]);
    const reads = world.sent.filter((s) => isChanges(s.text));
    expect(reads).toHaveLength(1);
    expect(reads[0].text).toContain('AS set_by_self, c.suggested_us, c.suggested_low_us, c.suggested_high_us, c.suggestion_tasks, c.override_reason FROM employee_task_duration_changes c');
  });

  it('reads the record as it always did on a database without the new columns', async () => {
    world.answer = (t) => {
      if (isDetail(t)) return [taskRow({ allocated_us: String(30 * MIN) })];
      if (isChanges(t)) return t.includes('c.suggested_us') ? failWrapped('42703') : [change()];
      return [];
    };
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.ok).toBe(true);
    expect(v.changesOk).toBe(true);
    expect(v.changes[0]).toMatchObject({ allocatedUs: 30 * MIN, suggestedUs: null, suggestedLowUs: null, suggestedHighUs: null, suggestionTasks: null, overrideReason: null });
    const reads = world.sent.filter((s) => isChanges(s.text));
    expect(reads.map((s) => s.text.includes('c.suggested_us'))).toEqual([true, false]);
    expect(reads[1].text).toContain('AS set_by_self FROM employee_task_duration_changes c');
  });

  it('does not retry narrow for a failure that is not a missing column, and says the record could not be read', async () => {
    world.answer = (t) => {
      if (isDetail(t)) return [taskRow({ allocated_us: String(30 * MIN) })];
      if (isChanges(t)) return failWrapped('08006');
      return [];
    };
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.ok).toBe(true);
    expect(v.changesOk).toBe(false);
    expect(world.sent.filter((s) => isChanges(s.text))).toHaveLength(1);
  });

  it('reads nonsense in the new columns as nothing rather than as a suggestion', async () => {
    world.answer = (t) => {
      if (isDetail(t)) return [taskRow({ allocated_us: String(30 * MIN) })];
      if (isChanges(t)) return [change({ suggested_us: '-5', suggested_low_us: 'abc', suggested_high_us: '0', suggestion_tasks: '1.5', override_reason: '   ' })];
      return [];
    };
    const v = await getTaskTimeView(ids.TASK, ids.ASSIGNER);
    expect(v.changes[0]).toMatchObject({ suggestedUs: null, suggestedLowUs: null, suggestedHighUs: null, suggestionTasks: null, overrideReason: null });
  });
});

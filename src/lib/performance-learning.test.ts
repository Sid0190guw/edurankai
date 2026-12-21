// What people see of their assigned training. No database: every query goes to the fake below.
//
// From 2026-08-09 to 2026-12-20 the schema check this module runs first called itself. All nine
// functions behind it ran out of stack before sending a query, so nobody could see, assign or
// withdraw training and the training calendar always looked empty. These tests fail if it comes back.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const dialect = new PgDialect();
const sent: string[] = [];
let answer: (text: string) => any[] = () => [];

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = dialect.sqlToQuery(q).sql;
      sent.push(text);
      return answer(text);
    },
  },
}));
// As in production: a schema check resolves and creates nothing. This one also notes who asked.
const checked: string[] = [];
vi.mock('@/lib/ensure-once', () => ({
  ensureOnce: async (key: string) => { checked.push(key); },
  ensureBatch: async (key: string) => { checked.push(key); },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));
vi.mock('@/lib/notify', () => ({ notifyUser: async () => {} }));

import {
  allAssignments, allAssignmentsRead, assignCourse, cancelTrainingEvent, courseOptions,
  courseOptionsRead, createTrainingEvent, learningForEmployeesRead, learningPathFor,
  learningPathRead, listTrainingEvents, listTrainingEventsRead, setTrainingSignup,
  withdrawAssignment,
} from '@/lib/performance-learning';
import type { PerfViewer } from '@/lib/performance-scope';

const EMP = '11111111-2222-3333-4444-555555555555';
const USER = '22222222-3333-4444-5555-666666666666';
const COURSE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const ROW = '99999999-8888-7777-6666-555555555555';

/** One row as the list query returns it: one of four lessons done, due years ago. */
const row = (over: Record<string, unknown> = {}) => ({
  id: ROW, employee_id: EMP, user_id: USER, course_id: COURSE, assigned_by_user_id: USER,
  reason: 'Needed before site visits', due_on: '2020-01-31', required: true, status: 'assigned',
  created_at: '2026-12-01T00:00:00.000Z', course_title: 'Fire safety', course_slug: 'fire-safety',
  category: 'compliance', level: 'beginner', enrollment_id: 'en-1', progress_pct: 10,
  completed_at: null, total_lessons: 4, done_lessons: 1, employee_name: 'A Learner', ...over,
});

/** What drizzle throws: the Postgres reason and its code are on `cause`. */
const pgError = (code: string, message: string) =>
  Object.assign(new Error('Failed query: SELECT ...'), { cause: Object.assign(new Error(message), { code }) });

const viewer: PerfViewer = {
  userId: USER, employeeId: EMP, fullName: 'A Learner', departmentId: null, initialized: true,
  managesOrg: false, reports: [], reportIds: [], reviewSubjects: [], kind: 'self', explanation: '',
};

const isList = (t: string) => t.includes('FROM hr_learning_assignments a');
const namesCounts = (t: string) =>
  /training_lesson_completions|training_lesson_progress|training_progress|training_lessons/.test(t);

let logged: string[] = [];
beforeEach(() => {
  sent.length = 0; checked.length = 0; logged = []; answer = () => [];
  vi.spyOn(console, 'error').mockImplementation((...a: any[]) => { logged.push(a.map(String).join(' ')); });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the schema check in front of every function', () => {
  it('checks both schemas once and lets the read go ahead', async () => {
    answer = (t) => (isList(t) ? [row()] : []);
    const r = await learningPathRead(EMP);
    expect(logged).toEqual([]);
    expect(r.read).toBe('ok');
    expect(r.items).toHaveLength(1);
    expect(checked).toEqual(['hr_lifecycle_core_v1', 'performance_v1', 'learning-progress']);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['learningPathRead', () => learningPathRead(EMP)],
    ['learningPathFor', () => learningPathFor(EMP)],
    ['learningForEmployeesRead', () => learningForEmployeesRead([EMP])],
    ['allAssignments', () => allAssignments()],
    ['assignCourse', () => assignCourse(viewer, { employeeId: EMP, courseId: COURSE })],
    ['withdrawAssignment', () => withdrawAssignment(viewer, ROW, true)],
    ['listTrainingEvents', () => listTrainingEvents({ forEmployeeId: EMP })],
    ['createTrainingEvent', () => createTrainingEvent({ title: 'Induction', startsAt: '2026-12-22T10:00' })],
    ['cancelTrainingEvent', () => cancelTrainingEvent(ROW)],
    ['setTrainingSignup', () => setTrainingSignup(EMP, USER, ROW, true)],
  ])('%s gets as far as the database', async (_name, run) => {
    await run();
    expect(logged.filter((l) => l.includes('Maximum call stack'))).toEqual([]);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe('what a learner is told', () => {
  it('gives the two assistants the fields they print', async () => {
    answer = (t) => (isList(t) ? [row(), row({ id: 'b', due_on: null, required: false, done_lessons: 4 })] : []);
    const r = await learningPathRead(EMP);
    expect(r).toMatchObject({ read: 'ok', counted: true });
    expect(r.items[0]).toMatchObject({
      courseTitle: 'Fire safety', required: true, dueOn: '2020-01-31', overdue: true,
      state: 'in_progress', progressPct: 25, lessonsCompleted: 1, totalLessons: 4,
    });
    expect(r.items[1]).toMatchObject({ required: false, dueOn: null, overdue: false, state: 'complete', progressPct: 100 });
  });

  it('keeps "nothing is assigned" apart from "we could not read it"', async () => {
    expect(await learningPathRead(EMP)).toMatchObject({ read: 'ok', items: [] });
    answer = () => { throw pgError('57014', 'canceling statement due to statement timeout'); };
    expect(await learningPathRead(EMP)).toMatchObject({ read: 'unreadable', items: [] });
    expect(logged.join(' ')).toContain('canceling statement due to statement timeout');
    expect(sent).toHaveLength(2); // a slow database is not asked twice
  });

  it('does not call a missing assignment table an empty list', async () => {
    answer = () => { throw pgError('42P01', 'relation "hr_learning_assignments" does not exist'); };
    expect((await learningPathRead(EMP)).read).toBe('unreadable');
  });

  it('rejects for callers that have no read state to look at', async () => {
    answer = () => { throw pgError('08006', 'connection failure'); };
    await expect(learningPathFor(EMP)).rejects.toThrow();
  });
});

describe('a lesson completion table that production does not have', () => {
  const missingCounts = (t: string) => {
    if (namesCounts(t)) throw pgError('42P01', 'relation "training_lesson_progress" does not exist');
    return isList(t) ? [row({ total_lessons: undefined, done_lessons: undefined, progress_pct: 40 })] : [];
  };

  it('still lists the training, with the last saved percentage, and says it was not counted', async () => {
    answer = missingCounts;
    const r = await learningPathRead(EMP);
    expect(r).toMatchObject({ read: 'ok', counted: false });
    expect(r.items[0]).toMatchObject({ courseTitle: 'Fire safety', dueOn: '2020-01-31', progressPct: 40, totalLessons: 0, state: 'in_progress' });
    expect(sent).toHaveLength(2);
    expect(logged.join(' ')).toContain('training_lesson_progress');
  });

  it('does the same for a team and for the overdue list', async () => {
    answer = missingCounts;
    expect(await learningForEmployeesRead([EMP])).toMatchObject({ read: 'ok', counted: false });
    expect(await allAssignmentsRead({ overdueOnly: true })).toMatchObject({ read: 'ok', counted: false });
    const overdue = sent[sent.length - 1];
    expect(overdue).toContain('a.due_on IS NOT NULL');
    expect(overdue).toContain('COALESCE(en.progress_pct, 0) < 100');
    expect(overdue).not.toMatch(/\b(lt|ld)\./); // the counts it would compare against are not joined
  });
});

describe('lists that used to turn a failed read into an empty one', () => {
  it('say so, while the plain versions keep returning an array', async () => {
    answer = () => { throw pgError('08006', 'connection failure'); };
    expect(await listTrainingEventsRead({})).toEqual({ read: 'unreadable', items: [] });
    expect(await courseOptionsRead()).toEqual({ read: 'unreadable', items: [] });
    expect(await learningForEmployeesRead([EMP])).toMatchObject({ read: 'unreadable', items: [] });
    expect(await allAssignmentsRead()).toMatchObject({ read: 'unreadable', items: [] });
    expect(await listTrainingEvents({})).toEqual([]);
    expect(await courseOptions()).toEqual([]);
    expect(await allAssignments()).toEqual([]);
  });
});

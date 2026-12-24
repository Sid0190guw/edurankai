// Work handed in and waiting on review is not the assignee's lateness.
//
// PR #48 taught IS_OVERDUE in employee-tasks.ts that under_review and approved are the reviewer's
// wait, not the employee's. Two places kept a rule of their own: the mentor dashboard ranked an
// intern as at risk for the mentor's own unreviewed queue, and the task card drew a red "days late"
// chip on a task the board's tally and its "Only tasks past their date" filter left out. These tests
// hold both to the engine's one list.
//
// The database is a fake that answers by statement. Nothing here opens a connection.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  MENTOR_USER: 'a0000000-0000-4000-8000-000000000001',
  MENTOR_EMP: 'e0000000-0000-4000-8000-000000000000',
  ADITI: 'e0000000-0000-4000-8000-00000000000a',
  ZARA: 'e0000000-0000-4000-8000-00000000000b',
}));

const world = vi.hoisted(() => ({
  tasks: [] as { employee_id: string; status: string; due_on: string | Date }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith('SELECT employee_id::text AS employee_id, status, due_on FROM employee_tasks')) {
        return world.tasks;
      }
      // One accepted piece of evidence each, so "no evidence filed" is not what orders the cards.
      if (text.includes('FROM eims_evidence WHERE week_start')) {
        return [ids.ADITI, ids.ZARA].map((id) => ({ employee_id: id, status: 'accepted', n: 1, days: 1 }));
      }
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));
vi.mock('@/lib/notify', () => ({ notifyUser: async () => {} }));
vi.mock('@/lib/daily-report', () => ({ checkDriveLink: () => ({ ok: true }), SHARING_WARNING: '' }));
vi.mock('@/lib/eims-activity', () => ({ verifyActivity: async () => ({ ok: false }), getActivity: async () => null }));
vi.mock('@/lib/org-graph', () => ({
  isInitialized: async () => true,
  employeeIdForUser: async () => ids.MENTOR_EMP,
  // Zara is listed first, so a card order of Aditi then Zara can only come from the sort.
  getMentees: async () => [
    { employeeId: ids.ZARA, userId: null, fullName: 'Zara Iyer', designation: 'Intern', departmentId: null },
    { employeeId: ids.ADITI, userId: null, fullName: 'Aditi Rao', designation: 'Intern', departmentId: null },
  ],
  getDirectReports: async () => [],
  getReviewSubjects: async () => [],
  getManager: async () => null,
  getMentor: async () => null,
}));

import { isOverdueForAssignee, WITH_REVIEWER_STATUSES, CLOSED_STATUSES, TASK_STATUSES } from './employee-tasks';
import { mentorDashboard } from './eims-evidence';

const TODAY = '2026-12-24';
const task = (employee_id: string, status: string, due_on: string | Date) => ({ employee_id, status, due_on });

beforeEach(() => {
  world.tasks = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TODAY + 'T06:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the one rule', () => {
  it('is late only when past due, still open and still with the assignee', () => {
    const late = TASK_STATUSES.filter((s) => isOverdueForAssignee(s, '2026-12-20', TODAY));
    expect(late).toEqual(['draft', 'assigned', 'accepted', 'in_progress', 'blocked']);
    for (const s of WITH_REVIEWER_STATUSES) expect(isOverdueForAssignee(s, '2026-12-20', TODAY)).toBe(false);
    for (const s of CLOSED_STATUSES) expect(isOverdueForAssignee(s, '2026-12-20', TODAY)).toBe(false);
  });

  it('reads statuses the way the board does', () => {
    // The two names written before the workflow existed, and a value nobody knows, as CANON reads them.
    expect(isOverdueForAssignee('open', '2026-12-20', TODAY)).toBe(true);
    expect(isOverdueForAssignee('done', '2026-12-20', TODAY)).toBe(false);
    expect(isOverdueForAssignee('something else', '2026-12-20', TODAY)).toBe(true);
  });

  it('is never late on the due date itself, or without a date it can read', () => {
    expect(isOverdueForAssignee('in_progress', TODAY, TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', null, TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', 'soon', TODAY)).toBe(false);
    expect(isOverdueForAssignee('in_progress', '2026-12-20', '')).toBe(false);
  });

  it('is the same list the SQL reads, not a copy of it', () => {
    const engine = readFileSync('src/lib/employee-tasks.ts', 'utf8');
    const fragment = engine.slice(engine.indexOf('const IS_OVERDUE: SQL'), engine.indexOf('const IS_OVERDUE: SQL') + 300);
    expect(fragment).toContain('NOT IN (${statusList(WITH_REVIEWER_STATUSES)})');
    expect(fragment).not.toContain("'under_review'");
  });
});

describe("a mentor's own unreviewed queue", () => {
  it('does not rank an intern as at risk', async () => {
    world.tasks = [
      task(ids.ZARA, 'under_review', '2026-12-20'),
      // A Date, as postgres-js hands back a date column.
      task(ids.ZARA, 'approved', new Date('2026-12-19T00:00:00.000Z')),
      task(ids.ZARA, 'under_review', '2026-12-01'),
    ];
    const dash = await mentorDashboard(ids.MENTOR_USER);
    expect(dash.ok).toBe(true);
    const zara = dash.interns.find((c) => c.person.employeeId === ids.ZARA)!;
    const aditi = dash.interns.find((c) => c.person.employeeId === ids.ADITI)!;

    expect(zara.work.assigned).toBe(3);
    expect(zara.work.overdue).toBe(0);
    expect(zara.risks.join(' ')).not.toContain('past its date');
    expect(zara.riskScore).toBe(aditi.riskScore);
    // Equal risk falls back to the name, so Aditi comes first even though Zara was listed first.
    expect(dash.interns.map((c) => c.person.fullName)).toEqual(['Aditi Rao', 'Zara Iyer']);
  });

  it('still counts work that is late and still with the intern', async () => {
    world.tasks = [
      task(ids.ZARA, 'in_progress', '2026-12-20'),
      task(ids.ZARA, 'open', '2026-12-21'),          // legacy name for assigned
      task(ids.ZARA, 'blocked', '2026-12-23'),
      task(ids.ZARA, 'under_review', '2026-12-20'),  // with the reviewer: not counted
      task(ids.ZARA, 'assigned', TODAY),             // due today: not late yet
      task(ids.ZARA, 'done', '2026-12-01'),          // legacy name for completed
      task(ids.ZARA, 'cancelled', '2026-12-01'),
    ];
    const dash = await mentorDashboard(ids.MENTOR_USER);
    const zara = dash.interns.find((c) => c.person.employeeId === ids.ZARA)!;
    const aditi = dash.interns.find((c) => c.person.employeeId === ids.ADITI)!;

    expect(zara.work.overdue).toBe(3);
    expect(zara.risks).toContain('3 pieces of work past its date.');
    expect(zara.riskScore - aditi.riskScore).toBe(12);
    expect(dash.interns[0].person.employeeId).toBe(ids.ZARA);
  });
});

describe('the task card', () => {
  const card = readFileSync('src/components/workforce/TaskCard.astro', 'utf8');
  const frontmatter = card.slice(0, card.indexOf('\n---', 4));
  // The code alone. The comments name the old rule on purpose, to say why it went.
  const code = frontmatter.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('takes lateness from the engine and from nowhere else', () => {
    expect(code).toContain('const late = !isClosed && isOverdue;');
    expect(code).not.toMatch(/isOverdue\s*\|\|/);
  });

  it('uses the overdue tone only when the engine said late', () => {
    const uses = code.split("tone: 'overdue'").length - 1;
    expect(uses).toBe(1);
    const at = code.indexOf("tone: 'overdue'");
    expect(code.slice(at - 200, at)).toContain('} else if (late) {');
  });

  it('says plainly that work past its date is with the reviewer, in the quiet due chip', () => {
    const dueBlock = code.slice(
      code.indexOf('if (dueMs !== null && !late) {'),
      code.indexOf('dueChip = { tone, text, muted: isClosed };'),
    );
    expect(dueBlock).toContain("let tone = 'draft';");
    expect(dueBlock).toContain("', with the reviewer'");
    expect(dueBlock).toContain('daysLeft < 0 && withReviewer');
    expect(dueBlock).not.toContain("'overdue'");
  });

  it('reads the reviewer statuses from the engine rather than restating them', () => {
    expect(code).toMatch(/import \{ WITH_REVIEWER_STATUSES[^}]*\} from '@\/lib\/employee-tasks';/);
    expect(code).not.toMatch(/\[\s*'under_review',\s*'approved'\s*\]/);
  });
});

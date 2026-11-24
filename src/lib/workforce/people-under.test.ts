import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const execute = vi.fn(async (_q: any): Promise<any[]> => []);
vi.mock('@/lib/db', () => ({ db: { execute: (q: any) => execute(q) } }));

import {
  assignableScopeSql, underViewerIdsSql, underWithDepthSql, headedDepartmentSql, engagedSql,
  engagementEnded, CLOSED_EMPLOYMENT_STATUSES, orgGraphReady, _resetGraphCache,
} from '@/lib/workforce/people-under';

const dialect = new PgDialect();
const render = (f: any) => dialect.sqlToQuery(sql`SELECT 1 FROM hr_employees e WHERE ${f}`);
const ME = '11111111-2222-3333-4444-555555555555';

beforeEach(() => { execute.mockReset(); execute.mockImplementation(async () => []); _resetGraphCache(); });

describe('who may be given work', () => {
  it('is nobody for a viewer that is not a user id', () => {
    expect(render(assignableScopeSql({ viewerUserId: '', graphReady: true })).sql).toContain('WHERE false');
    expect(render(assignableScopeSql({ viewerUserId: 'admin', graphReady: true, orgWide: true })).sql).toContain('WHERE false');
  });

  it('is yourself, your whole chain and your departments, and the company only with employee.manage', () => {
    const plain = render(assignableScopeSql({ viewerUserId: ME, graphReady: false }));
    expect(plain.sql).toContain('e.user_id = $1');
    expect(plain.sql).toContain('WITH RECURSIVE');
    expect(plain.sql).toContain('reporting_manager_id');
    expect(plain.sql).not.toContain('OR true');
    const org = render(assignableScopeSql({ viewerUserId: ME, graphReady: false, orgWide: true }));
    expect(org.sql).toContain('OR true');
  });

  it('reads the Organization Graph only when its table exists', () => {
    expect(render(assignableScopeSql({ viewerUserId: ME, graphReady: false })).sql).not.toContain('org_relationships');
    const g = render(assignableScopeSql({ viewerUserId: ME, graphReady: true })).sql;
    expect(g).toContain("r.type = 'reporting_manager'");
    expect(g).toContain("r.type = 'department_head'");
    expect(g).toContain('r.effective_to IS NULL OR r.effective_to > NOW()');
  });

  it('follows the chain down, with a depth cap so a loop in the data ends', () => {
    const q = dialect.sqlToQuery(underViewerIdsSql(ME, true)).sql;
    expect(q).toMatch(/UNION\s+SELECT ed\.report_id, t\.depth \+ 1/);
    expect(q).toContain('t.depth < 8');
    // A column line names its manager by USERS id and a graph line by EMPLOYEE id; the step matches both.
    expect(q).toContain('ed.mgr_emp = m.id OR (m.user_id IS NOT NULL AND ed.mgr_user = m.user_id)');
    // The recursive member reads the tree once (a Postgres rule).
    const recursive = q.slice(q.indexOf('UNION\n      SELECT ed.report_id, t.depth'));
    expect((recursive.match(/FROM tree t/g) || []).length).toBe(1);
  });

  it('labels the chain by depth, and returns nothing for an unusable viewer', () => {
    expect(dialect.sqlToQuery(underWithDepthSql(ME, false)).sql).toContain('MIN(depth) AS depth FROM tree GROUP BY emp_id');
    expect(dialect.sqlToQuery(underWithDepthSql('x', false)).sql).toContain('WHERE false');
  });

  it('a department comes from the session or from a department-head line, never from a form', () => {
    expect(render(headedDepartmentSql(ME, null, false)).sql).toContain('WHERE false');
    const s = render(headedDepartmentSql(ME, 'ai-research', false));
    expect(s.sql).toContain('e.department_id::text = $1');
    expect(s.params).toEqual(['ai-research']);
  });
});

describe('people who have left are not under anybody', () => {
  it('a record must be open, with no exit date passed and no closed status', () => {
    const q = render(engagedSql(false));
    expect(q.sql).toContain('e.is_active = true');
    expect(q.sql).toContain('e.exit_date IS NULL OR e.exit_date > CURRENT_DATE');
    expect(q.params).toEqual([...CLOSED_EMPLOYMENT_STATUSES]);
    expect(CLOSED_EMPLOYMENT_STATUSES).toContain('completed');
    expect(render(engagedSql(true)).sql).toBe('SELECT 1 FROM hr_employees e WHERE e.is_active = true');
  });

  it('an internship has ended at its certificate, or at its end date unless the lead held it', () => {
    const today = '2026-11-24';
    expect(engagementEnded({ outcome: 'certificate_issued', endDate: '2026-12-31' }, today)?.reason).toBe('certificate');
    expect(engagementEnded({ outcome: null, endDate: '2026-11-23' }, today)?.reason).toBe('end-date');
    expect(engagementEnded({ outcome: 'held', endDate: '2026-11-01' }, today)).toBeNull();
    expect(engagementEnded({ outcome: null, endDate: '2026-11-24' }, today)).toBeNull();
    expect(engagementEnded({ outcome: null, endDate: null }, today)).toBeNull();
  });
});

describe('the graph check', () => {
  it('asks the database once and remembers for a minute', async () => {
    execute.mockImplementation(async () => [{ ok: true }]);
    expect(await orgGraphReady()).toBe(true);
    expect(await orgGraphReady()).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('reads a failed check as "not there", never as an error on the page', async () => {
    execute.mockImplementation(async () => { throw new Error('boom'); });
    expect(await orgGraphReady()).toBe(false);
  });
});

describe('the picker and the write use one scope', () => {
  it('createTask authorises with assignableScopeSql and the session actor', () => {
    const engine = readFileSync('src/lib/employee-tasks.ts', 'utf8');
    expect(engine).toContain('assignableScopeSql({ viewerUserId: assigner');
    expect(engine).toContain("can(input.actor, 'employee.manage')");
    expect(engine).toContain('String(input.actor.id || \'\').trim() === assigner');
    expect(engine).not.toMatch(/e\.reporting_manager_id::text = \$\{assigner\}/);
  });
  it('the board draws its picker from the same scope and passes the actor', () => {
    const page = readFileSync('src/pages/portal/tasks/index.astro', 'utf8');
    expect(page).toContain('peopleMod.assignableScopeSql(');
    expect(page).toContain('actor: user,');
    expect(page).toContain('endedEngagements()');
  });
});

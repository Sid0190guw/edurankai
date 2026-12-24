// The analytics "Overdue and open" figure is the task board's overdue, not a rule of its own.
//
// It used to count every row past its date with no completed_at stamp, which took in cancelled and
// archived work, work handed in for review or approval, and drafts nobody had been given, so the
// executive dashboard reported more late work than any task screen. These tests build the projects
// dashboard over a fake database and read the statements it sends.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      world.queries.push({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));

import { NEVER_LATE_STATUSES, canonicalStatusSql } from './employee-tasks';
import { buildDomainDashboard } from './analytics-domains';

const SCOPE: any = {
  kind: 'organization', departmentIds: [], departmentNames: [], label: 'Everyone', note: '',
  initialized: true, degraded: false,
};

const inline = (q: { text: string; params: unknown[] }) =>
  q.text.replace(/\$(\d+)/g, (_, n) => {
    const v = q.params[Number(n) - 1];
    return typeof v === 'string' ? "'" + v + "'" : String(v);
  });

const canonical = () => {
  const r = new PgDialect().sqlToQuery(canonicalStatusSql(sql.raw('t.status')));
  return inline({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
};

beforeEach(() => {
  world.queries = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the tasks panel', () => {
  it('counts overdue as past due on a status outside the never-late list, read canonically', async () => {
    await buildDomainDashboard('projects', { from: '2026-12-01', to: '2026-12-24' }, SCOPE);
    const head = world.queries.find((q) => q.text.includes('AS overdue') && q.text.includes('FROM employee_tasks t'))!;
    expect(head).toBeDefined();

    const never = NEVER_LATE_STATUSES.map((s) => "'" + s + "'").join(', ');
    expect(inline(head)).toContain(
      'COUNT(*) FILTER (WHERE ' + canonical() + ' NOT IN (' + never + ') '
      + 'AND t.due_on IS NOT NULL AND t.due_on < CURRENT_DATE)::int AS overdue');
    // The old rule, which left only completed work out, is gone.
    expect(head.text).not.toContain("t.status <> 'done'");
  });

  it('bands statuses as the board reads them', async () => {
    await buildDomainDashboard('projects', { from: '2026-12-01', to: '2026-12-24' }, SCOPE);
    const bands = world.queries.find((q) => q.text.includes('AS band') && q.text.includes('FROM employee_tasks t'))!;
    expect(bands).toBeDefined();
    expect(inline(bands)).toContain('SELECT ' + canonical() + ' AS band, COUNT(*)::int AS n');
    expect(bands.text).toMatch(/GROUP BY 1$/);
  });

  it('says what it counts in words that match the query', async () => {
    const dash = await buildDomainDashboard('projects', { from: '2026-12-01', to: '2026-12-24' }, SCOPE);
    const tasks = dash.panels.find((p: any) => p.key === 'tasks')!;
    expect(tasks).toBeDefined();
    const overdue = tasks.metrics.find((m: any) => m.label === 'Overdue and open')!;
    const words = JSON.stringify(overdue);
    for (const phrase of ['completed, cancelled and archived', 'handed in for review or approval', 'drafts not yet given to anyone']) {
      expect(words).toContain(phrase);
    }
  });
});

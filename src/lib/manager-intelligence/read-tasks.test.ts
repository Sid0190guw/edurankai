// The manager screen counts open and late work the way the task board does.
//
// teamRoster() and factsFor() read employee_tasks in their own aggregates. They used to compare the
// stored status as it was written, so a legacy 'done' row counted as open and, once past its date, as
// late; and they kept their own list of statuses that are never late. Both now read the status
// through canonicalStatusSql() and leave out neverLateStatusSql(), the lists the board itself uses.
// These tests capture the statements the two functions send and read them back.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const ids = vi.hoisted(() => ({
  USER: 'a0000000-0000-4000-8000-000000000001',
  MANAGER: 'e0000000-0000-4000-8000-000000000000',
  ASHA: 'e0000000-0000-4000-8000-00000000000a',
  RAVI: 'e0000000-0000-4000-8000-00000000000b',
}));

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const rendered = new PgDialect().sqlToQuery(q);
      const text = rendered.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: rendered.params });
      if (text.startsWith('SELECT full_name, designation FROM hr_employees WHERE id =')) {
        return [{ full_name: 'Asha Rao', designation: 'Engineer' }];
      }
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({
  ensureOnce: async () => {},
  ensureBatch: async () => {},
  runGuardedDdl: async () => ({ ok: true }),
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));
vi.mock('@/lib/org-graph', () => ({
  readEmployeeIdForUser: async () => ids.MANAGER,
  getDirectReports: async () => [],
  isInitialized: async () => true,
  isResponsibleFor: async () => false,
  getReviewSubjects: async () => [],
}));

import { NEVER_LATE_STATUSES, canonicalStatusSql } from '@/lib/employee-tasks';
import { factsFor, teamRoster } from './read';

const NOW = new Date('2026-12-24T06:00:00.000Z');
const person = (employeeId: string, fullName: string) =>
  ({ employeeId, userId: null, fullName, designation: 'Engineer', departmentId: null });
const viewer: any = {
  userId: ids.USER,
  employeeId: ids.MANAGER,
  fullName: 'Manager',
  departmentId: null,
  initialized: true,
  managesOrg: false,
  reports: [person(ids.ASHA, 'Asha Rao'), person(ids.RAVI, 'Ravi Iyer')],
  reportIds: [ids.ASHA, ids.RAVI],
  reviewSubjects: [],
  kind: 'manager',
  explanation: '',
};

const render = (q: SQL) => {
  const r = new PgDialect().sqlToQuery(q);
  return { text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params };
};

/** A statement with each placeholder replaced by its value, so fragments compare whatever their numbering. */
const inline = (q: { text: string; params: unknown[] }) =>
  q.text.replace(/\$(\d+)/g, (_, n) => {
    const v = q.params[Number(n) - 1];
    return typeof v === 'string' ? "'" + v + "'" : String(v);
  });

/** The values bound to the last `status NOT IN (...)` before `marker`. */
function excludedBefore(q: { text: string; params: unknown[] }, marker: string): unknown[] {
  const end = q.text.indexOf(marker);
  expect(end).toBeGreaterThan(-1);
  const head = q.text.slice(0, end);
  const at = head.lastIndexOf('status NOT IN (');
  expect(at).toBeGreaterThan(-1);
  const list = head.slice(at + 'status NOT IN ('.length, head.indexOf(')', at));
  return list.split(',').map((p) => {
    const m = /^\s*\$(\d+)\s*$/.exec(p);
    if (!m) throw new Error('not a bound list: ' + list);
    return q.params[Number(m[1]) - 1];
  });
}

const canonicalOf = (column: string) => inline(render(canonicalStatusSql(sql.raw(column))));

beforeEach(() => {
  world.queries = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the roster', () => {
  it('reads each status canonically and leaves out the never-late list from overdue', async () => {
    const roster = await teamRoster(viewer, NOW);
    expect(roster.ok).toBe(true);

    const q = world.queries.find((x) => x.text.includes('AS open_tasks'))!;
    expect(q).toBeDefined();
    // The stored column is read once, through the engine's reader, in the derived table.
    expect(inline(q)).toContain('SELECT et.employee_id, et.due_on, ' + canonicalOf('et.status') + ' AS status FROM employee_tasks et');
    expect(q.text).not.toMatch(/FROM employee_tasks WHERE/);
    expect(excludedBefore(q, ')::int AS overdue')).toEqual(NEVER_LATE_STATUSES);
  });
});

describe("one person's facts", () => {
  it('reads each status canonically and leaves out the never-late list from overdue', async () => {
    const result = await factsFor(viewer, ids.ASHA, NOW);
    expect(result.ok).toBe(true);

    const q = world.queries.find((x) => x.text.includes('AS open_total'))!;
    expect(q).toBeDefined();
    expect(inline(q)).toContain(canonicalOf('et.status') + ' AS status FROM employee_tasks et WHERE et.employee_id = ');
    expect(q.text).not.toMatch(/FROM employee_tasks WHERE/);
    expect(excludedBefore(q, ')::int AS overdue')).toEqual(NEVER_LATE_STATUSES);
  });

  it('reads the team comparison the same way', async () => {
    await factsFor(viewer, ids.ASHA, NOW);
    const q = world.queries.find((x) => x.text.includes('AS mean_open'))!;
    expect(q).toBeDefined();
    expect(inline(q)).toContain('FROM (SELECT ' + canonicalOf('et.status') + ' AS status FROM employee_tasks et');
  });
});

// src/lib/task-time-request-schema-sync.test.ts — the requests for more time: the DDL, its hand-run file
// and its rollback must agree, and the DDL may do nothing but create the one request table and its two
// indexes and keep that table private.
//
// The bootstrap is off in production, so the live database gets these from "Create module tables" (which
// runs the bootstrap's own text) or from a paste of db/task-time-requests.sql. Two copies drift; they are
// compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  TASK_TIME_REQUEST_COLUMNS,
  TASK_TIME_REQUEST_SCHEMA_KEY,
  TASK_TIME_REQUEST_TABLES,
} from './task-time-request-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function requestDdl(): string {
  const m = read(resolve(here, 'task-time-request-schema.ts')).match(/const TASK_TIME_REQUEST_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find TASK_TIME_REQUEST_DDL in task-time-request-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'task-time-requests.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/task-time-requests.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(requestDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('requests for more time schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(requestDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'task-time-requests.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is one CREATE TABLE and its two indexes, each understood by the setup button, then the block that keeps it private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'index', 'index', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect([...TASK_TIME_REQUEST_TABLES]).toEqual(['employee_task_time_requests']);
    expect(TASK_TIME_REQUEST_SCHEMA_KEY).toBe('task_time_requests_v1');
  });

  it('lets a task have at most one open request, held by a unique index on the open rows alone', () => {
    const s = statements();
    expect(s[1]).toBe('CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_requests_one_open_uq ON employee_task_time_requests (task_id) WHERE closed_at IS NULL');
    expect(s[2]).toBe('CREATE INDEX IF NOT EXISTS employee_task_time_requests_task_idx ON employee_task_time_requests (task_id, asked_at DESC)');
    // Every writer that closes a request sets closed_at, and the asker's INSERT leaves it null.
    const engine = read(resolve(here, 'employee-tasks.ts'));
    const closes = engine.match(/SET outcome = '(approved|declined|withdrawn)', closed_by_user_id = \$\{actor\}::uuid, closed_at = NOW\(\)/g) || [];
    expect(closes.map((x) => x.match(/'(\w+)'/)![1]).sort()).toEqual(['approved', 'declined', 'withdrawn']);
    expect(engine).toContain('(task_id, asked_by_user_id, asked_us, asked_due_on, from_us, from_exception, from_due_on, reason)');
  });

  it('creates exactly the columns the module lists: integer microseconds and dates, nothing required but what every request has', () => {
    const create = statements()[0];
    expect(columnsOf(create, 'employee_task_time_requests')).toEqual([...TASK_TIME_REQUEST_COLUMNS]);
    expect(create).toContain('task_id UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE');
    expect(create).toContain('asked_by_user_id UUID NOT NULL,');
    expect(create).toContain('asked_us BIGINT,');
    expect(create).toContain('from_us BIGINT,');
    expect(create).toContain('asked_due_on DATE,');
    expect(create).toContain('from_due_on DATE,');
    expect(create).toContain('reason TEXT NOT NULL,');
    expect(create).toContain('asked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),');
    // Open is outcome and closed_at null: neither has a default, so a new row is open.
    expect(create).toMatch(/outcome TEXT,/);
    expect(create).toMatch(/closed_at TIMESTAMPTZ,/);
    expect((create.match(/NOT NULL/g) || []).length).toBe(4);
    expect(create).not.toMatch(/\bCHECK\b/);
  });

  it('touches no table but this one, refers to none but employee_tasks, and drops, deletes or rewrites nothing', () => {
    const ddl = requestDdl();
    const body = statements().filter((x) => !/^DO /.test(x));
    for (const x of body) expect((readDdl(x) as any).table).toBe('employee_task_time_requests');
    expect([...ddl.matchAll(/REFERENCES\s+(\w+)/g)].map((m) => m[1])).toEqual(['employee_tasks']);
    expect([...ddl.matchAll(/\bDELETE\b/gi)]).toHaveLength(1);
    expect(ddl.replace('ON DELETE CASCADE', '')).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE|ALTER TABLE employee_tasks)\b/i);
    expect(ddl).not.toMatch(/ALTER\s+COLUMN|SET\s+DEFAULT|SET\s+NOT\s+NULL|ADD\s+CONSTRAINT|ADD\s+COLUMN/i);
    expect(ddl).not.toMatch(/\bhr_employees\b|\busers\b|\baudit_log\b|\bemployee_task_duration_changes\b/);
  });

  it('keeps the new table private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['employee_task_time_requests'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('the rollback drops the request table alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'task-time-requests-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS employee_task_time_requests;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['employee_task_time_requests']);
    expect(code).not.toMatch(/\b(ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
    expect(code.indexOf('IF NOT confirm THEN')).toBeLessThan(code.indexOf('DROP TABLE'));
  });

  it('is on the setup button after the time allowed, and in the missing-table monitor', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'task-time-requests')).toHaveLength(1);
    expect(names.indexOf('task-time-requests')).toBeGreaterThan(names.indexOf('employee-tasks'));
    expect(names.indexOf('task-time-requests')).toBeGreaterThan(names.indexOf('task-durations'));
    expect(BOOTSTRAP_MODULES.filter((m) => TASK_TIME_REQUEST_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Task requests for more time', table: 'employee_task_time_requests', owner: 'src/lib/task-time-request-schema.ts' },
    ]);
    // It adds no column to an existing table, so the column monitor is unchanged.
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'employee_task_time_requests')).toEqual([]);
  });
});

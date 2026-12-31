// src/lib/task-work-time-schema-sync.test.ts — the time worked on a task: the DDL, its hand-run file and its
// rollback must agree, and the DDL may do nothing but create the one entries table and its three indexes and
// keep that table private.
//
// The bootstrap is off in production, so the live database gets these from "Create module tables" (which runs
// the bootstrap's own text) or from a paste of db/task-work-time.sql. Two copies drift; they are compared byte
// for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  TASK_WORK_TIME_COLUMNS,
  TASK_WORK_TIME_SCHEMA_KEY,
  TASK_WORK_TIME_TABLES,
} from './task-work-time-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function workDdl(): string {
  const m = read(resolve(here, 'task-work-time-schema.ts')).match(/const TASK_WORK_TIME_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find TASK_WORK_TIME_DDL in task-work-time-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'task-work-time.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/task-work-time.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(workDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('time worked schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(workDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'task-work-time.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is one CREATE TABLE and its three indexes, each understood by the setup button, then the block that keeps it private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'index', 'index', 'index', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect([...TASK_WORK_TIME_TABLES]).toEqual(['employee_task_time_entries']);
    expect(TASK_WORK_TIME_SCHEMA_KEY).toBe('task_work_time_v1');
  });

  it('lets a person have at most one running timer, held by a unique index on the running rows alone', () => {
    const s = statements();
    expect(s[1]).toBe('CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_entries_one_running_uq ON employee_task_time_entries (user_id) WHERE ended_at IS NULL');
    expect(s[2]).toBe('CREATE INDEX IF NOT EXISTS employee_task_time_entries_task_idx ON employee_task_time_entries (task_id, started_at DESC)');
    expect(s[3]).toBe('CREATE INDEX IF NOT EXISTS employee_task_time_entries_user_idx ON employee_task_time_entries (user_id, started_at)');
    // The timer's start leaves the end empty and the stop is the one writer that sets it; a hand entry is
    // written with both ends.
    const engine = read(resolve(here, 'employee-tasks.ts'));
    expect(engine).toContain("INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at)\n        SELECT t.id, ${actor}::uuid, 'timer', NOW()");
    expect(engine).toContain("INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at, ended_at, worked_us, note)\n        SELECT t.id, ${actor}::uuid, 'hand',");
    expect(engine.split('SET ended_at = ').length - 1).toBe(1);
  });

  it('creates exactly the columns the module lists: instants and integer microseconds, nothing required but what every entry has', () => {
    const create = statements()[0];
    expect(columnsOf(create, 'employee_task_time_entries')).toEqual([...TASK_WORK_TIME_COLUMNS]);
    expect(create).toContain('task_id UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE');
    expect(create).toContain('user_id UUID NOT NULL,');
    expect(create).toContain('source TEXT NOT NULL,');
    expect(create).toContain('started_at TIMESTAMPTZ NOT NULL,');
    expect(create).toContain('ended_at TIMESTAMPTZ,');
    expect(create).toContain('worked_us BIGINT,');
    expect(create).toContain('recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),');
    // Running is ended_at null and voided is voided_at set: neither has a default, so a new row runs unvoided.
    expect(create).toMatch(/voided_at TIMESTAMPTZ,/);
    expect((create.match(/NOT NULL/g) || []).length).toBe(5);
    expect((create.match(/DEFAULT/g) || []).length).toBe(2);
    expect(create).not.toMatch(/\bCHECK\b/);
  });

  it('touches no table but this one, refers to none but employee_tasks, and drops, deletes or rewrites nothing', () => {
    const ddl = workDdl();
    const body = statements().filter((x) => !/^DO /.test(x));
    for (const x of body) expect((readDdl(x) as any).table).toBe('employee_task_time_entries');
    expect([...ddl.matchAll(/REFERENCES\s+(\w+)/g)].map((m) => m[1])).toEqual(['employee_tasks']);
    expect([...ddl.matchAll(/\bDELETE\b/gi)]).toHaveLength(1);
    expect(ddl.replace('ON DELETE CASCADE', '')).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE|ALTER TABLE employee_tasks)\b/i);
    expect(ddl).not.toMatch(/ALTER\s+COLUMN|SET\s+DEFAULT|SET\s+NOT\s+NULL|ADD\s+CONSTRAINT|ADD\s+COLUMN/i);
    expect(ddl).not.toMatch(/\bhr_employees\b|\busers\b|\baudit_log\b|\bhr_time_logs\b|\bemployee_task_duration_changes\b|\bemployee_task_time_requests\b/);
  });

  it('keeps the new table private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['employee_task_time_entries'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('the rollback drops the entries table alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'task-work-time-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS employee_task_time_entries;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['employee_task_time_entries']);
    expect(code).not.toMatch(/\b(ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
    expect(code.indexOf('IF NOT confirm THEN')).toBeLessThan(code.indexOf('DROP TABLE'));
  });

  it('is on the setup button after the time allowed, and in the missing-table monitor', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'task-work-time')).toHaveLength(1);
    expect(names.indexOf('task-work-time')).toBeGreaterThan(names.indexOf('employee-tasks'));
    expect(names.indexOf('task-work-time')).toBeGreaterThan(names.indexOf('task-durations'));
    expect(BOOTSTRAP_MODULES.filter((m) => TASK_WORK_TIME_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Task time worked', table: 'employee_task_time_entries', owner: 'src/lib/task-work-time-schema.ts' },
    ]);
    // It adds no column to an existing table, so the column monitor is unchanged.
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'employee_task_time_entries')).toEqual([]);
  });
});

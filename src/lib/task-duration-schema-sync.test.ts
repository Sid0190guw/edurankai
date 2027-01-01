// src/lib/task-duration-schema-sync.test.ts — the time allowed's DDL, its hand-run file and its rollback must
// agree, and the DDL may do nothing but add four nullable columns to employee_tasks, create the one record
// table and its index, and keep that table private.
//
// The bootstrap is off in production, so the live database gets these from "Create module tables" (which
// runs the bootstrap's own text) or from a paste of db/task-durations.sql. Two copies drift; they are
// compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  TASK_TIME_CHANGE_COLUMNS,
  TASK_TIME_SCHEMA_KEY,
  TASK_TIME_TABLES,
  TASK_TIME_TASK_COLUMNS,
} from './task-duration-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function timeDdl(): string {
  const m = read(resolve(here, 'task-duration-schema.ts')).match(/const TASK_TIME_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find TASK_TIME_DDL in task-duration-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'task-durations.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/task-durations.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(timeDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('time allowed schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(timeDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'task-durations.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is four added columns, one CREATE TABLE and its index, each understood by the setup button, then the block that keeps it private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['columns', 'columns', 'columns', 'columns', 'table', 'index', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect([...TASK_TIME_TABLES]).toEqual(['employee_task_duration_changes']);
    expect(s[5]).toBe('CREATE INDEX IF NOT EXISTS employee_task_duration_changes_task_idx ON employee_task_duration_changes (task_id, set_at DESC)');
    expect(TASK_TIME_SCHEMA_KEY).toBe('task_time_allowed_v1');
  });

  it('adds exactly the four task columns, nullable, with no default, in integer microseconds', () => {
    const s = statements().slice(0, 4);
    expect(s).toEqual([
      'ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS allocated_us BIGINT',
      'ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_exception TEXT',
      'ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_set_by_user_id UUID',
      'ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_set_at TIMESTAMPTZ',
    ]);
    expect(s.map((x) => x.split(' ')[8])).toEqual([...TASK_TIME_TASK_COLUMNS]);
    for (const x of s) expect(x).not.toMatch(/\b(NOT NULL|DEFAULT)\b/i);
  });

  it('creates exactly the record columns the module lists, and the ones the writers write and the readers read', () => {
    const create = statements()[4];
    expect(columnsOf(create, 'employee_task_duration_changes')).toEqual([...TASK_TIME_CHANGE_COLUMNS]);
    expect(create).toContain('task_id UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE');
    expect(create).toContain('allocated_us BIGINT,');
    expect(create).toContain('set_by_user_id UUID NOT NULL');
    const engine = read(resolve(here, 'employee-tasks.ts'));
    // Every writer names the record's columns in this order: the creators' WITH, setTaskTime(), and the
    // approval of a request for more time (decideTimeRequest()). The first two add the suggestion's columns after
    // them when there is one (the seventh pass; src/lib/task-estimate-schema-sync.test.ts holds those), and add
    // nothing when there is none.
    const head = 'INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at';
    expect(engine.split(head).length - 1).toBe(3);
    expect(engine.split(head + ')').length - 1).toBe(1);
    expect(engine.split(head + '${estimateColumnsSql(estimate)})').length - 1).toBe(2);
    expect(engine.split('INSERT INTO employee_task_duration_changes').length - 1).toBe(3);
    expect(engine).toContain('INSERT INTO employee_tasks (${columns}, allocated_us, duration_exception, duration_set_by_user_id, duration_set_at)');
    // The readiness check names every column it will later depend on.
    expect(engine).toContain('SELECT t.allocated_us, t.duration_exception, t.duration_set_by_user_id, t.duration_set_at,');
    expect(engine).toContain('c.exception_reason, c.change_reason, c.set_by_user_id, c.set_at');
  });

  it('touches no table but these two, refers to none but employee_tasks, and drops, deletes or rewrites nothing', () => {
    const ddl = timeDdl();
    const body = statements().filter((x) => !/^DO /.test(x));
    for (const x of body) {
      const d = readDdl(x);
      expect(['employee_tasks', 'employee_task_duration_changes']).toContain((d as any).table);
    }
    for (const x of body.filter((y) => /^ALTER /.test(y))) {
      expect(x).toMatch(/^ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS \w+ \w+$/);
    }
    expect([...ddl.matchAll(/REFERENCES\s+(\w+)/g)].map((m) => m[1])).toEqual(['employee_tasks']);
    // The one DELETE in the text is the reference's own rule: a change record goes with its task.
    expect([...ddl.matchAll(/\bDELETE\b/gi)]).toHaveLength(1);
    expect(ddl).toContain('REFERENCES employee_tasks(id) ON DELETE CASCADE');
    expect(ddl.replace('ON DELETE CASCADE', '')).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    expect(ddl).not.toMatch(/ALTER\s+COLUMN|SET\s+DEFAULT|SET\s+NOT\s+NULL|ADD\s+CONSTRAINT/i);
    expect(ddl).not.toMatch(/\bhr_employees\b|\busers\b|\baudit_log\b/);
  });

  it('keeps the new table private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['employee_task_duration_changes'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
    expect(block).not.toMatch(/employee_tasks'/);
  });

  it('the rollback drops the record table and the four columns alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'task-durations-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS employee_task_duration_changes;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE', 'COLUMN', 'COLUMN', 'COLUMN', 'COLUMN']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['employee_task_duration_changes']);
    expect([...code.matchAll(/ALTER TABLE (\w+) DROP COLUMN IF EXISTS (\w+)/g)].map((m) => m[1] + '.' + m[2])).toEqual(
      TASK_TIME_TASK_COLUMNS.map((c) => 'employee_tasks.' + c),
    );
    expect(code.indexOf('IF NOT confirm THEN')).toBeLessThan(code.indexOf('DROP TABLE'));
  });

  it('is on the setup button after the entries that create employee_tasks, and in the missing-table and missing-column monitors', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'task-durations')).toHaveLength(1);
    expect(names.indexOf('task-durations')).toBeGreaterThan(names.indexOf('employee-tasks'));
    expect(names.indexOf('task-durations')).toBeGreaterThan(names.indexOf('eims-activity'));
    expect(BOOTSTRAP_MODULES.filter((m) => TASK_TIME_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Task time allowed (record of settings)', table: 'employee_task_duration_changes', owner: 'src/lib/task-duration-schema.ts' },
    ]);
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'employee_tasks')).toEqual([
      { module: 'Task time allowed', table: 'employee_tasks', column: 'allocated_us', owner: 'src/lib/task-duration-schema.ts' },
    ]);
  });
});

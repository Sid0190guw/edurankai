// src/lib/task-estimate-schema-sync.test.ts — a suggested time from finished work: the DDL, its hand-run file and
// its rollback must agree, and the DDL may do nothing but add the seven nullable columns to the record of every
// setting of a time allowed.
//
// The bootstrap is off in production, so the live database gets these from "Create module tables" (which runs the
// bootstrap's own text) or from a paste of db/task-estimates.sql. Two copies drift; they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  TASK_ESTIMATE_COLUMNS,
  TASK_ESTIMATE_SCHEMA_KEY,
  TASK_ESTIMATE_TABLE,
} from './task-estimate-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function estimateDdl(): string {
  const m = read(resolve(here, 'task-estimate-schema.ts')).match(/const TASK_ESTIMATE_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find TASK_ESTIMATE_DDL in task-estimate-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'task-estimates.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/task-estimates.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(estimateDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

describe('suggested time schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(estimateDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'task-estimates.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is seven added columns on the record of settings, each understood by the setup button, and nothing else', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['columns', 'columns', 'columns', 'columns', 'columns', 'columns', 'columns']);
    expect(TASK_ESTIMATE_TABLE).toBe('employee_task_duration_changes');
    expect(TASK_ESTIMATE_SCHEMA_KEY).toBe('task_time_estimates_v1');
    for (const x of s) {
      expect((readDdl(x) as any).table).toBe('employee_task_duration_changes');
      expect(x).toMatch(/^ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS \w+ \w+$/);
    }
  });

  it('adds exactly the columns the module lists, nullable, with no default and no check, in integer microseconds', () => {
    expect(statements()).toEqual([
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_us BIGINT',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_low_us BIGINT',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_high_us BIGINT',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_tasks INTEGER',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_method TEXT',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_department_id TEXT',
      'ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS override_reason TEXT',
    ]);
    expect(statements().map((x) => x.split(' ')[8])).toEqual([...TASK_ESTIMATE_COLUMNS]);
    const ddl = estimateDdl();
    expect(ddl).not.toMatch(/\b(NOT NULL|DEFAULT|CHECK|REFERENCES|UNIQUE|PRIMARY)\b/i);
  });

  it('touches no other table, and drops, deletes or rewrites nothing', () => {
    const ddl = estimateDdl();
    expect(ddl).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|REVOKE|FORCE|CREATE)\b/i);
    expect(ddl).not.toMatch(/ALTER\s+COLUMN|SET\s+DEFAULT|SET\s+NOT\s+NULL|ADD\s+CONSTRAINT|\bDO\s+\$\$/i);
    expect(ddl).not.toMatch(/\bemployee_tasks\b|\bhr_employees\b|\busers\b|\baudit_log\b|\bemployee_task_time_entries\b|\bemployee_task_time_requests\b/);
    // Backticks would end the template literal the DDL is written in.
    expect(ddl).not.toContain('`');
  });

  it('every writer names the columns in the module order, and the one reader that reads them names them all', () => {
    const engine = read(resolve(here, 'employee-tasks.ts'));
    expect(engine).toContain('return sql`, ' + TASK_ESTIMATE_COLUMNS.join(', ') + '`;');
    // The probe in the one statement a suggestion is made from: Postgres resolves every name before it runs.
    expect(engine).toContain('SELECT c.' + TASK_ESTIMATE_COLUMNS.slice(0, 5).join(', c.') + ',\n                  c.'
      + TASK_ESTIMATE_COLUMNS.slice(5).join(', c.') + '\n             FROM employee_task_duration_changes c\n            WHERE false) probe) AS probe,');
    // The record's reader names the five a person reads, and only in its wide form.
    expect(engine).toContain('AS set_by_self${withEstimates\n                 ? sql`,\n               c.suggested_us, c.suggested_low_us, c.suggested_high_us, c.suggestion_tasks, c.override_reason`\n                 : sql``}');
    expect(engine.split('c.override_reason').length - 1).toBe(2);
  });

  it('the rollback drops the seven columns alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'task-estimates-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggested_us;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(TASK_ESTIMATE_COLUMNS.map(() => 'COLUMN'));
    expect([...code.matchAll(/ALTER TABLE (\w+) DROP COLUMN IF EXISTS (\w+);/g)].map((m) => m[1] + '.' + m[2])).toEqual(
      TASK_ESTIMATE_COLUMNS.map((c) => 'employee_task_duration_changes.' + c),
    );
    expect(code).not.toMatch(/\b(DROP TABLE|DELETE|UPDATE|TRUNCATE|INSERT)\b/i);
    expect(code.indexOf('IF NOT confirm THEN')).toBeLessThan(code.indexOf('DROP COLUMN'));
  });

  it('is on the setup button after the record it alters and the entries it reads, and in the missing-column monitor', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'task-estimates')).toHaveLength(1);
    expect(names.indexOf('task-estimates')).toBeGreaterThan(names.indexOf('task-durations'));
    expect(names.indexOf('task-estimates')).toBeGreaterThan(names.indexOf('task-work-time'));
    expect(names.indexOf('task-durations')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('task-work-time')).toBeGreaterThanOrEqual(0);
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'employee_task_duration_changes')).toEqual([
      { module: 'Task time suggestions', table: 'employee_task_duration_changes', column: 'suggested_us', owner: 'src/lib/task-estimate-schema.ts' },
    ]);
    // It creates no table, so the missing-table monitor is unchanged.
    expect(BOOTSTRAP_MODULES.filter((m) => m.owner === 'src/lib/task-estimate-schema.ts')).toEqual([]);
  });
});

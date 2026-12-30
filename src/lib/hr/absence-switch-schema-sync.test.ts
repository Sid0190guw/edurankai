// src/lib/hr/absence-switch-schema-sync.test.ts — the absence switch's DDL, its hand-run file and its
// rollback must agree, and the DDL may create nothing but the switch's three tables, their indexes and
// the block that keeps them private.
//
// The bootstrap is off in production, so the live database gets these tables from "Create module
// tables" (which runs the bootstrap's own text) or from a paste of db/hr-absence-switch.sql. Two copies
// drift; they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { ABSENCE_SWITCH_COLUMNS, ABSENCE_SWITCH_TABLES, ABSENCE_SWITCH_SCHEMA_KEY } from './absence-switch-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function switchDdl(): string {
  const m = read(resolve(here, 'absence-switch-schema.ts')).match(/const ABSENCE_SWITCH_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find ABSENCE_SWITCH_DDL in absence-switch-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'hr-absence-switch.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/hr-absence-switch.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(switchDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, table constraints and a composite primary key left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('absence switch schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(switchDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'hr-absence-switch.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is three CREATE TABLEs and their indexes, each understood by the setup button, then the block that keeps them private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'table', 'index', 'index', 'index', 'table', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    const tables = s.filter((x) => /^CREATE TABLE/.test(x)).map((x) => x.match(/^CREATE TABLE IF NOT EXISTS (\w+) \(/)![1]);
    expect(tables).toEqual([...ABSENCE_SWITCH_TABLES]);
    for (const x of s.filter((y) => /INDEX/.test(y))) expect(x).toMatch(/^CREATE (UNIQUE )?INDEX IF NOT EXISTS \w+ ON hr_absence_switch_offs \(/);
    expect(ABSENCE_SWITCH_SCHEMA_KEY).toBe('hr_absence_switch_v1');
  });

  it('creates exactly the columns the module lists', () => {
    const s = statements();
    for (const t of ABSENCE_SWITCH_TABLES) {
      const stmt = s.find((x) => x.startsWith('CREATE TABLE IF NOT EXISTS ' + t + ' ('))!;
      expect(columnsOf(stmt, t), t).toEqual([...ABSENCE_SWITCH_COLUMNS[t]]);
    }
  });

  it('touches no other table, refers to none, and drops, deletes or rewrites nothing', () => {
    const ddl = switchDdl();
    const creates = statements().filter((x) => !/^DO /.test(x)).join(';\n');
    for (const m of creates.matchAll(/(?:TABLE IF NOT EXISTS|ON)\s+(\w+)/g)) expect(ABSENCE_SWITCH_TABLES).toContain(m[1]);
    expect(ddl).not.toMatch(/\bREFERENCES\b/i);
    expect(creates).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
    expect(ddl).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    // It never reaches the tables it acts on: the sign-in, the sessions and the employee record.
    expect(ddl).not.toMatch(/\busers\b|\bsessions\b|\bhr_employees\b/);
  });

  it('keeps the three tables private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['hr_absence_switch_settings', 'hr_absence_switch_offs', 'hr_absence_switch_warnings'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('holds one row of settings, one open switch-off per record, and one warning per record and day', () => {
    const s = statements();
    expect(s[0]).toContain('CONSTRAINT hr_absence_switch_settings_one_row CHECK (id = 1)');
    expect(s[0]).toContain('switched_on BOOLEAN NOT NULL DEFAULT FALSE');
    expect(s.filter((x) => /^CREATE UNIQUE INDEX/.test(x))).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS hr_absence_switch_one_open_uq ON hr_absence_switch_offs (employee_id) WHERE restored_at IS NULL',
    ]);
    expect(s[5]).toContain('PRIMARY KEY (employee_id, through_day)');
  });

  it('the rollback drops these three tables alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'hr-absence-switch-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS hr_absence_switch_warnings;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE', 'TABLE', 'TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual([
      'hr_absence_switch_warnings', 'hr_absence_switch_offs', 'hr_absence_switch_settings',
    ]);
    // It tells the owner to switch sign-ins back on first: dropping the tables switches nobody back on.
    expect(rb).toContain('SWITCH BACK ON EVERY SIGN-IN THAT IS STILL OFF FIRST');
  });

  it('is on the setup button and in the missing-table monitor', () => {
    expect(BOOTSTRAP_MODULE_LIST.filter((m) => m.name === 'hr-absence-switch')).toHaveLength(1);
    expect(BOOTSTRAP_MODULES.filter((m) => ABSENCE_SWITCH_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Absence switch (setting)', table: 'hr_absence_switch_settings', owner: 'src/lib/hr/absence-switch-schema.ts' },
      { module: 'Absence switch (switch-offs)', table: 'hr_absence_switch_offs', owner: 'src/lib/hr/absence-switch-schema.ts' },
      { module: 'Absence switch (warnings)', table: 'hr_absence_switch_warnings', owner: 'src/lib/hr/absence-switch-schema.ts' },
    ]);
  });
});

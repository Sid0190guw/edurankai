// src/lib/hr/partner-schema-sync.test.ts — the HR partner register's DDL, its hand-run file and its
// rollback must agree, and the DDL may create nothing but hr_partner_assignments and its indexes.
//
// The bootstrap is off in production, so the live database gets this table from "Create module
// tables" (which runs the bootstrap's own text) or from a paste of db/hr-partner-register.sql. Two
// copies drift; they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { HR_PARTNER_COLUMNS, HR_PARTNER_TABLE } from './partner-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function partnerDdl(): string {
  const m = read(resolve(here, 'partner-schema.ts')).match(/const HR_PARTNER_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find HR_PARTNER_DDL in partner-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'hr-partner-register.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/hr-partner-register.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(partnerDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

describe('HR partner register schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(partnerDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'hr-partner-register.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is one CREATE TABLE and three indexes, each understood by the setup button', () => {
    const kinds = statements().map((s) => readDdl(s).kind);
    expect(kinds).toEqual(['table', 'index', 'index', 'index']);
    expect(statements()[0]).toMatch(/^CREATE TABLE IF NOT EXISTS hr_partner_assignments \(/);
    for (const s of statements().slice(1)) expect(s).toMatch(/^CREATE (UNIQUE )?INDEX IF NOT EXISTS \w+ ON hr_partner_assignments /);
  });

  it('creates exactly the columns the module lists', () => {
    const body = statements()[0].replace(/^CREATE TABLE IF NOT EXISTS hr_partner_assignments \(/, '').replace(/\)$/, '');
    const cols = body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => !/^CONSTRAINT\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
    expect(cols).toEqual([...HR_PARTNER_COLUMNS]);
    expect(HR_PARTNER_TABLE).toBe('hr_partner_assignments');
  });

  it('touches no other table, refers to none, and drops, deletes or rewrites nothing', () => {
    const ddl = partnerDdl();
    for (const m of ddl.matchAll(/(?:TABLE IF NOT EXISTS|ON)\s+(\w+)/g)) expect(m[1]).toBe('hr_partner_assignments');
    expect(ddl).not.toMatch(/\bREFERENCES\b/i);
    expect(ddl).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE)\b/i);
    expect(ddl).not.toMatch(/\borg_relationships\b|\bhelpdesk_tickets\b|\bhr_onboarding_journey_items\b/);
  });

  it('allows one open-ended row per scope and role, and only among active rows', () => {
    const uq = statements().filter((s) => /^CREATE UNIQUE INDEX/.test(s));
    expect(uq).toEqual([
      "CREATE UNIQUE INDEX IF NOT EXISTS hr_partner_one_open_uq ON hr_partner_assignments (scope_type, scope_id, role) WHERE status = 'active' AND effective_until IS NULL",
    ]);
  });

  it('refuses a last day before the first, in the table itself', () => {
    expect(statements()[0]).toContain('CONSTRAINT hr_partner_assignments_range CHECK (effective_until IS NULL OR effective_until >= effective_from)');
  });

  it('the rollback drops this table alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'hr-partner-register-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS hr_partner_assignments;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['hr_partner_assignments']);
  });

  it('is on the setup button and in the missing-table monitor', () => {
    expect(BOOTSTRAP_MODULE_LIST.filter((m) => m.name === 'hr-partner-register')).toHaveLength(1);
    expect(BOOTSTRAP_MODULES.filter((m) => m.table === 'hr_partner_assignments')).toEqual([
      { module: 'HR partner register', table: 'hr_partner_assignments', owner: 'src/lib/hr/partner-schema.ts' },
    ]);
  });
});

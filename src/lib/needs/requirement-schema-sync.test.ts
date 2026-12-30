// src/lib/needs/requirement-schema-sync.test.ts — the requirement registry's DDL, its hand-run file and
// its rollback must agree, and the DDL may create nothing but the registry's three tables, their indexes
// and the block that keeps them private (Directive XXIII slice N1).
//
// The bootstrap is off in production, so the live database gets these tables from "Create module
// tables" (which runs the bootstrap's own text) or from a paste of db/requirement-registry.sql. Two
// copies drift; they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { REQUIREMENT_COLUMNS, REQUIREMENT_EVENT_COLUMNS, REQUIREMENT_LINK_COLUMNS, REQUIREMENT_TABLES } from './requirement-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function requirementDdl(): string {
  const m = read(resolve(here, 'requirement-schema.ts')).match(/const REQUIREMENT_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find REQUIREMENT_DDL in requirement-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'requirement-registry.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/requirement-registry.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(requirementDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^CONSTRAINT\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('requirement registry schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(requirementDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'requirement-registry.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is three CREATE TABLEs and their indexes, each understood by the setup button, then the block that keeps them private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'index', 'index', 'index', 'index', 'index', 'index', 'table', 'index', 'table', 'index', 'index', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    const tables = s.filter((x) => /^CREATE TABLE/.test(x)).map((x) => x.match(/^CREATE TABLE IF NOT EXISTS (\w+) \(/)![1]);
    expect(tables).toEqual([...REQUIREMENT_TABLES]);
    for (const x of s.filter((y) => /INDEX/.test(y))) expect(x).toMatch(/^CREATE (UNIQUE )?INDEX IF NOT EXISTS \w+ ON org_requirement(s|_events|_links) \(/);
  });

  it('creates exactly the columns the module lists', () => {
    const s = statements();
    const table = (name: string) => s.find((x) => x.startsWith('CREATE TABLE IF NOT EXISTS ' + name + ' ('))!;
    expect(columnsOf(table('org_requirements'), 'org_requirements')).toEqual([...REQUIREMENT_COLUMNS]);
    expect(columnsOf(table('org_requirement_events'), 'org_requirement_events')).toEqual([...REQUIREMENT_EVENT_COLUMNS]);
    expect(columnsOf(table('org_requirement_links'), 'org_requirement_links')).toEqual([...REQUIREMENT_LINK_COLUMNS]);
  });

  it('touches no other table, refers to none, and drops, deletes or rewrites nothing', () => {
    const ddl = requirementDdl();
    const creates = statements().filter((x) => !/^DO /.test(x)).join(';\n');
    for (const m of creates.matchAll(/(?:TABLE IF NOT EXISTS|ON)\s+(\w+)/g)) expect(REQUIREMENT_TABLES).toContain(m[1]);
    expect(ddl).not.toMatch(/\bREFERENCES\b/i);
    expect(creates).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
    expect(ddl).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    expect(ddl).not.toMatch(/\borg_relationships\b|\bhr_employees\b|\bhelpdesk_tickets\b/);
  });

  it('keeps the three tables private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['org_requirements', 'org_requirement_events', 'org_requirement_links'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    // And the sequence that numbers the requirements, so no number is taken from outside the application.
    expect(block).toContain("seq := pg_get_serial_sequence('org_requirements', 'ref_no');");
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM %I', seq, api_role);");
    // The only statements it runs are those.
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE', 'REVOKE']);
  });

  it('numbers each requirement once, each history row once, and holds a record on one requirement at a time', () => {
    const uq = statements().filter((s) => /^CREATE UNIQUE INDEX/.test(s));
    expect(uq).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS org_requirements_ref_uq ON org_requirements (ref_no)',
      'CREATE UNIQUE INDEX IF NOT EXISTS org_requirement_events_seq_uq ON org_requirement_events (requirement_id, seq)',
      "CREATE UNIQUE INDEX IF NOT EXISTS org_requirement_links_one_uq ON org_requirement_links (link_kind, link_id) WHERE status = 'active'",
    ]);
  });

  it('keeps XXIII-20 in the table itself: an active requirement has somebody accountable and a review date, a closed one its outcome', () => {
    const t = statements()[0];
    expect(t).toContain("CONSTRAINT org_requirements_active_ck CHECK (status IN ('rejected', 'closed') OR (accountable_employee_id IS NOT NULL AND next_review_on IS NOT NULL))");
    expect(t).toContain("CONSTRAINT org_requirements_closed_ck CHECK (status <> 'closed' OR (outcome_kind IS NOT NULL AND outcome IS NOT NULL))");
    expect(t).toContain('CONSTRAINT org_requirements_amounts_ck CHECK (');
    // The settled states the CHECK names are the rule file's.
    expect(t).toContain("DEFAULT 'proposed'");
  });

  it('the rollback drops these three tables alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'requirement-registry-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS org_requirement_links;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE', 'TABLE', 'TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['org_requirement_links', 'org_requirement_events', 'org_requirements']);
  });

  it('is on the setup button and in the missing-table monitor', () => {
    expect(BOOTSTRAP_MODULE_LIST.filter((m) => m.name === 'requirement-registry')).toHaveLength(1);
    expect(BOOTSTRAP_MODULES.filter((m) => REQUIREMENT_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Requirement registry', table: 'org_requirements', owner: 'src/lib/needs/requirement-schema.ts' },
      { module: 'Requirement history', table: 'org_requirement_events', owner: 'src/lib/needs/requirement-schema.ts' },
      { module: 'Requirement links', table: 'org_requirement_links', owner: 'src/lib/needs/requirement-schema.ts' },
    ]);
  });
});

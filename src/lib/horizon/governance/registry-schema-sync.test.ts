// src/lib/horizon/governance/registry-schema-sync.test.ts — the decision registry's DDL, the hand-run
// file and the rollback must agree, and the DDL may touch nothing but hgov_decision_log.
//
// The same reasoning as ./schema-sync.test.ts: the bootstrap is off in production, so the live
// database gets these columns from "Create module tables" (which runs the bootstrap's own text) or
// from a paste of db/decision-registry.sql. Two copies drift; they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { DECISION_REGISTRY_COLUMNS } from './schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function registryDdl(): string {
  const m = read(resolve(here, 'schema.ts')).match(/const REGISTRY_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find REGISTRY_DDL in schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'decision-registry.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/decision-registry.sql');
  return parts[1].replace(/;\s*$/, '');
}

const statements = (): string[] => splitStatements(registryDdl()).map((s) => s.replace(/\s+/g, ' ').trim());

describe('decision registry schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(registryDdl());
  });

  it('adds exactly the columns the module lists, each one addable to a table that holds rows', () => {
    const adds = statements().map(readDdl).filter((d) => d.kind === 'columns');
    expect(adds).toHaveLength(1);
    const cols = (adds[0] as any).columns as { name: string; add: string }[];
    expect(cols.map((c) => c.name).sort()).toEqual([...DECISION_REGISTRY_COLUMNS].sort());
    // Nullable, or NOT NULL only together with a constant default: nothing that rewrites a row.
    for (const c of cols) expect(c.add, c.name).not.toBe('');
    expect((adds[0] as any).table).toBe('hgov_decision_log');
  });

  it('alters, indexes and guards hgov_decision_log and nothing else', () => {
    const ddl = registryDdl();
    for (const m of ddl.matchAll(/ALTER TABLE\s+(\w+)/g)) expect(m[1]).toBe('hgov_decision_log');
    for (const m of ddl.matchAll(/INDEX IF NOT EXISTS\s+\w+\s+ON\s+(\w+)/g)) expect(m[1]).toBe('hgov_decision_log');
    for (const m of ddl.matchAll(/BEFORE (?:UPDATE OR DELETE|TRUNCATE) ON\s+(\w+)/g)) expect(m[1]).toBe('hgov_decision_log');
    expect(ddl).not.toMatch(/CREATE TABLE/i);
    expect(ddl).not.toMatch(/\bhzn_/);
  });

  it('drops, deletes, truncates and retypes nothing; the one relaxed rule is agreed_with_system', () => {
    // The one TRUNCATE is the trigger that refuses it (its name and its event), and the comments that
    // say so; those are taken out before looking.
    const ddl = registryDdl().toUpperCase()
      .replace(/^\s*--.*$/gm, '')
      .replace(/BEFORE TRUNCATE ON HGOV_DECISION_LOG/g, '')
      .replace(/HGOV_DECISION_LOG_NO_TRUNCATE/g, '');
    expect(ddl).not.toMatch(/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER|FUNCTION|CONSTRAINT)/);
    expect(ddl).not.toMatch(/DELETE\s+FROM|TRUNCATE|RENAME|\bTYPE\s+\w+\s*;/);
    const relaxed = statements().filter((s) => /DROP NOT NULL/i.test(s));
    expect(relaxed).toEqual(['ALTER TABLE hgov_decision_log ALTER COLUMN agreed_with_system DROP NOT NULL']);
  });

  it('every unique index is partial, so the rows the older writer made never collide', () => {
    const uniques = statements().filter((s) => /^CREATE UNIQUE INDEX/i.test(s));
    expect(uniques).toHaveLength(3);
    for (const u of uniques) expect(u).toMatch(/ WHERE \w+ IS NOT NULL$/);
  });

  it('the guard refuses UPDATE, DELETE and TRUNCATE, and lets through only an anonymisation of subject_id under the flag', () => {
    const fn = statements().find((s) => /^CREATE OR REPLACE FUNCTION hgov_decision_log_guard\(\)/.test(s));
    expect(fn).toBeTruthy();
    expect(fn).toContain("current_setting('hgov.anonymise', true)");
    expect(fn).toContain("NEW.subject_id = 'anonymised'");
    expect(fn).toContain("(to_jsonb(NEW) - 'subject_id') = (to_jsonb(OLD) - 'subject_id')");
    expect(fn).toContain('RAISE EXCEPTION');
    // A DELETE never returns OLD, so it is never let through.
    expect(fn).not.toMatch(/RETURN OLD/);
    const trg = statements().find((s) => /^DO \$hgov_decision_log_trigger\$/.test(s));
    expect(trg).toMatch(/CREATE TRIGGER hgov_decision_log_no_change BEFORE UPDATE OR DELETE ON hgov_decision_log FOR EACH ROW EXECUTE FUNCTION hgov_decision_log_guard\(\)/);
    expect(trg).toMatch(/CREATE TRIGGER hgov_decision_log_no_truncate BEFORE TRUNCATE ON hgov_decision_log FOR EACH STATEMENT EXECUTE FUNCTION hgov_decision_log_guard\(\)/);
    // NEW and OLD are read only inside the UPDATE branch: a TRUNCATE trigger has no row.
    expect(fn).toMatch(/IF TG_OP = 'UPDATE' THEN IF COALESCE/);
    // Each trigger is looked for on this table, not by name alone.
    expect(trg!.match(/tgrelid = 'hgov_decision_log'::regclass/g)).toHaveLength(2);
  });

  it('the rollback removes exactly what the DDL adds, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'decision-registry-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;/);
    expect(rb).toMatch(/WHERE decision_key IS NOT NULL[\s\S]*RAISE EXCEPTION/);
    const dropped = [...rb.matchAll(/DROP COLUMN IF EXISTS (\w+)/g)].map((m) => m[1]).sort();
    expect(dropped).toEqual([...DECISION_REGISTRY_COLUMNS].sort());
    const ddlIndexes = [...registryDdl().matchAll(/INDEX IF NOT EXISTS (\w+)/g)].map((m) => m[1]).sort();
    const rbIndexes = [...rb.matchAll(/DROP INDEX IF EXISTS (\w+)/g)].map((m) => m[1]).sort();
    expect(rbIndexes).toEqual(ddlIndexes);
    expect(rb).toContain('DROP TRIGGER IF EXISTS hgov_decision_log_no_change ON hgov_decision_log;');
    expect(rb).toContain('DROP TRIGGER IF EXISTS hgov_decision_log_no_truncate ON hgov_decision_log;');
    expect(rb).toContain('DROP FUNCTION IF EXISTS hgov_decision_log_guard();');
    expect(rb).toContain('ALTER COLUMN agreed_with_system SET NOT NULL');
  });
});

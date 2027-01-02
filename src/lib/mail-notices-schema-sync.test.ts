// src/lib/mail-notices-schema-sync.test.ts — the DDL of notices to personal addresses, its hand-run file and its
// rollback must agree, and the DDL may create nothing but its one table, its indexes, the one column it adds to the
// copies' settings, and the block that keeps the table private.
//
// The bootstrap is off in production, so the live database gets these from "Create module tables" (which runs the
// bootstrap's own text) or from a paste of db/mail-personal-notices.sql. Two copies drift; they are compared byte
// for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { MAIL_NOTICES_ADDED_COLUMN, MAIL_NOTICES_COLUMNS, MAIL_NOTICES_SCHEMA_KEY, MAIL_NOTICES_TABLES } from './mail-notices-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function noticesDdl(): string {
  const m = read(resolve(here, 'mail-notices-schema.ts')).match(/const MAIL_NOTICES_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find MAIL_NOTICES_DDL in mail-notices-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'mail-personal-notices.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/mail-personal-notices.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(noticesDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The one ALTER: from when notices go, on the copies' own settings row. */
const ADDED = 'ALTER TABLE mail_personal_copy_settings ADD COLUMN IF NOT EXISTS notices_from TIMESTAMPTZ';

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('schema of notices to personal addresses', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(noticesDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'mail-personal-notices.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is one CREATE TABLE, five indexes and the added column, each understood by the setup button, then the block that keeps the table private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'index', 'index', 'index', 'index', 'index', 'columns', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect([...MAIL_NOTICES_TABLES]).toEqual(['mail_personal_notices']);
    expect(s.slice(1, 6)).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS mail_personal_notices_one_uq ON mail_personal_notices (notification_id)',
      'CREATE INDEX IF NOT EXISTS mail_personal_notices_due_idx ON mail_personal_notices (status, next_attempt_at)',
      'CREATE INDEX IF NOT EXISTS mail_personal_notices_sent_idx ON mail_personal_notices (sent_at DESC)',
      'CREATE INDEX IF NOT EXISTS mail_personal_notices_person_idx ON mail_personal_notices (user_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS mail_personal_notices_when_idx ON mail_personal_notices (created_at DESC)',
    ]);
    expect(MAIL_NOTICES_SCHEMA_KEY).toBe('mail_personal_notices_v1');
  });

  it('creates exactly the columns the module lists', () => {
    const table = statements().find((x) => x.startsWith('CREATE TABLE IF NOT EXISTS mail_personal_notices ('));
    expect(table).toBeTruthy();
    expect(columnsOf(String(table), 'mail_personal_notices')).toEqual([...MAIL_NOTICES_COLUMNS]);
  });

  it('the added column is one nullable timestamp, added where it is missing, and the setup button reads it as one column to add', () => {
    expect(MAIL_NOTICES_ADDED_COLUMN).toEqual({ table: 'mail_personal_copy_settings', column: 'notices_from' });
    expect(statements().filter((x) => /^ALTER\b/.test(x))).toEqual([ADDED]);
    expect(readDdl(ADDED)).toEqual({ kind: 'columns', table: 'mail_personal_copy_settings', columns: [{ name: 'notices_from', add: 'TIMESTAMPTZ' }] });
    // And watched, so /api/health says when a database has the copies' settings without it.
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'mail_personal_copy_settings')).toEqual([
      { module: 'Mail notices: since when', table: 'mail_personal_copy_settings', column: 'notices_from', owner: 'src/lib/mail-notices-schema.ts' },
    ]);
  });

  it('claiming a notice is atomic because a notice has one row at most', () => {
    const engine = read(resolve(here, 'mail-notices.ts'));
    expect(engine).toContain('ON CONFLICT (notification_id) DO NOTHING');
  });

  it('stores no notice and no address: no column for a title, a text, a kind of notice or where it went', () => {
    expect(MAIL_NOTICES_COLUMNS.filter((c) => /title|body|html|text|snippet|address|email|type|url|link/.test(c))).toEqual([]);
    // `kind` is the form it went in, whole or notice only, never the kind of notice.
    expect(MAIL_NOTICES_COLUMNS).toContain('kind');
  });

  it('refers to users alone, removing its rows with them, and drops, deletes or rewrites nothing', () => {
    const ddl = noticesDdl();
    const creates = statements().filter((x) => !/^DO /.test(x)).join(';\n');
    for (const m of creates.matchAll(/(?:TABLE IF NOT EXISTS|INDEX IF NOT EXISTS \w+ ON)\s+(\w+)/g)) expect(MAIL_NOTICES_TABLES).toContain(m[1]);
    expect([...ddl.matchAll(/REFERENCES\s+(\w+)/g)].map((m) => m[1])).toEqual(['users']);
    expect([...ddl.matchAll(/REFERENCES\s+\w+\(id\)\s+ON DELETE (\w+)/g)].map((m) => m[1])).toEqual(['CASCADE']);
    // No reference to the notices themselves: a deletion in the bell never waits on this table.
    expect(ddl).not.toMatch(/REFERENCES\s+notifications/);
    const withoutCascades = (x: string): string => x.replace(/ON DELETE CASCADE/g, '');
    expect(creates.split(ADDED)).toHaveLength(2);
    expect(withoutCascades(creates.split(ADDED).join(''))).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
    expect(withoutCascades(ddl)).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    expect(ddl).not.toMatch(/\bmail_personal_destinations\b|\bmail_personal_copies\b|\bnotifications\b/);
    // Backticks would end the template literal the DDL is written in.
    expect(ddl).not.toContain('`');
  });

  it('keeps the table private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['mail_personal_notices'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('the rollback drops the table and the column alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'mail-personal-notices-rollback.sql'));
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    // Shipped unarmed: the guard itself is FALSE, not only the comment that names it.
    expect(code).toContain('  confirm boolean := FALSE;');
    expect(code).not.toMatch(/^\s*confirm\s+boolean\s*:=\s*TRUE/im);
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS mail_personal_notices;/);
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE', 'COLUMN']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['mail_personal_notices']);
    expect(code).toContain('ALTER TABLE IF EXISTS mail_personal_copy_settings DROP COLUMN IF EXISTS notices_from;');
    expect(code).not.toMatch(/\b(DELETE|UPDATE|TRUNCATE|INSERT)\b/i);
    expect(code.indexOf('IF NOT confirm THEN')).toBeLessThan(code.indexOf('DROP TABLE'));
  });

  it('is on the setup button after the copies whose settings it adds to, and in the missing-table monitor', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'mail-personal-notices')).toHaveLength(1);
    expect(names.indexOf('mail-personal-copies')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('mail-personal-notices')).toBeGreaterThan(names.indexOf('mail-personal-copies'));
    expect(BOOTSTRAP_MODULES.filter((m) => MAIL_NOTICES_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Mail notices (record of notices)', table: 'mail_personal_notices', owner: 'src/lib/mail-notices-schema.ts' },
    ]);
  });
});

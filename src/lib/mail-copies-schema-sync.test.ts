// src/lib/mail-copies-schema-sync.test.ts — the DDL of copies to personal addresses, its hand-run file and its
// rollback must agree, and the DDL may create nothing but its three tables, their indexes, the one column added
// after them, and the block that keeps them private.
//
// The bootstrap is off in production, so the live database gets these tables from "Create module tables" (which
// runs the bootstrap's own text) or from a paste of db/mail-personal-copies.sql. Two copies drift; they are
// compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { MAIL_COPIES_ADDED_COLUMN, MAIL_COPIES_COLUMNS, MAIL_COPIES_TABLES, MAIL_COPIES_SCHEMA_KEY } from './mail-copies-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_COLUMNS, BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function copiesDdl(): string {
  const m = read(resolve(here, 'mail-copies-schema.ts')).match(/const MAIL_COPIES_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find MAIL_COPIES_DDL in mail-copies-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'mail-personal-copies.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/mail-personal-copies.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(copiesDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The one ALTER: the column that came after the tables, for a database where they were made before it. */
const ADDED = 'ALTER TABLE mail_personal_destinations ADD COLUMN IF NOT EXISTS none_declared_at TIMESTAMPTZ';

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

const tableStatement = (table: string): string => {
  const s = statements().find((x) => x.startsWith('CREATE TABLE IF NOT EXISTS ' + table + ' ('));
  if (!s) throw new Error('no CREATE TABLE for ' + table);
  return s;
};

describe('schema of copies to personal addresses', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(copiesDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'mail-personal-copies.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is three CREATE TABLEs, the later column and four indexes, each understood by the setup button, then the block that keeps them private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'columns', 'table', 'index', 'index', 'index', 'index', 'table', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect([...MAIL_COPIES_TABLES]).toEqual(['mail_personal_destinations', 'mail_personal_copies', 'mail_personal_copy_settings']);
    expect(s[1]).toBe(ADDED);
    expect(s[3]).toBe('CREATE UNIQUE INDEX IF NOT EXISTS mail_personal_copies_one_uq ON mail_personal_copies (user_id, message_id)');
    expect(s[4]).toBe('CREATE INDEX IF NOT EXISTS mail_personal_copies_due_idx ON mail_personal_copies (status, next_attempt_at)');
    expect(s[5]).toBe('CREATE INDEX IF NOT EXISTS mail_personal_copies_sent_idx ON mail_personal_copies (sent_at DESC)');
    expect(s[6]).toBe('CREATE INDEX IF NOT EXISTS mail_personal_copies_when_idx ON mail_personal_copies (created_at DESC)');
    expect(MAIL_COPIES_SCHEMA_KEY).toBe('mail_personal_copies_v1');
  });

  it('the later column is added where it is missing, nullable, last, and by the CREATE TABLE as well', () => {
    expect(MAIL_COPIES_ADDED_COLUMN).toEqual({ table: 'mail_personal_destinations', column: 'none_declared_at' });
    expect(statements().filter((x) => /^ALTER\b/.test(x))).toEqual([ADDED]);
    // The setup button reads it as one column to add, which it can add to a table holding rows.
    expect(readDdl(ADDED)).toEqual({ kind: 'columns', table: 'mail_personal_destinations', columns: [{ name: 'none_declared_at', add: 'TIMESTAMPTZ' }] });
    // Last in the CREATE TABLE and in the module's list, so a table made either way has its columns in one order.
    const cols = MAIL_COPIES_COLUMNS.mail_personal_destinations;
    expect(cols[cols.length - 1]).toBe('none_declared_at');
    expect(columnsOf(tableStatement('mail_personal_destinations'), 'mail_personal_destinations').slice(-1)).toEqual(['none_declared_at']);
    const created = readDdl(tableStatement('mail_personal_destinations'));
    expect(created.kind === 'table' ? created.columns.find((c) => c.name === 'none_declared_at') : null).toEqual({ name: 'none_declared_at', add: 'TIMESTAMPTZ' });
    // And watched, so /api/health says when a database has the table without it.
    expect(BOOTSTRAP_COLUMNS.filter((c) => c.table === 'mail_personal_destinations')).toEqual([
      { module: 'Mail copies: no personal address', table: 'mail_personal_destinations', column: 'none_declared_at', owner: 'src/lib/mail-copies-schema.ts' },
    ]);
  });

  it('creates exactly the columns the module lists', () => {
    for (const t of MAIL_COPIES_TABLES) expect(columnsOf(tableStatement(t), t), t).toEqual([...MAIL_COPIES_COLUMNS[t]]);
  });

  it('claiming a copy is atomic because a person and a message have one row at most', () => {
    expect(statements()).toContain('CREATE UNIQUE INDEX IF NOT EXISTS mail_personal_copies_one_uq ON mail_personal_copies (user_id, message_id)');
    const engine = read(resolve(here, 'mail-copies.ts'));
    expect(engine).toContain('ON CONFLICT (user_id, message_id) DO NOTHING');
    expect(engine).toContain('ON CONFLICT (user_id) DO UPDATE SET');
  });

  it('stores no message: no column for a subject, a body, a snippet or an attachment, and the code only as a salted hash', () => {
    for (const t of MAIL_COPIES_TABLES) {
      expect(MAIL_COPIES_COLUMNS[t].filter((c) => /subject|body|html|text|snippet|attach/.test(c)), t).toEqual([]);
    }
    const d = MAIL_COPIES_COLUMNS.mail_personal_destinations;
    expect(d).toContain('code_hash');
    expect(d).toContain('code_salt');
    expect(d.filter((c) => c === 'code')).toEqual([]);
  });

  it('refers to users and mail_messages alone, removing its rows with them, and drops, deletes or rewrites nothing', () => {
    const ddl = copiesDdl();
    const creates = statements().filter((x) => !/^DO /.test(x)).join(';\n');
    for (const m of creates.matchAll(/(?:TABLE IF NOT EXISTS|INDEX IF NOT EXISTS \w+ ON)\s+(\w+)/g)) expect(MAIL_COPIES_TABLES).toContain(m[1]);
    expect([...ddl.matchAll(/REFERENCES\s+(\w+)/g)].map((m) => m[1])).toEqual(['users', 'users', 'mail_messages']);
    expect([...ddl.matchAll(/REFERENCES\s+\w+\(id\)\s+ON DELETE (\w+)/g)].map((m) => m[1])).toEqual(['CASCADE', 'CASCADE', 'CASCADE']);
    // The references' own ON DELETE CASCADE, checked just above, is the one DELETE allowed.
    const withoutCascades = (x: string): string => x.replace(/ON DELETE CASCADE/g, '');
    // The one ALTER, checked just above, is the one allowed: it adds a column and changes nothing else.
    expect(creates.split(ADDED)).toHaveLength(2);
    expect(withoutCascades(creates.split(ADDED).join(''))).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
    expect(withoutCascades(ddl)).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    expect(ddl).not.toMatch(/\bmail_box\b|\bmail_recipients\b|\bemail_logs\b/);
  });

  it('keeps the three tables private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['mail_personal_destinations', 'mail_personal_copies', 'mail_personal_copy_settings'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('the rollback drops these three tables alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'mail-personal-copies-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS mail_personal_copies;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE', 'TABLE', 'TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1]).sort()).toEqual([...MAIL_COPIES_TABLES].sort());
  });

  it('is on the setup button after the mail tables it refers to, and in the missing-table monitor', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n) => n === 'mail-personal-copies')).toHaveLength(1);
    const mailAt = names.indexOf('mail');
    expect(mailAt).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('mail-personal-copies')).toBeGreaterThan(mailAt);
    expect(BOOTSTRAP_MODULES.filter((m) => MAIL_COPIES_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Mail copies (personal addresses)', table: 'mail_personal_destinations', owner: 'src/lib/mail-copies-schema.ts' },
      { module: 'Mail copies (record of copies)', table: 'mail_personal_copies', owner: 'src/lib/mail-copies-schema.ts' },
      { module: 'Mail copies (settings)', table: 'mail_personal_copy_settings', owner: 'src/lib/mail-copies-schema.ts' },
    ]);
  });
});

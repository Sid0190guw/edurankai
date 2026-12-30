// src/lib/mail-log-schema-sync.test.ts — the mail log's DDL, its hand-run file and its rollback must agree,
// and the DDL may create nothing but the one table, its indexes and the block that keeps it private.
//
// The bootstrap is off in production, so the live database gets this table from "Create module tables"
// (which runs the bootstrap's own text) or from a paste of db/mail-inbound-unrouted.sql. Two copies drift;
// they are compared byte for byte.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { MAIL_UNROUTED_COLUMNS, MAIL_UNROUTED_TABLES, MAIL_UNROUTED_SCHEMA_KEY } from './mail-log-schema';
import { readDdl, splitStatements } from '@/lib/ddl-statements';
import { BOOTSTRAP_MODULE_LIST } from '@/lib/bootstrap-modules';
import { BOOTSTRAP_MODULES } from '@/lib/observability-health';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function unroutedDdl(): string {
  const m = read(resolve(here, 'mail-log-schema.ts')).match(/const MAIL_UNROUTED_DDL = `\n([\s\S]*?)\n`;\n/);
  if (!m) throw new Error('could not find MAIL_UNROUTED_DDL in mail-log-schema.ts');
  return m[1];
}

const SENTINEL = '-- >>> BEGIN GENERATED DDL <<<\n';

function sqlFileDdl(): string {
  const parts = read(resolve(repoRoot, 'db', 'mail-inbound-unrouted.sql')).split(SENTINEL);
  if (parts.length !== 2) throw new Error('the generated-DDL sentinel is missing from db/mail-inbound-unrouted.sql');
  return parts[1].trimEnd();
}

const statements = (): string[] => splitStatements(unroutedDdl()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** The column names of one CREATE TABLE, table constraints left out. */
function columnsOf(statement: string, table: string): string[] {
  const body = statement.replace(new RegExp('^CREATE TABLE IF NOT EXISTS ' + table + ' \\('), '').replace(/\)$/, '');
  return body.split(/,(?![^(]*\))/).map((c) => c.trim()).filter((c) => c && !/^(CONSTRAINT|PRIMARY KEY)\b/i.test(c)).map((c) => c.split(/\s+/)[0]);
}

describe('mail log schema', () => {
  it('the hand-run SQL file matches the bootstrap DDL exactly', () => {
    expect(sqlFileDdl()).toBe(unroutedDdl());
  });

  it('the hand-run file says nothing above the generated block but comments', () => {
    const head = read(resolve(repoRoot, 'db', 'mail-inbound-unrouted.sql')).split(SENTINEL)[0];
    for (const line of head.split('\n')) {
      if (line.trim() === '') continue;
      expect(line.startsWith('--'), line).toBe(true);
    }
  });

  it('is one CREATE TABLE and its two indexes, each understood by the setup button, then the block that keeps it private', () => {
    const s = statements();
    expect(s.map((x) => readDdl(x).kind)).toEqual(['table', 'index', 'index', 'other']);
    expect(s[s.length - 1]).toMatch(/^DO \$\$/);
    expect(s[0]).toMatch(/^CREATE TABLE IF NOT EXISTS mail_inbound_unrouted \(/);
    expect([...MAIL_UNROUTED_TABLES]).toEqual(['mail_inbound_unrouted']);
    expect(s[1]).toBe('CREATE UNIQUE INDEX IF NOT EXISTS mail_inbound_unrouted_msg_uq ON mail_inbound_unrouted (rfc_message_id)');
    expect(s[2]).toBe('CREATE INDEX IF NOT EXISTS mail_inbound_unrouted_when_idx ON mail_inbound_unrouted (arrived_at DESC)');
    expect(MAIL_UNROUTED_SCHEMA_KEY).toBe('mail_inbound_unrouted_v1');
  });

  it('creates exactly the columns the module lists, and the ones the recorder writes and the page reads', () => {
    const cols = columnsOf(statements()[0], 'mail_inbound_unrouted');
    expect(cols).toEqual([...MAIL_UNROUTED_COLUMNS]);
    const recorder = read(resolve(here, 'mail-unrouted.ts'));
    expect(recorder).toContain('INSERT INTO mail_inbound_unrouted (door, from_email, addresses, delivered, subject, rfc_message_id)');
    const reader = read(resolve(here, 'mail-log.ts'));
    expect(reader).toContain('u.arrived_at, u.door, u.from_email, u.addresses, u.delivered, u.subject');
  });

  it('stores no body: the table has no column for what a message says', () => {
    expect(MAIL_UNROUTED_COLUMNS.filter((c) => /body|html|text|snippet|attach/.test(c))).toEqual([]);
  });

  it('touches no other table, refers to none, and drops, deletes or rewrites nothing', () => {
    const ddl = unroutedDdl();
    const creates = statements().filter((x) => !/^DO /.test(x)).join(';\n');
    for (const m of creates.matchAll(/(?:TABLE IF NOT EXISTS|ON)\s+(\w+)/g)) expect(MAIL_UNROUTED_TABLES).toContain(m[1]);
    expect(ddl).not.toMatch(/\bREFERENCES\b/i);
    expect(creates).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
    expect(ddl).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|INSERT|UPDATE|GRANT|FORCE)\b/i);
    expect(ddl).not.toMatch(/\bmail_messages\b|\bmail_recipients\b|\bemail_logs\b|\busers\b/);
  });

  it('keeps the table private: row security on where it is off, every privilege taken from the two API roles, nothing else', () => {
    const s = statements();
    const block = s[s.length - 1];
    expect(s.filter((x) => /^DO /.test(x))).toHaveLength(1);
    expect(block).toContain("FOREACH t IN ARRAY ARRAY['mail_inbound_unrouted'] LOOP");
    expect(block).toContain("RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;");
    expect(block).toContain('IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN');
    expect(block).toContain("EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);");
    expect(block).toContain("FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP");
    expect(block).toContain('IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN');
    expect(block).toContain("EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);");
    expect([...block.matchAll(/EXECUTE\s+format\('(\w+)/g)].map((m) => m[1])).toEqual(['ALTER', 'REVOKE']);
  });

  it('the rollback drops this one table alone, and only behind its guard', () => {
    const rb = read(resolve(repoRoot, 'db', 'mail-inbound-unrouted-rollback.sql'));
    expect(rb).toContain('confirm boolean := FALSE;');
    expect(rb).toMatch(/IF NOT confirm THEN[\s\S]*?RETURN;[\s\S]*?END IF;[\s\S]*?DROP TABLE IF EXISTS mail_inbound_unrouted;/);
    const code = rb.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect([...code.matchAll(/DROP\s+(\w+)/g)].map((m) => m[1])).toEqual(['TABLE']);
    expect([...code.matchAll(/DROP TABLE IF EXISTS (\w+)/g)].map((m) => m[1])).toEqual(['mail_inbound_unrouted']);
  });

  it('is on the setup button and in the missing-table monitor', () => {
    expect(BOOTSTRAP_MODULE_LIST.filter((m) => m.name === 'mail-inbound-unrouted')).toHaveLength(1);
    expect(BOOTSTRAP_MODULES.filter((m) => MAIL_UNROUTED_TABLES.indexOf(m.table) >= 0)).toEqual([
      { module: 'Mail log (arrivals that reached nobody)', table: 'mail_inbound_unrouted', owner: 'src/lib/mail-log-schema.ts' },
    ]);
  });
});

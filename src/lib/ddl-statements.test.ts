// src/lib/ddl-statements.test.ts — reading a module's own DDL well enough to know what it asks for.
//
// The button on /admin/setup sends only the statements this says still have something to do, so a
// misreading in the "nothing to do" direction would leave a table missing while the button reported
// it handled. Each case below is a shape the modules really send; the whole set of statements they
// send is read in src/lib/bootstrap-modules.test.ts.
import { describe, expect, it } from 'vitest';
import { quoteName, readDdl, splitStatements } from './ddl-statements';

describe('splitStatements', () => {
  it('splits on semicolons at the top level only', () => {
    expect(splitStatements('CREATE TABLE a (id int); CREATE INDEX IF NOT EXISTS a_i ON a (id);')).toEqual([
      'CREATE TABLE a (id int)',
      'CREATE INDEX IF NOT EXISTS a_i ON a (id)',
    ]);
  });

  it('leaves semicolons inside quotes, dollar-quoted bodies and brackets alone', () => {
    const text = `CREATE TABLE a (note TEXT DEFAULT 'x;y');
      CREATE OR REPLACE FUNCTION f() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'no'; END; $fn$ LANGUAGE plpgsql;
      DO $$ BEGIN PERFORM 1; END $$`;
    const parts = splitStatements(text);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("CREATE TABLE a (note TEXT DEFAULT 'x;y')");
    expect(parts[1]).toContain("RAISE EXCEPTION 'no'; END; $fn$");
    expect(parts[2]).toBe('DO $$ BEGIN PERFORM 1; END $$');
  });

  it('drops comments, including a semicolon inside one', () => {
    expect(splitStatements('-- one; two\nCREATE TABLE a (id int) /* x; y */;')).toEqual(['CREATE TABLE a (id int)']);
  });

  it('reads nothing out of nothing', () => {
    expect(splitStatements('')).toEqual([]);
    expect(splitStatements('  ;  ; ')).toEqual([]);
  });
});

describe('readDdl: CREATE TABLE IF NOT EXISTS', () => {
  it('names the table and every column, skipping table constraints', () => {
    const d = readDdl(`CREATE TABLE IF NOT EXISTS edu_board_assessments (
      session_id TEXT NOT NULL, assessment_id UUID NOT NULL, generated_from BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (session_id, assessment_id))`);
    expect(d.kind).toBe('table');
    if (d.kind !== 'table') return;
    expect(d.table).toBe('edu_board_assessments');
    expect(d.columns.map((c) => c.name)).toEqual(['session_id', 'assessment_id', 'generated_from', 'created_at']);
  });

  it('skips CONSTRAINT, UNIQUE, CHECK, FOREIGN KEY, EXCLUDE and LIKE entries', () => {
    const d = readDdl(`CREATE TABLE IF NOT EXISTS t (
      a INT, b INT,
      CONSTRAINT t_ab UNIQUE (a, b),
      UNIQUE (b),
      CHECK (a > 0),
      FOREIGN KEY (a) REFERENCES other(id),
      EXCLUDE USING gist (a WITH =),
      LIKE base INCLUDING ALL)`);
    expect(d.kind === 'table' && d.columns.map((c) => c.name)).toEqual(['a', 'b']);
  });

  it('reads public. and quoted names the way Postgres stores them', () => {
    const a = readDdl('CREATE TABLE IF NOT EXISTS public.Mixed (id INT)');
    expect(a.kind === 'table' && a.table).toBe('mixed');
    const b = readDdl('CREATE TABLE IF NOT EXISTS "Quoted" ("Col" INT)');
    expect(b.kind === 'table' && b.table).toBe('Quoted');
    expect(b.kind === 'table' && b.columns[0].name).toBe('Col');
  });

  it('reads a partition with no column list as a table with no columns to add', () => {
    const d = readDdl("CREATE TABLE IF NOT EXISTS mp_event_stream_202612 PARTITION OF mp_event_stream FOR VALUES FROM ('2026-12-01') TO ('2027-01-01')");
    expect(d).toEqual({ kind: 'table', table: 'mp_event_stream_202612', columns: [] });
  });

  it('calls anything outside the public schema, or without IF NOT EXISTS, other', () => {
    expect(readDdl('CREATE TABLE IF NOT EXISTS auth.users (id UUID)').kind).toBe('other');
    expect(readDdl('CREATE TABLE plain (id INT)').kind).toBe('other');
    expect(readDdl('CREATE UNLOGGED TABLE IF NOT EXISTS u (id INT)').kind).toBe('other');
  });

  it('calls an unbalanced statement other rather than guessing', () => {
    expect(readDdl('CREATE TABLE IF NOT EXISTS t (id INT').kind).toBe('other');
  });
});

describe('readDdl: what may be added to a table that already has rows', () => {
  const add = (def: string) => {
    const d = readDdl('CREATE TABLE IF NOT EXISTS t (c ' + def + ')');
    if (d.kind !== 'table') throw new Error('not a table');
    return d.columns[0].add;
  };

  it('keeps a plain type, and a constant default with its NOT NULL', () => {
    expect(add('TEXT')).toBe('TEXT');
    expect(add('VARCHAR(80)')).toBe('VARCHAR(80)');
    expect(add("TEXT NOT NULL DEFAULT 'open'")).toBe("TEXT DEFAULT 'open' NOT NULL");
    expect(add('BOOLEAN NOT NULL DEFAULT false')).toBe('BOOLEAN DEFAULT false NOT NULL');
    expect(add("JSONB NOT NULL DEFAULT '{}'::jsonb")).toBe("JSONB DEFAULT '{}'::jsonb NOT NULL");
    // now() is worked out once for the statement, so it is not a rewrite.
    expect(add('TIMESTAMPTZ NOT NULL DEFAULT NOW()')).toBe('TIMESTAMPTZ DEFAULT NOW() NOT NULL');
  });

  it('drops NOT NULL when there is no default, because existing rows would break it', () => {
    expect(add('UUID NOT NULL')).toBe('UUID');
    expect(add('TEXT NOT NULL DEFAULT NULL')).toBe('TEXT');
  });

  it('drops foreign keys and checks, which would be judged against rows written before', () => {
    expect(add('UUID REFERENCES users(id) ON DELETE CASCADE')).toBe('UUID');
    expect(add('UUID REFERENCES users(id) ON DELETE SET DEFAULT')).toBe('UUID');
    expect(add("TEXT NOT NULL DEFAULT 'a' CHECK (c IN ('a','b'))")).toBe("TEXT DEFAULT 'a' NOT NULL");
    expect(add('INT CHECK(c > 0)')).toBe('INT');
  });

  it('refuses what cannot be added safely at all', () => {
    expect(add('UUID PRIMARY KEY DEFAULT gen_random_uuid()')).toBe('');
    expect(add('SERIAL')).toBe('');
    expect(add('BIGSERIAL PRIMARY KEY')).toBe('');
    expect(add('INT GENERATED ALWAYS AS IDENTITY')).toBe('');
    // A per-row default rewrites the whole table under a lock.
    expect(add('UUID NOT NULL DEFAULT gen_random_uuid()')).toBe('');
    expect(add("BIGINT DEFAULT nextval('s')")).toBe('');
    expect(add('TIMESTAMPTZ DEFAULT clock_timestamp()')).toBe('');
    // One shared default on a unique column could hold for one row only.
    expect(add("TEXT UNIQUE DEFAULT 'x'")).toBe('');
  });

  it('keeps UNIQUE on a column with no default', () => {
    expect(add('TEXT UNIQUE')).toBe('TEXT UNIQUE');
  });
});

describe('readDdl: ALTER TABLE ... ADD COLUMN IF NOT EXISTS', () => {
  it('names the table and each column added', () => {
    const d = readDdl('ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS cancel_reason TEXT');
    expect(d.kind).toBe('columns');
    if (d.kind !== 'columns') return;
    expect(d.table).toBe('employee_tasks');
    expect(d.columns.map((c) => c.name)).toEqual(['status_changed_at', 'cancel_reason']);
  });

  it('accepts IF EXISTS and ONLY on the table', () => {
    const d = readDdl('ALTER TABLE IF EXISTS ONLY public.t ADD COLUMN IF NOT EXISTS c INT');
    expect(d.kind === 'columns' && d.table).toBe('t');
  });

  it('calls it other when any part is not an ADD COLUMN IF NOT EXISTS', () => {
    expect(readDdl('ALTER TABLE t ADD COLUMN c INT').kind).toBe('other');
    expect(readDdl('ALTER TABLE t ADD COLUMN IF NOT EXISTS c INT, DROP COLUMN d').kind).toBe('other');
    expect(readDdl('ALTER TABLE xp_events ALTER COLUMN delta DROP NOT NULL').kind).toBe('other');
    expect(readDdl("ALTER TABLE employee_tasks ALTER COLUMN status SET DEFAULT 'assigned'").kind).toBe('other');
  });
});

describe('readDdl: CREATE INDEX IF NOT EXISTS', () => {
  it('names the index and its table', () => {
    expect(readDdl('CREATE INDEX IF NOT EXISTS employee_tasks_scope_idx ON employee_tasks (employee_id, status, due_on)'))
      .toEqual({ kind: 'index', name: 'employee_tasks_scope_idx', table: 'employee_tasks' });
    expect(readDdl("CREATE UNIQUE INDEX IF NOT EXISTS u ON ONLY public.t (lower(email)) WHERE email <> ''"))
      .toEqual({ kind: 'index', name: 'u', table: 't' });
  });

  it('calls an unnamed or concurrent index other', () => {
    expect(readDdl('CREATE INDEX ON t (a)').kind).toBe('other');
    expect(readDdl('CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON t (a)').kind).toBe('other');
  });
});

describe('readDdl: everything else', () => {
  it('is other, and other is always sent', () => {
    for (const s of [
      'DROP INDEX IF EXISTS hr_holidays_date_scope',
      'CREATE OR REPLACE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql',
      'CREATE TRIGGER x BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f()',
      'DO $$ BEGIN PERFORM 1; END $$',
      'CREATE EXTENSION IF NOT EXISTS pgcrypto',
      'COMMENT ON TABLE t IS $$x$$',
    ]) expect(readDdl(s).kind).toBe('other');
  });
});

describe('quoteName', () => {
  it('leaves a plain lower-case name bare and quotes anything else', () => {
    expect(quoteName('employee_tasks')).toBe('employee_tasks');
    expect(quoteName('Quoted')).toBe('"Quoted"');
    expect(quoteName('has"quote')).toBe('"has""quote"');
    expect(quoteName('9lives')).toBe('"9lives"');
  });
});

// src/lib/schema-repair.test.ts — the button on /admin/setup sends only what is missing, and says
// what it could not do.
//
// A stand-in catalogue plays the database: it holds tables, columns and indexes, refuses a statement
// that names a table it does not have, and runs each message as one transaction, so a failure leaves
// nothing behind, the way Postgres treats a multi-statement message.
import { describe, expect, it } from 'vitest';
import { compareWithLive, SchemaRepair, shapeFrom, type LiveShape } from './schema-repair';
import { readDdl, splitStatements } from './ddl-statements';

function shape(tables: Record<string, string[]>, indexes: string[] = [], fixed: string[] = []): LiveShape {
  return {
    tables: new Map(Object.entries(tables).map(([t, c]) => [t, new Set(c)] as [string, Set<string>])),
    fixed: new Set(fixed),
    indexes: new Set(indexes),
  };
}

/** A database that understands the three additive kinds and refuses what names a missing table. */
function standIn(start: LiveShape, refuse: (statement: string) => string | null = () => null) {
  let live = start;
  const messages: string[] = [];
  const copy = (s: LiveShape): LiveShape => shape(
    Object.fromEntries(Array.from(s.tables, ([t, c]) => [t, Array.from(c)])), Array.from(s.indexes), Array.from(s.fixed));
  const send = async (message: string) => {
    messages.push(message);
    const next = copy(live);
    for (const s of splitStatements(message)) {
      const why = refuse(s);
      if (why) throw Object.assign(new Error(s), { cause: { message: why } });
      const d = readDdl(s);
      if (d.kind === 'table') {
        for (const ref of Array.from(s.matchAll(/REFERENCES\s+(\w+)/gi), (m) => m[1].toLowerCase())) {
          if (!next.tables.has(ref)) throw Object.assign(new Error(s), { cause: { message: `relation "${ref}" does not exist` } });
        }
        if (!next.tables.has(d.table)) next.tables.set(d.table, new Set(d.columns.map((c) => c.name)));
      } else if (d.kind === 'columns') {
        const t = next.tables.get(d.table);
        if (!t) throw Object.assign(new Error(s), { cause: { message: `relation "${d.table}" does not exist` } });
        for (const c of d.columns) t.add(c.name);
      } else if (d.kind === 'index') {
        if (!next.tables.has(d.table)) throw Object.assign(new Error(s), { cause: { message: `relation "${d.table}" does not exist` } });
        next.indexes.add(d.name);
      }
    }
    live = next;
  };
  return { send, reread: async () => copy(live), messages, now: () => live };
}

describe('shapeFrom', () => {
  it('sorts the catalogue into tables, views and indexes', () => {
    const s = shapeFrom([
      { name: 'users', kind: 'r', columns: 'id\nemail' },
      { name: 'events', kind: 'p', columns: 'id' },
      { name: 'v_people', kind: 'v', columns: 'id' },
      { name: 'users_pkey', kind: 'i', columns: null },
    ]);
    expect(Array.from(s.tables.keys())).toEqual(['users', 'events', 'v_people']);
    expect(Array.from(s.tables.get('users')!)).toEqual(['id', 'email']);
    expect(Array.from(s.fixed)).toEqual(['v_people']);
    expect(Array.from(s.indexes)).toEqual(['users_pkey']);
  });

  it('refuses an empty answer instead of treating it as an empty database', () => {
    expect(() => shapeFrom([])).toThrow(/did not list its tables/);
    expect(() => shapeFrom([{ name: 'i', kind: 'i', columns: null }])).toThrow(/did not list its tables/);
  });
});

describe('SchemaRepair: what it sends', () => {
  it('sends nothing at all for a module that is already complete', async () => {
    const db = standIn(shape({ users: ['id'], notes: ['id', 'body'] }, ['notes_body_idx']));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS notes (id UUID PRIMARY KEY, body TEXT)');
    await r.apply('ALTER TABLE notes ADD COLUMN IF NOT EXISTS body TEXT');
    await r.apply('CREATE INDEX IF NOT EXISTS notes_body_idx ON notes (body)');
    await r.flush();
    expect(db.messages).toEqual([]);
    expect(r.sent).toBe(0);
    expect(r.skipped).toBe(3);
  });

  it('holds the additive kinds back and sends what is missing as one message', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS notes (id UUID PRIMARY KEY, user_id UUID REFERENCES users(id), body TEXT)');
    await r.apply('CREATE INDEX IF NOT EXISTS notes_user_idx ON notes (user_id)');
    expect(db.messages).toEqual([]);
    await r.flush();
    expect(db.messages).toHaveLength(1);
    expect(db.messages[0]).toContain('CREATE TABLE IF NOT EXISTS notes');
    expect(db.messages[0]).toContain('CREATE INDEX IF NOT EXISTS notes_user_idx');
    expect(db.now().tables.has('notes')).toBe(true);
    expect(r.sent).toBe(2);
  });

  it('adds the columns an older table lacks, which CREATE TABLE IF NOT EXISTS would skip in silence', async () => {
    const db = standIn(shape({ employee_tasks: ['id', 'title'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply(`CREATE TABLE IF NOT EXISTS employee_tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', due_on DATE, owner UUID REFERENCES users(id))`);
    await r.flush();
    expect(db.messages).toEqual([
      "ALTER TABLE public.employee_tasks ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'open' NOT NULL, "
        + 'ADD COLUMN IF NOT EXISTS due_on DATE, ADD COLUMN IF NOT EXISTS owner UUID',
    ]);
  });

  it('never adds to a view', async () => {
    const db = standIn(shape({ people: ['id'] }, [], ['people']));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS people (id UUID, name TEXT)');
    await r.flush();
    expect(db.messages).toEqual([]);
  });

  it('sends an ADD COLUMN only when one of its columns is missing', async () => {
    const db = standIn(shape({ t: ['a', 'b'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('ALTER TABLE t ADD COLUMN IF NOT EXISTS a INT, ADD COLUMN IF NOT EXISTS b INT');
    await r.apply('ALTER TABLE t ADD COLUMN IF NOT EXISTS c INT');
    await r.flush();
    expect(db.messages).toEqual(['ALTER TABLE t ADD COLUMN IF NOT EXISTS c INT']);
  });

  it('remembers what it planned, so a second module asking for the same thing sends nothing more', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS notes (id UUID, body TEXT)');
    await r.flush();
    await r.apply('CREATE TABLE IF NOT EXISTS notes (id UUID, body TEXT)');
    await r.apply('ALTER TABLE notes ADD COLUMN IF NOT EXISTS body TEXT');
    await r.flush();
    expect(db.messages).toHaveLength(1);
  });

  it('drops the SET LOCAL limits a batch carries, because the sender sets them once per message', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply("SET LOCAL lock_timeout = '3s';\nSET LOCAL statement_timeout = '20s';\nCREATE TABLE IF NOT EXISTS a (id INT);");
    await r.flush();
    expect(db.messages).toEqual(['CREATE TABLE IF NOT EXISTS a (id INT)']);
  });
});

describe('SchemaRepair: anything else goes at once, after what was held back', () => {
  it('sends the held-back statements first, then the other statement on its own', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS t (id INT)');
    await r.apply('CREATE OR REPLACE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql');
    expect(db.messages).toEqual([
      'CREATE TABLE IF NOT EXISTS t (id INT)',
      'CREATE OR REPLACE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql',
    ]);
  });

  it('never sends a DROP whose held-back CREATE failed: the module sees the CREATE\'s reason instead', async () => {
    // src/lib/attendance-schema.ts drops the narrow holiday index only after the wide one exists.
    // Held back, the wide CREATE has not run when the module reaches its DROP; the DROP must wait
    // for it, and must not run at all when it fails, or the table is left with no uniqueness.
    const db = standIn(shape({ hr_holidays: ['holiday_date', 'department_id', 'location'] }, ['hr_holidays_date_scope']),
      (s) => (/hr_holidays_date_scope_loc/.test(s) ? 'could not create unique index "hr_holidays_date_scope_loc"' : null));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply("CREATE UNIQUE INDEX IF NOT EXISTS hr_holidays_date_scope_loc ON hr_holidays (holiday_date, COALESCE(department_id, ''), COALESCE(location, ''))");
    await expect(r.apply('DROP INDEX IF EXISTS hr_holidays_date_scope')).rejects.toThrow();
    expect(db.messages.some((m) => /DROP INDEX/.test(m))).toBe(false);
    expect(db.now().indexes.has('hr_holidays_date_scope')).toBe(true);
    expect(r.takeFailures()).toEqual(['could not create unique index "hr_holidays_date_scope_loc"']);
  });

  it('sends a block holding anything beyond the additive kinds as one block, and never takes it apart', async () => {
    const db = standIn(shape({ actions: ['id'] }), (s) => (/CREATE TRIGGER/.test(s) ? 'function guard() does not exist' : null));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    const block = 'DROP TRIGGER IF EXISTS no_change ON actions;\nCREATE TRIGGER no_change BEFORE UPDATE ON actions FOR EACH ROW EXECUTE FUNCTION guard();\nCREATE TABLE IF NOT EXISTS extra (id INT)';
    await expect(r.apply(block)).rejects.toThrow();
    // One attempt, the whole block. Taken apart, the DROP would have gone through on its own and left
    // the table without its append-only guard.
    expect(db.messages).toHaveLength(1);
    expect(db.now().tables.has('extra')).toBe(false);
    expect(r.takeFailures()).toEqual(['function guard() does not exist']);
  });
});

describe('SchemaRepair: when a held-back message fails', () => {
  it('reads the catalogue again and sends the rest one at a time, so one bad index does not cost the tables', async () => {
    const db = standIn(shape({ users: ['id'] }), (s) => (/bad_idx/.test(s) ? 'could not create unique index "bad_idx"' : null));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS a (id INT)');
    await r.apply('CREATE UNIQUE INDEX IF NOT EXISTS bad_idx ON a (id)');
    await r.apply('CREATE TABLE IF NOT EXISTS b (id INT)');
    await expect(r.flush()).rejects.toThrow('could not create unique index "bad_idx"');
    expect(db.now().tables.has('a')).toBe(true);
    expect(db.now().tables.has('b')).toBe(true);
    expect(db.now().indexes.has('bad_idx')).toBe(false);
    // The batch, then each of the three on its own.
    expect(db.messages).toHaveLength(4);
    expect(r.takeFailures()).toEqual(['could not create unique index "bad_idx"']);
  });

  it('names every distinct reason', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('ALTER TABLE gone ADD COLUMN IF NOT EXISTS c INT');
    await r.apply('CREATE INDEX IF NOT EXISTS i ON also_gone (c)');
    await r.apply('CREATE TABLE IF NOT EXISTS fine (id INT)');
    await expect(r.flush()).rejects.toThrow('relation "gone" does not exist; relation "also_gone" does not exist');
    expect(db.now().tables.has('fine')).toBe(true);
  });

  it('a single statement that fails is not sent twice', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, db.reread);
    await r.apply('ALTER TABLE gone ADD COLUMN IF NOT EXISTS c INT');
    await expect(r.flush()).rejects.toThrow();
    expect(db.messages).toHaveLength(1);
  });

  it('keeps its own copy of a reading, so a failed table is never mistaken for one that exists', async () => {
    // A reader that hands back the same object every time. Planning marks what it plans as present;
    // written into the reader's object, that would make the next module's CREATE look unnecessary.
    const only = shape({ users: ['id'] });
    const refuseAll = async (m: string) => { throw Object.assign(new Error(m), { cause: { message: 'refused' } }); };
    const r = new SchemaRepair(only, refuseAll, async () => only);
    await r.apply('CREATE TABLE IF NOT EXISTS a (id INT)');
    await expect(r.flush()).rejects.toThrow();
    // The second module asks for the same table. It is still missing, so it is sent and fails again.
    await r.apply('CREATE TABLE IF NOT EXISTS a (id INT)');
    await expect(r.flush()).rejects.toThrow();
    expect(only.tables.has('a')).toBe(false);
    expect(r.skipped).toBe(0);
    expect(r.takeFailures()).toEqual(['refused']);
  });

  it('stops sending anything once the catalogue cannot be read', async () => {
    const db = standIn(shape({ users: ['id'] }));
    const r = new SchemaRepair(db.now(), db.send, async () => { throw new Error('Connection terminated'); });
    await r.apply('ALTER TABLE gone ADD COLUMN IF NOT EXISTS c INT');
    await r.apply('CREATE TABLE IF NOT EXISTS later (id INT)');
    await expect(r.flush()).rejects.toThrow(/could not be read: Connection terminated/);
    expect(r.broken).toBe('Connection terminated');
    const before = db.messages.length;
    await expect(r.apply('CREATE TABLE IF NOT EXISTS z (id INT)')).rejects.toThrow(/Nothing more was sent/);
    await expect(r.flush()).rejects.toThrow(/Nothing more was sent/);
    expect(db.messages).toHaveLength(before);
  });
});

describe('takeWanted and compareWithLive', () => {
  it('reports what was created, what was added, and what is still missing, from the reading after', async () => {
    const before = shape({ users: ['id'], tasks: ['id'] });
    const db = standIn(before, (s) => (/CREATE TABLE IF NOT EXISTS refused/.test(s) ? 'permission denied' : null));
    const r = new SchemaRepair(before, db.send, db.reread);
    await r.apply('CREATE TABLE IF NOT EXISTS notes (id UUID, body TEXT)');
    await r.apply('CREATE TABLE IF NOT EXISTS tasks (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), due DATE, ref UUID NOT NULL DEFAULT gen_random_uuid())');
    await r.apply('CREATE TABLE IF NOT EXISTS refused (id INT)');
    await expect(r.flush()).rejects.toThrow('permission denied');
    const wanted = r.takeWanted();
    expect(Array.from(wanted.keys()).sort()).toEqual(['notes', 'refused', 'tasks']);
    expect(r.takeWanted().size).toBe(0);
    const result = compareWithLive(wanted, before, await db.reread());
    expect(result.created).toEqual(['notes']);
    expect(result.added).toEqual(['tasks.due']);
    // A column with a per-row default cannot be added to a table with rows, so it is reported, not
    // forced; and the refused table is reported too.
    expect(result.missing.sort()).toEqual(['refused', 'tasks.ref']);
  });
});

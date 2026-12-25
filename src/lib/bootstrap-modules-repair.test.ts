// src/lib/bootstrap-modules-repair.test.ts — two presses of the button, through the real repair.
//
// Every entry runs inside one operator run with a SchemaRepair (src/lib/schema-repair.ts) in scope,
// exactly as /admin/setup runs them. The database is a stand-in catalogue that applies the three
// additive kinds of statement and treats each message as one transaction. Nothing connects anywhere.
//
//   FIRST PRESS, on a database holding only the tables no module creates: every module succeeds,
//   every table any module describes exists afterwards, and nothing is reported missing.
//   SECOND PRESS, on the result: not one additive statement is sent. A press on a complete database
//   costs no schema change at all, which is what makes it safe to press during an incident.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', async () => (await import('./bootstrap-modules.standin')).standInDbModule());

import { standIn } from './bootstrap-modules.standin';
import { BOOTSTRAP_MODULE_LIST, runBootstrapModules, summariseRepair, type BootstrapOutcome, type RepairSummary } from './bootstrap-modules';
import { allowingDdl } from './schema-bootstrap';
import { readDdl, splitStatements } from './ddl-statements';
import { SchemaRepair, type LiveShape } from './schema-repair';

const RUN_MS = 120_000;

/** A catalogue: CREATE TABLE, ADD COLUMN and CREATE INDEX applied, one message at a time. */
function catalogue(start: LiveShape) {
  let live = start;
  const messages: string[] = [];
  const copy = (s: LiveShape): LiveShape => ({
    tables: new Map(Array.from(s.tables, ([t, c]) => [t, new Set(c)] as [string, Set<string>])),
    fixed: new Set(s.fixed),
    indexes: new Set(s.indexes),
  });
  return {
    messages,
    now: () => live,
    reread: async () => copy(live),
    send: async (message: string) => {
      messages.push(message);
      const next = copy(live);
      for (const s of splitStatements(message)) {
        const d = readDdl(s);
        if (d.kind === 'table' && !next.tables.has(d.table)) next.tables.set(d.table, new Set(d.columns.map((c) => c.name)));
        if (d.kind === 'columns') {
          const t = next.tables.get(d.table);
          // The one refusal that matters here: a table nobody created yet.
          if (!t) throw Object.assign(new Error(s), { cause: { message: `relation "${d.table}" does not exist` } });
          for (const c of d.columns) t.add(c.name);
        }
        if (d.kind === 'index') next.indexes.add(d.name);
      }
      live = next;
    },
  };
}

const list = () => BOOTSTRAP_MODULE_LIST.map((m) => ({ name: m.name, run: async () => { standIn.module = m.name; return m.run(); } }));

let first: { outcomes: BootstrapOutcome[]; summary: RepairSummary; repair: SchemaRepair; messages: number };
let second: { outcomes: BootstrapOutcome[]; additiveSent: string[]; repair: SchemaRepair };
let described = new Set<string>();

beforeAll(async () => {
  standIn.reset();
  // The database before the first press holds only the tables no module creates (users, roles,
  // hr_employees and the like). Rather than list them by hand, a table a statement alters or indexes
  // without any CREATE before it is taken to be one of those, and appears as it would already be
  // there. src/lib/bootstrap-modules.test.ts is what fails when that is really an ordering mistake.
  const base: LiveShape = { tables: new Map([['users', new Set(['id'])]]), fixed: new Set(), indexes: new Set() };
  const db1 = catalogue(base);
  standIn.catalogue = () => new Set(db1.now().tables.keys());
  const send1 = async (message: string) => {
    // A table created earlier in the same message is not one of those.
    const madeHere = new Set<string>();
    for (const s of splitStatements(message)) {
      const d = readDdl(s);
      if (d.kind === 'table') madeHere.add(d.table);
      if ((d.kind === 'columns' || d.kind === 'index') && !madeHere.has(d.table) && !db1.now().tables.has(d.table)) {
        db1.now().tables.set(d.table, new Set());
      }
    }
    return db1.send(message);
  };
  const repair1 = new SchemaRepair(base, send1, db1.reread);
  const before = await db1.reread();
  const outcomes1 = await allowingDdl(() => runBootstrapModules(list()), repair1);
  const after = await db1.reread();
  first = { outcomes: outcomes1, summary: summariseRepair(outcomes1, before, after), repair: repair1, messages: db1.messages.length };
  described = new Set(outcomes1.flatMap((o) => Object.keys(o.wanted || {})));

  // SECOND PRESS, same process, on the database the first press left.
  const db2 = catalogue(after);
  standIn.catalogue = () => new Set(db2.now().tables.keys());
  const repair2 = new SchemaRepair(after, db2.send, db2.reread);
  const outcomes2 = await allowingDdl(() => runBootstrapModules(list()), repair2);
  const additiveSent = db2.messages.flatMap((m) => splitStatements(m)).filter((s) => readDdl(s).kind !== 'other');
  second = { outcomes: outcomes2, additiveSent, repair: repair2 };
}, RUN_MS);

describe('the first press, on a database without the module tables', () => {
  it('every module succeeds', () => {
    expect(first.outcomes.filter((o) => !o.ok).map((o) => o.module + ': ' + o.error)).toEqual([]);
  });

  it('records what each module asked for', () => {
    expect(described.size).toBeGreaterThan(500);
  });

  it('creates every table a module describes, and reports nothing missing', () => {
    expect(first.summary.missing, JSON.stringify(first.summary.missing.slice(0, 60))).toEqual([]);
    for (const t of described) expect(first.summary.created.includes(t) || t === 'users').toBe(true);
  });

  it('sends far fewer messages than statements, because the additive ones travel together', () => {
    expect(first.repair.sent).toBeGreaterThan(1000);
    expect(first.messages * 4).toBeLessThan(first.repair.sent);
  });
});

describe('a module that catches its own failure', () => {
  it('is still reported as failed, with the database\'s reason', async () => {
    // Many setups wrap their statements in a try/catch so a page never breaks on them. On the button
    // that catch would turn a refused statement into a green row, so the repair keeps the reason.
    const base: LiveShape = { tables: new Map([['users', new Set(['id'])]]), fixed: new Set(), indexes: new Set() };
    const refuse = async () => {
      throw Object.assign(new Error('DO $$ BEGIN PERFORM guard(); END $$'), { cause: { message: 'function guard() does not exist' } });
    };
    const repair = new SchemaRepair(base, refuse, async () => base);
    const { runGuardedDdl } = await import('./ensure-once');
    const quiet = { name: 'quiet', run: async () => { await runGuardedDdl('DO $$ BEGIN PERFORM guard(); END $$').catch(() => {}); } };
    const outcomes = await allowingDdl(() => runBootstrapModules([quiet]), repair);
    expect(outcomes.map((o) => ({ module: o.module, ok: o.ok, error: o.error }))).toEqual([
      { module: 'quiet', ok: false, error: 'function guard() does not exist' },
    ]);
  });
});

describe('the second press, on the database the first one left', () => {
  it('every module succeeds again', () => {
    expect(second.outcomes.filter((o) => !o.ok).map((o) => o.module + ': ' + o.error)).toEqual([]);
  });

  it('sends no CREATE TABLE, ADD COLUMN or CREATE INDEX at all', () => {
    expect(second.additiveSent, JSON.stringify(second.additiveSent.slice(0, 60).map((s) => s.slice(0, 120)))).toEqual([]);
    expect(second.repair.skipped).toBeGreaterThan(1000);
  });
});

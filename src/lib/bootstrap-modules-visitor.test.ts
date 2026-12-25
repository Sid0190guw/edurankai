// src/lib/bootstrap-modules-visitor.test.ts — nothing a module remembers stops the button.
//
// THE FAILURE THIS GUARDS. In production a page view runs a module's setup with schema changes
// refused: db.execute drops each CREATE TABLE without an error. A module that then remembers "done"
// for the life of the process answers "done" when an operator presses "Create module tables" on the
// same warm instance, and creates nothing. Ninety-six setup functions were written that way; each now
// runs again whenever it is called inside a press.
//
// Every scenario starts from a freshly loaded copy of every module, in production settings:
//   - a press on modules nothing has touched, which is what the others are compared with;
//   - a visitor whose schema statements were all refused, then a press: every entry must send the
//     same schema statements as on untouched modules;
//   - a press the database refuses outright, between two rounds of visitors and before a press that
//     works: every entry with anything to send is reported failed, no page view fails that did not
//     fail before, and the press after it sends everything again.
// A module that remembers anything at any depth shows up as the statements it no longer sends.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', async () => (await import('./bootstrap-modules.standin')).standInDbModule());

import { splitStatements } from './ddl-statements';

const RUN_MS = 180_000;

type Sent = Map<string, Set<string>>;

/** Every module loaded afresh, so nothing one press remembers reaches the other. */
async function load() {
  vi.resetModules();
  // The recorder is taken from the mocked @/lib/db itself, so it is the copy the modules write to.
  const standIn = ((await import('@/lib/db')) as any).standIn as typeof import('./bootstrap-modules.standin').standIn;
  const { BOOTSTRAP_MODULE_LIST, runBootstrapModules } = await import('./bootstrap-modules');
  const scope = await import('./schema-bootstrap');
  standIn.reset();
  return { standIn, BOOTSTRAP_MODULE_LIST, runBootstrapModules, scope };
}

/** Press the button, and collect the schema statements each entry sent. */
async function press(m: Awaited<ReturnType<typeof load>>): Promise<Sent> {
  m.standIn.log = [];
  const list = m.BOOTSTRAP_MODULE_LIST.map((e) => ({
    name: e.name,
    run: async () => { m.standIn.module = e.name; return e.run(); },
  }));
  await m.scope.allowingDdl(() => m.runBootstrapModules(list));
  const sent: Sent = new Map();
  for (const r of m.standIn.log) {
    if (r.how === 'refused') continue;
    // A batch arrives as one text that starts with its SET LOCAL limits, so each statement is asked.
    for (const s of splitStatements(r.text)) {
      if (/^SET\s+LOCAL\b/i.test(s) || !m.scope.isDdlStatement(s)) continue;
      const mine = sent.get(r.module) || new Set<string>();
      mine.add(s.replace(/\s+/g, ' ').trim());
      sent.set(r.module, mine);
    }
  }
  return sent;
}

/** Every entry run the way a page view runs it. Returns the entries whose setup rejected. */
async function visit(m: Awaited<ReturnType<typeof load>>): Promise<string[]> {
  const rejected: string[] = [];
  for (const e of m.BOOTSTRAP_MODULE_LIST) {
    m.standIn.module = e.name;
    await e.run().catch(() => { rejected.push(e.name); });
  }
  return rejected;
}

let names: string[] = [];
let clean: Sent = new Map();
let afterVisitor: Sent = new Map();
let refusedFrom = new Set<string>();
let rejectedBefore: string[] = [];
let rejectedAfterRefusedPress: string[] = [];
let refusedPress: { module: string; ok: boolean }[] = [];
let afterRefusedPress: Sent = new Map();

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('SCHEMA_BOOTSTRAP', '');
  try {
    const untouched = await load();
    names = untouched.BOOTSTRAP_MODULE_LIST.map((e) => e.name);
    clean = await press(untouched);

    const visited = await load();
    // A VISITOR. Errors are what a visitor's page would catch; they are not the subject here.
    await visit(visited);
    refusedFrom = new Set(visited.standIn.log.filter((r) => r.how === 'refused').map((r) => r.module));
    // THEN THE BUTTON, in the same process, with whatever the modules remembered.
    afterVisitor = await press(visited);

    // A PRESS THE DATABASE REFUSES OUTRIGHT, BETWEEN TWO ROUNDS OF VISITORS. A setup remembers what
    // the press left it with, so a failed press must not leave anything a visitor will trip over.
    const refusing = await load();
    rejectedBefore = await visit(refusing);
    const { SchemaRepair } = await import('./schema-repair');
    const only: import('./schema-repair').LiveShape = { tables: new Map([['users', new Set(['id'])]]), fixed: new Set(), indexes: new Set() };
    const refuse = async () => {
      throw Object.assign(new Error('refused'), { cause: { message: 'the test database refuses every statement' } });
    };
    refusedPress = await refusing.scope.allowingDdl(() => refusing.runBootstrapModules(), new SchemaRepair(only, refuse, async () => only));
    rejectedAfterRefusedPress = await visit(refusing);
    // AND THEN A PRESS THAT WORKS. Nothing the refused press left behind may stop it.
    afterRefusedPress = await press(refusing);
  } finally {
    vi.unstubAllEnvs();
  }
}, RUN_MS);

describe('after a visitor\'s refused setup', () => {
  it('the visitor really was refused, so the press after it means something', () => {
    expect(refusedFrom.size).toBeGreaterThan(100);
  });

  it('a press on untouched modules sends schema statements from nearly every entry', () => {
    expect(clean.size).toBeGreaterThan(names.length - 10);
  });

  it('every entry sends the same schema statements as it does on untouched modules', () => {
    const lost: Record<string, string[]> = {};
    for (const n of names) {
      const got = afterVisitor.get(n) || new Set<string>();
      const gone = Array.from(clean.get(n) || []).filter((s) => !got.has(s));
      if (gone.length) lost[n] = gone.slice(0, 3).map((s) => s.slice(0, 100)).concat(gone.length > 3 ? ['... ' + gone.length + ' in all'] : []);
    }
    // Spelled out in the message, because a failure here is read as the list of modules to fix.
    expect(lost, JSON.stringify(lost, null, 1)).toEqual({});
  });
});

describe('after a press the database refused', () => {
  it('reported every entry that had anything to send as failed', () => {
    // A green row for a module whose statements were all refused is the false success this button
    // was rebuilt to end. An entry with nothing to send in any press is the only one that may pass.
    const green = refusedPress.filter((o) => o.ok && clean.has(o.module)).map((o) => o.module);
    expect(green).toEqual([]);
  });

  it('no page view fails that did not fail before it', () => {
    // A setup that keeps the press's own promise would hand a rejected one to every later page view
    // on that instance, turning one failed press into a broken page until the instance is recycled.
    const worse = rejectedAfterRefusedPress.filter((n) => !rejectedBefore.includes(n));
    expect(worse).toEqual([]);
  });

  it('the next press sends every schema statement again', () => {
    const lost: Record<string, number> = {};
    for (const n of names) {
      const got = afterRefusedPress.get(n) || new Set<string>();
      const gone = Array.from(clean.get(n) || []).filter((s) => !got.has(s)).length;
      if (gone) lost[n] = gone;
    }
    expect(lost, JSON.stringify(lost)).toEqual({});
  });
});

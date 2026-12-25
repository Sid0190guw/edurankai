// src/lib/schema-repair-scope.test.ts — the operator scope carries the repair, and every path a
// module's DDL can take finds it there.
//
// Three paths reach the database with DDL: db.execute (src/lib/db/index.ts, tested in
// src/lib/db/guarded-execute.test.ts), runGuardedDdl and ensureBatch (src/lib/ensure-once.ts). A path
// that missed the applier would send its statements past the comparison with the catalogue, so each
// one is checked here. So is the memo: a press of the button must look again at what a visitor's
// request already "did".
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => ({ simple: [] as string[], begin: 0 }));

vi.mock('@/lib/db', () => {
  const client: any = {
    unsafe: (text: string) => ({ simple: async () => { sent.simple.push(text); return []; } }),
    begin: async (fn: any) => { sent.begin += 1; return fn(client); },
  };
  return { sqlClient: () => client, healAbortedTransactions: async () => 0 };
});

import { allowingDdl, ddlApplier, operatorRun, operatorRunOnce, type DdlApplier } from './schema-bootstrap';
import { ensureBatch, ensureOnce, runGuardedDdl, sendBoundedDdl } from './ensure-once';

function recorder(): DdlApplier & { applied: string[]; flushes: number } {
  const r = {
    applied: [] as string[],
    flushes: 0,
    async apply(ddl: string) { r.applied.push(ddl); },
    async flush() { r.flushes += 1; },
  };
  return r;
}

beforeEach(() => { sent.simple.length = 0; sent.begin = 0; });

describe('the operator scope', () => {
  it('carries the applier, and a scope opened inside it keeps the same one', async () => {
    const repair = recorder();
    expect(ddlApplier()).toBeNull();
    expect(operatorRun()).toBe(false);
    await allowingDdl(async () => {
      expect(ddlApplier()).toBe(repair);
      expect(operatorRun()).toBe(true);
      // src/lib/samarth/schema.ts opens its own scope from inside its ensure.
      await allowingDdl(async () => { expect(ddlApplier()).toBe(repair); });
    }, repair);
    expect(ddlApplier()).toBeNull();
  });

  it('has no applier for an operator action that did not bring one', async () => {
    await allowingDdl(async () => {
      expect(operatorRun()).toBe(true);
      expect(ddlApplier()).toBeNull();
    });
  });

  it('keeps one record of what ran per press, shared by nested scopes, and none outside', async () => {
    expect(operatorRunOnce()).toBeNull();
    let first: Map<string, Promise<void>> | null = null;
    await allowingDdl(async () => {
      first = operatorRunOnce();
      await allowingDdl(async () => { expect(operatorRunOnce()).toBe(first); });
    });
    await allowingDdl(async () => { expect(operatorRunOnce()).not.toBe(first); });
  });
});

describe('ensureOnce inside a press', () => {
  it('runs again a key this process already finished, because the press must look for itself', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; };
    await ensureOnce('scope_test_rerun', fn);
    await ensureOnce('scope_test_rerun', fn);
    expect(runs).toBe(1);
    await allowingDdl(async () => { await ensureOnce('scope_test_rerun', fn); });
    expect(runs).toBe(2);
  });

  it('runs a key several modules share once per press', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; };
    await allowingDdl(async () => {
      await ensureOnce('scope_test_shared', fn);
      await ensureOnce('scope_test_shared', fn);
    });
    expect(runs).toBe(1);
    await allowingDdl(async () => { await ensureOnce('scope_test_shared', fn); });
    expect(runs).toBe(2);
  });

  it('tries a failed key again within the same press', async () => {
    let runs = 0;
    await allowingDdl(async () => {
      await ensureOnce('scope_test_fail', async () => { runs += 1; throw new Error('nope'); });
      await ensureOnce('scope_test_fail', async () => { runs += 1; });
    });
    expect(runs).toBe(2);
  });

  it('leaves the process memo as it was', async () => {
    let runs = 0;
    const fn = async () => { runs += 1; };
    await allowingDdl(async () => { await ensureOnce('scope_test_untouched', fn); });
    // The press did not record the key for ordinary callers, so the first ordinary call runs it.
    await ensureOnce('scope_test_untouched', fn);
    await ensureOnce('scope_test_untouched', fn);
    expect(runs).toBe(2);
  });
});

describe('runGuardedDdl and ensureBatch hand their DDL to the applier', () => {
  it('sends nothing itself when an applier is in scope', async () => {
    const repair = recorder();
    await allowingDdl(async () => {
      await runGuardedDdl('CREATE TABLE IF NOT EXISTS a (id INT)');
      await ensureBatch('scope_test_batch', 'CREATE TABLE IF NOT EXISTS b (id INT);\nCREATE INDEX IF NOT EXISTS b_i ON b (id)');
    }, repair);
    expect(repair.applied).toEqual([
      'CREATE TABLE IF NOT EXISTS a (id INT)',
      'CREATE TABLE IF NOT EXISTS b (id INT);\nCREATE INDEX IF NOT EXISTS b_i ON b (id)',
    ]);
    expect(sent.begin).toBe(0);
    expect(sent.simple).toEqual([]);
  });

  it('opens its own driver transaction as before when there is no applier', async () => {
    await runGuardedDdl('CREATE TABLE IF NOT EXISTS a (id INT)');
    expect(sent.begin).toBe(1);
    expect(sent.simple).toHaveLength(1);
  });
});

describe('sendBoundedDdl', () => {
  it('sends the two limits and the DDL as one message, with no transaction control in the text', async () => {
    await sendBoundedDdl('CREATE TABLE IF NOT EXISTS a (id INT);\nCREATE INDEX IF NOT EXISTS a_i ON a (id)');
    expect(sent.begin).toBe(0);
    expect(sent.simple).toHaveLength(1);
    const text = sent.simple[0];
    expect(text.startsWith("SET LOCAL lock_timeout = '3s';\nSET LOCAL statement_timeout = '20s';\n")).toBe(true);
    expect(text).toContain('CREATE INDEX IF NOT EXISTS a_i ON a (id);');
    // THE 2026-08-24 FAULT was a BEGIN written into the text: the server skipped the COMMIT after a
    // failure and the connection went back to the pool inside an aborted transaction. With no BEGIN,
    // Postgres runs the message as one implicit transaction and ends it either way.
    expect(/\bBEGIN\b/i.test(text)).toBe(false);
    expect(/\bCOMMIT\b/i.test(text)).toBe(false);
  });
});

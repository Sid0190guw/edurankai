// src/lib/org-graph-checked.test.ts — graphReadsChecked(): a caller that stores what the organisation graph
// answers can tell "nobody" from "could not be read" (Directive XXIII slice N1). Every reader still fails
// closed; this only records that it did, for the calls made inside the scope. A fake database answers as
// each test tells it; nothing opens a connection, and every id is synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  fail: new Set<string>(),
  /** Reads that fail because the graph's tables are not there (42P01): a graph not set up, not a failed read. */
  missing: new Set<string>(),
  /** A read naming one of these ids fails. */
  failIds: new Set<string>(),
  /** Holds isInitialized's read open until released, so two callers can share it. */
  hold: null as null | Promise<void>,
  calls: 0,
}));

vi.mock('./db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  return {
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ');
      world.calls += 1;
      if (/FROM org_relationships WHERE status = 'active' LIMIT 1/.test(text)) {
        if (world.hold) await world.hold;
        if (world.missing.has('init')) throw Object.assign(new Error('Failed query'), { cause: { code: '42P01', message: 'relation "org_relationships" does not exist' } });
        if (world.fail.has('init')) throw Object.assign(new Error('Failed query'), { cause: { message: 'connection terminated' } });
        return [{ ok: 1 }];
      }
      if (world.missing.has('read')) throw Object.assign(new Error('Failed query'), { cause: { code: '42P01', message: 'relation "org_relationships" does not exist' } });
      if (world.fail.has('read') || r.params.some((x: unknown) => world.failIds.has(String(x)))) throw Object.assign(new Error('Failed query'), { cause: { message: 'canceling statement due to statement timeout' } });
      return [];
    },
  },
  };
});
vi.mock('./org-graph-schema', () => ({ ensureOrgGraphSchema: async () => {} }));

import { graphReadsChecked, getManager, getDirectReports, isInitialized } from './org-graph';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

beforeEach(() => {
  world.fail = new Set();
  world.missing = new Set();
  world.failIds = new Set();
  world.hold = null;
  world.calls = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('graphReadsChecked', () => {
  it('answers what the reads answered, and no failure when none failed', async () => {
    const c = await graphReadsChecked(async () => ({ m: await getManager(U(1)), r: await getDirectReports(U(1)) }));
    expect(c).toEqual({ value: { m: null, r: [] }, failed: [] });
  });

  it('records a reader that failed closed, while the reader still answers as before', async () => {
    world.fail.add('read');
    const c = await graphReadsChecked(() => getManager(U(1)));
    expect(c.value).toBeNull();
    expect(c.failed.length).toBeGreaterThan(0);
    // Outside a scope nothing is recorded and nothing changes: the same null, no throw.
    expect(await getManager(U(1))).toBeNull();
  });

  it('keeps two concurrent scopes apart: one request\'s failure is never counted against another', async () => {
    world.failIds.add(U(1));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // Both scopes are open, and both reads in flight, before either ends.
    const failing = graphReadsChecked(async () => { await gate; return getManager(U(1)); });
    const clean = graphReadsChecked(async () => { await gate; return getDirectReports(U(2)); });
    release();
    const [a, b] = await Promise.all([failing, clean]);
    expect(a.value).toBeNull();
    expect(a.failed.length).toBeGreaterThan(0);
    expect(b).toEqual({ value: [], failed: [] });
  });

  it('tells every caller sharing one set-up check that it failed, not only the first', async () => {
    world.fail.add('init');
    let release!: () => void;
    world.hold = new Promise<void>((r) => { release = r; });
    const one = graphReadsChecked(() => isInitialized());
    const two = graphReadsChecked(() => isInitialized());
    release();
    const [a, b] = await Promise.all([one, two]);
    // One read of the database served both.
    expect(world.calls).toBe(1);
    expect(a).toEqual({ value: false, failed: ['isInitialized'] });
    expect(b).toEqual({ value: false, failed: ['isInitialized'] });
  });

  it('counts a graph whose tables are not there as not set up, never as a failed read', async () => {
    world.missing.add('init');
    expect(await graphReadsChecked(() => isInitialized())).toEqual({ value: false, failed: [] });
    world.missing = new Set(['read']);
    const c = await graphReadsChecked(() => getManager(U(1)));
    expect(c).toEqual({ value: null, failed: [] });
    // Any other failure still is one, the code on the error itself as well as on its cause.
    world.missing.clear();
    world.fail.add('read');
    expect((await graphReadsChecked(() => getManager(U(1)))).failed.length).toBeGreaterThan(0);
  });

  it('does not remember a failed set-up check: the next call asks again', async () => {
    world.fail.add('init');
    expect((await graphReadsChecked(() => isInitialized())).failed).toEqual(['isInitialized']);
    world.fail.delete('init');
    expect(await graphReadsChecked(() => isInitialized())).toEqual({ value: true, failed: [] });
  });
});

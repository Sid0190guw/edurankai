// src/lib/db/guarded-execute.test.ts — db.execute, the one chokepoint every module's DDL passes.
//
// The real src/lib/db/index.ts, with the driver replaced: postgres() and drizzle() are stand-ins, so
// nothing here opens a connection, and dotenv is stubbed so no environment file is read. What is
// tested is the routing in guardedExecute():
//
//   outside any operator run   DDL is refused in production and run elsewhere; queries always run
//   operator run, no applier   everything runs, as the Repair actions have always relied on
//   operator run with applier  DDL goes to the applier; any other query waits for it to flush first
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

const h = vi.hoisted(() => ({ executed: [] as string[] }));

vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }));
vi.mock('postgres', () => ({ default: () => Object.assign(async () => [], { unsafe: async () => [], end: async () => {} }) }));
vi.mock('./one-at-a-time', () => ({ oneQueryPerConnection: (client: any) => client }));
vi.mock('drizzle-orm/postgres-js', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  return {
    drizzle: () => ({
      dialect,
      execute: async (q: any) => {
        h.executed.push(typeof q === 'string' ? q : dialect.sqlToQuery(q).sql);
        return [{ ok: 1 }];
      },
    }),
  };
});

const URL_BEFORE = process.env.DATABASE_URL;
beforeAll(() => { process.env.DATABASE_URL = 'postgres://stand-in:none@127.0.0.1:6543/none'; });
afterAll(() => {
  if (URL_BEFORE === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = URL_BEFORE;
  vi.unstubAllEnvs();
});
beforeEach(() => { h.executed.length = 0; vi.unstubAllEnvs(); });

async function load() {
  const { db } = await import('./index');
  const scope = await import('@/lib/schema-bootstrap');
  return { db, ...scope };
}

function recorder() {
  const r = {
    order: [] as string[],
    async apply(ddl: string) { r.order.push('apply: ' + ddl); },
    async flush() { r.order.push('flush'); },
  };
  return r;
}

describe('guardedExecute outside an operator run', () => {
  it('refuses DDL in production and still runs every ordinary query', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SCHEMA_BOOTSTRAP', '');
    const { db } = await load();
    expect(await db.execute(sql.raw('CREATE TABLE IF NOT EXISTS t (id INT)'))).toEqual([]);
    await db.execute(sql`SELECT 1`);
    expect(h.executed).toEqual(['SELECT 1']);
  });
});

describe('guardedExecute in an operator run without an applier', () => {
  it('runs DDL and queries straight through, as the Repair actions rely on', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { db, allowingDdl } = await load();
    await allowingDdl(async () => {
      await db.execute(sql.raw('CREATE TABLE IF NOT EXISTS t (id INT)'));
      await db.execute(sql`SELECT 1`);
    });
    expect(h.executed).toEqual(['CREATE TABLE IF NOT EXISTS t (id INT)', 'SELECT 1']);
  });
});

describe('guardedExecute in an operator run with an applier', () => {
  it('hands DDL to the applier and does not run it', async () => {
    const { db, allowingDdl } = await load();
    const repair = recorder();
    const out = await allowingDdl(() => db.execute(sql.raw('CREATE TABLE IF NOT EXISTS t (id INT)')), repair);
    expect(out).toEqual([]);
    expect(repair.order).toEqual(['apply: CREATE TABLE IF NOT EXISTS t (id INT)']);
    expect(h.executed).toEqual([]);
  });

  it('flushes held-back DDL before any other query, which may read what it creates', async () => {
    const { db, allowingDdl } = await load();
    const repair = recorder();
    const rows = await allowingDdl(async () => {
      await db.execute(sql.raw('CREATE TABLE IF NOT EXISTS t (id INT)'));
      return db.execute(sql`INSERT INTO t (id) VALUES (${1}) ON CONFLICT DO NOTHING`);
    }, repair);
    expect(repair.order).toEqual(['apply: CREATE TABLE IF NOT EXISTS t (id INT)', 'flush']);
    expect(h.executed).toEqual(['INSERT INTO t (id) VALUES ($1) ON CONFLICT DO NOTHING']);
    expect(rows).toEqual([{ ok: 1 }]);
  });

  it('does not run the query when the flush fails, and rejects with the flush\'s reason', async () => {
    const { db, allowingDdl } = await load();
    const repair = { apply: async () => {}, flush: async () => { throw new Error('could not create unique index'); } };
    await expect(allowingDdl(() => db.execute(sql`SELECT 1`), repair)).rejects.toThrow('could not create unique index');
    expect(h.executed).toEqual([]);
  });

  it('treats DDL carrying parameters as a query: flushed first, then run as written', async () => {
    const { db, allowingDdl } = await load();
    const repair = recorder();
    await allowingDdl(() => db.execute(sql`CREATE TABLE IF NOT EXISTS t (id INT DEFAULT ${5})`), repair);
    expect(repair.order).toEqual(['flush']);
    expect(h.executed).toEqual(['CREATE TABLE IF NOT EXISTS t (id INT DEFAULT $1)']);
  });

  it('accepts a plain string as well as a sql object', async () => {
    const { db, allowingDdl } = await load();
    const repair = recorder();
    await allowingDdl(() => db.execute('CREATE INDEX IF NOT EXISTS i ON t (id)' as any), repair);
    expect(repair.order).toEqual(['apply: CREATE INDEX IF NOT EXISTS i ON t (id)']);
  });
});

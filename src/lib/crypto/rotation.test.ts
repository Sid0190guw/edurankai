// Recording a key rotation leaves a row for BOTH keys, even in a registry that never had the old one.
//
// ensureCryptoSchema() seeds only the key that is active when it first runs. By the time a rotation is
// recorded that is the new key, so the old key often has no row at all; an UPDATE then changed nothing
// while the endpoint answered "recorded", and the registry kept no trace of a key whose material is
// still needed to read existing data.
//
// The database is a fake registry held in memory. Nothing here opens a connection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({ keys: new Map<string, string>(), sent: [] as string[] }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql: raw, params } = new PgDialect().sqlToQuery(q);
      const text = raw.replace(/\s+/g, ' ').trim();
      world.sent.push(text);
      if (/^SELECT key_id, state FROM crypto_keys/.test(text)) {
        return [...world.keys].filter(([k]) => params.includes(k)).map(([key_id, state]) => ({ key_id, state }));
      }
      if (/^INSERT INTO crypto_keys/.test(text)) {
        const keyId = String(params[0]);
        if (/DO NOTHING/.test(text)) {
          if (!world.keys.has(keyId)) world.keys.set(keyId, 'active');
        } else {
          world.keys.set(keyId, /'rotating'/.test(text) ? 'rotating' : 'active');
        }
        return [];
      }
      return [];
    },
  },
}));

import { markRotating } from './keys';

// The first call also seeds the active key (INSERT ... ON CONFLICT DO NOTHING); that is not a write
// this function decided on, so it is left out.
const writes = () => world.sent.filter((s) => /^(INSERT|UPDATE|DELETE)/i.test(s) && !/DO NOTHING/.test(s));
const activeBefore = process.env.ACTIVE_DATA_KEY_ID;

beforeEach(() => {
  world.keys.clear();
  world.sent = [];
  process.env.ACTIVE_DATA_KEY_ID = 'k2';
});
afterEach(() => {
  if (activeBefore === undefined) delete process.env.ACTIVE_DATA_KEY_ID;
  else process.env.ACTIVE_DATA_KEY_ID = activeBefore;
});

describe('recording a key rotation', () => {
  it('writes the old key as rotating even when the registry had no row for it', async () => {
    expect(await markRotating('k1', 'k2')).toEqual({ ok: true });
    expect(world.keys.get('k1')).toBe('rotating');
    expect(world.keys.get('k2')).toBe('active');
  });

  it('moves an existing active key to rotating', async () => {
    world.keys.set('k1', 'active');
    expect(await markRotating('k1', 'k2')).toEqual({ ok: true });
    expect(world.keys.get('k1')).toBe('rotating');
    expect(world.keys.get('k2')).toBe('active');
  });

  it.each([['k1', 'old'], ['k2', 'new']])('refuses, and writes nothing, when the %s key (%s) is retired', async (retired) => {
    world.keys.set('k1', 'active');
    world.keys.set(retired, 'retired');
    world.sent = [];
    const r = await markRotating('k1', 'k2');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toMatch(/retired/);
    expect(writes()).toEqual([]);
    expect(world.keys.get(retired)).toBe('retired');
  });
});

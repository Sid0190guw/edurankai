// Every site switch on /admin/feature-flags is read by something. The catalog's own header tells how a
// switch once rendered with a working toggle while nothing on the site asked for it, so flipping it
// changed nothing. This pins the promise for every row, including the ones added later.
//
// And how a switch is read when the switches cannot be: featureSwitchState() says so (null), where
// isFeatureEnabled() answers the environment or the default. The database is a fake; nothing here
// opens a connection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({ rows: [] as any[], fail: null as null | { message: string; code?: string }, sent: [] as string[] }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      world.sent.push(text);
      if (text.startsWith('CREATE TABLE')) return [];
      if (world.fail) throw Object.assign(new Error('Failed query'), { cause: world.fail });
      return world.rows;
    },
  },
}));
vi.mock('@/lib/schema-bootstrap', () => ({ operatorRun: () => false }));

import { FLAG_CATALOG, featureSwitchState, isFeatureEnabled } from './feature-flags';
import { NOTICES_SWITCH } from './mail-notices-rule';

const SRC = resolve(__dirname, '..');
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|astro)$/.test(name) && !/\.test\.ts$/.test(name) && !p.endsWith('feature-flags.ts')) out.push(p);
  }
  return out;
}

describe('the site switches', () => {
  const text = sources(SRC).map((p) => readFileSync(p, 'utf8')).join('\n');

  it('each row is asked for by isFeatureEnabled() or featureSwitchState() somewhere outside the catalog', () => {
    for (const f of FLAG_CATALOG) {
      const asked = text.includes("isFeatureEnabled('" + f.key + "')") || text.includes("featureSwitchState('" + f.key + "')");
      expect(asked, f.key).toBe(true);
    }
  });

  it('keys and environment names are unique, and the recruitment switches default to off', () => {
    expect(new Set(FLAG_CATALOG.map((f) => f.key)).size).toBe(FLAG_CATALOG.length);
    expect(new Set(FLAG_CATALOG.map((f) => f.env)).size).toBe(FLAG_CATALOG.length);
    for (const f of FLAG_CATALOG.filter((x) => x.group === 'Recruitment')) expect(f.def, f.key).toBe(false);
    expect(FLAG_CATALOG.map((f) => f.key)).toContain('recruitmentSeatGate');
  });

  it('the switches for copies to personal addresses default to off: nothing is sent and nobody is asked until the owner turns them on', () => {
    expect(FLAG_CATALOG.find((f) => f.key === 'mailPersonalCopies')).toMatchObject({ env: 'MAIL_PERSONAL_COPIES', def: false, group: 'Mail' });
    expect(FLAG_CATALOG.find((f) => f.key === 'mailPersonalAddressAsk')).toMatchObject({ env: 'MAIL_PERSONAL_ADDRESS_ASK', def: false, group: 'Mail' });
    // The notices to the same addresses (src/lib/mail-notices.ts), by the name the engine reads.
    expect(FLAG_CATALOG.find((f) => f.key === NOTICES_SWITCH)).toMatchObject({ key: 'mailPersonalNotices', env: 'MAIL_PERSONAL_NOTICES', def: false, group: 'Mail' });
  });
});

describe('reading one switch strictly', () => {
  const ENV = 'FEATURE_RECRUITMENT_SEAT_GATE';
  let saved: string | undefined;
  beforeEach(() => { world.rows = []; world.fail = null; world.sent = []; saved = process.env[ENV]; delete process.env[ENV]; });
  afterEach(() => { if (saved === undefined) delete process.env[ENV]; else process.env[ENV] = saved; });

  it('an override wins, then the environment, then the default', async () => {
    world.rows = [{ key: 'recruitmentSeatGate', enabled: true }];
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(true);
    world.rows = [{ key: 'recruitmentSeatGate', enabled: false }];
    process.env[ENV] = 'on';
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(false);
    world.rows = [];
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(true);
    delete process.env[ENV];
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(false);
    expect(world.sent).toContain('SELECT key, enabled FROM feature_flags');
  });

  it('switches that cannot be read are unknown, never off; isFeatureEnabled answers the default instead', async () => {
    world.fail = { message: 'canceling statement due to statement timeout', code: '57014' };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await featureSwitchState('recruitmentSeatGate')).toBeNull();
    expect(await isFeatureEnabled('recruitmentSeatGate')).toBe(false);
    // Not swallowed: the reason is logged.
    expect(err.mock.calls.some((c) => String(c.join(' ')).includes('canceling statement due to statement timeout'))).toBe(true);
    err.mockRestore();
  });

  it('a table that is not there holds no override, so the environment and the default decide', async () => {
    world.fail = { message: 'relation "feature_flags" does not exist', code: '42P01' };
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(false);
    process.env[ENV] = 'yes';
    expect(await featureSwitchState('recruitmentSeatGate')).toBe(true);
  });

  it('a switch nobody catalogued is off, and nothing is read for it', async () => {
    expect(await featureSwitchState('noSuchSwitch')).toBe(false);
    expect(world.sent).toEqual([]);
  });
});

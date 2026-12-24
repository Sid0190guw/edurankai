// A request cannot keep its own audit row out of the table.
//
// Export rows now carry request text: a search term, a tag, a posted segment. Postgres refuses two
// things a JavaScript string can hold, U+0000 and a lone surrogate, and either one fails the insert,
// which logAudit swallows by design, so the row would be lost. logAudit cleans what it writes. These
// tests capture the insert and look at what would be stored.
//
// The database is a fake that records the insert. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  inserted: [] as any[],
  fail: null as null | Error,
}));

vi.mock('@/lib/db', () => ({
  db: {
    insert: () => ({
      values: async (row: any) => {
        if (world.fail) throw world.fail;
        world.inserted.push(row);
      },
    }),
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/logger', () => ({ trackError: async () => {} }));

import { logAudit } from './audit';

const NUL = String.fromCharCode(0);
const HIGH = String.fromCharCode(0xd83d);
const LOW = String.fromCharCode(0xde00);
const PAIR = HIGH + LOW;
const REPLACEMENT = String.fromCharCode(0xfffd);
const USER = 'a0000000-0000-4000-8000-000000000001';

/** What the jsonb column would be handed: drizzle serialises it with JSON.stringify. */
const asJson = (v: unknown) => JSON.stringify(v);

/**
 * True when `s` has no U+0000 and no lone surrogate. The UTF-8 encoder is the independent judge here:
 * it replaces a lone surrogate with U+FFFD, so a string that holds one does not survive the round trip.
 */
const storable = (s: string) => !s.includes(NUL) && Buffer.from(s, 'utf8').toString('utf8') === s;

/** Every key and every string value in `v`, at any depth. */
const texts = (v: unknown): string[] =>
  typeof v === 'string' ? [v]
    : Array.isArray(v) ? v.flatMap(texts)
      : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...texts(x)])
        : [];

beforeEach(() => {
  world.inserted = [];
  world.fail = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a diff holding text Postgres refuses', () => {
  it('is still written, with NUL dropped and each lone surrogate replaced', async () => {
    const result = await logAudit({
      userId: USER,
      action: 'export.mail_contacts',
      entity: 'mail_contacts',
      diff: {
        rows: 3,
        filter: { q: 'ann' + NUL + 'a', status: NUL, tag: 'x' + HIGH, list: LOW + 'y', emoji: 'ok' + PAIR },
        tags: ['a' + NUL, HIGH],
      },
    });

    expect(result).toEqual({ ok: true });
    expect(world.inserted).toHaveLength(1);
    const diff = world.inserted[0].diff;
    expect(diff).toEqual({
      rows: 3,
      filter: { q: 'anna', status: '', tag: 'x' + REPLACEMENT, list: REPLACEMENT + 'y', emoji: 'ok' + PAIR },
      tags: ['a', REPLACEMENT],
    });
    expect(texts(diff).every(storable)).toBe(true);
    // JSON.stringify writes a lone surrogate as an escape jsonb will not parse, and a NUL as \u0000.
    expect(asJson(diff)).not.toMatch(/\\u(0000|d[89ab][0-9a-f]{2}|d[c-f][0-9a-f]{2})/i);
  });

  it('cleans the text columns of NUL as well', async () => {
    await logAudit({ userId: USER, action: 'export' + NUL + '.x', entity: 'mail' + NUL, entityId: 'id' + NUL + '1' });
    expect(world.inserted[0]).toMatchObject({ action: 'export.x', entity: 'mail', entityId: 'id1', diff: null });
  });

  it('never lets a cleaned key overwrite one the caller wrote', async () => {
    await logAudit({
      userId: USER, action: 'a', entity: 'e',
      diff: { ['rows' + NUL]: 999, rows: 3, ['q' + NUL]: 'posted' },
    });
    expect(world.inserted[0].diff).toEqual({ rows: 3, q: 'posted' });

    // In the other order too.
    world.inserted = [];
    await logAudit({ userId: USER, action: 'a', entity: 'e', diff: { rows: 3, ['rows' + NUL]: 999 } });
    expect(world.inserted[0].diff).toEqual({ rows: 3 });
  });

  it('keeps a key named __proto__ as data, not as a prototype', async () => {
    const posted = JSON.parse('{"__proto__": {"polluted": "yes"}, "q": "a"}');
    await logAudit({ userId: USER, action: 'a', entity: 'e', diff: { segment: posted } });
    const segment = world.inserted[0].diff.segment;
    expect(Object.prototype.hasOwnProperty.call(segment, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(segment)).toBe(Object.prototype);
    expect(asJson(segment)).toBe('{"__proto__":{"polluted":"yes"},"q":"a"}');
    expect(({} as any).polluted).toBeUndefined();
  });
});

describe('a diff that is already storable', () => {
  it('is stored exactly as it was given', async () => {
    const when = new Date('2026-12-24T06:00:00.000Z');
    const diff = { rows: 2, truncated: false, sectionId: null, when, list: [1, 'two', { three: 3 }], name: 'Zoë ' + PAIR };
    await logAudit({ userId: USER, action: 'a', entity: 'e', diff });
    expect(world.inserted[0].diff).toEqual(diff);
    expect(world.inserted[0].diff.when).toBe(when);
  });

  it('is copied, never changed in the caller hands', async () => {
    const diff = { q: 'a' + NUL, nested: { t: HIGH } };
    await logAudit({ userId: USER, action: 'a', entity: 'e', diff });
    expect(diff).toEqual({ q: 'a' + NUL, nested: { t: HIGH } });
    expect(world.inserted[0].diff).not.toBe(diff);
  });
});

describe('a diff that cannot be walked to the end', () => {
  it('stores a marker where a value contains itself', async () => {
    const diff: any = { q: 'a' };
    diff.self = diff;
    const result = await logAudit({ userId: USER, action: 'a', entity: 'e', diff });
    expect(result.ok).toBe(true);
    expect(world.inserted[0].diff).toEqual({ q: 'a', self: '[not recorded: contains itself]' });
  });

  it('records the same object twice when it is shared rather than circular', async () => {
    const shared = { t: 'x' };
    await logAudit({ userId: USER, action: 'a', entity: 'e', diff: { a: shared, b: shared } });
    expect(world.inserted[0].diff).toEqual({ a: { t: 'x' }, b: { t: 'x' } });
  });

  it('stores a marker past 32 levels, and the levels above it', async () => {
    let deep: any = { leaf: 'x' + NUL };
    for (let i = 0; i < 40; i++) deep = { next: deep };
    const result = await logAudit({ userId: USER, action: 'a', entity: 'e', diff: deep });
    expect(result.ok).toBe(true);
    let at = world.inserted[0].diff;
    let levels = 0;
    while (at && typeof at === 'object') { at = at.next; levels++; }
    expect(levels).toBe(32);
    expect(at).toBe('[not recorded: nested more than 32 levels deep]');
    expect(texts(world.inserted[0].diff).every(storable)).toBe(true);
  });
});

describe('a write that fails anyway', () => {
  it('is reported with its cause, never thrown at the caller', async () => {
    world.fail = Object.assign(new Error('insert into "audit_log" ...'), { cause: { message: 'connection terminated' } });
    const result = await logAudit({ userId: USER, action: 'a', entity: 'e', diff: { q: NUL } });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('connection terminated');
  });
});

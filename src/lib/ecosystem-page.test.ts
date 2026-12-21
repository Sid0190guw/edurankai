import { beforeEach, describe, expect, it, vi } from 'vitest';

const seeds = vi.hoisted(() => ({
  ensureVisvambharaProduct: vi.fn(async () => {}),
  ensureAkashaQProduct: vi.fn(async () => {}),
  ensureSamarthProduct: vi.fn(async () => {}),
  ensureVentureCopy: vi.fn(async () => {}),
}));
vi.mock('@/lib/db', () => ({ db: { execute: () => { throw new Error('no database in this test'); } } }));
vi.mock('@/lib/products-seed', async (original) => ({ ...(await original<typeof import('@/lib/products-seed')>()), ...seeds }));

import { PRODUCT_DOMAINS } from '@/lib/product-domains';
import { VENTURE_SLUGS, openRolesFor } from './ecosystem-page';

const ALL = ['visvambhara', 'akasha-q', 'samarth', 'sancharan', 'sampark', 'sambandh'];
const called = () => Object.entries(seeds).filter(([, f]) => f.mock.calls.length > 0).map(([name]) => name);

describe('open roles on the venture list', () => {
  it('asks about every slug a venture has shipped under', () => {
    for (const d of PRODUCT_DOMAINS) for (const slug of [d.slug, ...d.aliases]) expect(VENTURE_SLUGS).toContain(slug);
  });
  it('takes the count of the slug itself', () => {
    expect(openRolesFor('aquintutor-ai', { 'aquintutor-ai': 4, aquintutor: 3 })).toBe(4);
    expect(openRolesFor('sancharan', { aquintutor: 3 })).toBe(0);
  });
  it('a slug nobody listed here still gets the roles of its own team, and only those', () => {
    expect(openRolesFor('aquintutor-schools', { aquintutor: 3, hei: 9 })).toBe(3);
    expect(openRolesFor('a-new-venture', { aquintutor: 3, hei: 9 })).toBe(0);
  });
});

describe('addMissingVentures', () => {
  let addMissingVentures: typeof import('./ecosystem-page').addMissingVentures;
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // It runs once per server, so each test needs a server of its own.
    vi.resetModules();
    ({ addMissingVentures } = await import('./ecosystem-page'));
  });

  it('sends nothing when every built-in venture is listed', async () => {
    expect(await addMissingVentures([...ALL, 'karate-support'])).toBe(false);
    expect(called()).toEqual([]);
  });
  it('writes only what is missing, and asks for the list to be read again', async () => {
    expect(await addMissingVentures(ALL.filter((s) => s !== 'samarth'))).toBe(true);
    expect(called()).toEqual(['ensureSamarthProduct']);
  });
  it('tries once per server, because a venture an admin has hidden is missing from the list for good', async () => {
    const listed = ALL.filter((s) => s !== 'sampark');
    expect(await addMissingVentures(listed)).toBe(true);
    expect(await addMissingVentures(listed)).toBe(false);
    expect(seeds.ensureVentureCopy).toHaveBeenCalledTimes(1);
  });
  it('does not hold the page when the database does not answer', async () => {
    seeds.ensureAkashaQProduct.mockImplementationOnce(() => new Promise(() => {}));
    const started = Date.now();
    expect(await addMissingVentures([], 30)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

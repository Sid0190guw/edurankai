// An employee opening and saving their own profile on a table that is older than its schema file.
//
// From August to December 2026 the live hr_employees had no `address` column. The read named it, so the
// page answered "We could not load your profile" for everybody, and no personal detail could be saved.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({ sent: [] as string[], person: null as any, columns: [] as string[] }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      world.sent.push(text);
      if (text.includes('to_regclass')) return [{ ok: true }];
      if (text.startsWith('SELECT to_jsonb(e)')) return world.person ? [{ person: world.person }] : [];
      if (text.startsWith('UPDATE hr_employees')) {
        if (/\baddress = /.test(text) && !world.columns.includes('address')) {
          throw Object.assign(new Error('Failed query: UPDATE ...'), { cause: Object.assign(new Error('column "address" of relation "hr_employees" does not exist'), { code: '42703' }) });
        }
        return [{ id: EMP }];
      }
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));

import { getProfile, savePersonal } from './profile';

const EMP = 'e0000000-0000-4000-8000-000000000001';
const USER = 'a0000000-0000-4000-8000-000000000001';
const form = { phone: '000', personalEmail: 'asha@example.org', dateOfBirth: '1999-02-03', nationality: 'Indian', city: 'Pune', state: 'Maharashtra', country: 'India' };

beforeEach(() => {
  world.sent = [];
  world.columns = [];
  world.person = { id: EMP, full_name: 'Asha Example', date_of_birth: '1999-02-03', city: 'Pune' };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the profile on a table with no address column', () => {
  it('opens, with an empty address', async () => {
    const p = await getProfile(EMP);
    expect(p?.personal.fullName).toBe('Asha Example');
    expect(p?.personal.dateOfBirth).toBe('1999-02-03');
    expect(p?.personal.address).toBe(null);
  });

  it('is read whether the driver returns the row parsed or as text', async () => {
    world.person = JSON.stringify(world.person);
    expect((await getProfile(EMP))?.personal.city).toBe('Pune');
  });

  it('saves the rest and says the address was not kept', async () => {
    const r = await savePersonal(EMP, { ...form, address: '1 Example Road' } as any, USER);
    expect(r).toMatchObject({ ok: false, changed: true });
    expect(r.error).toMatch(/except your address/i);
    expect(await savePersonal(EMP, form as any, USER)).toEqual({ ok: true, changed: true });
  });

  it('keeps the address once the column is there', async () => {
    world.columns = ['address'];
    expect(await savePersonal(EMP, { ...form, address: '1 Example Road' } as any, USER)).toEqual({ ok: true, changed: true });
    expect(world.sent.filter((s) => s.startsWith('UPDATE hr_employees'))).toHaveLength(1);
  });
});

it('nobody without an employee record is given an empty one', async () => {
  world.person = null;
  expect(await getProfile(EMP)).toBe(null);
});

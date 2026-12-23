// Nobody moves their own money: not crediting their own wallet, not deciding their own withdrawal,
// not releasing it, not confirming it as paid. The database and the organisation graph are fakes;
// nothing opens a connection.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const WD = '11111111-1111-4111-8111-111111111111';
const OWNER_EMP = '22222222-2222-4222-8222-222222222222';
const OWNER_USER = '33333333-3333-4333-8333-333333333333';
const HR_USER = '44444444-4444-4444-8444-444444444444';

const state = vi.hoisted(() => ({
  sent: [] as string[],
  status: 'pending',
  lookupFails: false,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      state.sent.push(text);
      const w = { id: WD, employee_id: OWNER_EMP, status: state.status, amount: '1500.00', currency: 'INR', account_number: '0000', ifsc: 'X', holder: 'H', upi_id: null };
      if (/^UPDATE hr_withdrawal/.test(text)) return [{ id: WD }];
      if (/FROM hr_withdrawal/.test(text)) return [w];
      return [];
    },
  },
}));
vi.mock('@/lib/auth/capability', () => ({ holdsCapability: () => true, decidesEveryRequest: () => true }));
vi.mock('@/lib/push', () => ({ sendPushToUser: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));
vi.mock('@/lib/org-graph', () => ({
  employeeRecordBelongsToUser: async (uid: string, empId: string) =>
    state.lookupFails ? { ok: false, belongs: false } : { ok: true, belongs: uid === OWNER_USER && empId === OWNER_EMP },
}));

import { decideWithdrawal, payWithdrawal, resolvePaying, ownMoneyRefusal } from './hr-wallet';

const owner = { id: OWNER_USER, role: 'hr', isActive: true };
const hr = { id: HR_USER, role: 'hr', isActive: true };
const wroteWithdrawal = () => state.sent.some((t) => /^UPDATE hr_withdrawal/.test(t));

beforeEach(() => {
  state.sent = [];
  state.status = 'pending';
  state.lookupFails = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('your own withdrawal', () => {
  it('cannot be decided by you, either way, and nothing is written', async () => {
    for (const d of ['approved', 'rejected'] as const) {
      const r = await decideWithdrawal(WD, owner, d, '');
      expect(r).toEqual({ ok: false, error: 'This withdrawal is yours, so someone else has to decide it.' });
    }
    expect(wroteWithdrawal()).toBe(false);
  });

  it('cannot be released by you', async () => {
    state.status = 'approved';
    const r = await payWithdrawal(WD, owner, 'manual-ref');
    expect(r).toEqual({ ok: false, error: 'This withdrawal is yours, so someone else has to release it.' });
    expect(wroteWithdrawal()).toBe(false);
  });

  it('cannot be confirmed as paid by you', async () => {
    state.status = 'paying';
    const r = await resolvePaying(WD, owner, 'paid', 'bank-ref');
    expect(r).toEqual({ ok: false, error: 'This withdrawal is yours, so someone else has to confirm it.' });
    expect(wroteWithdrawal()).toBe(false);
  });

  it('is refused when we cannot tell whose it is', async () => {
    state.lookupFails = true;
    const r = await decideWithdrawal(WD, hr, 'approved', '');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/could not confirm who you are/);
    expect(wroteWithdrawal()).toBe(false);
  });

  it('can still be decided by somebody else who holds the power', async () => {
    const r = await decideWithdrawal(WD, hr, 'approved', '');
    expect(r.ok).toBe(true);
    expect(wroteWithdrawal()).toBe(true);
  });
});

describe('your own wallet', () => {
  it('cannot be credited by you', async () => {
    expect(await ownMoneyRefusal(owner, OWNER_EMP, 'credit')).toBe('This wallet is yours, so someone else has to credit it.');
    expect(await ownMoneyRefusal(hr, OWNER_EMP, 'credit')).toBeNull();
  });

  it('is asked about on the admin page before any credit is written', () => {
    const page = readFileSync('src/pages/admin/hr/wallet/index.astro', 'utf8');
    const disburse = page.slice(page.indexOf("action === 'disburse'"));
    const ask = disburse.indexOf("ownMoneyRefusal(user, emp, 'credit')");
    expect(ask).toBeGreaterThan(-1);
    expect(ask).toBeLessThan(disburse.indexOf('await credit('));
  });
});

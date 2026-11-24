import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const dialect = new PgDialect();
const calls: string[] = [];
let answers: Array<(q: string) => any[] | null> = [];

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = dialect.sqlToQuery(q).sql;
      calls.push(text);
      for (const a of answers) { const r = a(text); if (r) return r; }
      return [];
    },
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));
vi.mock('@/lib/logger', () => ({ logEvent: () => {} }));

import { reinstateClosedHire, onApplicationStatusChange } from '@/lib/hr/sync';

const APP = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const EMP = '99999999-8888-7777-6666-555555555555';

beforeEach(() => { calls.length = 0; answers = []; });

describe('setting an application back to Hired', () => {
  it('reopens the record the withdrawal closed', async () => {
    answers = [
      (q) => q.includes('SELECT id, employee_code, is_active, exit_date') ? [{ id: EMP, employee_code: 'ERA-EMP-0001', is_active: false, exit_date: '2026-11-10' }] : null,
      (q) => q.includes("to_regclass('public.hr_separations')") ? [{ ok: false }] : null,
    ];
    const r = await reinstateClosedHire(APP, null);
    expect(r).toMatchObject({ ok: true, action: 'reinstated', employeeCode: 'ERA-EMP-0001', closedOn: '2026-11-10' });
    const upd = calls.find((c) => c.startsWith('\n        UPDATE hr_employees SET') || c.includes('UPDATE hr_employees SET'))!;
    expect(upd).toContain('is_active = true');
    expect(upd).toContain('exit_date = NULL');
    expect(upd).toContain("employment_status = 'active'");
    expect(upd).toContain('AND is_active = false');
  });

  it('never undoes a completed separation', async () => {
    answers = [
      (q) => q.includes('SELECT id, employee_code, is_active, exit_date') ? [{ id: EMP, employee_code: 'ERA-EMP-0002', is_active: false, exit_date: '2026-10-01' }] : null,
      (q) => q.includes("to_regclass('public.hr_separations')") ? [{ ok: true }] : null,
      (q) => q.includes('FROM hr_separations') ? [{ hit: 1 }] : null,
    ];
    const r = await reinstateClosedHire(APP, null);
    expect(r.action).toBe('separated');
    expect(calls.some((c) => c.includes('UPDATE hr_employees'))).toBe(false);
  });

  it('leaves an open record alone', async () => {
    answers = [(q) => q.includes('SELECT id, employee_code, is_active, exit_date') ? [{ id: EMP, employee_code: 'ERA-EMP-0003', is_active: true }] : null];
    expect((await reinstateClosedHire(APP, null)).action).toBe('open');
    expect(calls.some((c) => c.includes('UPDATE hr_employees'))).toBe(false);
  });

  it('the status sync reopens instead of reporting "already on the register"', async () => {
    answers = [
      (q) => q.includes('FROM applications a') ? [{ id: APP, email: 'x@example.org' }] : null,
      (q) => q.includes('SELECT id, employee_code FROM hr_employees WHERE application_id') ? [{ id: EMP, employee_code: 'ERA-EMP-0004' }] : null,
      (q) => q.includes('SELECT id, employee_code, is_active, exit_date') ? [{ id: EMP, employee_code: 'ERA-EMP-0004', is_active: false, exit_date: '2026-11-10' }] : null,
      (q) => q.includes("to_regclass('public.hr_separations')") ? [{ ok: false }] : null,
    ];
    const r = await onApplicationStatusChange(APP, 'hired', 'withdrawn', '');
    expect(r).toMatchObject({ ok: true, action: 'reinstated' });
  });
});

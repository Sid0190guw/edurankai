// Strikes, appeals and escalations: who may change a decision, and which flags count.
//
//   - Setting a decided appeal back to "pending" skipped every check, so whoever raised a flag could
//     undo an independent "overturned" and the flag counted as a strike again.
//   - A strike was "flagged_by_user_id IS NOT NULL", which deleting the raiser's account sets to NULL.
//   - An escalation row has no raiser, so the person who raised the strikes behind it could decide
//     the appeal against it.
//   - The profile badge, the register and the manager screen counted monitor warnings as strikes or
//     conduct notes.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PgDialect } from 'drizzle-orm/pg-core';

const RAISER = 'a0000000-0000-4000-8000-00000000000a';
const OTHER = 'b0000000-0000-4000-8000-00000000000b';
const SUBJECT = 'c0000000-0000-4000-8000-00000000000c';
const FLAG = 'f0000000-0000-4000-8000-00000000000f';

const world = vi.hoisted(() => ({
  sent: [] as string[],
  params: [] as { sql: string; params: any[] }[],
  row: null as null | { raised_by: string | null; subject_user: string | null; current_status: string; is_escalation: boolean; raised_a_strike: boolean },
}));

vi.mock('@/lib/ensure-once', () => ({ ensureBatch: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const built = new PgDialect().sqlToQuery(q);
      const text = built.sql.replace(/\s+/g, ' ').trim();
      world.sent.push(text);
      world.params.push({ sql: text, params: built.params });
      if (/^SELECT f\.flagged_by_user_id::text AS raised_by/.test(text)) return world.row ? [world.row] : [];
      if (/^UPDATE hr_employee_flags SET appeal_status/.test(text)) return [{ id: FLAG }];
      return [];
    },
  },
}));

import { setAppealStatus, personRaised, standingStrikes, escalationUnsupported } from './hr-flags';

const updates = () => world.sent.filter((s) => /^UPDATE hr_employee_flags SET appeal_status/.test(s));
const REASON = 'New evidence was produced at the hearing.';

beforeEach(() => {
  world.sent = [];
  world.params = [];
  world.row = { raised_by: RAISER, subject_user: SUBJECT, current_status: 'overturned', is_escalation: false, raised_a_strike: false };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('changing a decided appeal is a decision', () => {
  it('the raiser cannot set an overturned flag back to pending, with or without a reason', async () => {
    const bare = await setAppealStatus(FLAG, 'pending', '', { id: RAISER });
    expect(bare.ok).toBe(false);
    const reasoned = await setAppealStatus(FLAG, 'pending', REASON, { id: RAISER });
    expect(reasoned.ok).toBe(false);
    expect(reasoned.ok ? '' : reasoned.error).toMatch(/You raised this flag/);
    expect(updates()).toEqual([]);
  });

  it('somebody independent may reopen it, with a reason', async () => {
    const r = await setAppealStatus(FLAG, 'pending', REASON, { id: OTHER });
    expect(r).toEqual({ ok: true });
    expect(updates().length).toBe(1);
    // Only if nobody changed it meanwhile, and an empty note never wipes the recorded reason.
    expect(updates()[0]).toMatch(/AND COALESCE\(appeal_status, ''\) = \$\d+/);
    expect(updates()[0]).toMatch(/appeal_notes = COALESCE\(\$\d+, appeal_notes\)/);
  });

  it('lodging an appeal on an undecided flag needs no decider', async () => {
    world.row = { ...world.row!, current_status: '' };
    const r = await setAppealStatus(FLAG, 'pending', '');
    expect(r).toEqual({ ok: true });
  });

  it('nobody decides an appeal about themselves', async () => {
    const r = await setAppealStatus(FLAG, 'upheld', REASON, { id: SUBJECT });
    expect(r.ok ? '' : r.error).toMatch(/about you/);
  });

  it('whoever raised a strike behind an escalation cannot decide the appeal against it', async () => {
    world.row = { raised_by: null, subject_user: SUBJECT, current_status: 'pending', is_escalation: true, raised_a_strike: true };
    const r = await setAppealStatus(FLAG, 'upheld', REASON, { id: RAISER });
    expect(r.ok ? '' : r.error).toMatch(/strikes behind this escalation/);
    expect(updates()).toEqual([]);
  });

  it('recording the outcome already on record, with nothing new, changes nothing', async () => {
    const r = await setAppealStatus(FLAG, 'overturned', '', { id: OTHER });
    expect(r.ok).toBe(false);
  });
});

describe('which flags are strikes', () => {
  it('a person raised it if an account is linked, or a person is named once the account is gone', () => {
    const text = new PgDialect().sqlToQuery(personRaised('f') as any).sql;
    expect(text).toContain('f.flagged_by_user_id IS NOT NULL');
    expect(text).toContain("f.flagged_by_name !~* 'monitor'");
    expect(text).toContain("f.flagged_by_name <> 'System (auto-escalation)'");
    expect(text).toContain('COALESCE(f.is_escalation, false) = false');
    expect(() => personRaised('f; DROP TABLE x')).toThrow();
  });

  it('a flag raised without an account is recorded under a name that says it is a monitor', async () => {
    const { raiseFlag } = await import('./hr-flags');
    await raiseFlag({ employeeId: SUBJECT, breachType: 'hours_breach' as any, description: 'Short week.', flaggedByName: 'A Person' });
    await raiseFlag({ employeeId: SUBJECT, breachType: 'hours_breach' as any, description: 'Short week.' });
    await raiseFlag({ employeeId: SUBJECT, breachType: 'hours_breach' as any, description: 'Short week.', flaggedByName: 'Attendance monitor' });
    await raiseFlag({ employeeId: SUBJECT, breachType: 'hours_breach' as any, description: 'Short week.', flaggedByUserId: OTHER, flaggedByName: 'A Person' });
    const inserts = world.params.filter((p) => p.sql.startsWith('INSERT INTO hr_employee_flags'));
    expect(inserts.map((p) => p.params[6])).toEqual(['A Person (monitor)', 'Monitor', 'Attendance monitor', 'A Person']);
  });

  it('counts level-1 flags a person raised that still stand, and nothing else', () => {
    const flags = [
      { level: 1, is_escalation: false, person_raised: true, appeal_status: null },
      { level: 1, is_escalation: false, person_raised: true, appeal_status: 'upheld' },
      { level: 1, is_escalation: false, person_raised: true, appeal_status: 'overturned' },
      { level: 1, is_escalation: false, person_raised: false, appeal_status: null },
      { level: 2, is_escalation: true, person_raised: false, appeal_status: null },
    ];
    expect(standingStrikes(flags)).toBe(2);
  });

  it('marks an escalation with fewer than three standing strikes behind it', () => {
    expect(escalationUnsupported({ is_escalation: true, strikes_behind: 0 })).toBe(true);
    expect(escalationUnsupported({ isEscalation: true, strikesBehind: 3 })).toBe(false);
    expect(escalationUnsupported({ is_escalation: true, strikes_behind: 1, appeal_status: 'overturned' })).toBe(false);
    expect(escalationUnsupported({ is_escalation: false, strikes_behind: null })).toBe(false);
  });

  it('the escalation rule, the profile badge and the manager screen all use the same test', () => {
    const lib = readFileSync(new URL('./hr-flags.ts', import.meta.url), 'utf8');
    expect(lib).toMatch(/AND COALESCE\(appeal_status, ''\) <> 'overturned'\s+AND \$\{personRaised\(\)\}/);
    const profile = readFileSync(new URL('../pages/admin/hr/employees/[id].astro', import.meta.url), 'utf8');
    expect(profile).toContain('const l1count = standingStrikes(flags);');
    expect(profile).not.toContain('auto-fills from policy');
    const mgr = readFileSync(new URL('./manager-intelligence/read.ts', import.meta.url), 'utf8');
    expect(mgr).toMatch(/AND \$\{personRaised\('f'\)\}\) AS informal_notes/);
  });
});

describe('a notice about yourself', () => {
  it('cannot be withdrawn by you', () => {
    const lib = readFileSync(new URL('./hr/conduct-notices.ts', import.meta.url), 'utf8');
    const fn = lib.slice(lib.indexOf('export async function withdrawNotice'));
    expect(fn.slice(0, fn.indexOf('UPDATE hr_conduct_notices'))).toMatch(/n\.employeeUserId === by\.id/);
  });
});

// A day somebody asks to have put right: the times they typed, the hours they end up with, and a
// request whose approval stopped before it reached anybody.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  correction: null as any,
  recorded: null as any,
  failReads: false,
  failApprovals: false,
  instance: null as any,
  start: null as any,
  resume: null as any,
  resumed: [] as string[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql, params } = new PgDialect().sqlToQuery(q);
      const text = sql.replace(/\s+/g, ' ').trim();
      world.sent.push({ text, params });
      if (text.includes('::date::text AS d')) return [{ d: '2026-12-21' }];
      if (text.startsWith('INSERT INTO hr_attendance_corrections')) return [{ id: ID }];
      if (text.includes('FROM hr_attendance_corrections')) {
        if (world.failReads) throw new Error('connection failure');
        return world.correction ? [world.correction] : [];
      }
      if (text.includes('FROM hr_attendance WHERE')) return world.recorded ? [world.recorded] : [];
      return [];
    },
  },
}));
vi.mock('./attendance-schema', () => ({ ensureAttendanceSchema: async () => {}, ensureWorkingTimeSchema: async () => {} }));
vi.mock('./workflow', () => ({
  instanceForRecord: async () => world.instance,
  instancesForRecords: async (_domain: string, ids: string[]) => {
    if (world.failApprovals) throw new Error('connection failure');
    return new Map(world.instance ? ids.map((id) => [id, world.instance]) : []);
  },
  startWorkflow: async () => world.start,
  resumeWorkflow: async (id: string) => { world.resumed.push(id); return world.resume; },
}));

import { applyCorrection, correctedDay, correctionsForRead, requestCorrection, resendCorrection } from './attendance';

const ID = 'c0000000-0000-4000-8000-000000000001';
const EMP = 'e0000000-0000-4000-8000-000000000001';
const OTHER = 'e0000000-0000-4000-8000-000000000002';
const USER = 'a0000000-0000-4000-8000-000000000001';
const FLOW = 'f0000000-0000-4000-8000-000000000001';

const row = (over: any = {}) => ({
  id: ID, employee_id: EMP, employee_name: 'Asha Example', work_date: '2026-12-18', requested_status: null,
  requested_clock_in: null, requested_clock_out: null, reason: 'The site was down.', requested_by_user_id: USER,
  applied_at: null, withdrawn_at: null, created_at: '2026-12-21T06:00:00Z', ...over,
});
const sentTo = (start: string) => world.sent.find((s) => s.text.startsWith(start));

beforeEach(() => {
  Object.assign(world, {
    sent: [], correction: row(), recorded: null, failReads: false, failApprovals: false, instance: null, resumed: [],
    start: { ok: true, instanceId: FLOW, state: 'pending', changed: true, haltReason: null },
    resume: { ok: true, instanceId: FLOW, state: 'pending', changed: true },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the times somebody types', () => {
  it('are converted from the working zone, not read as UTC', async () => {
    const r = await requestCorrection({ employeeId: EMP, workDate: '2026-12-18', clockInHm: '09:00', clockOutHm: '18:15', reason: 'The site was down.', requestedByUserId: USER });
    expect(r.ok).toBe(true);
    const insert = sentTo('INSERT INTO hr_attendance_corrections')!;
    expect(insert.text.match(/::timestamp AT TIME ZONE/g)).toHaveLength(2);
    expect(insert.text).not.toMatch(/::timestamptz/);
    expect(insert.params).toEqual(expect.arrayContaining(['2026-12-18 09:00:00', '2026-12-18 18:15:00', 'Asia/Kolkata']));
  });
});

describe('requests filed before the time zone was fixed', () => {
  // 09:00 and 18:00 typed in India, stored as 09:00 and 18:00 UTC.
  const old = { requested_clock_in: '2026-12-18T09:00:00Z', requested_clock_out: '2026-12-18T18:00:00Z', typed_as_utc: true };

  it('are read as the time the person typed', async () => {
    world.correction = row(old);
    const [c] = (await correctionsForRead(EMP)).list;
    expect([c.requestedClockIn, c.requestedClockOut]).toEqual(['2026-12-18T03:30:00.000Z', '2026-12-18T12:30:00.000Z']);
    world.correction = row({ ...old, typed_as_utc: false });
    expect((await correctionsForRead(EMP)).list[0].requestedClockIn).toBe('2026-12-18T09:00:00.000Z');
  });

  it('are applied as nine hours, not fourteen and a half', async () => {
    world.correction = row({ ...old, requested_clock_in: null });
    world.recorded = { clock_in: '2026-12-18T03:30:00Z', clock_out: null, break_minutes: 0, work_hours: '0.00', status: 'present' };
    world.instance = { id: FLOW, state: 'approved' };
    expect((await applyCorrection(ID)).ok).toBe(true);
    const write = sentTo('INSERT INTO hr_attendance ')!;
    expect(write.params).toEqual(expect.arrayContaining(['2026-12-18T12:30:00.000Z', 9]));
  });

  it('are told apart by a mark that a new request does not carry, and only until a fixed date', async () => {
    await requestCorrection({ employeeId: EMP, workDate: '2026-12-18', clockInHm: '09:00', reason: 'The site was down.' });
    expect(sentTo('INSERT INTO hr_attendance_corrections')!.text).toContain("date_trunc('second', NOW())");
    await correctionsForRead(EMP);
    const read = sentTo('SELECT c.*')!;
    expect(read.text).toContain("c.created_at < '2027-01-01T00:00:00Z'::timestamptz AND c.created_at <> date_trunc('second', c.created_at)");
    expect(read.params).toEqual([EMP, 30]);
  });
});

describe('the day an approved correction leaves behind', () => {
  const nine = '2026-12-18T03:30:00.000Z';
  const six = '2026-12-18T12:30:00.000Z';
  const recorded = (over: any = {}) => ({ clockIn: nine, clockOut: null, breakMinutes: 0, hours: 0, status: 'present', ...over });

  it('works out the hours of a forgotten check-out from the check-in already recorded', () => {
    expect(correctedDay(recorded(), { clockIn: null, clockOut: six, status: null })).toEqual({ clockIn: nine, clockOut: six, hours: 9, status: 'present' });
    expect(correctedDay(recorded({ breakMinutes: 45 }), { clockIn: null, clockOut: six, status: null }).hours).toBe(8.3);
  });

  it('fills a day that was never recorded', () => {
    expect(correctedDay(null, { clockIn: nine, clockOut: six, status: null })).toEqual({ clockIn: nine, clockOut: six, hours: 9, status: 'present' });
  });

  it('keeps the hours when only the status changes, and the status when only the times do', () => {
    const whole = recorded({ clockOut: six, hours: 9 });
    expect(correctedDay(whole, { clockIn: null, clockOut: null, status: 'wfh' })).toMatchObject({ hours: 9, status: 'wfh' });
    expect(correctedDay({ ...whole, status: 'wfh' }, { clockIn: null, clockOut: six, status: null }).status).toBe('wfh');
    expect(correctedDay(recorded({ clockIn: null, status: 'absent' }), { clockIn: nine, clockOut: six, status: null }).status).toBe('present');
  });

  it('never invents hours from times that do not make a day', () => {
    expect(correctedDay(recorded({ clockIn: six }), { clockIn: null, clockOut: nine, status: null }).hours).toBe(0);
    expect(correctedDay(null, { clockIn: null, clockOut: six, status: null }).hours).toBe(0);
  });

  it('is what gets written, and only once the engine says approved', async () => {
    world.correction = row({ requested_clock_out: six });
    world.recorded = { clock_in: nine, clock_out: null, break_minutes: 0, work_hours: '0.00', status: 'wfh' };
    world.instance = { id: FLOW, state: 'pending' };
    expect((await applyCorrection(ID)).ok).toBe(false);
    expect(sentTo('INSERT INTO hr_attendance ')).toBeUndefined();

    world.instance = { id: FLOW, state: 'approved' };
    expect(await applyCorrection(ID)).toMatchObject({ ok: true, changed: true });
    const write = sentTo('INSERT INTO hr_attendance ')!;
    expect(write.params).toEqual(expect.arrayContaining([9, 'wfh']));
    expect(sentTo('UPDATE hr_attendance_corrections SET applied_at')).toBeDefined();
  });
});

describe('a request nobody has', () => {
  it('goes to the manager once one is recorded', async () => {
    world.start = { ok: true, instanceId: FLOW, state: 'halted', changed: false, haltReason: 'No manager is recorded.' };
    expect(await resendCorrection(ID, EMP, USER)).toMatchObject({ ok: true, state: 'pending', haltReason: null });
    expect(world.resumed).toEqual([FLOW]);
  });

  it('says what is still missing when the route has not changed', async () => {
    world.start = { ok: true, instanceId: FLOW, state: 'halted', changed: false, haltReason: 'No manager is recorded.' };
    world.resume = { ok: false, error: 'No manager is recorded.', haltReason: 'No manager is recorded.' };
    expect(await resendCorrection(ID, EMP, USER)).toMatchObject({ ok: true, state: 'halted', haltReason: 'No manager is recorded.' });
  });

  it('is started if the approval was never created, and not asked about twice in one go', async () => {
    expect(await resendCorrection(ID, EMP, USER)).toMatchObject({ ok: true, state: 'pending' });
    world.start = { ok: true, instanceId: FLOW, state: 'halted', changed: true, haltReason: 'No manager is recorded.' };
    expect(await resendCorrection(ID, EMP, USER)).toMatchObject({ ok: true, state: 'halted' });
    expect(world.resumed).toEqual([]);
  });

  it('can only be sent by the person whose day it is, and not after it was withdrawn', async () => {
    expect((await resendCorrection(ID, OTHER, USER)).ok).toBe(false);
    world.correction = row({ withdrawn_at: '2026-12-21T07:00:00Z' });
    expect((await resendCorrection(ID, EMP, USER)).ok).toBe(false);
    expect((await resendCorrection('nonsense', EMP, USER)).ok).toBe(false);
  });

  it('is not what a request is called when its approval could not be read', async () => {
    world.instance = { id: FLOW, state: 'pending' };
    expect((await correctionsForRead(EMP)).list[0]).toMatchObject({ workflow: { state: 'pending' }, approvalUnread: false });
    world.failApprovals = true;
    expect(await correctionsForRead(EMP)).toMatchObject({ ok: true, list: [{ workflow: null, approvalUnread: true }] });
    expect((await applyCorrection(ID)).error).toContain('could not be read');
    expect(sentTo('INSERT INTO hr_attendance ')).toBeUndefined();
  });

  it('a list that could not be read is not an empty list', async () => {
    world.failReads = true;
    expect(await correctionsForRead(EMP)).toEqual({ ok: false, list: [] });
    world.failReads = false;
    world.correction = null;
    expect(await correctionsForRead(EMP)).toEqual({ ok: true, list: [] });
  });
});

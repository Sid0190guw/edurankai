// A day that could not be read is not an empty day.
//
// In December 2026 the database refused reads for minutes at a time. Every screen that asked for
// today's punches then got an empty list, so people who were clocked in were told "Not checked in yet",
// "You are not checked in, so there is nothing to check out of", or were allowed to check in twice.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({ sent: [] as string[], punches: null as any[] | null }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      world.sent.push(text);
      if (text.includes('::date::text AS d')) return [{ d: '2026-12-21' }];
      if (/^SELECT event_type, event_time FROM hr_clock_events/.test(text)) {
        if (!world.punches) throw new Error('connection failure');
        return world.punches;
      }
      return [];
    },
    transaction: async () => { throw new Error('nothing should be written'); },
  },
}));
vi.mock('./attendance-schema', () => ({ ensureAttendanceSchema: async () => {}, ensureWorkingTimeSchema: async () => {} }));
vi.mock('./push', () => ({ sendPushToUser: async () => {} }));

import { dayAgainstShift, punch, punchesOnRead } from './attendance';
import { completeClockOut } from './attendance-verify-clockout';

const EMP = 'e0000000-0000-4000-8000-000000000001';
const USER = 'a0000000-0000-4000-8000-000000000001';
const wrote = () => world.sent.filter((s) => /^(INSERT|UPDATE|DELETE)/i.test(s));

beforeEach(() => {
  world.sent = [];
  world.punches = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('when today cannot be read', () => {
  it('the read says so instead of returning a day with no punches', async () => {
    expect((await punchesOnRead(EMP, '2026-12-21')).ok).toBe(false);
    world.punches = [];
    expect(await punchesOnRead(EMP, '2026-12-21')).toEqual({ ok: true, punches: [] });
  });

  it.each(['clock_in', 'break_start'] as const)('a %s is refused as unreadable, and nothing is written', async (kind) => {
    const r = await punch(EMP, kind);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/could not read today/i);
    expect(r.error).not.toMatch(/check in first/i);
    expect(wrote()).toEqual([]);
  });

  it('clocking out does not tell somebody they were never clocked in', async () => {
    const r = await completeClockOut({ employeeId: EMP, userId: USER, submission: { typed: 'Visited two schools and wrote up the notes.' } } as any);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/could not read today/i);
    expect(r.error).not.toMatch(/not checked in/i);
    expect(wrote()).toEqual([]);
  });

  it('a claim for extra hours is not answered with "you did not work"', async () => {
    expect(await dayAgainstShift(EMP, '2026-12-21')).toBe(null);
  });
});

describe('when it can', () => {
  it('a second check-in is still refused for the real reason', async () => {
    world.punches = [{ event_type: 'clock_in', event_time: '2026-12-21T03:30:00Z' }];
    expect((await punch(EMP, 'clock_in')).error).toMatch(/already checked in/i);
    expect(wrote()).toEqual([]);
  });
});

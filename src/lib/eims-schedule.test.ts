// "This week", for a schedule, is the week in India.
//
// Staff plan their weeks in India, UTC+5:30. The past-week refusal in proposeSchedule() and the weeks
// /portal/employee/schedule offers both used the UTC date, so from Monday 00:00 to 05:30 in India
// they treated the week that had just ended as the current one: the page offered it and the engine
// accepted a plan for it.
//
// The database is a fake that records every statement. Nothing here opens a connection.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ sent: 0 }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async () => { world.sent += 1; return []; },
    transaction: async () => { throw new Error('nothing should be written'); },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));

import { proposeSchedule, plannableWeeks } from './eims-schedule';
import { civilToday } from './page-safety';

const EMP = 'e0000000-0000-4000-8000-000000000001';

/** Monday 28 December 2026, 00:30 in India. Still Sunday 27 December, 19:00, in UTC. */
const MONDAY_0030_IST = '2026-12-27T19:00:00.000Z';
/** Sunday 27 December 2026, 23:00 in India. Both calendars still agree it is Sunday. */
const SUNDAY_2300_IST = '2026-12-27T17:30:00.000Z';

const at = (instant: string) => {
  world.sent = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
};

afterEach(() => { vi.useRealTimers(); });

describe('the week a schedule is planned for', () => {
  it('turns over at midnight in India, not at 05:30', () => {
    at(MONDAY_0030_IST);
    expect(civilToday()).toBe('2026-12-28');
    // The date the old code used, still on Sunday.
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-27');
  });

  it('refuses a plan for the week that has just ended in India, before reading anything', async () => {
    at(MONDAY_0030_IST);
    const r = await proposeSchedule({ employeeId: EMP, weekStart: '2026-12-21', entries: [] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('not for a week that has already passed');
    expect(world.sent).toBe(0);
  });

  it('still takes the week that has just begun', async () => {
    at(MONDAY_0030_IST);
    const r = await proposeSchedule({ employeeId: EMP, weekStart: '2026-12-28', entries: [] });
    // Refused by the next check, which is about the plan itself, not by the week.
    expect(r.error).not.toContain('already passed');
    expect(r.error).toContain('Add at least one activity');
  });

  it('does not close the week early on Sunday night', async () => {
    at(SUNDAY_2300_IST);
    const r = await proposeSchedule({ employeeId: EMP, weekStart: '2026-12-21', entries: [] });
    expect(r.error).not.toContain('already passed');
  });

  it('offers the new week first, from the same India date the engine uses', () => {
    at(MONDAY_0030_IST);
    expect(plannableWeeks(civilToday(), 5)[0]).toBe('2026-12-28');
    const page = readFileSync('src/pages/portal/employee/schedule/index.astro', 'utf8');
    expect(page).toContain('const today = civilToday();');
    expect(page).not.toContain('isoDate(new Date())');
    const engine = readFileSync('src/lib/eims-schedule.ts', 'utf8');
    expect(engine).toContain('const thisWeek = weekStartOf(civilToday());');
    expect(engine).not.toContain('isoDate(new Date())');
  });
});

// src/lib/hr/scheduled-pre.test.ts — the lapse sweep takes the assessment /api/cron/hr-sweep already
// made, so the sweep and the absence switch (src/lib/hr/absence-switch.ts) judge the same days from one
// read. Without one it assesses for itself, as it always did.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ calls: [] as number[], result: null as any }));

vi.mock('@/lib/attendance-lapse', () => ({
  DEFAULT_LAPSE_DAYS: 9,
  WARN_AT_DAYS: [5, 7],
  assessAll: async (threshold: number) => { world.calls.push(threshold); return world.result; },
}));

import { runAttendanceLapseSweep } from './scheduled';

const clear = (employeeId: string) => ({ employeeId, days: 1, state: 'clear', dates: ['2027-01-06'], skipped: null, threshold: 9 });

beforeEach(() => {
  world.calls = [];
  world.result = { rows: [clear('a'), clear('b'), clear('c')], error: null, truncated: false, note: null };
});

describe('the lapse sweep and the assessment it is handed', () => {
  it('uses the assessment it is handed and reads nothing again', async () => {
    const pre = { rows: [clear('x'), clear('y')], error: null, truncated: false, note: null };
    const r = await runAttendanceLapseSweep(undefined, pre as any);
    expect(world.calls).toEqual([]);
    expect(r).toMatchObject({ ok: true, assessed: 2, raised: 0 });
  });

  it('a failed assessment it is handed is a failed sweep, not an empty one', async () => {
    const r = await runAttendanceLapseSweep(undefined, { rows: [], error: 'the register could not be read', truncated: false, note: null });
    expect(world.calls).toEqual([]);
    expect(r).toMatchObject({ ok: false, assessed: 0, errors: ['Assessment could not run: the register could not be read'] });
  });

  it('without one it assesses for itself', async () => {
    const r = await runAttendanceLapseSweep();
    expect(world.calls).toEqual([9]);
    expect(r.assessed).toBe(3);
  });
});

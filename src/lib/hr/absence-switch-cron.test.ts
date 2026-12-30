// src/lib/hr/absence-switch-cron.test.ts — /api/cron/hr-sweep runs the absence switch after the lapse
// sweep, over ONE assessment, so the two can never disagree about a day. The route is driven here with
// its five collaborators replaced; each of them is tested in its own file. Kept in src/lib because
// anything under src/pages becomes a route.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  authorized: true,
  assessCalls: 0,
  assessment: null as any,
  sweepPre: [] as any[],
  switchPre: [] as any[],
  planCalls: [] as any[],
  cronRuns: [] as string[],
  outcomes: [] as any[],
  settings: null as any,
  sweep: null as any,
  run: null as any,
  plan: null as any,
}));

vi.mock('@/lib/auth/cron-auth', () => ({ isCronAuthorized: () => world.authorized }));
vi.mock('@/lib/observability-health', () => ({
  withCronRun: async (path: string, fn: () => Promise<{ outcome?: any; value: any }>) => {
    world.cronRuns.push(path);
    const { outcome, value } = await fn();
    world.outcomes.push(outcome);
    return value;
  },
}));
vi.mock('@/lib/attendance-lapse', () => ({
  assessAll: async () => { world.assessCalls += 1; return world.assessment; },
}));
vi.mock('@/lib/hr/scheduled', () => ({
  runAttendanceLapseSweep: async (_t: unknown, pre: unknown) => { world.sweepPre.push(pre); return world.sweep; },
  lapseNoticesFor: () => [{ kind: 'warning' }, { kind: 'lapsed' }],
}));
vi.mock('@/lib/hr/absence-switch', () => ({
  readSwitchSettings: async () => world.settings,
  planAbsenceSwitch: async (o: any) => { world.planCalls.push(o); return world.plan; },
  runAbsenceSwitch: async (o: any) => { world.switchPre.push(o?.pre); return world.run; },
}));

import { GET, POST } from '../../pages/api/cron/hr-sweep';

const call = async (handler: any, path = '/api/cron/hr-sweep') => {
  const url = new URL('https://www.example.org' + path);
  const res: Response = await handler({ request: new Request(url), url });
  return { status: res.status, body: await res.json() };
};

const SWEEP_OK = { ok: true, assessed: 4, warned: 1, lapsed: 0, raised: 1, alreadyRaised: 0, failed: 0, errors: [] };
const RUN_OK = { ok: true, on: true, setUp: true, assessed: 4, switchedOff: 1, warned: 2, alreadyDone: 0, failed: 0, errors: [], note: null };

beforeEach(() => {
  world.authorized = true;
  world.assessCalls = 0;
  world.assessment = { rows: [{ employeeId: 'x' }], error: null, truncated: false, note: null };
  world.sweepPre = [];
  world.switchPre = [];
  world.planCalls = [];
  world.cronRuns = [];
  world.outcomes = [];
  world.settings = { read: true, tableMissing: false, on: true, countFrom: '2027-01-01', error: null };
  world.sweep = { ...SWEEP_OK };
  world.run = { ...RUN_OK };
  world.plan = { ok: true, error: null, decisions: [{ kind: 'switch_off' }, { kind: 'warn' }, { kind: 'warn' }, { kind: 'none' }] };
});

describe('/api/cron/hr-sweep and the absence switch', () => {
  it('refuses without the cron secret, before it reads or records anything', async () => {
    world.authorized = false;
    expect(await call(GET)).toEqual({ status: 401, body: { ok: false, error: 'unauthorized' } });
    expect(world.assessCalls).toBe(0);
    expect(world.cronRuns).toEqual([]);
  });

  it('assesses once and hands the same assessment to the lapse sweep and to the switch', async () => {
    const r = await call(POST);
    expect(r.status).toBe(200);
    expect(world.assessCalls).toBe(1);
    expect(world.sweepPre).toEqual([world.assessment]);
    expect(world.switchPre).toEqual([world.assessment]);
    expect(world.sweepPre[0]).toBe(world.switchPre[0]);
    expect(r.body.absenceSwitch).toEqual(RUN_OK);
    expect(world.outcomes[0].detail).toContain('absence switch: 1 switched off, 2 warned, 0 failed');
  });

  it('a switch that failed for somebody makes the run a partial one, and counts the failure', async () => {
    world.run = { ...RUN_OK, ok: false, failed: 1, errors: ['someone: the mail server was unreachable'] };
    const r = await call(GET);
    expect(r.status).toBe(207);
    expect(r.body.ok).toBe(false);
    expect(world.outcomes[0]).toMatchObject({ failed: 1, succeeded: 3, errorMessage: 'someone: the mail server was unreachable' });
  });

  it('says when the switch is off or not set up, in the run\u2019s own line', async () => {
    world.run = { ...RUN_OK, on: false, switchedOff: 0, warned: 0, note: 'The switch is off, so nobody was switched off or warned.' };
    await call(GET);
    expect(world.outcomes[0].detail).toContain('absence switch off');
    world.run = { ...RUN_OK, on: false, setUp: false, switchedOff: 0, warned: 0 };
    await call(GET);
    expect(world.outcomes[1].detail).toContain('absence switch not set up');
  });

  it('a failed assessment fails the run, and the switch is still told so it reports why it did nothing', async () => {
    world.sweep = { ...SWEEP_OK, ok: false, assessed: 0, errors: ['the register could not be read'] };
    world.run = { ...RUN_OK, ok: false, switchedOff: 0, warned: 0, errors: ['The attendance assessment could not run.'] };
    const r = await call(GET);
    expect(r.status).toBe(500);
    expect(r.body.ok).toBe(false);
    expect(world.outcomes[0]).toMatchObject({ status: 'failed', errorMessage: 'the register could not be read' });
  });

  it('a dry run counts what the switch would do, writes nothing, and records no run', async () => {
    const r = await call(GET, '/api/cron/hr-sweep?dry=1');
    expect(r.status).toBe(200);
    expect(r.body.absenceSwitch).toEqual({ on: true, setUp: true, wouldSwitchOff: 1, wouldWarn: 2, error: null });
    expect(world.planCalls).toEqual([{ pre: world.assessment, countFrom: '2027-01-01' }]);
    expect(world.switchPre).toEqual([]);
    expect(world.sweepPre).toEqual([]);
    expect(world.cronRuns).toEqual([]);
    // Counts only: never a list of who has stopped turning up.
    expect(JSON.stringify(r.body)).not.toContain('employeeId');
  });

  it('a dry run with the switch off plans nothing', async () => {
    world.settings = { read: true, tableMissing: false, on: false, countFrom: null, error: null };
    const r = await call(GET, '/api/cron/hr-sweep?dry=1');
    expect(r.body.absenceSwitch).toEqual({ on: false, setUp: true, wouldSwitchOff: 0, wouldWarn: 0, error: null });
    expect(world.planCalls).toEqual([]);
  });
});

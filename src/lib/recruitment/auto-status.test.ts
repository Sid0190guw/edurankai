// The vacancy lifecycle: which vacancies fill on their own, what each screen says about it, and the daily
// run that fills them once the owner switches it on. The database is a fake that answers by what each
// statement asks, and the audit log and the notices are recorders: nothing here opens a connection. Every
// id is made up, and no person is named.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Fail = { code: string; message: string };

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  roles: [] as any[],
  holders: [] as any[],
  reqs: [] as any[],
  flags: [] as any[],
  fail: {} as Record<string, Fail | undefined>,
  updateRows: null as null | any[],
  audits: [] as any[],
  auditOk: true,
  notices: [] as any[],
  onReRead: null as null | ((roleId: string) => void),
  afterUpdate: null as null | (() => void),
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const boom = (text: string, f: Fail) => Object.assign(new Error('Failed query: ' + text), { cause: f });
  const exec = async (q: any) => {
    const r = dialect.sqlToQuery(q);
    const text = r.sql.replace(/\s+/g, ' ').trim();
    const params = r.params;
    world.queries.push({ text, params });
    const only = params.find((p) => typeof p === 'string' && UUID.test(p)) as string | undefined;
    const mine = (rows: any[], key: string) => (only ? rows.filter((x) => x[key] === only) : rows);
    if (/^CREATE TABLE IF NOT EXISTS feature_flags/.test(text)) return [];
    if (/^SELECT key, enabled FROM feature_flags/.test(text)) {
      if (world.fail.flags) throw boom(text, world.fail.flags);
      return world.flags;
    }
    if (/^INSERT INTO feature_flags/.test(text)) {
      if (world.fail.setFlag) throw boom(text, world.fail.setFlag);
      return [];
    }
    if (/^SELECT r\.id::text AS id, r\.slug/.test(text)) {
      if (only && world.onReRead) world.onReRead(only);
      const f = only ? world.fail.roleAgain : world.fail.roles;
      if (f) throw boom(text, f);
      return mine(world.roles, 'id');
    }
    if (/FROM hr_employees/.test(text)) {
      if (world.fail.joiners) throw boom(text, world.fail.joiners);
      return mine(world.holders, 'role_id');
    }
    if (/^WITH latest_offer AS/.test(text)) {
      if (world.fail.offers) throw boom(text, world.fail.offers);
      return mine(world.holders, 'role_id').filter((h) => h.offer_id)
        .map((h) => ({ ...h, joining_date: null, employment_status: null, exit_date: null, employed: false }));
    }
    if (/FROM hiring_requisitions/.test(text)) {
      if (world.fail.reqs) throw boom(text, world.fail.reqs);
      return mine(world.reqs, 'opened_role_id');
    }
    if (/^UPDATE roles SET/.test(text)) {
      const out = world.updateRows ?? [{ id: params[2] }];
      if (world.afterUpdate) world.afterUpdate();
      return out;
    }
    if (/^INSERT INTO recruit_vacancy_events/.test(text)) {
      if (world.fail.events) throw boom(text, world.fail.events);
      return [];
    }
    return [];
  };
  return { db: { execute: exec, transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ execute: exec }) } };
});
vi.mock('@/lib/schema-bootstrap', () => ({ operatorRun: () => false }));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { world.audits.push(a); return world.auditOk ? { ok: true } : { ok: false, error: 'audit down' }; } }));
vi.mock('@/lib/notify', () => ({ notifyAllAdmins: async (o: any) => { world.notices.push(o); } }));

import {
  decideAutoStatus, autoReads, autoStatusSentence, summariseAutoStatus, runAutoStatusSweep, fillsOnItsOwn, leftForAPerson,
  FILL_LIMIT, AUTO_STATUS_CRON, LIFECYCLE_ACTOR, AUTO_DECISIONS, type AutoDecision, type AutoReads,
} from './auto-status';
import { assessVacancy, roleFromRow, holderFromRow, requisitionFromRow, onOfferByStatus, finishedJoinerCount, readOneVacancy } from './vacancy-register';
import { vacancyDeskView } from './desk-post';
import { FLAG_CATALOG } from '@/lib/feature-flags';
import { roleIsLive } from '@/lib/xscale/public-role';
import { CONFIGURED_CRONS } from '@/lib/observability-health';
import { changeSiteSwitch } from '@/lib/feature-flag-change';

const TODAY = '2026-12-27';
const RID = (n: number) => '0c0f7c1e-3d2a-4c5b-9e8f-' + String(n).padStart(12, '0');
const APP = (n: number) => '1d1e2f3a-4b5c-4d6e-8f70-' + String(n).padStart(12, '0');
const ROLE = RID(1);
const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
const ALL: AutoReads = { holders: true, joiners: true, requisitions: true };

function roleRow(over: Record<string, unknown> = {}): any {
  return {
    id: ROLE, slug: 'data-analyst', title: 'Data Analyst', level: 'Mid', engagement_type: 'Full-Time', duration: 'Permanent',
    department_id: 'data', department_name: 'Data', is_open: true, deadline_on: null, deadline_passed: false, created_on: '2026-10-01',
    about: 'Builds the reports.', salary: 'Not Disclosed', responsibilities: ['Build reports'], skills: ['SQL'], eligibility: [],
    job_status: 'PUBLISHED', openings: 2, no_of_interns: null,
    ...over,
  };
}
let seq = 0;
/** Somebody who joined on a signed letter and is still in post. */
const joinedRow = (roleId = ROLE, over: Record<string, unknown> = {}) => {
  seq++;
  return {
    role_id: roleId, application_id: APP(seq), offer_id: 'o' + seq, offer_status: 'signed', expiry_date: null,
    signed_on: '2026-09-01', withdrawn_on: null, declined_on: null,
    joining_date: '2026-09-15', employment_status: 'active', exit_date: null, employed: true, ...over,
  };
};
/** A live letter whose holder has not joined: a reservation. */
const offerRow = (roleId = ROLE, over: Record<string, unknown> = {}) => joinedRow(roleId, { offer_status: 'sent', signed_on: null, joining_date: null, employment_status: null, employed: false, ...over });
const approvedReq = (roleId = ROLE, headcount = 2) => ({ id: 'q-' + roleId.slice(-4), opened_role_id: roleId, status: 'approved', headcount, finance_on: '2026-10-01', finance_by: 'f-1', leadership_on: '2026-10-02', leadership_by: 'l-1' });

const assess = (over: Record<string, unknown> = {}, holders: any[] = [], reqs: any[] = []) =>
  assessVacancy(roleFromRow(roleRow(over)), holders.map(holderFromRow), reqs.map(requisitionFromRow), { todayIso: TODAY, hoursRequired: 40 });
const full = (over: Record<string, unknown> = {}) => assess(over, [joinedRow(), joinedRow()]);

const writes = () => world.queries.filter((q) => /^(UPDATE|INSERT INTO recruit_vacancy_events)/.test(q.text));
const updates = () => world.queries.filter((q) => /^UPDATE roles SET/.test(q.text));
const switchOn = () => { world.flags = [{ key: 'recruitmentAutoStatus', enabled: true }]; };

beforeEach(() => {
  world.queries = []; world.roles = []; world.holders = []; world.reqs = []; world.flags = []; world.fail = {};
  world.updateRows = null; world.audits = []; world.auditOk = true; world.notices = []; world.onReRead = null; world.afterUpdate = null;
  seq = 0;
  delete process.env.FEATURE_RECRUITMENT_AUTO_STATUS;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('decideAutoStatus: one decision for each vacancy', () => {
  it('a live vacancy whose every seat has a joiner is filled when the switch is on, and only counted when it is off or unreadable', () => {
    expect(decideAutoStatus(full(), ALL, true)).toBe('move');
    expect(decideAutoStatus(full(), ALL, false)).toBe('switched-off');
    expect(decideAutoStatus(full(), ALL, null)).toBe('switched-off');
  });

  it('a vacancy that is not on offer by its status has nothing to fill, whatever its seats say', () => {
    for (const over of [{ is_open: false }, { job_status: 'PAUSED' }, { job_status: 'FILLED', is_open: false }, { job_status: 'DRAFT' },
      { job_status: 'HELD' }, { job_status: 'on_hold' }, { job_status: 'ARCHIVED' }, { job_status: 'CLOSED' }, { job_status: 'PENDING_APPROVAL' },
      // The lifecycle reads an unknown status on an open row as open; the public rule does not offer it.
      { job_status: 'ACTIVE' }]) {
      expect(decideAutoStatus(full(over), ALL, true), JSON.stringify(over)).toBe('not-live');
    }
  });

  it('reads the status as the public rule reads it: spaces around it and lower case are still PUBLISHED, and no status is unmarked', () => {
    expect(decideAutoStatus(full({ job_status: ' published\t' }), ALL, true)).toBe('move');
    expect(decideAutoStatus(full({ job_status: null }), ALL, true)).toBe('move');
    expect(onOfferByStatus({ isOpen: true, jobStatus: 'Published' })).toBe(true);
    expect(onOfferByStatus({ isOpen: false, jobStatus: 'PUBLISHED' })).toBe(false);
    expect(onOfferByStatus({ isOpen: true, jobStatus: 'ON_HOLD' })).toBe(false);
  });

  it('agrees with the public rule on every stored status, odd spaces and letters included', () => {
    // Built from char codes so no invisible character sits in this file.
    const nbsp = String.fromCharCode(0xa0), bom = String.fromCharCode(0xfeff), dotlessI = String.fromCharCode(0x131);
    const stored = [
      'PUBLISHED', 'published', ' Published ', '\tPUBLISHED\r\n', '\vPUBLISHED\f', '', '   ', null,
      nbsp + 'PUBLISHED', 'PUBLISHED' + nbsp, nbsp, bom + 'PUBLISHED', 'publ' + dotlessI + 'shed',
      'ON_HOLD', ' on_hold ', 'HELD', 'CLOSED', 'PAUSED', 'FILLED', 'DRAFT', 'ARCHIVED', 'PENDING_APPROVAL', 'ACTIVE', 'PUBLISHED.',
    ];
    for (const s of stored) {
      for (const open of [true, false]) {
        const row = roleFromRow(roleRow({ job_status: s, is_open: open }));
        const pub = roleIsLive({ jobStatus: s, isOpen: open, applicationDeadline: null });
        expect(onOfferByStatus(row), JSON.stringify([s, open])).toBe(pub);
        expect(assessVacancy(row, [], [], { todayIso: TODAY, hoursRequired: 40 }).liveToday, JSON.stringify([s, open])).toBe(pub);
      }
    }
  });

  it('a count resting on a read that failed is never acted on; a table that does not exist is read as empty', () => {
    expect(decideAutoStatus(full(), { ...ALL, joiners: false }, true)).toBe('partial-read');
    expect(decideAutoStatus(full(), { ...ALL, requisitions: false }, true)).toBe('partial-read');
    expect(decideAutoStatus(full(), { ...ALL, holders: false }, true)).toBe('partial-read');
    // Not on offer is said first: there is nothing to fill whatever the reads were.
    expect(decideAutoStatus(full({ job_status: 'PAUSED' }), { ...ALL, joiners: false }, true)).toBe('not-live');
    expect(autoReads({ readable: true, joinersReadable: false, joinersAbsent: true }, { readable: false, tableMissing: true })).toEqual(ALL);
    expect(autoReads({ readable: true, joinersReadable: false, joinersAbsent: false }, { readable: true })).toEqual({ ...ALL, joiners: false });
    expect(autoReads({ readable: false, joinersReadable: false, joinersAbsent: true }, { readable: false, tableMissing: false })).toEqual({ holders: false, joiners: false, requisitions: false });
  });

  it('a seat still to fill, no seats recorded, or seats held only by offers: nothing moves', () => {
    expect(decideAutoStatus(assess({}, [joinedRow()]), ALL, true)).toBe('unchanged');
    expect(decideAutoStatus(assess({ openings: null }, [joinedRow(), joinedRow()]), ALL, true)).toBe('unchanged');
    expect(decideAutoStatus(assess({}, [offerRow(), offerRow(ROLE, { offer_status: 'signed', signed_on: '2026-12-01' })]), ALL, true)).toBe('unchanged');
    // Somebody who joined and resigned gave the seat back.
    expect(decideAutoStatus(assess({}, [joinedRow(), joinedRow(ROLE, { employment_status: 'resigned', exit_date: '2026-11-30' })]), ALL, true)).toBe('unchanged');
  });

  it('full but left for a person: the closing date has passed, it is overbooked, or a joiner has finished', () => {
    expect(decideAutoStatus(full({ deadline_passed: true, deadline_on: '2026-12-01' }), ALL, true)).toBe('deadline-passed');
    expect(decideAutoStatus(assess({}, [joinedRow(), joinedRow(), offerRow()]), ALL, true)).toBe('overbooked');
    for (const finished of ['completed', 'concluded', ' Alumni ']) {
      expect(decideAutoStatus(assess({}, [joinedRow(), joinedRow(ROLE, { employment_status: finished })]), ALL, true), finished).toBe('earlier-intake');
    }
    // In that order when more than one holds.
    const all3 = assess({ deadline_passed: true }, [joinedRow(), joinedRow(ROLE, { employment_status: 'completed' }), offerRow()]);
    expect(decideAutoStatus(all3, ALL, true)).toBe('deadline-passed');
    expect(decideAutoStatus(assess({}, [joinedRow(), joinedRow(ROLE, { employment_status: 'completed' }), offerRow()]), ALL, true)).toBe('overbooked');
  });

  it('counts the finished joiners exactly: in post, left early and not yet joined are not finished', () => {
    const rows = [joinedRow(), joinedRow(ROLE, { employment_status: 'completed' }), joinedRow(ROLE, { employment_status: 'terminated' }),
      joinedRow(ROLE, { employment_status: 'alumni', joining_date: '2027-01-05' })].map(holderFromRow);
    expect(finishedJoinerCount(rows, TODAY)).toBe(1);
    expect(assess({}, [joinedRow(ROLE, { employment_status: 'concluded' })]).finishedJoiners).toBe(1);
  });

  it('seats from an approved requisition count as the seats', () => {
    const a = assess({ openings: null }, [joinedRow(), joinedRow()], [approvedReq(ROLE, 2)]);
    expect(a.seats.source).toBe('requisition');
    expect(decideAutoStatus(a, ALL, true)).toBe('move');
  });

  it('never reopens: a filled vacancy with an approved seat empty again is not live, and the sentence sends it to a person', () => {
    const a = assess({ job_status: 'FILLED', is_open: false }, [joinedRow()], [approvedReq(ROLE, 2)]);
    expect(a.wouldMove).toBe('open');
    expect(decideAutoStatus(a, ALL, true)).toBe('not-live');
    expect(autoStatusSentence('not-live', a, true)).toBe('An approved seat is empty again and its approval stands. Vacancies are never reopened on their own: a person reopens it on its desk.');
    expect(autoStatusSentence('not-live', full({ job_status: 'PAUSED' }), true)).toBe('');
  });
});

describe('what the screens say', () => {
  it('one sentence for each decision, following the switch', () => {
    const a = full();
    expect(autoStatusSentence('move', a, true)).toBe('Every approved seat has a joiner, so the daily run marks it filled on its own, which takes it off the careers pages, the jobs feed and the sitemap.');
    expect(autoStatusSentence('switched-off', a, false)).toBe('Every approved seat has a joiner, so it would be marked filled on its own. That is switched off, so nothing moves it.');
    expect(autoStatusSentence('switched-off', a, null)).toBe('Every approved seat has a joiner, so it would be marked filled on its own. The switch for that could not be read just now, so nothing moves it.');
    expect(autoStatusSentence('deadline-passed', a, true)).toMatch(/closing date has passed, so it is left for a person/);
    expect(autoStatusSentence('overbooked', a, true)).toMatch(/more people hold seats than there are seats, so it is left for a person/);
    expect(autoStatusSentence('earlier-intake', { ...a, finishedJoiners: 1 }, true)).toMatch(/but one of them has finished \(completed, concluded or alumni\)\. No cohort boundary is stored/);
    expect(autoStatusSentence('earlier-intake', { ...a, finishedJoiners: 3 }, true)).toMatch(/but 3 of them have finished/);
    expect(autoStatusSentence('partial-read', a, true)).toMatch(/^The seats could not be counted completely just now/);
    expect(autoStatusSentence('unchanged', a, true)).toBe('');
    for (const d of AUTO_DECISIONS) {
      const s = autoStatusSentence(d, { ...a, finishedJoiners: 2, wouldMove: 'open' }, null);
      expect(s, d).not.toMatch(/\p{Extended_Pictographic}|->|=>/u);
    }
  });

  it('counts each decision, and groups the full ones', () => {
    const s = summariseAutoStatus(['move', 'move', 'switched-off', 'overbooked', 'not-live']);
    expect(s).toMatchObject({ move: 2, 'switched-off': 1, overbooked: 1, 'not-live': 1, unchanged: 0, 'partial-read': 0 });
    expect(AUTO_DECISIONS.filter(fillsOnItsOwn)).toEqual(['move', 'switched-off']);
    expect(AUTO_DECISIONS.filter(leftForAPerson)).toEqual(['deadline-passed', 'overbooked', 'earlier-intake']);
  });

  it('a desk on a database without the requisitions table or the HR register still says what the lifecycle decides', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const noEvents = { readable: true, tableMissing: false, rows: [], reason: null };
    const ctx = { todayIso: TODAY, hoursRequired: 40 };
    world.roles = [roleRow()];
    world.holders = [joinedRow(), joinedRow()];
    world.fail.reqs = { code: '42P01', message: 'relation "hiring_requisitions" does not exist' };
    const v = await readOneVacancy(ROLE, ctx);
    expect(v).toMatchObject({ readable: true, requisitionsReadable: false, requisitionsAbsent: true });
    // No requisitions table: the seats are the role's own, so the count is complete and the decision is real.
    expect(vacancyDeskView(v, noEvents, true, false).wouldMoveText)
      .toBe('Every approved seat has a joiner, so it would be marked filled on its own. That is switched off, so nothing moves it.');
    world.fail = { joiners: { code: '42P01', message: 'relation "hr_employees" does not exist' } };
    const w = await readOneVacancy(ROLE, ctx);
    expect(w.holders).toEqual({ readable: true, joinersReadable: false, joinersAbsent: true });
    // No HR register: nobody can have joined, so a seat is still to fill and there is nothing to say,
    // rather than "could not be counted".
    expect(vacancyDeskView(w, noEvents, true, true).wouldMoveText).toBe('');
    // A register that failed for another reason is not complete, and the desk says so.
    world.fail = { joiners: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const x = await readOneVacancy(ROLE, ctx);
    expect(vacancyDeskView(x, noEvents, true, true).wouldMoveText).toMatch(/^The seats could not be counted completely just now/);
  });
});

describe('the daily run', () => {
  const twoFull = () => {
    world.roles = [roleRow()];
    world.holders = [joinedRow(), joinedRow()];
  };

  it('with the switch off, it writes nothing and says what it would fill', async () => {
    twoFull();
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: true, switchState: 'off', examined: 1, live: 1, wouldFill: 1, filled: 0, remaining: 0 });
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
    expect(world.notices).toEqual([]);
  });

  it('a switch that cannot be read is not on: nothing is written and the run says why', async () => {
    twoFull();
    switchOn();
    world.fail.flags = { code: '57014', message: 'canceling statement due to statement timeout' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, switchState: 'unread', wouldFill: 1, filled: 0 });
    expect(r.errors[0]).toBe('the switch could not be read, so nothing was filled');
    expect(writes()).toEqual([]);
  });

  it('a dry run writes nothing even with the switch on', async () => {
    twoFull();
    switchOn();
    const r = await runAutoStatusSweep({ today: TODAY, dryRun: true });
    expect(r).toMatchObject({ ok: true, dryRun: true, switchState: 'on', wouldFill: 1, filled: 0 });
    expect(writes()).toEqual([]);
  });

  it('with the switch on, it fills the vacancy through the desk writer, guarded on what is stored, with its history line and an audit row with no user', async () => {
    twoFull();
    switchOn();
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: true, switchState: 'on', filled: 1, raced: 0, failed: 0 });
    const [u] = updates();
    expect(u.text).toBe('UPDATE roles SET job_status = $1, is_open = $2, updated_at = NOW() WHERE id = $3::uuid AND is_open = $4 AND job_status IS NOT DISTINCT FROM $5 RETURNING id');
    expect(u.params).toEqual(['FILLED', false, ROLE, true, 'PUBLISHED']);
    const ev = world.queries.find((q) => /^INSERT INTO recruit_vacancy_events/.test(q.text))!;
    expect(ev.params).toEqual([ROLE, 'auto-filled', 'Every approved seat has a joiner. 2 joined, 2 approved seats.', null, 'Vacancy lifecycle', 'open', 'filled', 2, 2]);
    expect(world.audits).toEqual([{
      userId: null, action: 'recruitment.vacancy.auto-filled', entity: 'role', entityId: ROLE,
      diff: { from: 'open', to: 'filled', headcountFrom: 2, headcountTo: 2, jobStatus: 'FILLED', reason: 'Every approved seat has a joiner. 2 joined, 2 approved seats.', joined: 2, reserved: 0, seatSource: 'role', surface: 'vacancy-lifecycle' },
    }]);
    expect(world.notices).toEqual([expect.objectContaining({ title: '1 vacancy was marked filled on its own', actionUrl: '/admin/recruitment/seats?show=filled', audience: 'new_application' })]);
    expect(LIFECYCLE_ACTOR).toEqual({ userId: '', name: 'Vacancy lifecycle' });
  });

  it('guards on the status exactly as stored: spaces around it, or no status at all', async () => {
    switchOn();
    world.roles = [roleRow({ job_status: ' PUBLISHED ' }), roleRow({ id: RID(2), job_status: null })];
    world.holders = [joinedRow(), joinedRow(), joinedRow(RID(2)), joinedRow(RID(2))];
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r.filled).toBe(2);
    expect(updates().map((u) => u.params[4])).toEqual([' PUBLISHED ', null]);
  });

  it('leaves a full vacancy for a person when its closing date has passed, it is overbooked or a joiner finished', async () => {
    switchOn();
    world.roles = [roleRow({ deadline_passed: true, deadline_on: '2026-12-01' }), roleRow({ id: RID(2) }), roleRow({ id: RID(3) })];
    world.holders = [joinedRow(), joinedRow(), joinedRow(RID(2)), joinedRow(RID(2)), offerRow(RID(2)), joinedRow(RID(3)), joinedRow(RID(3), { employment_status: 'completed' })];
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: true, filled: 0, wouldFill: 0, deadlinePassed: 1, overbooked: 1, earlierIntake: 1 });
    expect(writes()).toEqual([]);
  });

  it('a register that cannot be read fills nothing and fails the run; one that does not exist is read as nobody joined', async () => {
    twoFull();
    switchOn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail.joiners = { code: '57014', message: 'canceling statement due to statement timeout' };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, filled: 0, partialRead: 1 });
    expect(r.errors[0]).toMatch(/^the HR register could not be read, so nothing was filled: canceling statement/);
    expect(writes()).toEqual([]);

    world.queries = [];
    world.fail.joiners = { code: '42P01', message: 'relation "hr_employees" does not exist' };
    const r2 = await runAutoStatusSweep({ today: TODAY });
    // Nobody has a register row, so nobody has joined: nothing is full.
    expect(r2).toMatchObject({ ok: true, filled: 0, partialRead: 0, wouldFill: 0 });
    expect(writes()).toEqual([]);
  });

  it('requisitions that cannot be read fill nothing; a requisitions table that does not exist leaves the role\'s own seats', async () => {
    twoFull();
    switchOn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail.reqs = { code: '08006', message: 'connection failure' };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, filled: 0, partialRead: 1 });
    expect(r.errors).toContain('the requisitions could not be read, so nothing was filled: connection failure');
    world.fail.reqs = { code: '42P01', message: 'relation "hiring_requisitions" does not exist' };
    const r2 = await runAutoStatusSweep({ today: TODAY });
    expect(r2).toMatchObject({ ok: true, filled: 1 });
  });

  it('the role register unread: nothing is decided and the run fails', async () => {
    twoFull();
    switchOn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail.roles = { code: '57014', message: 'canceling statement due to statement timeout' };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, examined: 0, filled: 0 });
    expect(r.errors[0]).toMatch(/^the role register could not be read: /);
    expect(writes()).toEqual([]);
  });

  it('reads each vacancy again before writing it: a changed decision is raced, never written and never a failure', async () => {
    twoFull();
    switchOn();
    world.onReRead = () => { world.holders = [joinedRow(), joinedRow(ROLE, { employment_status: 'resigned', exit_date: '2026-12-26' })]; };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: true, filled: 0, raced: 1, failed: 0 });
    expect(writes()).toEqual([]);
    // Gone altogether: raced as well.
    world.queries = [];
    world.holders = [joinedRow(), joinedRow()];
    world.onReRead = () => { world.roles = []; };
    expect(await runAutoStatusSweep({ today: TODAY })).toMatchObject({ raced: 1, filled: 0 });
    expect(writes()).toEqual([]);
  });

  it('a vacancy that changed between that read and the write is raced: the guard matched no row, so no history line and no audit', async () => {
    twoFull();
    switchOn();
    world.updateRows = [];
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: true, filled: 0, raced: 1, failed: 0 });
    expect(world.queries.some((q) => /^INSERT INTO recruit_vacancy_events/.test(q.text))).toBe(false);
    expect(world.audits).toEqual([]);
    expect(world.notices).toEqual([]);
  });

  it('a read again that fails is a failure, not a write', async () => {
    twoFull();
    switchOn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail.roleAgain = { code: '57014', message: 'canceling statement due to statement timeout' };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, filled: 0, failed: 1 });
    expect(r.errors[0]).toBe(ROLE + ': the vacancy could not be read again: canceling statement due to statement timeout');
    expect(updates()).toEqual([]);
  });

  it('seats that cannot be counted again are a failure, not a changed vacancy, and nothing is written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const timeout = { code: '57014', message: 'canceling statement due to statement timeout' };
    // The HR register alone; the offers as well (the holder read falls back to offers when the register
    // fails, so both must fail for it to read nothing); the requisitions.
    for (const parts of [['joiners'], ['joiners', 'offers'], ['reqs']]) {
      world.queries = []; world.fail = {}; world.holders = []; seq = 0;
      twoFull();
      switchOn();
      world.onReRead = () => { for (const p of parts) world.fail[p] = timeout; };
      const r = await runAutoStatusSweep({ today: TODAY });
      const label = parts.join('+');
      expect(r, label).toMatchObject({ ok: false, filled: 0, raced: 0, failed: 1 });
      expect(r.errors[0], label).toBe(ROLE + ': its seats could not be counted again: canceling statement due to statement timeout');
      expect(updates(), label).toEqual([]);
    }
  });

  it('without the vacancy history nothing is written, and the run stops at the first', async () => {
    switchOn();
    world.roles = [1, 2, 3].map((n) => roleRow({ id: RID(n) }));
    world.holders = [1, 2, 3].flatMap((n) => [joinedRow(RID(n)), joinedRow(RID(n))]);
    world.fail.events = { code: '42P01', message: 'relation "recruit_vacancy_events" does not exist' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, notSetUp: true, filled: 0, failed: 1, remaining: 2 });
    expect(r.errors[0]).toMatch(/The vacancy history is not set up yet/);
    expect(world.audits).toEqual([]);
  });

  it('fills at most the limit a run, oldest posting first, and leaves the rest for the next', async () => {
    switchOn();
    world.roles = [roleRow({ id: RID(1), created_on: '2026-11-03' }), roleRow({ id: RID(2), created_on: '2026-09-01' }), roleRow({ id: RID(3), created_on: '2026-10-15' })];
    world.holders = [1, 2, 3].flatMap((n) => [joinedRow(RID(n)), joinedRow(RID(n))]);
    const r = await runAutoStatusSweep({ today: TODAY, limit: 2 });
    expect(r).toMatchObject({ filled: 2, remaining: 1 });
    expect(updates().map((u) => u.params[2])).toEqual([RID(2), RID(3)]);
    expect(await runAutoStatusSweep({ today: TODAY, limit: 999 })).toMatchObject({ remaining: 0 });
    expect(FILL_LIMIT).toBe(20);
  });

  it('stops when the switch is turned off during the run', async () => {
    switchOn();
    world.roles = [1, 2, 3].map((n) => roleRow({ id: RID(n), created_on: '2026-10-0' + n }));
    world.holders = [1, 2, 3].flatMap((n) => [joinedRow(RID(n)), joinedRow(RID(n))]);
    world.afterUpdate = () => { world.flags = [{ key: 'recruitmentAutoStatus', enabled: false }]; };
    const r = await runAutoStatusSweep({ today: TODAY });
    // Turned off is the owner's choice: the run did what it was asked, so it is not a failed one.
    expect(r).toMatchObject({ ok: true, filled: 1, remaining: 2, failed: 0 });
    expect(r.errors).toContain('the switch was turned off during the run, so the rest were left');
    expect(updates()).toHaveLength(1);
  });

  it('stops, and is not a clean run, when the switch cannot be read during the run', async () => {
    switchOn();
    world.roles = [1, 2, 3].map((n) => roleRow({ id: RID(n), created_on: '2026-10-0' + n }));
    world.holders = [1, 2, 3].flatMap((n) => [joinedRow(RID(n)), joinedRow(RID(n))]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.afterUpdate = () => { world.fail.flags = { code: '57014', message: 'canceling statement due to statement timeout' }; };
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, filled: 1, remaining: 2, failed: 0 });
    expect(r.errors).toContain('the switch could not be read during the run, so the rest were left');
    expect(updates()).toHaveLength(1);
  });

  it('an audit row that could not be written is said, the fill stands, and the run is not a clean one', async () => {
    twoFull();
    switchOn();
    world.auditOk = false;
    const r = await runAutoStatusSweep({ today: TODAY });
    expect(r).toMatchObject({ ok: false, filled: 1, failed: 0 });
    expect(r.errors).toEqual([ROLE + ': filled, but its audit row was not written']);
  });
});

describe('wiring', () => {
  it('the switch is a Recruitment row, off by default, and every reader asks it strictly', () => {
    const f = FLAG_CATALOG.find((x) => x.key === 'recruitmentAutoStatus')!;
    expect(f).toMatchObject({ env: 'RECRUITMENT_AUTO_STATUS', def: false, group: 'Recruitment' });
    expect(f.desc).toContain('at most ' + FILL_LIMIT + ' a run');
    for (const p of ['src/lib/recruitment/auto-status.ts', 'src/pages/admin/recruitment/seats.astro', 'src/pages/admin/recruitment/seats/[id].astro', 'src/pages/portal/hr/postings/[id].astro']) {
      const s = read(p);
      expect(s, p).toContain("featureSwitchState('recruitmentAutoStatus')");
      expect(s, p).not.toContain("isFeatureEnabled('recruitmentAutoStatus')");
    }
    // The run asks it twice: at the start, and again before each write.
    expect(read('src/lib/recruitment/auto-status.ts').split("featureSwitchState('recruitmentAutoStatus')").length - 1).toBe(2);
  });

  it('runs every day, listed in both places, after the HR sweep', () => {
    const crons = JSON.parse(read('vercel.json')).crons as { path: string; schedule: string }[];
    expect(crons.find((c) => c.path === AUTO_STATUS_CRON)).toEqual({ path: '/api/cron/vacancy-lifecycle', schedule: '20 4 * * *' });
    expect(CONFIGURED_CRONS.find((c) => c.path === AUTO_STATUS_CRON)).toEqual({ path: '/api/cron/vacancy-lifecycle', schedule: '20 4 * * *' });
  });

  it('the route checks the cron secret first, and a preview records no run', () => {
    const s = read('src/pages/api/cron/vacancy-lifecycle.ts');
    const auth = s.indexOf('if (!isCronAuthorized(request, url))');
    const dry = s.indexOf("if (url.searchParams.get('dry') === '1') {");
    const preview = s.indexOf('runAutoStatusSweep({ dryRun: true })');
    const recorded = s.indexOf('withCronRun(CRON_ID');
    expect(auth).toBeGreaterThan(0);
    expect(dry).toBeGreaterThan(auth);
    expect(preview).toBeGreaterThan(dry);
    expect(recorded).toBeGreaterThan(preview);
    expect(s).toContain("const CRON_ID = '" + AUTO_STATUS_CRON + "';");
    expect(s).toContain('errors: r.errors.length');
    expect(s).toContain("...(!r.ok && r.failed === 0 ? { status: 'partial' as const } : {}),");
  });

  it('the seats page shows the preview from the same decision and writes nothing', () => {
    const s = read('src/pages/admin/recruitment/seats.astro');
    expect(s).toContain('const reads = autoReads(holders, reqs);');
    expect(s).toContain('decideAutoStatus(v, reads, autoSwitch)');
    expect(s).toContain("{ key: 'auto', label: 'Every seat joined: filled on its own, or left for a person' },");
    expect(s).toContain("case 'auto': return autoShows(v);");
    expect(s).toContain("case 'filled': return v.status === 'filled';");
    expect(s).toContain("value: readsComplete ? autoFull : 'Unknown'");
    expect(s).toContain("value: readsComplete ? autoLeft : 'Unknown'");
    // Under a partial count the list says it is unknown rather than "No role matches".
    expect(s).toContain("const autoListUnknown = show === 'auto' && !readsComplete;");
    expect(s).toContain('{autoListUnknown ? ');
    // The switch's state is said in words for each of its three states.
    expect(s).toContain("'The switch for it could not be read just now, so nothing moves'");
    expect(s).toContain('Reopening on its own stays dormant');
    for (const w of ['runAutoStatusSweep', 'applyVacancyChange', 'fillOne', 'method ===']) expect(s, w).not.toContain(w);
  });

  it('both desks hand the switch to the view, so what they say follows it', () => {
    expect(read('src/pages/admin/recruitment/seats/[id].astro')).toContain('vacancyDeskView(v, events, canEdit, autoSwitch)');
    expect(read('src/pages/portal/hr/postings/[id].astro')).toContain('vacancyDeskView(v || emptyVacancy, events || emptyEvents, canEdit, autoSwitch)');
    expect(read('src/lib/recruitment/desk-post.ts')).not.toContain('Nothing moves it automatically yet');
  });

  it('nothing here reopens a vacancy or writes a status other than FILLED', () => {
    const s = read('src/lib/recruitment/auto-status.ts');
    expect(s).not.toMatch(/'PUBLISHED'|auto-reopened/);
    expect(s).toContain('set: { jobStatus },');
    expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('turning a site switch on or off', () => {
  const OWNER = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4';

  it('writes the switch, then an audit row with who, the value before and after', async () => {
    const r = await changeSiteSwitch({ key: 'recruitmentAutoStatus', enabled: true, userId: OWNER, ipAddress: '203.0.113.9' });
    expect(r).toEqual({ ok: true, message: 'Turned on: Recruitment: filled on its own.' });
    expect(world.queries.find((q) => /^INSERT INTO feature_flags/.test(q.text))!.params).toEqual(['recruitmentAutoStatus', true, true]);
    expect(world.audits).toEqual([{ userId: OWNER, action: 'feature_flag.set', entity: 'feature_flag', entityId: 'recruitmentAutoStatus', diff: { label: 'Recruitment: filled on its own', from: false, to: true }, ipAddress: '203.0.113.9' }]);
  });

  it('a value before that could not be read is recorded as unread', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    world.fail.flags = { code: '57014', message: 'canceling statement due to statement timeout' };
    const r = await changeSiteSwitch({ key: 'recruitmentSeatGate', enabled: false, userId: OWNER });
    expect(r.ok).toBe(true);
    expect(world.audits[0].diff).toEqual({ label: 'Recruitment seat gate', from: 'unread', to: false });
  });

  it('refuses a switch nobody catalogued, and writes nothing', async () => {
    expect(await changeSiteSwitch({ key: 'storyReading', enabled: true, userId: OWNER })).toEqual({ ok: false, error: 'That is not a switch this page knows, so nothing was changed.' });
    expect(await changeSiteSwitch({ key: '', enabled: true, userId: OWNER })).toEqual({ ok: false, error: 'No flag was named in that request.' });
    expect(world.queries.filter((q) => /^INSERT/.test(q.text))).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('a switch that could not be written is said, with no audit row', async () => {
    world.fail.setFlag = { code: '42501', message: 'permission denied for table feature_flags' };
    const r = await changeSiteSwitch({ key: 'recruitmentAutoStatus', enabled: true, userId: OWNER });
    expect(r).toEqual({ ok: false, error: 'Could not change recruitmentAutoStatus: permission denied for table feature_flags. The flag is unchanged.' });
    expect(world.audits).toEqual([]);
  });

  it('an audit row that could not be written is said; the switch stays changed', async () => {
    world.auditOk = false;
    const r = await changeSiteSwitch({ key: 'recruitmentAutoStatus', enabled: false, userId: OWNER });
    expect(r).toEqual({ ok: true, message: 'Turned off: Recruitment: filled on its own. The audit entry was not written, so the log does not show this change; the switch itself is changed.' });
  });

  it('the page changes switches only through it', () => {
    const s = read('src/pages/admin/feature-flags.astro');
    expect(s).toContain('const r = await changeSiteSwitch({');
    // Only the header comment still names setFlag(); nothing imports or calls it here.
    expect(s).not.toMatch(/import \{[^}]*\bsetFlag\b/);
    expect(s).not.toContain('await setFlag(');
    expect(s.indexOf("if (!can(user as any, 'settings.edit')) return Astro.redirect('/admin');")).toBeLessThan(s.indexOf('changeSiteSwitch({'));
  });
});

describe('every decision is one the vocabulary names', () => {
  it('the list is the eight answers, each once', () => {
    const names: AutoDecision[] = ['move', 'switched-off', 'not-live', 'partial-read', 'unchanged', 'deadline-passed', 'overbooked', 'earlier-intake'];
    expect([...AUTO_DECISIONS].sort()).toEqual([...names].sort());
  });
});

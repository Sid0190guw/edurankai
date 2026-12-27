// A waitlist place at Apply (Recruitment C2b-3): given only with the switch on, only on an exact count
// with every seat held, only to an open application; the candidate is told only when the place was
// written. The database is a fake that answers by what each statement asks, the switch and the audit
// log are recorders: nothing here opens a connection. Every id is made up, and no person is named.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Fail = { code?: string; message: string };

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  switchOn: false as boolean | null,
  switchThrows: false,
  app: null as null | { role_id: string | null; status: string | null },
  holders: [] as any[],
  reqs: [] as any[],
  placeRows: [{ id: 'eeeeeeee-0000-4000-8000-000000000001' }] as any[],
  fail: {} as Record<string, Fail | undefined>,
  audits: [] as any[],
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const boom = (text: string, f: Fail) => Object.assign(new Error('Failed query: ' + text), { cause: f });
  return {
    db: {
      execute: async (q: any) => {
        const r = dialect.sqlToQuery(q);
        const text = r.sql.replace(/\s+/g, ' ').trim();
        world.sent.push({ text, params: r.params });
        const step = /^SELECT role_id::text AS role_id, status::text AS status FROM applications/.test(text) ? 'app'
          : /^WITH rs AS/.test(text) ? 'holders'
          : /FROM hiring_requisitions/.test(text) ? 'reqs'
          : /^INSERT INTO recruit_waitlist/.test(text) ? 'place'
          : /^INSERT INTO application_messages/.test(text) ? 'message'
          : 'other';
        const f = world.fail[step];
        if (f) throw boom(text, f);
        if (step === 'app') return world.app ? [world.app] : [];
        if (step === 'holders') return world.holders;
        if (step === 'reqs') return world.reqs;
        if (step === 'place') return world.placeRows;
        return [];
      },
    },
  };
});
vi.mock('@/lib/feature-flags', () => ({
  featureSwitchState: async (key: string) => {
    world.sent.push({ text: 'SWITCH ' + key, params: [] });
    if (world.switchThrows) throw new Error('switches down');
    return world.switchOn;
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; } }));

import { placeAtApply, applyPlacePreview, APPLY_WAITLIST_MESSAGE, APPLY_WAITLIST_SWITCH } from './apply-waitlist';
import { APPLY_ADDED_BY } from './waitlist';

const TODAY = '2026-12-27';
const ROLE = '11111111-1111-4111-8111-111111111111';
const APP = 'aaaaaaaa-0000-4000-8000-000000000001';
const PLACE = 'eeeeeeee-0000-4000-8000-000000000001';
const roleRow = (over: Record<string, unknown> = {}) => ({
  role_id: ROLE, openings: 2, live: true, application_id: null, offer_id: null, offer_status: null, expiry_date: null,
  signed_on: null, withdrawn_on: null, declined_on: null, joining_date: null, employment_status: null, exit_date: null, employed: false, ...over,
});
const offer = (n: number, over: Record<string, unknown> = {}) => roleRow({
  application_id: 'aaaaaaaa-0000-4000-8000-00000000010' + n, offer_id: 'bbbbbbbb-0000-4000-8000-00000000000' + n,
  offer_status: 'sent', expiry_date: '2027-01-31', ...over,
});
/** Every one of the two seats held: one joined, one reserved by a live offer. */
const FULL = [offer(1, { offer_status: 'signed', joining_date: '2026-12-01', employment_status: 'active', employed: true }), offer(2)];

const steps = () => world.sent.map((s) => s.text.startsWith('SWITCH') ? 'switch'
  : /FROM applications/.test(s.text) && /^SELECT/.test(s.text) ? 'app'
  : /^WITH rs AS/.test(s.text) ? 'holders'
  : /FROM hiring_requisitions/.test(s.text) ? 'reqs'
  : /^INSERT INTO recruit_waitlist/.test(s.text) ? 'place'
  : /^INSERT INTO application_messages/.test(s.text) ? 'message' : s.text);

beforeEach(() => {
  world.sent = []; world.switchOn = true; world.switchThrows = false;
  world.app = { role_id: ROLE, status: 'submitted' };
  world.holders = FULL; world.reqs = [];
  world.placeRows = [{ id: PLACE }];
  world.fail = {}; world.audits = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a place at Apply', () => {
  it('every seat held on an exact count: one place, one message in the thread, one audit row, in that order', async () => {
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: true, id: PLACE, roleId: ROLE, told: true });
    expect(steps().sort()).toEqual(['app', 'holders', 'message', 'place', 'reqs', 'switch']);
    const order = steps();
    expect(order.indexOf('switch')).toBe(0);
    expect(order.indexOf('app')).toBeLessThan(order.indexOf('holders'));
    expect(order.indexOf('place')).toBeGreaterThan(Math.max(order.indexOf('holders'), order.indexOf('reqs')));
    expect(order.indexOf('message')).toBeGreaterThan(order.indexOf('place'));
    const place = world.sent.find((s) => /^INSERT INTO recruit_waitlist/.test(s.text))!;
    expect(place.params).toEqual([ROLE, APP, APPLY_ADDED_BY]);
    expect(place.text).toMatch(/NULL, NULL, \$3, 'apply'\)/);
    const message = world.sent.find((s) => /^INSERT INTO application_messages/.test(s.text))!;
    expect(message.text).toBe("INSERT INTO application_messages (application_id, sender_user_id, sender_role, sender_name, body, is_system) VALUES ($1::uuid, NULL, 'system', 'System', $2, true)");
    expect(message.params).toEqual([APP, APPLY_WAITLIST_MESSAGE]);
    expect(world.audits).toEqual([{ userId: null, action: 'recruitment.waitlist.apply', entity: 'application', entityId: APP, diff: { roleId: ROLE, waitlistId: PLACE, told: true } }]);
    // The switch is the one the careers pages show seats under, read strictly.
    expect(APPLY_WAITLIST_SWITCH).toBe('recruitmentPublicSeats');
    expect(world.sent[0].text).toBe('SWITCH recruitmentPublicSeats');
  });

  it('the role is the application\u2019s own, read from the application', async () => {
    await placeAtApply({ applicationId: APP, todayIso: TODAY });
    const app = world.sent.find((s) => /FROM applications WHERE id/.test(s.text))!;
    expect(app.text).toBe('SELECT role_id::text AS role_id, status::text AS status FROM applications WHERE id = $1::uuid LIMIT 1');
    expect(app.params).toEqual([APP]);
    const holders = world.sent.find((s) => /^WITH rs AS/.test(s.text))!;
    expect(holders.params).toEqual([JSON.stringify([ROLE])]);
  });

  it('a seat still free, or a role that shows no seats, gives no place and writes nothing', async () => {
    const cases: Array<[any[], string]> = [
      [[offer(1)], 'seat-free'],
      [[roleRow({ openings: null })], 'not-shown'],
      [[roleRow({ live: false })], 'not-shown'],
      [[offer(1, { offer_status: 'signed', joining_date: '2026-12-01', employment_status: 'completed', exit_date: '2026-12-20', employed: true }), offer(2)], 'not-shown'],
      [[], 'not-shown'],
    ];
    for (const [rows, why] of cases) {
      world.sent = []; world.audits = [];
      world.holders = rows;
      expect(await placeAtApply({ applicationId: APP, todayIso: TODAY }), why).toEqual({ placed: false, why, roleId: ROLE });
      expect(steps(), why).not.toContain('place');
      expect(steps(), why).not.toContain('message');
      expect(world.audits, why).toEqual([]);
    }
  });

  it('a role whose every seat has joined takes a place too: a joined seat and a reserved one are both held', async () => {
    // The offer page offers the waitlist on the same rule (canReserve): no seat available.
    world.holders = [
      offer(1, { offer_status: 'signed', joining_date: '2026-12-01', employment_status: 'active', employed: true }),
      offer(2, { offer_status: 'signed', joining_date: '2026-12-02', employment_status: 'active', employed: true }),
    ];
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: true, id: PLACE, roleId: ROLE, told: true });
    expect(steps()).toContain('place');
  });

  it('with the switch off or unreadable nothing else is read, and nothing is written', async () => {
    for (const [on, why] of [[false, 'switch-off'], [null, 'switch-unread']] as const) {
      world.sent = [];
      world.switchOn = on;
      expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: false, why });
      expect(steps()).toEqual(['switch']);
    }
    expect(world.audits).toEqual([]);
  });

  it('an id that is not one reads nothing at all', async () => {
    for (const id of ['', 'nope', ' ', 'aaaaaaaa-0000-4000-8000-00000000000']) {
      world.sent = [];
      expect(await placeAtApply({ applicationId: id, todayIso: TODAY })).toEqual({ placed: false, why: 'bad-input' });
      expect(world.sent).toEqual([]);
    }
  });

  it('only an open application for a listed role is given a place', async () => {
    for (const status of ['rejected', 'withdrawn', 'hired']) {
      world.sent = [];
      world.app = { role_id: ROLE, status };
      expect(await placeAtApply({ applicationId: APP, todayIso: TODAY }), status).toEqual({ placed: false, why: 'application-closed', roleId: ROLE });
      expect(steps()).toEqual(['switch', 'app']);
    }
    world.app = { role_id: null, status: 'submitted' };
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: false, why: 'no-role' });
    world.app = null;
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: false, why: 'application-unread' });
    world.app = { role_id: ROLE, status: 'submitted' };
    world.fail.app = { code: '57014', message: 'canceling statement due to statement timeout' };
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toMatchObject({ placed: false, why: 'application-unread' });
    expect(world.audits).toEqual([]);
  });

  it('a count that is not exact gives no place: nobody is put on a waitlist because a read failed', async () => {
    for (const k of ['holders', 'reqs']) {
      world.sent = [];
      world.fail = { [k]: { code: '57014', message: 'canceling statement due to statement timeout' } };
      expect(await placeAtApply({ applicationId: APP, todayIso: TODAY }), k).toEqual({ placed: false, why: 'seats-unknown', roleId: ROLE });
      expect(steps(), k).not.toContain('place');
    }
    expect(world.audits).toEqual([]);
  });

  it('a place already waiting writes no second message', async () => {
    world.placeRows = [];
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: false, why: 'already', roleId: ROLE });
    expect(steps()).not.toContain('message');
    expect(world.audits).toEqual([]);
  });

  it('a place that was not written is never told, and is recorded for the owner', async () => {
    const cases: Array<[Fail, string]> = [
      [{ code: '42P01', message: 'relation "recruit_waitlist" does not exist' }, 'not-set-up'],
      [{ code: '42703', message: 'column "source" of relation "recruit_waitlist" does not exist' }, 'old-shape'],
      [{ code: '23502', message: 'null value in column "added_by_user_id" violates not-null constraint' }, 'old-shape'],
      [{ code: '08006', message: 'connection failure' }, 'failed'],
    ];
    for (const [f, why] of cases) {
      world.sent = []; world.audits = [];
      world.fail = { place: f };
      const out = await placeAtApply({ applicationId: APP, todayIso: TODAY });
      expect(out, why).toMatchObject({ placed: false, why, roleId: ROLE });
      expect(steps(), why).not.toContain('message');
      expect(world.audits, why).toEqual([{ userId: null, action: 'recruitment.waitlist.apply_not_written', entity: 'application', entityId: APP, diff: expect.objectContaining({ roleId: ROLE, why }) }]);
    }
  });

  it('a message that could not be written says the candidate was not told; the place stands', async () => {
    world.fail.message = { code: '08006', message: 'connection failure' };
    expect(await placeAtApply({ applicationId: APP, todayIso: TODAY })).toEqual({ placed: true, id: PLACE, roleId: ROLE, told: false });
    expect(world.audits).toEqual([{ userId: null, action: 'recruitment.waitlist.apply', entity: 'application', entityId: APP, diff: { roleId: ROLE, waitlistId: PLACE, told: false } }]);
  });

  it('never throws, whatever fails', async () => {
    world.switchThrows = true;
    await expect(placeAtApply({ applicationId: APP, todayIso: TODAY })).resolves.toMatchObject({ placed: false, why: 'failed' });
  });

  it('the thread message is plain and promises nothing the waitlist does not do', () => {
    expect(APPLY_WAITLIST_MESSAGE).toMatch(/stored as usual/);
    expect(APPLY_WAITLIST_MESSAGE).toMatch(/does not close your application/);
    expect(APPLY_WAITLIST_MESSAGE).toMatch(/a person decides who is offered it/);
    expect(APPLY_WAITLIST_MESSAGE).not.toMatch(/guarantee|automatic|position \d|first in line/i);
    expect(APPLY_WAITLIST_MESSAGE).not.toMatch(/[\u2190-\u21ff\u{1F300}-\u{1FAFF}]/u);
  });

  it('sends nothing to the candidate: no email and no push', () => {
    const src = readFileSync(resolve(__dirname, 'apply-waitlist.ts'), 'utf8').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/sendEmail|sendPush|@\/lib\/email|@\/lib\/push|notify/);
  });
});

describe('what the seats page says Apply does when every seat is held', () => {
  const SHAPES = ['second', 'first', 'missing', 'unknown'] as const;
  const FIRST_AFTER = '. The waitlist table is not up to date either: until Create module tables has run, Apply would add no place even with the switch on';
  const MISSING_AFTER = '. The waitlist is not set up on this database yet either: until Create module tables has run, Apply would add no place even with the switch on';
  const UNREAD_AFTER = '. Whether the waitlist could take a place once the switch is on could not be checked just now';
  // With the switch unread too, nothing is assumed about the switch.
  const UNREAD_BOTH = '. Whether the waitlist can take a place could not be checked just now either';

  it('a place only with the switch on and the table at its second shape; an unread switch or shape is unknown, never no', () => {
    for (const sw of [true, false, null] as const) {
      for (const shape of SHAPES) {
        const want = sw === false ? 'no' : sw === null ? 'unknown' : shape === 'second' ? 'yes' : shape === 'unknown' ? 'unknown' : 'no';
        expect(applyPlacePreview(sw, shape).now, String(sw) + ' ' + shape).toBe(want);
      }
    }
  });

  it('says each case in the same words in the lead, in each role\u2019s line and on the tile', () => {
    expect(applyPlacePreview(true, 'second')).toEqual({
      now: 'yes', lead: 'The switch is on and the waitlist is up to date, so Apply adds a waitlist place', clause: '; Apply adds a waitlist place', tile: 'Every seat held: Apply adds a waitlist place',
    });
    expect(applyPlacePreview(true, 'first')).toEqual({
      now: 'no',
      lead: 'The switch is on, but the waitlist table is not up to date, so Apply adds no place until Create module tables has run',
      clause: '; Apply adds no place until the waitlist is up to date',
      tile: 'Every seat held: Apply adds no place until the waitlist is up to date',
    });
    expect(applyPlacePreview(true, 'missing')).toEqual({
      now: 'no',
      lead: 'The switch is on, but the waitlist is not set up on this database yet, so Apply adds no place until Create module tables has run',
      clause: '; Apply adds no place until the waitlist is set up',
      tile: 'Every seat held: Apply adds no place until the waitlist is set up',
    });
    expect(applyPlacePreview(true, 'unknown')).toEqual({
      now: 'unknown',
      lead: 'The switch is on, but whether the waitlist can take a place could not be checked just now, so whether Apply adds one is not known',
      clause: '; whether Apply adds a waitlist place could not be checked just now',
      tile: 'Every seat held: whether Apply adds a waitlist place could not be checked just now',
    });
    const off = 'The switch is off, so no seat number is shown and Apply adds no place';
    expect(applyPlacePreview(false, 'second')).toEqual({
      now: 'no', lead: off + '. The waitlist is up to date, so Apply would add a waitlist place once the switch is on',
      clause: '; Apply would add a waitlist place (switched off)',
      tile: 'Every seat held: Apply would add a waitlist place (switched off)',
    });
    expect(applyPlacePreview(false, 'first')).toEqual({
      now: 'no', lead: off + FIRST_AFTER,
      clause: '; Apply would add no place until the waitlist is up to date (switched off)',
      tile: 'Every seat held: Apply would add no place until the waitlist is up to date (switched off)',
    });
    expect(applyPlacePreview(false, 'missing')).toEqual({
      now: 'no', lead: off + MISSING_AFTER,
      clause: '; Apply would add no place until the waitlist is set up (switched off)',
      tile: 'Every seat held: Apply would add no place until the waitlist is set up (switched off)',
    });
    expect(applyPlacePreview(false, 'unknown')).toEqual({
      now: 'no', lead: off + UNREAD_AFTER,
      clause: '; whether Apply would add a waitlist place could not be checked (switched off)',
      tile: 'Every seat held: whether Apply would add a waitlist place could not be checked (switched off)',
    });
    const unread = 'The switch could not be read just now; Apply adds no place whenever it cannot read the switch';
    const rule = { now: 'unknown', clause: '; Apply adds no place while the switch cannot be read', tile: 'Every seat held: Apply adds no place while the switch cannot be read' };
    expect(applyPlacePreview(null, 'second')).toEqual({ ...rule, lead: unread + '. The waitlist is up to date' });
    expect(applyPlacePreview(null, 'first')).toEqual({ ...rule, lead: unread + FIRST_AFTER });
    expect(applyPlacePreview(null, 'missing')).toEqual({ ...rule, lead: unread + MISSING_AFTER });
    expect(applyPlacePreview(null, 'unknown')).toEqual({ ...rule, lead: unread + UNREAD_BOTH });
  });

  it('a shape that could not be read is said to be unknown: never that the table is out of date or missing, never no place with the switch on', () => {
    for (const sw of [true, false, null] as const) {
      const p = applyPlacePreview(sw, 'unknown');
      const all = [p.lead, p.clause, p.tile].join(' ');
      expect(all, String(sw)).not.toMatch(/not up to date|not set up/);
      expect(all, String(sw)).toMatch(/could not be (checked|read)/);
    }
    const on = applyPlacePreview(true, 'unknown');
    expect([on.lead, on.clause, on.tile].join(' ')).not.toMatch(/adds no place/);
    // With the switch unread too, nothing is assumed about the switch: not that it is off, nor what
    // would follow once it is on.
    for (const shape of SHAPES) {
      expect(applyPlacePreview(null, shape).lead, shape).not.toMatch(/once (the switch|it) is on|switched off|switch is off/);
    }
  });

  it('every lead says what the waitlist can do: up to date, not up to date, not set up, or not checked', () => {
    for (const sw of [true, false, null] as const) {
      expect(applyPlacePreview(sw, 'second').lead, String(sw)).toMatch(/the waitlist is up to date/i);
      expect(applyPlacePreview(sw, 'first').lead, String(sw)).toMatch(/not up to date/);
      expect(applyPlacePreview(sw, 'missing').lead, String(sw)).toMatch(/not set up/);
      expect(applyPlacePreview(sw, 'unknown').lead, String(sw)).toMatch(/could not be checked/);
    }
  });

  it('a table that does not exist is not set up, as the desks say; one of the first shape is not up to date', () => {
    for (const sw of [true, false, null] as const) {
      const m = applyPlacePreview(sw, 'missing');
      expect(m.lead, String(sw)).toMatch(/not set up on this database yet/);
      expect(m.lead, String(sw)).not.toMatch(/up to date/);
      const f = applyPlacePreview(sw, 'first');
      expect(f.lead, String(sw)).toMatch(/not up to date/);
      expect(f.lead, String(sw)).not.toMatch(/set up/);
    }
  });

  it('plain words: no arrow, no emoji, and the lead names the switch', () => {
    for (const sw of [true, false, null] as const) {
      for (const shape of SHAPES) {
        const p = applyPlacePreview(sw, shape);
        const all = [p.lead, p.clause, p.tile].join(' ');
        expect(all).not.toMatch(/[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f]|->|=>/);
        expect(all).not.toMatch(/[\u{1F000}-\u{1FAFF}\u2600-\u27bf]/u);
        expect(p.lead.endsWith('.')).toBe(false);
        expect(p.lead.startsWith('The switch ')).toBe(true);
      }
    }
  });
});

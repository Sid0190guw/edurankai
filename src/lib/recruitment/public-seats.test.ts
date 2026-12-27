// Seats on the careers pages (Recruitment C2b-3): what a page may show, the two statements that count a
// whole list, and the words. The database is a fake that answers by what each statement asks: nothing
// here opens a connection. Every id is made up, and no person is named.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Fail = { code?: string; message: string };

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  holders: [] as any[],
  offersOnly: null as null | any[],
  reqs: [] as any[],
  fail: {} as Record<string, Fail | undefined>,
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
        if (/^WITH rs AS/.test(text) && /FROM hr_employees/.test(text)) {
          if (world.fail.holders) throw boom(text, world.fail.holders);
          return world.holders;
        }
        if (/^WITH rs AS/.test(text)) {
          if (world.fail.offers) throw boom(text, world.fail.offers);
          return world.offersOnly ?? world.holders;
        }
        if (/FROM hiring_requisitions/.test(text)) {
          if (world.fail.reqs) throw boom(text, world.fail.reqs);
          return world.reqs;
        }
        return [];
      },
    },
  };
});

import {
  listedSeatsQuery, listedIds, readListedSeats, seatFactsFromRows, publicSeatView, publicSeats, applyTakesWaitlist,
  seatsText, countedAtLine, tableIsMissing, NO_SEATS_WORDS, SEATS_FULL_NOTICE, SEATS_UNKNOWN_FACT, SEATS_UNKNOWN_LIST,
  SEATS_FULL_NOTICE_NO_PLACE, type PublicSeatView,
} from './public-seats';
import { assessVacancy, roleFromRow, holderFromRow, requisitionFromRow, seatTotal, seatsOnRole, requisitionsForRolesQuery } from './vacancy-register';
import { canReserve, distribution, seatCounts } from './seats';
import { PgDialect } from 'drizzle-orm/pg-core';

const TODAY = '2026-12-27';
const R1 = '11111111-1111-4111-8111-111111111111';
const R2 = '22222222-2222-4222-8222-222222222222';
// An id with letters in it, whose upper case differs from its lower case (R1 and R2 are digits only).
const R3 = 'abcdef00-3333-4333-8333-3333333333ab';
const APP = (n: number) => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const OFFER = (n: number) => 'bbbbbbbb-0000-4000-8000-' + String(n).padStart(12, '0');
const ADMIN_A = 'cccccccc-0000-4000-8000-000000000001';
const ADMIN_B = 'cccccccc-0000-4000-8000-000000000002';

/** A listed role with nobody holding a seat: the one row the statement returns for it. */
const roleRow = (roleId: string, over: Record<string, unknown> = {}) => ({
  role_id: roleId, openings: 5, live: true,
  application_id: null, offer_id: null, offer_status: null, expiry_date: null, signed_on: null, withdrawn_on: null, declined_on: null,
  joining_date: null, employment_status: null, exit_date: null, employed: false, ...over,
});
/** One holder of a seat on a role: an offer, a register row, or both. */
const holder = (roleId: string, n: number, over: Record<string, unknown> = {}) => ({
  ...roleRow(roleId), application_id: APP(n), offer_id: OFFER(n), offer_status: 'sent', expiry_date: '2027-01-31', ...over,
});
const joined = (roleId: string, n: number, over: Record<string, unknown> = {}) => holder(roleId, n, {
  offer_status: 'signed', signed_on: '2026-11-01', joining_date: '2026-12-01', employment_status: 'active', employed: true, ...over,
});
const approvedReq = (roleId: string, headcount: number, financeBy = ADMIN_A, leadershipBy = ADMIN_B) => ({
  id: 'dddddddd-0000-4000-8000-00000000000' + headcount, opened_role_id: roleId, status: 'approved', headcount,
  finance_on: '2026-10-01', finance_by: financeBy, leadership_on: '2026-10-02', leadership_by: leadershipBy,
});

const viewOf = (rows: any[], reqs: any[] = [], id = R1): PublicSeatView => publicSeatView(seatFactsFromRows(rows, reqs, TODAY).get(id));

beforeEach(() => {
  world.sent = []; world.holders = []; world.offersOnly = null; world.reqs = []; world.fail = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('what a careers page may show for one role', () => {
  it('shows how many in all and how many are available, and nothing else', () => {
    // Five seats; one joined, one reserved by a signed offer, one by an offer still open.
    const v = viewOf([joined(R1, 1), holder(R1, 2, { offer_status: 'signed', signed_on: '2026-12-20' }), holder(R1, 3)]);
    expect(v).toEqual({ show: 'seats', total: 5, available: 2, full: false });
    // The view has no joined or reserved figure to print: two numbers and whether every seat is held.
    expect(Object.keys(v).sort()).toEqual(['available', 'full', 'show', 'total']);
  });

  it('says every seat is held when joiners and live offers hold them all and one is still to fill', () => {
    const v = viewOf([joined(R1, 1, { openings: 2 }), holder(R1, 2, { openings: 2 })]);
    expect(v).toEqual({ show: 'seats', total: 2, available: 0, full: true });
    expect(applyTakesWaitlist(v)).toBe(true);
    expect(applyTakesWaitlist(viewOf([joined(R1, 1)]))).toBe(false);
  });

  it('a released offer gives its seat back: expired, withdrawn or declined', () => {
    const v = viewOf([
      holder(R1, 1, { openings: 3, expiry_date: '2026-12-01' }),
      holder(R1, 2, { openings: 3, offer_status: 'withdrawn', withdrawn_on: '2026-12-10' }),
      holder(R1, 3, { openings: 3, offer_status: 'declined', declined_on: '2026-12-11' }),
    ]);
    expect(v).toEqual({ show: 'seats', total: 3, available: 3, full: false });
  });

  it('somebody who left early gives their seat back', () => {
    const v = viewOf([joined(R1, 1, { openings: 1, employment_status: 'resigned', exit_date: '2026-12-15' })]);
    expect(v).toEqual({ show: 'seats', total: 1, available: 1, full: false });
  });

  it('a role whose every seat has joined shows every seat held, as one whose seats are reserved does', () => {
    expect(viewOf([joined(R1, 1, { openings: 2 }), joined(R1, 2, { openings: 2 })])).toEqual({ show: 'seats', total: 2, available: 0, full: true });
    // More holders than seats is still every seat held, never a negative number.
    expect(viewOf([joined(R1, 1, { openings: 1 }), holder(R1, 2, { openings: 1 })])).toEqual({ show: 'seats', total: 1, available: 0, full: true });
  });

  it('never tells joined from reserved: one seat reads the same before and after its holder starts', () => {
    // A signed offer whose register row starts later is reserved; on and after its joining day it is joined.
    const before = viewOf([joined(R1, 1, { openings: 1, joining_date: '2027-01-05' })]);
    const after = viewOf([joined(R1, 1, { openings: 1, joining_date: '2026-12-01' })]);
    expect(before).toEqual({ show: 'seats', total: 1, available: 0, full: true });
    expect(after).toEqual(before);
    expect(seatsText(after as any, 'fact')).toBe(seatsText(before as any, 'fact'));
    // The same for a larger role: the last of five starting changes nothing a visitor sees.
    const five = (lastStarts: string) => viewOf([1, 2, 3, 4, 5].map((n) => joined(R1, n, { openings: 5, joining_date: n === 5 ? lastStarts : '2026-11-01' })));
    expect(five('2027-02-01')).toEqual(five('2026-12-20'));
  });

  it('every seat held is exactly when the offer page offers the waitlist, and when the desks say Apply takes the waitlist', () => {
    // The desks read the assessment, so the same rows go through assessVacancy() as well as distribution().
    const assessed = (rows: any[]) => assessVacancy(
      roleFromRow({ id: R1, slug: 'x', title: 'X', is_open: true, job_status: 'PUBLISHED', openings: rows[0].openings, deadline_passed: false }),
      rows.filter((r) => r.application_id).map(holderFromRow), [], { todayIso: TODAY, hoursRequired: 36 });
    const sets: any[][] = [
      [joined(R1, 1, { openings: 2 }), holder(R1, 2, { openings: 2 })],
      [joined(R1, 1, { openings: 2 }), joined(R1, 2, { openings: 2 })],
      [joined(R1, 1, { openings: 2 })],
      [holder(R1, 1, { openings: 2 }), holder(R1, 2, { openings: 2, expiry_date: '2026-12-01' })],
      [roleRow(R1, { openings: 3 })],
      [joined(R1, 1, { openings: 1 }), holder(R1, 2, { openings: 1 }), holder(R1, 3, { openings: 1 })],
    ];
    for (const rows of sets) {
      const facts = seatFactsFromRows(rows, [], TODAY).get(R1)!;
      const gate = canReserve('open', facts.counts);
      const view = publicSeatView(facts);
      expect(view.show).toBe('seats');
      expect(applyTakesWaitlist(view), JSON.stringify(facts.counts)).toBe(!gate.ok && gate.waitlist);
      const desk = distribution({ status: 'open', headcount: facts.counts.total, beforeHold: null, cohort: 1, cohortStartsOn: null }, facts.counts, { publishedAt: null, deadline: null }, TODAY, facts.finishedJoiners);
      expect(desk.accepting === 'waitlist', JSON.stringify(facts.counts)).toBe(applyTakesWaitlist(view));
      expect(assessed(rows).distribution.accepting, JSON.stringify(facts.counts)).toBe(desk.accepting);
    }
    // With a joiner who finished, every seat counted as held is not trusted anywhere but the offer page,
    // where a person decides: the careers pages show no seats, Apply gives no place, the desks say applications.
    for (const rows of [
      [joined(R1, 1, { openings: 2, employment_status: 'completed', exit_date: '2026-12-01' }), joined(R1, 2, { openings: 2 })],
      [joined(R1, 1, { openings: 2, employment_status: 'alumni', exit_date: '2026-12-01' }), holder(R1, 2, { openings: 2 })],
    ]) {
      const facts = seatFactsFromRows(rows, [], TODAY).get(R1)!;
      expect(facts.counts.available).toBe(0);
      const view = publicSeatView(facts);
      expect(view).toEqual({ show: 'none', why: 'finished-joiner' });
      expect(applyTakesWaitlist(view)).toBe(false);
      const desk = distribution({ status: 'open', headcount: facts.counts.total, beforeHold: null, cohort: 1, cohortStartsOn: null }, facts.counts, { publishedAt: null, deadline: null }, TODAY, facts.finishedJoiners);
      expect(desk.accepting).toBe('applications');
      expect(assessed(rows).distribution.accepting).toBe('applications');
      expect(canReserve('open', facts.counts)).toMatchObject({ ok: false, waitlist: true });
    }
  });

  it('shows nothing for a role any of whose joiners has finished, because they may be an earlier intake', () => {
    for (const st of ['completed', 'concluded', 'alumni']) {
      expect(viewOf([joined(R1, 1, { employment_status: st, exit_date: '2026-12-01' })]), st).toEqual({ show: 'none', why: 'finished-joiner' });
    }
  });

  it('shows nothing without seats recorded, for a role not on offer, or for an id with no role', () => {
    expect(viewOf([roleRow(R1, { openings: null })])).toEqual({ show: 'none', why: 'no-seats' });
    // Approved requisitions for no seat at all are no seats, never "all 0 held".
    expect(viewOf([roleRow(R1, { openings: null })], [approvedReq(R1, 0)])).toEqual({ show: 'none', why: 'no-seats' });
    // No reader makes a total of zero (both sources take positive whole numbers only), but a count of
    // zero seats given to the view directly is still no seats, never "all 0 held".
    expect(publicSeatView({ live: true, counts: seatCounts(0, [], TODAY), finishedJoiners: 0 })).toEqual({ show: 'none', why: 'no-seats' });
    // The register's rule for roles.openings: a positive whole number, else none.
    for (const bad of [0, -2, 1.5, 'five', '']) expect(viewOf([roleRow(R1, { openings: bad })]), String(bad)).toEqual({ show: 'none', why: 'no-seats' });
    expect(viewOf([roleRow(R1, { openings: '3' })])).toEqual({ show: 'seats', total: 3, available: 3, full: false });
    expect(viewOf([roleRow(R1, { live: false })])).toEqual({ show: 'none', why: 'not-live' });
    expect(viewOf([roleRow(R1, { live: 'f' })])).toEqual({ show: 'none', why: 'not-live' });
    expect(viewOf([roleRow(R2)])).toEqual({ show: 'none', why: 'not-found' });
  });

  it('an approved requisition sets the seats only with two different approvers, as on every desk', () => {
    expect(viewOf([roleRow(R1, { openings: 1 })], [approvedReq(R1, 4)])).toEqual({ show: 'seats', total: 4, available: 4, full: false });
    expect(viewOf([roleRow(R1, { openings: 1 })], [approvedReq(R1, 4, ADMIN_A, ADMIN_A)])).toEqual({ show: 'seats', total: 1, available: 1, full: false });
    expect(viewOf([roleRow(R1, { openings: null })], [approvedReq(R1, 2), approvedReq(R1, 3)])).toEqual({ show: 'seats', total: 5, available: 5, full: false });
    // A requisition for a role that was not listed changes nothing.
    expect(viewOf([roleRow(R1, { openings: 1 })], [approvedReq(R2, 9)])).toEqual({ show: 'seats', total: 1, available: 1, full: false });
  });

  it('counts each role of a list apart', () => {
    const facts = seatFactsFromRows([joined(R1, 1, { openings: 1 }), roleRow(R2, { openings: 2 })], [], TODAY);
    expect(publicSeatView(facts.get(R1))).toEqual({ show: 'seats', total: 1, available: 0, full: true });
    expect(publicSeatView(facts.get(R2))).toEqual({ show: 'seats', total: 2, available: 2, full: false });
  });

  it('counts exactly as the desks do, from the same rows', () => {
    const rows = [joined(R1, 1, { openings: 4 }), holder(R1, 2, { openings: 4 }), holder(R1, 3, { openings: 4, expiry_date: '2026-12-01' }),
      joined(R1, 4, { openings: 4, employment_status: 'terminated', exit_date: '2026-12-20' })];
    const reqs = [approvedReq(R1, 6)];
    const facts = seatFactsFromRows(rows, reqs, TODAY).get(R1)!;
    const role = roleFromRow({ id: R1, slug: 'x', title: 'X', is_open: true, job_status: 'PUBLISHED', openings: 4, deadline_passed: false });
    const a = assessVacancy(role, rows.map(holderFromRow), reqs.map(requisitionFromRow), { todayIso: TODAY, hoursRequired: 36 });
    expect(facts.counts).toEqual(a.counts);
    expect({ total: facts.total, source: facts.source }).toEqual(a.seats);
    expect(facts.finishedJoiners).toBe(a.finishedJoiners);
    // The admin preview reads the assessment through the same view.
    expect(publicSeatView({ live: a.liveToday, counts: a.counts, finishedJoiners: a.finishedJoiners })).toEqual(publicSeatView(facts));
    // And the one seat rule: requisitions first, then the number on the role, else none.
    expect(seatTotal(seatsOnRole(4), [])).toEqual({ total: 4, source: 'role' });
    expect(seatTotal(null, [])).toEqual({ total: null, source: 'none' });
  });

  it('a read that was not complete is unknown, never a number or "none"', () => {
    expect(publicSeats({ complete: false, byRole: null }, R1)).toEqual({ show: 'unknown' });
    expect(applyTakesWaitlist({ show: 'unknown' })).toBe(false);
    const read = { complete: true as const, byRole: seatFactsFromRows([roleRow(R1)], [], TODAY), joinersAbsent: false, requisitionsAbsent: false };
    expect(publicSeats(read, R1)).toEqual({ show: 'seats', total: 5, available: 5, full: false });
    expect(publicSeats(read, R2)).toEqual({ show: 'none', why: 'not-found' });
    // Looked up by id whatever its case: the database prints a uuid in lower case.
    const lettered = { complete: true as const, byRole: seatFactsFromRows([roleRow(R3)], [], TODAY), joinersAbsent: false, requisitionsAbsent: false };
    expect(R3.toUpperCase()).not.toBe(R3);
    expect(publicSeats(lettered, R3.toUpperCase())).toEqual({ show: 'seats', total: 5, available: 5, full: false });
    expect(publicSeats(lettered, ' ' + R3.toUpperCase() + ' ')).toEqual({ show: 'seats', total: 5, available: 5, full: false });
  });
});

describe('the words', () => {
  it('two numbers, in words that read as a fact or on a card', () => {
    expect(seatsText({ show: 'seats', total: 5, available: 2, full: false }, 'fact')).toBe('2 of 5 available');
    expect(seatsText({ show: 'seats', total: 5, available: 2, full: false }, 'card')).toBe('2 of 5 seats available');
    expect(seatsText({ show: 'seats', total: 5, available: 0, full: true }, 'fact')).toBe('All 5 held at the moment');
    expect(seatsText({ show: 'seats', total: 5, available: 0, full: true }, 'card')).toBe('All 5 seats held at the moment');
    expect(seatsText({ show: 'seats', total: 1, available: 1, full: false }, 'card')).toBe('One seat, available');
    expect(seatsText({ show: 'seats', total: 1, available: 0, full: true }, 'fact')).toBe('One seat, held at the moment');
  });

  it('says when the seats were counted, in India time', () => {
    expect(countedAtLine(new Date('2026-12-27T08:35:00Z'))).toBe('Seats as counted at 14:05 IST on 27 December 2026.');
    // Past midnight in India while it is still the day before in UTC.
    expect(countedAtLine(new Date('2026-12-31T19:00:00Z'))).toBe('Seats as counted at 00:30 IST on 1 January 2027.');
  });

  it('every sentence is plain: no arrows, no emoji, no person', () => {
    const all = [SEATS_FULL_NOTICE, SEATS_FULL_NOTICE_NO_PLACE, SEATS_UNKNOWN_FACT, SEATS_UNKNOWN_LIST, ...Object.values(NO_SEATS_WORDS)].join(' ');
    expect(all).not.toMatch(/[\u2190-\u21ff\u{1F300}-\u{1FAFF}]|->|=>/u);
    expect(SEATS_FULL_NOTICE).toMatch(/You can still apply/);
    expect(SEATS_FULL_NOTICE).toMatch(/the confirmation page says so/);
    expect(SEATS_FULL_NOTICE).toMatch(/a person decides who is offered it/);
    // Without a waitlist that can take a place, the notice promises none.
    expect(SEATS_FULL_NOTICE_NO_PLACE).toMatch(/You can still apply/);
    expect(SEATS_FULL_NOTICE_NO_PLACE).not.toMatch(/waitlist|confirmation page/);
    // No sentence tells joined from reserved.
    expect(all).not.toMatch(/\bjoined\b|\breserved\b/i);
  });
});

describe('the two statements for a whole list', () => {
  it('sends nothing for an empty list or for ids that are not ids, and says that is complete', async () => {
    expect(await readListedSeats([], TODAY)).toEqual({ complete: true, byRole: new Map(), joinersAbsent: false, requisitionsAbsent: false });
    expect(await readListedSeats(['', 'nope', null, undefined, 42], TODAY)).toMatchObject({ complete: true });
    expect(world.sent).toEqual([]);
    expect(listedIds([R1, R1.toUpperCase(), ' ' + R2 + ' ', 'x'])).toEqual([R1, R2]);
    // One id in two cases is one id, sent in lower case.
    expect(listedIds([R3.toUpperCase(), R3])).toEqual([R3]);
  });

  it('reads the whole list in one statement for the holders and one for the requisitions, each with its own parameter', async () => {
    world.holders = [joined(R1, 1), roleRow(R2, { openings: 1 })];
    world.reqs = [];
    const read = await readListedSeats([R1, R2, R1.toUpperCase()], TODAY);
    expect(world.sent).toHaveLength(2);
    const holders = world.sent.find((s) => /^WITH rs AS/.test(s.text))!;
    const reqs = world.sent.find((s) => /FROM hiring_requisitions/.test(s.text))!;
    // uuidIn() over the ids, once each, as one JSON text parameter per statement.
    expect(holders.params).toEqual([JSON.stringify([R1, R2])]);
    expect(reqs.params).toEqual([JSON.stringify([R1, R2])]);
    expect(holders.text).toContain('WHERE r.id IN (SELECT t.x::uuid FROM jsonb_array_elements_text($1::jsonb) AS t(x))');
    expect(reqs.text).toContain('AND opened_role_id IN (SELECT t.x::uuid FROM jsonb_array_elements_text($1::jsonb) AS t(x))');
    expect(read.complete).toBe(true);
    if (read.complete) {
      expect(publicSeats(read, R1)).toEqual({ show: 'seats', total: 5, available: 4, full: false });
      expect(publicSeats(read, R2)).toEqual({ show: 'seats', total: 1, available: 1, full: false });
    }
  });

  it('sends an id given in upper case once, in lower case, and finds its role by either', async () => {
    world.holders = [roleRow(R3, { openings: 2 })];
    const read = await readListedSeats([R3.toUpperCase(), R3], TODAY);
    expect(world.sent).toHaveLength(2);
    for (const s of world.sent) expect(s.params).toEqual([JSON.stringify([R3])]);
    expect(publicSeats(read, R3.toUpperCase())).toEqual({ show: 'seats', total: 2, available: 2, full: false });
    expect(publicSeats(read, R3)).toEqual({ show: 'seats', total: 2, available: 2, full: false });
  });

  it('applies the public rule in the same statement, and reads the optional columns through the row', () => {
    const { sql: text, params } = new PgDialect().sqlToQuery(listedSeatsQuery([R1], true));
    const t = text.replace(/\s+/g, ' ');
    expect(t).toContain("to_jsonb(r)->'openings' AS openings");
    expect(t).toContain("(r.is_open = TRUE AND COALESCE(NULLIF(REGEXP_REPLACE(TRANSLATE(BTRIM(to_jsonb(r)->>'job_status'");
    expect(t).toContain('(r.application_deadline IS NULL OR r.application_deadline > NOW())) AS live');
    // The holders of the listed roles only, and the latest offer and register row of each, as the desks read them.
    expect(t).toContain('a AS ( SELECT ap.id, ap.role_id FROM applications ap WHERE ap.role_id IN (SELECT rs.id FROM rs) )');
    expect(t).toContain('FROM offer_letters ol JOIN a ON a.id = ol.application_id ORDER BY ol.application_id, ol.created_at DESC');
    expect(t).toContain('FROM hr_employees he JOIN a ON a.id = he.application_id ORDER BY he.application_id, he.created_at DESC');
    expect(t).toContain('WHERE lo.application_id IS NOT NULL OR emp.application_id IS NOT NULL');
    expect(t).toMatch(/FROM rs LEFT JOIN h ON h\.role_id = rs\.id ORDER BY rs\.id, h\.application_id$/);
    expect(params).toHaveLength(1);
    // No person is read: no name, address or phone of anybody.
    expect(t).not.toMatch(/\b(first_name|last_name|full_name|email|phone|candidate_email|candidate_name)\b/);
    const offersOnly = new PgDialect().sqlToQuery(listedSeatsQuery([R1], false)).sql.replace(/\s+/g, ' ');
    expect(offersOnly).not.toMatch(/hr_employees/);
    expect(offersOnly).toContain('FALSE AS employed');
    // Two calls are two separate statements, never one fragment shared between them.
    expect(listedSeatsQuery([R1], true)).not.toBe(listedSeatsQuery([R1], true));
    expect(requisitionsForRolesQuery([R1])).not.toBe(requisitionsForRolesQuery([R1]));
  });

  it('without the HR register table, the offers alone are the whole count, and that is said', async () => {
    world.fail.holders = { code: '42P01', message: 'relation "hr_employees" does not exist' };
    world.offersOnly = [holder(R1, 1, { openings: 1 })];
    const read = await readListedSeats([R1], TODAY);
    expect(world.sent.filter((s) => /^WITH rs AS/.test(s.text)).map((s) => /hr_employees/.test(s.text))).toEqual([true, false]);
    expect(read).toMatchObject({ complete: true, joinersAbsent: true, requisitionsAbsent: false });
    expect(publicSeats(read, R1)).toEqual({ show: 'seats', total: 1, available: 0, full: true });
  });

  it('without the requisitions table, the seats are the number on the role, and that is complete', async () => {
    world.fail.reqs = { code: '42P01', message: 'relation "hiring_requisitions" does not exist' };
    world.holders = [roleRow(R1, { openings: 2 })];
    const read = await readListedSeats([R1], TODAY);
    expect(read).toMatchObject({ complete: true, requisitionsAbsent: true });
    expect(publicSeats(read, R1)).toEqual({ show: 'seats', total: 2, available: 2, full: false });
  });

  it('any other failure leaves the count unknown, and no fallback is taken for it', async () => {
    const failures: Fail[] = [
      { code: '57014', message: 'canceling statement due to statement timeout' },
      // A missing COLUMN names its relation in the same words a missing table uses. The code decides.
      { code: '42703', message: 'column "withdrawn_at" of relation "offer_letters" does not exist' },
      { message: 'Connection terminated unexpectedly' },
    ];
    for (const f of failures) {
      world.sent = [];
      world.fail = { holders: f };
      world.holders = [roleRow(R1)];
      expect(await readListedSeats([R1], TODAY), f.message).toEqual({ complete: false, byRole: null });
      expect(world.sent.filter((s) => /^WITH rs AS/.test(s.text)), f.message).toHaveLength(1);
      world.fail = { reqs: f };
      expect(await readListedSeats([R1], TODAY), f.message).toEqual({ complete: false, byRole: null });
    }
    // The fallback that fails as well is unknown too.
    world.fail = { holders: { code: '42P01', message: 'relation "hr_employees" does not exist' }, offers: { code: '42P01', message: 'relation "offer_letters" does not exist' } };
    expect(await readListedSeats([R1], TODAY)).toEqual({ complete: false, byRole: null });
  });

  it('a missing table is told by its code first, and by its words only when there is no code', () => {
    const e = (cause: Fail) => Object.assign(new Error('Failed query'), { cause });
    expect(tableIsMissing(e({ code: '42P01', message: 'relation "x" does not exist' }))).toBe(true);
    expect(tableIsMissing(e({ code: '42703', message: 'column "y" of relation "x" does not exist' }))).toBe(false);
    expect(tableIsMissing(e({ message: 'relation "x" does not exist' }))).toBe(true);
    expect(tableIsMissing(e({ message: 'column "y" of relation "x" does not exist' }))).toBe(false);
    expect(tableIsMissing(new Error('timeout'))).toBe(false);
  });
});

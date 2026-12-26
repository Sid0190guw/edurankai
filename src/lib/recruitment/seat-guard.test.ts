// src/lib/recruitment/seat-guard.test.ts — an offer takes a seat, and a seat is never taken twice.
//
// The database is a fake that keeps a tiny world (one role, its offer letters, the HR register and the
// requisitions) and answers the statements seat-guard.ts sends, recognised by their SQL text. It holds
// a real lock: SELECT ... FOR UPDATE on a role waits until the transaction holding it ends, as Postgres
// does, so the concurrent-offer test exercises the same ordering a database would impose.
//
// ITS TRANSACTIONS BEHAVE AS THE DRIVER'S DO (node_modules/postgres/src/index.js, begin and scope): a
// statement of a transaction that fails is remembered even when the caller catches it, and when the
// callback ends the transaction is rolled back and that error thrown. drizzle's nested tx.transaction()
// is the driver's savepoint, a scope of its own named s0, s1 and so on, rolled back to on failure. And
// as Postgres does, after a failed statement everything but a rollback fails with 25P02. The last
// describe block proves the fake keeps these promises, so a test that passes here would pass there.
// Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const APP = (n: number) => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const TODAY = '2026-12-26';

interface Letter { application_id: string; id: string; status: string; expiry_date: string | null; signed_on?: string | null; withdrawn_on?: string | null; declined_on?: string | null }
interface Joiner { application_id: string; joining_date: string | null; employment_status: string; exit_date: string | null }

const world = vi.hoisted(() => ({
  role: null as any,
  letters: [] as any[],
  joiners: [] as any[],
  reqs: [] as any[],
  hrMissing: false,
  hrFails: false,
  reqsMissing: false,
  reqsFail: false,
  failRoleRead: false,
  flagOn: false,
  waitlist: 'ready' as 'ready' | 'missing' | 'unknown',
  onWaitlist: false,
  sent: [] as string[],
  lockHolder: null as null | number,
  lockWaiters: [] as (() => void)[],
  txSeq: 0,
  transactions: 0,
}));

const render = (q: any): string => new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
// drizzle's error: 'Failed query' with the Postgres error as its cause.
const pgError = (message: string, code: string) => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error(message), { message, code }) });
const missing = (rel: string) => pgError('relation "' + rel + '" does not exist', '42P01');
const timeout = () => pgError('canceling statement due to statement timeout', '57014');

function holderRows(withJoiners: boolean) {
  const ids = new Set<string>([...world.letters.map((l: Letter) => l.application_id), ...(withJoiners ? world.joiners.map((j: Joiner) => j.application_id) : [])]);
  return [...ids].map((appId) => {
    const l: Letter | undefined = world.letters.filter((x: Letter) => x.application_id === appId).slice(-1)[0];
    const j: Joiner | undefined = withJoiners ? world.joiners.find((x: Joiner) => x.application_id === appId) : undefined;
    return {
      role_id: ROLE, application_id: appId,
      offer_id: l ? l.id : null, offer_status: l ? l.status : null, expiry_date: l ? l.expiry_date : null,
      signed_on: l?.signed_on ?? null, withdrawn_on: l?.withdrawn_on ?? null, declined_on: l?.declined_on ?? null,
      joining_date: j ? j.joining_date : null, employment_status: j ? j.employment_status : null, exit_date: j ? j.exit_date : null,
      employed: !!j,
    };
  });
}

async function answer(text: string, txId: number | null): Promise<any[]> {
  world.sent.push(text);
  if (/^SELECT id FROM roles WHERE id = \$1(::uuid)? FOR UPDATE$/.test(text)) {
    if (txId == null) throw new Error('FOR UPDATE outside a transaction');
    while (world.lockHolder != null && world.lockHolder !== txId) {
      await new Promise<void>((r) => world.lockWaiters.push(r));
    }
    world.lockHolder = txId;
    return world.role ? [{ id: ROLE }] : [];
  }
  if (text.startsWith('SELECT id FROM offer_letters WHERE application_id')) return [];
  if (/^savepoint s\d+$/.test(text)) return [];
  if (text.includes('FROM roles r LEFT JOIN departments d')) {
    if (world.failRoleRead) throw timeout();
    return world.role ? [world.role] : [];
  }
  if (text.includes('FROM hr_employees he')) {
    if (world.hrMissing) throw missing('hr_employees');
    if (world.hrFails) throw timeout();
    return holderRows(true);
  }
  if (text.startsWith('WITH latest_offer AS')) return holderRows(false);
  if (text.includes('FROM hiring_requisitions')) {
    if (world.reqsMissing) throw missing('hiring_requisitions');
    if (world.reqsFail) throw timeout();
    return world.reqs;
  }
  if (text === "SELECT 1 AS waiting FROM recruit_waitlist WHERE role_id = $1::uuid AND application_id = $2::uuid AND status = 'waiting' LIMIT 1") {
    if (world.waitlist === 'missing') throw missing('recruit_waitlist');
    if (world.waitlist === 'unknown') throw timeout();
    return world.onWaitlist ? [{ waiting: 1 }] : [];
  }
  if (text.startsWith('SELECT key, enabled FROM feature_flags')) return [{ key: 'recruitmentSeatGate', enabled: world.flagOn }];
  return [];
}

function release(txId: number) {
  if (world.lockHolder === txId) {
    world.lockHolder = null;
    const waiters = world.lockWaiters.splice(0);
    for (const w of waiters) w();
  }
}

/** One transaction, as postgres-js runs it: scopes, remembered failures, savepoints s0, s1 ... */
async function runTransaction(fn: (tx: any) => Promise<any>) {
  world.transactions++;
  const txId = ++world.txSeq;
  const state = { aborted: false, savepoints: 0 };
  const send = async (text: string) => {
    if (state.aborted) {
      world.sent.push(text);
      throw pgError('current transaction is aborted, commands ignored until end of transaction block', '25P02');
    }
    try {
      return await answer(text, txId);
    } catch (e) {
      state.aborted = true;
      throw e;
    }
  };
  async function scope(name: string | null, body: (tx: any) => Promise<any>): Promise<any> {
    let uncaught: any = null;
    // The driver's handler: q.catch(e => uncaughtError || (uncaughtError = e)), the raw Postgres error.
    const run = (text: string) => {
      const p = send(text);
      p.catch((e: any) => { if (!uncaught) uncaught = e?.cause || e; });
      return p;
    };
    const tx = {
      execute: (q: any) => run(render(q)),
      transaction: (inner: (sp: any) => Promise<any>) => scope('s' + state.savepoints++, inner),
    };
    if (name) await run('savepoint ' + name);
    try {
      const result = await body(tx);
      if (uncaught) throw uncaught;
      if (!name) world.sent.push('commit');
      return result;
    } catch (e) {
      if (name) {
        world.sent.push('rollback to ' + name);
        state.aborted = false;
      } else {
        world.sent.push('rollback');
      }
      throw e;
    }
  }
  try {
    return await scope(null, fn);
  } finally {
    release(txId);
  }
}

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => answer(render(q), null),
    transaction: (fn: (tx: any) => Promise<any>) => runTransaction(fn),
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async (_k: string, fn: () => Promise<void>) => fn() }));

import {
  seatFromLetter, holdsSeat, offerTakesSeat, isSignedLetter, seatDecision, seatSentence, refusalReason, refusalSentence,
  unenforcedSentence, countFailed, waitlistHint, readOfferSeat, writeUnderSeatLock, seatPrecheck, NO_SEAT_CHECK,
  applicationHoldsSeat, seatGateAudit, gateOffNote, SWITCH_UNREAD,
  type SeatDecision, type SeatReading,
} from './seat-guard';
import { roleFromRow, holderFromRow, type HolderRow } from './vacancy-register';

const roleRow = (over: Record<string, unknown> = {}) => ({
  id: ROLE, slug: 'hr-intern', title: 'HR Intern', level: 'Intern', engagement_type: 'Internship', duration: '3 Months',
  department_id: 'people', department_name: 'People', is_open: true, job_status: 'PUBLISHED', deadline_on: null,
  deadline_passed: false, created_on: '2026-12-01', about: 'x', salary: 'Unpaid', responsibilities: ['a'], skills: [],
  eligibility: [], openings: 8, ...over,
});
const sent = (n: number, over: Partial<Letter> = {}): Letter => ({ application_id: APP(n), id: 'l' + n, status: 'sent', expiry_date: '2027-01-31', ...over });
const joined = (n: number, over: Partial<Joiner> = {}): Joiner => ({ application_id: APP(n), joining_date: '2026-12-01', employment_status: 'active', exit_date: null, ...over });
const holders = (): HolderRow[] => holderRows(true).map(holderFromRow);
const lastSent = () => world.sent[world.sent.length - 1];
const COUNTS = (over: Record<string, unknown> = {}) => ({ total: 1, joined: 1, reserved: 0, available: 0, toFill: 0, overbooked: false, fullyReserved: false, released: { expired: 0, withdrawn: 0, declined: 0 }, ...over }) as any;

beforeEach(() => {
  world.role = roleRow();
  world.letters = []; world.joiners = []; world.reqs = [];
  world.hrMissing = false; world.hrFails = false; world.reqsMissing = false; world.reqsFail = false;
  world.failRoleRead = false; world.flagOn = false; world.waitlist = 'ready'; world.onWaitlist = false;
  world.sent = []; world.lockHolder = null; world.lockWaiters = []; world.transactions = 0;
});

describe('what a letter means for a seat', () => {
  it('reads an offer_letters row the way the seat count does', () => {
    expect(seatFromLetter({ id: 'x', status: 'sent', expiryDate: '2027-01-31', signedAt: null })).toMatchObject({ status: 'sent', expiresOn: '2027-01-31', signedAt: null });
    // A date the count would not read as one (offer_letters.expiry_date is text) is not a date here either.
    expect(seatFromLetter({ id: 'x', status: 'sent', expiryDate: '31/01/2027' }).expiresOn).toBeNull();
    expect(seatFromLetter({ id: 'x', status: 'signed', signedAt: new Date('2026-12-20T10:00:00Z') }).signedAt).toBe('2026-12-20T10:00:00.000Z');
  });

  it('a sent letter before its expiry and a signed letter hold a seat; nothing else does', () => {
    const h = (o: any) => holdsSeat(seatFromLetter(o), TODAY);
    expect(h({ status: 'sent', expiryDate: '2027-01-31' })).toBe(true);
    expect(h({ status: 'sent', expiryDate: TODAY })).toBe(true);
    expect(h({ status: 'sent', expiryDate: null })).toBe(true);
    expect(h({ status: 'signed' })).toBe(true);
    expect(h({ status: 'sent', expiryDate: '2026-12-25' })).toBe(false);
    expect(h({ status: 'draft' })).toBe(false);
    expect(h({ status: 'withdrawn' })).toBe(false);
    expect(h({ status: 'sent', withdrawnAt: '2026-12-20' })).toBe(false);
    expect(h({ status: 'declined' })).toBe(false);
    expect(h({ status: 'sent', declinedAt: '2026-12-20' })).toBe(false);
    expect(h({ status: 'expired' })).toBe(false);
    expect(h({ status: 'expired', expiryDate: '2027-06-30' })).toBe(false);
    expect(holdsSeat(null, TODAY)).toBe(false);
  });

  it('issuing, sending a draft, reviving an expired letter and reviving a withdrawn or declined one take a seat', () => {
    const t = (before: any, after: any) => offerTakesSeat(before ? seatFromLetter(before) : null, seatFromLetter(after), TODAY);
    expect(t(null, { status: 'sent', expiryDate: '2027-01-31' })).toBe(true);
    expect(t(null, { status: 'draft' })).toBe(false);
    expect(t({ status: 'draft' }, { status: 'sent' })).toBe(true);
    expect(t({ status: 'draft' }, { status: 'draft' })).toBe(false);
    expect(t({ status: 'sent', expiryDate: '2027-01-31' }, { status: 'sent', expiryDate: '2027-02-28' })).toBe(false);
    expect(t({ status: 'signed', signedAt: '2026-12-20' }, { status: 'sent', signedAt: null })).toBe(false);
    expect(t({ status: 'sent', expiryDate: '2026-12-01' }, { status: 'sent', expiryDate: '2027-01-31' })).toBe(true);
    expect(t({ status: 'expired', expiryDate: '2026-12-01' }, { status: 'sent', expiryDate: '2027-01-31' })).toBe(true);
    // The handler clears a withdrawal or decline when a correction sends the letter again, so it holds
    // a seat it did not hold. Left on the row, the letter would still read as withdrawn: the reason the
    // handler clears them.
    expect(t({ status: 'withdrawn', withdrawnAt: '2026-12-20' }, { status: 'sent', withdrawnAt: null })).toBe(true);
    expect(t({ status: 'declined', declinedAt: '2026-12-20' }, { status: 'sent', declinedAt: null })).toBe(true);
    expect(t({ status: 'withdrawn', withdrawnAt: '2026-12-20' }, { status: 'sent', withdrawnAt: '2026-12-20' })).toBe(false);
    // Issued already past its expiry date: it never holds a seat, so it takes none.
    expect(t(null, { status: 'sent', expiryDate: '2026-12-01' })).toBe(false);
  });

  it('knows a signed letter, read in the same order as the count: a withdrawal after signing is a withdrawal', () => {
    expect(isSignedLetter(seatFromLetter({ status: 'signed', signedAt: '2026-12-20' }), TODAY)).toBe(true);
    expect(isSignedLetter(seatFromLetter({ status: 'withdrawn', signedAt: '2026-12-20', withdrawnAt: '2026-12-22' }), TODAY)).toBe(false);
    expect(isSignedLetter(seatFromLetter({ status: 'sent' }), TODAY)).toBe(false);
    expect(isSignedLetter(null, TODAY)).toBe(false);
  });
});

describe('is a seat free for this application', () => {
  const decide = (appId = APP(99)) => seatDecision({ role: roleFromRow(world.role), holders: holders(), reqs: [], applicationId: appId, todayIso: TODAY });

  it('8 seats, 3 joined and 5 live offers: none free, and the refusal promises no waitlist itself', () => {
    world.joiners = [joined(1), joined(2), joined(3)];
    world.letters = [4, 5, 6, 7, 8].map((n) => sent(n));
    const d = decide();
    expect(d.ok).toBe(false);
    if (d.ok) return;
    expect(d.waitlist).toBe(true);
    expect(d.counts).toMatchObject({ total: 8, joined: 3, reserved: 5, available: 0 });
    // This application holds nothing, so the role's seats and the seats counted against it agree.
    expect(d.roleCounts).toEqual(d.counts);
    expect(refusalSentence(d)).toBe('The offer was not issued, and nothing was saved: Every seat is held by a joiner or a live offer. 8 approved seats: 3 joined, 5 held by a live offer, 0 free.');
    // Whether the waitlist can be offered is said by waitlistHint(), which looks for its table.
    expect(refusalSentence(d)).not.toMatch(/waitlist/i);
    expect(seatSentence(d.counts)).toBe('8 approved seats: 3 joined, 5 held by a live offer, 0 free.');
  });

  it('a seat comes back when an offer expires, is withdrawn or is declined', () => {
    world.joiners = [joined(1), joined(2), joined(3)];
    world.letters = [sent(4), sent(5), sent(6), sent(7, { expiry_date: '2026-12-20' }), sent(8, { status: 'withdrawn', withdrawn_on: '2026-12-21' })];
    expect(decide()).toMatchObject({ ok: true, counts: { reserved: 3, available: 2 } });
    world.letters = [sent(4), sent(5), sent(6), sent(7), sent(8, { status: 'declined', declined_on: '2026-12-22' })];
    expect(decide()).toMatchObject({ ok: true, counts: { available: 1 } });
  });

  it('somebody who left early gives their seat back; somebody who finished does not', () => {
    world.joiners = [joined(1, { employment_status: 'resigned', exit_date: '2026-12-10' }), joined(2, { employment_status: 'completed' })];
    world.role = roleRow({ openings: 2 });
    expect(decide()).toMatchObject({ ok: true, counts: { joined: 1, available: 1 } });
  });

  it('a new offer to somebody who left early holds the seat again; the letter they joined on does not', () => {
    world.role = roleRow({ openings: 1 });
    world.joiners = [joined(1, { employment_status: 'resigned', exit_date: '2026-12-10' })];
    // Signed before they joined and left: their seat came back when they left.
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-11-20' })];
    expect(decide(APP(2))).toMatchObject({ ok: true, counts: { joined: 0, reserved: 0, available: 1 } });
    // Sent to them again after they left: a live offer, so it holds the seat.
    world.letters = [sent(1)];
    expect(decide(APP(2))).toMatchObject({ ok: false, waitlist: true, counts: { reserved: 1, available: 0 } });
    // Signed again after they left: held.
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-12-20' })];
    expect(decide(APP(2))).toMatchObject({ ok: false, counts: { reserved: 1 } });
    // Sent again and then lapsed: free again.
    world.letters = [sent(1, { expiry_date: '2026-12-20' })];
    expect(decide(APP(2))).toMatchObject({ ok: true, counts: { available: 1 } });
  });

  it("leaves this application's own letter out, so sending its draft is counted against the others", () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(1, { status: 'draft' })];
    expect(decide(APP(1))).toMatchObject({ ok: true });
    world.letters = [sent(2)];
    expect(decide(APP(1))).toMatchObject({ ok: false, waitlist: true });
  });

  it("this application's own live letter is never counted against it, and the role's seats still count it", () => {
    world.role = roleRow({ openings: 2 });
    world.letters = [sent(1), sent(2)];
    const d = decide(APP(1));
    expect(d).toMatchObject({ ok: true, joined: false, counts: { reserved: 1, available: 1 } });
    // What a screen prints: the role's seats, this application's letter included.
    expect(d.roleCounts).toMatchObject({ total: 2, reserved: 2, available: 0 });
    expect(decide(APP(3))).toMatchObject({ ok: false, waitlist: true, roleCounts: { reserved: 2 } });
  });

  it('an application whose holder has joined already holds a seat as a joiner', () => {
    world.role = roleRow({ openings: 1 });
    world.joiners = [joined(1)];
    expect(decide(APP(1))).toMatchObject({ ok: true, joined: true, roleCounts: { joined: 1 } });
  });

  it('knows whether this application itself holds a seat, by the count and nothing else', () => {
    world.role = roleRow({ openings: 2 });
    world.letters = [sent(1), sent(2)];
    expect(applicationHoldsSeat(decide(APP(1)))).toBe(true);
    expect(applicationHoldsSeat(decide(APP(3)))).toBe(false);
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-12-20' })];
    expect(applicationHoldsSeat(decide(APP(1)))).toBe(true);
    // Ended, lapsed, stored as expired, or never sent: nothing held.
    for (const over of [{ status: 'withdrawn', withdrawn_on: '2026-12-20' }, { status: 'sent', declined_on: '2026-12-20' }, { expiry_date: '2026-12-20' }, { status: 'expired', expiry_date: '2027-06-30' }, { status: 'draft' }]) {
      world.letters = [sent(1, over)];
      expect(applicationHoldsSeat(decide(APP(1))), JSON.stringify(over)).toBe(false);
    }
    // A joiner still in post holds one as a joiner.
    world.letters = [];
    world.joiners = [joined(1)];
    expect(applicationHoldsSeat(decide(APP(1)))).toBe(true);
    // A joiner who left early holds nothing on the letter they joined on, and holds again once signed after leaving.
    world.joiners = [joined(1, { employment_status: 'resigned', exit_date: '2026-12-10' })];
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-11-20' })];
    expect(applicationHoldsSeat(decide(APP(1)))).toBe(false);
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-12-20' })];
    expect(applicationHoldsSeat(decide(APP(1)))).toBe(true);
    // Every seat held by others: refused, and this application holds none of them.
    world.joiners = [];
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const full = decide(APP(1));
    expect(full.ok).toBe(false);
    expect(applicationHoldsSeat(full)).toBe(false);
  });

  it('no approved seats, or a vacancy that is not open, refuses without offering the waitlist', () => {
    world.role = roleRow({ openings: null });
    expect(decide()).toMatchObject({ ok: false, waitlist: false });
    world.role = roleRow({ job_status: 'PAUSED' });
    const d = decide();
    expect(d).toMatchObject({ ok: false, waitlist: false });
    if (!d.ok) {
      expect(d.reason).toMatch(/only while the vacancy is open/);
      expect(refusalReason(d)).toBe(d.reason);
    }
  });

  it('an approved requisition sets the seats, as on the seats page', () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(1)];
    const reqs = [{ id: 'q', roleId: ROLE, status: 'approved', headcount: 3, financeApprovedOn: '2026-12-01', financeApprover: 'u1', leadershipApprovedOn: '2026-12-02', leadershipApprover: 'u2' }];
    expect(seatDecision({ role: roleFromRow(world.role), holders: holders(), reqs, applicationId: APP(9), todayIso: TODAY })).toMatchObject({ ok: true, counts: { total: 3, available: 2 } });
  });

  it('says plainly when nothing is recorded, and names an overbooking', () => {
    expect(seatSentence(COUNTS({ total: null, joined: 0, available: null, toFill: null }))).toBe('No approved seats are recorded for this role.');
    expect(seatSentence(COUNTS({ reserved: 1, overbooked: true }))).toMatch(/More people hold seats than there are seats\.$/);
  });
});

describe('the sentences', () => {
  const refused = (over: Record<string, unknown> = {}) => ({ ok: false as const, reason: 'R.', waitlist: false, status: 'open' as const, counts: COUNTS(), roleCounts: COUNTS(), ...over }) as Extract<SeatDecision, { ok: false }>;

  it('the gate-off note says which rule the offer broke, from the same decision as the refusal', () => {
    expect(unenforcedSentence(refused())).toBe('This offer went beyond the seats. 1 approved seat: 1 joined, 0 held by a live offer, 0 free. With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.');
    expect(unenforcedSentence(refused({ status: 'paused' }))).toMatch(/^This offer was issued while the vacancy is paused\. 1 approved seat/);
    expect(unenforcedSentence(refused({ counts: COUNTS({ total: null }) }))).toMatch(/^This offer was issued with no approved seats recorded for its role\. With the seat gate on/);
    expect(unenforcedSentence(refused({ status: 'paused' }), 'extended')).toMatch(/^This offer was extended while the vacancy is paused\./);
    expect(refusalSentence(refused())).not.toMatch(/waitlist/);
  });

  it('an offer extended is refused as extended, and a count that failed says so', () => {
    expect(refusalSentence(refused(), 'extended')).toMatch(/^The offer was not extended, and nothing was saved: R\. /);
    expect(countFailed()).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: ');
    expect(countFailed('extended')).toMatch(/so the offer was not extended and nothing was saved: $/);
  });

  it('offers the waitlist only when every seat is held, the application is open and the table exists', async () => {
    const full = refused({ waitlist: true });
    expect(await waitlistHint(full, true, ROLE, APP(1))).toBe(' You can put the candidate on the waitlist from this page.');
    // One statement, and it asks for this application's place on this role only.
    expect(world.sent).toEqual(["SELECT 1 AS waiting FROM recruit_waitlist WHERE role_id = $1::uuid AND application_id = $2::uuid AND status = 'waiting' LIMIT 1"]);
    world.waitlist = 'missing';
    expect(await waitlistHint(full, true, ROLE, APP(1))).toMatch(/^ The waitlist is not set up on this database yet, so nobody can be put on it until an administrator presses Create module tables on \/admin\/setup\.$/);
    world.waitlist = 'unknown';
    expect(await waitlistHint(full, true, ROLE, APP(1))).toBe('');
    world.waitlist = 'ready';
    world.sent = [];
    expect(await waitlistHint(full, false, ROLE, APP(1))).toBe('');
    expect(await waitlistHint(refused({ waitlist: false }), true, ROLE, APP(1))).toBe('');
    expect(await waitlistHint(null, true, ROLE, APP(1))).toBe('');
    expect(await waitlistHint({ ok: true, counts: COUNTS(), roleCounts: COUNTS(), status: 'open', joined: false }, true, ROLE, APP(1))).toBe('');
    // None of those read anything.
    expect(world.sent).toEqual([]);
    // An id that is not one is never looked up, and nothing is promised on its strength.
    expect(await waitlistHint(full, true, 'nope', APP(1))).toBe('');
    expect(await waitlistHint(full, true, ROLE, '')).toBe('');
    expect(world.sent).toEqual([]);
  });

  it('a candidate already waiting is not offered a second place', async () => {
    world.onWaitlist = true;
    expect(await waitlistHint(refused({ waitlist: true }), true, ROLE, APP(1))).toBe(' They are already on the waitlist for this role.');
  });

  it('the gate-off note says what went beyond the seats, or that nobody could tell, and why', () => {
    const reading = (over: Partial<SeatReading> = {}): SeatReading => ({
      readable: true, reason: null, noRole: false, roleMissing: false, decision: null,
      joinersReadable: true, joinersAbsent: false, requisitionsReadable: true, requisitionsAbsent: false,
      countsExact: true, inexactReason: '', ownLeftEarly: false, title: 'HR Intern', ...over,
    });
    const ON = ' With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.';
    const free = { ok: true as const, counts: COUNTS({ joined: 0, available: 1 }), roleCounts: COUNTS({ joined: 0, available: 1 }), status: 'open' as const, joined: false };
    expect(gateOffNote(reading({ readable: false, reason: 'canceling statement due to statement timeout' })))
      .toBe('The seats could not be counted (canceling statement due to statement timeout), so nobody checked whether this offer went beyond them.' + ON);
    expect(gateOffNote(reading({ readable: false, reason: null }))).toMatch(/^The seats could not be counted \(unknown reason\)/);
    expect(gateOffNote(reading({ roleMissing: true }))).toBe('The role this application is for no longer exists, so no seat was checked.' + ON);
    expect(gateOffNote(reading({ decision: refused() }))).toBe(unenforcedSentence(refused()));
    expect(gateOffNote(reading({ decision: refused(), countsExact: false, inexactReason: 'the employee register could not be read (x).' })))
      .toBe(unenforcedSentence(refused()) + ' The count may also be incomplete: the employee register could not be read (x).');
    expect(gateOffNote(reading({ decision: free, countsExact: false, inexactReason: 'the approved requisitions could not be read (x).' })))
      .toBe('A seat looked free, but the count may be incomplete: the approved requisitions could not be read (x).' + ON);
    expect(gateOffNote(reading({ decision: free }))).toBe('');
    expect(gateOffNote(reading())).toBe('');
    expect(gateOffNote(reading({ decision: refused({ status: 'paused' }) }), 'extended')).toMatch(/^This offer was extended while the vacancy is paused\./);
  });

  it('the audit row says whether the gate was asked, and how its switch was read', () => {
    expect(seatGateAudit(NO_SEAT_CHECK)).toBe('not asked');
    expect(seatGateAudit({ ...NO_SEAT_CHECK, takesSeat: true, enforced: true })).toBe(true);
    expect(seatGateAudit({ ...NO_SEAT_CHECK, takesSeat: true, enforced: false })).toBe(false);
    expect(seatGateAudit({ ...NO_SEAT_CHECK, takesSeat: true, enforced: true, switchUnread: true })).toBe('switch unread, enforced');
    // A write that took no seat never asked the switch, whatever the rest says.
    expect(seatGateAudit({ ...NO_SEAT_CHECK, enforced: true, switchUnread: true })).toBe('not asked');
  });
});

describe('the lock', () => {
  const lockAndWrite = (appId: string, write = async (_tx: any) => { world.letters.push(sent(Number(appId.slice(-4)))); return 'written'; }, expectNoLetter = true, verb?: 'issued' | 'extended') =>
    writeUnderSeatLock({ roleId: ROLE, applicationId: appId, todayIso: TODAY, expectNoLetter, write, verb });

  it('locks the role first, reads the register and the requisitions in savepoints, writes through the transaction and commits', async () => {
    world.role = roleRow({ openings: 2 });
    let gotTx: any = null;
    const r = await lockAndWrite(APP(1), async (tx) => { gotTx = tx; return 'written'; });
    expect(r).toMatchObject({ ok: true, value: 'written' });
    expect(gotTx && typeof gotTx.execute).toBe('function');
    expect(world.sent[0]).toBe('SELECT id FROM roles WHERE id = $1::uuid FOR UPDATE');
    expect(world.sent).toContain('SELECT id FROM offer_letters WHERE application_id = $1::uuid LIMIT 1');
    expect(world.sent).toContain('savepoint s0');
    expect(world.sent).toContain('savepoint s1');
    expect(world.sent.some((t) => t.startsWith('rollback'))).toBe(false);
    expect(lastSent()).toBe('commit');
    expect(world.transactions).toBe(1);
  });

  it('refuses the last seat and never calls the write; the transaction rolls back', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const write = vi.fn(async () => 'written');
    const r = await lockAndWrite(APP(1), write);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/^The offer was not issued, and nothing was saved: Every seat is held/);
      expect(r.decision && r.decision.waitlist).toBe(true);
    }
    expect(write).not.toHaveBeenCalled();
    expect(lastSent()).toBe('rollback');
  });

  it('two people offering the last seat at the same moment: exactly one letter is written', async () => {
    world.role = roleRow({ openings: 3 });
    world.letters = [sent(10), sent(11)];
    const results = await Promise.all([lockAndWrite(APP(1)), lockAndWrite(APP(2)), lockAndWrite(APP(3))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toHaveLength(2);
    expect(world.letters.filter((l: Letter) => l.status === 'sent')).toHaveLength(3);
    // Each waited its turn on the role row: three locks, three transactions, one at a time.
    expect(world.sent.filter((t) => t.endsWith('FOR UPDATE'))).toHaveLength(3);
    expect(world.sent.filter((t) => t === 'commit')).toHaveLength(1);
  });

  it('no HR register table means no joiners: the offers are the count, the savepoint is rolled back and the letter commits', async () => {
    world.hrMissing = true;
    world.role = roleRow({ openings: 2 });
    world.letters = [sent(2, { status: 'signed', signed_on: '2026-12-20' })];
    const r = await lockAndWrite(APP(1));
    expect(r).toMatchObject({ ok: true, value: 'written' });
    expect(world.sent).toContain('rollback to s0');
    expect(world.sent.some((t) => t.startsWith('WITH latest_offer AS') && !t.includes('hr_employees'))).toBe(true);
    expect(lastSent()).toBe('commit');
    expect(world.letters.map((l: Letter) => l.application_id)).toContain(APP(1));
  });

  it('with no HR register table the signed holder still counts, so the last seat is refused', async () => {
    world.hrMissing = true;
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2, { status: 'signed', signed_on: '2026-12-20' })];
    const r = await lockAndWrite(APP(1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Every seat is held/);
  });

  it('an HR register that fails for any other reason refuses: an undercount is never admitted', async () => {
    world.hrFails = true;
    world.role = roleRow({ openings: 5 });
    const write = vi.fn(async () => 'written');
    const r = await lockAndWrite(APP(1), write);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: the employee register could not be read (canceling statement due to statement timeout).');
      expect(r.decision).toBeNull();
    }
    expect(write).not.toHaveBeenCalled();
    expect(world.sent).toContain('rollback to s0');
    expect(lastSent()).toBe('rollback');
  });

  it('no requisitions table means none: the seats on the role, and the letter commits', async () => {
    world.reqsMissing = true;
    world.role = roleRow({ openings: 1 });
    const r = await lockAndWrite(APP(1));
    expect(r.ok).toBe(true);
    expect(world.sent).toContain('rollback to s1');
    expect(lastSent()).toBe('commit');
  });

  it('requisitions that fail for any other reason refuse, since an approval could set fewer seats', async () => {
    world.reqsFail = true;
    world.role = roleRow({ openings: 4 });
    const r = await lockAndWrite(APP(1), undefined, true, 'extended');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^The seats could not be counted, so the offer was not extended and nothing was saved: the approved requisitions could not be read \(canceling statement/);
    expect(lastSent()).toBe('rollback');
  });

  it('a refusal carries the verb it was asked with', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const r = await lockAndWrite(APP(1), undefined, true, 'extended');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^The offer was not extended, and nothing was saved: Every seat is held/);
  });

  it('a role that no longer exists, or cannot be read, refuses with a sentence and writes nothing', async () => {
    world.role = null;
    const write = vi.fn(async () => 'written');
    const gone = await lockAndWrite(APP(1), write);
    expect(gone).toMatchObject({ ok: false });
    if (!gone.ok) expect(gone.error).toMatch(/no longer exists/);
    world.role = roleRow();
    world.failRoleRead = true;
    const unread = await lockAndWrite(APP(1), write);
    expect(unread.ok).toBe(false);
    if (!unread.ok) expect(unread.error).toMatch(/^The seats could not be counted, so the offer was not issued and nothing was saved: canceling statement/);
    expect(write).not.toHaveBeenCalled();
  });

  it('a second letter for the same application, written a moment earlier, is refused', async () => {
    world.role = roleRow({ openings: 5 });
    const { db } = await import('@/lib/db');
    const orig = (db as any).transaction;
    (db as any).transaction = (fn: any) => orig((tx: any) => fn({
      execute: (q: any) => (render(q).startsWith('SELECT id FROM offer_letters WHERE application_id') ? Promise.resolve([{ id: 'already' }]) : tx.execute(q)),
      transaction: (inner: any) => tx.transaction(inner),
    }));
    try {
      const r = await lockAndWrite(APP(1));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/written for this application a moment ago/);
      const fix = await lockAndWrite(APP(1), async () => 'corrected', false);
      expect(fix.ok).toBe(true);
    } finally {
      (db as any).transaction = orig;
    }
  });

  it('a failure of the write itself is thrown to the handler, which reports it', async () => {
    await expect(lockAndWrite(APP(1), async () => { throw new Error('insert failed'); })).rejects.toThrow('insert failed');
    expect(lastSent()).toBe('rollback');
  });

  it('a malformed role id never opens a transaction', async () => {
    const r = await writeUnderSeatLock({ roleId: 'not-a-uuid', applicationId: APP(1), todayIso: TODAY, expectNoLetter: true, write: async () => 'x' });
    expect(r.ok).toBe(false);
    expect(world.transactions).toBe(0);
  });
});

describe('the fake keeps the driver\'s promises', () => {
  it('a failed statement caught on the transaction itself still rolls the whole transaction back', async () => {
    world.hrFails = true;
    const { db } = await import('@/lib/db');
    const { seatHoldersQuery } = await import('./vacancy-register');
    let wrote = false;
    await expect((db as any).transaction(async (tx: any) => {
      try { await tx.execute(seatHoldersQuery(ROLE, true)); } catch { /* caught, as the old code did */ }
      wrote = true;
      return 'written';
    })).rejects.toMatchObject({ message: 'canceling statement due to statement timeout' });
    expect(wrote).toBe(true);
    expect(lastSent()).toBe('rollback');
  });

  it('after a failure every statement is refused until the savepoint is rolled back to', async () => {
    world.hrFails = true;
    const { db } = await import('@/lib/db');
    const { seatHoldersQuery, requisitionsQuery } = await import('./vacancy-register');
    const out = await (db as any).transaction(async (tx: any) => {
      const inner = await tx.transaction(async (sp: any) => {
        try { await sp.execute(seatHoldersQuery(ROLE, true)); } catch { /* caught */ }
        // Refused: the transaction is aborted until the rollback.
        await expect(sp.execute(requisitionsQuery(ROLE))).rejects.toMatchObject({ cause: { code: '25P02' } });
        return 'inner';
      }).catch((e: any) => 'refused: ' + (e?.message || e));
      // The savepoint was rolled back to, so the transaction goes on.
      await tx.execute(requisitionsQuery(ROLE));
      return inner;
    });
    expect(out).toBe('refused: canceling statement due to statement timeout');
    expect(world.sent).toContain('rollback to s0');
    expect(lastSent()).toBe('commit');
  });
});

describe('before the handler writes', () => {
  const pre = (o: { before?: any; after: any; roleId?: unknown; on?: boolean | null; verb?: 'issued' | 'extended'; app?: string }) => seatPrecheck({
    roleId: o.roleId === undefined ? ROLE : o.roleId, applicationId: o.app || APP(1), todayIso: TODAY,
    before: o.before ? seatFromLetter(o.before) : null, after: seatFromLetter(o.after),
    gateEnforced: async () => (o.on === null ? null : !!o.on), verb: o.verb,
  });

  it('reads nothing for a general application, a draft, or a correction', async () => {
    expect(await pre({ roleId: '', after: { status: 'sent' } })).toEqual({ ...NO_SEAT_CHECK, roleId: '' });
    expect(await pre({ after: { status: 'draft' } })).toMatchObject({ takesSeat: false, enforced: false, refusal: '', decision: null });
    expect(await pre({ before: { status: 'sent' }, after: { status: 'sent' } })).toMatchObject({ takesSeat: false });
    expect(world.sent).toEqual([]);
  });

  it('gate on and no seat: refused before anything is written', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const r = await pre({ after: { status: 'sent' }, on: true });
    expect(r).toMatchObject({ takesSeat: true, enforced: true, note: '' });
    expect(r.refusal).toMatch(/^The offer was not issued/);
    expect(r.decision).toMatchObject({ ok: false, waitlist: true });
    expect(world.transactions).toBe(0);
  });

  it('gate on and a seat free: allowed, and the write goes through the lock', async () => {
    const r = await pre({ after: { status: 'sent' }, on: true });
    expect(r).toMatchObject({ takesSeat: true, enforced: true, refusal: '', note: '', roleId: ROLE, decision: { ok: true }, switchUnread: false });
    expect(seatGateAudit(r)).toBe(true);
  });

  it('a switch that cannot be read is treated as on, and a refusal says so first', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const r = await pre({ after: { status: 'sent' }, on: null });
    expect(r).toMatchObject({ takesSeat: true, enforced: true, note: '', switchUnread: true });
    expect(r.refusal.startsWith(SWITCH_UNREAD + 'The offer was not issued, and nothing was saved: Every seat is held')).toBe(true);
    expect(SWITCH_UNREAD).toBe('The seat gate' + String.fromCharCode(8217) + 's switch could not be read, so the offer was checked as if the gate were on. ');
    expect(seatGateAudit(r)).toBe('switch unread, enforced');
    // A seat free: allowed, under the lock, with nothing to say.
    world.letters = [];
    const ok = await pre({ after: { status: 'sent' }, on: null });
    expect(ok).toMatchObject({ takesSeat: true, enforced: true, refusal: '', note: '', switchUnread: true });
    // The seats unreadable as well: refused for the count, and the switch named first.
    world.failRoleRead = true;
    const unread = await pre({ after: { status: 'sent' }, on: null });
    expect(unread.refusal.startsWith(SWITCH_UNREAD + 'The seats could not be counted, so the offer was not issued')).toBe(true);
  });

  it('a signed reissue whose HR register cannot be read is counted, since leaving early cannot be ruled out', async () => {
    world.hrFails = true;
    world.role = roleRow({ openings: 2 });
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-12-20' })];
    const signedBefore = { status: 'signed', signedAt: '2026-12-20' };
    const gate = vi.fn(async () => true as boolean | null);
    const on = await seatPrecheck({
      roleId: ROLE, applicationId: APP(1), todayIso: TODAY, gateEnforced: gate,
      before: seatFromLetter(signedBefore), after: seatFromLetter({ status: 'sent', signedAt: null }),
    });
    expect(on.takesSeat).toBe(true);
    expect(gate).toHaveBeenCalledTimes(1);
    expect(on.refusal).toBe(countFailed() + 'the employee register could not be read (canceling statement due to statement timeout).');
    const off = await pre({ before: signedBefore, after: { status: 'sent', signedAt: null }, on: false });
    expect(off).toMatchObject({ takesSeat: true, enforced: false, refusal: '' });
    expect(off.note).toBe('A seat looked free, but the count may be incomplete: the employee register could not be read (canceling statement due to statement timeout). With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.');
    // No register table at all: nobody has a register row, so nobody left early, and the reissue keeps its seat.
    world.hrFails = false;
    world.hrMissing = true;
    expect(await pre({ before: signedBefore, after: { status: 'sent', signedAt: null }, on: true })).toMatchObject({ takesSeat: false, refusal: '' });
  });

  it('gate on and the seats unreadable: refused, never guessed, and the reason is said', async () => {
    world.failRoleRead = true;
    const r = await pre({ after: { status: 'sent' }, on: true });
    expect(r.refusal).toMatch(/^The seats could not be counted, so the offer was not issued and nothing was saved: canceling statement/);
    expect(r.decision).toBeNull();
  });

  it('gate on and the HR register unreadable for any reason but its absence: refused, as the count may be short', async () => {
    world.hrFails = true;
    // Every seat held as far as the offers show: still no decision goes back, so no waitlist is offered
    // beside a count that could not be made (the waitlist refuses it too).
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const r = await pre({ after: { status: 'sent' }, on: true });
    expect(r.decision).toBeNull();
    expect(await waitlistHint(r.decision, true, ROLE, APP(1))).toBe('');
    expect(r.refusal).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: the employee register could not be read (canceling statement due to statement timeout).');
  });

  it('gate on and no HR register table: the offers are the count, and a free seat is offered', async () => {
    world.hrMissing = true;
    expect(await pre({ after: { status: 'sent' }, on: true })).toMatchObject({ refusal: '', enforced: true });
  });

  it('gate on and the requisitions unreadable: refused; with no requisitions table, allowed', async () => {
    world.reqsFail = true;
    expect((await pre({ after: { status: 'sent' }, on: true })).refusal).toMatch(/the approved requisitions could not be read/);
    world.reqsFail = false;
    world.reqsMissing = true;
    expect((await pre({ after: { status: 'sent' }, on: true })).refusal).toBe('');
  });

  it('gate off and no seat: nothing refused, and the note says what happened', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(2)];
    const r = await pre({ after: { status: 'sent' }, on: false });
    expect(r).toMatchObject({ takesSeat: true, enforced: false, refusal: '' });
    expect(r.note).toBe('This offer went beyond the seats. 1 approved seat: 0 joined, 1 held by a live offer, 0 free. With the seat gate on it would have been refused; the owner switches the gate on at /admin/feature-flags.');
  });

  it('gate off and the seats unreadable, or the role gone: nothing refused, and the note says nobody could check', async () => {
    world.failRoleRead = true;
    const r = await pre({ after: { status: 'sent' }, on: false });
    expect(r).toMatchObject({ takesSeat: true, enforced: false, refusal: '', switchUnread: false });
    expect(r.note).toMatch(/^The seats could not be counted \(canceling statement due to statement timeout\), so nobody checked whether this offer went beyond them\. With the seat gate on/);
    world.failRoleRead = false;
    world.role = null;
    expect((await pre({ after: { status: 'sent' }, on: false })).note).toMatch(/^The role this application is for no longer exists, so no seat was checked\./);
  });

  it('gate off on a paused vacancy: the note names the pause, not the seats', async () => {
    world.role = roleRow({ job_status: 'PAUSED' });
    const r = await pre({ after: { status: 'sent' }, on: false, verb: 'extended' });
    expect(r.note).toMatch(/^This offer was extended while the vacancy is paused\./);
  });

  it('a signed letter reissued keeps its seat: one read to check, and no gate asked', async () => {
    world.role = roleRow({ openings: 1 });
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-12-20' })];
    const gate = vi.fn(async () => true);
    const r = await seatPrecheck({
      roleId: ROLE, applicationId: APP(1), todayIso: TODAY, gateEnforced: gate,
      before: seatFromLetter({ status: 'signed', signedAt: '2026-12-20' }), after: seatFromLetter({ status: 'sent', signedAt: null }),
    });
    expect(r).toMatchObject({ takesSeat: false, enforced: false, refusal: '' });
    expect(gate).not.toHaveBeenCalled();
  });

  it('a signed letter reissued for somebody who left early is a new offer, refused with the gate on when no seat is free', async () => {
    world.role = roleRow({ openings: 1 });
    world.joiners = [joined(1, { employment_status: 'resigned', exit_date: '2026-12-10' })];
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-11-20' }), sent(2)];
    const r = await pre({ before: { status: 'signed', signedAt: '2026-11-20' }, after: { status: 'sent', signedAt: null }, on: true });
    expect(r).toMatchObject({ takesSeat: true, enforced: true });
    expect(r.refusal).toMatch(/^The offer was not issued, and nothing was saved: Every seat is held/);
  });

  it('a signed reissue whose check cannot be read is counted, so the gate refuses it rather than guess', async () => {
    world.failRoleRead = true;
    const r = await pre({ before: { status: 'signed', signedAt: '2026-12-20' }, after: { status: 'sent', signedAt: null }, on: true });
    expect(r.takesSeat).toBe(true);
    expect(r.refusal).toMatch(/^The seats could not be counted/);
  });

  it('readOfferSeat names a general application and a deleted role rather than counting nothing', async () => {
    expect(await readOfferSeat(null, APP(1), TODAY)).toMatchObject({ readable: true, noRole: true, decision: null, countsExact: true });
    world.role = null;
    expect(await readOfferSeat(ROLE, APP(1), TODAY)).toMatchObject({ readable: true, roleMissing: true, decision: null });
    expect(await readOfferSeat('nope', APP(1), TODAY)).toMatchObject({ readable: false, countsExact: false });
  });

  it('readOfferSeat says whether every part of the count was read, and whether this holder left early', async () => {
    world.joiners = [joined(1, { employment_status: 'terminated', exit_date: '2026-12-15' })];
    world.letters = [sent(1, { status: 'signed', signed_on: '2026-11-20' })];
    expect(await readOfferSeat(ROLE, APP(1), TODAY)).toMatchObject({ readable: true, countsExact: true, inexactReason: '', ownLeftEarly: true, joinersReadable: true });
    expect(await readOfferSeat(ROLE, APP(2), TODAY)).toMatchObject({ ownLeftEarly: false });
    world.hrMissing = true;
    expect(await readOfferSeat(ROLE, APP(1), TODAY)).toMatchObject({ countsExact: true, joinersReadable: false, joinersAbsent: true });
    world.hrMissing = false;
    world.hrFails = true;
    expect(await readOfferSeat(ROLE, APP(1), TODAY)).toMatchObject({ countsExact: false, joinersAbsent: false, inexactReason: 'the employee register could not be read (canceling statement due to statement timeout).' });
    world.hrFails = false;
    world.reqsMissing = true;
    expect(await readOfferSeat(ROLE, APP(1), TODAY)).toMatchObject({ countsExact: true, requisitionsAbsent: true });
  });
});

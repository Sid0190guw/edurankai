// The offer handler and the seats (Recruitment C2): an offer that takes a seat is refused before anything
// is written when the seat gate is on and no seat is free; when the gate is on and a seat is free, the
// letter is written through the seat lock's transaction; when the gate is off, nothing changes but the
// result says the offer went beyond the seats. The waitlist actions ask every rule again.
//
// The seat engine itself is tested in src/lib/recruitment/seat-guard.test.ts against a fake database
// that behaves as the driver does; here it is a stand-in, so what is pinned is how the handler uses it.
// src/lib/hr/offer-seat-flow.test.ts runs the handler and the real engine together.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({
  ops: [] as any[],
  selects: [] as any[][],
  returns: [] as any[][],
  failOn: null as null | ((op: any) => boolean),
  audit: [] as any[],
  pushes: [] as any[],
  emails: [] as any[],
  stages: [] as any[],
  pre: null as any,
  preCalls: [] as any[],
  lock: { ok: true, error: '', decision: null as any } as { ok: boolean; error: string; decision: any },
  lockCalls: [] as any[],
  seat: null as any,
  seatThrows: false,
  waitAdds: [] as any[],
  waitAddResult: { ok: true, id: 'w1' } as any,
  waitCloses: [] as any[],
  waitCloseResult: { ok: true, closed: 1 } as any,
  place: 'none' as 'waiting' | 'none' | 'missing' | 'unknown',
  events: [] as any[],
  /** Whether a guarded update of a letter matches its row (the status read is still the status stored). */
  letterUpdateMatches: true,
  gateSwitch: false as boolean | null,
  gateAsked: [] as string[],
}));

vi.mock('@/lib/db', async () => {
  const { offerLetters } = await import('@/lib/db/schema');
  const chain = (op: any) => {
    const c: any = {
      from(t: any) { op.table = t; return c; },
      where() { return c; },
      limit() { return c; },
      orderBy() { return c; },
      leftJoin() { return c; },
      set(v: any) { op.values = v; return c; },
      values(v: any) { op.values = v; return c; },
      returning() { op.returning = true; return c; },
      then(res: any, rej: any) {
        world.ops.push(op);
        if (world.failOn && world.failOn(op)) return Promise.reject(Object.assign(new Error('Failed query'), { cause: { message: 'connection reset' } })).then(res, rej);
        // A guarded update of a letter (matched on the status it was read with) returns the row it matched.
        const out = op.kind === 'select' ? (world.selects.shift() ?? [])
          : op.returning && op.kind === 'update' && op.table === offerLetters ? (world.letterUpdateMatches ? [{ id: 'matched' }] : [])
          : op.returning ? (world.returns.shift() ?? [])
          : [];
        return Promise.resolve(out).then(res, rej);
      },
    };
    return c;
  };
  const make = (viaTx: boolean) => ({
    select: (cols?: any) => chain({ kind: 'select', cols, viaTx }),
    update: (t: any) => chain({ kind: 'update', table: t, viaTx }),
    insert: (t: any) => chain({ kind: 'insert', table: t, viaTx }),
  });
  return { db: make(false), __tx: make(true) };
});
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async (a: any) => { world.audit.push(a); return { ok: true }; }) }));
vi.mock('@/lib/push', () => ({
  sendPushToUser: vi.fn(async (to: string, p: any) => { world.pushes.push({ to, ...p }); }),
  sendPushToAdmins: vi.fn(async (p: any) => { world.pushes.push({ to: 'admins', ...p }); }),
}));
vi.mock('@/lib/hr/letter-mail', () => ({
  LETTER_TOKENS: [],
  sendLetterEmail: vi.fn(async (input: any) => { world.emails.push(input); return { sent: true, removed: [], message: 'Emailed to the candidate.' }; }),
}));
vi.mock('@/lib/application-stages', () => ({ advanceStage: vi.fn(async (a: any) => { world.stages.push(a); return { ok: true }; }) }));
vi.mock('@/lib/auth/password', () => ({ hashPassword: vi.fn(async () => 'hashed') }));
vi.mock('@/lib/auth/handle', () => ({ generateInternalHandle: vi.fn(async () => 'era-handle') }));
vi.mock('@/lib/hr/brand-doc', () => ({ offerSummaryHtml: () => '<p>summary</p>' }));
vi.mock('@/lib/feature-flags', () => ({
  isFeatureEnabled: vi.fn(async () => false),
  featureSwitchState: vi.fn(async (key: string) => { world.gateAsked.push(key); return world.gateSwitch; }),
}));
// One civil day for every test, so a date in the letters below never passes while the suite stands still.
vi.mock('@/lib/page-safety', async (orig) => ({ ...((await orig()) as any), civilToday: () => '2026-12-26' }));
vi.mock('@/lib/recruitment/seat-guard', async (orig) => {
  const real: any = await orig();
  const { __tx } = (await import('@/lib/db')) as any;
  return {
    ...real,
    seatPrecheck: vi.fn(async (input: any) => { world.preCalls.push(input); return world.pre || real.NO_SEAT_CHECK; }),
    writeUnderSeatLock: vi.fn(async (input: any) => {
      world.lockCalls.push(input);
      if (!world.lock.ok) return { ok: false, error: world.lock.error, decision: world.lock.decision };
      const value = await input.write(__tx);
      return { ok: true, value, decision: { ok: true } };
    }),
    readOfferSeat: vi.fn(async () => { if (world.seatThrows) throw new Error('register read blew up'); return world.seat; }),
  };
});
vi.mock('@/lib/recruitment/waitlist', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    addToWaitlist: vi.fn(async (i: any) => { world.waitAdds.push(i); return world.waitAddResult; }),
    closeWaitlistEntry: vi.fn(async (i: any) => { world.waitCloses.push(i); return world.waitCloseResult; }),
    waitingPlace: vi.fn(async () => world.place),
  };
});
// Nothing about a candidate is written into the vacancy history any more; this catches a regression.
vi.mock('@/lib/recruitment/store', () => ({
  recordVacancyEvent: vi.fn(async (ev: any) => { world.events.push(ev); return { ok: true }; }),
}));

import { offerLetters, users, applicationMessages, applications } from '@/lib/db/schema';
import { runOfferAction, NOT_ALLOWED_OFFER, WAITLIST_THREAD_MESSAGE } from '@/lib/hr/offer-actions';
import { NOT_SET_UP } from '@/lib/recruitment/waitlist';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const APP_ID = 'cccccccc-0000-4000-8000-000000000003';
const OFFER_ID = 'eeeeeeee-0000-4000-8000-000000000005';
const NEW_USER = 'ffffffff-0000-4000-8000-000000000006';
const ACTOR = { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Desk Person', email: 'desk.person@example.org' };
const baseApp = (o: any = {}) => ({
  id: APP_ID, status: 'offer', applicantUserId: null as any, email: 'candidate@example.org', roleId: ROLE,
  firstName: 'Test', lastName: 'Candidate', roleTitleSnapshot: 'HR Intern', departmentSnapshot: 'People & Talent',
  level: 'Intern', engagementType: 'Internship', compensation: null, phone: '', city: '', ...o,
});
const payRole = { level: 'Intern', engagementType: 'Internship', title: 'HR Intern', slug: '' };
const fdOf = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const letterFields = (o: Record<string, string> = {}) => ({
  action: 'generate', candidateName: 'Test Candidate', candidateEmail: 'candidate@example.org', roleTitle: 'HR Intern',
  signatoryName: 'Desk Person', employmentType: 'Internship', refNumber: 'ERA-1', expiryDate: '2027-01-31', ...o,
});
const draftLetter = (o: any = {}) => ({
  id: 'dddddddd-0000-4000-8000-000000000004', token: 'tok', status: 'draft', candidateName: 'Test Candidate',
  candidateEmail: 'candidate@example.org', roleTitle: 'HR Intern', department: '', refNumber: 'ERA-1',
  createdUserId: 'bbbbbbbb-0000-4000-8000-000000000002', content: {}, responseDeadline: null, expiryDate: null, ...o,
});
const run = (fd: FormData, o: any = {}) => runOfferAction({
  fd, applicationId: APP_ID, app: baseApp(o.app), payRole, existingOffer: null, actor: ACTOR,
  mayIssueOffer: true, surface: 'console', surfacePath: '/admin/applications/[id]/offer-letter', ...o, ...(o.app ? { app: baseApp(o.app) } : {}),
});
/** A new letter's insert, then a new account's insert, return these ids. */
const newLetterIds = () => world.returns.push([{ id: OFFER_ID }], [{ id: NEW_USER }]);
const letterWrites = () => world.ops.filter((o) => o.table === offerLetters && o.kind !== 'select');
const userOps = () => world.ops.filter((o) => o.table === users);
const full = { ok: false, reason: 'Every seat is held by a joiner or a live offer.', waitlist: true, status: 'open', counts: { total: 1, joined: 0, reserved: 1, available: 0 }, roleCounts: { total: 1, joined: 0, reserved: 1, available: 0 } };
const free = { ok: true, joined: false, status: 'open', counts: { total: 2, joined: 0, reserved: 1, available: 1 }, roleCounts: { total: 2, joined: 0, reserved: 1, available: 1 } };
const REFUSED = 'The offer was not issued, and nothing was saved: Every seat is held by a joiner or a live offer.';
const HINT = ' You can put the candidate on the waitlist from this page.';
const gateOn = (o: any = {}) => ({ takesSeat: true, enforced: true, refusal: '', note: '', roleId: ROLE, decision: free, ...o });

beforeEach(() => {
  world.ops = []; world.selects = []; world.returns = []; world.failOn = null; world.audit = []; world.pushes = []; world.emails = []; world.stages = [];
  world.pre = null; world.preCalls = []; world.lock = { ok: true, error: '', decision: null }; world.lockCalls = [];
  world.seat = { readable: true, reason: null, noRole: false, roleMissing: false, decision: full, joinersReadable: true, joinersAbsent: false, requisitionsReadable: true, requisitionsAbsent: false, countsExact: true, inexactReason: '', ownLeftEarly: false, title: 'HR Intern' };
  world.seatThrows = false;
  world.waitAdds = []; world.waitAddResult = { ok: true, id: 'w1' }; world.waitCloses = []; world.waitCloseResult = { ok: true, closed: 1 };
  world.place = 'none';
  world.events = [];
  world.letterUpdateMatches = true; world.gateSwitch = false; world.gateAsked = [];
});

describe('issuing an offer against the seats', () => {
  it('asks about the seat with what the letter is now and what the write leaves', async () => {
    newLetterIds();
    await run(fdOf(letterFields()));
    expect(world.preCalls).toHaveLength(1);
    const p = world.preCalls[0];
    expect(p.roleId).toBe(ROLE);
    expect(p.applicationId).toBe(APP_ID);
    expect(p.before).toBeNull();
    expect(p.after).toMatchObject({ status: 'sent', expiresOn: '2027-01-31', signedAt: null, withdrawnAt: null, declinedAt: null });
    await run(fdOf(letterFields({ saveDraft: '1' })), { existingOffer: draftLetter() });
    expect(world.preCalls[1].before).toMatchObject({ status: 'draft' });
    expect(world.preCalls[1].after).toMatchObject({ status: 'draft' });
    // A signed letter reissued: its signature is cleared in what the write leaves.
    await run(fdOf(letterFields({ reissueSigned: '1', editNote: 'Joining date moved' })), { existingOffer: draftLetter({ status: 'signed', signedAt: '2026-12-20T10:00:00Z' }) });
    expect(world.preCalls[2].before).toMatchObject({ status: 'signed', signedAt: '2026-12-20T10:00:00Z' });
    expect(world.preCalls[2].after).toMatchObject({ status: 'sent', signedAt: null });
  });

  it('gate on and no seat: nothing is written, no account is made, nobody is told, nothing is recorded', async () => {
    world.pre = gateOn({ refusal: REFUSED, decision: { ...full, waitlist: false } });
    const out = await run(fdOf(letterFields()));
    expect(out.errorMsg).toBe(REFUSED);
    expect(out.successMsg).toBe('');
    expect(world.ops.filter((o) => o.kind !== 'select')).toEqual([]);
    expect(userOps()).toEqual([]);
    expect(world.lockCalls).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.emails).toEqual([]);
    expect(world.stages).toEqual([]);
    expect(world.audit).toEqual([]);
    expect(world.waitCloses).toEqual([]);
  });

  it('a refusal because every seat is held offers the waitlist, only for an open application and only where it is set up', async () => {
    world.pre = gateOn({ refusal: REFUSED, decision: full });
    expect((await run(fdOf(letterFields()))).errorMsg).toBe(REFUSED + HINT);
    world.place = 'missing';
    expect((await run(fdOf(letterFields()))).errorMsg).toMatch(/^The offer was not issued.* The waitlist is not set up on this database yet, so nobody can be put on it until an administrator presses Create module tables on \/admin\/setup\.$/);
    world.place = 'unknown';
    expect((await run(fdOf(letterFields()))).errorMsg).toBe(REFUSED);
    // Already waiting: not offered a second place.
    world.place = 'waiting';
    expect((await run(fdOf(letterFields()))).errorMsg).toBe(REFUSED + ' They are already on the waitlist for this role.');
    world.place = 'none';
    for (const status of ['rejected', 'withdrawn', 'hired']) {
      expect((await run(fdOf(letterFields()), { app: { status } })).errorMsg, status).toBe(REFUSED);
    }
  });

  it('gate on and a seat free: the new letter is written through the lock, and the account is made after it', async () => {
    world.pre = gateOn();
    newLetterIds();
    const out = await run(fdOf(letterFields()));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(world.lockCalls).toHaveLength(1);
    expect(world.lockCalls[0]).toMatchObject({ roleId: ROLE, applicationId: APP_ID, expectNoLetter: true });
    const writes = letterWrites();
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ kind: 'insert', viaTx: true });
    expect(writes[0].values.status).toBe('sent');
    expect(writes[0].values.createdUserId).toBeNull();
    // The account comes after the letter, and is linked to it by a second write.
    const iLetter = world.ops.indexOf(writes[0]);
    const iFirstUser = world.ops.findIndex((o) => o.table === users);
    expect(iFirstUser).toBeGreaterThan(iLetter);
    expect(writes[1]).toMatchObject({ kind: 'update', viaTx: false, values: { createdUserId: NEW_USER } });
    expect(world.pushes.find((p) => p.to === NEW_USER)).toMatchObject({ title: 'Your offer letter is ready' });
    expect(world.audit[0]).toMatchObject({ action: 'offer.letter.issued' });
    expect(world.audit[0].diff).toMatchObject({ seatGate: true, seatTaken: true, waitlistClosed: true, accountCreated: true });
    // Somebody who was waiting has their place closed as offered, and the result says so.
    expect(world.waitCloses).toEqual([expect.objectContaining({ roleId: ROLE, applicationId: APP_ID, status: 'offered' })]);
    expect(out.successMsg).toContain('Their place on the waitlist is closed as offered.');
    expect(world.events).toEqual([]);
  });

  it('gate on, and the seat went to somebody else a moment earlier: refused under the lock, no account, nothing after the write', async () => {
    world.pre = gateOn();
    world.lock = { ok: false, error: REFUSED, decision: full };
    const out = await run(fdOf(letterFields()));
    expect(out.errorMsg).toBe(REFUSED + HINT);
    expect(out.successMsg).toBe('');
    expect(letterWrites()).toEqual([]);
    expect(userOps()).toEqual([]);
    expect(world.stages).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.emails).toEqual([]);
    expect(world.audit).toEqual([]);
    expect(world.waitCloses).toEqual([]);
  });

  it('gate on: sending a draft updates it through the lock, as a correction, not a new letter', async () => {
    world.pre = gateOn();
    const out = await run(fdOf(letterFields()), { existingOffer: draftLetter() });
    expect(out.successMsg).toMatch(/^Offer issued/);
    expect(world.lockCalls[0]).toMatchObject({ expectNoLetter: false });
    const writes = letterWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ kind: 'update', viaTx: true });
    expect(writes[0].values.status).toBe('sent');
    // The draft already had an account, so none is made.
    expect(userOps()).toEqual([]);
  });

  it('a draft without an account: the account is made only after the locked write, and never when the lock refuses', async () => {
    world.pre = gateOn();
    world.lock = { ok: false, error: REFUSED, decision: null };
    await run(fdOf(letterFields()), { existingOffer: draftLetter({ createdUserId: null }) });
    expect(userOps()).toEqual([]);
    world.lock = { ok: true, error: '', decision: null };
    world.returns.push([{ id: NEW_USER }]);
    const out = await run(fdOf(letterFields()), { existingOffer: draftLetter({ createdUserId: null }) });
    expect(out.successMsg).toMatch(/^Offer issued\. TEMPORARY PASSWORD/);
    const writes = letterWrites();
    expect(writes[0]).toMatchObject({ kind: 'update', viaTx: true });
    expect(writes[0].values.createdUserId).toBeUndefined();
    expect(world.ops.findIndex((o) => o.table === users)).toBeGreaterThan(world.ops.indexOf(writes[0]));
    expect(writes[1]).toMatchObject({ kind: 'update', viaTx: false, values: { createdUserId: NEW_USER } });
    expect(world.pushes.find((p) => p.to === NEW_USER)).toBeTruthy();
  });

  it('an account that could not be linked to the letter is said, and the offer still stands', async () => {
    world.failOn = (op) => op.kind === 'update' && op.table === offerLetters && !!op.values && 'createdUserId' in op.values && Object.keys(op.values).length === 1;
    newLetterIds();
    const out = await run(fdOf(letterFields()));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(out.errorMsg).toContain('The portal account was made, but linking it to the letter failed (connection reset), so the candidate may be refused when they open the letter.');
  });

  it('a lapsed letter revived by a correction is refused under the lock without a row saying it was edited', async () => {
    world.pre = gateOn();
    world.lock = { ok: false, error: REFUSED, decision: null };
    const lapsed = draftLetter({ status: 'sent', expiryDate: '2026-12-01' });
    const out = await run(fdOf(letterFields({ editNote: 'New expiry date agreed by phone' })), { existingOffer: lapsed });
    expect(out.errorMsg).toBe(REFUSED);
    expect(world.lockCalls[0]).toMatchObject({ expectNoLetter: false });
    expect(letterWrites()).toEqual([]);
    expect(world.audit).toEqual([]);
    expect(world.waitCloses).toEqual([]);
    // The same correction with a seat free is written, recorded as edited, and closes a waiting place.
    world.lock = { ok: true, error: '', decision: null };
    const ok = await run(fdOf(letterFields({ editNote: 'New expiry date agreed by phone' })), { existingOffer: lapsed });
    expect(ok.successMsg).toBe('Offer letter updated. Their place on the waitlist is closed as offered.');
    expect(world.audit).toEqual([expect.objectContaining({ action: 'offer.letter.edited', diff: expect.objectContaining({ note: 'New expiry date agreed by phone', seatGate: true, seatTaken: true, waitlistClosed: true }) })]);
    expect(world.waitCloses).toEqual([expect.objectContaining({ status: 'offered' })]);
  });

  it('a correction that takes no seat closes no waiting place', async () => {
    const live = draftLetter({ status: 'sent', expiryDate: '2027-01-31' });
    const out = await run(fdOf(letterFields({ editNote: 'Spelling of the name corrected' })), { existingOffer: live });
    expect(out.successMsg).toBe('Offer letter updated.');
    expect(world.waitCloses).toEqual([]);
    expect(world.audit[0]).toMatchObject({ action: 'offer.letter.edited', diff: expect.objectContaining({ seatTaken: false }) });
  });

  it('gate off: written as before, without the lock, and the result says it went beyond the seats', async () => {
    world.pre = { takesSeat: true, enforced: false, refusal: '', note: 'This offer went beyond the seats. 1 approved seat.', roleId: ROLE, decision: full };
    newLetterIds();
    const out = await run(fdOf(letterFields()));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(out.errorMsg).toContain('This offer went beyond the seats. 1 approved seat.');
    expect(world.lockCalls).toEqual([]);
    expect(letterWrites()[0]).toMatchObject({ kind: 'insert', viaTx: false });
    expect(world.audit[0].diff).toMatchObject({ seatGate: false, seatTaken: true });
  });

  it('gate off: sending a draft beyond the seats says so too', async () => {
    world.pre = { takesSeat: true, enforced: false, refusal: '', note: 'This offer went beyond the seats. 1 approved seat.', roleId: ROLE, decision: full };
    const out = await run(fdOf(letterFields()), { existingOffer: draftLetter() });
    expect(out.successMsg).toMatch(/^Offer issued/);
    expect(out.errorMsg).toContain('This offer went beyond the seats. 1 approved seat.');
    expect(world.lockCalls).toEqual([]);
    expect(letterWrites()[0]).toMatchObject({ kind: 'update', viaTx: false });
  });

  it('a general application (no role) closes no waitlist entry', async () => {
    newLetterIds();
    const out = await run(fdOf(letterFields()), { app: { roleId: null } });
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(world.preCalls[0].roleId).toBe('');
    expect(world.waitCloses).toEqual([]);
  });

  it('a waitlist entry that could not be marked offered is said, and the offer still stands', async () => {
    newLetterIds();
    world.waitCloseResult = { ok: false, error: 'connection reset' };
    const out = await run(fdOf(letterFields()));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(out.successMsg).not.toContain('closed as offered');
    expect(out.errorMsg).toContain('its waitlist entry was not marked as offered: connection reset');
    // No table means no waitlist, so there is nothing to say.
    newLetterIds();
    world.waitCloseResult = { ok: false, tableMissing: true, error: 'not set up' };
    const again = await run(fdOf(letterFields()));
    expect(again.errorMsg).not.toContain('waitlist');
    // Nobody was waiting: nothing to say either.
    newLetterIds();
    world.waitCloseResult = { ok: true, closed: 0 };
    expect((await run(fdOf(letterFields()))).successMsg).not.toContain('waitlist');
  });

  it('what the precheck throws is reported as a failure, and nothing is written', async () => {
    const { seatPrecheck } = (await import('@/lib/recruitment/seat-guard')) as any;
    seatPrecheck.mockImplementationOnce(async () => { throw Object.assign(new Error('Failed query'), { cause: { message: 'statement timeout' } }); });
    const out = await run(fdOf(letterFields()));
    expect(out.errorMsg).toBe('Failed: statement timeout');
    expect(out.successMsg).toBe('');
    expect(world.ops.filter((o) => o.kind !== 'select')).toEqual([]);
  });
});

describe('a withdrawn or declined letter sent again', () => {
  const withdrawn = (o: any = {}) => draftLetter({ status: 'withdrawn', withdrawnAt: '2026-12-20T09:00:00Z', withdrawnReason: 'Budget frozen', expiryDate: '2027-01-31', ...o });
  const declined = (o: any = {}) => draftLetter({ status: 'declined', declinedAt: '2026-12-21T09:00:00Z', declinedReason: 'Took a course instead', expiryDate: '2027-01-31', ...o });
  const note = { editNote: 'Budget approved again; reissued' };

  it('clears the withdrawal on the row, keeps it on the letter record, and asks about the seat as a new offer', async () => {
    world.pre = gateOn();
    const out = await run(fdOf(letterFields(note)), { existingOffer: withdrawn() });
    const p = world.preCalls[0];
    expect(p.before).toMatchObject({ status: 'withdrawn', withdrawnAt: '2026-12-20T09:00:00Z' });
    expect(p.after).toMatchObject({ status: 'sent', withdrawnAt: null, declinedAt: null });
    const w = letterWrites()[0];
    expect(w).toMatchObject({ kind: 'update', viaTx: true });
    expect(w.values).toMatchObject({ status: 'sent', withdrawnAt: null, withdrawnReason: null, declinedAt: null, declinedReason: null });
    expect(w.values.content.revivals).toEqual([expect.objectContaining({ from: 'withdrawn', withdrawnAt: '2026-12-20T09:00:00.000Z', withdrawnReason: 'Budget frozen', note: note.editNote, byName: 'Desk Person' })]);
    expect(out.successMsg).toBe('Letter reissued. The offer had been withdrawn and is open again; the withdrawal is kept on the letter record. Their place on the waitlist is closed as offered.');
    expect(world.pushes.find((x) => x.to === 'bbbbbbbb-0000-4000-8000-000000000002')).toMatchObject({ title: 'Your offer is open again' });
    expect(world.audit[0]).toMatchObject({ action: 'offer.letter.edited', diff: expect.objectContaining({ revived: 'withdrawn', seatTaken: true }) });
  });

  it('a declined letter on an application the decline closed says the application is still closed, in words for each door', async () => {
    world.pre = gateOn();
    const out = await run(fdOf(letterFields(note)), { existingOffer: declined(), app: { status: 'rejected' } });
    expect(out.successMsg).toMatch(/^Letter reissued\. The offer had been declined and is open again; the decline is kept on the letter record\. The application is still marked "Closed": set its status on the application page \(Status panel at \/admin\/applications\/cccccccc-0000-4000-8000-000000000003\) so it matches the letter\./);
    world.pre = gateOn();
    const desk = await run(fdOf(letterFields(note)), { existingOffer: declined(), app: { status: 'rejected' }, surface: 'desk' });
    expect(desk.successMsg).toContain('The application is still marked "Closed". Its status is set in the admin console by whoever runs applications.');
  });

  it('a letter withdrawn after it was signed is signed again: the signature is cleared and kept in its history', async () => {
    world.pre = gateOn();
    const out = await run(fdOf(letterFields(note)), { existingOffer: withdrawn({ signedAt: '2026-12-10T09:00:00Z', signatureDataUrl: 'data:image/png;base64,AA', content: { signedName: 'Test Candidate' } }) });
    expect(world.preCalls[0].after).toMatchObject({ signedAt: null });
    const w = letterWrites()[0];
    expect(w.values).toMatchObject({ signedAt: null, signatureDataUrl: null, signatureIp: null, signatureUserAgent: null });
    expect(w.values.content.signedHistory).toEqual([expect.objectContaining({ signedAt: '2026-12-10T09:00:00.000Z', signedName: 'Test Candidate', reason: note.editNote })]);
    expect(out.successMsg).toMatch(/kept on the letter record, with the signature it had\./);
    expect(world.audit[0].diff).toMatchObject({ signatureCleared: true });
  });

  it('refused by the gate: nothing is written, and a declined candidate whose application is closed is not offered the waitlist', async () => {
    world.pre = gateOn({ refusal: REFUSED, decision: full });
    const out = await run(fdOf(letterFields(note)), { existingOffer: declined(), app: { status: 'rejected' } });
    expect(out.errorMsg).toBe(REFUSED);
    expect(letterWrites()).toEqual([]);
    const open = await run(fdOf(letterFields(note)), { existingOffer: withdrawn() });
    expect(open.errorMsg).toBe(REFUSED + HINT);
  });

  it('an earlier revival is kept when the letter is corrected again', async () => {
    const live = draftLetter({ status: 'sent', expiryDate: '2027-01-31', content: { revivals: [{ from: 'withdrawn', note: 'first' }] } });
    await run(fdOf(letterFields({ editNote: 'Joining date moved a week' })), { existingOffer: live });
    expect(letterWrites()[0].values.content.revivals).toEqual([{ from: 'withdrawn', note: 'first' }]);
    expect(letterWrites()[0].values.withdrawnAt).toBeUndefined();
  });
});

describe('extending an offer before its letter', () => {
  it('is asked about as an offer, with the verb it is said with', async () => {
    await run(fdOf({ action: 'extend_offer' }), { app: { status: 'interview' } });
    expect(world.preCalls).toHaveLength(1);
    expect(world.preCalls[0]).toMatchObject({ roleId: ROLE, verb: 'extended', before: null, after: expect.objectContaining({ status: 'sent', expiresOn: null }) });
  });

  it('gate on and no seat: refused, the application is not moved, and nobody is told', async () => {
    world.pre = gateOn({ refusal: 'The offer was not extended, and nothing was saved: Every seat is held by a joiner or a live offer.', decision: full });
    const out = await run(fdOf({ action: 'extend_offer' }), { app: { status: 'interview' } });
    expect(out.errorMsg).toBe('The offer was not extended, and nothing was saved: Every seat is held by a joiner or a live offer.' + HINT);
    expect(world.ops.filter((o) => o.table === applications && o.kind === 'update')).toEqual([]);
    expect(world.stages).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('gate off: extended as before, and the note says the gate would have refused it', async () => {
    world.pre = { takesSeat: true, enforced: false, refusal: '', note: 'This offer was extended while the vacancy is paused.', roleId: ROLE, decision: full };
    const out = await run(fdOf({ action: 'extend_offer' }), { app: { status: 'interview' } });
    expect(out.successMsg).toMatch(/^Offer extension confirmed/);
    expect(out.errorMsg).toContain('This offer was extended while the vacancy is paused.');
    expect(world.audit[0]).toMatchObject({ action: 'offer.extended', diff: expect.objectContaining({ seatGate: false, seatCounted: true }) });
    // An extension reserves nothing, so no waiting place closes.
    expect(world.waitCloses).toEqual([]);
  });
});

describe('the waitlist actions', () => {
  it('need offers.edit like every other action, and touch nothing without it', async () => {
    for (const action of ['waitlist_add', 'waitlist_leave']) {
      const out = await run(fdOf({ action, reason: 'a good reason' }), { mayIssueOffer: false });
      expect(out.errorMsg).toBe(NOT_ALLOWED_OFFER);
    }
    expect(world.waitAdds.length + world.waitCloses.length + world.events.length + world.audit.length).toBe(0);
  });

  it('puts a candidate on the waitlist only when every seat is held, and tells them on their thread', async () => {
    const out = await run(fdOf({ action: 'waitlist_add', waitlistNote: 'Strong interview' }), { app: { applicantUserId: NEW_USER } });
    expect(out.successMsg).toBe('Put on the waitlist for this role. Their application status is unchanged, and they are told on their application thread.');
    expect(out.errorMsg).toBe('');
    expect(world.waitAdds).toEqual([expect.objectContaining({ roleId: ROLE, applicationId: APP_ID, note: 'Strong interview' })]);
    const msg = world.ops.find((o) => o.table === applicationMessages && o.kind === 'insert');
    expect(msg.values).toMatchObject({ applicationId: APP_ID, isSystem: true, body: WAITLIST_THREAD_MESSAGE });
    // It promises nothing the hiring clock could break.
    expect(WAITLIST_THREAD_MESSAGE).not.toMatch(/stays open/);
    expect(WAITLIST_THREAD_MESSAGE).toMatch(/Being on the waitlist does not close your application\./);
    expect(world.events).toEqual([]);
    expect(world.audit).toEqual([expect.objectContaining({ action: 'recruitment.waitlist.add', entity: 'application', entityId: APP_ID })]);
  });

  it('a thread message that was not written is said, and the success line does not claim it', async () => {
    world.failOn = (op) => op.table === applicationMessages;
    const out = await run(fdOf({ action: 'waitlist_add' }), { app: { applicantUserId: NEW_USER } });
    expect(out.successMsg).toBe('Put on the waitlist for this role. Their application status is unchanged.');
    expect(out.errorMsg).toContain('the note telling them so was NOT added to their thread');
  });

  it('an application with no portal account: the note is written, and nobody is told they can read it', async () => {
    const out = await run(fdOf({ action: 'waitlist_add' }));
    expect(out.successMsg).toBe('Put on the waitlist for this role. Their application status is unchanged.');
    expect(out.errorMsg).toBe('This application has no portal account attached, so the candidate cannot read the note on their thread. Tell them yourself.');
    expect(world.ops.some((o) => o.table === applicationMessages && o.kind === 'insert')).toBe(true);
    expect(world.audit).toEqual([expect.objectContaining({ action: 'recruitment.waitlist.add' })]);
  });

  it('asks the count whether this candidate holds a seat: a joiner, a live letter, or a signed letter left behind', async () => {
    // Joined and still in post: they hold a seat as a joiner.
    world.seat = { ...world.seat, decision: { ...free, joined: true } };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('This candidate has joined, so they hold a seat as a joiner and were not put on the waitlist.');
    // A letter the count holds for them: the role's seats count it, the others' do not.
    world.seat = { ...world.seat, decision: { ...full, roleCounts: { total: 1, joined: 0, reserved: 2, available: 0 } } };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('This candidate already holds a seat with a live offer, so they were not put on the waitlist.');
    expect(world.waitAdds).toEqual([]);
    // A signed letter whose holder joined and left early holds nothing, so they can wait again.
    world.seat = { ...world.seat, decision: full };
    const back = await run(fdOf({ action: 'waitlist_add' }), { existingOffer: draftLetter({ status: 'signed', signedAt: '2026-11-20T10:00:00Z' }) });
    expect(back.successMsg).toMatch(/^Put on the waitlist for this role\./);
    expect(world.waitAdds).toHaveLength(1);
  });

  it('refuses an application that is closed, withdrawn or hired, before anything is read', async () => {
    const said: Record<string, string> = {
      rejected: 'This application is closed, so they were not put on the waitlist. Nothing was saved.',
      withdrawn: 'This application is withdrawn, so they were not put on the waitlist. Nothing was saved.',
      hired: 'This candidate is already hired, so they were not put on the waitlist. Nothing was saved.',
    };
    for (const status of Object.keys(said)) {
      expect((await run(fdOf({ action: 'waitlist_add' }), { app: { status } })).errorMsg, status).toBe(said[status]);
    }
    expect(world.waitAdds).toEqual([]);
  });

  it('refuses when a seat is free, when the vacancy is not open, without a role, and for a live offer', async () => {
    world.seat = { ...world.seat, decision: free };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toMatch(/^A seat is free on this role/);
    world.seat = { ...world.seat, decision: free, countsExact: false, inexactReason: 'the employee register could not be read (timeout).' };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('The seats could not be counted exactly, so nobody was put on the waitlist: the employee register could not be read (timeout).');
    // Every seat held as far as the offers show, but the register unread: a seat may be free (a joiner who
    // left), so "every seat is held" is not known and nobody is put on the waitlist.
    world.seat = { ...world.seat, decision: full, countsExact: false, inexactReason: 'the approved requisitions could not be read (timeout).' };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('The seats could not be counted exactly, so nobody was put on the waitlist: the approved requisitions could not be read (timeout).');
    world.seat = { ...world.seat, countsExact: true, decision: { ...full, waitlist: false, reason: 'Offers are made only while the vacancy is open. It is paused.' } };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toMatch(/^Offers are made only while the vacancy is open\. It is paused\. The waitlist is for/);
    expect((await run(fdOf({ action: 'waitlist_add' }), { app: { roleId: null } })).errorMsg).toMatch(/not for a listed role/);
    world.seat = { ...world.seat, decision: { ...full, roleCounts: { total: 1, joined: 0, reserved: 2, available: 0 } } };
    const live = await run(fdOf({ action: 'waitlist_add' }), { existingOffer: draftLetter({ status: 'sent', expiryDate: '2099-12-31' }) });
    expect(live.errorMsg).toMatch(/already holds a seat with a live offer/);
    world.seat = { ...world.seat, readable: false, decision: null, reason: 'timeout' };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toMatch(/^The seats could not be counted, so nobody was put on the waitlist: timeout/);
    world.seat = { ...world.seat, readable: true, decision: null, reason: null, roleMissing: true };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('The seats could not be counted, so nobody was put on the waitlist: the role no longer exists');
    world.seatThrows = true;
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('Failed: register read blew up');
    expect(world.waitAdds).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('a waitlist that is not set up, or that refused the entry, says so and records nothing', async () => {
    world.waitAddResult = { ok: false, tableMissing: true, error: NOT_SET_UP };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe(NOT_SET_UP);
    world.waitAddResult = { ok: false, error: 'The waitlist entry was not saved: connection reset' };
    expect((await run(fdOf({ action: 'waitlist_add' }))).errorMsg).toBe('The waitlist entry was not saved: connection reset Nothing was saved.');
    expect(world.ops.some((o) => o.table === applicationMessages)).toBe(false);
    expect(world.audit).toEqual([]);
  });

  it('an application already waiting changes nothing and sends no second message', async () => {
    world.waitAddResult = { ok: true, already: true };
    const out = await run(fdOf({ action: 'waitlist_add' }));
    expect(out.successMsg).toBe('Already on the waitlist for this role. Nothing changed.');
    expect(world.ops.some((o) => o.table === applicationMessages)).toBe(false);
    expect(world.audit).toEqual([]);
  });

  it('takes a candidate off with a reason, and says when they were not waiting', async () => {
    const out = await run(fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere' }));
    expect(out.successMsg).toBe('Taken off the waitlist, with your reason, which is kept with the place. The candidate is not told by this, and their application status is unchanged.');
    expect(world.waitCloses).toEqual([expect.objectContaining({ status: 'removed', reason: 'Took another offer elsewhere' })]);
    expect(world.events).toEqual([]);
    expect(world.audit).toEqual([expect.objectContaining({ action: 'recruitment.waitlist.remove' })]);
    world.waitCloseResult = { ok: true, closed: 0 };
    expect((await run(fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere' }))).errorMsg).toBe('That place is no longer waiting on this role, so nothing was changed. Reload the page.');
    world.waitCloseResult = { ok: false, tableMissing: true, error: NOT_SET_UP };
    expect((await run(fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere' }))).errorMsg).toBe(NOT_SET_UP);
    expect((await run(fdOf({ action: 'waitlist_leave', reason: 'x' }), { app: { roleId: null } })).errorMsg).toMatch(/on no waitlist/);
  });

  it('closes only the place the page showed, and the audit row names it', async () => {
    const W = 'bbbbbbbb-0000-4000-8000-000000000009';
    await run(fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere', entry: W }));
    expect(world.waitCloses).toEqual([expect.objectContaining({ entryId: W, status: 'removed' })]);
    expect(world.audit[0].diff).toMatchObject({ waitlistId: W, reason: 'Took another offer elsewhere' });
    // A page from before the form named its place: the application's waiting place, as before.
    world.waitCloses = [];
    await run(fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere' }));
    expect(world.waitCloses).toEqual([expect.objectContaining({ entryId: '' })]);
  });
});

describe('the seat gate switch', () => {
  it('is read strictly, by name, only when the write takes a seat; its answer goes to the precheck as it came', async () => {
    newLetterIds();
    await run(fdOf(letterFields()));
    const asked = world.preCalls[0].gateEnforced;
    world.gateSwitch = null;
    expect(await asked()).toBeNull();
    world.gateSwitch = true;
    expect(await asked()).toBe(true);
    expect(world.gateAsked).toEqual(['recruitmentSeatGate', 'recruitmentSeatGate']);
  });

  it('a switch that could not be read is recorded as such on the audit row', async () => {
    world.pre = gateOn({ switchUnread: true });
    newLetterIds();
    const out = await run(fdOf(letterFields()));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(world.audit[0].diff).toMatchObject({ seatGate: 'switch unread, enforced', seatTaken: true });
    // A write that takes no seat never asks: recorded as not asked.
    world.audit = [];
    world.pre = null;
    await run(fdOf(letterFields({ editNote: 'Spelling of the name corrected' })), { existingOffer: draftLetter({ status: 'sent', expiryDate: '2027-01-31' }) });
    expect(world.audit[0].diff).toMatchObject({ seatGate: 'not asked', seatTaken: false });
  });
});

describe('the dates a letter is sent with', () => {
  it('a date that is not a calendar day is refused before anything is asked or written', async () => {
    for (const [field, value, said] of [['expiryDate', '31/01/2027', 'expiry date'], ['expiryDate', '2027-02-30', 'expiry date'], ['responseDeadline', '2027-01-15T10:00', 'reply-by date']]) {
      world.ops = []; world.preCalls = [];
      const out = await run(fdOf(letterFields({ [field]: value })));
      expect(out.errorMsg, value).toBe('The ' + said + ' must be a calendar date written YYYY-MM-DD. Nothing was saved.');
      expect(world.preCalls).toEqual([]);
      expect(world.ops.filter((o) => o.kind !== 'select')).toEqual([]);
    }
  });

  it('a letter is not sent with an expiry date that has passed; a draft may keep one', async () => {
    const out = await run(fdOf(letterFields({ expiryDate: '2026-12-25' })));
    expect(out.errorMsg).toBe('The expiry date has passed (2026-12-25), so the candidate would receive a letter they cannot sign. Set an expiry date from today on, or withdraw the offer instead. Nothing was saved.');
    expect(world.preCalls).toEqual([]);
    expect(letterWrites()).toEqual([]);
    // Today is still open.
    newLetterIds();
    expect((await run(fdOf(letterFields({ expiryDate: '2026-12-26' })))).successMsg).toMatch(/^Offer letter issued/);
    // A correction of a sent letter is a send: refused too.
    const fix = await run(fdOf(letterFields({ expiryDate: '2026-12-01', editNote: 'Spelling corrected' })), { existingOffer: draftLetter({ status: 'sent', expiryDate: '2027-01-31' }) });
    expect(fix.errorMsg).toMatch(/^The expiry date has passed \(2026-12-01\)/);
    world.returns.push([{ id: OFFER_ID }]);
    const draft = await run(fdOf(letterFields({ expiryDate: '2026-12-01', saveDraft: '1' })));
    expect(draft.successMsg).toMatch(/^Draft saved \(not sent\)/);
  });
});

describe('a letter that changed while the form was open', () => {
  it('is not overwritten: the update matches only the status it was read with, and nothing after it runs', async () => {
    world.pre = gateOn();
    world.letterUpdateMatches = false;
    const out = await run(fdOf(letterFields()), { existingOffer: draftLetter({ createdUserId: null }), app: { status: 'interview' } });
    expect(out.errorMsg).toBe('This letter changed while you were working on it (it may have just been signed, declined or withdrawn), so nothing was saved. Reload the page to see it as it is now.');
    expect(out.successMsg).toBe('');
    // The update was asked for, and only over the status it was read with; nothing followed it.
    expect(letterWrites()).toHaveLength(1);
    expect(userOps()).toEqual([]);
    expect(world.ops.filter((o) => o.table === applications && o.kind === 'update')).toEqual([]);
    expect(world.stages).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
    expect(world.waitCloses).toEqual([]);
  });

  it('the same refusal with the gate off, on a correction', async () => {
    world.letterUpdateMatches = false;
    const out = await run(fdOf(letterFields({ editNote: 'Spelling of the name corrected' })), { existingOffer: draftLetter({ status: 'sent', expiryDate: '2027-01-31' }) });
    expect(out.errorMsg).toMatch(/^This letter changed while you were working on it/);
    expect(world.audit).toEqual([]);
    expect(world.pushes).toEqual([]);
  });
});

describe('an ending left on a letter whose status says otherwise', () => {
  it('is cleared by a send and kept on the record, so the letter sent now does not read as withdrawn', async () => {
    world.pre = gateOn();
    const legacy = draftLetter({ status: 'signed', signedAt: '2026-12-10T09:00:00Z', withdrawnAt: '2026-12-01T09:00:00Z', withdrawnReason: 'Old withdrawal', expiryDate: '2027-01-31' });
    const out = await run(fdOf(letterFields({ reissueSigned: '1', editNote: 'Joining date moved' })), { existingOffer: legacy });
    expect(out.successMsg).toMatch(/^Letter reissued for a new signature\./);
    expect(world.preCalls[0].after).toMatchObject({ status: 'sent', signedAt: null, withdrawnAt: null, declinedAt: null });
    const w = letterWrites()[0];
    expect(w.values).toMatchObject({ withdrawnAt: null, withdrawnReason: null, declinedAt: null, declinedReason: null, signedAt: null });
    expect(w.values.content.revivals).toEqual([expect.objectContaining({
      from: 'withdrawn', withdrawnAt: '2026-12-01T09:00:00.000Z', withdrawnReason: 'Old withdrawal', note: 'Joining date moved',
      leftover: 'The withdrawal date was still on the letter under the status signed.',
    })]);
    expect(world.audit[0].diff).toMatchObject({ leftoverEndingCleared: true, signatureCleared: true });
    expect(world.audit[0].diff.revived).toBeUndefined();
  });

  it('a draft save leaves the row as it is', async () => {
    const draft = draftLetter({ withdrawnAt: '2026-12-01T09:00:00Z' });
    await run(fdOf(letterFields({ saveDraft: '1' })), { existingOffer: draft });
    expect(letterWrites()[0].values.withdrawnAt).toBeUndefined();
  });
});

describe('a letter issued whose application could not be moved', () => {
  it('says the letter is issued and what was not done, in words for each door, and still closes the waiting place', async () => {
    world.failOn = (op) => op.kind === 'update' && op.table === applications;
    newLetterIds();
    const out = await run(fdOf(letterFields()), { app: { status: 'interview' } });
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(out.successMsg).toContain('Their place on the waitlist is closed as offered.');
    expect(out.errorMsg).toContain('The letter is issued, but the application was not moved to the offer stage (connection reset), so it still reads "');
    expect(out.errorMsg).toContain('Set it on the application page (Status panel at /admin/applications/' + APP_ID + ').');
    expect(out.errorMsg).not.toMatch(/^Failed/);
    expect(world.waitCloses).toEqual([expect.objectContaining({ status: 'offered' })]);
    newLetterIds();
    const desk = await run(fdOf(letterFields()), { app: { status: 'interview' }, surface: 'desk' });
    expect(desk.errorMsg).toContain('Its status is set in the admin console by whoever runs applications.');
  });
});

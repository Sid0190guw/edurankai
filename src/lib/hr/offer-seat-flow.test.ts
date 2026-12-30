// The offer handler and the seat engine TOGETHER (Recruitment C2a review). Everything here is real: the
// offer handler (and the HR desk's door in front of it), the precheck, the unlocked count, the locked
// write, the seat engine and the waitlist module. Only the database is a fake, and it behaves as the
// driver does: a statement that fails inside a transaction is remembered even when caught and rolls the
// whole transaction back; drizzle's nested tx.transaction() is a savepoint scope of its own; Postgres
// refuses everything after a failure until the rollback (see src/lib/recruitment/seat-guard.test.ts,
// which proves the fake keeps those promises). The other test files pin each part; this one pins that
// the parts agree, which is where the review found the faults.
//
// Nothing here opens a connection.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'aaaaaaaa-0000-4000-8000-00000000000b';
const C = 'aaaaaaaa-0000-4000-8000-00000000000c';

const world = vi.hoisted(() => ({
  ops: [] as any[], selects: [] as any[][], returns: [] as any[][], failOn: null as null | ((op: any) => boolean),
  role: null as any, letters: [] as any[], joiners: [] as any[], reqs: [] as any[],
  hrFails: false, hrMissing: false, waitlistMissing: false,
  onLock: null as null | (() => void),
  waitlist: [] as any[],
  sent: [] as string[], txCount: 0,
  audit: [] as any[], pushes: [] as any[], emails: [] as any[], stages: [] as any[],
  gateOn: false as boolean | null, gateReads: 0, events: [] as any[],
  /** Whether a guarded letter update matches its row (nobody changed the letter since it was read). */
  letterUpdateMatches: true,
}));

const pgError = (message: string, code: string) => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error(message), { message, code }) });

function holderRows(withJoiners: boolean) {
  const ids = new Set<string>([...world.letters.map((l: any) => l.application_id), ...(withJoiners ? world.joiners.map((j: any) => j.application_id) : [])]);
  return [...ids].map((appId) => {
    const l: any = world.letters.filter((x: any) => x.application_id === appId).slice(-1)[0];
    const j: any = withJoiners ? world.joiners.find((x: any) => x.application_id === appId) : undefined;
    return {
      role_id: ROLE, application_id: appId,
      offer_id: l ? l.id : null, offer_status: l ? l.status : null, expiry_date: l ? l.expiry_date : null,
      signed_on: l?.signed_on ?? null, withdrawn_on: l?.withdrawn_on ?? null, declined_on: l?.declined_on ?? null,
      joining_date: j ? j.joining_date : null, employment_status: j ? j.employment_status : null, exit_date: j ? j.exit_date : null,
      employed: !!j,
    };
  });
}

async function answer(text: string, params: unknown[], inTx: boolean): Promise<any[]> {
  world.sent.push(text);
  if (/^SELECT id FROM roles WHERE id = \$1::uuid FOR UPDATE$/.test(text)) {
    if (!inTx) throw new Error('FOR UPDATE outside a transaction');
    if (world.onLock) { const f = world.onLock; world.onLock = null; f(); }
    return world.role ? [{ id: ROLE }] : [];
  }
  if (text.startsWith('SELECT id FROM offer_letters WHERE application_id')) return [];
  if (/^savepoint s\d+$/.test(text)) return [];
  if (text.includes('FROM roles r LEFT JOIN departments d')) return world.role ? [world.role] : [];
  if (text.includes('FROM hr_employees he')) {
    if (world.hrMissing) throw pgError('relation "hr_employees" does not exist', '42P01');
    if (world.hrFails) throw pgError('canceling statement due to statement timeout', '57014');
    return holderRows(true);
  }
  if (text.startsWith('WITH latest_offer AS')) return holderRows(false);
  if (text.includes('FROM hiring_requisitions')) return world.reqs;
  if (text.includes('recruit_waitlist') && world.waitlistMissing) throw pgError('relation "recruit_waitlist" does not exist', '42P01');
  if (text === "SELECT 1 AS waiting FROM recruit_waitlist WHERE role_id = $1::uuid AND application_id = $2::uuid AND status = 'waiting' LIMIT 1") {
    const [roleId, applicationId] = params as string[];
    return world.waitlist.some((w) => w.roleId === roleId && w.applicationId === applicationId && w.status === 'waiting') ? [{ waiting: 1 }] : [];
  }
  if (text.startsWith('INSERT INTO recruit_waitlist')) {
    const [roleId, applicationId, note] = params as string[];
    if (world.waitlist.some((w) => w.roleId === roleId && w.applicationId === applicationId && w.status === 'waiting')) return [];
    world.waitlist.push({ id: 'w' + (world.waitlist.length + 1), roleId, applicationId, note, status: 'waiting' });
    return [{ id: 'w' + world.waitlist.length }];
  }
  if (text.startsWith('UPDATE recruit_waitlist')) {
    // Named by its id (the place a page showed), or by the application on the role.
    const named = text.includes('WHERE id = ');
    const [status, , , reason, ...rest] = params as string[];
    const [entryId, roleId, applicationId] = named ? rest : [null, ...rest];
    const hit = world.waitlist.filter((w) => (!named || w.id === entryId) && w.roleId === roleId && w.applicationId === applicationId && w.status === 'waiting');
    for (const w of hit) Object.assign(w, { status, reason });
    return hit.map((w) => ({ id: w.id }));
  }
  return [];
}

vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const toQuery = (q: any) => { const r = dialect.sqlToQuery(q); return { text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params }; };
  const chain = (op: any, track?: (p: Promise<any>) => void) => {
    const c: any = {
      from(t: any) { op.table = t; return c; }, where() { return c; }, limit() { return c; }, orderBy() { return c; },
      leftJoin() { return c; }, set(v: any) { op.values = v; return c; }, values(v: any) { op.values = v; return c; },
      returning() { op.returning = true; return c; },
      then(res: any, rej: any) {
        world.ops.push(op);
        // A guarded update of a letter (matched on the status it was read with) returns the row it matched.
        const guarded = op.kind === 'update' && op.returning && op.table && op.table[Symbol.for('drizzle:Name')] === 'offer_letters';
        const p = world.failOn && world.failOn(op)
          ? Promise.reject(pgError('connection reset by peer', '08006'))
          : Promise.resolve(op.kind === 'select' ? (world.selects.shift() ?? [])
            : guarded ? (world.letterUpdateMatches ? [{ id: 'matched' }] : [])
            : op.returning ? (world.returns.shift() ?? []) : []);
        if (track) track(p);
        return p.then(res, rej);
      },
    };
    return c;
  };
  const builders = (viaTx: boolean, track?: (p: Promise<any>) => void) => ({
    select: (cols?: any) => chain({ kind: 'select', cols, viaTx }, track),
    update: (t: any) => chain({ kind: 'update', table: t, viaTx }, track),
    insert: (t: any) => chain({ kind: 'insert', table: t, viaTx }, track),
  });
  // postgres-js begin()/scope(), as in seat-guard.test.ts.
  async function runTransaction(fn: (tx: any) => Promise<any>) {
    world.txCount++;
    const state = { aborted: false, savepoints: 0 };
    const send = async (q: any) => {
      const { text, params } = toQuery(q);
      if (state.aborted) { world.sent.push(text); throw pgError('current transaction is aborted, commands ignored until end of transaction block', '25P02'); }
      try { return await answer(text, params, true); } catch (e) { state.aborted = true; throw e; }
    };
    async function scope(name: string | null, body: (tx: any) => Promise<any>): Promise<any> {
      let uncaught: any = null;
      const track = (p: Promise<any>) => { p.catch((e: any) => { if (!uncaught) uncaught = e?.cause || e; }); };
      const tx = {
        ...builders(true, track),
        execute: (q: any) => { const p = send(q); track(p); return p; },
        transaction: (inner: (sp: any) => Promise<any>) => scope('s' + state.savepoints++, inner),
      };
      if (name) world.sent.push('savepoint ' + name);
      try {
        const result = await body(tx);
        if (uncaught) throw uncaught;
        if (!name) world.sent.push('commit');
        return result;
      } catch (e) {
        if (name) { world.sent.push('rollback to ' + name); state.aborted = false; } else world.sent.push('rollback');
        throw e;
      }
    }
    return scope(null, fn);
  }
  return {
    db: {
      ...builders(false),
      execute: async (q: any) => { const { text, params } = toQuery(q); return answer(text, params, false); },
      transaction: (fn: any) => runTransaction(fn),
    },
  };
});
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async (a: any) => { world.audit.push(a); return { ok: true }; }) }));
vi.mock('@/lib/push', () => ({
  sendPushToUser: vi.fn(async (to: string, p: any) => { world.pushes.push({ to, ...p }); }),
  sendPushToAdmins: vi.fn(async (p: any) => { world.pushes.push({ to: 'admins', ...p }); }),
}));
vi.mock('@/lib/hr/letter-mail', () => ({ LETTER_TOKENS: [], sendLetterEmail: vi.fn(async (i: any) => { world.emails.push(i); return { sent: true, removed: [], message: 'Emailed.' }; }) }));
vi.mock('@/lib/application-stages', () => ({ advanceStage: vi.fn(async (a: any) => { world.stages.push(a); return { ok: true }; }) }));
vi.mock('@/lib/auth/password', () => ({ hashPassword: vi.fn(async () => 'hashed') }));
vi.mock('@/lib/auth/handle', () => ({ generateInternalHandle: vi.fn(async () => 'era-handle') }));
vi.mock('@/lib/hr/brand-doc', () => ({ offerSummaryHtml: () => '<p>summary</p>' }));
vi.mock('@/lib/feature-flags', () => ({
  isFeatureEnabled: vi.fn(async () => { world.gateReads++; return !!world.gateOn; }),
  featureSwitchState: vi.fn(async () => { world.gateReads++; return world.gateOn; }),
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async (_k: string, fn: () => Promise<void>) => fn() }));
vi.mock('@/lib/recruitment/store', async (orig) => {
  const real: any = await orig();
  return { ...real, recordVacancyEvent: vi.fn(async (ev: any) => { world.events.push(ev); return { ok: true }; }) };
});

import { offerLetters, users, applicationMessages, applications } from '@/lib/db/schema';
import { runOfferAction } from '@/lib/hr/offer-actions';
import { runDeskOfferAction } from '@/lib/hr/offer-desk';
import { offerState } from '@/lib/recruitment/seats';
import { seatFromLetter, readOfferSeat } from '@/lib/recruitment/seat-guard';
import { signRefusal } from '@/lib/offer-clock';
import { civilToday } from '@/lib/page-safety';

const TODAY = civilToday();
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const FUTURE = addDays(TODAY, 30);
const PAST = addDays(TODAY, -10);

const ACTOR = { id: '11111111-0000-4000-8000-000000000001', name: 'Desk Person', email: 'desk.person@example.org' };
const roleRow = (over: Record<string, unknown> = {}) => ({
  id: ROLE, slug: 'hr-intern', title: 'HR Intern', level: 'Intern', engagement_type: 'Internship', duration: '3 Months',
  department_id: 'people', department_name: 'People', is_open: true, job_status: 'PUBLISHED', deadline_on: null,
  deadline_passed: false, created_on: '2026-12-01', about: 'x', salary: 'Unpaid', responsibilities: ['a'], skills: [],
  eligibility: [], openings: 1, ...over,
});
const appOf = (id: string, o: any = {}) => ({
  id, status: 'offer', applicantUserId: null as any, email: 'cand-' + id.slice(-1) + '@example.org', roleId: ROLE,
  firstName: 'Cand', lastName: id.slice(-1).toUpperCase(), roleTitleSnapshot: 'HR Intern', departmentSnapshot: 'People',
  level: 'Intern', engagementType: 'Internship', compensation: null, phone: '', city: '', ...o,
});
const payRole = { level: 'Intern', engagementType: 'Internship', title: 'HR Intern', slug: '' };
const fdOf = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const fields = (email: string, o: Record<string, string> = {}) => ({
  action: 'generate', candidateName: 'Cand', candidateEmail: email, roleTitle: 'HR Intern',
  signatoryName: 'Desk Person', employmentType: 'Internship', refNumber: 'ERA-1', expiryDate: FUTURE, ...o,
});
const letterRow = (appId: string, o: any = {}) => ({
  id: 'L-' + appId.slice(-1), applicationId: appId, token: 'tok-' + appId.slice(-1), status: 'sent', candidateName: 'Cand',
  candidateEmail: 'cand-' + appId.slice(-1) + '@example.org', roleTitle: 'HR Intern', department: '', refNumber: 'ERA-1',
  createdUserId: '22222222-0000-4000-8000-00000000000' + appId.slice(-1), content: {}, responseDeadline: null, expiryDate: FUTURE,
  signedAt: null, withdrawnAt: null, declinedAt: null, ...o,
});
const runConsole = (appId: string, existingOffer: any, fd: FormData, app: any = appOf(appId)) => runOfferAction({
  fd, applicationId: appId, app, payRole, existingOffer, actor: ACTOR, mayIssueOffer: true,
  surface: 'console', surfacePath: '/admin/applications/[id]/offer-letter',
});
const runDesk = (appId: string, existingOffer: any, fd: FormData, app: any = appOf(appId)) => runDeskOfferAction({
  fd, applicationId: appId, app, payRole, existingOffer, actor: ACTOR, mayIssueOffer: true,
});
const letterWrites = () => world.ops.filter((o) => o.table === offerLetters && o.kind !== 'select');
const userOps = () => world.ops.filter((o) => o.table === users);

beforeEach(() => {
  world.ops = []; world.selects = []; world.returns = []; world.failOn = null;
  world.role = roleRow(); world.letters = []; world.joiners = []; world.reqs = [];
  world.hrFails = false; world.hrMissing = false; world.waitlistMissing = false; world.onLock = null; world.waitlist = [];
  world.sent = []; world.txCount = 0;
  world.audit = []; world.pushes = []; world.emails = []; world.stages = [];
  world.gateOn = false; world.gateReads = 0; world.events = []; world.letterUpdateMatches = true;
});

describe('a withdrawn or declined letter sent again is a new offer (H0)', () => {
  it('gate on and the one seat held by somebody else: refused by the real count, and nothing is written', async () => {
    world.gateOn = true;
    world.letters = [
      { application_id: A, id: 'L-a', status: 'withdrawn', expiry_date: FUTURE, withdrawn_on: PAST },
      { application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE },
    ];
    const aRow = letterRow(A, { status: 'withdrawn', withdrawnAt: new Date(PAST + 'T10:00:00Z'), withdrawnReason: 'Role paused' });
    const out = await runDesk(A, aRow, fdOf(fields('cand-a@example.org', { editNote: 'Reissuing after the pause ended' })));
    expect(world.gateReads).toBe(1);
    expect(out.errorMsg).toBe('The offer was not issued, and nothing was saved: Every seat is held by a joiner or a live offer. 1 approved seat: 0 joined, 1 held by a live offer, 0 free. You can put the candidate on the waitlist from this page.');
    expect(letterWrites()).toEqual([]);
    expect(world.txCount).toBe(0);
    expect(world.pushes).toEqual([]);
  });

  it('gate on and a seat free: written under the real lock, the withdrawal cleared, and the letter is live everywhere', async () => {
    world.gateOn = true;
    world.role = roleRow({ openings: 2 });
    world.letters = [
      { application_id: A, id: 'L-a', status: 'withdrawn', expiry_date: FUTURE, withdrawn_on: PAST },
      { application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE },
    ];
    const aRow = letterRow(A, { status: 'withdrawn', withdrawnAt: new Date(PAST + 'T10:00:00Z'), withdrawnReason: 'Role paused' });
    const out = await runDesk(A, aRow, fdOf(fields('cand-a@example.org', { editNote: 'Reissuing after the pause ended' })));
    expect(out.successMsg).toMatch(/^Letter reissued\. The offer had been withdrawn and is open again/);
    expect(world.txCount).toBe(1);
    expect(world.sent).toContain('SELECT id FROM roles WHERE id = $1::uuid FOR UPDATE');
    expect(world.sent).toContain('commit');
    expect(world.sent).not.toContain('rollback');
    const w = letterWrites()[0];
    expect(w).toMatchObject({ kind: 'update', viaTx: true });
    const stored = { ...aRow, ...w.values };
    // The seat engine, the candidate page and the offer clock now agree that the letter is live.
    expect(offerState(seatFromLetter(stored), TODAY)).toBe('sent');
    expect(signRefusal(stored, TODAY, '')).toBe('');
    // And the role's count holds A's seat: the next candidate is refused.
    world.letters[0] = { ...world.letters[0], status: 'sent', withdrawn_on: null };
    const next = await readOfferSeat(ROLE, C, TODAY);
    expect(next.decision).toMatchObject({ ok: false, waitlist: true, counts: { reserved: 2, available: 0 } });
  });

  it('a declined letter reaches the HR desk door first: the application the decline closed is handled in the console', async () => {
    world.gateOn = true;
    const aRow = letterRow(A, { status: 'declined', declinedAt: new Date(PAST + 'T10:00:00Z') });
    const out = await runDesk(A, aRow, fdOf(fields('cand-a@example.org', { editNote: 'Candidate reconsidered' })), appOf(A, { status: 'rejected' }));
    expect(out.errorMsg).toMatch(/^Not at the interview or offer stage\./);
    expect(world.gateReads).toBe(0);
    expect(letterWrites()).toEqual([]);
  });
});

describe('a place on the waitlist closes when the letter takes a seat (H1)', () => {
  it('a lapsed candidate is waitlisted, a seat comes back, and the letter revived under the lock closes their place', async () => {
    world.gateOn = true;
    world.letters = [
      { application_id: A, id: 'L-a', status: 'sent', expiry_date: PAST },
      { application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE },
    ];
    const aRow = letterRow(A, { status: 'sent', expiryDate: PAST });
    const add = await runDesk(A, aRow, fdOf({ action: 'waitlist_add', waitlistNote: 'Strong interview' }), appOf(A, { applicantUserId: '66666666-0000-4000-8000-00000000000a' }));
    expect(add.successMsg).toBe('Put on the waitlist for this role. Their application status is unchanged, and they are told on their application thread.');
    expect(world.waitlist).toEqual([expect.objectContaining({ applicationId: A, status: 'waiting' })]);
    // B's letter is withdrawn: a seat comes back.
    world.letters[1] = { ...world.letters[1], status: 'withdrawn', withdrawn_on: TODAY };
    world.ops = []; world.txCount = 0; world.audit = [];
    const rev = await runDesk(A, aRow, fdOf(fields('cand-a@example.org', { expiryDate: FUTURE, editNote: 'New expiry date agreed by phone' })));
    expect(world.txCount).toBe(1);
    expect(rev.successMsg).toBe('Offer letter updated. Their place on the waitlist is closed as offered.');
    expect(world.waitlist).toEqual([expect.objectContaining({ applicationId: A, status: 'offered' })]);
    expect(world.audit).toEqual([expect.objectContaining({ action: 'offer.letter.edited', diff: expect.objectContaining({ seatGate: true, seatTaken: true, waitlistClosed: true }) })]);
    expect(world.events).toEqual([]);
  });

  it('a closed application is not put on the waitlist, and a thread note that failed is not claimed', async () => {
    world.letters = [{ application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE }];
    const closed = await runConsole(A, null, fdOf({ action: 'waitlist_add' }), appOf(A, { status: 'rejected' }));
    expect(closed.errorMsg).toBe('This application is closed, so they were not put on the waitlist. Nothing was saved.');
    expect(world.waitlist).toEqual([]);
    world.failOn = (op) => op.table === applicationMessages;
    const out = await runConsole(A, null, fdOf({ action: 'waitlist_add', waitlistNote: 'x' }), appOf(A, { status: 'interview' }));
    expect(out.successMsg).toBe('Put on the waitlist for this role. Their application status is unchanged.');
    expect(out.errorMsg).toContain('NOT added to their thread');
  });

  it('with no waitlist table, the refusal says so instead of offering it', async () => {
    world.gateOn = true;
    world.waitlistMissing = true;
    world.letters = [{ application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE }];
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')), appOf(A, { status: 'interview' }));
    expect(out.errorMsg).toMatch(/^The offer was not issued.* The waitlist is not set up on this database yet/);
  });
});

describe('no account is made for an offer the lock refuses (L2)', () => {
  it('a draft sent while the last seat goes to somebody else: refused under the lock, and no account is touched', async () => {
    world.gateOn = true;
    // The precheck sees the seat free; by the time the lock is held, B's letter has committed.
    world.onLock = () => world.letters.push({ application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE });
    const draft = letterRow(A, { status: 'draft', createdUserId: null });
    const out = await runConsole(A, draft, fdOf(fields('cand-a@example.org')));
    expect(out.errorMsg).toMatch(/^The offer was not issued, and nothing was saved: Every seat is held/);
    expect(out.errorMsg).toMatch(/You can put the candidate on the waitlist from this page\.$/);
    expect(world.txCount).toBe(1);
    // The transaction rolled back; the waitlist hint is asked afterwards, outside it.
    expect(world.sent).toContain('rollback');
    expect(world.sent).not.toContain('commit');
    expect(world.sent.findIndex((t) => t.startsWith('SELECT 1 AS waiting FROM recruit_waitlist'))).toBeGreaterThan(world.sent.indexOf('rollback'));
    expect(userOps()).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.stages).toEqual([]);
  });

  it('a new letter with the seat free: the letter commits first, then the account, then the link', async () => {
    world.gateOn = true;
    world.selects.push([]); // createUserAccount: no account under this address
    world.returns.push([{ id: 'L-a' }], [{ id: '33333333-0000-4000-8000-00000000000a' }]);
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    const iCommit = world.sent.indexOf('commit');
    expect(iCommit).toBeGreaterThan(0);
    const insert = letterWrites().find((o) => o.kind === 'insert');
    expect(insert).toMatchObject({ viaTx: true, values: expect.objectContaining({ createdUserId: null }) });
    const firstUser = world.ops.findIndex((o) => o.table === users);
    expect(firstUser).toBeGreaterThan(world.ops.indexOf(insert));
    expect(letterWrites().find((o) => o.kind === 'update')).toMatchObject({ viaTx: false, values: { createdUserId: '33333333-0000-4000-8000-00000000000a' } });
  });
});

describe('an undercount is never admitted (L0, L5)', () => {
  it('no HR register table: the offers are the count, and the letter commits through the savepoint', async () => {
    world.gateOn = true;
    world.hrMissing = true;
    world.role = roleRow({ openings: 2 });
    world.letters = [{ application_id: B, id: 'L-b', status: 'signed', expiry_date: FUTURE, signed_on: PAST }];
    world.selects.push([]);
    world.returns.push([{ id: 'L-a' }], [{ id: '33333333-0000-4000-8000-00000000000a' }]);
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(world.sent).toContain('rollback to s0');
    expect(world.sent).toContain('commit');
    expect(world.sent).not.toContain('rollback');
  });

  it('an HR register that cannot be read for another reason: refused before anything is written', async () => {
    world.gateOn = true;
    world.hrFails = true;
    world.role = roleRow({ openings: 5 });
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(out.errorMsg).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: the employee register could not be read (canceling statement due to statement timeout).');
    expect(world.txCount).toBe(0);
    expect(letterWrites()).toEqual([]);
    expect(userOps()).toEqual([]);
  });

  it('with the register unread and every seat held as far as the offers show, neither the refusal nor the waitlist claims a full count', async () => {
    world.gateOn = true;
    world.hrFails = true;
    world.letters = [{ application_id: B, id: 'L-b', status: 'signed', expiry_date: FUTURE, signed_on: PAST }];
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')), appOf(A, { status: 'interview' }));
    expect(out.errorMsg).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: the employee register could not be read (canceling statement due to statement timeout).');
    const add = await runConsole(A, null, fdOf({ action: 'waitlist_add' }), appOf(A, { status: 'interview' }));
    expect(add.errorMsg).toBe('The seats could not be counted exactly, so nobody was put on the waitlist: the employee register could not be read (canceling statement due to statement timeout).');
    expect(world.waitlist).toEqual([]);
  });

  it('with the gate off the same failure blocks nothing', async () => {
    world.hrFails = true;
    world.selects.push([]);
    world.returns.push([{ id: 'L-a' }], [{ id: '33333333-0000-4000-8000-00000000000a' }]);
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(world.txCount).toBe(0);
  });
});

describe('the rest of the review, end to end', () => {
  it('extending an offer with every seat held is refused with the gate on, and nobody is told (H4)', async () => {
    world.gateOn = true;
    world.letters = [{ application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE }];
    const out = await runConsole(A, null, fdOf({ action: 'extend_offer' }), appOf(A, { status: 'interview', applicantUserId: '66666666-0000-4000-8000-00000000000a' }));
    expect(out.errorMsg).toBe('The offer was not extended, and nothing was saved: Every seat is held by a joiner or a live offer. 1 approved seat: 0 joined, 1 held by a live offer, 0 free. You can put the candidate on the waitlist from this page.');
    expect(world.ops.filter((o) => o.table === applications && o.kind === 'update')).toEqual([]);
    expect(world.pushes).toEqual([]);
  });

  it('gate off on a paused vacancy with seats free: the note names the pause, not the seats (H5)', async () => {
    world.role = roleRow({ openings: 3, job_status: 'PAUSED' });
    world.selects.push([]);
    world.returns.push([{ id: 'L-a' }], [{ id: '33333333-0000-4000-8000-00000000000a' }]);
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(out.successMsg).toMatch(/^Offer letter issued/);
    expect(out.errorMsg).toContain('This offer was issued while the vacancy is paused. 3 approved seats: 0 joined, 0 held by a live offer, 3 free. With the seat gate on it would have been refused');
    expect(out.errorMsg).not.toContain('went beyond the seats');
  });

  it('a signed letter reissued for somebody who left early is counted as a new offer (L3)', async () => {
    world.gateOn = true;
    world.joiners = [{ application_id: A, joining_date: addDays(TODAY, -60), employment_status: 'resigned', exit_date: addDays(TODAY, -20) }];
    world.letters = [
      { application_id: A, id: 'L-a', status: 'signed', expiry_date: FUTURE, signed_on: addDays(TODAY, -70) },
      { application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE },
    ];
    const aRow = letterRow(A, { status: 'signed', signedAt: new Date(addDays(TODAY, -70) + 'T10:00:00Z') });
    const out = await runConsole(A, aRow, fdOf(fields('cand-a@example.org', { reissueSigned: '1', editNote: 'Rejoining after a break' })));
    expect(out.errorMsg).toMatch(/^The offer was not issued, and nothing was saved: Every seat is held/);
    expect(letterWrites()).toEqual([]);
    // Somebody still in post reissued: keeps their seat, no count, no gate.
    world.joiners = [{ application_id: A, joining_date: addDays(TODAY, -60), employment_status: 'active', exit_date: null }];
    world.gateReads = 0;
    const kept = await runConsole(A, aRow, fdOf(fields('cand-a@example.org', { reissueSigned: '1', editNote: 'Corrected the joining date' })));
    expect(kept.successMsg).toMatch(/^Letter reissued for a new signature/);
    expect(world.gateReads).toBe(0);
  });

  it('the HR desk door refuses the waitlist actions where it does not take them, before any rule is asked', async () => {
    // At the interview stage the desk takes one action, extending the offer (the owner, 2026-12-30).
    for (const action of ['waitlist_add', 'waitlist_leave']) {
      const out = await runDesk(A, null, fdOf({ action, reason: 'a good reason' }), appOf(A, { status: 'interview' }));
      expect(out.errorMsg).toMatch(/^This candidate is at the interview stage/);
    }
    // At a stage the desk does not handle at all, the case itself is refused.
    for (const action of ['waitlist_add', 'waitlist_leave']) {
      const out = await runDesk(A, null, fdOf({ action, reason: 'a good reason' }), appOf(A, { status: 'reviewing' }));
      expect(out.errorMsg).toMatch(/^Not at the interview or offer stage\./);
    }
    const own = await runDesk(A, null, fdOf({ action: 'waitlist_add' }), appOf(A, { email: 'desk.person@example.org' }));
    expect(own.errorMsg).toMatch(/^This is your own application\./);
    expect(world.waitlist).toEqual([]);
    expect(world.gateReads).toBe(0);
    expect(world.sent).toEqual([]);
  });
});

describe('the verification after the review, end to end', () => {
  it('a seat gate switch that cannot be read refuses as the gate would, and says why first', async () => {
    world.gateOn = null;
    world.letters = [{ application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE }];
    const out = await runConsole(A, null, fdOf(fields('cand-a@example.org')), appOf(A, { status: 'interview' }));
    expect(out.errorMsg).toBe('The seat gate' + String.fromCharCode(8217) + 's switch could not be read, so the offer was checked as if the gate were on. '
      + 'The offer was not issued, and nothing was saved: Every seat is held by a joiner or a live offer. 1 approved seat: 0 joined, 1 held by a live offer, 0 free. You can put the candidate on the waitlist from this page.');
    expect(letterWrites()).toEqual([]);
    // A seat free: written under the lock, and the audit row says how the switch was read.
    world.letters = [];
    world.selects.push([]);
    world.returns.push([{ id: 'L-a' }], [{ id: '33333333-0000-4000-8000-00000000000a' }]);
    const ok = await runConsole(A, null, fdOf(fields('cand-a@example.org')));
    expect(ok.successMsg).toMatch(/^Offer letter issued/);
    expect(world.txCount).toBe(1);
    expect(world.audit[0].diff).toMatchObject({ seatGate: 'switch unread, enforced', seatTaken: true });
  });

  it('a signed letter reissued while the HR register cannot be read is counted, so the gate refuses it', async () => {
    world.gateOn = true;
    world.hrFails = true;
    world.role = roleRow({ openings: 2 });
    world.letters = [{ application_id: A, id: 'L-a', status: 'signed', expiry_date: FUTURE, signed_on: PAST }];
    const aRow = letterRow(A, { status: 'signed', signedAt: new Date(PAST + 'T10:00:00Z') });
    const out = await runConsole(A, aRow, fdOf(fields('cand-a@example.org', { reissueSigned: '1', editNote: 'Corrected the joining date' })));
    expect(out.errorMsg).toBe('The seats could not be counted, so the offer was not issued and nothing was saved: the employee register could not be read (canceling statement due to statement timeout).');
    expect(letterWrites()).toEqual([]);
    // With the gate off it goes through, and the note says the count may be short.
    world.gateOn = false;
    const off = await runConsole(A, aRow, fdOf(fields('cand-a@example.org', { reissueSigned: '1', editNote: 'Corrected the joining date' })));
    expect(off.successMsg).toMatch(/^Letter reissued for a new signature/);
    expect(off.errorMsg).toContain('A seat looked free, but the count may be incomplete: the employee register could not be read');
  });

  it('a letter signed between the read and the write is not overwritten, and under the lock the write rolls back', async () => {
    world.gateOn = true;
    world.role = roleRow({ openings: 2 });
    world.letterUpdateMatches = false;
    world.waitlist = [{ id: 'w1', roleId: ROLE, applicationId: A, status: 'waiting' }];
    const lapsed = letterRow(A, { status: 'sent', expiryDate: PAST });
    world.letters = [{ application_id: A, id: 'L-a', status: 'sent', expiry_date: PAST }];
    const out = await runConsole(A, lapsed, fdOf(fields('cand-a@example.org', { editNote: 'New expiry date agreed by phone' })));
    expect(out.errorMsg).toMatch(/^This letter changed while you were working on it/);
    expect(world.sent).toContain('rollback');
    expect(world.sent).not.toContain('commit');
    // Nothing after the write ran: the waiting place stays waiting, nobody is told, nothing is recorded.
    expect(world.waitlist[0].status).toBe('waiting');
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('a candidate whose signed letter was left behind when they left early can wait for a seat again', async () => {
    world.joiners = [{ application_id: A, joining_date: addDays(TODAY, -60), employment_status: 'resigned', exit_date: addDays(TODAY, -20) }];
    world.letters = [
      { application_id: A, id: 'L-a', status: 'signed', expiry_date: FUTURE, signed_on: addDays(TODAY, -70) },
      { application_id: B, id: 'L-b', status: 'sent', expiry_date: FUTURE },
    ];
    const aRow = letterRow(A, { status: 'signed', signedAt: new Date(addDays(TODAY, -70) + 'T10:00:00Z') });
    const out = await runConsole(A, aRow, fdOf({ action: 'waitlist_add' }), appOf(A, { status: 'interview', applicantUserId: '66666666-0000-4000-8000-00000000000a' }));
    expect(out.successMsg).toMatch(/^Put on the waitlist for this role\./);
    expect(world.waitlist).toEqual([expect.objectContaining({ applicationId: A, status: 'waiting' })]);
    // Somebody still holding a live letter is refused by the same count.
    const bRow = letterRow(B);
    const held = await runConsole(B, bRow, fdOf({ action: 'waitlist_add' }), appOf(B, { status: 'interview' }));
    expect(held.errorMsg).toBe('This candidate already holds a seat with a live offer, so they were not put on the waitlist.');
  });

  it('a page that names an old place does not close the newer one', async () => {
    world.waitlist = [
      { id: 'bbbbbbbb-0000-4000-8000-000000000001', roleId: ROLE, applicationId: A, status: 'removed' },
      { id: 'bbbbbbbb-0000-4000-8000-000000000002', roleId: ROLE, applicationId: A, status: 'waiting' },
    ];
    const stale = await runConsole(A, null, fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere', entry: 'bbbbbbbb-0000-4000-8000-000000000001' }));
    expect(stale.errorMsg).toBe('That place is no longer waiting on this role, so nothing was changed. Reload the page.');
    expect(world.waitlist[1].status).toBe('waiting');
    const ok = await runConsole(A, null, fdOf({ action: 'waitlist_leave', reason: 'Took another offer elsewhere', entry: 'bbbbbbbb-0000-4000-8000-000000000002' }));
    expect(ok.successMsg).toMatch(/^Taken off the waitlist/);
    expect(world.waitlist[1].status).toBe('removed');
  });
});

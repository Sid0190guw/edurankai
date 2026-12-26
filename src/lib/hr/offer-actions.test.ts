// The offer handler both offer pages run (src/lib/hr/offer-actions.ts), against a fake database that
// records every statement. What is pinned: nothing is written without offers.edit; a sent letter is
// never saved back to a draft; each finished action writes its audit row with where it was taken; an
// audit row that could not be written is reported beside the result; the desk's withdrawal names a
// step the desk can act on while the console's sentence is unchanged.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({
  ops: [] as any[],
  selects: [] as any[][],
  returns: [] as any[][],
  audit: [] as any[],
  auditResult: { ok: true } as any,
  pushes: [] as any[],
  emails: [] as any[],
  stages: [] as any[],
}));

vi.mock('@/lib/db', () => {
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
        const out = op.kind === 'select' ? (world.selects.shift() ?? [])
          : op.returning ? (world.returns.shift() ?? [])
          : [];
        return Promise.resolve(out).then(res, rej);
      },
    };
    return c;
  };
  return {
    db: {
      select: (cols?: any) => chain({ kind: 'select', cols }),
      update: (t: any) => chain({ kind: 'update', table: t }),
      insert: (t: any) => chain({ kind: 'insert', table: t }),
    },
  };
});
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (a: any) => { world.audit.push(a); return world.auditResult; }),
}));
vi.mock('@/lib/push', () => ({
  sendPushToUser: vi.fn(async (to: string, p: any) => { world.pushes.push({ to, ...p }); }),
  sendPushToAdmins: vi.fn(async (p: any) => { world.pushes.push({ to: 'admins', ...p }); }),
}));
vi.mock('@/lib/hr/letter-mail', () => ({
  LETTER_TOKENS: [],
  sendLetterEmail: vi.fn(async (input: any) => { world.emails.push(input); return { sent: true, removed: [], message: 'Emailed to the candidate.' }; }),
}));
vi.mock('@/lib/application-stages', () => ({
  advanceStage: vi.fn(async (a: any) => { world.stages.push(a); return { ok: true }; }),
}));
vi.mock('@/lib/auth/password', () => ({ hashPassword: vi.fn(async () => 'hashed') }));
vi.mock('@/lib/auth/handle', () => ({ generateInternalHandle: vi.fn(async () => 'era-handle') }));
vi.mock('@/lib/hr/brand-doc', () => ({ offerSummaryHtml: () => '<p>summary</p>' }));

import { offerLetters, users, applications } from '@/lib/db/schema';
import { NOT_ALLOWED_OFFER, runOfferAction, offerFormModel, appStatusWord } from '@/lib/hr/offer-actions';

const APP_ID = 'cccccccc-0000-4000-8000-000000000003';
const ACTOR = { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Desk Person', email: 'desk.person@example.org' };
const baseApp = () => ({
  id: APP_ID, status: 'offer', applicantUserId: null as any, email: 'candidate@example.org',
  firstName: 'Test', lastName: 'Candidate', roleTitleSnapshot: 'Test Role', departmentSnapshot: 'People & Talent',
  level: 'Associate', engagementType: 'Full-Time', compensation: null, phone: '', city: '',
});
const payRole = { level: 'Associate', engagementType: 'Full-Time', title: 'Test Role', slug: '' };
const sentLetter = (o: any = {}) => ({
  id: 'dddddddd-0000-4000-8000-000000000004', token: 'tok', status: 'sent', candidateName: 'Test Candidate',
  candidateEmail: 'candidate@example.org', roleTitle: 'Test Role', department: '', refNumber: 'ERA-1',
  createdUserId: 'bbbbbbbb-0000-4000-8000-000000000002', content: {}, responseDeadline: null, expiryDate: null, ...o,
});
const fdOf = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const letterFields = (o: Record<string, string> = {}) => ({
  action: 'generate', candidateName: 'Test Candidate', candidateEmail: 'candidate@example.org', roleTitle: 'Test Role',
  signatoryName: 'Desk Person', employmentType: 'Full-Time', refNumber: 'ERA-1', ...o,
});
const run = (fd: FormData, o: any = {}) => runOfferAction({
  fd, applicationId: APP_ID, app: baseApp(), payRole, existingOffer: null, actor: ACTOR,
  mayIssueOffer: true, surface: 'console', surfacePath: '/admin/applications/[id]/offer-letter', ...o,
});
const writes = () => world.ops.filter((o) => o.kind !== 'select');

beforeEach(() => {
  world.ops = []; world.selects = []; world.returns = []; world.audit = []; world.pushes = []; world.emails = []; world.stages = [];
  world.auditResult = { ok: true };
});

describe('who may act', () => {
  it('writes nothing, notifies nobody and records nothing without offers.edit', async () => {
    for (const action of ['extend_offer', 'email_offer', 'generate', 'withdraw']) {
      const out = await run(fdOf(letterFields({ action })), { mayIssueOffer: false, existingOffer: sentLetter() });
      expect(out.errorMsg, action).toBe(NOT_ALLOWED_OFFER);
      expect(out.successMsg).toBe('');
    }
    expect(writes()).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.emails).toEqual([]);
    expect(world.audit).toEqual([]);
  });
});

describe('writing a letter', () => {
  it('asks for the four required fields before anything is written', async () => {
    const out = await run(fdOf(letterFields({ candidateName: '' })));
    expect(out.errorMsg).toMatch(/^Required:/);
    expect(writes()).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('never saves a sent letter back to a draft, whatever the POST says', async () => {
    const out = await run(fdOf(letterFields({ saveDraft: '1', editNote: 'Moving it back to a draft' })), { existingOffer: sentLetter() });
    expect(out.errorMsg).toMatch(/already been sent, so it cannot be saved as a draft/);
    expect(writes()).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('a new draft is written as a draft, makes no account, tells nobody and is recorded with its id', async () => {
    world.returns.push([{ id: 'eeeeeeee-0000-4000-8000-000000000005' }]);
    const out = await run(fdOf(letterFields({ saveDraft: '1' })));
    expect(out.successMsg).toMatch(/^Draft saved \(not sent\)/);
    const inserts = writes().filter((o) => o.kind === 'insert');
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe(offerLetters);
    expect(inserts[0].values.status).toBe('draft');
    expect(inserts[0].values.createdUserId).toBeNull();
    expect(world.ops.some((o) => o.table === users)).toBe(false);
    expect(world.pushes).toEqual([]);
    expect(world.emails).toEqual([]);
    expect(world.audit).toEqual([expect.objectContaining({
      userId: ACTOR.id, action: 'offer.letter.draft_saved', entity: 'offer_letter', entityId: 'eeeeeeee-0000-4000-8000-000000000005',
      diff: expect.objectContaining({ applicationId: APP_ID, surface: '/admin/applications/[id]/offer-letter', refNumber: 'ERA-1' }),
    })]);
  });

  it('issuing a new letter makes the account, moves the tracker, notifies, emails and is recorded', async () => {
    world.selects.push([]);                                                  // no account under that address
    world.returns.push([{ id: 'eeeeeeee-0000-4000-8000-000000000005' }]);    // the new letter
    world.returns.push([{ id: 'ffffffff-0000-4000-8000-000000000006' }]);    // the new account
    const out = await run(fdOf(letterFields()));
    // The letter is written first, then the account, which is linked to it by a second write: a letter
    // refused under the seat lock leaves no account behind (src/lib/hr/offer-seat-flow.test.ts).
    const offerInsert = writes().find((o) => o.kind === 'insert' && o.table === offerLetters);
    expect(offerInsert.values.status).toBe('sent');
    expect(offerInsert.values.createdUserId).toBeNull();
    const userInsert = writes().find((o) => o.kind === 'insert' && o.table === users);
    expect(userInsert.values.role).toBe('applicant');
    expect(world.ops.indexOf(userInsert)).toBeGreaterThan(world.ops.indexOf(offerInsert));
    const link = writes().find((o) => o.kind === 'update' && o.table === offerLetters);
    expect(link.values).toEqual({ createdUserId: 'ffffffff-0000-4000-8000-000000000006' });
    expect(world.ops.indexOf(link)).toBeGreaterThan(world.ops.indexOf(userInsert));
    expect(world.stages).toEqual([expect.objectContaining({ applicationId: APP_ID, toStage: 'decision' })]);
    expect(world.pushes.some((p) => p.to === 'ffffffff-0000-4000-8000-000000000006')).toBe(true);
    expect(world.emails).toHaveLength(1);
    expect(world.emails[0].ctx.recipientEmail).toBe('candidate@example.org');
    expect(out.successMsg).toMatch(/^Offer letter issued\./);
    expect(world.audit).toEqual([expect.objectContaining({
      action: 'offer.letter.issued', entityId: 'eeeeeeee-0000-4000-8000-000000000005',
      diff: expect.objectContaining({ accountCreated: true, applicationId: APP_ID }),
    })]);
    // The temporary password is shown once on the screen and never written to the audit row.
    const pw = /TEMPORARY PASSWORD \(shown once[^:]*\): (\S+)/.exec(out.successMsg)?.[1] || '';
    expect(pw.length).toBeGreaterThan(10);
    expect(JSON.stringify(world.audit)).not.toContain(pw);
  });

  it('on the desk, a new account is made the same way but its password is never shown', async () => {
    world.selects.push([]);
    world.returns.push([{ id: 'eeeeeeee-0000-4000-8000-000000000005' }]);
    world.returns.push([{ id: 'ffffffff-0000-4000-8000-000000000006' }]);
    const out = await run(fdOf(letterFields()), { surface: 'desk', surfacePath: '/portal/hr/offers/[id]' });
    expect(writes().some((o) => o.kind === 'insert' && o.table === users)).toBe(true);
    expect(out.successMsg).toMatch(/^Offer letter issued\. A portal account was made for the candidate under candidate@example\.org\./);
    expect(out.successMsg).not.toMatch(/PASSWORD \(/);
    expect(out.successMsg).toMatch(/Its password is not shown on the desk/);
  });

  it('on the desk, a draft sent later says the same and shows no password', async () => {
    const draft = sentLetter({ status: 'draft', createdUserId: null, token: 'tok-draft' });
    world.selects.push([]);
    world.returns.push([{ id: draft.id }]);                                  // the draft, matched on its status
    world.returns.push([{ id: 'ffffffff-0000-4000-8000-000000000006' }]);    // the new account
    const out = await run(fdOf(letterFields()), { existingOffer: draft, surface: 'desk', surfacePath: '/portal/hr/offers/[id]' });
    expect(out.successMsg).toMatch(/^Offer issued\. A portal account was made/);
    expect(out.successMsg).not.toMatch(/PASSWORD \(/);
    expect(world.audit[0]).toMatchObject({ action: 'offer.letter.issued', entityId: draft.id });
  });

  it('an application already at the offer stage is not written to again', async () => {
    world.selects.push([{ id: 'ffffffff-0000-4000-8000-000000000006' }]);    // an account exists
    world.selects.push([{ h: 'era-handle', n: 'Test Candidate' }]);
    world.returns.push([{ id: 'eeeeeeee-0000-4000-8000-000000000005' }]);
    await run(fdOf(letterFields()));
    expect(writes().some((o) => o.kind === 'update' && o.table === applications)).toBe(false);
  });
});

const LETTER_ID = 'dddddddd-0000-4000-8000-000000000004';
/** The withdrawal is written only over the status it was read with; this is the row it matched. */
const matched = () => world.returns.push([{ id: LETTER_ID }]);

describe('withdrawing a letter', () => {
  it('records it, tells the candidate, and keeps the console\'s sentence', async () => {
    matched();
    const out = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.' }), { existingOffer: sentLetter() });
    const upd = writes().find((o) => o.kind === 'update' && o.table === offerLetters);
    expect(upd.returning).toBe(true);
    expect(upd.values.status).toBe('withdrawn');
    expect(upd.values.withdrawnReason).toBe('The role was closed.');
    expect(world.pushes.some((p) => p.to === 'bbbbbbbb-0000-4000-8000-000000000002' && /withdrawn: The role was closed\./.test(p.body))).toBe(true);
    expect(out.successMsg).toContain('Status panel at /admin/applications/' + APP_ID);
    expect(world.audit).toEqual([expect.objectContaining({
      action: 'offer.letter.withdrawn', entityId: 'dddddddd-0000-4000-8000-000000000004',
      diff: expect.objectContaining({ reason: 'The role was closed.' }),
    })]);
  });

  it('on the desk, names a step the desk can act on instead of a console page', async () => {
    matched();
    const out = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.' }), {
      existingOffer: sentLetter(), surface: 'desk', surfacePath: '/portal/hr/offers/[id]',
    });
    expect(out.successMsg).not.toContain('/admin/');
    expect(out.successMsg).toMatch(/set in the admin console by whoever runs applications/);
    expect(world.audit[0].diff.surface).toBe('/portal/hr/offers/[id]');
  });

  const CHANGED = 'This letter changed after you opened the page (it may have just been signed), so nothing was withdrawn. Reload the page, read where it stands, and revoke it from there if you still mean to.';

  it('a letter that changed after the page was opened is not withdrawn under the words for what it was', async () => {
    // The page was opened on a live letter; it has been signed since.
    const out = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.', seenStatus: 'sent' }), { existingOffer: sentLetter({ status: 'signed', signedAt: '2026-12-20T10:00:00Z' }) });
    expect(out.errorMsg).toBe(CHANGED);
    expect(out.successMsg).toBe('');
    expect(writes()).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
    // The status the page was shown with, matched: withdrawn, as a rescission.
    matched();
    const ok = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.', seenStatus: 'signed' }), { existingOffer: sentLetter({ status: 'signed', signedAt: '2026-12-20T10:00:00Z' }) });
    expect(ok.successMsg).toMatch(/^Offer withdrawn\./);
    // A page from before the form carried its status: decided by the guarded write alone.
    matched();
    expect((await run(fdOf({ action: 'withdraw', reason: 'The role was closed.' }), { existingOffer: sentLetter() })).successMsg).toMatch(/^Offer withdrawn\./);
  });

  it('a letter signed or answered between the read and the write is not overwritten, and nobody is told', async () => {
    // No row matched the status it was read with.
    const out = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.', seenStatus: 'sent' }), { existingOffer: sentLetter() });
    expect(out.errorMsg).toBe(CHANGED);
    expect(out.successMsg).toBe('');
    expect(writes()).toHaveLength(1);
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('refuses what cannot be revoked: a draft nobody was sent, or a letter already withdrawn or declined', async () => {
    const said: Array<[any, string]> = [
      [sentLetter({ status: 'draft' }), 'This letter cannot be revoked: it is draft. Nothing was changed.'],
      [sentLetter({ status: 'withdrawn', withdrawnAt: '2026-12-20T10:00:00Z' }), 'This letter cannot be revoked: it is revoked. Nothing was changed.'],
      [sentLetter({ status: 'declined' }), 'This letter cannot be revoked: it is declined. Nothing was changed.'],
      // A withdrawal date left under `sent` is a withdrawal, as every screen reads it.
      [sentLetter({ status: 'sent', withdrawnAt: '2026-12-20T10:00:00Z' }), 'This letter cannot be revoked: it is revoked. Nothing was changed.'],
    ];
    for (const [letter, sentence] of said) {
      expect((await run(fdOf({ action: 'withdraw', reason: 'The role was closed.' }), { existingOffer: letter })).errorMsg, letter.status).toBe(sentence);
    }
    expect(writes()).toEqual([]);
    expect(world.pushes).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('an expired letter may still be revoked, so the record says what happened', async () => {
    matched();
    const out = await run(fdOf({ action: 'withdraw', reason: 'Lapsed without a reply.' }), { existingOffer: sentLetter({ status: 'expired', expiryDate: '2026-12-01' }) });
    expect(out.successMsg).toMatch(/^Offer withdrawn\./);
    expect(writes()[0].values.status).toBe('withdrawn');
  });
});

describe('emailing a letter', () => {
  it('refuses a withdrawn letter and sends nothing', async () => {
    const out = await run(fdOf({ action: 'email_offer' }), { existingOffer: sentLetter({ status: 'withdrawn' }) });
    expect(out.errorMsg).toMatch(/nothing was emailed/);
    expect(world.emails).toEqual([]);
  });
});

describe('an audit row that could not be written', () => {
  it('is reported beside the result, never in place of it', async () => {
    world.auditResult = { ok: false, error: 'relation "audit_log" is unavailable' };
    matched();
    const out = await run(fdOf({ action: 'withdraw', reason: 'The role was closed.' }), { existingOffer: sentLetter() });
    expect(out.successMsg).toMatch(/^Offer withdrawn\./);
    expect(out.errorMsg).toMatch(/The change is made, but its audit entry was not written: relation "audit_log" is unavailable\./);
  });
});

describe('the form', () => {
  it('is signed by whoever the caller names, never a title the caller did not give', () => {
    const m = offerFormModel({ applicationId: APP_ID, app: baseApp(), payRole, currentOffer: null, signatory: { name: 'Desk Person', title: '' } });
    expect(m.defaults.signatoryName).toBe('Desk Person');
    expect(m.defaults.signatoryTitle).toBe('');
    expect(m.defaults.candidateEmail).toBe('candidate@example.org');
    expect(m.letterStatusLabel).toBe('Not sent');
    expect(m.offerExtended).toBe(true);
  });
  it('reads the letter as every other screen does, and names a draft for what it is', () => {
    const m = (o: any) => offerFormModel({ applicationId: APP_ID, app: baseApp(), payRole, currentOffer: o, signatory: { name: 'Desk Person', title: '' } });
    expect(m(sentLetter({ status: 'draft' })).letterStatusLabel).toBe('Draft - not sent');
    // Withdrawn after it was signed: withdrawn, as the seat count and the candidate's page say.
    expect(m(sentLetter({ status: 'withdrawn', signedAt: '2026-12-10T10:00:00Z', withdrawnAt: '2026-12-20T10:00:00Z' }))).toMatchObject({ isWithdrawn: true, isSigned: false, letterStatusLabel: 'Revoked' });
    // A withdrawal date left under `sent`: withdrawn.
    expect(m(sentLetter({ status: 'sent', withdrawnAt: '2026-12-20T10:00:00Z' }))).toMatchObject({ isWithdrawn: true, isSigned: false });
    expect(m(sentLetter({ status: 'sent', signedAt: '2026-12-20T10:00:00Z' }))).toMatchObject({ isSigned: true, letterStatusLabel: 'Signed by candidate' });
    expect(m(sentLetter({ status: 'expired', expiryDate: '2026-12-01' })).letterStatusLabel).toBe('Expired - no longer signable');
  });

  it('words an application status the way the application page does', () => {
    expect(appStatusWord('offer')).toBe('Offer Extended');
    expect(appStatusWord('')).toBe('unset');
  });
});

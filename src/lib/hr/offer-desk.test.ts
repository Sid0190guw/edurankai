// Offer letters on the HR desk (owner's decision of 2026-12-26): the desk's one door to the shared
// handler, the list, who may read a letter from the desk, and the pages that use them.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const world = vi.hoisted(() => ({
  wheres: [] as any[],
  selects: [] as any[],
  selectThrows: null as any,
  ran: [] as any[],
  gate: { ok: true } as any,
}));

vi.mock('@/lib/db', () => {
  const chain = () => {
    const c: any = {
      from() { return c; }, where(w: any) { world.wheres.push(w); return c; }, limit() { return c; }, orderBy() { return c; }, leftJoin() { return c; },
      then(res: any, rej: any) {
        if (world.selectThrows) return Promise.reject(world.selectThrows).then(res, rej);
        return Promise.resolve(world.selects.shift() ?? []).then(res, rej);
      },
    };
    return c;
  };
  return { db: { select: () => chain() } };
});
vi.mock('@/lib/hr/offer-actions', () => ({
  NOT_ALLOWED_OFFER: 'NOT ALLOWED',
  runOfferAction: vi.fn(async (input: any) => { world.ran.push(input); return { errorMsg: '', successMsg: 'ran', letterSendRemoved: [], offer: null }; }),
}));
vi.mock('@/lib/workforce/hr-desk', () => ({
  requireHrDesk: vi.fn(async () => world.gate),
}));

import { PgDialect } from 'drizzle-orm/pg-core';
import { runDeskOfferAction, readDeskOfferCases, deskMayReadOffer, DESK_OFFER_LIST_LIMIT } from '@/lib/hr/offer-desk';

const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

const ME = { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Desk Person', email: 'desk.person@example.org' };
const APP_ID = 'cccccccc-0000-4000-8000-000000000003';
const app = (o: any = {}) => ({ id: APP_ID, status: 'offer', applicantUserId: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'candidate@example.org', ...o });
const letter = (o: any = {}) => ({ id: 'dddddddd-0000-4000-8000-000000000004', status: 'sent', createdUserId: 'bbbbbbbb-0000-4000-8000-000000000002', candidateEmail: 'candidate@example.org', applicationId: APP_ID, ...o });
const fdOf = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const desk = (fields: Record<string, string>, o: any = {}) => runDeskOfferAction({
  fd: fdOf(fields), applicationId: APP_ID, app: app(), payRole: { level: '', engagementType: '', title: '', slug: '' },
  existingOffer: letter(), actor: ME, mayIssueOffer: true, ...o,
});

beforeEach(() => {
  world.selects = []; world.selectThrows = null; world.ran = []; world.gate = { ok: true }; world.wheres = [];
});

describe('the desk\'s one door to the handler', () => {
  it('runs the shared handler, marked as the desk, for somebody else\'s offer-stage letter', async () => {
    const out = await desk({ action: 'withdraw', reason: 'The role was closed.' });
    expect(out.successMsg).toBe('ran');
    expect(world.ran).toHaveLength(1);
    expect(world.ran[0].surface).toBe('desk');
    expect(world.ran[0].surfacePath).toBe('/portal/hr/offers/[id]');
  });

  it('runs the shared handler to extend the offer for somebody else at the interview stage, confirmed', async () => {
    const out = await desk({ action: 'extend_offer', ack: '1' }, { app: app({ status: 'interview' }), existingOffer: null });
    expect(out.successMsg).toBe('ran');
    expect(world.ran).toHaveLength(1);
    expect(world.ran[0].surface).toBe('desk');
    expect(world.ran[0].fd.get('action')).toBe('extend_offer');
  });

  it('takes the candidate\'s own address in any case, and an empty email box', async () => {
    await desk({ action: 'generate', candidateEmail: 'Candidate@Example.org' });
    await desk({ action: 'email_offer', recipientEmail: '' });
    expect(world.ran).toHaveLength(2);
  });

  const refusals: [string, Record<string, string>, any][] = [
    ['without offers.edit', { action: 'withdraw' }, { mayIssueOffer: false }],
    ['an application past the offer stage', { action: 'withdraw' }, { app: app({ status: 'hired' }) }],
    ['an application before the offer stage', { action: 'generate', candidateEmail: 'candidate@example.org' }, { app: app({ status: 'interview' }), existingOffer: null }],
    ['the actor\'s own application', { action: 'withdraw' }, { app: app({ applicantUserId: ME.id }) }],
    ['the actor\'s own letter, by address', { action: 'withdraw' }, { existingOffer: letter({ candidateEmail: 'DESK.PERSON@example.org' }) }],
    ['extending an offer at the offer stage', { action: 'extend_offer', ack: '1' }, {}],
    ['extending an offer without the tick', { action: 'extend_offer' }, { app: app({ status: 'interview' }), existingOffer: null }],
    ['extending the viewer\'s own offer', { action: 'extend_offer', ack: '1' }, { app: app({ status: 'interview', applicantUserId: ME.id }), existingOffer: null }],
    ['extending an offer from before the interview stage', { action: 'extend_offer', ack: '1' }, { app: app({ status: 'reviewing' }), existingOffer: null }],
    ['extending without offers.edit', { action: 'extend_offer', ack: '1' }, { app: app({ status: 'interview' }), existingOffer: null, mayIssueOffer: false }],
    ['a letter written to another address', { action: 'generate', candidateEmail: 'desk.person@example.org' }, {}],
    ['a letter emailed to another address', { action: 'email_offer', recipientEmail: 'someone.else@example.org' }, {}],
  ];
  for (const [what, fields, o] of refusals) {
    it('refuses ' + what + ' before the handler runs', async () => {
      const out = await desk(fields, o);
      expect(out.errorMsg).not.toBe('');
      expect(out.successMsg).toBe('');
      expect(world.ran).toEqual([]);
    });
  }
});

describe('the list', () => {
  const row = (o: any = {}) => ({
    applicationId: APP_ID, firstName: 'Test', lastName: 'Candidate', email: 'candidate@example.org',
    applicantUserId: 'bbbbbbbb-0000-4000-8000-000000000002', roleTitle: 'Test Role', department: 'People & Talent',
    offerId: null, offerStatus: null, offerName: null, offerEmail: null, createdUserId: null,
    responseDeadline: null, expiryDate: null, signedAt: null, withdrawnAt: null, declinedAt: null, ...o,
  });

  it('shows each application once, the newest letter, and marks the viewer\'s own', async () => {
    world.selects.push([
      row({ offerId: 'l2', offerStatus: 'draft', offerName: 'Test Candidate' }),
      row({ offerId: 'l1', offerStatus: 'withdrawn' }),
      row({ applicationId: 'cccccccc-0000-4000-8000-000000000009', firstName: 'Own', lastName: 'Person', email: 'Desk.Person@example.org' }),
    ]);
    const out = await readDeskOfferCases(ME);
    expect(out.error).toBeNull();
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]).toMatchObject({ applicationId: APP_ID, candidateName: 'Test Candidate', letterLabel: 'Draft', own: false });
    expect(out.rows[1]).toMatchObject({ candidateName: 'Own Person', letterLabel: 'Not sent', own: true });
    expect(out.capped).toBe(false);
  });

  it('says when there may be more than it shows', async () => {
    world.selects.push(Array.from({ length: DESK_OFFER_LIST_LIMIT + 1 }, (_, i) => row({ applicationId: 'app-' + i })));
    const out = await readDeskOfferCases(ME);
    expect(out.rows).toHaveLength(DESK_OFFER_LIST_LIMIT);
    expect(out.capped).toBe(true);
  });

  it('reads the interview stage when asked, the offer stage otherwise, and never any other stage', async () => {
    const dialect = new PgDialect();
    const statusOf = () => dialect.sqlToQuery(world.wheres.pop()).params;
    await readDeskOfferCases(ME);
    expect(statusOf()).toEqual(['offer']);
    await readDeskOfferCases(ME, 'interview');
    expect(statusOf()).toEqual(['interview']);
    await readDeskOfferCases(ME, 'hired' as any);
    expect(statusOf()).toEqual(['offer']);
  });

  it('a list that could not be read is empty because it is unknown, and says so', async () => {
    world.selectThrows = Object.assign(new Error('select ...'), { cause: { message: 'canceling statement due to statement timeout' } });
    const out = await readDeskOfferCases(ME);
    expect(out.rows).toEqual([]);
    expect(out.error).toBe('canceling statement due to statement timeout');
  });
});

describe('reading a letter from the desk', () => {
  const staff = { ...ME, role: 'hr_staff', isActive: true };

  it('is allowed on the desk\'s own rules', async () => {
    world.selects.push([app()]);
    expect(await deskMayReadOffer(staff, letter())).toBe(true);
  });
  it('is refused without offers.edit, before anything is read', async () => {
    expect(await deskMayReadOffer({ ...ME, role: 'applicant', isActive: true }, letter())).toBe(false);
    expect(await deskMayReadOffer({ ...ME, role: 'recruiter', isActive: true }, letter())).toBe(false);
  });
  it('is refused when the desk does not open for them', async () => {
    world.gate = { ok: false, title: 'x', reason: 'y', redirect: null };
    world.selects.push([app()]);
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
  });
  it('is refused off the offer stage, on their own, for a missing application, and on a failed read', async () => {
    world.selects.push([app({ status: 'hired' })]);
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
    // The interview stage is on the desk to extend the offer; a letter from an earlier round is not read there.
    world.selects.push([app({ status: 'interview' })]);
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
    world.selects.push([app({ email: ME.email })]);
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
    world.selects.push([]);
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
    world.selectThrows = new Error('down');
    expect(await deskMayReadOffer(staff, letter())).toBe(false);
  });
});

describe('the pages', () => {
  const detail = read('src/pages/portal/hr/offers/[id].astro');
  const list = read('src/pages/portal/hr/offers/index.astro');
  const admin = read('src/pages/admin/applications/[id]/offer-letter.astro');
  const token = read('src/pages/portal/offer/[token].astro');
  const handler = read('src/lib/hr/offer-actions.ts');
  // The seats and waitlist panel both offer pages render (Recruitment C2): its two forms post to the
  // same handler from either page, so they are read as part of both.
  const seatPanel = read('src/components/recruitment/OfferSeatPanel.astro');
  const names = (s: string) => new Set([...s.matchAll(/\bname="([A-Za-z]+)"/g)].map((x) => x[1]));
  const actions = (s: string) => new Set([...s.matchAll(/name="action" value="([a-z_]+)"/g)].map((x) => x[1]));

  it('the candidate page asks the desk, then offers.edit, then the desk rules, before any read or write', () => {
    const iGate = detail.indexOf('await requireHrDesk(user, PAGE)');
    const iPerm = detail.indexOf("const mayOffer = gate.ok && can(user, 'offers.edit');");
    const iLoad = detail.indexOf('loaded = await loadOfferCase(id);');
    const iRule = detail.indexOf('deskCaseRefusal({');
    const iPost = detail.indexOf('await runDeskOfferAction({');
    expect(iGate).toBeGreaterThan(0);
    expect(iPerm).toBeGreaterThan(iGate);
    expect(iLoad).toBeGreaterThan(iPerm);
    expect(detail.slice(iPerm, iLoad)).toContain('if (mayOffer) {');
    expect(iRule).toBeGreaterThan(iLoad);
    expect(iPost).toBeGreaterThan(iRule);
    expect(detail).toContain("if (!refusal && loaded && Astro.request.method === 'POST') {");
    expect(detail).not.toMatch(/\brunOfferAction\(/);
  });

  it('the list asks the desk and offers.edit before it reads anybody', () => {
    const iGate = list.indexOf('await requireHrDesk(user, PAGE)');
    const iPerm = list.indexOf("const mayOffer = gate.ok && can(user, 'offers.edit');");
    const iRead = list.indexOf('await readDeskOfferCases(');
    expect(iGate).toBeGreaterThan(0);
    expect(iPerm).toBeGreaterThan(iGate);
    expect(iRead).toBeGreaterThan(iPerm);
    expect(list.slice(iPerm, iRead)).toContain('mayOffer');
  });

  it('the console and the desk run the same handler', () => {
    expect(admin).toContain('await runOfferAction({');
    expect(admin).toContain("surface: 'console'");
    expect(admin).toContain("const mayIssueOffer = can(user, 'offers.edit');");
  });

  it('the desk form posts exactly the fields the console form does, and the handler reads no other', () => {
    expect([...names(detail)].sort()).toEqual([...names(admin)].sort());
    const posted = new Set([...names(detail), ...names(seatPanel)]);
    const read = new Set([...handler.matchAll(/fd\.get\('([A-Za-z]+)'\)/g)].map((x) => x[1]));
    // templateType is read but posted by neither form: no template is ever asked for by omission.
    for (const key of read) if (key !== 'templateType') expect(posted.has(key), key).toBe(true);
  });

  it('the desk offers every action the console does, extending the offer only at the interview stage', () => {
    expect([...actions(admin)].sort()).toEqual(['email_offer', 'extend_offer', 'generate', 'withdraw']);
    expect([...actions(detail)].sort()).toEqual(['email_offer', 'extend_offer', 'generate', 'withdraw']);
    // The extend form is drawn only for the interview stage, and the letter forms only past it.
    expect(detail).toContain('const atInterview = !refusal && !!loaded && isExtendStage(loaded.app);');
    expect(detail).toContain('const m = !refusal && loaded && !atInterview');
    expect(detail.indexOf('{atInterview && loaded && (')).toBeLessThan(detail.indexOf('value="extend_offer"'));
    expect(detail).toMatch(/name="ack" value="1" required/);
    // Both pages render the same seats panel, and every action it posts is one the desk takes.
    expect([...actions(seatPanel)].sort()).toEqual(['waitlist_add', 'waitlist_leave']);
    expect(admin).toContain('<OfferSeatPanel panel={seatPanel} deskHref={seatDeskHref} />');
    expect(detail).toContain('{seatPanel && <OfferSeatPanel panel={seatPanel} deskHref={seatDeskHref} />}');
  });

  it('the desk fixes the address a letter is written and emailed to', () => {
    expect(detail).toMatch(/name="candidateEmail" required value=\{address\} readonly/);
    expect(detail).toMatch(/name="recipientEmail" type="email" value=\{offer\.candidateEmail \|\| ''\} readonly/);
  });

  it('the letter page lets the desk read, after the console check, and never sign', () => {
    const iSection = token.indexOf("isAdmin = await canAccessSection(user as any, 'offers', 'view')");
    const iDesk = token.indexOf('await deskMayReadOffer(user as any, offer)');
    expect(iSection).toBeGreaterThan(0);
    expect(iDesk).toBeGreaterThan(iSection);
    expect(token.slice(iSection, iDesk)).toContain('if (!isAdmin) {');
    expect(token).toContain("if (Astro.request.method === 'POST' && isOwner) {");
    expect(token).toContain('isAdmin = viewingFromDesk;');
  });

  it('the desk shows the tab and the links only to a holder of offers.edit', () => {
    const frame = read('src/components/workforce/HrDeskFrame.astro');
    expect(frame).toContain("can(Astro.locals.user as any, 'offers.edit')");
    expect(frame).toContain('{showOffers && <a class="hd-tab" href="/portal/hr/offers"');
    expect(read('src/pages/portal/hr/index.astro')).toContain("const mayOffer = gate.ok && can(user, 'offers.edit');");
    expect(read('src/pages/portal/hr/work.astro')).toContain("const mayOffer = gate.ok && can(user, 'offers.edit');");
  });

  it('no /api route asks for offers.edit, so the role opens no endpoint by it', () => {
    // Checked by listing: if this changes, the matrix entry for hr_staff must be revisited.
    const { execSync } = require('node:child_process');
    let out = '';
    try { out = String(execSync('git grep -l "offers.edit" -- src/pages/api', { cwd: ROOT })); } catch { out = ''; }
    expect(out.trim()).toBe('');
  });
});

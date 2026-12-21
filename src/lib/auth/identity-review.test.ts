// Somebody cannot sign in and sends their documents. These tests hold the two promises made to them:
// "submitted" is said only when a row was stored, and an accepted request sends them a link.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ answer: (_text: string, _params: unknown[]): any => [], sent: [] as { text: string; params: unknown[] }[], links: [] as any[], mails: [] as any[], pushes: [] as any[], audits: [] as any[], outcome: 'sent' as string, linkThrows: false }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql: text, params } = new PgDialect().sqlToQuery(q);
      const flat = text.replace(/\s+/g, ' ').trim();
      state.sent.push({ text: flat, params });
      const r = state.answer(flat, params);
      if (r instanceof Error) throw r;
      return r;
    },
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { state.audits.push(a); return { ok: true }; } }));
vi.mock('@/lib/push', () => ({ sendPushToAdmins: async (p: any) => { state.pushes.push(p); } }));
vi.mock('@/lib/email', () => ({ sendEmail: async (m: any) => { state.mails.push(m); return { ok: true }; } }));
vi.mock('@/lib/auth/recovery', async (orig) => ({
  ...(await orig<any>()),
  overRecoveryLimit: async () => ({ blocked: false, scope: null }),
  clearRecoveryLimit: async () => {},
  issueAndMailReset: async (u: any, o: any) => { if (state.linkThrows) throw new Error('no table'); state.links.push({ u, o }); return state.outcome; },
}));

import { VERDICTS, decideIdentityRequest, findAccounts, realDay, recordIdentity, sendSignInLink, toRequest } from './identity-review';
import { STAFF_LINK_TTL_MINUTES } from './recovery';
import { POST as identitySetup } from '../../pages/api/auth/identity-setup';
import { POST as saveIdDoc } from '../../pages/api/auth/save-id-doc';

const ID = '11111111-1111-4111-8111-111111111111';
const ACC = '22222222-2222-4222-8222-222222222222';
const by = { userId: ACC, name: 'Asha Example' };
const refused = () => Object.assign(new Error('Failed query'), { cause: new Error('violates check constraint "identity_verifications_verdict_check"') });
const face = (n: number) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : 0.01));

beforeEach(() => {
  Object.assign(state, { answer: () => [], sent: [], links: [], mails: [], pushes: [], audits: [], outcome: 'sent', linkThrows: false });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the words the table accepts', () => {
  const files: string[] = [];
  (function walk(d: string) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|astro)$/.test(f) && !/\.test\.ts$/.test(f)) files.push(p);
    }
  })(resolve(__dirname, '../..'));

  it('no file writes or searches for a verdict outside the list', () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const p of files) {
      const src = readFileSync(p, 'utf8');
      if (!src.includes('identity_verifications')) continue;
      seen++;
      for (const m of src.matchAll(/verdict\s*(?:=|IN\s*\()\s*'([a-z_]+)'/g)) if (!(VERDICTS as readonly string[]).includes(m[1])) wrong.push(p + ': ' + m[0]);
      for (const m of src.matchAll(/INSERT INTO identity_verifications[\s\S]*?`/g)) if (/'(pending|question_verified)'/.test(m[0])) wrong.push(p + ': ' + m[0].slice(0, 80));
    }
    expect(seen).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });
});

describe('storing a request', () => {
  it('says whether the row was stored, and never throws', async () => {
    state.answer = () => [{ id: ID }];
    expect(await recordIdentity({ userId: ACC, email: 'a@example.com', verdict: 'pending_review', method: 'id_face' })).toEqual({ ok: true, id: ID });
    expect(state.sent[0].params).toContain('pending_review');
    expect(state.sent[0].params).toContain('a@example.com');
    state.answer = refused;
    const r = await recordIdentity({ userId: ACC, email: 'a@example.com', verdict: 'pending_review', method: 'id_face' });
    expect(r).toEqual({ ok: false, reason: 'violates check constraint "identity_verifications_verdict_check"' });
  });

  it('a date that does not exist is left out instead of losing the row', () => {
    expect(realDay('2001-02-28')).toBe('2001-02-28');
    expect(realDay('2001-02-31')).toBeNull();
    expect(realDay('28/02/2001')).toBeNull();
  });
});

describe('/api/auth/identity-setup', () => {
  const send = async (over: any = {}) => {
    const r = await identitySetup({
      clientAddress: '10.0.0.1',
      request: new Request('https://localhost/api/auth/identity-setup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'asha@example.com', name: 'Asha Example', dob: '2001-02-28', idCardType: 'passport', idNumber: 'A1234567', faceDescriptor: face(0.1), idDescriptor: face(5), ...over }),
      }),
    } as any);
    return { status: r.status, body: await r.json() };
  };
  const account = { id: ACC, email: 'asha@example.com', name: 'Asha Example', role: 'applicant', identity_verified: false };

  it('no automatic match: stored for a person, and HR is told without a name', async () => {
    state.answer = (t) => t.startsWith('SELECT') ? [account] : [{ id: ID }];
    const r = await send({ idCardBlobUrl: 'https://drive.example/id' });
    expect(r.body).toMatchObject({ ok: true, reviewPending: true });
    expect(r.body.message).toContain('Your ID and selfie have been sent to our team');
    expect(state.sent.find((q) => q.text.startsWith('INSERT'))!.params).toContain('pending_review');
    expect(state.pushes).toHaveLength(1);
    expect(state.pushes[0]).toMatchObject({ type: 'signin_help_request', url: '/admin/hr/sign-in-help' });
    expect(JSON.stringify(state.pushes[0])).not.toMatch(/asha/i);
  });

  it('the picture of the ID did not reach us: the person is told', async () => {
    state.answer = (t) => t.startsWith('SELECT') ? [account] : [{ id: ID }];
    expect((await send()).body.message).toContain('the picture of your ID did not reach us');
  });

  it.each([['the name differs', { name: 'Somebody Else' }], ['no match', {}]])('%s and the row is refused: it does not claim anything was submitted', async (_n, over) => {
    state.answer = (t) => t.startsWith('SELECT') ? [account] : refused();
    const r = await send(over);
    expect(r.status).toBe(503);
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toContain('nothing has been submitted');
    expect(state.pushes).toHaveLength(0);
  });

  it('an unknown address and a name that differs get the same answer', async () => {
    state.answer = (t) => t.startsWith('SELECT') ? [] : [{ id: ID }];
    const unknown = await send();
    state.answer = (t) => t.startsWith('SELECT') ? [account] : [{ id: ID }];
    expect(await send({ name: 'Somebody Else' })).toEqual(unknown);
  });

  it('a match emails the link; when the email fails, a person is told', async () => {
    state.answer = (t) => t.startsWith('SELECT') ? [account] : [{ id: ID }];
    expect((await send({ idDescriptor: face(0.1) })).body).toMatchObject({ ok: true, mailed: true });
    expect(state.pushes).toHaveLength(0);
    state.outcome = 'no-transport';
    const r = await send({ idDescriptor: face(0.1) });
    expect(r.status).toBe(503);
    expect(r.body.error).toContain('our team has been told');
    expect(state.pushes).toHaveLength(1);
  });
});

describe('/api/auth/save-id-doc', () => {
  it('says so when the request to check the document was not stored', async () => {
    const call = () => saveIdDoc({ locals: { user: { id: ACC, email: 'a@example.com', name: 'Asha' } }, request: new Request('https://localhost/x', { method: 'POST', body: JSON.stringify({ url: 'https://drive.example/id' }) }) } as any);
    state.answer = (t) => t.startsWith('INSERT') ? [{ id: ID }] : [];
    expect(await (await call()).json()).toEqual({ ok: true });
    state.answer = (t) => t.startsWith('INSERT') ? refused() : [];
    const r = await call();
    expect(r.status).toBe(503);
    expect((await r.json()).ok).toBe(false);
  });
});

describe('deciding', () => {
  const row = { id: ID, verdict: 'pending_review', method: 'id_face', email: 'asha@example.com', claimed_name: 'Asha Example', account_id: ACC, account_name: 'Asha Example', account_email: 'asha@example.com', account_active: true };
  const answer = (over: any = {}, claimed: any[] = [{ id: ACC }]) => (t: string) => t.startsWith('SELECT') ? [{ ...row, ...over }] : claimed;

  it('accepting somebody who is locked out sends them a link that lasts a day', async () => {
    state.answer = answer();
    const r = await decideIdentityRequest({ id: ID, decision: 'accept', by });
    expect(r).toMatchObject({ ok: true, decision: 'accept', mailed: 'sent', email: 'asha@example.com' });
    expect(state.links).toEqual([{ u: { id: ACC, email: 'asha@example.com', name: 'Asha Example' }, o: expect.objectContaining({ ttlMinutes: STAFF_LINK_TTL_MINUTES, byStaff: true }) }]);
    const write = state.sent.find((q) => q.text.startsWith('WITH claimed AS'))!;
    expect(write.text).toContain("verdict = 'pending_review' RETURNING user_id");
    expect(write.text).toContain('identity_verified = true');
    expect(state.audits[0]).toMatchObject({ action: 'identity.request_accepted', userId: ACC });
  });

  it('accepting a document somebody added from their own account sends nothing', async () => {
    state.answer = answer({ method: 'self_upload' });
    expect(await decideIdentityRequest({ id: ID, decision: 'accept', by })).toMatchObject({ ok: true, mailed: 'not-needed' });
    expect(state.links).toEqual([]);
  });

  it('a link that cannot be sent is reported, and the decision stands', async () => {
    state.answer = answer();
    state.linkThrows = true;
    expect(await decideIdentityRequest({ id: ID, decision: 'accept', by })).toMatchObject({ ok: true, mailed: 'no-transport' });
  });

  it.each([
    ['already decided', { verdict: 'verified' }, 'already decided'],
    ['no account', { account_id: null }, 'No account is linked'],
    ['switched off', { account_active: false }, 'switched off'],
  ])('%s: nothing is changed', async (_n, over, says) => {
    state.answer = answer(over);
    const r = await decideIdentityRequest({ id: ID, decision: 'accept', by });
    expect(r.ok).toBe(false);
    expect((r as any).error).toContain(says);
    expect(state.sent.every((q) => q.text.startsWith('SELECT'))).toBe(true);
    expect(state.links).toEqual([]);
  });

  it('two people pressing at once: the second is told', async () => {
    state.answer = answer({}, []);
    expect(await decideIdentityRequest({ id: ID, decision: 'accept', by })).toMatchObject({ ok: false });
    expect(state.links).toEqual([]);
  });

  it('refusing needs a reason and emails it', async () => {
    state.answer = answer({}, [{ id: ID }]);
    expect(await decideIdentityRequest({ id: ID, decision: 'reject', by })).toMatchObject({ ok: false });
    expect(state.sent).toEqual([]);
    expect(await decideIdentityRequest({ id: ID, decision: 'reject', reason: 'The name on the ID <b>differs</b>', by })).toMatchObject({ ok: true, mailed: 'sent' });
    expect(state.mails[0].to).toBe('asha@example.com');
    expect(state.mails[0].html).toContain('&lt;b&gt;differs');
    expect(state.mails[0].text).toContain('/identity-setup');
  });

  it('an id that is not an id never reaches the database', async () => {
    expect(await decideIdentityRequest({ id: "1' OR 1=1", decision: 'accept', by })).toMatchObject({ ok: false });
    expect(await sendSignInLink({ accountId: 'x', by })).toMatchObject({ ok: false });
    expect(state.sent).toEqual([]);
  });
});

describe('a colleague sends a link', () => {
  it('only to the address on the account, never to a switched-off one', async () => {
    state.answer = () => [{ id: ACC, name: 'Asha', email: 'asha@example.com', is_active: true }];
    expect(await sendSignInLink({ accountId: ACC, by })).toEqual({ ok: true, name: 'Asha', email: 'asha@example.com' });
    expect(state.links[0].u.email).toBe('asha@example.com');
    expect(state.audits[0]).toMatchObject({ action: 'auth.signin_link_sent', entityId: ACC });
    state.answer = () => [{ id: ACC, name: 'Asha', email: 'asha@example.com', is_active: false }];
    expect(await sendSignInLink({ accountId: ACC, by })).toMatchObject({ ok: false });
    expect(state.links).toHaveLength(1);
  });

  it('a search of two letters is not run, and % is not a wildcard', async () => {
    expect(await findAccounts('ab')).toEqual({ ok: true, rows: [] });
    expect(state.sent).toEqual([]);
    await findAccounts('100%_');
    expect(state.sent[0].params).toContain('%100\\%\\_%');
  });
});

describe('what the reviewer is shown', () => {
  it('compares the date of birth with ours and shows the last four digits only', () => {
    const r = toRequest({ id: ID, verdict: 'pending_review', method: null, email: 'a@example.com', claimed_name: 'Asha', claimed_dob: '2001-02-28', metadata: { idNumber: '1234 5678 9012' }, account_id: ACC, account_active: true, account_dob: null, application_dob: '2001-02-28' });
    expect(r.lockedOut).toBe(true);
    expect(r.account!.dobMatches).toBe(true);
    expect(r.idNumberEnd).toBe('9012');
    expect(JSON.stringify(r)).not.toContain('12345678');
    expect(toRequest({ id: ID, claimed_dob: '2001-02-28', metadata: null, account_id: ACC }).account!.dobMatches).toBeNull();
  });
});

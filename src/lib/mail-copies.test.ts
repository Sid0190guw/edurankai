// src/lib/mail-copies.test.ts — the engine of copies to personal addresses, run against a recording stand-in for
// the database: which statements it sends, in what order, what it hands the mail server, and what it refuses to
// do. The SQL itself was run against a real Postgres (PGlite) before this merged; this file pins the behaviour.
//
// NO DATABASE AND NO MAIL. `@/lib/db` and the transport are replaced below. Every address is invented.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const h = vi.hoisted(() => ({
  sent: [] as { sql: string; params: unknown[] }[],
  answer: (_q: { sql: string; params: unknown[] }): any => [],
  switchState: true as boolean | null,
  /** The notices switch (src/lib/mail-notices.ts), off unless a test turns it on. */
  noticesSwitch: false as boolean | null,
  switchKeys: [] as string[],
  config: { smtpHost: 'mail.example.test', smtpPort: 587, smtpUser: 'connect@edurankai.in', fromAddress: 'connect@edurankai.in', readError: '' } as any,
  mails: [] as any[],
  mailResult: (_m: any): any => ({ ok: true, provider: 'smtp', id: 'x' }),
  gate: (_u: any): any => ({ allowed: true, reason: 'ok', via: 'employee', denial: null }),
  audits: [] as any[],
  auditOk: true,
}));

const dialect = new PgDialect();
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (statement: any) => {
      const q = dialect.sqlToQuery(statement);
      const flat = { sql: q.sql.replace(/\s+/g, ' ').trim(), params: q.params };
      h.sent.push(flat);
      return h.answer(flat);
    },
  },
}));
vi.mock('@/lib/feature-flags', () => ({
  featureSwitchState: async (key: string) => { h.switchKeys.push(key); return key === 'mailPersonalNotices' ? h.noticesSwitch : h.switchState; },
}));
vi.mock('@/lib/mail', () => ({ MAIL_DOMAIN: 'edurankai.in', getMailConfig: async () => h.config }));
vi.mock('@/lib/mail-transport', () => ({ sendExternal: async (m: any) => { h.mails.push(m); return h.mailResult(m); } }));
vi.mock('@/lib/mail-log', () => ({ confidentialAddresses: () => ['counsel@edurankai.in'] }));
vi.mock('@/lib/auth/mail-access', () => ({ canUseMailbox: async (u: any) => h.gate(u) }));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { h.audits.push(a); return h.auditOk ? { ok: true } : { ok: false, error: 'audit table unreachable' }; } }));
vi.mock('@/lib/public-origin', () => ({ publicUrl: (p: string) => 'https://www.edurankai.in' + p }));

import {
  askSwitchState, confirmCopyCode, copiesSwitchState, declareNoPersonalAddress, forgetCopyAddress, mailboxAddressOf,
  readCopyLog, readCopyOverview, readMyCopies, runCopies, saveCopySettings, sendDueCopies, setCopyMode, startCopyCode,
  suggestedCopyAddress, turnCopiesOff, turnCopiesOn,
} from './mail-copies';
import { codeHash, COPY_LEASE_MINUTES, CODE_TTL_MINUTES, maskAddress, PER_PERSON_DAILY_CAP } from './mail-copies-rule';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MSG = '33333333-3333-4333-8333-333333333333';
const COPY = '44444444-4444-4444-8444-444444444444';
const notSetUp = () => Object.assign(new Error('select failed'), { cause: { code: '42P01', message: 'relation "mail_personal_destinations" does not exist' } });
const down = () => Object.assign(new Error('update failed'), { cause: { code: '08006', message: 'connection terminated' } });
const has = (re: RegExp) => h.sent.filter((q) => re.test(q.sql));

beforeEach(() => {
  h.sent.length = 0;
  h.mails.length = 0;
  h.audits.length = 0;
  h.auditOk = true;
  h.answer = () => [];
  h.switchState = true;
  h.noticesSwitch = false;
  h.switchKeys.length = 0;
  h.config = { smtpHost: 'mail.example.test', smtpPort: 587, smtpUser: 'connect@edurankai.in', fromAddress: 'connect@edurankai.in', readError: '' };
  h.mailResult = () => ({ ok: true, provider: 'smtp', id: 'x' });
  h.gate = () => ({ allowed: true, reason: 'ok', via: 'employee', denial: null });
});

describe('the person\'s EduRankAI address', () => {
  it('is the handle with an @, else the mailbox address, else the sign-in address only when it is a company one', () => {
    expect(mailboxAddressOf({ internal_handle: 'Asha.Example@EduRankAI.in', mailbox_address: 'x@edurankai.in', email: 'a@example.com' })).toBe('asha.example@edurankai.in');
    expect(mailboxAddressOf({ internal_handle: 'asha', mailbox_address: 'Box@EduRankAI.in', email: 'a@example.com' })).toBe('box@edurankai.in');
    expect(mailboxAddressOf({ email: 'Staff@EduRankAI.in' })).toBe('staff@edurankai.in');
    expect(mailboxAddressOf({ email: 'someone@example.com' })).toBe('');
  });
});

describe('sending a code to a personal address', () => {
  it('refuses an EduRankAI address, or one that is not an address, before anything is read or sent', async () => {
    expect(await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@edurankai.in' })).toMatchObject({ ok: false });
    expect(await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'nonsense' })).toMatchObject({ ok: false });
    expect(await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'counsel@edurankai.in' })).toMatchObject({ ok: false });
    expect(h.sent).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('refuses when the company mail server is not set up, recording nothing', async () => {
    h.config = { ...h.config, smtpHost: '' };
    const r = await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@example.net' });
    expect(r).toEqual({ ok: false, problem: 'The company mail server is not set up to send, so no code can be sent. Nothing was changed.' });
    h.config = { ...h.config, smtpHost: 'mail.example.test', readError: 'relation "mail_config" is locked' };
    expect((await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@example.net' })).ok).toBe(false);
    expect(h.sent).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('records the code as a salted hash with its limits in the same statement, then sends it to that address alone', async () => {
    h.answer = (q) => (/^INSERT INTO mail_personal_destinations/.test(q.sql) ? [{ user_id: ME }] : []);
    const r = await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: ' Me@Example.NET ' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.note).toContain('me@example.net');
    const insert = has(/^INSERT INTO mail_personal_destinations/)[0];
    expect(insert.sql).toContain('ON CONFLICT (user_id) DO UPDATE SET');
    expect(insert.sql).toContain('WHERE (d.code_sent_at IS NULL OR d.code_sent_at < NOW() -');
    expect(insert.sql).toContain('d.codes_sent_count <');
    expect(insert.params).toContain('me@example.net');
    expect(insert.params).toContain(ME);
    expect(h.mails).toHaveLength(1);
    const mail = h.mails[0];
    expect(mail.to).toBe('me@example.net');
    expect(mail.from).toBe('"EduRankAI Mail" <connect@edurankai.in>');
    expect(mail.logToDb).toBe(false);
    expect(mail.envelopeTo).toBeUndefined();
    const code = /Your code is (\d{6})\./.exec(mail.text)?.[1];
    expect(code).toMatch(/^\d{6}$/);
    // Stored only as a hash of that code, with its salt, bound to this person and address.
    const hash = insert.params.find((p) => typeof p === 'string' && /^[0-9a-f]{64}$/.test(p)) as string;
    const salt = insert.params.find((p) => typeof p === 'string' && /^[0-9a-f]{32}$/.test(p)) as string;
    expect(hash).toBe(codeHash(code as string, salt, ME, 'me@example.net'));
    expect(insert.params).not.toContain(code);
    expect(h.audits).toEqual([{ userId: ME, action: 'mail.copies.code_sent', entity: 'mail_personal_destination', entityId: ME, diff: { to: 'm***@example.net' } }]);
  });

  it('a limit reached sends nothing and says which limit', async () => {
    h.answer = (q) => (/^SELECT d.code_sent_at/.test(q.sql)
      ? [{ code_sent_at: new Date(Date.now() - 10_000).toISOString(), codes_sent_on: '2027-01-01', codes_sent_count: 1 }]
      : []);
    const r = await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@example.net' });
    expect(r).toEqual({ ok: false, problem: 'A code was asked for less than a minute ago. Wait a minute before asking for another.' });
    expect(h.mails).toEqual([]);
  });

  it('a code the mail server refused is taken back, and the refusal is said without any address in it', async () => {
    h.answer = (q) => (/^INSERT INTO mail_personal_destinations/.test(q.sql) ? [{ user_id: ME }] : []);
    h.mailResult = () => ({ ok: false, provider: 'smtp', error: '550 <me@example.net> mailbox unavailable' });
    const r = await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@example.net' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problem).toBe('The code could not be sent. The mail server said: 550 <[address]> mailbox unavailable. Your settings were not changed. Try again in a minute.');
      expect(r.problem).not.toContain('me@example.net');
    }
    const undo = has(/^UPDATE mail_personal_destinations SET pending_address = NULL/);
    expect(undo).toHaveLength(1);
    expect(undo[0].sql).toContain('AND code_hash = $');
    expect(h.audits).toEqual([]);
  });

  it('before the tables exist it says so and sends nothing', async () => {
    h.answer = () => { throw notSetUp(); };
    const r = await startCopyCode({ userId: ME, mailbox: 'me@edurankai.in', address: 'me@example.net' });
    expect(r).toEqual({ ok: false, problem: 'Copies to a personal address are not set up on this site yet, so nothing was changed.' });
    expect(h.mails).toEqual([]);
  });
});

describe('confirming the code', () => {
  const waiting = (over: Record<string, unknown> = {}) => ({
    pending_address: 'me@example.net', code_hash: codeHash('123456', 'salt', ME, 'me@example.net'), code_salt: 'salt', code_tries: 1, live: true, ...over,
  });

  it('the right code confirms the address and turns copies on, guarded on that very code', async () => {
    h.answer = (q) => {
      if (/^UPDATE mail_personal_destinations AS d SET code_tries = d.code_tries \+ 1/.test(q.sql)) return [waiting()];
      if (/^UPDATE mail_personal_destinations AS d SET address = d.pending_address/.test(q.sql)) return [{ address: 'me@example.net' }];
      return [];
    };
    const r = await confirmCopyCode({ userId: ME, code: '123 456' });
    expect(r).toEqual({ ok: true, note: 'Confirmed. Mail that reaches your EduRankAI inbox from now on is sent to me@example.net as well.' });
    const confirm = has(/SET address = d.pending_address/)[0];
    expect(confirm.sql).toContain('WHERE d.user_id = $');
    expect(confirm.sql).toContain('AND d.code_hash = $');
    expect(confirm.sql).toContain('enabled = true');
    expect(confirm.sql).toContain('closed_at = NULL');
    expect(confirm.sql).toContain('enabled_at = CASE WHEN d.enabled AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL THEN d.enabled_at ELSE NOW() END');
    expect(h.audits.map((a) => a.action)).toEqual(['mail.copies.confirmed']);
    expect(JSON.stringify(h.audits)).not.toContain('me@example.net');
  });

  it('a wrong code confirms nothing and says how many tries are left', async () => {
    h.answer = (q) => (/SET code_tries = d.code_tries \+ 1/.test(q.sql) ? [waiting({ code_tries: 2 })] : []);
    expect(await confirmCopyCode({ userId: ME, code: '654321' })).toEqual({ ok: false, problem: 'That is not the code that was sent. 3 tries left.' });
    h.answer = (q) => (/SET code_tries = d.code_tries \+ 1/.test(q.sql) ? [waiting({ code_tries: 4 })] : []);
    expect(await confirmCopyCode({ userId: ME, code: '654321' })).toEqual({ ok: false, problem: 'That is not the code that was sent. 1 try left.' });
    h.answer = (q) => (/SET code_tries = d.code_tries \+ 1/.test(q.sql) ? [waiting({ code_tries: 5 })] : []);
    expect(await confirmCopyCode({ userId: ME, code: '654321' })).toEqual({ ok: false, problem: 'That is not the code that was sent. Ask for a new one.' });
    expect(has(/SET address = d.pending_address/)).toEqual([]);
  });

  it('even the right code is refused once it has expired, or after too many tries', async () => {
    h.answer = (q) => (/SET code_tries = d.code_tries \+ 1/.test(q.sql) ? [waiting({ live: false })] : []);
    expect(await confirmCopyCode({ userId: ME, code: '123456' })).toEqual({ ok: false, problem: 'That code has expired. Ask for a new one.' });
    h.answer = (q) => (/SET code_tries = d.code_tries \+ 1/.test(q.sql) ? [waiting({ code_tries: 6 })] : []);
    expect(await confirmCopyCode({ userId: ME, code: '123456' })).toEqual({ ok: false, problem: 'That code has been tried too many times. Ask for a new one.' });
    expect(has(/SET address = d.pending_address/)).toEqual([]);
  });

  it('nothing typed, or no code waiting, changes nothing', async () => {
    expect(await confirmCopyCode({ userId: ME, code: 'abc' })).toEqual({ ok: false, problem: 'Type the six digits from the message.' });
    expect(h.sent).toEqual([]);
    expect(await confirmCopyCode({ userId: ME, code: '123456' })).toEqual({ ok: false, problem: 'No code is waiting for this account. Ask for a new one.' });
  });
});

describe('turning copies off, on, and forgetting the address', () => {
  it('turning off gives up on the copies still waiting, in the same statement', async () => {
    h.answer = (q) => (/^WITH d AS \( UPDATE mail_personal_destinations SET enabled = false/.test(q.sql) ? [{ user_id: ME }] : []);
    const r = await turnCopiesOff(ME);
    expect(r.ok).toBe(true);
    expect(h.sent).toHaveLength(1);
    const q = h.sent[0].sql;
    expect(q).toContain('given_up AS ( UPDATE mail_personal_copies x SET status = \'skipped\', reason = $');
    expect(q).toContain('EXISTS (SELECT 1 FROM d)');
    expect(q).toContain("x.status = 'retry'");
    expect(h.sent[0].params).toContain('turned-off');
    expect(h.audits.map((a) => a.action)).toEqual(['mail.copies.off']);
  });

  it('turning on needs a confirmed address whose mailbox has not closed, and counts only mail from now', async () => {
    h.answer = () => [];
    expect(await turnCopiesOn(ME)).toEqual({ ok: false, problem: 'Nothing was changed: copies are already on, or there is no confirmed address to turn them on for.' });
    const q = h.sent[0].sql;
    expect(q).toContain('enabled_at = NOW()');
    expect(q).toContain('verified_at IS NOT NULL');
    expect(q).toContain('closed_at IS NULL');
    expect(h.audits).toEqual([]);
  });

  it('forgetting removes the address from the record of copies too, in one statement', async () => {
    h.answer = () => [{ user_id: ME }];
    expect((await forgetCopyAddress(ME)).ok).toBe(true);
    expect(h.sent).toHaveLength(1);
    const q = h.sent[0].sql;
    expect(q).toMatch(/^WITH d AS \( UPDATE mail_personal_destinations SET address = NULL, verified_at = NULL, enabled = false/);
    expect(q).toContain('record AS ( UPDATE mail_personal_copies x SET address = NULL');
    expect(q).toContain("THEN 'turned-off'");
  });

  it('a mode that is not one of the two is refused without a statement', async () => {
    expect(await setCopyMode(ME, 'everything')).toEqual({ ok: false, problem: 'Choose whole copies or notices only.' });
    expect(h.sent).toEqual([]);
  });

  it('a database failure changes nothing and says so', async () => {
    h.answer = () => { throw down(); };
    expect(await turnCopiesOff(ME)).toEqual({ ok: false, problem: 'That could not be saved just now, so nothing was changed. Try again in a moment.' });
    expect(h.audits).toEqual([]);
  });
});

describe('what a person\'s page reads', () => {
  it('before the tables exist, it is not set up, not an error', async () => {
    h.answer = () => { throw notSetUp(); };
    expect(await readMyCopies(ME)).toEqual({ readiness: 'not-set-up', error: null, destination: null, state: 'none', recent: [] });
  });
  it('a failed read is unknown, with the database\'s reason, never "none"', async () => {
    h.answer = () => { throw down(); };
    const r = await readMyCopies(ME);
    expect(r.readiness).toBe('unknown');
    expect(r.error).toBe('connection terminated');
  });
  it('reads only this person\'s rows', async () => {
    await readMyCopies(ME);
    expect(h.sent).toHaveLength(2);
    for (const q of h.sent) {
      expect(q.sql).toMatch(/WHERE [dc]\.user_id = \$1/);
      expect(q.params[0]).toBe(ME);
    }
  });
});

// ---- The sender ------------------------------------------------------------------------------

interface Due {
  copy_id?: string | null; copy_status?: string | null; user_id?: string; message_id?: string; attempts?: number;
  address?: string; mode?: string; user_active?: boolean; folder?: string | null; rfc_message_id?: string | null;
  from_email?: string; from_name?: string; from_user_id?: string | null; subject?: string; direction?: string;
  in_reply_to?: string | null; has_attachments?: boolean; touches_confidential?: boolean;
}
const due = (d: Due = {}) => ({
  copy_id: null, copy_status: null, user_id: ME, message_id: MSG, attempts: 0, address: 'me@example.net', mode: 'full',
  user_email: 'me@example.com', user_role: 'employee', user_active: true, user_department: null,
  user_handle: 'me@edurankai.in', user_mailbox: null, thread_id: 'thread-1', folder: 'inbox',
  rfc_message_id: '<m1@edurankai.in>', from_email: 'writer@example.com', from_name: 'Asha Example', from_user_id: OTHER,
  subject: 'Quarterly plan', direction: 'internal', in_reply_to: null, has_attachments: false, touches_confidential: false,
  ...d,
});

/** A database with `items` due the first time it is asked and nothing after, and the given sent counts. */
function sender(items: any[], opts: { sent24h?: number; perPerson?: { user_id: string; n: number }[]; cap?: number | null; claim?: boolean; outside?: string } = {}) {
  let asked = 0;
  h.answer = (q) => {
    if (/^SELECT s.daily_cap, s.outside_mode/.test(q.sql)) return opts.cap === undefined ? [] : [{ daily_cap: opts.cap, outside_mode: opts.outside || 'full', updated_at: null, last_flush_at: null }];
    if (/^SELECT COUNT\(\*\)::int AS n FROM mail_personal_copies c WHERE c.sent_at >/.test(q.sql)) return [{ n: opts.sent24h || 0 }];
    if (/^SELECT c.user_id, COUNT\(\*\)::int AS n FROM mail_personal_copies c/.test(q.sql)) return opts.perPerson || [];
    if (/^WITH dest AS/.test(q.sql)) { asked++; return asked === 1 ? items : []; }
    if (/^INSERT INTO mail_personal_copies/.test(q.sql)) return opts.claim === false ? [] : [{ id: COPY, attempts: 0 }];
    if (/^UPDATE mail_personal_copies AS c SET status = 'sending'/.test(q.sql)) {
      const it = items.find((i) => i.copy_id) || {};
      return [{ id: it.copy_id, attempts: it.copy_status === 'sending' ? Number(it.attempts) + 1 : Number(it.attempts) }];
    }
    if (/^SELECT m.body_text, m.body_html FROM mail_messages m/.test(q.sql)) return [{ body_text: 'The plan is attached.', body_html: null }];
    if (/^WITH d AS \( UPDATE mail_personal_destinations SET enabled = false, closed_at = NOW\(\)/.test(q.sql)) return [{ user_id: ME }];
    return [];
  };
}

describe('sending the copies that are due', () => {
  it('a whole copy goes to the personal address alone, named for the writer, with the message\'s own id, and is marked sent after', async () => {
    sender([due()]);
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ ran: true, stopped: null, sent: 1, skipped: 0, retrying: 0, failed: 0 });
    expect(h.mails).toHaveLength(1);
    const m = h.mails[0];
    expect(m.envelopeTo).toEqual(['me@example.net']);
    expect(m.to).toBe('me@edurankai.in');
    expect(m.from).toBe('"Asha Example via EduRankAI" <connect@edurankai.in>');
    expect(m.replyTo).toBe('writer@example.com');
    expect(m.messageId).toBe('<m1@edurankai.in>');
    expect(m.subject).toBe('Quarterly plan');
    expect(m.logToDb).toBe(false);
    expect(m.headers['Auto-Submitted']).toBe('auto-generated');
    expect(m.text).toContain('The plan is attached.');
    expect(m.text).toContain('https://www.edurankai.in/portal/employee/mail?folder=inbox&thread=thread-1');
    // Claimed before it was sent, and marked sent only after the mail server accepted it.
    const order = h.sent.map((q) => q.sql);
    const claimAt = order.findIndex((s) => /^INSERT INTO mail_personal_copies/.test(s));
    const sentAt = order.findIndex((s) => /SET status = 'sent'/.test(s));
    expect(claimAt).toBeGreaterThan(-1);
    expect(sentAt).toBeGreaterThan(claimAt);
    expect(order[sentAt]).toContain("AND status = 'sending'");
    expect(h.sent[claimAt].sql).toContain('ON CONFLICT (user_id, message_id) DO NOTHING');
  });

  it('finds only mail that reached the inbox or the archive after copies were turned on, within the window, not copied yet', async () => {
    sender([due()]);
    await sendDueCopies({ budgetMs: 20_000 });
    const find = has(/^WITH dest AS/)[0].sql;
    expect(find).toContain('WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL');
    const fresh = find.slice(find.indexOf('due_new AS'), find.indexOf('SELECT w.copy_id'));
    expect(fresh).toMatch(/WHERE b\.folder IN \('inbox', 'archive'\) AND b\.created_at >= dest\.enabled_at AND b\.created_at > NOW\(\) - \(\$\d+::int \* INTERVAL '1 day'\) AND NOT EXISTS \(SELECT 1 FROM mail_personal_copies c WHERE c\.user_id = b\.user_id AND c\.message_id = b\.message_id\)/);
    // A copy waiting to be tried again goes only while copies have stayed on since it was made.
    const again = find.slice(find.indexOf('due_old AS'), find.indexOf('due_new AS'));
    expect(again).toContain('AND c.created_at >= dest.enabled_at');
  });

  it('a person who chose notices is sent a notice: who wrote and a link, never what it says, recorded as a notice', async () => {
    sender([due({ mode: 'notice' })]);
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.sent).toBe(1);
    const m = h.mails[0];
    expect(m.subject).toBe('New message from Asha Example in your EduRankAI mailbox');
    expect(m.text).toContain('You chose to be told about new mail here without what it says.');
    expect(m.messageId).toMatch(/^<personal-copy\./);
    for (const part of [m.text, m.html]) expect(part).not.toContain('Quarterly plan');
    expect(has(/^SELECT m.body_text/)).toEqual([]);
    expect(has(/SET status = 'sent'/)[0].params).toContain('notice');
  });

  it('the owner\'s setting sends mail from outside as a notice and leaves mail between colleagues a whole copy', async () => {
    sender([
      due({ direction: 'inbound', from_user_id: null }),
      due({ message_id: '55555555-5555-4555-8555-555555555555', direction: 'internal', rfc_message_id: '<m2@edurankai.in>' }),
    ], { cap: 200, outside: 'notice' });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.sent).toBe(2);
    expect(h.mails[0].subject).toBe('New message from Asha Example in your EduRankAI mailbox');
    expect(h.mails[0].text).toContain('Mail from outside EduRankAI is announced here without what it says.');
    expect(h.mails[1].subject).toBe('Quarterly plan');
    expect(h.mails[1].messageId).toBe('<m2@edurankai.in>');
    const marks = has(/SET status = 'sent'/);
    expect(marks[0].params).toContain('notice');
    expect(marks[1].params).toContain('full');
  });

  it('looks again before it ends, and stops when a look finds nothing new', async () => {
    sender([due()]);
    await sendDueCopies({ budgetMs: 20_000 });
    expect(has(/^WITH dest AS/)).toHaveLength(2);
  });

  it('a copy another run claimed first is left to it', async () => {
    sender([due()], { claim: false });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.sent).toBe(0);
    expect(h.mails).toEqual([]);
  });

  it('mail to or from counselling goes as a notice that says nothing, recorded as a notice', async () => {
    sender([due({ touches_confidential: true })]);
    await sendDueCopies({ budgetMs: 20_000 });
    const m = h.mails[0];
    expect(m.subject).toBe('A message is waiting in your EduRankAI mailbox');
    expect(m.from).toBe('"EduRankAI Mail" <connect@edurankai.in>');
    for (const part of [m.subject, m.text, m.html]) {
      for (const secret of ['Quarterly', 'Asha', 'writer@', 'plan']) expect(part).not.toContain(secret);
    }
    expect(m.replyTo).toBe('me@edurankai.in');
    expect(m.envelopeTo).toEqual(['me@example.net']);
    expect(has(/^SELECT m.body_text/)).toEqual([]);
    const mark = has(/SET status = 'sent'/)[0];
    expect(mark.params).toContain('notice');
    // The statement that found it compared the confidential addresses itself.
    expect(has(/^WITH dest AS/)[0].params).toContain(JSON.stringify(['counsel@edurankai.in']));
  });

  it('the confidential comparison and the people left out reach the statement as parameters, never as text', async () => {
    sender([due()], { perPerson: [{ user_id: OTHER, n: PER_PERSON_DAILY_CAP }] });
    await sendDueCopies({ budgetMs: 20_000 });
    const find = has(/^WITH dest AS/)[0];
    expect(find.sql).toContain('d.user_id NOT IN (SELECT t.x::uuid FROM jsonb_array_elements_text($');
    expect(find.params).toContain(JSON.stringify([OTHER]));
    expect(find.sql).not.toContain(OTHER);
    expect(find.sql).not.toContain('counsel@');
  });

  it('a closed mailbox closes its copies and sends nothing; a switched-off one is skipped without closing', async () => {
    sender([due()]);
    h.gate = () => ({ allowed: false, reason: 'no-mailbox', via: null, denial: null });
    let r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect(h.mails).toEqual([]);
    expect(has(/SET status = 'skipped', reason = \$/)[0].params).toContain('mailbox-closed');
    const close = has(/closed_reason = 'mailbox-closed'/);
    expect(close).toHaveLength(1);
    expect(close[0].sql).toContain('given_up AS');
    expect(h.audits.map((a) => [a.action, a.userId])).toEqual([['mail.copies.closed', null]]);

    h.sent.length = 0; h.audits.length = 0;
    sender([due()]);
    h.gate = () => ({ allowed: false, reason: 'suspended', via: null, denial: null });
    r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect(has(/SET status = 'skipped', reason = \$/)[0].params).toContain('mailbox-suspended');
    expect(has(/closed_reason/)).toEqual([]);
  });

  it('an account switched off is closed without asking the gate', async () => {
    sender([due({ user_active: false })]);
    let asked = 0;
    h.gate = () => { asked++; return { allowed: true, reason: 'ok', via: 'employee', denial: null }; };
    await sendDueCopies({ budgetMs: 20_000 });
    expect(asked).toBe(0);
    expect(h.mails).toEqual([]);
    expect(has(/closed_reason = 'mailbox-closed'/)).toHaveLength(1);
  });

  it('a gate that could not be read sends nothing, claims nothing, and leaves the copy waiting', async () => {
    sender([due()]);
    h.gate = () => ({ allowed: false, reason: 'lookup-failed', via: null, denial: null });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ sent: 0, deferred: 1 });
    expect(has(/^INSERT INTO mail_personal_copies/)).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('a message moved out of the inbox first, a copy of ours, the person\'s own message: not sent, with the reason', async () => {
    for (const [d, reason] of [
      [due({ folder: 'trash' }), 'moved'],
      [due({ folder: null }), 'moved'],
      [due({ rfc_message_id: '<personal-copy.x@edurankai.in>' }), 'own-copy'],
      [due({ from_user_id: ME }), 'own-message'],
      [due({ from_email: 'ME@example.net' }), 'own-address'],
      [due({ from_email: 'mailer-daemon@example.com' }), 'mail-system'],
    ] as const) {
      h.sent.length = 0; h.mails.length = 0;
      sender([d]);
      const r = await sendDueCopies({ budgetMs: 20_000 });
      expect(r.skipped, reason).toBe(1);
      expect(h.mails, reason).toEqual([]);
      expect(has(/SET status = 'skipped', reason = \$/)[0].params, reason).toContain(reason);
    }
  });

  it('a refused send is kept with the answer, without addresses, and tried again; two in a row stop the run', async () => {
    sender([due({ message_id: MSG }), due({ message_id: '55555555-5555-4555-8555-555555555555' }), due({ message_id: '66666666-6666-4666-8666-666666666666' })]);
    h.mailResult = () => ({ ok: false, provider: 'smtp', error: '451 <me@example.net> try later' });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: 'failures', sent: 0, retrying: 2 });
    expect(h.mails).toHaveLength(2);
    const marks = has(/^UPDATE mail_personal_copies SET status = \$/);
    expect(marks).toHaveLength(2);
    expect(marks[0].params).toContain('retry');
    expect(marks[0].params).toContain('451 <[address]> try later');
    expect(marks[0].sql).toContain("NOW() + ($");
    expect(marks[0].sql).toContain("AND status = 'sending'");
    expect(JSON.stringify(marks)).not.toContain('me@example.net');
  });

  it('a transport that is not there stops the run at the first refusal', async () => {
    sender([due(), due({ message_id: '55555555-5555-4555-8555-555555555555' })]);
    h.mailResult = () => ({ ok: false, provider: 'none', error: 'No recipient was given, so nothing was sent.' });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: 'failures', retrying: 1 });
    expect(h.mails).toHaveLength(1);
  });

  it('a copy a cut-off run left claimed counts that try; cut off five times, it is given up on, never claimed as delivered', async () => {
    sender([due({ copy_id: COPY, copy_status: 'sending', attempts: 4 })]);
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ failed: 1, sent: 0 });
    expect(h.mails).toEqual([]);
    const reclaim = has(/^UPDATE mail_personal_copies AS c SET status = 'sending'/)[0];
    expect(reclaim.sql).toContain("attempts = CASE WHEN c.status = 'sending' THEN c.attempts + 1 ELSE c.attempts END");
    const mark = has(/^UPDATE mail_personal_copies SET status = \$/)[0];
    expect(mark.params).toContain('failed');
    expect(has(/SET status = 'sent'/)).toEqual([]);
  });

  it('a retry due is sent again with its tries counted', async () => {
    sender([due({ copy_id: COPY, copy_status: 'retry', attempts: 2 })]);
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.sent).toBe(1);
    expect(has(/^INSERT INTO mail_personal_copies/)).toEqual([]);
    expect(has(/^UPDATE mail_personal_copies AS c SET status = 'sending'/)[0].sql)
      .toContain(`c.claimed_at < NOW() - ($`);
  });

  it('the owner\'s daily number reached sends nothing and does not look for work', async () => {
    sender([due()], { cap: 10, sent24h: 10 });
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.stopped).toBe('daily-number');
    expect(has(/^WITH dest AS/)).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('a daily number of 0 stops copies for everyone', async () => {
    sender([due()], { cap: 0 });
    expect((await sendDueCopies({ budgetMs: 20_000 })).stopped).toBe('daily-number');
  });

  it('stops at its time budget before starting another send', async () => {
    sender([due(), due({ message_id: '55555555-5555-4555-8555-555555555555' })]);
    let t = 0;
    const r = await sendDueCopies({ budgetMs: 1000, clock: () => { t += 600; return t; } });
    expect(r.stopped).toBe('time');
    expect(h.mails).toHaveLength(1);
  });

  it('a database failure part way stops the run and says so; the copy stays claimed for a later run', async () => {
    let n = 0;
    sender([due()]);
    const base = h.answer;
    h.answer = (q) => { if (/SET status = 'sent'/.test(q.sql)) { n++; throw down(); } return base(q); };
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(n).toBe(1);
    expect(r).toMatchObject({ stopped: 'failed', error: 'connection terminated', sent: 0 });
  });

  it('with no transport it sends nothing', async () => {
    sender([due()]);
    h.config = { ...h.config, smtpHost: '' };
    expect((await sendDueCopies({ budgetMs: 20_000 })).stopped).toBe('no-transport');
    expect(has(/^WITH dest AS/)).toEqual([]);
  });

  it('asked without the notices switch, it leaves the notices out entirely', async () => {
    sender([due()]);
    const r = await sendDueCopies({ budgetMs: 20_000 });
    expect(r.sent).toBe(1);
    expect(r.notices).toEqual({ ran: false, why: 'not-reached', stopped: null, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null });
    expect(has(/mail_personal_notices|notices_from|notice_dest/)).toEqual([]);
  });
});

describe('one run at a time', () => {
  it('nothing at all while the switch is off, or cannot be read', async () => {
    h.switchState = false;
    expect(await runCopies({ budgetMs: 20_000 })).toMatchObject({ ran: false, stopped: 'switch-off' });
    h.switchState = null;
    expect(await runCopies({ budgetMs: 20_000 })).toMatchObject({ ran: false, stopped: 'switch-unreadable' });
    expect(h.sent).toEqual([]);
    // The switch the owner turns on, by its name in the catalogue, and the same one the pages read.
    expect(await copiesSwitchState()).toBeNull();
    expect(h.switchKeys).toEqual(['mailPersonalCopies', 'mailPersonalCopies', 'mailPersonalCopies']);
  });

  /** The sender's database, with the lease statement and the statement that gives it back answered as given. */
  function leased(items: any[], opts: { taken?: boolean; again?: boolean[]; later?: any[][] } = {}) {
    sender(items);
    const base = h.answer;
    const again = [...(opts.again || [])];
    const later = [...(opts.later || [])];
    let looks = 0;
    h.answer = (q) => {
      if (/^INSERT INTO mail_personal_copy_settings AS s \(id, flush_token/.test(q.sql)) return [{ taken: opts.taken !== false }];
      if (/^UPDATE mail_personal_copy_settings AS s SET flush_lease_until = CASE WHEN s\.flush_again/.test(q.sql)) return [{ again: again.shift() === true }];
      if (/^WITH dest AS/.test(q.sql)) { looks++; return looks === 1 ? items : (later.shift() || []); }
      return base(q);
    };
  }
  const LEASE = /^INSERT INTO mail_personal_copy_settings AS s \(id, flush_token/;
  const GIVE_BACK = /^UPDATE mail_personal_copy_settings AS s SET flush_lease_until = CASE WHEN s\.flush_again/;
  const RELEASE = /^UPDATE mail_personal_copy_settings SET flush_lease_until = NULL WHERE id = 1 AND flush_token = \$/;

  it('takes the lease when it is free, sends, and gives it back in the statement that reads whether a look was asked for', async () => {
    leased([due()]);
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ ran: true, stopped: null, sent: 1 });
    const lease = has(LEASE)[0];
    const free = 's.flush_lease_until IS NULL OR s.flush_lease_until < NOW()';
    expect(lease.sql).toContain('flush_token = CASE WHEN ' + free + ' THEN EXCLUDED.flush_token ELSE s.flush_token END');
    expect(lease.sql).toContain('flush_lease_until = CASE WHEN ' + free + ' THEN EXCLUDED.flush_lease_until ELSE s.flush_lease_until END');
    expect(lease.sql).toContain('flush_again = NOT (' + free + ')');
    expect(lease.sql).toMatch(/RETURNING s\.flush_token = \$\d+::uuid AS taken$/);
    const token = lease.params[0];
    expect(lease.params.filter((p) => p === token)).toHaveLength(2);
    // Given back in one statement that clears the mark, for this run's own token, and nothing after it.
    const back = has(GIVE_BACK);
    expect(back).toHaveLength(1);
    expect(back[0].sql).toContain('flush_again = false WHERE s.id = 1 AND s.flush_token = $');
    expect(back[0].sql).toContain('RETURNING s.flush_lease_until IS NOT NULL AS again');
    expect(back[0].params).toContain(token);
    expect(h.sent[h.sent.length - 1]).toBe(back[0]);
    expect(has(RELEASE)).toEqual([]);
  });

  it('a call that finds the lease taken asks the run holding it to look again, in that statement, and sends nothing itself', async () => {
    leased([due()], { taken: false });
    expect(await runCopies({ budgetMs: 20_000 })).toMatchObject({ ran: false, stopped: 'busy' });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].sql).toMatch(LEASE);
    expect(h.mails).toEqual([]);
    expect(has(GIVE_BACK)).toEqual([]);
    expect(has(RELEASE)).toEqual([]);
  });

  it('asked to look again, the run keeps the lease, looks, sends what arrived, and then gives the lease back', async () => {
    const later = due({ message_id: '55555555-5555-4555-8555-555555555555', rfc_message_id: '<m2@edurankai.in>', subject: 'Later' });
    leased([due()], { again: [true, false], later: [[], [later]] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 2 });
    expect(h.mails.map((m) => m.subject)).toEqual(['Quarterly plan', 'Later']);
    // One look after the first send found nothing; the lease was kept; the next look found the new message.
    expect(has(GIVE_BACK)).toHaveLength(2);
    const order = h.sent.map((q) => (LEASE.test(q.sql) ? 'lease' : GIVE_BACK.test(q.sql) ? 'back' : /^WITH dest AS/.test(q.sql) ? 'look' : ''))
      .filter(Boolean);
    expect(order).toEqual(['lease', 'look', 'look', 'back', 'look', 'look', 'back']);
    expect(has(RELEASE)).toEqual([]);
  });

  it('with too little time left it does not look again: the lease is given back and the rest waits for the next run', async () => {
    leased([due()], { again: [true] });
    let t = 0;
    const r = await runCopies({ budgetMs: 4000, clock: () => { t += 700; return t; } });
    expect(r).toMatchObject({ stopped: null, sent: 1 });
    expect(has(GIVE_BACK)).toEqual([]);
    const release = has(RELEASE);
    expect(release).toHaveLength(1);
    expect(release[0].params[0]).toBe(has(LEASE)[0].params[0]);
  });

  it('a lease that ran out and was taken by another run is not given back by this one', async () => {
    leased([due()]);
    const base = h.answer;
    h.answer = (q) => (GIVE_BACK.test(q.sql) ? [] : base(q));
    expect((await runCopies({ budgetMs: 20_000 })).sent).toBe(1);
    expect(has(GIVE_BACK)).toHaveLength(1);
    expect(has(RELEASE)).toEqual([]);
  });

  it('a database failure giving the lease back keeps what was sent, and the lease is given back plainly', async () => {
    leased([due()]);
    const base = h.answer;
    h.answer = (q) => { if (GIVE_BACK.test(q.sql)) throw down(); return base(q); };
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 1 });
    expect(has(RELEASE)).toHaveLength(1);
  });

  it('before the tables exist it is not set up', async () => {
    h.answer = () => { throw notSetUp(); };
    expect(await runCopies({ budgetMs: 20_000 })).toMatchObject({ ran: false, stopped: 'not-set-up' });
  });
});

describe('notices in the same run (src/lib/mail-notices.ts)', () => {
  const LEASE = /^INSERT INTO mail_personal_copy_settings AS s \(id, flush_token/;
  const GIVE_BACK = /^UPDATE mail_personal_copy_settings AS s SET flush_lease_until = CASE WHEN s\.flush_again/;
  const NOTICE_COUNT = /^SELECT c\.user_id, COUNT\(\*\)::int AS n FROM mail_personal_notices c/;
  const START = /^WITH s AS \( UPDATE mail_personal_copy_settings SET notices_from = COALESCE/;
  const OFF = /^WITH s AS \( UPDATE mail_personal_copy_settings SET notices_from = NULL/;
  const NOTICE_LOOK = /^WITH notice_dest AS/;
  const NOTICE_ROW = '99999999-9999-4999-8999-999999999999';
  const notice = (d: Record<string, unknown> = {}) => ({
    notice_id: null, notice_status: null, user_id: ME, notification_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', attempts: 0,
    address: 'me@example.net', mode: 'full', user_email: 'me@example.com', user_role: 'employee', user_active: true,
    user_department: null, user_handle: 'me@edurankai.in', user_mailbox: null,
    title: 'Daily report reviewed', body: 'Your report was reviewed.', type: 'daily_report_reviewed',
    action_url: '/portal/employee/reports', notified_at: '2027-01-02T04:05:00Z',
    ...d,
  });

  /** The sender's database with a lease, and notices due the first time they are looked for. */
  function both(mail: any[], notices: any[], opts: {
    again?: boolean[]; laterMail?: any[][]; laterNotices?: any[][]; noticeCounts?: any[] | Error; start?: any[] | Error;
    cap?: number; sent24h?: number; perPerson?: { user_id: string; n: number }[];
  } = {}) {
    sender(mail, { cap: opts.cap, sent24h: opts.sent24h, perPerson: opts.perPerson });
    const base = h.answer;
    const again = [...(opts.again || [])];
    const laterMail = [...(opts.laterMail || [])];
    const laterNotices = [...(opts.laterNotices || [])];
    let mailLooks = 0;
    let noticeLooks = 0;
    h.answer = (q) => {
      if (LEASE.test(q.sql)) return [{ taken: true }];
      if (GIVE_BACK.test(q.sql)) return [{ again: again.shift() === true }];
      if (/^WITH dest AS/.test(q.sql)) { mailLooks++; return mailLooks === 1 ? mail : (laterMail.shift() || []); }
      if (NOTICE_COUNT.test(q.sql)) { if (opts.noticeCounts instanceof Error) throw opts.noticeCounts; return opts.noticeCounts || []; }
      if (START.test(q.sql)) { if (opts.start instanceof Error) throw opts.start; return opts.start || [{ settings: 1, given_up: 0 }]; }
      if (NOTICE_LOOK.test(q.sql)) { noticeLooks++; return noticeLooks === 1 ? notices : (laterNotices.shift() || []); }
      if (/^INSERT INTO mail_personal_notices/.test(q.sql)) return [{ id: NOTICE_ROW, attempts: 0 }];
      return base(q);
    };
  }
  const kinds = () => h.sent.map((q) => (LEASE.test(q.sql) ? 'lease' : GIVE_BACK.test(q.sql) ? 'back' : /^WITH dest AS/.test(q.sql) ? 'look'
    : NOTICE_COUNT.test(q.sql) ? 'count' : START.test(q.sql) ? 'start' : OFF.test(q.sql) ? 'off' : NOTICE_LOOK.test(q.sql) ? 'notices' : ''))
    .filter(Boolean);

  it('with both switches on, the mail goes first, then the notices, under one lease, and the counts cover both', async () => {
    h.noticesSwitch = true;
    both([due()], [notice()]);
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ ran: true, stopped: null, sent: 2, skipped: 0 });
    expect(r.notices).toMatchObject({ ran: true, why: null, stopped: null, sent: 1, error: null });
    expect(h.mails.map((m) => m.subject)).toEqual(['Quarterly plan', 'Daily report reviewed']);
    expect(h.mails[1].from).toBe('"EduRankAI Notices" <connect@edurankai.in>');
    expect(h.mails[1].envelopeTo).toEqual(['me@example.net']);
    expect(kinds()).toEqual(['lease', 'count', 'look', 'look', 'start', 'notices', 'notices', 'back']);
    // The notices switch is read once the lease is this run's, by its name in the catalogue.
    expect(h.switchKeys).toEqual(['mailPersonalCopies', 'mailPersonalNotices']);
  });

  it('asked to look again, it looks for mail and then for notices once more, and begins its notices once', async () => {
    h.noticesSwitch = true;
    const later = notice({ notification_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Later notice' });
    both([due()], [notice()], { again: [true, false], laterNotices: [[], [later]] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 3, notices: { sent: 2 } });
    expect(h.mails.map((m) => m.subject)).toEqual(['Quarterly plan', 'Daily report reviewed', 'Later notice']);
    expect(kinds()).toEqual(['lease', 'count', 'look', 'look', 'start', 'notices', 'notices', 'back', 'look', 'notices', 'notices', 'back']);
  });

  it('with the notices switch off, from when is forgotten before the mail, and no notice is looked for', async () => {
    both([due()], [notice()]);
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 1, notices: { ran: false, why: 'switch-off', sent: 0 } });
    expect(kinds()).toEqual(['lease', 'count', 'off', 'look', 'look', 'back']);
    expect(h.mails).toHaveLength(1);
  });

  it('with the notices switch unreadable, no notice goes and from when is left as it was', async () => {
    h.noticesSwitch = null;
    both([due()], [notice()]);
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 1, notices: { ran: false, why: 'switch-unreadable' } });
    expect(kinds()).toEqual(['lease', 'count', 'look', 'look', 'back']);
  });

  it('notices sent count against the owner\'s daily number, whatever their switch says now', async () => {
    both([due()], [], { cap: 10, sent24h: 4, noticeCounts: [{ user_id: OTHER, n: 6 }] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r.stopped).toBe('daily-number');
    expect(has(/^WITH dest AS/)).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('and against each person\'s, copies and notices together', async () => {
    both([due()], [], { perPerson: [{ user_id: ME, n: PER_PERSON_DAILY_CAP - 20 }], noticeCounts: [{ user_id: ME, n: 20 }] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(has(/^WITH dest AS/)[0].params).toContain(JSON.stringify([ME]));
    expect(r).toMatchObject({ sent: 0, deferred: 1 });
    expect(h.mails).toEqual([]);
  });

  it('when the notices sent cannot be counted, nothing is sent: the daily numbers could not be kept', async () => {
    both([due()], [], { noticeCounts: down() });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ ran: false, stopped: 'failed', error: 'connection terminated', notices: { why: 'failed', error: 'connection terminated' } });
    expect(has(/^WITH dest AS/)).toEqual([]);
    expect(h.mails).toEqual([]);
  });

  it('before the record of notices exists, the copies go on as before and the notices say they are not set up', async () => {
    h.noticesSwitch = true;
    both([due()], [notice()], { noticeCounts: notSetUp() });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 1, notices: { ran: false, why: 'not-set-up' } });
    expect(kinds()).toEqual(['lease', 'count', 'look', 'look', 'back']);
  });

  it('notices that cannot begin are reported as such, and the mail is sent all the same', async () => {
    h.noticesSwitch = true;
    both([due()], [notice()], { start: [{ settings: 0, given_up: 0 }] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 1, notices: { ran: false, why: 'failed', error: 'the copies settings row is missing' } });
    expect(has(NOTICE_LOOK)).toEqual([]);
  });

  it('once notices have used their half of the daily number they wait, and the mail goes on', async () => {
    h.noticesSwitch = true;
    const later = due({ message_id: '55555555-5555-4555-8555-555555555555', rfc_message_id: '<m2@edurankai.in>', subject: 'Later' });
    both([due()], [notice()], { cap: 10, noticeCounts: [{ user_id: OTHER, n: 5 }], again: [true, false], laterMail: [[], [later]] });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: null, sent: 2, notices: { ran: true, stopped: 'notice-share', sent: 0 } });
    expect(h.mails.map((m) => m.subject)).toEqual(['Quarterly plan', 'Later']);
    expect(kinds()).toEqual(['lease', 'count', 'look', 'look', 'start', 'back', 'look', 'look', 'back']);
  });

  it('a run that stops in the mail never reaches the notices, and says so', async () => {
    h.noticesSwitch = true;
    both([due(), due({ message_id: '55555555-5555-4555-8555-555555555555' })], [notice()]);
    h.mailResult = () => ({ ok: false, provider: 'none', error: 'No recipient was given, so nothing was sent.' });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: 'failures', notices: { ran: false, why: 'not-reached' } });
    expect(has(START)).toEqual([]);
    expect(has(NOTICE_LOOK)).toEqual([]);
  });

  it('a run the notices stop is stopped, and the notices say why', async () => {
    h.noticesSwitch = true;
    both([due()], [notice(), notice({ notification_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })]);
    let sends = 0;
    h.mailResult = () => (++sends === 1 ? { ok: true, provider: 'smtp', id: 'x' } : { ok: false, provider: 'none', error: 'gone' });
    const r = await runCopies({ budgetMs: 20_000 });
    expect(r).toMatchObject({ stopped: 'failures', sent: 1, retrying: 1, notices: { ran: true, stopped: 'failures', retrying: 1 } });
  });
});

describe('the owner\'s settings and log', () => {
  it('a setting is audited before it is written, and not written when the audit cannot be', async () => {
    h.auditOk = false;
    expect(await saveCopySettings({ actorId: ME, dailyCap: '150', outsideMode: 'notice' }))
      .toEqual({ ok: false, problem: 'The change could not be written to the audit log, so nothing was changed.' });
    expect(h.sent).toEqual([]);
    h.auditOk = true;
    expect((await saveCopySettings({ actorId: ME, dailyCap: '150', outsideMode: 'notice' })).ok).toBe(true);
    expect(h.audits[h.audits.length - 1]).toMatchObject({ action: 'mail.copies.settings', diff: { dailyCap: 150, outsideMode: 'notice' } });
    expect(h.sent[0].params).toEqual(expect.arrayContaining([150, 'notice', ME]));
  });

  it('a number out of range, or an unknown mode, is refused before anything is written', async () => {
    expect((await saveCopySettings({ actorId: ME, dailyCap: '9999', outsideMode: 'full' })).ok).toBe(false);
    expect((await saveCopySettings({ actorId: ME, dailyCap: '10', outsideMode: 'everything' })).ok).toBe(false);
    expect(h.sent).toEqual([]);
    expect(h.audits).toEqual([]);
  });

  it('the list shows each address mostly hidden, the one waiting for its code too, and counts waiting mail as the sender finds it', async () => {
    h.answer = (q) => {
      if (/^SELECT u.name, d.address/.test(q.sql)) {
        return [
          { name: 'Asha Example', address: 'asha.home@example.net', enabled: true, verified_at: '2027-01-01T04:30:00Z', closed_at: null, mode: 'notice', pending_address: null, last_sent_at: null, failed: 0 },
          { name: null, address: null, enabled: false, verified_at: null, closed_at: null, mode: 'full', pending_address: 'ravi.home@example.net', last_sent_at: null, failed: '2' },
        ];
      }
      return [];
    };
    const o = await readCopyOverview();
    expect(o.readiness).toBe('ready');
    expect(o.list.map((l) => [l.name, l.address, l.state, l.mode, l.failed])).toEqual([
      ['Asha Example', maskAddress('asha.home@example.net'), 'on', 'notice', 0],
      ['Unnamed', maskAddress('ravi.home@example.net'), 'pending', 'full', 2],
    ]);
    expect(JSON.stringify(o)).not.toMatch(/asha\.home|ravi\.home/);
    const waiting = has(/^SELECT COUNT\(\*\)::int AS n FROM \( SELECT 1 FROM mail_personal_destinations d JOIN mail_box b/)[0].sql;
    expect(waiting).toContain("AND b.folder IN ('inbox', 'archive') AND b.created_at >= d.enabled_at");
  });

  it('the saved setting is said back in words, 0 and 1 included', async () => {
    expect(await saveCopySettings({ actorId: ME, dailyCap: '150', outsideMode: 'notice' }))
      .toEqual({ ok: true, note: 'Saved: at most 150 copies in any 24 hours, and mail from outside goes as a notice.' });
    expect(await saveCopySettings({ actorId: ME, dailyCap: '1', outsideMode: 'full' }))
      .toEqual({ ok: true, note: 'Saved: at most 1 copy in any 24 hours, and mail from outside goes as a whole copy.' });
    expect(await saveCopySettings({ actorId: ME, dailyCap: '0', outsideMode: 'full' }))
      .toEqual({ ok: true, note: 'Saved: the daily number is 0, so no copies are sent to anyone until it is raised. Mail from outside will go as a whole copy.' });
  });

  it('the log pages by time and id, reads no address, and ignores a cursor it cannot read', async () => {
    await readCopyLog('2027-01-01T04:30:00.123456Z~' + COPY);
    let q = h.sent[0];
    expect(q.sql).toContain('(c.created_at, c.id) < ($1::timestamptz, $2::uuid)');
    expect(q.params.slice(0, 2)).toEqual(['2027-01-01T04:30:00.123456Z', COPY]);
    expect(q.sql).not.toMatch(/c\.address/);
    h.sent.length = 0;
    await readCopyLog('garbage; DROP TABLE users');
    q = h.sent[0];
    expect(q.sql).toContain('WHERE TRUE');
    expect(q.params.join(' ')).not.toContain('DROP');
  });
});

describe('saying there is no personal address', () => {
  const NONE = /^INSERT INTO mail_personal_destinations AS d \(user_id, none_declared_at, updated_at\)/;

  it('is recorded in one statement that also cancels a code waiting, and only while no address is on record', async () => {
    h.answer = (q) => (NONE.test(q.sql) ? [{ user_id: ME }] : []);
    expect(await declareNoPersonalAddress(ME)).toEqual({
      ok: true,
      note: 'Noted: you have no personal email address, so you will not be asked for one when you sign in. If you have one later, give it here.',
    });
    expect(h.sent).toHaveLength(1);
    const q = h.sent[0];
    expect(q.sql).toContain('VALUES ($1::uuid, NOW(), NOW()) ON CONFLICT (user_id) DO UPDATE SET none_declared_at = NOW(), pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, code_tries = 0, updated_at = NOW() WHERE d.address IS NULL RETURNING d.user_id');
    expect(q.params).toEqual([ME]);
    expect(h.audits).toEqual([{ userId: ME, action: 'mail.copies.none_declared', entity: 'mail_personal_destination', entityId: ME, diff: {} }]);
  });

  it('with an address on record it changes nothing and says why; unset-up and failed writes say so', async () => {
    h.answer = () => [];
    expect(await declareNoPersonalAddress(ME)).toEqual({ ok: false, problem: 'Nothing was changed: an address is on record here. Forget it first if you have no personal email address.' });
    h.answer = () => { throw Object.assign(new Error('insert failed'), { cause: { code: '42703', message: 'column "none_declared_at" does not exist' } }); };
    expect(await declareNoPersonalAddress(ME)).toEqual({ ok: false, problem: 'Copies to a personal address are not set up on this site yet, so nothing was changed.' });
    h.answer = () => { throw down(); };
    expect(await declareNoPersonalAddress(ME)).toEqual({ ok: false, problem: 'That could not be saved just now, so nothing was changed. Try again in a moment.' });
    expect(h.audits).toEqual([]);
  });

  it('confirming an address ends it, in its own statement after the confirmation, which a missing column does not undo', async () => {
    const waiting = { pending_address: 'me@example.net', code_hash: codeHash('123456', 'salt', ME, 'me@example.net'), code_salt: 'salt', code_tries: 1, live: true };
    const CLEAR = /^UPDATE mail_personal_destinations SET none_declared_at = NULL WHERE user_id = \$1::uuid AND none_declared_at IS NOT NULL$/;
    for (const clearing of ['works', 'no-column', 'fails']) {
      h.sent.length = 0;
      h.audits.length = 0;
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      h.answer = (q) => {
        if (/SET code_tries = d.code_tries \+ 1/.test(q.sql)) return [waiting];
        if (/SET address = d.pending_address/.test(q.sql)) return [{ address: 'me@example.net' }];
        if (CLEAR.test(q.sql)) {
          if (clearing === 'no-column') throw Object.assign(new Error('update failed'), { cause: { code: '42703', message: 'column "none_declared_at" does not exist' } });
          if (clearing === 'fails') throw down();
        }
        return [];
      };
      const r = await confirmCopyCode({ userId: ME, code: '123456' });
      expect(r.ok, clearing).toBe(true);
      const at = h.sent.findIndex((q) => CLEAR.test(q.sql));
      expect(at, clearing).toBeGreaterThan(h.sent.findIndex((q) => /SET address = d.pending_address/.test(q.sql)));
      expect(h.sent[at].params, clearing).toEqual([ME]);
      expect(h.audits.map((a) => a.action), clearing).toEqual(['mail.copies.confirmed']);
      // Logged when it failed for a reason other than the column not being there yet.
      expect(logged.mock.calls.some((c) => String(c[0]).includes('confirmCopyCode none')), clearing).toBe(clearing === 'fails');
      logged.mockRestore();
    }
  });

  it('the person\'s page reads when it was said, and before the column exists reads the row as before', async () => {
    h.answer = (q) => (/^SELECT d.address, d.verified_at/.test(q.sql) ? [{ address: null, verified_at: null, mode: 'full', enabled: false, none_declared_at: '2027-01-01T04:30:00Z' }] : []);
    let r = await readMyCopies(ME);
    expect(r.readiness).toBe('ready');
    expect(r.destination?.noneDeclaredAt).toBe('2027-01-01T04:30:00.000Z');
    expect(h.sent[0].sql).toContain('d.closed_at, d.closed_reason, d.none_declared_at FROM mail_personal_destinations d');

    h.sent.length = 0;
    h.answer = (q) => {
      if (/d\.none_declared_at/.test(q.sql)) throw Object.assign(new Error('select failed'), { cause: { code: '42703', message: 'column d.none_declared_at does not exist' } });
      if (/^SELECT d.address, d.verified_at/.test(q.sql)) return [{ address: 'me@example.net', verified_at: '2027-01-01T04:30:00Z', mode: 'full', enabled: true }];
      return [];
    };
    r = await readMyCopies(ME);
    expect(r.readiness).toBe('ready');
    expect(r.destination?.address).toBe('me@example.net');
    expect(r.destination?.noneDeclaredAt).toBeNull();
    expect(h.sent.map((q) => /none_declared_at/.test(q.sql))).toEqual([true, false, false]);
    for (const q of h.sent) expect(q.params[0]).toBe(ME);

    // Any other failure is not retried: it is unknown, as before.
    h.sent.length = 0;
    h.answer = () => { throw down(); };
    expect((await readMyCopies(ME)).readiness).toBe('unknown');
    expect(h.sent).toHaveLength(1);
  });

  it('the owner\'s page counts who said so, never who, and says when the column is not there yet', async () => {
    const COUNT = /^SELECT COUNT\(\*\)::int AS n FROM mail_personal_destinations d WHERE d.none_declared_at IS NOT NULL AND d.address IS NULL AND d.pending_address IS NULL$/;
    h.answer = (q) => (COUNT.test(q.sql) ? [{ n: 3 }] : []);
    let o = await readCopyOverview();
    expect(o.people.none).toBe(3);
    expect(o.askReadiness).toBe('ready');
    expect(has(COUNT)).toHaveLength(1);

    h.answer = (q) => { if (COUNT.test(q.sql)) throw Object.assign(new Error('x'), { cause: { code: '42703', message: 'column d.none_declared_at does not exist' } }); return []; };
    o = await readCopyOverview();
    expect(o.readiness).toBe('ready');
    expect(o.people.none).toBeNull();
    expect(o.askReadiness).toBe('not-set-up');

    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.answer = (q) => { if (COUNT.test(q.sql)) throw down(); return []; };
    o = await readCopyOverview();
    expect(o.readiness).toBe('ready');
    expect(o.people.none).toBeNull();
    expect(o.askReadiness).toBe('unknown');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();

    // Before the tables exist, neither works.
    h.answer = () => { throw notSetUp(); };
    o = await readCopyOverview();
    expect(o.readiness).toBe('not-set-up');
    expect(o.askReadiness).toBe('not-set-up');
  });

  it('the asking switch is read by its name in the catalogue', async () => {
    h.switchState = null;
    expect(await askSwitchState()).toBeNull();
    expect(h.switchKeys).toEqual(['mailPersonalAddressAsk']);
  });
});

describe('the address offered in the form', () => {
  it('is the sign-in address when it could take copies, and nothing when it is a company or confidential one', () => {
    expect(suggestedCopyAddress(' Asha.Home@Example.NET ')).toBe('asha.home@example.net');
    expect(suggestedCopyAddress('asha@edurankai.in')).toBe('');
    expect(suggestedCopyAddress('asha@mail.edurankai.in')).toBe('');
    expect(suggestedCopyAddress('counsel@edurankai.in')).toBe('');
    expect(suggestedCopyAddress('not an address')).toBe('');
    expect(suggestedCopyAddress(null)).toBe('');
    expect(suggestedCopyAddress(undefined)).toBe('');
  });
});

describe('what is never done', () => {
  it('no personal mailbox is read, no password is held, and every send is from the company address and kept out of the mail log', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'mail-copies.ts'), 'utf8');
    expect(src).not.toMatch(/mail-imap|imapflow|pollImap|smtp_pass|smtpPass|password/i);
    const calls = src.split('sendExternal({').slice(1).map((c) => c.slice(0, c.indexOf('});')));
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c).toMatch(/from: [^\n]*outboundFrom\(/);
      expect(c).toContain('logToDb: false');
    }
    // The copy itself: the personal address is the envelope and nothing else.
    expect(calls[1]).toContain('envelopeTo: [it.address]');
    expect(COPY_LEASE_MINUTES).toBe(10);
    expect(CODE_TTL_MINUTES).toBe(30);
  });
});

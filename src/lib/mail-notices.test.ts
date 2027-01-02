// src/lib/mail-notices.test.ts — the engine of notices to personal addresses, run against a recording stand-in for
// the database: which statements it sends, what it hands the mail server, what it refuses to do, and where it
// stops. How it shares one run with the copies is in src/lib/mail-copies.test.ts. The SQL itself was run against a
// real Postgres (PGlite) before this merged; this file pins the behaviour.
//
// NO DATABASE AND NO MAIL. `@/lib/db` and the transport are replaced below. Every address and name is invented.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const h = vi.hoisted(() => ({
  sent: [] as { sql: string; params: unknown[] }[],
  answer: (_q: { sql: string; params: unknown[] }): any => [],
  switchState: true as boolean | null,
  switchKeys: [] as string[],
  mails: [] as any[],
  mailResult: (_m: any): any => ({ ok: true, provider: 'smtp', id: 'x' }),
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
vi.mock('@/lib/feature-flags', () => ({ featureSwitchState: async (key: string) => { h.switchKeys.push(key); return h.switchState; } }));
vi.mock('@/lib/mail', () => ({ MAIL_DOMAIN: 'edurankai.in' }));
vi.mock('@/lib/mail-transport', () => ({ sendExternal: async (m: any) => { h.mails.push(m); return h.mailResult(m); } }));
vi.mock('@/lib/public-origin', () => ({ publicUrl: (p: string) => 'https://www.edurankai.in' + p }));

import {
  noticeSentCounts, noticesSwitchState, noticesSwitchedOff, noticeTallyOf, readMyNotices, readNoticeLog,
  readNoticeOverview, sendDueNotices, startNotices,
  type Gate, type RunTally, type SharedRun,
} from './mail-notices';
import { NEVER_SENT_TYPES, NOTICE_PER_PERSON_DAILY_CAP } from './mail-notices-rule';
import { COPY_LEASE_MINUTES, CUT_OFF_ERROR, PER_PERSON_DAILY_CAP, RUN_MAX_COPIES } from './mail-copies-rule';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const N1 = '33333333-3333-4333-8333-333333333333';
const N2 = '55555555-5555-4555-8555-555555555555';
const N3 = '66666666-6666-4666-8666-666666666666';
const NOTICE = '44444444-4444-4444-8444-444444444444';
const notSetUp = (code = '42P01') => Object.assign(new Error('select failed'), { cause: { code, message: 'relation "mail_personal_notices" does not exist' } });
const down = () => Object.assign(new Error('update failed'), { cause: { code: '08006', message: 'connection terminated' } });
const has = (re: RegExp) => h.sent.filter((q) => re.test(q.sql));
const LOOK = /^WITH notice_dest AS/;
const CLAIM = /^INSERT INTO mail_personal_notices/;
const RECLAIM = /^UPDATE mail_personal_notices AS c SET status = 'sending'/;
const MARK = /^UPDATE mail_personal_notices SET status = \$/;
const SKIP = /^UPDATE mail_personal_notices SET status = 'skipped', reason = \$/;
const SENT = /^UPDATE mail_personal_notices SET status = 'sent'/;

beforeEach(() => {
  h.sent.length = 0;
  h.mails.length = 0;
  h.answer = () => [];
  h.switchState = true;
  h.switchKeys.length = 0;
  h.mailResult = () => ({ ok: true, provider: 'smtp', id: 'x' });
});

const due = (d: Record<string, unknown> = {}) => ({
  notice_id: null, notice_status: null, user_id: ME, notification_id: N1, attempts: 0, address: 'me@example.net', mode: 'full',
  user_email: 'me@example.com', user_role: 'employee', user_active: true, user_department: null,
  user_handle: 'me@edurankai.in', user_mailbox: null,
  title: 'New application for Data Analyst', body: 'Asha Example applied.', type: 'new_application',
  action_url: '/admin/applications/7', notified_at: '2027-01-02T04:05:00Z',
  ...d,
});

/** A database with `items` due the first time the notices are looked for and nothing after. */
function world(items: any[], opts: { claim?: boolean; looks?: any[][] } = {}) {
  let asked = 0;
  const later = [...(opts.looks || [])];
  h.answer = (q) => {
    if (LOOK.test(q.sql)) { asked++; return asked === 1 ? items : (later.shift() || []); }
    if (CLAIM.test(q.sql)) return opts.claim === false ? [] : [{ id: NOTICE, attempts: 0 }];
    if (RECLAIM.test(q.sql)) {
      const it: any = items.find((i) => i.notice_id) || {};
      return [{ id: it.notice_id, attempts: it.notice_status === 'sending' ? Number(it.attempts) + 1 : Number(it.attempts) }];
    }
    return [];
  };
}

const closed: string[] = [];
function runWith(p: Partial<SharedRun> = {}): SharedRun {
  closed.length = 0;
  return {
    started: 0, clock: () => 0, budgetMs: 20_000, sender: 'connect@edurankai.in',
    room: 100, noticeRoom: 50, sentTo: new Map(), noticesTo: new Map(), skipPeople: new Set(), gates: new Map(),
    attempted: 0, claims: 0, failuresInARow: 0, noticesSeen: new Set(),
    gate: async (): Promise<Gate> => 'open',
    close: async (uid: string) => { closed.push(uid); },
    mailboxOf: () => 'me@edurankai.in',
    ...p,
  };
}
const tally = (): RunTally => ({ sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0 });

describe('sending the notices that are due', () => {
  it('a whole notice goes to the personal address alone, under the notices name, with its own id, and is marked sent after', async () => {
    world([due()]);
    const run = runWith();
    const total = tally();
    const mine = tally();
    expect(await sendDueNotices(run, total, mine)).toEqual({ stopped: null, error: null });
    expect(total).toEqual({ sent: 1, skipped: 0, retrying: 0, failed: 0, deferred: 0 });
    expect(mine).toEqual(total);
    expect(h.mails).toHaveLength(1);
    const m = h.mails[0];
    expect(m.envelopeTo).toEqual(['me@example.net']);
    expect(m.to).toBe('me@edurankai.in');
    expect(m.from).toBe('"EduRankAI Notices" <connect@edurankai.in>');
    expect(m.replyTo).toBe('me@edurankai.in');
    expect(m.messageId).toBe('<personal-copy.notice.' + NOTICE + '@edurankai.in>');
    expect(m.subject).toBe('New application for Data Analyst');
    expect(m.logToDb).toBe(false);
    expect(m.headers['Auto-Submitted']).toBe('auto-generated');
    expect(m.text).toContain('Asha Example applied.');
    expect(m.text).toContain('Open it in EduRankAI: https://www.edurankai.in/admin/applications/7');
    // Claimed before it was sent, and marked sent, as a whole notice, only after the mail server accepted it.
    const order = h.sent.map((q) => q.sql);
    const claimAt = order.findIndex((s) => CLAIM.test(s));
    const sentAt = order.findIndex((s) => SENT.test(s));
    expect(claimAt).toBeGreaterThan(-1);
    expect(sentAt).toBeGreaterThan(claimAt);
    expect(h.sent[claimAt].sql).toContain('ON CONFLICT (notification_id) DO NOTHING');
    expect(h.sent[claimAt].params).toEqual([ME, N1]);
    expect(h.sent[sentAt].params).toContain('full');
    expect(h.sent[sentAt].sql).toContain("AND status = 'sending'");
    // The try that went is counted, so a notice marked sent says how many tries it took.
    expect(h.sent[sentAt].sql).toMatch(/SET status = 'sent', kind = \$\d+, attempts = attempts \+ 1, sent_at = NOW\(\), error = NULL/);
    // What the run shares with the copies moves with it.
    expect(run).toMatchObject({ room: 99, noticeRoom: 49, attempted: 1, claims: 1, failuresInARow: 0 });
    expect(run.sentTo.get(ME)).toBe(1);
    expect(run.noticesTo.get(ME)).toBe(1);
  });

  it('keeps nothing of a notice: no title, text or address reaches the record', async () => {
    world([due()]);
    await sendDueNotices(runWith(), tally(), tally());
    const record = h.sent.filter((q) => !LOOK.test(q.sql));
    const said = JSON.stringify(record);
    for (const leak of ['New application', 'Asha Example', 'me@example.net', '/admin/applications']) expect(said, leak).not.toContain(leak);
  });

  it('looks only at people whose copies are on, from the later of when theirs began and when notices began, within the window, not sent yet', async () => {
    world([due()], { });
    const run = runWith({ skipPeople: new Set([OTHER]) });
    await sendDueNotices(run, tally(), tally());
    const find = has(LOOK)[0];
    const s = find.sql;
    expect(s).toContain('JOIN mail_personal_copy_settings s ON s.id = 1 AND s.notices_from IS NOT NULL');
    expect(s).toContain('GREATEST(d.enabled_at, s.notices_from) AS since');
    expect(s).toContain('WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL');
    expect(s).toContain('d.user_id NOT IN (SELECT t.x::uuid FROM jsonb_array_elements_text($');
    const fresh = s.slice(s.indexOf('due_new AS'), s.indexOf('SELECT w.notice_id'));
    expect(fresh).toMatch(/WHERE n\.created_at >= notice_dest\.since AND n\.created_at > NOW\(\) - \(\$\d+::int \* INTERVAL '1 hour'\) AND lower\(coalesce\(n\.type, ''\)\) NOT IN \(SELECT jsonb_array_elements_text\(\$\d+::jsonb\)\) AND NOT EXISTS \(SELECT 1 FROM mail_personal_notices c WHERE c\.notification_id = n\.id\)/);
    const again = s.slice(s.indexOf('due_old AS'), s.indexOf('due_new AS'));
    expect(again).toContain('AND c.created_at >= notice_dest.since');
    expect(again).toContain("c.claimed_at < NOW() - ($");
    // A notice to be tried again only once its time has come, so one not due yet never takes a place in the look.
    expect(again).toContain("WHERE ((c.status = 'retry' AND c.next_attempt_at <= NOW()) OR (c.status = 'sending' AND c.claimed_at < NOW() - ($");
    // The kinds never sent and the people left out reach it as parameters, never as text.
    expect(find.params).toContain(JSON.stringify([...NEVER_SENT_TYPES]));
    expect(find.params).toContain(JSON.stringify([OTHER]));
    expect(find.params).toContain(COPY_LEASE_MINUTES);
    expect(s).not.toContain(OTHER);
    expect(s).not.toContain('inbound_mail');
    // Only the columns every notifications table has had since it was first made.
    const named = new Set([...s.matchAll(/\bn\.(\w+)/g)].map((m) => m[1]));
    for (const c of named) expect(['id', 'user_id', 'title', 'body', 'type', 'action_url', 'created_at'], c).toContain(c);
  });

  it('a kind kept in EduRankAI goes only as word that a notice is waiting, recorded as a notice', async () => {
    world([due({ type: 'message', title: 'Your counselling reply', body: 'Dr Example wrote back.', action_url: '/portal/wellness/consult/3' })]);
    const mine = tally();
    await sendDueNotices(runWith(), tally(), mine);
    expect(mine.sent).toBe(1);
    const m = h.mails[0];
    expect(m.subject).toBe('A notice is waiting for you in EduRankAI');
    for (const part of [m.subject, m.text, m.html]) {
      for (const leak of ['counselling', 'Dr Example', 'wellness', 'consult']) expect(part, leak).not.toContain(leak);
    }
    expect(m.text).toContain('Sign in to read it: https://www.edurankai.in/portal/notifications');
    expect(has(SENT)[0].params).toContain('notice');
  });

  it('a person who chose notices only gets a routine notice as word that one is waiting', async () => {
    world([due({ mode: 'notice' })]);
    await sendDueNotices(runWith(), tally(), tally());
    const m = h.mails[0];
    expect(m.subject).toBe('A notice is waiting for you in EduRankAI');
    expect(m.text).toContain('You chose to be told here only that something is waiting.');
    expect(m.text).not.toContain('Data Analyst');
  });

  it('a notice that leads to a mailbox announces mail: it is not sent, and the reason is kept', async () => {
    world([due({ type: 'test', action_url: '/portal/employee/mail' })]);
    const mine = tally();
    await sendDueNotices(runWith(), tally(), mine);
    expect(mine).toMatchObject({ sent: 0, skipped: 1 });
    expect(h.mails).toEqual([]);
    expect(has(SKIP)[0].params).toContain('mail-notice');
  });

  it('a closed mailbox closes the person\'s copies and sends nothing; a switched-off one is skipped without closing', async () => {
    world([due()]);
    let run = runWith({ gate: async () => 'closed' });
    let mine = tally();
    await sendDueNotices(run, tally(), mine);
    expect(mine).toMatchObject({ sent: 0, skipped: 1 });
    expect(h.mails).toEqual([]);
    expect(has(SKIP)[0].params).toContain('mailbox-closed');
    expect(closed).toEqual([ME]);
    expect(run.skipPeople.has(ME)).toBe(true);

    h.sent.length = 0;
    world([due()]);
    run = runWith({ gate: async () => 'suspended' });
    mine = tally();
    await sendDueNotices(run, tally(), mine);
    expect(mine).toMatchObject({ sent: 0, skipped: 1 });
    expect(has(SKIP)[0].params).toContain('mailbox-suspended');
    expect(closed).toEqual([]);
  });

  it('a gate that could not be read sends nothing, claims nothing, and leaves the person\'s notices waiting', async () => {
    world([due()]);
    const run = runWith({ gate: async () => 'unknown' });
    const mine = tally();
    await sendDueNotices(run, tally(), mine);
    expect(mine).toMatchObject({ sent: 0, deferred: 1 });
    expect(has(CLAIM)).toEqual([]);
    expect(h.mails).toEqual([]);
    expect(run.skipPeople.has(ME)).toBe(true);
  });

  it('asks the gate once per person in a run, and not at all for one the copies already asked about', async () => {
    let asked = 0;
    world([due(), due({ notification_id: N2 })]);
    const run = runWith({ gate: async () => { asked++; return 'open'; } });
    await sendDueNotices(run, tally(), tally());
    expect(asked).toBe(1);
    expect(h.mails).toHaveLength(2);

    asked = 0;
    h.mails.length = 0;
    world([due()]);
    const known = runWith({ gate: async () => { asked++; return 'open'; }, gates: new Map([[ME, 'open' as Gate]]) });
    await sendDueNotices(known, tally(), tally());
    expect(asked).toBe(0);
  });

  it('a notice another run claimed first is left to it', async () => {
    world([due()], { claim: false });
    const mine = tally();
    await sendDueNotices(runWith(), tally(), mine);
    expect(mine).toEqual(tally());
    expect(h.mails).toEqual([]);
  });

  it('a refused send is kept with the answer, without addresses, and tried again; two in a row stop the run', async () => {
    world([due(), due({ notification_id: N2 }), due({ notification_id: N3 })]);
    h.mailResult = () => ({ ok: false, provider: 'smtp', error: '451 <me@example.net> try later' });
    const run = runWith();
    const mine = tally();
    expect(await sendDueNotices(run, tally(), mine)).toEqual({ stopped: 'failures', error: null });
    expect(mine).toMatchObject({ sent: 0, retrying: 2 });
    expect(h.mails).toHaveLength(2);
    const marks = has(MARK);
    expect(marks).toHaveLength(2);
    expect(marks[0].params).toContain('retry');
    expect(marks[0].params).toContain('451 <[address]> try later');
    expect(marks[0].sql).toContain('NOW() + ($');
    expect(marks[0].sql).toContain("AND status = 'sending'");
    // In order: what became of it, the form it was to go in, the one try it took, the answer, the minutes to the next.
    expect(marks[0].sql).toContain('attempts = attempts + $3::int');
    expect(marks[0].params).toEqual(['retry', 'full', 1, '451 <[address]> try later', 5, NOTICE]);
    expect(JSON.stringify(marks)).not.toContain('me@example.net');
    expect(run.failuresInARow).toBe(2);
  });

  it('a transport that is not there stops at the first refusal, and failures the copies had count', async () => {
    world([due(), due({ notification_id: N2 })]);
    h.mailResult = () => ({ ok: false, provider: 'none', error: 'No recipient was given, so nothing was sent.' });
    expect((await sendDueNotices(runWith(), tally(), tally())).stopped).toBe('failures');
    expect(h.mails).toHaveLength(1);

    h.mails.length = 0;
    world([due(), due({ notification_id: N2 })]);
    h.mailResult = () => ({ ok: false, provider: 'smtp', error: 'busy' });
    expect((await sendDueNotices(runWith({ failuresInARow: 1 }), tally(), tally())).stopped).toBe('failures');
    expect(h.mails).toHaveLength(1);
  });

  it('a send that goes starts the count of failures in a row again', async () => {
    world([due(), due({ notification_id: N2 }), due({ notification_id: N3 })]);
    // The copies failed once before the notices; the first notice goes, the next two fail.
    let n = 0;
    h.mailResult = () => (++n === 1 ? { ok: true, provider: 'smtp', id: 'x' } : { ok: false, provider: 'smtp', error: 'busy' });
    const run = runWith({ failuresInARow: 1 });
    const mine = tally();
    expect((await sendDueNotices(run, tally(), mine)).stopped).toBe('failures');
    // Without the fresh start the second notice would have been the second failure in a row, and the third never tried.
    expect(h.mails).toHaveLength(3);
    expect(mine).toMatchObject({ sent: 1, retrying: 2 });
    expect(run.failuresInARow).toBe(2);
  });

  it('a notice a cut-off run left claimed counts that try; cut off five times, it is given up on, never claimed as delivered', async () => {
    world([due({ notice_id: NOTICE, notice_status: 'sending', attempts: 4 })]);
    const mine = tally();
    await sendDueNotices(runWith(), tally(), mine);
    expect(mine).toMatchObject({ failed: 1, sent: 0 });
    expect(h.mails).toEqual([]);
    const reclaim = has(RECLAIM)[0];
    expect(reclaim.sql).toContain("attempts = CASE WHEN c.status = 'sending' THEN c.attempts + 1 ELSE c.attempts END");
    expect(reclaim.params).toContain(CUT_OFF_ERROR);
    const mark = has(MARK)[0];
    expect(mark.params).toContain('failed');
    expect(mark.params).toContain(CUT_OFF_ERROR);
    // That try was counted when it was claimed again, so giving up adds none: five tries, not six.
    expect(mark.sql).toContain('attempts = attempts + $3::int');
    expect(mark.params).toEqual(['failed', null, 0, CUT_OFF_ERROR, NOTICE]);
    expect(has(SENT)).toEqual([]);
    expect(has(CLAIM)).toEqual([]);
  });

  it('a retry due is claimed again, not inserted, and sent', async () => {
    world([due({ notice_id: NOTICE, notice_status: 'retry', attempts: 2 })]);
    const mine = tally();
    await sendDueNotices(runWith(), tally(), mine);
    expect(mine.sent).toBe(1);
    expect(has(CLAIM)).toEqual([]);
    expect(has(RECLAIM)[0].params).toContain(NOTICE);
    // Claimed again only while it is still due: another run may have sent it, or its time may have moved, since the look.
    expect(has(RECLAIM)[0].sql).toMatch(/WHERE c\.id = \$\d+::uuid AND \(\(c\.status = 'retry' AND c\.next_attempt_at <= NOW\(\)\) OR \(c\.status = 'sending' AND c\.claimed_at < NOW\(\) - \(\$/);
  });

  it('a notice looked at once in a run is not looked at again, so a look that finds only those ends the notices', async () => {
    world([due()], { looks: [[due()]] });
    await sendDueNotices(runWith(), tally(), tally());
    expect(has(LOOK)).toHaveLength(2);
    expect(h.mails).toHaveLength(1);
    expect(has(CLAIM)).toHaveLength(1);
  });
});

describe('where the notices stop', () => {
  it('at the run\'s time budget, before another send', async () => {
    world([due(), due({ notification_id: N2 })]);
    let t = 0;
    const run = runWith({ budgetMs: 1000, clock: () => { t += 600; return t; } });
    expect((await sendDueNotices(run, tally(), tally())).stopped).toBe('time');
    expect(h.mails).toHaveLength(1);
  });

  it('at the run\'s limit, counting what the copies sent and claimed', async () => {
    world([due()]);
    expect((await sendDueNotices(runWith({ attempted: RUN_MAX_COPIES }), tally(), tally())).stopped).toBe('run-limit');
    expect(has(CLAIM)).toEqual([]);
    world([due()]);
    expect((await sendDueNotices(runWith({ claims: RUN_MAX_COPIES * 3 }), tally(), tally())).stopped).toBe('run-limit');
  });

  it('at the owner\'s daily number, shared with the copies', async () => {
    world([due()]);
    expect((await sendDueNotices(runWith({ room: 0 }), tally(), tally())).stopped).toBe('daily-number');
    expect(h.mails).toEqual([]);
  });

  it('at their own share of it, without even looking: the mail goes on', async () => {
    world([due()]);
    expect(await sendDueNotices(runWith({ noticeRoom: 0 }), tally(), tally())).toEqual({ stopped: 'notice-share', error: null });
    expect(has(LOOK)).toEqual([]);
    // And part way: one sent, then the share is used.
    world([due(), due({ notification_id: N2 })]);
    const run = runWith({ noticeRoom: 1 });
    expect((await sendDueNotices(run, tally(), tally())).stopped).toBe('notice-share');
    expect(h.mails).toHaveLength(1);
    expect(run.noticeRoom).toBe(0);
  });

  it('a person who has had their notices, or everything, for the day is left out of the look and waits', async () => {
    world([due()]);
    const run = runWith({ noticesTo: new Map([[ME, NOTICE_PER_PERSON_DAILY_CAP]]), sentTo: new Map([[OTHER, PER_PERSON_DAILY_CAP]]), skipPeople: new Set([OTHER]) });
    const mine = tally();
    await sendDueNotices(run, tally(), mine);
    expect(has(LOOK)[0].params).toContain(JSON.stringify([OTHER, ME]));
    expect(mine).toMatchObject({ sent: 0, deferred: 1 });
    expect(h.mails).toEqual([]);

    h.sent.length = 0;
    world([due()]);
    const full = runWith({ sentTo: new Map([[ME, PER_PERSON_DAILY_CAP]]) });
    const theirs = tally();
    await sendDueNotices(full, tally(), theirs);
    expect(theirs.deferred).toBe(1);
    expect(has(CLAIM)).toEqual([]);
  });

  it('a person who reaches their notices for the day part way through a run waits for the rest', async () => {
    world([due(), due({ notification_id: N2 })]);
    const run = runWith({ noticesTo: new Map([[ME, NOTICE_PER_PERSON_DAILY_CAP - 1]]) });
    const mine = tally();
    await sendDueNotices(run, tally(), mine);
    expect(mine).toMatchObject({ sent: 1, deferred: 1 });
    expect(h.mails).toHaveLength(1);
    expect(has(CLAIM)).toHaveLength(1);
    expect(run.noticesTo.get(ME)).toBe(NOTICE_PER_PERSON_DAILY_CAP);
    // Well inside their 60 of all kinds: it is the notices' own number that stopped the second.
    expect(run.sentTo.get(ME)).toBe(1);
  });

  it('a database failure part way stops the run and says so; the notice stays claimed for a later run', async () => {
    world([due()]);
    const base = h.answer;
    h.answer = (q) => { if (SENT.test(q.sql)) throw down(); return base(q); };
    expect(await sendDueNotices(runWith(), tally(), tally())).toEqual({ stopped: 'failed', error: 'connection terminated' });
  });

  it('a look that fails stops the run and says so', async () => {
    h.answer = (q) => { if (LOOK.test(q.sql)) throw down(); return []; };
    expect(await sendDueNotices(runWith(), tally(), tally())).toEqual({ stopped: 'failed', error: 'connection terminated' });
  });
});

describe('beginning and ending the notices of a run', () => {
  it('begins from when the switch was first found on, and gives up on what can no longer be sent, in one statement', async () => {
    h.answer = () => [{ settings: 1, given_up: 2 }];
    expect(await startNotices()).toEqual({ ok: true });
    expect(h.sent).toHaveLength(1);
    const s = h.sent[0].sql;
    expect(s).toMatch(/^WITH s AS \( UPDATE mail_personal_copy_settings SET notices_from = COALESCE\(notices_from, NOW\(\)\) WHERE id = 1 RETURNING notices_from \)/);
    expect(s).toContain("(x.status = 'retry' OR (x.status = 'sending' AND x.claimed_at < NOW() - ($");
    // One reason each, the first that holds, in this order: from before the moment notices go, the notice deleted,
    // the mailbox closed, and otherwise copies turned off (or turned on again since).
    expect(s).toContain("reason = CASE WHEN x.created_at < s.notices_from THEN 'switched-off' WHEN NOT EXISTS (SELECT 1 FROM notifications n WHERE n.id = x.notification_id) THEN 'gone' WHEN EXISTS (SELECT 1 FROM mail_personal_destinations d WHERE d.user_id = x.user_id AND d.closed_at IS NOT NULL) THEN 'mailbox-closed' ELSE 'turned-off' END");
    // Given up on when it came from before that moment, when its notice was deleted, or when the look would never
    // find it again: the same conditions the look asks for.
    expect(s).toContain("AND (x.created_at < s.notices_from OR NOT EXISTS (SELECT 1 FROM notifications n WHERE n.id = x.notification_id) OR NOT EXISTS (SELECT 1 FROM mail_personal_destinations d WHERE");
    expect(s).toContain('OR NOT EXISTS (SELECT 1 FROM mail_personal_destinations d WHERE d.user_id = x.user_id AND d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL AND x.created_at >= d.enabled_at)');
    expect(s).not.toMatch(/\bDELETE\b/);
  });

  it('without the settings row there is no moment to send from, so nothing is sent, and it says so', async () => {
    h.answer = () => [{ settings: 0, given_up: 0 }];
    expect(await startNotices()).toEqual({ ok: false, notSetUp: false, error: 'the copies settings row is missing' });
  });

  it('before the record or its column exists, it is not set up; another failure is a failure', async () => {
    h.answer = () => { throw notSetUp('42703'); };
    expect(await startNotices()).toEqual({ ok: false, notSetUp: true, error: null });
    h.answer = () => { throw notSetUp('42P01'); };
    expect(await startNotices()).toEqual({ ok: false, notSetUp: true, error: null });
    h.answer = () => { throw down(); };
    expect(await startNotices()).toEqual({ ok: false, notSetUp: false, error: 'connection terminated' });
  });

  it('the switch found off forgets from when, once, and gives up on what was waiting only then', async () => {
    await noticesSwitchedOff();
    expect(h.sent).toHaveLength(1);
    const s = h.sent[0].sql;
    expect(s).toMatch(/^WITH s AS \( UPDATE mail_personal_copy_settings SET notices_from = NULL WHERE id = 1 AND notices_from IS NOT NULL RETURNING id \)/);
    expect(s).toContain("SET status = 'skipped', reason = 'switched-off'");
    expect(s).toContain('WHERE EXISTS (SELECT 1 FROM s)');
    // Not set up, or down: nothing is thrown at the run.
    h.answer = () => { throw notSetUp('42703'); };
    await expect(noticesSwitchedOff()).resolves.toBeUndefined();
    h.answer = () => { throw down(); };
    await expect(noticesSwitchedOff()).resolves.toBeUndefined();
  });

  it('counts the notices each person was sent in the last 24 hours; not set up, none', async () => {
    h.answer = () => [{ user_id: ME, n: 3 }, { user_id: OTHER, n: 2 }];
    const r = await noticeSentCounts();
    expect(r.ok && r.total).toBe(5);
    expect(r.ok && r.perPerson.get(ME)).toBe(3);
    expect(h.sent[0].sql).toBe("SELECT c.user_id, COUNT(*)::int AS n FROM mail_personal_notices c WHERE c.sent_at > NOW() - INTERVAL '24 hours' GROUP BY c.user_id");
    h.answer = () => { throw notSetUp(); };
    expect(await noticeSentCounts()).toEqual({ ok: false, notSetUp: true, error: null });
    h.answer = () => { throw down(); };
    expect(await noticeSentCounts()).toEqual({ ok: false, notSetUp: false, error: 'connection terminated' });
  });

  it('an empty tally says why the notices did not run', () => {
    expect(noticeTallyOf('switch-off')).toEqual({ ran: false, why: 'switch-off', stopped: null, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null });
  });
});

describe('what the pages read', () => {
  it('the switch, by its name in the catalogue', async () => {
    h.switchState = null;
    expect(await noticesSwitchState()).toBeNull();
    expect(h.switchKeys).toEqual(['mailPersonalNotices']);
  });

  it('a person reads their own last ten notices: when, the form, what became of them, never what they said', async () => {
    h.answer = () => [{ created_at: '2027-01-02T04:05:00Z', sent_at: '2027-01-02T04:06:00Z', status: 'sent', kind: 'notice', reason: null, attempts: 1, next_attempt_at: null }];
    const r = await readMyNotices(ME);
    expect(r).toEqual({ readiness: 'ready', error: null, recent: [{ at: '2027-01-02T04:05:00.000Z', sentAt: '2027-01-02T04:06:00.000Z', status: 'sent', kind: 'notice', reason: null, attempts: 1, nextAttemptAt: null }] });
    const q = h.sent[0];
    expect(q.sql).toContain('WHERE c.user_id = $1::uuid');
    expect(q.params).toEqual([ME]);
    expect(q.sql).toContain('LIMIT 10');
    expect(q.sql).not.toMatch(/notifications|title|body/);
    h.answer = () => { throw notSetUp(); };
    expect((await readMyNotices(ME)).readiness).toBe('not-set-up');
    h.answer = () => { throw down(); };
    expect(await readMyNotices(ME)).toEqual({ readiness: 'unknown', error: 'connection terminated', recent: [] });
  });

  it('the owner reads counts, and what a day of notices costs, never who was sent which kind', async () => {
    h.answer = (q) => {
      if (/^SELECT s\.notices_from/.test(q.sql)) return [{ notices_from: '2027-01-02T00:00:00Z' }];
      if (/FROM mail_personal_notices c$/.test(q.sql)) return [{ sent_24h: 4, failed_7d: 1, retrying: 2, sending: 0, skipped_24h: 3 }];
      if (/\) waiting$/.test(q.sql)) return [{ n: 1001 }];
      if (/\) arrivals$/.test(q.sql)) return [{ n: 57 }];
      return [];
    };
    const o = await readNoticeOverview();
    expect(o).toEqual({
      readiness: 'ready', error: null, from: '2027-01-02T00:00:00.000Z',
      counts: { sent24h: 4, failed7d: 1, retrying: 2, sending: 0, skipped24h: 3 },
      waiting: 1000, waitingCapped: true, would24h: 57,
    });
    const said = h.sent.map((q) => q.sql).join('\n');
    expect(said).not.toMatch(/\bc\.kind\b|\bn\.title\b|\bn\.body\b|\bu\.name\b|\baddress\b,/);
    const waiting = h.sent.find((q) => /\) waiting$/.test(q.sql));
    expect(waiting?.sql).toContain('AND n.created_at >= GREATEST(d.enabled_at, s.notices_from)');
    expect(waiting?.params).toContain(JSON.stringify([...NEVER_SENT_TYPES]));
    // One more than is shown, so "more than 1,000" is known and not guessed.
    expect(waiting?.sql).toMatch(/ LIMIT 1001\) waiting$/);
    // What a day costs counts only the kinds that are sent, as the look does.
    const arrivals = h.sent.find((q) => /\) arrivals$/.test(q.sql));
    expect(arrivals?.sql).toContain("AND n.created_at > NOW() - INTERVAL '24 hours' AND lower(coalesce(n.type, '')) NOT IN (SELECT jsonb_array_elements_text($");
    expect(arrivals?.params).toContain(JSON.stringify([...NEVER_SENT_TYPES]));
    expect(arrivals?.sql).toMatch(/ LIMIT 100001\) arrivals$/);
  });

  it('the owner\'s counts before the record exists say so; a failed cost read leaves it unknown', async () => {
    h.answer = () => { throw notSetUp('42703'); };
    expect((await readNoticeOverview()).readiness).toBe('not-set-up');
    h.answer = (q) => { if (/\) arrivals$/.test(q.sql)) throw down(); return []; };
    const o = await readNoticeOverview();
    expect(o.readiness).toBe('ready');
    expect(o.would24h).toBeNull();
    h.answer = () => { throw down(); };
    expect(await readNoticeOverview()).toMatchObject({ readiness: 'unknown', error: 'connection terminated' });
  });

  it('the owner\'s record is a page at a time, newest first, and never names a form, a title or an address', async () => {
    const line = (i: number) => ({ id: '77777777-7777-4777-8777-' + String(i).padStart(12, '0'), created_at: '2027-01-02T04:05:00Z', at_key: '2027-01-02T04:05:00.123456Z', person: 'Asha Example', status: 'sent', reason: null, attempts: 1, sent_at: '2027-01-02T04:06:00Z', next_attempt_at: null, error: null });
    h.answer = () => Array.from({ length: 101 }, (_, i) => line(i));
    const r = await readNoticeLog(null);
    expect(r.lines).toHaveLength(100);
    expect(r.older).toBe('2027-01-02T04:05:00.123456Z~77777777-7777-4777-8777-000000000099');
    expect(Object.keys(r.lines[0]).sort()).toEqual(['at', 'attempts', 'error', 'id', 'nextAttemptAt', 'person', 'reason', 'sentAt', 'status']);
    expect(h.sent[0].sql).not.toMatch(/c\.kind|title|body|address/);
    expect(h.sent[0].sql).toContain('ORDER BY c.created_at DESC, c.id DESC');

    h.sent.length = 0;
    h.answer = () => [];
    await readNoticeLog('2027-01-02T04:05:00.123456Z~' + NOTICE);
    expect(h.sent[0].sql).toContain('(c.created_at, c.id) < ($1::timestamptz, $2::uuid)');
    expect(h.sent[0].params.slice(0, 2)).toEqual(['2027-01-02T04:05:00.123456Z', NOTICE]);
    h.sent.length = 0;
    await readNoticeLog('garbage; DROP TABLE users');
    expect(h.sent[0].sql).toContain('WHERE TRUE');
    expect(JSON.stringify(h.sent[0])).not.toContain('DROP TABLE');
  });
});

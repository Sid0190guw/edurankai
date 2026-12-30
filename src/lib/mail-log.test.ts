// src/lib/mail-log.test.ts — the reads behind /admin/mail/log (src/lib/mail-log.ts). The database, the delivery
// roll-up and the audit log are stand-ins; nothing is opened.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

type Stmt = { sql: string; params: unknown[] };
const w = vi.hoisted(() => ({
  statements: [] as { sql: string; params: unknown[] }[],
  route: (_s: { sql: string; params: unknown[] }): unknown => [],
  delivery: [] as { ids: string[]; external: Record<string, number> }[],
  audits: [] as any[],
  auditResult: { ok: true } as { ok: boolean; error?: string },
}));
const dialect = new PgDialect();
const pgError = (code: string, message: string) => Object.assign(new Error('Failed query: SELECT ...'), { cause: { code, message } });

vi.mock('@/lib/db', () => ({
  db: {
    execute: (q: any) => {
      const r = dialect.sqlToQuery(q);
      const s = { sql: r.sql.replace(/\s+/g, ' ').trim(), params: r.params };
      w.statements.push(s);
      return w.route(s);
    },
  },
}));
vi.mock('@/lib/mail', () => ({
  getDeliveryStatuses: async (ids: string[], external: Record<string, number>) => {
    w.delivery.push({ ids, external });
    const out: Record<string, any> = {};
    for (const id of ids) out[id] = { state: external[id] ? 'sent' : 'internal', externalCount: external[id] || 0 };
    return out;
  },
  deliveryWording: (d: any) => (d.state === 'sent'
    ? { label: 'Sent', tone: 'ok', detail: 'Handed to the mail server.' }
    : { label: 'Delivered in app', tone: 'ok', detail: 'Placed in their inbox directly.' }),
}));
vi.mock('@/lib/audit', () => ({
  logAudit: async (a: any) => { w.audits.push(a); return w.auditResult; },
}));

import { auditMailLogView, confidentialAddresses, readInboundPoll, readMailLog } from './mail-log';
import { parseMailLogFilter, MAIL_LOG_PAGE_SIZE } from './mail-log-rule';

const filter = (q: Record<string, string> = {}) => parseMailLogFilter(new URLSearchParams(q));
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const atKey = (n: number) => '2026-12-30T08:' + String(59 - (n % 60)).padStart(2, '0') + ':00.' + String(n).padStart(6, '0') + 'Z';
const message = (n: number) => ({
  id: uuid(n), at_key: atKey(n), created_at: new Date('2026-12-30T08:00:00Z'),
  from_email: 'sender' + n + '@example.org', from_name: 'Sender ' + n, subject: 'Subject ' + n,
});
const first = (re: RegExp): Stmt => {
  const s = w.statements.find((x) => re.test(x.sql));
  if (!s) throw new Error('no statement matched ' + re);
  return s;
};

let errors: unknown[][] = [];
beforeEach(() => {
  w.statements = []; w.delivery = []; w.audits = []; w.auditResult = { ok: true };
  w.route = () => [];
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a); });
});
afterEach(() => {
  delete process.env.WELLNESS_COUNSELLOR_EMAIL;
  delete process.env.LIBRARY_EMAIL;
});

describe('what every read names, and what none of them reads', () => {
  it('never selects a body, a snippet, an attachment or a read receipt, in any list', async () => {
    w.route = (s) => (/FROM mail_messages m/.test(s.sql) ? [message(1)] : []);
    for (const view of ['sent', 'received', 'system', 'unrouted']) await readMailLog(filter({ view, q: 'x' }), ['counsel@example.org']);
    await readInboundPoll();
    expect(w.statements.length).toBeGreaterThan(5);
    for (const s of w.statements) {
      expect(s.sql).not.toMatch(/body_html|body_text|snippet|mail_attachments|mail_reads/);
      expect(s.sql).not.toMatch(/SELECT \*/);
    }
  });
});

describe('mail sent from mailboxes here', () => {
  it('is every message a person sent that is not a draft, newest first, a page and one more', async () => {
    await readMailLog(filter(), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain('WHERE m.from_user_id IS NOT NULL AND m.is_draft = false ORDER BY m.created_at DESC, m.id DESC LIMIT $1');
    expect(s.sql).toContain("to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at_key");
    expect(s.params).toEqual([MAIL_LOG_PAGE_SIZE + 1]);
  });

  it('searches the sender, the subject and every recipient, with the search taken literally', async () => {
    await readMailLog(filter({ q: 'Some_One' }), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain("lower(m.from_email) LIKE $1 ESCAPE '!' OR lower(coalesce(m.from_name, '')) LIKE $2 ESCAPE '!'");
    expect(s.sql).toContain("OR lower(coalesce(m.subject, '')) LIKE $3 ESCAPE '!'");
    expect(s.sql).toContain("OR m.id IN (SELECT r.message_id FROM mail_recipients r WHERE lower(r.email) LIKE $4 ESCAPE '!' OR lower(coalesce(r.name, '')) LIKE $5 ESCAPE '!')");
    expect(s.params.slice(0, 5)).toEqual(Array(5).fill('%some!_one%'));
  });

  it('bounds the days as India days, the last one included', async () => {
    await readMailLog(filter({ from: '2026-12-01', to: '2026-12-30' }), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain('AND m.created_at >= $1::timestamptz AND m.created_at < $2::timestamptz');
    expect(s.params.slice(0, 2)).toEqual(['2026-11-30T18:30:00.000Z', '2026-12-30T18:30:00.000Z']);
  });

  it('filters by outside delivery through the send log, matched as text for either shape of its id', async () => {
    await readMailLog(filter({ status: 'failed' }), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain('AND m.id::text IN (SELECT l.message_id::text FROM email_logs l WHERE l.message_id IS NOT NULL AND l.status IN (SELECT jsonb_array_elements_text($1::jsonb)))');
    expect(s.params[0]).toBe(JSON.stringify(['failed', 'bounced', 'no_transport']));
  });

  it('leaves out, inside the query, any message to or from a confidential address', async () => {
    await readMailLog(filter(), ['counsel@example.org']);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain('AND lower(m.from_email) NOT IN (SELECT jsonb_array_elements_text($1::jsonb)) AND NOT EXISTS (SELECT 1 FROM mail_recipients cr WHERE cr.message_id = m.id AND lower(cr.email) IN (SELECT jsonb_array_elements_text($2::jsonb)))');
    expect(s.params.slice(0, 2)).toEqual([JSON.stringify(['counsel@example.org']), JSON.stringify(['counsel@example.org'])]);
    w.statements = [];
    await readMailLog(filter(), []);
    expect(first(/FROM mail_messages m/).sql).not.toContain('NOT EXISTS');
  });

  it('pages by the exact time and id of the last line', async () => {
    await readMailLog(filter({ before: atKey(7) + '~' + uuid(7) }), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain('AND (m.created_at, m.id) < ($1::timestamptz, $2::uuid)');
    expect(s.params.slice(0, 2)).toEqual([atKey(7), uuid(7)]);
  });

  it('offers an older page only when there is one, marked by the last line shown', async () => {
    w.route = (s) => (/FROM mail_messages m/.test(s.sql) ? Array.from({ length: MAIL_LOG_PAGE_SIZE + 1 }, (_, i) => message(i + 1)) : []);
    const full = await readMailLog(filter(), []);
    expect(full.lines).toHaveLength(MAIL_LOG_PAGE_SIZE);
    expect(full.older).toBe(atKey(MAIL_LOG_PAGE_SIZE) + '~' + uuid(MAIL_LOG_PAGE_SIZE));
    w.route = (s) => (/FROM mail_messages m/.test(s.sql) ? Array.from({ length: MAIL_LOG_PAGE_SIZE }, (_, i) => message(i + 1)) : []);
    expect((await readMailLog(filter(), [])).older).toBeNull();
  });

  it('reads who each went to, and counts only the outside addresses for the delivery roll-up', async () => {
    w.route = (s) => {
      if (/FROM mail_messages m/.test(s.sql)) return [message(1), message(2)];
      if (/FROM mail_recipients WHERE/.test(s.sql)) {
        return [
          { mid: uuid(1), kind: 'to', email: 'inside@example.org', name: 'Inside', in_app: true },
          { mid: uuid(1), kind: 'cc', email: 'outside@example.org', name: null, in_app: false },
          { mid: uuid(2), kind: 'to', email: 'colleague@example.org', name: null, in_app: true },
        ];
      }
      return [];
    };
    const page = await readMailLog(filter(), []);
    expect(first(/FROM mail_recipients WHERE/).sql).toBe(
      'SELECT message_id::text AS mid, kind, email, name, (user_id IS NOT NULL) AS in_app FROM mail_recipients WHERE message_id IN (SELECT t.x::uuid FROM jsonb_array_elements_text($1::jsonb) AS t(x))',
    );
    expect(w.delivery).toEqual([{ ids: [uuid(1), uuid(2)], external: { [uuid(1)]: 1 } }]);
    expect(page.lines[0]).toMatchObject({
      id: uuid(1), from: 'Sender 1 (sender1@example.org)', subject: 'Subject 1',
      to: { shown: ['Inside (inside@example.org)', 'cc outside@example.org'], more: 0 },
      state: { label: 'Sent', tone: 'ok' },
    });
    expect(page.lines[1].state).toMatchObject({ label: 'Delivered in app' });
    expect(page).toMatchObject({ error: null, partial: null, notSetUp: false });
  });

  it('claims no delivery when it could not read who a message went to', async () => {
    w.route = (s) => {
      if (/FROM mail_messages m/.test(s.sql)) return [message(1)];
      if (/FROM mail_recipients WHERE/.test(s.sql)) return Promise.reject(pgError('57014', 'statement timeout'));
      return [];
    };
    const page = await readMailLog(filter(), []);
    expect(w.delivery).toEqual([]);
    expect(page.partial).toBe('Who each message went to could not be read: statement timeout');
    expect(page.lines[0].state).toBeNull();
    expect(page.lines[0].to).toEqual({ shown: [], more: 0 });
  });

  it('says a list could not be read, with the reason, and never shows that as no mail', async () => {
    w.route = () => Promise.reject(pgError('08006', 'connection failure'));
    const page = await readMailLog(filter(), []);
    expect(page).toEqual({ view: 'sent', lines: [], older: null, error: 'connection failure', notSetUp: false, partial: null });
    expect(String(errors[0][0])).toContain('[mail-log] sent mail read failed:');
  });

  it('calls a missing subject what it is', async () => {
    w.route = (s) => (/FROM mail_messages m/.test(s.sql) ? [{ ...message(1), subject: null }] : []);
    expect((await readMailLog(filter(), [])).lines[0].subject).toBe('(no subject)');
  });
});

describe('mail received', () => {
  it('is every message from outside, with whose mailbox it reached, and no delivery roll-up', async () => {
    w.route = (s) => {
      if (/FROM mail_messages m/.test(s.sql)) return [message(1)];
      if (/FROM mail_recipients WHERE/.test(s.sql)) return [{ mid: uuid(1), kind: 'to', email: 'person@example.org', name: 'Person', in_app: true }];
      return [];
    };
    const page = await readMailLog(filter({ view: 'received', status: 'failed' }), []);
    const s = first(/FROM mail_messages m/);
    expect(s.sql).toContain("WHERE m.direction = 'inbound' ORDER BY");
    expect(s.sql).not.toContain('email_logs');
    expect(w.delivery).toEqual([]);
    expect(page.lines[0]).toMatchObject({ to: { shown: ['Person (person@example.org)'], more: 0 }, state: null });
  });
});

describe('mail the site sent by itself', () => {
  it('is every send-log line that is not a copy of a person\'s message', async () => {
    await readMailLog(filter({ view: 'system' }), []);
    const s = first(/FROM email_logs l/);
    expect(s.sql).toContain('WHERE (l.message_id IS NULL OR l.message_id::text !~* $1) ORDER BY l.created_at DESC LIMIT $2');
    expect(s.params).toEqual(['^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', MAIL_LOG_PAGE_SIZE + 1]);
    expect(s.sql).toContain('l.created_at, l.to_email, l.from_email, l.subject, l.status, l.error');
  });

  it('filters by state, and leaves out a confidential address anywhere in a line of several', async () => {
    await readMailLog(filter({ view: 'system', status: 'queued', q: 'letter' }), ['counsel@example.org']);
    const s = first(/FROM email_logs l/);
    expect(s.sql).toContain('AND l.status IN (SELECT jsonb_array_elements_text($5::jsonb))');
    expect(s.sql).toContain("AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text($6::jsonb) AS c(a) WHERE position(c.a IN lower(coalesce(l.to_email, ''))) > 0 OR position(c.a IN lower(coalesce(l.from_email, ''))) > 0)");
    expect(s.params.slice(1, 6)).toEqual(['%letter%', '%letter%', '%letter%', JSON.stringify(['queued']), JSON.stringify(['counsel@example.org'])]);
  });

  it('pages by time alone, since a send-log line may have no id to page by', async () => {
    await readMailLog(filter({ view: 'system', before: atKey(3) + '~' + uuid(3) }), []);
    const s = first(/FROM email_logs l/);
    expect(s.sql).toContain('AND l.created_at < $2::timestamptz');
    expect(s.params).toContain(atKey(3));
    expect(s.params).not.toContain(uuid(3));
  });

  it('shows each address of a line of several, the server\'s answer and its error', async () => {
    w.route = (s) => (/FROM email_logs l/.test(s.sql)
      ? [{ at_key: atKey(1), created_at: new Date(), to_email: 'a@example.org, b@example.org', from_email: 'Site <site@example.org>', subject: 'Your sign-in link', status: 'failed', error: 'connection refused' }]
      : []);
    const page = await readMailLog(filter({ view: 'system' }), []);
    expect(page.lines[0]).toEqual({
      id: null, at: expect.any(Date), from: 'Site <site@example.org>', subject: 'Your sign-in link',
      to: { shown: ['a@example.org', 'b@example.org'], more: 0 },
      state: { label: 'Not sent', tone: 'bad', detail: 'connection refused' }, door: null,
    });
    expect(page.older).toBeNull();
  });
});

describe('arrivals that reached nobody', () => {
  it('says the list is not set up when its table does not exist, and that is not an error', async () => {
    w.route = () => Promise.reject(pgError('42P01', 'relation "mail_inbound_unrouted" does not exist'));
    expect(await readMailLog(filter({ view: 'unrouted' }), [])).toEqual({ view: 'unrouted', lines: [], older: null, error: null, notSetUp: true, partial: null });
  });

  it('reads the record, newest first, and says how many people each did reach', async () => {
    w.route = (s) => (/FROM mail_inbound_unrouted u/.test(s.sql)
      ? [
        { id: uuid(1), at_key: atKey(1), arrived_at: new Date(), door: 'imap', from_email: 'outside@example.org', addresses: 'nobody@example.org', delivered: 0, subject: 'Hello' },
        { id: uuid(2), at_key: atKey(2), arrived_at: new Date(), door: 'webhook', from_email: null, addresses: '', delivered: 2, subject: null },
      ]
      : []);
    const page = await readMailLog(filter({ view: 'unrouted', q: 'nobody' }), ['counsel@example.org']);
    const s = first(/FROM mail_inbound_unrouted u/);
    expect(s.sql).toContain("WHERE TRUE AND (lower(coalesce(u.from_email, '')) LIKE $1 ESCAPE '!' OR lower(u.addresses) LIKE $2 ESCAPE '!'");
    expect(s.sql).toContain('position(c.a IN lower(u.addresses)) > 0');
    expect(s.sql).toContain('ORDER BY u.arrived_at DESC, u.id DESC');
    expect(page.lines[0]).toMatchObject({ door: 'Read from the company mailbox', to: { shown: ['nobody@example.org'] }, state: { label: 'Reached nobody', tone: 'bad' } });
    expect(page.lines[1]).toMatchObject({
      door: 'Forwarded to the site', from: 'no address', subject: '(no subject)',
      to: { shown: ['No To or Cc address: it came as a blind copy'] }, state: { label: 'Reached 2 other people on it', tone: 'warn' },
    });
  });

  it('says one other person in the singular', async () => {
    w.route = (s) => (/FROM mail_inbound_unrouted u/.test(s.sql)
      ? [{ id: uuid(1), at_key: atKey(1), arrived_at: new Date(), door: 'imap', from_email: 'x@example.org', addresses: 'y@example.org', delivered: 1, subject: 'S' }]
      : []);
    expect((await readMailLog(filter({ view: 'unrouted' }), [])).lines[0].state).toMatchObject({ label: 'Reached 1 other person on it' });
  });

  it('reports any other failure as a failed read', async () => {
    w.route = () => Promise.reject(pgError('42703', 'column "door" does not exist'));
    expect(await readMailLog(filter({ view: 'unrouted' }), [])).toMatchObject({ error: 'column "door" does not exist', notSetUp: false });
  });
});

describe('the inbound poll', () => {
  it('asks whether a mailbox is set up as a yes or no, and never reads the stored password', async () => {
    w.route = () => [{ configured: true, imap_last_run: new Date('2026-12-30T09:00:00Z'), imap_last_uid: '42' }];
    expect(await readInboundPoll()).toEqual({ read: true, error: null, configured: true, lastRun: new Date('2026-12-30T09:00:00Z'), lastUid: 42 });
    const s = w.statements[0].sql;
    expect(s).toContain("(coalesce(imap_host, '') <> '' AND coalesce(imap_user, '') <> '' AND coalesce(imap_pass, '') <> '') AS configured");
    expect(s.replace(/coalesce\(imap_pass, ''\) <> ''/, '')).not.toContain('imap_pass');
  });

  it('calls no configuration row not set up, and a failed read a failed read', async () => {
    w.route = () => [];
    expect(await readInboundPoll()).toEqual({ read: true, error: null, configured: false, lastRun: null, lastUid: null });
    w.route = () => Promise.reject(pgError('08006', 'connection failure'));
    expect(await readInboundPoll()).toEqual({ read: false, error: 'connection failure', configured: false, lastRun: null, lastUid: null });
  });
});

describe('the audit line for each view', () => {
  it('names the viewer, the list and every filter', async () => {
    expect(await auditMailLogView('viewer-1', filter({ view: 'unrouted', q: 'Someone', from: '2026-12-01', before: atKey(1) }))).toEqual({ ok: true, error: null });
    expect(w.audits).toEqual([{
      userId: 'viewer-1', action: 'mail.log.viewed', entity: 'mail_log', entityId: 'unrouted',
      diff: { view: 'unrouted', search: 'someone', from: '2026-12-01', to: null, status: null, older: true },
    }]);
  });

  it('answers not written, with the reason, when the audit log refuses it', async () => {
    w.auditResult = { ok: false, error: 'relation "audit_log" does not exist' };
    expect(await auditMailLogView('viewer-1', filter())).toEqual({ ok: false, error: 'relation "audit_log" does not exist' });
    w.auditResult = { ok: false };
    expect(await auditMailLogView('viewer-1', filter())).toEqual({ ok: false, error: 'the audit log could not be written' });
  });
});

describe('the confidential addresses on this deployment', () => {
  it('are where counselling requests go, and not where a library request goes', () => {
    process.env.WELLNESS_COUNSELLOR_EMAIL = 'Counsel <Counsel@example.org>';
    process.env.LIBRARY_EMAIL = 'library@example.org';
    expect(confidentialAddresses()).toEqual(['counsel@example.org']);
  });

  it('are none when no counsellor is configured', () => {
    expect(confidentialAddresses()).toEqual([]);
  });
});

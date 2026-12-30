// The IMAP poll and a message the database refuses (src/lib/mail-imap.ts, pollImapInbox). The mailbox,
// the parser, the delivery and the database are stand-ins; nothing is opened.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const w = vi.hoisted(() => ({
  messages: [] as { uid: number; subject: string }[],
  deliver: [] as any[],
  failFor: new Map<string, any[]>(),   // subject -> errors to throw, one per call, in order
  updates: [] as any[],
  // Who each address reaches. Everyone reaches Person One unless a test says otherwise.
  resolve: (_addr: string): any[] => [{ userId: '00000000-0000-4000-8000-000000000101', email: 'person@example.org', name: 'Person One' }],
  // The To and Cc of a message, by subject, when a test gives them.
  heads: new Map<string, { to: string[]; cc: string[] }>(),
  unrouted: [] as any[],
  unroutedFails: false,
}));

const dialect = new PgDialect();
const pgError = (code: string, message: string) => Object.assign(new Error('Failed query: ...'), { cause: { code, message } });

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = dialect.sqlToQuery(q);
      if (/FROM mail_config/.test(r.sql)) return [{ imap_host: 'imap.example.org', imap_port: 993, imap_user: 'inbox@example.org', imap_pass: 'stored', imap_secure: true, imap_last_uid: 10, imap_last_run: null }];
      if (/UPDATE mail_config SET imap_last_uid/.test(r.sql)) { w.updates.push(r.params); return []; }
      if (/INSERT INTO mail_inbound_unrouted/.test(r.sql)) {
        if (w.unroutedFails) throw pgError('57014', 'canceling statement due to statement timeout');
        w.unrouted.push(r.params);
        return [{ id: 'u' + w.unrouted.length }];
      }
      return [];
    },
  },
}));
vi.mock('@/lib/mail-secrets', () => ({
  decodeMailSecret: () => 'secret', encodeMailSecret: (v: string) => v, assertMailSecretReadableBeforeReplace: () => {},
}));
vi.mock('@/lib/mailsec/net', () => ({ assertSafeMailTarget: async () => ({ allowed: true }) }));
vi.mock('imapflow', () => ({
  ImapFlow: class {
    async connect() {}
    async getMailboxLock() { return { release() {} }; }
    async *fetch() { for (const m of w.messages) yield { uid: m.uid, source: Buffer.from(m.subject), envelope: {}, internalDate: new Date() }; }
    async logout() {}
  },
}));
vi.mock('mailparser', () => ({
  simpleParser: async (src: Buffer) => ({
    from: { value: [{ address: 'sender@example.org', name: 'Sender' }] },
    to: { value: (w.heads.get(src.toString())?.to || ['person@example.org']).map((address) => ({ address })) },
    cc: { value: (w.heads.get(src.toString())?.cc || []).map((address) => ({ address })) },
    subject: src.toString(), text: 'Text of ' + src.toString(), html: '<p>' + src.toString() + '</p>',
    messageId: '<' + src.toString() + '@example.org>', inReplyTo: '',
  }),
}));
vi.mock('@/lib/mail', () => ({
  ensureMailSchema: async () => {},
  getMailConfig: async () => ({}),
  resolveInboundRecipients: async (addr: string) => w.resolve(addr),
  deliverInbound: async (d: any) => {
    w.deliver.push(d);
    const queue = w.failFor.get(d.subject);
    if (queue && queue.length) throw queue.shift();
    return { messageId: 'm', threadId: 't', ruleActions: [] };
  },
}));

import { pollImapInbox } from './mail-imap';
import { resetUnroutedNotice } from './mail-unrouted';
import { MINIMAL_COPY_NOTE } from './mail-inbound-clean';

const PERSON = { userId: '00000000-0000-4000-8000-000000000101', email: 'person@example.org', name: 'Person One' };

beforeEach(() => {
  w.messages = []; w.deliver = []; w.failFor = new Map(); w.updates = [];
  w.resolve = () => [PERSON];
  w.heads = new Map(); w.unrouted = []; w.unroutedFails = false;
  resetUnroutedNotice();
});

describe('a message the database refuses for its data', () => {
  it('is stored as its plain text, and the poll goes on to the messages after it', async () => {
    w.messages = [{ uid: 11, subject: 'first' }, { uid: 12, subject: 'refused' }, { uid: 13, subject: 'after' }];
    w.failFor.set('refused', [pgError('22021', 'invalid byte sequence for encoding "UTF8": 0x00')]);
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: true, fetched: 3, delivered: 3 });
    const forRefused = w.deliver.filter((d) => d.subject === 'refused');
    expect(forRefused).toHaveLength(2);
    expect(forRefused[1].bodyHtml).toBe('');
    expect(forRefused[1].bodyText.startsWith(MINIMAL_COPY_NOTE)).toBe(true);
    expect(forRefused[1].rfcMessageId).toBe('<refused@example.org>');
    expect(w.deliver.map((d) => d.subject)).toContain('after');
    // The poll's place moved past all three.
    expect(w.updates).toEqual([[13]]);
  });

  it('still stops where it is when even the plain text is refused', async () => {
    w.messages = [{ uid: 11, subject: 'refused' }, { uid: 12, subject: 'after' }];
    w.failFor.set('refused', [pgError('22021', 'x'), pgError('22021', 'x')]);
    const r = await pollImapInbox({ limit: 100 });
    expect(r.ok).toBe(false);
    expect(r.diagnostic).toMatchObject({ code: 'IMAP_MESSAGE_PERSISTENCE_FAILED', stage: 'message_delivery', sqlState: '22021' });
    expect(w.deliver.map((d) => d.subject)).not.toContain('after');
    expect(w.updates).toEqual([[10]]);
  });
});

describe('any other failure to store a message', () => {
  it('stops the poll before it, keeps its place, and names the SQLSTATE', async () => {
    w.messages = [{ uid: 11, subject: 'first' }, { uid: 12, subject: 'blocked' }, { uid: 13, subject: 'after' }];
    w.failFor.set('blocked', [pgError('08006', 'connection failure')]);
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: false, fetched: 2, delivered: 1 });
    expect(r.diagnostic).toMatchObject({ code: 'IMAP_MESSAGE_PERSISTENCE_FAILED', sqlState: '08006' });
    // Not retried as a plain copy: a passing failure must never skip a message.
    expect(w.deliver.filter((d) => d.subject === 'blocked')).toHaveLength(1);
    expect(w.updates).toEqual([[11]]);
  });

  it('says nothing it does not know: no SQLSTATE when the error carries none', async () => {
    w.messages = [{ uid: 11, subject: 'blocked' }];
    w.failFor.set('blocked', [new Error('something else')]);
    const r = await pollImapInbox({ limit: 100 });
    expect(r.ok).toBe(false);
    expect(r.diagnostic && 'sqlState' in r.diagnostic).toBe(false);
  });
});

describe('an ordinary poll', () => {
  it('delivers each message once and moves its place to the last', async () => {
    w.messages = [{ uid: 11, subject: 'a' }, { uid: 12, subject: 'b' }];
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: true, fetched: 2, delivered: 2 });
    expect(w.deliver.map((d) => d.subject)).toEqual(['a', 'b']);
    expect(w.updates).toEqual([[12]]);
  });
});

describe('a message for an address nobody holds', () => {
  // Params of the unrouted INSERT: [keep days, door, from, addresses, delivered, subject, message id].
  const nobodyHolds = (addr: string) => (addr === 'person@example.org' ? [PERSON] : []);

  it('is written down once, the poll goes on, and its place moves past it', async () => {
    w.resolve = nobodyHolds;
    w.messages = [{ uid: 11, subject: 'lost' }, { uid: 12, subject: 'after' }];
    w.heads.set('lost', { to: ['Nobody@example.org'], cc: [] });
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: true, fetched: 2, delivered: 1 });
    expect(w.deliver.map((d) => d.subject)).toEqual(['after']);
    expect(w.unrouted).toEqual([[180, 'imap', 'sender@example.org', 'nobody@example.org', 0, 'lost', '<lost@example.org>']]);
    expect(w.updates).toEqual([[12]]);
  });

  it('is written down with the people it did reach counted, when only one of its addresses is held', async () => {
    w.resolve = nobodyHolds;
    w.messages = [{ uid: 11, subject: 'half' }];
    w.heads.set('half', { to: ['person@example.org'], cc: ['stranger@example.org'] });
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: true, delivered: 1 });
    expect(w.unrouted).toEqual([[180, 'imap', 'sender@example.org', 'stranger@example.org', 1, 'half', '<half@example.org>']]);
  });

  it('is written down when what the address resolves to has no account', async () => {
    w.resolve = () => [{ userId: null, email: 'empty@example.org', name: null }];
    w.messages = [{ uid: 11, subject: 'empty' }];
    w.heads.set('empty', { to: ['empty@example.org'], cc: [] });
    await pollImapInbox({ limit: 100 });
    expect(w.deliver).toEqual([]);
    expect(w.unrouted.map((p) => p[3])).toEqual(['empty@example.org']);
  });

  it('is written down with no address when it came as a blind copy', async () => {
    w.messages = [{ uid: 11, subject: 'blind' }];
    w.heads.set('blind', { to: [], cc: [] });
    await pollImapInbox({ limit: 100 });
    expect(w.unrouted).toEqual([[180, 'imap', 'sender@example.org', '', 0, 'blind', '<blind@example.org>']]);
  });

  it('writes nothing when every address is held', async () => {
    w.messages = [{ uid: 11, subject: 'fine' }];
    w.heads.set('fine', { to: ['person@example.org'], cc: ['person@example.org'] });
    await pollImapInbox({ limit: 100 });
    expect(w.deliver).toHaveLength(1);
    expect(w.unrouted).toEqual([]);
  });

  it('never stops the poll or holds its place when the record cannot be written', async () => {
    w.resolve = nobodyHolds;
    w.unroutedFails = true;
    w.messages = [{ uid: 11, subject: 'lost' }, { uid: 12, subject: 'after' }];
    w.heads.set('lost', { to: ['nobody@example.org'], cc: [] });
    const r = await pollImapInbox({ limit: 100 });
    expect(r).toMatchObject({ ok: true, fetched: 2, delivered: 1 });
    expect(w.updates).toEqual([[12]]);
  });

  it('is not written while a delivery on the same message has failed, so the retry writes it once', async () => {
    w.resolve = nobodyHolds;
    w.messages = [{ uid: 11, subject: 'stuck' }];
    w.heads.set('stuck', { to: ['nobody@example.org', 'person@example.org'], cc: [] });
    w.failFor.set('stuck', [pgError('08006', 'connection failure')]);
    const r = await pollImapInbox({ limit: 100 });
    expect(r.ok).toBe(false);
    expect(w.unrouted).toEqual([]);
    expect(w.updates).toEqual([[10]]);
  });
});

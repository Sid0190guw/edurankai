// Who an arriving message goes to when the mail platform's tables are only partly there, and what the
// delivery writes (src/lib/mail.ts: resolveInboundRecipients, deliverInbound). A fake database answers
// by the statement it is asked; no database is opened.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const w = vi.hoisted(() => {
  process.env.MAIL_DOMAIN = 'example.org';
  return {
    sent: [] as { text: string; params: any[] }[],
    configured: null as any,          // what the configured lookup does: an error to throw, or rows
    domainsTable: true,
    verified: false as boolean | 'old-columns' | 'fails',
    anyDomain: false,
    partial: { mailboxes: true, addresses: true, aliases: true, alias_targets: false, members: true, organization_members: true, organizations: true },
    legacyUser: { id: '00000000-0000-4000-8000-000000000101', name: 'Person One', email: 'person@example.org', mailbox_address: 'person@example.org', internal_handle: null } as any,
    tx: [] as { text: string; params: any[] }[],
  };
});

const dialect = new PgDialect();
const read = (q: any) => { const r = dialect.sqlToQuery(q); return { text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params }; };
const pgError = (code: string, message: string) => Object.assign(new Error('Failed query: ...'), { cause: { code, message } });

vi.mock('@/lib/schema-bootstrap', () => ({ operatorRun: () => false }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const s = read(q);
      w.sent.push(s);
      const t = s.text;
      if (t.includes('WITH targets AS')) {
        if (w.configured instanceof Error) throw w.configured;
        return w.configured || [];
      }
      if (t.includes("to_regclass('public.mp_domains')")) return [{ present: w.domainsTable }];
      if (t.includes("status = 'verified' AND purpose IN")) {
        if (w.verified === 'old-columns') throw pgError('42703', 'column "purpose" does not exist');
        if (w.verified === 'fails') throw pgError('08006', 'connection failure');
        return [{ verified: w.verified === true }];
      }
      if (t.includes('SELECT EXISTS (SELECT 1 FROM mp_domains) AS recorded')) return [{ recorded: w.anyDomain }];
      if (t.includes("to_regclass('public.mp_mailboxes')")) return [w.partial];
      if (t.includes('FROM users') && t.includes('lower(mailbox_address) =')) return w.legacyUser ? [w.legacyUser] : [];
      return [];
    },
    transaction: async (fn: any) => fn({
      execute: async (q: any) => {
        const s = read(q);
        w.tx.push(s);
        if (s.text.startsWith('INSERT INTO mail_messages')) return [{ id: '00000000-0000-4000-8000-000000000900' }];
        return [];
      },
    }),
  },
}));
vi.mock('@/lib/mail-advanced', () => ({ ensureMailAdvancedSchema: async () => {}, applyRulesToMessage: async () => ({ actions: [] }) }));
vi.mock('@/lib/push', () => ({ pushNotify: { inboundMail: async () => {} } }));

import { resolveInboundRecipients, deliverInbound } from './mail';

const NUL = String.fromCharCode(0);
const ADDRESS = 'person@example.org';
const legacyAsked = () => w.sent.some((s) => s.text.includes('FROM users') && s.text.includes('lower(mailbox_address) ='));

beforeEach(() => {
  w.sent = []; w.tx = [];
  w.configured = null; w.domainsTable = true; w.verified = false; w.anyDomain = false;
  w.partial = { mailboxes: true, addresses: true, aliases: true, alias_targets: false, members: true, organization_members: true, organizations: true };
  w.legacyUser = { id: '00000000-0000-4000-8000-000000000101', name: 'Person One', email: 'person@example.org', mailbox_address: 'person@example.org', internal_handle: null };
});

describe('an arriving message when the mail platform is only partly set up', () => {
  it('goes to the company address when a table is missing and no receiving domain is verified', async () => {
    w.configured = pgError('42P01', 'relation "mp_alias_targets" does not exist');
    const r = await resolveInboundRecipients(ADDRESS);
    expect(r).toEqual([{ userId: '00000000-0000-4000-8000-000000000101', email: 'person@example.org', name: 'Person One' }]);
  });

  it('does the same when the tables are older than the lookup (a missing column)', async () => {
    w.configured = pgError('42703', 'column d.purpose does not exist');
    w.domainsTable = false;
    const r = await resolveInboundRecipients(ADDRESS);
    expect(r.map((x) => x.userId)).toEqual(['00000000-0000-4000-8000-000000000101']);
  });

  it('does the same when the domains table holds nothing verified for receiving', async () => {
    w.configured = pgError('42P01', 'relation "mp_alias_targets" does not exist');
    w.verified = false;
    expect((await resolveInboundRecipients(ADDRESS)).length).toBe(1);
    // It asked for a verified receiving domain, not merely any row.
    expect(w.sent.some((s) => s.text.includes("status = 'verified' AND purpose IN ('receiving', 'both')"))).toBe(true);
  });

  it('still refuses when a receiving domain IS verified, so configured routing is never bypassed', async () => {
    w.configured = pgError('42P01', 'relation "mp_alias_targets" does not exist');
    w.verified = true;
    await expect(resolveInboundRecipients(ADDRESS)).rejects.toThrow(/refusing legacy inbound fallback/);
    expect(legacyAsked()).toBe(false);
  });

  it('on domain columns older than that test, refuses when the table holds any row, and not when it is empty', async () => {
    w.configured = pgError('42703', 'column a.purpose does not exist');
    w.verified = 'old-columns';
    w.anyDomain = true;
    await expect(resolveInboundRecipients(ADDRESS)).rejects.toThrow(/refusing legacy inbound fallback/);
    w.anyDomain = false;
    expect((await resolveInboundRecipients(ADDRESS)).length).toBe(1);
  });

  it('refuses when whether a domain is verified could not be read', async () => {
    w.configured = pgError('42P01', 'relation "mp_alias_targets" does not exist');
    w.verified = 'fails';
    await expect(resolveInboundRecipients(ADDRESS)).rejects.toThrow(/could not be checked/);
    expect(legacyAsked()).toBe(false);
  });

  it('throws on a failure that is not the schema, without asking anything else', async () => {
    w.configured = pgError('08006', 'connection failure');
    await expect(resolveInboundRecipients(ADDRESS)).rejects.toThrow();
    expect(w.sent.some((s) => s.text.includes("to_regclass('public.mp_domains')"))).toBe(false);
    expect(legacyAsked()).toBe(false);
  });

  it('with every platform table missing, still uses the company address as before', async () => {
    w.configured = pgError('42P01', 'relation "mp_email_addresses" does not exist');
    w.domainsTable = false;
    w.partial = { mailboxes: false, addresses: false, aliases: false, alias_targets: false, members: false, organization_members: false, organizations: false };
    expect((await resolveInboundRecipients(ADDRESS)).length).toBe(1);
  });

  it('answers nobody, not a guess, for an address nobody holds', async () => {
    w.configured = pgError('42P01', 'relation "mp_alias_targets" does not exist');
    w.legacyUser = null;
    expect(await resolveInboundRecipients(ADDRESS)).toEqual([]);
  });

  it('keeps a configured match when the lookup runs', async () => {
    w.configured = [{ mailbox_id: 'mb-1', is_active: true, mailbox_deleted_at: null, organization_status: 'active', user_id: '00000000-0000-4000-8000-000000000202', user_name: 'Shared Two', user_email: 'two@example.org' }];
    const r = await resolveInboundRecipients(ADDRESS);
    expect(r.map((x) => x.userId)).toEqual(['00000000-0000-4000-8000-000000000202']);
    expect(legacyAsked()).toBe(false);
  });
});

// THE STATEMENT ITSELF, BECAUSE A FAKE DATABASE ACCEPTS ANY STATEMENT. One arm of the configured lookup
// selected a bare `id` from three joined tables that each have one. Postgres refuses that statement
// before it reads a row (42702, "column reference "id" is ambiguous"), so once the mail-platform tables
// existed every arriving message failed here, and the scheduled poll on 30 December, the first after
// #96, stopped on it with sqlstate=42702. The fake above answered it with rows. These read the text
// the code sends instead: every column it selects names its table, and no column is a bare `id`.
describe('the configured lookup as Postgres reads it', () => {
  const lookupText = async () => {
    w.configured = [];
    await resolveInboundRecipients(ADDRESS);
    const s = w.sent.find((x) => x.text.includes('WITH targets AS'));
    expect(s).toBeTruthy();
    return s!.text;
  };

  it('names the table of every column it selects, in each arm and in the outer select', async () => {
    const text = await lookupText();
    const lists = [...text.matchAll(/SELECT (.+?) FROM /g)].map((m) => m[1]);
    // Six arms, the outer select, and the two EXISTS checks.
    expect(lists.length).toBe(9);
    for (const list of lists) {
      for (const item of list.split(', ')) {
        expect(item, 'in: SELECT ' + list).toMatch(/^(1|[a-z_]+\.[a-z_]+( AS [a-z_]+)?)$/);
      }
    }
  });

  it('never refers to a bare id, which every one of its tables has', async () => {
    const text = await lookupText();
    expect(text.match(/(^|[^.\w])id\b/g)).toBeNull();
    // The arm that broke: the mailbox found by its own primary address.
    expect(text).toContain('SELECT m.id AS mailbox_id FROM mp_mailboxes m JOIN mp_organizations o');
  });
});

describe('what the delivery writes', () => {
  it('stores a message with a NUL character and over-long headers, cleaned to fit', async () => {
    await deliverInbound({
      userId: '00000000-0000-4000-8000-000000000101', email: 'person@example.org', name: 'Person One',
      fromEmail: 'sender@example.org', fromName: 'Sender' + NUL, subject: 'Hello' + NUL + ' there',
      bodyText: 'Body' + NUL + ' text', bodyHtml: '<p>Body' + NUL + '</p>',
      rfcMessageId: '<m1@example.org>', inReplyTo: '<a@example.org> ' + '<' + 'b'.repeat(400) + '@example.org>',
    });
    const insert = w.tx.find((s) => s.text.startsWith('INSERT INTO mail_messages'));
    expect(insert).toBeTruthy();
    for (const p of insert!.params) expect(String(p ?? '')).not.toContain(NUL);
    expect(insert!.params).toContain('Hello there');
    expect(insert!.params).toContain('Body text');
    // In-Reply-To is the first id, which fits its column.
    expect(insert!.params).toContain('<a@example.org>');
    for (const p of insert!.params) if (typeof p === 'string' && p.startsWith('<')) expect(p.length).toBeLessThanOrEqual(255);
    // Threading looked the reply up by that same id.
    expect(w.sent.some((s) => s.text.includes('WHERE rfc_message_id =') && s.params.includes('<a@example.org>'))).toBe(true);
  });
});

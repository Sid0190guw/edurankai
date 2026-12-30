// src/lib/mail-unrouted.test.ts — recording a message that arrived for nobody (src/lib/mail-unrouted.ts).
// The database is a stand-in that records each statement; nothing is opened.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const w = vi.hoisted(() => ({
  statements: [] as { sql: string; params: unknown[] }[],
  answer: (() => [{ id: 'u1' }]) as () => unknown,
}));
const dialect = new PgDialect();
const pgError = (code: string, message: string) => Object.assign(new Error('Failed query: INSERT INTO mail_inbound_unrouted ...'), { cause: { code, message } });

vi.mock('@/lib/db', () => ({
  db: {
    execute: (q: any) => {
      const r = dialect.sqlToQuery(q);
      w.statements.push({ sql: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
      return w.answer();
    },
  },
}));

import { recordUnroutedArrival, resetUnroutedNotice } from './mail-unrouted';

const ARRIVAL = {
  door: 'imap' as const, fromEmail: 'sender@example.org', addresses: ['nobody@example.org'], delivered: 0,
  subject: 'Private subject line', rfcMessageId: '<m1@example.org>',
};

let errors: unknown[][] = [];
beforeEach(() => {
  w.statements = [];
  w.answer = () => [{ id: 'u1' }];
  resetUnroutedNotice();
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a); });
});

describe('recording an arrival that reached nobody', () => {
  it('is one statement: it removes rows past their time and inserts this one once, keyed by its message id', async () => {
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: true });
    expect(w.statements).toHaveLength(1);
    const s = w.statements[0];
    expect(s.sql).toBe(
      'WITH pruned AS ( DELETE FROM mail_inbound_unrouted WHERE arrived_at < NOW() - make_interval(days => $1::int) ) '
      + 'INSERT INTO mail_inbound_unrouted (door, from_email, addresses, delivered, subject, rfc_message_id) '
      + 'VALUES ($2, $3, $4, $5, $6, $7) ON CONFLICT (rfc_message_id) DO NOTHING RETURNING id',
    );
    expect(s.params).toEqual([180, 'imap', 'sender@example.org', 'nobody@example.org', 0, 'Private subject line', '<m1@example.org>']);
  });

  it('answers duplicate when the message is already recorded, as on a second read of the mailbox', async () => {
    w.answer = () => [];
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: false, why: 'duplicate' });
  });

  it('reads a driver answer in either shape', async () => {
    w.answer = () => ({ rows: [{ id: 'u1' }] });
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: true });
  });

  it('writes nothing without a message id to key the row by', async () => {
    expect(await recordUnroutedArrival({ ...ARRIVAL, rfcMessageId: '' })).toEqual({ recorded: false, why: 'no-message-id' });
    expect(w.statements).toEqual([]);
  });

  it('says once per server, not per message, that its table does not exist yet', async () => {
    w.answer = () => Promise.reject(pgError('42P01', 'relation "mail_inbound_unrouted" does not exist'));
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: false, why: 'not-set-up' });
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: false, why: 'not-set-up' });
    expect(errors).toHaveLength(1);
    expect(String(errors[0][0])).toContain('Create module tables on /admin/setup creates it');
  });

  it('never throws: any other failure is answered as not recorded, with the database\'s own reason', async () => {
    w.answer = () => Promise.reject(pgError('57014', 'canceling statement due to statement timeout'));
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: false, why: 'failed', error: 'canceling statement due to statement timeout' });
    w.answer = () => { throw new Error('the pool is closed'); };
    expect(await recordUnroutedArrival(ARRIVAL)).toEqual({ recorded: false, why: 'failed', error: 'the pool is closed' });
  });

  it('never puts the addresses or the subject in a log line', async () => {
    w.answer = () => Promise.reject(pgError('57014', 'timeout'));
    await recordUnroutedArrival(ARRIVAL);
    const logged = JSON.stringify(errors);
    expect(logged).not.toContain('nobody@example.org');
    expect(logged).not.toContain('sender@example.org');
    expect(logged).not.toContain('Private subject line');
  });

  it('never throws even when the arrival itself cannot be read', async () => {
    const hostile = { ...ARRIVAL, addresses: null as any };
    Object.defineProperty(hostile, 'rfcMessageId', { get() { throw new Error('unreadable'); } });
    expect(await recordUnroutedArrival(hostile)).toEqual({ recorded: false, why: 'failed', error: 'unreadable' });
    expect(w.statements).toEqual([]);
  });
});

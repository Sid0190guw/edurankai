// The link that gets somebody back in: how long it lasts is what the mail says, and staff may send one.
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ sent: [] as { text: string; params: unknown[] }[], mails: [] as any[] }));
vi.mock('@/lib/db', () => ({ db: { execute: async (q: any) => { const r = new PgDialect().sqlToQuery(q); state.sent.push({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params }); return []; } } }));
vi.mock('@/lib/email', () => ({ sendEmail: async (m: any) => { state.mails.push(m); return { ok: true }; } }));
import { RECOVERY_TTL_MINUTES, STAFF_LINK_TTL_MINUTES, issueAndMailReset, ttlWords } from './recovery';

const who = { id: '11111111-1111-4111-8111-111111111111', email: 'asha@example.com', name: 'Asha' };
const minutes = () => state.sent.find((q) => q.text.startsWith('INSERT INTO auth_recovery_token'))!.params.at(-1);
beforeEach(() => { state.sent = []; state.mails = []; });

describe('the recovery link', () => {
  it('asked for on the site: thirty minutes, and the mail says so', async () => {
    expect(await issueAndMailReset(who, { method: 'dob' })).toBe('sent');
    expect(minutes()).toBe(RECOVERY_TTL_MINUTES);
    expect(state.mails[0].text).toContain('within 30 minutes');
    expect(state.mails[0].text).toContain('Someone asked to reset the password');
  });

  it('sent by a colleague: a day, and it does not read like a warning', async () => {
    await issueAndMailReset(who, { method: 'staff_help', ttlMinutes: STAFF_LINK_TTL_MINUTES, byStaff: true });
    expect(minutes()).toBe(1440);
    expect(state.mails[0].text).toContain('within 24 hours');
    expect(state.mails[0].text).toContain('Our team has sent you this link');
    expect(state.mails[0].subject).toBe('Your EduRankAI sign-in link');
  });

  it('never lasts longer than a day, and the link is never in the database', async () => {
    await issueAndMailReset(who, { ttlMinutes: 99999 });
    expect(minutes()).toBe(1440);
    const token = /token=([\w-]+)/.exec(state.mails[0].text)![1];
    expect(JSON.stringify(state.sent)).not.toContain(token);
  });

  it('says hours when it means hours', () => {
    expect([ttlWords(30), ttlWords(60), ttlWords(90), ttlWords(120), ttlWords(1440)]).toEqual(['30 minutes', '60 minutes', '90 minutes', '2 hours', '24 hours']);
  });
});

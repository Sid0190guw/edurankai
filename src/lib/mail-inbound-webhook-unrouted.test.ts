// The forwarding webhook (POST /api/mail/inbound) and a message for an address nobody holds. The mail
// module, the signature check and the recorder are stand-ins; nothing is opened.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PERSON = { userId: '00000000-0000-4000-8000-000000000101', email: 'person@example.org', name: 'Person One' };
const w = vi.hoisted(() => ({
  resolve: (_addr: string): any[] => [],
  delivered: [] as any[],
  recorded: [] as any[],
}));

vi.mock('@/lib/mail', () => ({
  parseAddressList: (v: unknown) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  resolveInboundRecipients: async (addr: string) => w.resolve(addr),
  ensureMailSchema: async () => {},
  getMailConfig: async () => ({ readError: '', secretErrors: {}, inboundSecret: 'shared' }),
  deliverInbound: async (d: any) => { w.delivered.push(d); return { messageId: 'm', threadId: 't', ruleActions: [] }; },
}));
vi.mock('@/lib/mailops/webhook', () => ({
  verifyInbound: async () => ({ ok: true, legacy: false, scheme: 'hmac' }),
  LEGACY_SECRET_HEADER: 'x-mail-secret',
}));
vi.mock('@/lib/mail-unrouted', () => ({
  recordUnroutedArrival: async (a: any) => { w.recorded.push(a); return { recorded: true }; },
}));

import { POST } from '../pages/api/mail/inbound';

async function send(body: Record<string, unknown>) {
  const request = new Request('https://www.example.org/api/mail/inbound', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const res = await POST({ request } as any);
  return { status: res.status, json: await res.json() };
}

const BASE = { from: 'outside@example.org', fromName: 'Outside', subject: 'Hello', text: 'Hi', messageId: '<w1@example.org>' };

beforeEach(() => {
  w.resolve = (addr) => (addr === 'person@example.org' ? [PERSON] : []);
  w.delivered = [];
  w.recorded = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a message for an address nobody holds, through the webhook', () => {
  it('is written down, and the answer is what it always was', async () => {
    const r = await send({ ...BASE, to: 'nobody@example.org' });
    expect(r).toEqual({ status: 200, json: { ok: true, delivered: 0, unresolved: ['nobody@example.org'] } });
    expect(w.recorded).toEqual([{
      door: 'webhook', fromEmail: 'outside@example.org', addresses: ['nobody@example.org'], delivered: 0,
      subject: 'Hello', rfcMessageId: '<w1@example.org>',
    }]);
  });

  it('is written down with the people it did reach counted', async () => {
    const r = await send({ ...BASE, to: 'person@example.org, nobody@example.org' });
    expect(r.json).toEqual({ ok: true, delivered: 1, unresolved: ['nobody@example.org'] });
    expect(w.delivered).toHaveLength(1);
    expect(w.recorded).toMatchObject([{ addresses: ['nobody@example.org'], delivered: 1 }]);
  });

  it('counts an address that resolves to no account as reaching nobody, while the answer keeps its own meaning', async () => {
    w.resolve = () => [{ userId: null, email: 'empty@example.org', name: null }];
    const r = await send({ ...BASE, to: 'empty@example.org' });
    expect(r.json).toEqual({ ok: true, delivered: 0, unresolved: [] });
    expect(w.recorded).toMatchObject([{ addresses: ['empty@example.org'], delivered: 0 }]);
  });

  it('writes nothing when every address is held', async () => {
    await send({ ...BASE, to: 'person@example.org' });
    expect(w.recorded).toEqual([]);
  });
});

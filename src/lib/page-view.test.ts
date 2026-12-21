// A page view may be lost. It may not hold a visitor, the server's database connections, or the
// circuit breaker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const execute = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ db: { execute } }));

import { POST } from '@/pages/api/track';
import { PAGE_VIEWS_AT_ONCE, PAGE_VIEW_MS, writePageView } from './page-view';
import { dbCircuitOpen, dbCircuitState, withDbTimeout } from './db-timeout';

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A statement the database answers when the test says so. */
function held() {
  let answer: () => void = () => {};
  const p = new Promise<void>((r) => { answer = r; });
  return { send: vi.fn(() => p), answer };
}

async function resetCircuit() {
  process.env.DB_CIRCUIT_COOLDOWN_MS = '1';
  await settle(5);
  dbCircuitState();
  delete process.env.DB_CIRCUIT_COOLDOWN_MS;
  await withDbTimeout(Promise.resolve(1), 'test.reset', 500);
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await resetCircuit();
});
afterEach(async () => { await resetCircuit(); vi.restoreAllMocks(); execute.mockReset(); });

describe('writePageView', () => {
  it('never waits longer than three seconds', () => {
    expect(PAGE_VIEW_MS).toBeLessThanOrEqual(3000);
  });

  it('sends the statements in order, one at a time', async () => {
    const first = held();
    const second = vi.fn(async () => {});
    const done = writePageView([first.send, second], 500);
    await settle(5);
    expect(second).not.toHaveBeenCalled();
    first.answer();
    expect(await done).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a failed statement is an answer, not an error, and the rest are not sent', async () => {
    const second = vi.fn(async () => {});
    expect(await writePageView([async () => { throw new Error('no such table'); }, second], 500)).toBe(false);
    expect(second).not.toHaveBeenCalled();
  });

  it('answers at the limit, and sends nothing more even if the database answers later', async () => {
    const first = held();
    const second = vi.fn(async () => {});
    const started = Date.now();
    expect(await writePageView([first.send, second], 30)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
    first.answer();
    await settle(5);
    expect(second).not.toHaveBeenCalled();
  });

  it('sends nothing while the circuit breaker is open', async () => {
    process.env.DB_CIRCUIT_OPEN_AFTER = '1';
    await withDbTimeout(new Promise(() => {}), 'test.opener', 5).catch(() => {});
    delete process.env.DB_CIRCUIT_OPEN_AFTER;
    const send = vi.fn(async () => {});
    expect(await writePageView([send])).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('never opens the circuit breaker itself', async () => {
    for (let i = 0; i < 5; i++) {
      const slow = held();
      expect(await writePageView([slow.send], 5)).toBe(false);
      slow.answer();
      await settle(1);
    }
    expect(dbCircuitOpen()).toBe(false);
  });

  it('leaves the other connections free: past the limit a page view is dropped, until one is released', async () => {
    const stuck = Array.from({ length: PAGE_VIEWS_AT_ONCE }, held);
    for (const s of stuck) expect(await writePageView([s.send], 5)).toBe(false);
    const extra = vi.fn(async () => {});
    expect(await writePageView([extra])).toBe(false);
    expect(extra).not.toHaveBeenCalled();
    for (const s of stuck) s.answer();
    await settle(1);
    expect(await writePageView([extra])).toBe(true);
  });
});

describe('POST /api/track', () => {
  const body = { page: '/careers', referrer: 'https://www.linkedin.com/jobs', sessionId: 's1', deviceType: 'mobile', browser: 'b', os: 'o', duration: 1200, deviceInfo: { screen: '390x844', cores: '8' } };
  const call = (payload: string) => POST({
    request: new Request('https://example.test/api/track', { method: 'POST', body: payload, headers: { 'x-vercel-ip-country': 'IN' } }),
    clientAddress: '203.0.113.7',
    locals: { user: null },
  } as any) as Promise<Response>;

  it('writes the view and the session, and answers ok', async () => {
    execute.mockResolvedValue([]);
    const res = await call(JSON.stringify(body));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ ok: true });
    const sent = execute.mock.calls.map(([q]) => new PgDialect().sqlToQuery(q));
    expect(sent.map((q) => q.sql.trim().split(/\s+/).slice(0, 3).join(' '))).toEqual(['INSERT INTO analytics_pageviews', 'INSERT INTO analytics_sessions']);
    // The visitor's address is never written as it is.
    for (const q of sent) expect(q.params).not.toContain('203.0.113.7');
  });

  it('a view with no session writes the one row', async () => {
    execute.mockResolvedValue([]);
    const res = await call(JSON.stringify({ page: '/' }));
    expect(await res.json()).toEqual({ ok: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('answers the same shape, and not an error, when the write fails or the request is malformed', async () => {
    execute.mockRejectedValue(new Error('down'));
    for (const payload of [JSON.stringify(body), 'not json']) {
      const res = await call(payload);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: false });
    }
  });
});

// src/pages/api/mail/copies/flush.test.ts — the "send the copies that are due now" nudge.
//
// What is checked is what this endpoint adds to the engine (src/lib/mail-copies.ts, tested on its own): that the
// mailbox guard runs first and a refusal runs nothing, that the run gets its own budget, and that the answer
// carries counts only, so no caller learns anything about anyone's mail from it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ deny: vi.fn(), run: vi.fn() }));

vi.mock('@/lib/auth/mail-access', () => ({ denyMailApi: (...a: any[]) => state.deny(...a) }));
vi.mock('@/lib/mail-copies', () => ({ runCopies: (...a: any[]) => state.run(...a) }));

import * as endpoint from './flush';
import { FLUSH_BUDGET_MS } from '@/lib/mail-copies-rule';

const RUN = { ran: true, stopped: null, sent: 2, skipped: 1, retrying: 0, failed: 0, deferred: 0, error: null };
const locals = { user: { id: 'u1', role: 'employee' } };
const call = () => endpoint.POST({ locals, request: new Request('https://example.test/api/mail/copies/flush', { method: 'POST' }) } as any);

beforeEach(() => {
  state.deny.mockReset();
  state.run.mockReset();
  state.deny.mockResolvedValue(null);
  state.run.mockResolvedValue(RUN);
});

describe('/api/mail/copies/flush', () => {
  it('asks the mailbox guard first, by name, and a refusal runs nothing', async () => {
    for (const status of [401, 403]) {
      const refusal = new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status });
      state.deny.mockResolvedValueOnce(refusal);
      const response = await call();
      expect(response).toBe(refusal);
    }
    expect(state.deny).toHaveBeenCalledWith(locals, { label: 'mail.copies.flush' });
    expect(state.run).not.toHaveBeenCalled();
  });

  it('runs the copies with its own budget once the guard has let the caller through', async () => {
    const response = await call();
    expect(state.deny.mock.invocationCallOrder[0]).toBeLessThan(state.run.mock.invocationCallOrder[0]);
    expect(state.run).toHaveBeenCalledWith({ budgetMs: FLUSH_BUDGET_MS });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers with counts only, never the reason text the engine keeps for its own log', async () => {
    state.run.mockResolvedValue({ ...RUN, stopped: 'busy', error: 'a reason naming nobody, kept in the log' });
    const response = await call();
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ ok: true, ran: true, stopped: 'busy', sent: 2, skipped: 1, retrying: 0, failed: 0, deferred: 0 });
    expect(text).not.toContain('reason');
  });

  it('a switched-off or idle run is not a failure', async () => {
    for (const stopped of ['switch-off', 'not-set-up', 'no-transport', 'time', null]) {
      state.run.mockResolvedValue({ ...RUN, ran: stopped === null, stopped, sent: 0, skipped: 0 });
      const response = await call();
      expect(response.status).toBe(200);
      expect((await response.json()).stopped).toBe(stopped);
    }
  });

  it('a run the database stopped is a 503 that says only that it did not happen', async () => {
    state.run.mockResolvedValue({ ...RUN, stopped: 'failed', sent: 1, error: 'relation x does not exist' });
    const response = await call();
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, ran: true, sent: 1, error: 'Copies could not be sent just now.' });
    expect(text).not.toContain('relation');
  });

  it('is POST only: a link or a prefetch cannot start a run', () => {
    expect(typeof endpoint.POST).toBe('function');
    expect(Object.keys(endpoint).sort()).toEqual(['POST']);
  });
});

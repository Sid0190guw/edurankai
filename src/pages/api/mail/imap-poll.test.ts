import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ poll: vi.fn(), copies: vi.fn() }));

vi.mock('@/lib/mail-imap', () => ({ pollImapInbox: (...args: any[]) => state.poll(...args) }));
vi.mock('@/lib/auth/permissions', () => ({ can: () => false }));
// The copies run after the poll (src/lib/mail-copies.ts) is its own engine with its own tests; here only what
// this endpoint does with it is checked: when it runs, with how much time, and that it never moves the status.
vi.mock('@/lib/mail-copies', () => ({ runCopies: (...args: any[]) => state.copies(...args) }));

import { GET, POST } from './imap-poll';

const previousCronSecret = process.env.CRON_SECRET;

function context(method: 'GET' | 'POST' = 'GET') {
  return {
    request: new Request('https://example.test/api/mail/imap-poll', {
      method,
      headers: { authorization: 'Bearer test-cron-secret' },
    }),
    locals: { user: null },
  } as any;
}

const QUIET_RUN = { ran: true, stopped: null, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null };

beforeEach(() => {
  process.env.CRON_SECRET = 'test-cron-secret';
  state.poll.mockReset();
  state.copies.mockReset();
  state.copies.mockResolvedValue(QUIET_RUN);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (previousCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousCronSecret;
});

describe('/api/mail/imap-poll', () => {
  it('returns a failing HTTP status and safe diagnostics when the poll fails', async () => {
    state.poll.mockResolvedValue({
      ok: false,
      fetched: 0,
      delivered: 0,
      error: 'The IMAP server rejected authentication.',
      diagnostic: { code: 'IMAP_AUTH_REJECTED', stage: 'authentication', command: 'LOGIN', protocolStatus: 'NO' },
    });

    const response = await GET(context());

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      diagnostic: { code: 'IMAP_AUTH_REJECTED', stage: 'authentication', command: 'LOGIN', protocolStatus: 'NO' },
    });
  });

  it('keeps successful polls at HTTP 200', async () => {
    state.poll.mockResolvedValue({ ok: true, fetched: 2, delivered: 2 });

    const response = await POST(context('POST'));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, fetched: 2, delivered: 2 });
  });

  it('redacts unexpected driver exceptions from the poll response', async () => {
    state.poll.mockRejectedValue(new Error('private-user private-password provider response'));

    const response = await GET(context());
    const body = await response.text();

    expect(response.status).toBe(503);
    expect(body).not.toContain('private-user');
    expect(body).not.toContain('private-password');
    expect(body).not.toContain('provider response');
    expect(body).toContain('IMAP_OPERATION_FAILED');
  });

  it('does not let the scheduled workflow mask failed API responses or echo response bodies', () => {
    const workflow = readFileSync(new URL('../../../../.github/workflows/scheduled.yml', import.meta.url), 'utf8');

    expect(workflow).not.toMatch(/^\s*continue-on-error:\s*true\s*$/m);
    expect(workflow).toContain("jq -e '.ok == true'");
    expect(workflow).not.toMatch(/echo\s+['"]?BODY=/i);
  });
});

describe('/api/mail/imap-poll: copies to personal addresses after the poll', () => {
  const KEYS = ['deferred', 'failed', 'ran', 'retrying', 'sent', 'skipped', 'stopped'];

  it('runs the copies after a good poll and reports their counts, with no reason text, beside the poll', async () => {
    state.poll.mockResolvedValue({ ok: true, fetched: 1, delivered: 1 });
    state.copies.mockResolvedValue({ ...QUIET_RUN, sent: 3, skipped: 1, error: 'a reason that stays in the log' });

    const response = await POST(context('POST'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(state.copies).toHaveBeenCalledTimes(1);
    expect(state.poll.mock.invocationCallOrder[0]).toBeLessThan(state.copies.mock.invocationCallOrder[0]);
    expect(body).toMatchObject({ ok: true, fetched: 1, delivered: 1 });
    expect(Object.keys(body.copies).sort()).toEqual(KEYS);
    expect(body.copies).toMatchObject({ ran: true, stopped: null, sent: 3, skipped: 1 });
    expect(JSON.stringify(body)).not.toContain('a reason that stays in the log');
  });

  it('runs the copies when the poll fails too, and the status stays the poll\'s', async () => {
    state.poll.mockResolvedValue({ ok: false, fetched: 0, delivered: 0, error: 'The IMAP server rejected authentication.' });
    state.copies.mockResolvedValue({ ...QUIET_RUN, sent: 2 });

    const response = await GET(context());
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(state.copies).toHaveBeenCalledTimes(1);
    expect(body.ok).toBe(false);
    expect(body.copies.sent).toBe(2);
  });

  it('a copies run that fails, or throws, never turns a good poll into a failed answer', async () => {
    state.poll.mockResolvedValue({ ok: true, fetched: 0, delivered: 0 });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    state.copies.mockResolvedValue({ ...QUIET_RUN, ran: true, stopped: 'failed', error: 'x' });
    let response = await POST(context('POST'));
    expect(response.status).toBe(200);
    expect((await response.json()).copies.stopped).toBe('failed');

    state.copies.mockRejectedValue(new Error('private-user private-password'));
    response = await POST(context('POST'));
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(JSON.parse(text).copies).toEqual({ ran: false, stopped: 'failed', sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0 });
    expect(text).not.toContain('private');
  });

  it('gives the copies what is left of the ninety seconds after the poll, at most their own budget', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    state.poll.mockImplementation(async () => { now += 1_000; return { ok: true, fetched: 0, delivered: 0 }; });
    await POST(context('POST'));
    expect(state.copies).toHaveBeenLastCalledWith({ budgetMs: 25_000 });

    state.poll.mockImplementation(async () => { now += 70_000; return { ok: true, fetched: 0, delivered: 0 }; });
    await POST(context('POST'));
    expect(state.copies).toHaveBeenLastCalledWith({ budgetMs: 20_000 });
  });

  it('runs no copies when the poll has used nearly all the time, and says so', async () => {
    let now = 5_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    state.poll.mockImplementation(async () => { now += 88_000; return { ok: true, fetched: 4, delivered: 4 }; });

    const response = await GET(context());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(state.copies).not.toHaveBeenCalled();
    expect(body.copies).toEqual({ ran: false, stopped: 'time', sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0 });
  });

  it('an unauthorised call polls nothing and copies nothing', async () => {
    const response = await POST({ request: new Request('https://example.test/api/mail/imap-poll', { method: 'POST' }), locals: { user: null } } as any);

    expect(response.status).toBe(401);
    expect(state.poll).not.toHaveBeenCalled();
    expect(state.copies).not.toHaveBeenCalled();
  });
});

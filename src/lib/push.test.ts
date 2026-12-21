// The wiring around push-delivery.ts: what sendPushToUser() writes back, what it logs, and that it
// never fails the request that called it. The database and the push library are both stand-ins.
import { createECDH } from 'node:crypto';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const state = vi.hoisted(() => ({
  rows: [] as any[], readFails: false, writes: [] as string[], writeFails: false,
  send: (async () => {}) as (sub: any, data: string, opts: any) => Promise<unknown>,
}));

vi.mock('web-push', () => ({ default: { setVapidDetails: () => {}, sendNotification: (s: any, d: string, o: any) => state.send(s, d, o) } }));
vi.mock('@/lib/notifications-schema', () => ({ ensureNotificationsSchema: async () => {} }));
vi.mock('@/lib/db', () => {
  const write = (kind: string) => async () => {
    state.writes.push(kind);
    if (state.writeFails) throw Object.assign(new Error('Failed query: secret-endpoint'), { cause: { message: 'connection closed' } });
  };
  return {
    db: {
      execute: async () => [],
      select: () => ({ from: () => ({ where: async () => {
        if (state.readFails) throw Object.assign(new Error('Failed query: params: secret-user'), { cause: { message: 'relation does not exist' } });
        return state.rows;
      } }) }),
      update: () => ({ set: () => ({ where: write('update') }) }),
      delete: () => ({ where: write('delete') }),
    },
  };
});

const device = (id: string, host = 'fcm.googleapis.com/fcm/send') => ({
  id, userId: 'u', endpoint: 'https://' + host + '/secret-' + id, p256dh: 'p', auth: 'a', createdAt: new Date(), lastUsedAt: null,
});
const payload = { type: 'new_user', title: 'T', body: 'B', url: '/x' };

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('VAPID_PUBLIC_KEY', ecdh.getPublicKey().toString('base64url'));
  vi.stubEnv('VAPID_PRIVATE_KEY', ecdh.getPrivateKey().toString('base64url'));
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const lines: string[] = [];
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: any[]) => { lines.push(a.map(String).join(' ')); });
  const push = await import('./push');
  return { push, lines };
}

const refuseOld = async (s: any) => {
  if (s.endpoint.includes('old')) throw { statusCode: 403, body: 'the VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions.' };
};

beforeEach(() => { state.rows = []; state.readFails = false; state.writes = []; state.writeFails = false; state.send = async () => {}; });

describe('sending to stored devices', () => {
  it('removes the stale ones in one statement and logs one line without an endpoint', async () => {
    const { push, lines } = await load();
    state.rows = [device('good'), ...Array.from({ length: 30 }, (_, i) => device('old' + i))];
    state.send = refuseOld;
    await push.sendPushToUser('u', payload);
    expect(state.writes.sort()).toEqual(['delete', 'update']);
    expect(lines).toEqual(['[push] new_user to one person: 31 device(s), 1 reached; fcm 403 x30; 30 unreachable device(s) removed']);
  });

  it('removes nothing when every device is refused, and says why once', async () => {
    const { push, lines } = await load();
    state.rows = [device('old1'), device('old2')];
    state.send = refuseOld;
    await push.sendPushToUser('u', payload);
    await push.sendPushToUser('u', payload);
    expect(state.writes).toEqual([]);
    expect(lines.filter((l) => l.includes('possible key problem')).length).toBe(1);
    expect(lines.find((l) => l.includes('possible key problem'))).toContain('belong together, so the likely cause');
    expect(lines.join('\n')).not.toContain('secret');
  });

  it('says so when the two halves of the key do not belong together', async () => {
    const other = createECDH('prime256v1'); other.generateKeys();
    const { push, lines } = await load({ VAPID_PRIVATE_KEY: other.getPrivateKey().toString('base64url') });
    state.rows = [device('old1')];
    state.send = refuseOld;
    await push.sendPushToUser('u', payload);
    expect(lines.join('\n')).toContain('do not belong together');
  });

  it('removes no device over its key on a preview deployment', async () => {
    const { push } = await load({ VERCEL_ENV: 'preview' });
    state.rows = [device('good'), device('old1')];
    state.send = refuseOld;
    await push.sendPushToUser('u', payload);
    expect(state.writes).toEqual(['update']);
  });

  it('never throws into the page, and never claims a removal it could not confirm', async () => {
    const { push, lines } = await load();
    state.rows = [device('good'), device('old1')];
    state.send = refuseOld;
    state.writeFails = true;
    await push.sendPushToUser('u', payload);
    expect(lines.length).toBeGreaterThan(0);
    const summary = lines.filter((l) => l.startsWith('[push]'));
    expect(summary.length).toBe(1);
    expect(summary[0]).toContain('was not confirmed: connection closed');
    expect(summary[0]).not.toContain('removed');

    state.readFails = true;
    await push.sendPushToUser('u', payload);
    expect(lines.join('\n')).not.toContain('secret');
  });
});

// public/push-subscribe.js, run for real in a stand-in browser. It is copied verbatim to production and
// compiled by nothing, so reading its text would pass on a file that no longer parses.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script, createContext } from 'node:vm';

const SOURCE = readFileSync(join(process.cwd(), 'public/push-subscribe.js'), 'utf8');

/** A well-formed public key: 65 bytes, the first of them 4. */
const keyOf = (fill: number) => { const b = new Uint8Array(65).fill(fill); b[0] = 4; return b; };
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const NOW = keyOf(7);
const OLD = keyOf(9);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

interface Setup { device?: Uint8Array | null; permission?: string; serverKey?: string; path?: string; hidesKey?: boolean; saves?: boolean }

function browser(s: Setup) {
  const log: string[] = [];
  let count = 0;
  let device: any = null;
  const make = (key: Uint8Array) => ({
    key, endpoint: 'ep' + (++count),
    options: s.hidesKey ? {} : { applicationServerKey: key.buffer.slice(0) },
    getKey: () => new Uint8Array([1, 2, 3]).buffer,
    unsubscribe: async () => { log.push('unsubscribe'); device = null; return true; },
  });
  if (s.device) device = make(s.device);
  const pushManager = {
    getSubscription: async () => device,
    subscribe: async (o: any) => {
      // What real browsers do: hand back the same one for the same key, refuse another.
      if (device && !same(device.key, o.applicationServerKey)) throw Object.assign(new Error('different key'), { name: 'InvalidStateError' });
      if (!device) { log.push('subscribe'); device = make(Uint8Array.from(o.applicationServerKey)); }
      return device;
    },
  };
  const win: any = { PushManager: class {} };
  const ctx: any = {
    window: win,
    navigator: { serviceWorker: { getRegistration: async () => ({ pushManager }) } },
    Notification: { permission: s.permission ?? 'granted', requestPermission: async () => { log.push('PROMPT'); return 'granted'; } },
    location: { pathname: s.path ?? '/portal' }, document: { cookie: 'era_in=a' }, sessionStorage: { getItem: () => null, setItem: () => {} },
    fetch: async (url: string, o: any = {}) => {
      if (url === '/api/push/vapid-key') return { ok: true, json: async () => ({ ok: true, key: s.serverKey ?? b64(NOW) }) };
      log.push(o.method + ' ' + url + ' ' + JSON.parse(o.body).endpoint);
      return { ok: s.saves !== false };
    },
    atob, btoa, Uint8Array, String, JSON,
  };
  new Script(SOURCE).runInContext(createContext(ctx));
  return { push: win.EduPush, log, device: () => device };
}

describe('a device registered with an earlier key', () => {
  it('registers again with the current key on an ordinary visit, without asking', async () => {
    const b = browser({ device: OLD });
    await b.push.attach({ autoPrompt: false });
    expect(b.log).toEqual(['unsubscribe', 'subscribe', 'POST /api/push/subscribe ep2']);
    expect(same(b.device().key, NOW)).toBe(true);
  });

  it('is repaired even where the browser does not say which key was used', async () => {
    const b = browser({ device: OLD, hidesKey: true });
    await b.push.attach({});
    expect(b.log).toEqual(['unsubscribe', 'subscribe', 'POST /api/push/subscribe ep2']);
  });

  it('takes the old one off the server from a staff page', async () => {
    const b = browser({ device: OLD, path: '/admin/users' });
    await b.push.attach({});
    expect(b.log.at(-1)).toBe('DELETE /admin/api/push/subscribe ep1');
  });

  it('is left alone, and nobody is prompted, where permission is not given', async () => {
    for (const permission of ['default', 'denied']) {
      const b = browser({ device: OLD, permission });
      await b.push.attach({ autoPrompt: false });
      const r = await b.push.subscribe();
      expect(r.ok).toBe(false);
      expect(b.log).toEqual([]);
      expect(same(b.device().key, OLD)).toBe(true);
    }
  });

  it('keeps what it has when the server hands out an unusable key', async () => {
    for (const serverKey of ['PASTE_YOUR_PUBLIC_KEY_HERE', '%%%', b64(NOW.slice(0, 40))]) {
      const b = browser({ device: OLD, serverKey });
      expect((await b.push.subscribe()).ok).toBe(false);
      expect(b.log).toEqual([]);
    }
  });
});

describe('a device that is already right', () => {
  it('is only stored again', async () => {
    for (const hidesKey of [false, true]) {
      const b = browser({ device: NOW, hidesKey });
      expect(await b.push.subscribe()).toEqual({ ok: true, alreadySubscribed: true });
      expect(b.log).toEqual(['POST /api/push/subscribe ep1']);
    }
  });

  it('registers for the first time where permission was already given', async () => {
    const b = browser({ device: null });
    await b.push.attach({});
    expect(b.log).toEqual(['subscribe', 'POST /api/push/subscribe ep1']);
  });

  it('does not report success when the server did not save it', async () => {
    expect((await browser({ device: NOW, saves: false }).push.subscribe()).ok).toBe(false);
  });
});

describe('the copy installed devices hold', () => {
  it('is replaced: the worker cache is past the version that stored the old script', () => {
    const sw = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8');
    expect(Number(/const STATIC_CACHE = 'edurankai-static-v(\d+)'/.exec(sw)?.[1])).toBeGreaterThanOrEqual(21);
  });
});

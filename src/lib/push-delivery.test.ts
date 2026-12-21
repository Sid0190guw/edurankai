// The two rules that matter when a push is refused: which stored devices are removed, and how long a
// request may be kept waiting. Both are run against a fake sender; nothing here reaches a network.
import { describe, it, expect } from 'vitest';
import {
  acceptableEndpoint, batchSummary, classifyRefusal, deliverBatch, KeyMemory, PROOF_MS, pushService, type PushTarget,
} from './push-delivery';

const FCM = 'https://fcm.googleapis.com/fcm/send/';
const WIN = 'https://wns2-bl2p.notify.windows.com/w/?token=';
const WIN_2 = 'https://wns2-sg2p.notify.windows.com/w/?token=';
const APPLE = 'https://web.push.apple.com/';
const MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/';

const FCM_MISMATCH = { statusCode: 403, body: 'the VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions.\n' };
const WIN_MISMATCH = { statusCode: 401, body: '' };
const APPLE_MISMATCH = { statusCode: 403, body: '{"reason":"VapidPkHashMismatch"}' };
const APPLE_EXPIRED = { statusCode: 403, body: '{"reason":"ExpiredJwtToken"}' };

/** Devices described as id -> [endpoint prefix, the refusal to throw, or null for accepted]. */
function scene(devices: Record<string, [string, any]>) {
  const targets: PushTarget[] = Object.entries(devices).map(([id, [base]]) => ({ id, endpoint: base + 'secret-' + id }));
  const send = async (t: PushTarget) => { if (devices[t.id][1]) throw devices[t.id][1]; };
  return { targets, send };
}
async function run(devices: Record<string, [string, any]>, memory = new KeyMemory(), mayJudgeKeys = true) {
  const { targets, send } = scene(devices);
  return deliverBatch(targets, send, { memory, mayJudgeKeys });
}

describe('what a refusal means', () => {
  it('reads each service in its own words', () => {
    expect(classifyRefusal({ statusCode: 410 })).toBe('gone');
    expect(classifyRefusal({ statusCode: 404 })).toBe('gone');
    expect(classifyRefusal(FCM_MISMATCH)).toBe('mismatch');
    expect(classifyRefusal(APPLE_MISMATCH)).toBe('mismatch');
    expect(classifyRefusal(WIN_MISMATCH)).toBe('unauthorised');
    expect(classifyRefusal({ statusCode: 401, body: '{"code":401,"errno":109,"error":"Unauthorized","message":"Invalid authentication"}' })).toBe('unauthorised');
    expect(classifyRefusal(APPLE_EXPIRED)).toBe('our-token');
    expect(classifyRefusal({ statusCode: 403, body: '{"reason":"BadJwtToken"}' })).toBe('our-token');
  });

  it('draws no conclusion from anything else', () => {
    for (const e of [{ statusCode: 403, body: '' }, { statusCode: 429 }, { statusCode: 500 }, { statusCode: 413 }, new Error('socket hang up'), undefined]) {
      expect(classifyRefusal(e)).toBe('failed');
    }
  });

  it('groups the host names of one service, and lets an unknown host speak only for itself', () => {
    expect(pushService(WIN)).toBe(pushService(WIN_2));
    expect(pushService('https://fcm.googleapis.com.evil.example/x')).toBe('fcm.googleapis.com.evil.example');
    expect(pushService('https://evilnotify.windows.com/x')).toBe('evilnotify.windows.com');
    expect(pushService('not a url')).toBe('invalid');
  });
});

describe('which devices are removed', () => {
  it('always removes one the service says is gone', async () => {
    expect((await run({ a: [FCM, { statusCode: 410 }], b: [WIN, { statusCode: 404 }] })).retireIds).toEqual(['a', 'b']);
  });

  it('removes NOBODY when our key is refused everywhere', async () => {
    const r = await run({
      a: [FCM, FCM_MISMATCH], b: [FCM, FCM_MISMATCH], c: [WIN, WIN_MISMATCH], d: [APPLE, APPLE_MISMATCH], e: [MOZ, WIN_MISMATCH],
    });
    expect(r.retireIds).toEqual([]);
    expect(r.keyProblems.sort()).toEqual(['apple', 'fcm', 'mozilla', 'windows']);
  });

  it('removes the refused ones once the same service has accepted the same key', async () => {
    const r = await run({
      good: [WIN, null], old: [WIN_2, WIN_MISMATCH], good2: [FCM, null], old2: [FCM, FCM_MISMATCH],
    });
    expect(r.retireIds).toEqual(['old', 'old2']);
    expect(r.deliveredIds).toEqual(['good', 'good2']);
    expect(r.keyProblems).toEqual([]);
  });

  it('does not take one service accepting the key as proof about another', async () => {
    expect((await run({ good: [FCM, null], a: [WIN, WIN_MISMATCH], b: [APPLE, APPLE_MISMATCH] })).retireIds).toEqual([]);
  });

  it('lets a success a moment ago settle a named mismatch, but not a bare 401', async () => {
    const memory = new KeyMemory();
    await run({ g1: [FCM, null], g2: [WIN, null] }, memory);
    const later = await run({ a: [FCM, FCM_MISMATCH], b: [WIN, WIN_MISMATCH] }, memory);
    expect(later.retireIds).toEqual(['a']);
    // It has worked here before, so it is not reported as a key problem.
    expect(later.keyProblems).toEqual([]);
  });

  it('lets that proof run out', async () => {
    const memory = new KeyMemory();
    memory.noteAccepted('fcm', Date.now() - PROOF_MS - 1000);
    expect((await run({ a: [FCM, FCM_MISMATCH] }, memory)).retireIds).toEqual([]);
  });

  it('never removes a device over a fault that is ours or the service\'s', async () => {
    const r = await run({
      good: [APPLE, null], a: [APPLE, APPLE_EXPIRED], b: [APPLE, { statusCode: 503 }], c: [APPLE, { statusCode: 429 }],
      d: [APPLE, Object.assign(new Error('reset'), { code: 'ECONNRESET' })], e: [APPLE, { statusCode: 403, body: 'no reason we know' }],
    });
    expect(r.retireIds).toEqual([]);
  });

  it('judges no key on a deployment that may hold a different one, but still clears the gone', async () => {
    const r = await run({ good: [FCM, null], a: [FCM, FCM_MISMATCH], b: [FCM, { statusCode: 410 }] }, new KeyMemory(), false);
    expect(r.retireIds).toEqual(['b']);
  });

  it('reports a possible key problem once, not on every send', async () => {
    const memory = new KeyMemory();
    expect((await run({ a: [WIN, WIN_MISMATCH] }, memory)).keyProblems).toEqual(['windows']);
    expect((await run({ a: [WIN, WIN_MISMATCH] }, memory)).keyProblems).toEqual([]);
  });
});

describe('a request is not kept waiting', () => {
  const many = (n: number): PushTarget[] => Array.from({ length: n }, (_, i) => ({ id: 'd' + i, endpoint: FCM + i }));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('contacts only so many at once and still reaches everyone', async () => {
    let now = 0; let most = 0;
    const r = await deliverBatch(many(40), async () => { now++; most = Math.max(most, now); await wait(5); now--; }, { memory: new KeyMemory(), parallel: 6 });
    expect(most).toBe(6);
    expect(r.deliveredIds.length).toBe(40);
  });

  it('returns at the time limit when a service never answers, and starts nothing afterwards', async () => {
    let started = 0;
    const at = Date.now();
    const r = await deliverBatch(many(50), () => { started++; return new Promise(() => {}); }, { memory: new KeyMemory(), parallel: 5, totalMs: 60 });
    expect(Date.now() - at).toBeLessThan(1000);
    expect(started).toBe(5);
    expect(r.retireIds).toEqual([]);
    expect(batchSummary(r)).toBe('50 device(s), 0 reached; not finished in time x50');
  });

  it('ignores an answer that arrives after the limit, and starts no more sends because of it', async () => {
    let started = 0;
    const r = await deliverBatch(many(4), async () => { started++; await wait(80); throw { statusCode: 410 }; }, { memory: new KeyMemory(), parallel: 2, totalMs: 20 });
    await wait(150);
    expect(r.retireIds).toEqual([]);
    expect(r.results.every((x) => x.answer === 'not-finished')).toBe(true);
    expect(started).toBe(2);
  });

  it('does not throw when the sender throws at once, or when there is nobody to send to', async () => {
    const r = await deliverBatch(many(2), () => { throw new Error('bad key length'); }, { memory: new KeyMemory() });
    expect(r.results.map((x) => x.answer)).toEqual(['failed', 'failed']);
    expect((await deliverBatch([], async () => {}, { memory: new KeyMemory() })).results).toEqual([]);
  });
});

describe('the one line that is logged', () => {
  it('counts by service and status, and never carries an endpoint', async () => {
    const leaky = { statusCode: 400, body: '{"reason":"BadDeviceToken","endpoint":"' + APPLE + 'secret-e"}' };
    const r = await run({
      a: [FCM, null], b: [FCM, FCM_MISMATCH], c: [FCM, FCM_MISMATCH], d: [WIN, WIN_MISMATCH], e: [APPLE, leaky],
      f: ['https://someones-device.example/', { statusCode: 500, body: 'secret-f' }],
    });
    const line = batchSummary(r);
    expect(line).toBe('6 device(s), 1 reached; fcm 403 x2, windows 401 x1, apple 400 BadDeviceToken x1, other 500 x1');
    expect(line).not.toMatch(/secret|https|someones/);
  });

  it('says nothing when every device was reached', async () => {
    expect(batchSummary(await run({ a: [FCM, null] }))).toBe('');
  });
});

describe('which addresses may be stored', () => {
  it('takes the address every real service gives a browser', () => {
    for (const base of [FCM, WIN, APPLE, MOZ, 'https://push.a-browser-we-have-not-met.net/x/']) {
      expect(acceptableEndpoint(base + 'abc'), base).toBe(true);
    }
  });

  it('refuses an address that points anywhere but a public service', () => {
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/a', 'https://127.0.0.1/a', 'https://2130706433/a', 'https://[::1]/a',
      'https://169.254.169.254/latest/meta-data', 'https://localhost/a', 'https://db.internal/a', 'https://db.internal./a',
      'https://printer/a', 'https://fcm.googleapis.com:8443/a', 'https://user:pw@fcm.googleapis.com/a',
      'javascript:alert(1)', 'not an address', '', null, undefined, 7, { endpoint: 'x' }, FCM + 'a'.repeat(2100),
    ]) expect(acceptableEndpoint(bad), String(bad).slice(0, 60)).toBe(false);
  });
});

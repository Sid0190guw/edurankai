// src/lib/meet-ice.test.ts — the servers a meeting's browsers are given, and who gets a relay.
import { describe, it, expect, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { iceConfig, parseIceUrls, DEFAULT_STUN, DEFAULT_TTL_SECONDS } from './meet-ice';
import { GET } from '../pages/api/portal/meet/ice';

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);

describe('parseIceUrls', () => {
  it('keeps only the schemes asked for, once each, with no spaces', () => {
    expect(parseIceUrls('turn:relay.example:3478, turns:relay.example:5349 stun:x:1 http://bad turn:relay.example:3478', ['turn', 'turns']))
      .toEqual(['turn:relay.example:3478', 'turns:relay.example:5349']);
    expect(parseIceUrls('stun:a:1\nstuns:b:2', ['stun', 'stuns'])).toEqual(['stun:a:1', 'stuns:b:2']);
  });
  it('treats absent, empty and junk as nothing', () => {
    expect(parseIceUrls(undefined, ['turn'])).toEqual([]);
    expect(parseIceUrls('', ['turn'])).toEqual([]);
    expect(parseIceUrls('javascript:alert(1)', ['turn'])).toEqual([]);
    expect(parseIceUrls('TURN:upper:1', ['turn'])).toEqual([]);
  });
  it('stops at eight', () => {
    const many = Array.from({ length: 12 }, (_, i) => `turn:r${i}.example:3478`).join(',');
    expect(parseIceUrls(many, ['turn'])).toHaveLength(8);
  });
});

describe('iceConfig', () => {
  it('with nothing configured: the default address-discovery server and no relay', () => {
    const c = iceConfig({ env: {}, userId: 'u1', nowMs: NOW });
    expect(c.iceServers).toEqual([{ urls: DEFAULT_STUN }]);
    expect(c.relay).toBe(false);
    expect(c.reason).toBe('not-configured');
  });

  it('uses the configured address-discovery servers instead of the default', () => {
    const c = iceConfig({ env: { MEET_STUN_URLS: 'stun:own.example:3478' }, userId: 'u1', nowMs: NOW });
    expect(c.iceServers[0]).toEqual({ urls: ['stun:own.example:3478'] });
  });

  it('issues short-lived relay credentials from the shared secret, verifiable by the relay', () => {
    const env = { MEET_TURN_URLS: 'turn:relay.example:3478?transport=udp turns:relay.example:5349', MEET_TURN_SECRET: 's3cret' };
    const c = iceConfig({ env, userId: 'user-42', nowMs: NOW });
    expect(c.relay).toBe(true);
    const turn = c.iceServers[1];
    expect(turn.urls).toEqual(['turn:relay.example:3478?transport=udp', 'turns:relay.example:5349']);
    const [expiry, tag] = String(turn.username).split(':');
    expect(Number(expiry)).toBe(Math.floor(NOW / 1000) + DEFAULT_TTL_SECONDS);
    expect(c.expiresAt).toBe(Number(expiry) * 1000);
    // the relay recomputes exactly this
    expect(turn.credential).toBe(createHmac('sha1', 's3cret').update(String(turn.username)).digest('base64'));
    // the relay's logs carry a tag, not the user id
    expect(tag).toMatch(/^[0-9a-f]{16}$/);
    expect(String(turn.username)).not.toContain('user-42');
    // stable per person, different between people
    expect(iceConfig({ env, userId: 'user-42', nowMs: NOW }).iceServers[1].username).toBe(turn.username);
    expect(iceConfig({ env, userId: 'user-43', nowMs: NOW }).iceServers[1].username).not.toBe(turn.username);
  });

  it('clamps the credential lifetime to between one minute and seven days', () => {
    const env = { MEET_TURN_URLS: 'turn:r:1', MEET_TURN_SECRET: 'k' };
    const exp = (ttl: number) => Number(String(iceConfig({ env, userId: 'u', nowMs: NOW, ttlSeconds: ttl }).iceServers[1].username).split(':')[0]) - Math.floor(NOW / 1000);
    expect(exp(5)).toBe(60);
    expect(exp(30 * 86400)).toBe(7 * 86400);
    expect(exp(3600)).toBe(3600);
  });

  it('falls back to a fixed username and credential when no secret is set', () => {
    const c = iceConfig({ env: { MEET_TURN_URLS: 'turn:r:1', MEET_TURN_USERNAME: 'meet', MEET_TURN_CREDENTIAL: 'pw' }, userId: 'u1', nowMs: NOW });
    expect(c.relay).toBe(true);
    expect(c.iceServers[1]).toEqual({ urls: ['turn:r:1'], username: 'meet', credential: 'pw' });
    expect(c.expiresAt).toBeUndefined();
  });

  it('a relay address with no way to sign in to it is reported, not handed out', () => {
    const c = iceConfig({ env: { MEET_TURN_URLS: 'turn:r:1', MEET_TURN_USERNAME: 'meet' }, userId: 'u1', nowMs: NOW });
    expect(c.relay).toBe(false);
    expect(c.reason).toBe('no-credentials');
    expect(c.iceServers).toHaveLength(1);
  });

  it('never gives relay credentials to a signed-out caller', () => {
    for (const userId of [null, undefined, '', '   ']) {
      const c = iceConfig({ env: { MEET_TURN_URLS: 'turn:r:1', MEET_TURN_SECRET: 'k' }, userId: userId as any, nowMs: NOW });
      expect(c.relay).toBe(false);
      expect(c.reason).toBe('signed-out');
      expect(JSON.stringify(c)).not.toContain('credential');
    }
  });
});

describe('GET /api/portal/meet/ice', () => {
  const KEYS = ['MEET_STUN_URLS', 'MEET_TURN_URLS', 'MEET_TURN_SECRET', 'MEET_TURN_USERNAME', 'MEET_TURN_CREDENTIAL'] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of KEYS) saved[k] = process.env[k];
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  const call = async (user: any) => {
    const res = await (GET as any)({ locals: { user }, request: new Request('https://example.invalid/api/portal/meet/ice') });
    return { res, body: await res.json() };
  };

  it('signed in, relay configured: relay credentials, never cached', async () => {
    process.env.MEET_TURN_URLS = 'turn:relay.example:3478';
    process.env.MEET_TURN_SECRET = 'k';
    const { res, body } = await call({ id: 'u1' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(body.ok).toBe(true);
    expect(body.relay).toBe(true);
    expect(body.iceServers[1].credential).toBeTruthy();
  });

  it('signed out: address discovery only, even with a relay configured', async () => {
    process.env.MEET_TURN_URLS = 'turn:relay.example:3478';
    process.env.MEET_TURN_SECRET = 'k';
    const { body } = await call(null);
    expect(body.relay).toBe(false);
    expect(body.iceServers).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('relay.example');
  });

  it('nothing configured: the default, and says why there is no relay', async () => {
    for (const k of KEYS) delete process.env[k];
    const { body } = await call({ id: 'u1' });
    expect(body).toEqual({ ok: true, iceServers: [{ urls: DEFAULT_STUN }], relay: false, reason: 'not-configured' });
  });
});

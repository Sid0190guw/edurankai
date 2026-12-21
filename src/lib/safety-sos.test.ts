// Emergency SOS: `ok` means somebody has the alert. Nothing else may decide that.
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userRoleEnum } from './db/schema';
import { NOTIFICATION_AUDIENCE } from './notify-audience';

const state = vi.hoisted(() => ({ fail: [] as string[], sent: [] as { text: string; params: unknown[] }[], told: 2, pushes: [] as any[] }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql: text, params } = new PgDialect().sqlToQuery(q);
      const flat = text.replace(/\s+/g, ' ').trim();
      state.sent.push({ text: flat, params });
      if (state.fail.some((t) => flat.includes(t))) throw Object.assign(new Error('Failed query'), { cause: new Error('relation does not exist') });
      if (flat.startsWith('INSERT INTO sos_events')) return [{ id: 'e1' }];
      if (flat.startsWith('INSERT INTO notifications')) return Array.from({ length: state.told }, (_, i) => ({ user_id: 'u' + i }));
      if (flat.includes('FROM user_locations')) return [{ user_id: 'n1' }];
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => ({ ok: true }) }));
vi.mock('@/lib/push', () => ({ sendPushToAdmins: async (p: any) => { state.pushes.push(p); } }));

import { raiseSos, sosPosition } from './safety';
const user = { id: '11111111-1111-4111-8111-111111111111', name: 'Asha Example' };
const alert = () => state.sent.find((q) => q.text.startsWith('INSERT INTO notifications'))!;

beforeEach(() => {
  Object.assign(state, { fail: [], sent: [], told: 2, pushes: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('raiseSos', () => {
  it('alerts with the place, the time in India and the message', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-21T13:12:00Z') });
    const r = await raiseSos({ user, lat: 12.9716, lon: 77.5946, accuracy: 20, message: 'Fell on the stairs' });
    vi.useRealTimers();
    expect(r).toEqual({ ok: true, alerted: 2, eventId: 'e1', nearbyCount: 1 });
    const body = String(alert().params[1]);
    expect(body).toContain('6:42 pm IST');
    expect(body).toContain('12.97160, 77.59460');
    expect(body).toContain('Fell on the stairs');
    expect(state.pushes[0]).toMatchObject({ type: 'sos_alert', url: '/admin/sos' });
  });

  it('still alerts without a location, as the button promises', async () => {
    const r = await raiseSos({ user, lat: null, lon: null });
    expect(r).toMatchObject({ ok: true, alerted: 2, nearbyCount: null });
    expect(String(alert().params[1])).toContain('No location was available');
  });

  it('still alerts when it can neither count neighbours nor record the event', async () => {
    state.fail = ['user_locations', 'sos_events'];
    const r = await raiseSos({ user, lat: 12.9, lon: 77.5 });
    expect(r).toEqual({ ok: true, alerted: 2, eventId: null, nearbyCount: null });
    expect(String(alert().params[1])).toContain('contact them directly');
  });

  it('never says it was sent when nobody has it', async () => {
    state.fail = ['INSERT INTO notifications'];
    expect(await raiseSos({ user })).toMatchObject({ ok: false });
    state.fail = [];
    state.told = 0;
    expect(await raiseSos({ user })).toMatchObject({ ok: false });
    expect(state.pushes).toEqual([]);
  });

  it('names only roles that exist, and the same people the notice is addressed to', () => {
    return raiseSos({ user }).then(() => {
      const named = [...alert().text.match(/role::text IN \(([^)]*)\)/)![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
      expect(named.every((r) => (userRoleEnum.enumValues as readonly string[]).includes(r))).toBe(true);
      expect(named.sort()).toEqual([...NOTIFICATION_AUDIENCE.sos_alert].sort());
    });
  });

  it('zero is a place; nonsense is not', () => {
    expect(sosPosition(0, 0)).toEqual({ lat: 0, lon: 0 });
    expect(sosPosition('12.5', '77.5')).toEqual({ lat: 12.5, lon: 77.5 });
    for (const [a, b] of [[null, null], ['', ''], [91, 0], [0, 200], ['x', 1], [undefined, 1]]) expect(sosPosition(a, b)).toBeNull();
  });
});

// src/lib/meet-signal.test.ts — the meeting signalling endpoint's join cursor and notice envelope,
// with the gate in front of it unchanged. The database is a fake that records each statement;
// nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sidOf, noticePayload } from './meet-signal';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  managed: false,
  maxId: 0,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql, params } = new PgDialect().sqlToQuery(q);
      const text = sql.replace(/\s+/g, ' ').trim();
      world.sent.push({ text, params });
      if (text.startsWith('SELECT id FROM meet_rooms')) return world.managed ? [{ id: 'room-uuid' }] : [];
      if (text.includes('COALESCE(MAX(id), 0) AS c FROM meet_signals')) return [{ c: String(world.maxId) }];
      if (text.startsWith('SELECT peer_id, name FROM meet_presence')) return [{ peer_id: 'p1', name: 'One' }];
      return [];
    },
  },
}));

const { POST } = await import('../pages/api/portal/meet/[id]/signal');

const post = async (body: any, opts: { room?: string; user?: any } = {}) => {
  const res = await (POST as any)({
    request: new Request('https://example.invalid/x', { method: 'POST', body: JSON.stringify(body) }),
    params: { id: opts.room || 'aqt-demo-room' },
    locals: { user: opts.user ?? null },
  });
  return { status: res.status, body: await res.json() };
};
const insertsInto = (table: string) => world.sent.filter((s) => s.text.startsWith('INSERT INTO ' + table));

beforeEach(() => { world.sent = []; world.managed = false; world.maxId = 0; });

describe('sidOf', () => {
  it('accepts what the page makes and nothing else', () => {
    expect(sidOf('abc123xyz789')).toBe('abc123xyz789');
    expect(sidOf('a-b_c')).toBe('a-b_c');
    expect(sidOf('abc')).toBeNull();                 // too short
    expect(sidOf('x'.repeat(41))).toBeNull();        // too long
    expect(sidOf("ab'; DROP")).toBeNull();
    expect(sidOf(12345678)).toBeNull();
    expect(sidOf(undefined)).toBeNull();
  });
});

describe('noticePayload', () => {
  it('version 2 envelope when the page sent a sid', () => {
    expect(JSON.parse(noticePayload('join', 'sid12345', 'Participant One'))).toEqual({ v: 2, sid: 'sid12345', to: null, gen: 0, body: { name: 'Participant One' } });
    expect(JSON.parse(noticePayload('leave', 'sid12345', ''))).toEqual({ v: 2, sid: 'sid12345', to: null, gen: 0, body: null });
  });
  it('the old shape when it did not, so an old cached page still understands it', () => {
    expect(JSON.parse(noticePayload('join', null, 'Participant One'))).toEqual({ name: 'Participant One' });
    expect(JSON.parse(noticePayload('leave', null, ''))).toEqual({});
  });
});

describe('POST join', () => {
  it('returns the room cursor read BEFORE its own join notice is written', async () => {
    world.maxId = 41;
    const { status, body } = await post({ action: 'join', peerId: 'p1', name: 'One', sid: 'sidAAAA1' });
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.cursor).toBe(41);
    expect(body.roster).toEqual([{ peerId: 'p1', name: 'One' }]);
    const iMax = world.sent.findIndex((s) => s.text.includes('MAX(id)'));
    const iPresence = world.sent.findIndex((s) => s.text.startsWith('INSERT INTO meet_presence'));
    const iJoin = world.sent.findIndex((s) => s.text.startsWith('INSERT INTO meet_signals'));
    expect(iMax).toBeGreaterThanOrEqual(0);
    expect(iMax).toBeLessThan(iPresence);
    expect(iMax).toBeLessThan(iJoin);
  });

  it('writes the join notice in the version 2 envelope', async () => {
    await post({ action: 'join', peerId: 'p1', name: 'One', sid: 'sidAAAA1' });
    const ins = insertsInto('meet_signals');
    expect(ins).toHaveLength(1);
    expect(ins[0].text).toContain("'join'");
    const payload = JSON.parse(String(ins[0].params.find((p) => typeof p === 'string' && p.startsWith('{'))));
    expect(payload).toEqual({ v: 2, sid: 'sidAAAA1', to: null, gen: 0, body: { name: 'One' } });
  });

  it('an old page with no sid gets the old notice shape', async () => {
    await post({ action: 'join', peerId: 'p1', name: 'One' });
    const payload = JSON.parse(String(insertsInto('meet_signals')[0].params.find((p) => typeof p === 'string' && p.startsWith('{'))));
    expect(payload).toEqual({ name: 'One' });
  });

  it('a heartbeat neither reads the cursor nor announces a join', async () => {
    const { body } = await post({ action: 'heartbeat', peerId: 'p1', name: 'One', sid: 'sidAAAA1' });
    expect(body.cursor).toBeUndefined();
    expect(world.sent.some((s) => s.text.includes('MAX(id)'))).toBe(false);
    expect(insertsInto('meet_signals')).toHaveLength(0);
  });
});

describe('POST leave', () => {
  it('carries the page sid, so a late leave from a replaced page can be told apart', async () => {
    await post({ action: 'leave', peerId: 'p1', sid: 'sidOLD01' });
    const payload = JSON.parse(String(insertsInto('meet_signals')[0].params.find((p) => typeof p === 'string' && p.startsWith('{'))));
    expect(payload).toEqual({ v: 2, sid: 'sidOLD01', to: null, gen: 0, body: null });
  });
});

describe('the gate is unchanged', () => {
  it('a meeting room refuses a signed-out caller before anything is read or written', async () => {
    world.managed = true;
    const { status } = await post({ action: 'join', peerId: 'p1', sid: 'sidAAAA1' }, { room: 'abc-defg-hij' });
    expect(status).toBe(401);
    expect(world.sent.filter((s) => !s.text.startsWith('SELECT id FROM meet_rooms'))).toHaveLength(0);
  });
  it('a meeting room refuses a peer id that is not the session user', async () => {
    world.managed = true;
    const { status } = await post({ action: 'join', peerId: 'someone-else', sid: 'sidAAAA1' }, { room: 'abc-defg-hij', user: { id: 'u1', name: 'U' } });
    expect(status).toBe(403);
    expect(insertsInto('meet_presence')).toHaveLength(0);
  });
  it('a meeting room admits the session user under their own id, named from the session', async () => {
    world.managed = true;
    const { status } = await post({ action: 'join', peerId: 'u1', name: 'Typed Name', sid: 'sidAAAA1' }, { room: 'abc-defg-hij', user: { id: 'u1', name: 'Session Name' } });
    expect(status).toBe(200);
    const payload = JSON.parse(String(insertsInto('meet_signals')[0].params.find((p) => typeof p === 'string' && p.startsWith('{'))));
    expect(payload.body.name).toBe('Session Name');
  });
});

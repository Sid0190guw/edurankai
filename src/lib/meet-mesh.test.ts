// src/lib/meet-mesh.test.ts — public/meet-mesh.js (version 2) driven end to end, in simulation.
//
// The mesh is loaded from the real file and given three fakes through its `deps` option:
//   - a signalling server with the same contract as src/pages/api/portal/meet/[id]/signal.ts
//     (cursor semantics, the 12-second roster window, broadcast vs addressed signals, the join
//     notice built by the same noticePayload() the endpoint uses), plus a switch that makes a row
//     become visible late, the way a sequence-numbered row commits out of order in Postgres;
//   - a peer-connection network: offers and answers pair two connections, a pair connects only when
//     both descriptions are in place and the network between the two owners is open, and a remote
//     answer from a DIFFERENT connection than the one already paired is refused, the way a browser
//     refuses a changed certificate during renegotiation;
//   - a clock, so a minute of call time runs in milliseconds and every timer fires in order.
//
// What is NOT simulated: real media, real ICE, codec behaviour. Those are the browser's. What this
// proves is the part this file owns: who offers, what survives a reload, a blip, a failure, a lost
// message and a departure, and what the page is told along the way.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { noticePayload, sidOf } from './meet-signal';

const MESH_PATH = fileURLToPath(new URL('../../public/meet-mesh.js', import.meta.url));
let Mesh: any;
beforeAll(() => {
  const mod: any = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'window', readFileSync(MESH_PATH, 'utf8'))(mod, undefined);
  Mesh = mod.exports;
});

// ---------------------------------------------------------------------------------------------
// clock

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

class Clock {
  t = 1_000_000;
  private seq = 0;
  private timers = new Map<number, { f: () => void; at: number; ms: number; repeat: boolean; tag: string }>();
  private dead = new Set<string>();
  api(tag: string) {
    return {
      setTimeout: (f: () => void, ms: number) => this.add(f, ms, false, tag),
      clearTimeout: (id: number) => { this.timers.delete(id); },
      setInterval: (f: () => void, ms: number) => this.add(f, ms, true, tag),
      clearInterval: (id: number) => { this.timers.delete(id); },
      now: () => this.t,
    };
  }
  add(f: () => void, ms: number, repeat: boolean, tag: string) {
    const id = ++this.seq;
    this.timers.set(id, { f, at: this.t + Math.max(0, Number(ms) || 0), ms: Math.max(1, Number(ms) || 0), repeat, tag });
    return id;
  }
  kill(tag: string) { this.dead.add(tag); }
  async advance(ms: number, step = 25) {
    const end = this.t + ms;
    while (this.t < end) {
      this.t = Math.min(end, this.t + step);
      for (;;) {
        let next: [number, any] | null = null;
        for (const e of this.timers) if (e[1].at <= this.t && (!next || e[1].at < next[1].at || (e[1].at === next[1].at && e[0] < next[0]))) next = e;
        if (!next) break;
        const [id, tm] = next;
        if (tm.repeat) tm.at += tm.ms; else this.timers.delete(id);
        if (this.dead.has(tm.tag)) { this.timers.delete(id); continue; }
        try { tm.f(); } catch { /* a timer that throws is the code under test's problem, seen by its assertions */ }
        await flush();
      }
      await flush();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// signalling server (the contract of signal.ts)

type Row = { id: number; room: string; from: string; to: string | null; kind: string; payload: any; visibleAt: number; at: number };

class Server {
  rows: Row[] = [];
  nextId = 1;
  presence = new Map<string, { name: string; seen: number }>();
  gets = new Map<string, number[]>();     // peer -> times of each GET
  hideNextMs = 0;
  drop: ((b: any) => boolean) | null = null;
  constructor(private clock: Clock) {}

  visible(r: Row) { return r.visibleAt <= this.clock.t; }
  insert(room: string, from: string, to: string | null, kind: string, payload: any) {
    const id = this.nextId++;
    const visibleAt = this.clock.t + this.hideNextMs;
    this.hideNextMs = 0;
    this.rows.push({ id, room, from, to, kind, payload: JSON.parse(JSON.stringify(payload ?? {})), visibleAt, at: this.clock.t });
    return id;
  }
  roster() {
    const out: any[] = [];
    for (const [peerId, p] of this.presence) if (p.seen > this.clock.t - 12000) out.push({ peerId, name: p.name });
    return out;
  }
  sent(kind: string, pred: (r: Row) => boolean = () => true) { return this.rows.filter((r) => r.kind === kind && pred(r)); }

  fetch = async (url: string, init?: any) => {
    const u = new URL(url, 'http://local');
    const room = decodeURIComponent(u.pathname.split('/')[4] || '');
    let data: any;
    if (!init || !init.method || init.method === 'GET') {
      const peer = u.searchParams.get('peerId') || '';
      const since = parseInt(u.searchParams.get('since') || '0', 10) || 0;
      const list = this.gets.get(peer) || []; list.push(this.clock.t); this.gets.set(peer, list);
      const sig = this.rows
        .filter((r) => r.room === room && r.id > since && r.from !== peer && (r.to === peer || r.to === null) && this.visible(r))
        .sort((a, b) => a.id - b.id).slice(0, 100)
        .map((r) => ({ id: r.id, from: r.from, to: r.to, kind: r.kind, payload: JSON.parse(JSON.stringify(r.payload)) }));
      data = { ok: true, signals: sig, roster: this.roster(), cursor: sig.length ? sig[sig.length - 1].id : since };
    } else {
      const b = JSON.parse(init.body);
      const peer = String(b.peerId);
      const sid = sidOf(b.sid);
      if (b.action === 'join' || b.action === 'heartbeat') {
        let cursor = 0;
        if (b.action === 'join') cursor = this.rows.filter((r) => r.room === room && this.visible(r)).reduce((m, r) => Math.max(m, r.id), 0);
        this.presence.set(peer, { name: String(b.name || ''), seen: this.clock.t });
        if (b.action === 'join') this.insert(room, peer, null, 'join', JSON.parse(noticePayload('join', sid, String(b.name || ''))));
        data = { ok: true, roster: this.roster(), ...(b.action === 'join' ? { cursor } : {}) };
      } else if (b.action === 'leave') {
        this.presence.delete(peer);
        this.insert(room, peer, null, 'leave', JSON.parse(noticePayload('leave', sid, '')));
        data = { ok: true };
      } else if (b.action === 'signal') {
        if (!(this.drop && this.drop(b))) this.insert(room, peer, b.to ? String(b.to) : null, String(b.kind || 'msg'), b.payload || {});
        const cutoff = this.clock.t - 60000;
        this.rows = this.rows.filter((r) => !(r.room === room && r.at < cutoff));
        data = { ok: true };
      } else data = { ok: false, error: 'unknown action' };
    }
    return { json: async () => data };
  };
}

// ---------------------------------------------------------------------------------------------
// peer-connection network

class FakeStream {
  tracks: any[] = [];
  constructor(tracks?: any[]) { if (tracks) this.tracks = tracks.slice(); }
  getTracks() { return this.tracks.slice(); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
  addTrack(t: any) { if (this.tracks.indexOf(t) < 0) this.tracks.push(t); }
  removeTrack(t: any) { this.tracks = this.tracks.filter((x) => x !== t); }
}
let trackSeq = 0;
const track = (kind: string) => ({ kind, id: kind + '-' + (++trackSeq) });

class Sender {
  track: any = null;
  replaced: any[] = [];
  params: any = { encodings: [{}] };
  setCalls: any[] = [];
  replaceTrack(t: any) { this.track = t; this.replaced.push(t); return Promise.resolve(); }
  getParameters() { return JSON.parse(JSON.stringify(this.params)); }
  setParameters(p: any) { this.params = p; this.setCalls.push(p); return Promise.resolve(); }
}

class Net {
  pcs: any[] = [];
  blocked = new Set<string>();
  private seq = 0;
  constructor(private clock: Clock) {}
  key(a: string, b: string) { return [a, b].sort().join('|'); }
  block(a: string, b: string) { this.blocked.add(this.key(a, b)); }
  unblock(a: string, b: string) { this.blocked.delete(this.key(a, b)); }
  byId(id: string) { return this.pcs.find((p) => p.id === id); }
  live(owner: string, other: string) {
    return this.pcs.filter((p) => !p.closed && p.owner === owner && p.remote && this.byId(p.remote)?.owner === other);
  }
  setState(pc: any, st: string) {
    if (pc.closed || pc.connectionState === st) return;
    pc.connectionState = st;
    pc.history.push(st);
    if (pc.onconnectionstatechange) pc.onconnectionstatechange();
  }
  /** Both descriptions in place on both sides, paired to each other, network open: connected. */
  maybeConnect(pc: any) {
    const other = pc.remote && this.byId(pc.remote);
    if (!other || other.remote !== pc.id) return;
    const ready = (p: any) => !p.closed && p.localDescription && p.remoteDescription && p.signalingState === 'stable';
    if (!ready(pc) || !ready(other)) return;
    if (this.blocked.has(this.key(pc.owner, other.owner))) return;
    this.clock.add(() => {
      if (!ready(pc) || !ready(other) || this.blocked.has(this.key(pc.owner, other.owner))) return;
      this.setState(pc, 'connected'); this.setState(other, 'connected');
    }, 150, false, 'net');
  }
  /** A blip: both ends go 'disconnected' and come back by themselves after `ms`. */
  flap(a: string, b: string, ms: number) {
    const pcs = [...this.live(a, b), ...this.live(b, a)];
    pcs.forEach((p) => this.setState(p, 'disconnected'));
    this.clock.add(() => pcs.forEach((p) => { if (!p.closed && p.connectionState === 'disconnected') this.setState(p, 'connected'); }), ms, false, 'net');
  }
  /** A stall: both ends go 'disconnected' and stay there (no failure is ever declared). */
  stall(a: string, b: string) { [...this.live(a, b), ...this.live(b, a)].forEach((p) => this.setState(p, 'disconnected')); }
  /** A hard failure on the path between two people. */
  fail(a: string, b: string) { [...this.live(a, b), ...this.live(b, a)].forEach((p) => this.setState(p, 'failed')); }
  /** A page that dies: its connections stop; the other ends notice, then give up. */
  killOwnerTag(tag: string) {
    for (const p of this.pcs.filter((x) => x.tag === tag && !x.closed)) {
      const other = p.remote && this.byId(p.remote);
      p.closed = true;
      if (other && !other.closed) {
        this.clock.add(() => this.setState(other, 'disconnected'), 1000, false, 'net');
        this.clock.add(() => this.setState(other, 'failed'), 6000, false, 'net');
      }
    }
  }
  rtcFor(owner: string, tag: string) {
    const net = this;
    return class FakePC {
      id = 'pc' + (++net.seq);
      owner = owner; tag = tag;
      config: any;
      transceivers: any[] = [];
      signalingState = 'stable';
      connectionState = 'new';
      iceConnectionState = 'new';
      localDescription: any = null;
      remoteDescription: any = null;
      remote: string | null = null;
      closed = false;
      history: string[] = [];
      offers: any[] = [];
      candidates: any[] = [];
      fired = new Set<any>();
      onicecandidate: any = null; ontrack: any = null; onconnectionstatechange: any = null; oniceconnectionstatechange: any = null;
      constructor(config: any) { this.config = config; net.pcs.push(this); }
      addTransceiver(kind: string, init: any) {
        const t = { kind, direction: init?.direction || 'sendrecv', sender: new Sender(), receiver: { track: track(kind) } };
        this.transceivers.push(t); return t;
      }
      getTransceivers() { return this.transceivers.slice(); }
      async createOffer(opts?: any) {
        const o = { type: 'offer', sdp: JSON.stringify({ pc: this.id, kinds: this.transceivers.map((t) => t.kind), restart: !!(opts && opts.iceRestart) }) };
        this.offers.push(JSON.parse(o.sdp));
        return o;
      }
      async createAnswer() {
        if (this.signalingState !== 'have-remote-offer') throw Object.assign(new Error('no offer'), { name: 'InvalidStateError' });
        return { type: 'answer', sdp: JSON.stringify({ pc: this.id, kinds: this.transceivers.map((t) => t.kind) }) };
      }
      async setLocalDescription(d: any) {
        if (this.closed) throw new Error('closed');
        this.localDescription = d;
        this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
        // three candidates in quick succession, as gathering produces them
        for (let i = 0; i < 3; i++) net.clock.add(() => { if (!this.closed && this.onicecandidate) this.onicecandidate({ candidate: { candidate: this.id + '-c' + i, sdpMid: '0' } }); }, 10 + i * 5, false, 'net');
        net.maybeConnect(this);
      }
      async setRemoteDescription(d: any) {
        if (this.closed) throw new Error('closed');
        const body = JSON.parse(d.sdp);
        if (this.remote && this.remote !== body.pc) throw Object.assign(new Error('certificate changed'), { name: 'InvalidAccessError' });
        if (d.type === 'offer') {
          if (this.signalingState !== 'stable') throw Object.assign(new Error('glare'), { name: 'InvalidStateError' });
          if (!this.transceivers.length) for (const k of body.kinds) this.transceivers.push({ kind: k, direction: 'recvonly', sender: new Sender(), receiver: { track: track(k) } });
          this.signalingState = 'have-remote-offer';
        } else {
          if (this.signalingState !== 'have-local-offer') throw Object.assign(new Error('no offer out'), { name: 'InvalidStateError' });
          this.signalingState = 'stable';
        }
        this.remote = body.pc;
        this.remoteDescription = d;
        for (const t of this.transceivers) if (!this.fired.has(t)) { this.fired.add(t); if (this.ontrack) this.ontrack({ track: t.receiver.track }); }
        net.maybeConnect(this);
      }
      addIceCandidate(c: any) { this.candidates.push(c); return Promise.resolve(); }
      close() {
        if (this.closed) return;
        this.closed = true;
        this.connectionState = 'closed';
        const other = this.remote && net.byId(this.remote);
        if (other && !other.closed) {
          net.clock.add(() => net.setState(other, 'disconnected'), 1000, false, 'net');
          net.clock.add(() => net.setState(other, 'failed'), 6000, false, 'net');
        }
      }
    };
  }
}

// ---------------------------------------------------------------------------------------------
// a room of pages

function room() {
  const clock = new Clock();
  const server = new Server(clock);
  const net = new Net(clock);
  const killed = new Set<string>();
  let loads = 0;
  const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };
  function open(id: string, opts: { noMedia?: boolean } = {}) {
    const tag = id + '#' + (++loads);
    let r = loads * 7919;
    const ev = { streams: [] as string[], leaves: [] as string[], states: [] as [string, string][], data: [] as [string, any][], rosters: [] as string[][] };
    const local = opts.noMedia ? null : new FakeStream([track('audio'), track('video')]);
    const mesh = Mesh.join({
      roomId: 'room-1', peerId: id, name: id.toUpperCase(), localStream: local,
      iceServers: [{ urls: ['stun:example.invalid:3478'] }],
      onPeerStream: (pid: string) => ev.streams.push(pid),
      onPeerLeave: (pid: string) => ev.leaves.push(pid),
      onPeerState: (pid: string, st: string) => ev.states.push([pid, st]),
      onData: (from: string, p: any) => ev.data.push([from, p]),
      onRoster: (l: any[]) => ev.rosters.push(l.map((x) => x.peerId)),
      deps: {
        fetch: (u: string, i: any) => (killed.has(tag) ? Promise.reject(new Error('page gone')) : server.fetch(u, i)),
        RTCPeerConnection: net.rtcFor(id, tag),
        MediaStream: FakeStream,
        ...clock.api(tag),
        random: () => { r = (r * 16807) % 2147483647; return r / 2147483647; },
        document: doc,
        log: () => {},
      },
    });
    return {
      id, tag, mesh, ev, local,
      kill() { killed.add(tag); clock.kill(tag); net.killOwnerTag(tag); },
      pcTo(other: string) { return net.live(id, other)[0]; },
      lastState(other: string) { const s = ev.states.filter((x) => x[0] === other); return s.length ? s[s.length - 1][1] : undefined; },
    };
  }
  return { clock, server, net, open, doc };
}

const offersBetween = (server: Server, from: string, to: string) =>
  server.sent('sdp', (r) => r.from === from && r.to === to && r.payload?.body?.type === 'offer');

// ---------------------------------------------------------------------------------------------

describe('pure helpers', () => {
  it('one side of every pair offers, and both sides agree which', () => {
    expect(Mesh.isOfferer('a', 'b')).toBe(true);
    expect(Mesh.isOfferer('b', 'a')).toBe(false);
    expect(Mesh.isOfferer('10', '9')).toBe(true);   // compared as text, the same on both sides
    expect(Mesh.isOfferer('9', '10')).toBe(false);
  });
  it('accepts version 2 only, and never a message addressed to another load of the page', () => {
    expect(Mesh.accepts({ v: 2, sid: 'x', to: null, gen: 1, body: {} }, 'me')).toBe(true);
    expect(Mesh.accepts({ v: 2, sid: 'x', to: 'me', gen: 1, body: {} }, 'me')).toBe(true);
    expect(Mesh.accepts({ v: 2, sid: 'x', to: 'old-load', gen: 1, body: {} }, 'me')).toBe(false);
    expect(Mesh.accepts({ type: 'offer', sdp: 'v=0' }, 'me')).toBe(false);   // version 1 shape
    expect(Mesh.accepts({ name: 'Somebody' }, 'me')).toBe(false);           // version 1 join notice
    expect(Mesh.accepts(null, 'me')).toBe(false);
  });
  it('the video budget falls as the call grows, and a shared screen stays sharp', () => {
    const b = [1, 2, 3, 4, 5].map((n) => Mesh.videoBudget(n, false));
    for (let i = 1; i < b.length; i++) expect(b[i].maxBitrate).toBeLessThan(b[i - 1].maxBitrate);
    expect(b[0]).toEqual({ maxBitrate: 1500000, scaleResolutionDownBy: 1 });
    expect(b[4]).toEqual({ maxBitrate: 380000, scaleResolutionDownBy: 2 });
    expect(Mesh.videoBudget(4, true)).toEqual({ maxBitrate: 800000, scaleResolutionDownBy: 1 });
    // five people each sending to four others stays inside a modest home upload
    expect(Mesh.videoBudget(4, false).maxBitrate * 4).toBeLessThanOrEqual(2_000_000);
  });
});

describe('a call of three', () => {
  it('connects every pair, with exactly one offer per pair, from the lower id', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b'), c = R.open('c');
    await R.clock.advance(8000);
    for (const [p, others] of [[a, ['b', 'c']], [b, ['a', 'c']], [c, ['a', 'b']]] as const) {
      expect(p.mesh.peerCount()).toBe(2);
      for (const o of others) expect(p.lastState(o)).toBe('connected');
    }
    expect(offersBetween(R.server, 'a', 'b').length).toBe(1);
    expect(offersBetween(R.server, 'a', 'c').length).toBe(1);
    expect(offersBetween(R.server, 'b', 'c').length).toBe(1);
    for (const [x, y] of [['b', 'a'], ['c', 'a'], ['c', 'b']]) expect(offersBetween(R.server, x, y).length).toBe(0);
    // every page received a stream from each of the others
    expect(new Set(a.ev.streams)).toEqual(new Set(['b', 'c']));
    expect(new Set(c.ev.streams)).toEqual(new Set(['a', 'b']));
  });

  it('a person with no camera or microphone still joins, and still sees and hears the others', async () => {
    const R = room();
    const a = R.open('a'), w = R.open('w', { noMedia: true });
    await R.clock.advance(6000);
    expect(a.lastState('w')).toBe('connected');
    expect(w.lastState('a')).toBe('connected');
    expect(w.ev.streams).toContain('a');
    // nothing is sent from the watcher, and the watcher's connection still carries both kinds
    const wpc = w.pcTo('a');
    expect(wpc.transceivers.map((t: any) => t.kind).sort()).toEqual(['audio', 'video']);
    expect(wpc.transceivers.every((t: any) => t.sender.track === null)).toBe(true);
    expect(wpc.transceivers.every((t: any) => t.direction === 'sendrecv')).toBe(true);
    // a camera turned on later reaches the other side without a new offer
    const offersBefore = R.server.sent('sdp').length;
    const cam = track('video');
    w.mesh.setTrack('video', cam);
    await R.clock.advance(500);
    expect(wpc.transceivers.find((t: any) => t.kind === 'video').sender.track).toBe(cam);
    expect(R.server.sent('sdp').length).toBe(offersBefore);
  });

  it('a shared screen replaces the camera on every connection and raises its budget', async () => {
    const R = room();
    const a = R.open('a'); R.open('b'); R.open('c');
    await R.clock.advance(8000);
    const screen = track('video');
    a.mesh.setTrack('video', screen, { screen: true });
    await R.clock.advance(200);
    for (const o of ['b', 'c']) {
      const v = a.pcTo(o).transceivers.find((t: any) => t.kind === 'video').sender;
      expect(v.track).toBe(screen);
      expect(v.params.encodings[0]).toEqual(Mesh.videoBudget(2, true));
    }
    a.mesh.setTrack('video', a.local!.getVideoTracks()[0], { screen: false });
    await R.clock.advance(200);
    expect(a.pcTo('b').transceivers.find((t: any) => t.kind === 'video').sender.params.encodings[0]).toEqual(Mesh.videoBudget(2, false));
  });
});

describe('reloads', () => {
  it('the answering side reloads: the new page is connected and the old one forgotten', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    b.mesh.leave();
    const b2 = R.open('b');
    await R.clock.advance(8000);
    expect(b2.lastState('a')).toBe('connected');
    expect(a.lastState('b')).toBe('connected');
    expect(a.mesh.peerCount()).toBe(1);
    expect(R.net.live('a', 'b').length).toBe(1);
  });

  it('the offering side reloads: the other side takes the new offer instead of refusing it', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    a.mesh.leave();
    const a2 = R.open('a');
    await R.clock.advance(8000);
    expect(a2.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
    expect(R.net.live('b', 'a').length).toBe(1);
  });

  it('a late leave from the replaced page does not end the new connection', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    // the reload: the new page is in before the old page's leave lands
    const b2 = R.open('b');
    await R.clock.advance(6000);
    expect(a.lastState('b')).toBe('connected');
    b.mesh.leave();                       // old page, old sid, arrives last
    await R.clock.advance(10000);
    expect(a.lastState('b')).toBe('connected');
    expect(a.mesh.peerCount()).toBe(1);
    expect(a.ev.leaves.filter((x) => x === 'b').length).toBe(0);
    expect(b2.lastState('a')).toBe('connected');
  });
});

describe('network trouble', () => {
  it('a short blip heals by itself: reconnecting, then connected, with no renegotiation', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    const offers = R.server.sent('sdp').length;
    const pc = a.pcTo('b');
    R.net.flap('a', 'b', 2000);
    await R.clock.advance(6000);
    expect(a.ev.states.filter((s) => s[0] === 'b').map((s) => s[1]).slice(-2)).toEqual(['reconnecting', 'connected']);
    expect(R.server.sent('sdp').length).toBe(offers);
    expect(a.pcTo('b')).toBe(pc);
  });

  it('a connection stuck in disconnected is restarted after the grace period, not left frozen', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    const pc = a.pcTo('b');
    R.net.stall('a', 'b');
    await R.clock.advance(3000);
    expect(pc.offers.some((o: any) => o.restart)).toBe(false);   // still inside the grace period
    await R.clock.advance(4000);
    expect(pc.offers.some((o: any) => o.restart)).toBe(true);
    expect(a.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
  });

  it('a failure is repaired with an ICE restart on the same connection', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    const pc = a.pcTo('b');
    R.net.fail('a', 'b');
    await R.clock.advance(5000);
    expect(pc.offers.some((o: any) => o.restart)).toBe(true);
    expect(a.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
    expect(a.pcTo('b')).toBe(pc);
  });

  it('a restart that does not work is followed by a fresh connection under a new generation', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    const pc = a.pcTo('b');
    const genBefore = R.server.sent('sdp', (r) => r.from === 'a').slice(-1)[0].payload.gen;
    R.net.block('a', 'b');
    R.net.fail('a', 'b');
    await R.clock.advance(11000);         // the restart times out
    R.net.unblock('a', 'b');
    await R.clock.advance(4000);
    const pc2 = a.pcTo('b');
    expect(pc2).not.toBe(pc);
    expect(pc.closed).toBe(true);
    const genAfter = R.server.sent('sdp', (r) => r.from === 'a').slice(-1)[0].payload.gen;
    expect(genAfter).toBeGreaterThan(genBefore);
    expect(a.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
  });

  it('a path that stays blocked is reported unreachable, keeps trying, and recovers when it opens', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    R.net.block('a', 'b');
    R.net.fail('a', 'b');
    await R.clock.advance(60000);
    expect(a.ev.states.some((s) => s[0] === 'b' && s[1] === 'unreachable')).toBe(true);
    expect(a.lastState('b')).not.toBe('connected');
    R.net.unblock('a', 'b');
    await R.clock.advance(40000);
    expect(a.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
  });

  it('somebody whose page dies without a leave is removed once the roster stops listing them', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b'), c = R.open('c');
    await R.clock.advance(8000);
    c.kill();
    await R.clock.advance(25000);
    expect(a.ev.leaves).toContain('c');
    expect(b.ev.leaves).toContain('c');
    expect(a.mesh.peerCount()).toBe(1);
    expect(a.lastState('b')).toBe('connected');
  });

  it('somebody listed in the roster who never connects is dropped when the roster stops listing them', async () => {
    const R = room();
    const a = R.open('a');
    // '0' sorts before 'a', so 'a' waits for its offer, which never comes (a page that froze)
    R.server.presence.set('0', { name: 'Frozen', seen: R.clock.t });
    await R.clock.advance(10000);
    expect(R.server.sent('hello', (r) => r.from === 'a' && r.to === '0').length).toBeGreaterThan(0);
    await R.clock.advance(20000);          // past the 12 s roster window, then two polls
    expect(a.ev.leaves).toContain('0');
    const hellos = R.server.sent('hello', (r) => r.from === 'a' && r.to === '0').length;
    await R.clock.advance(20000);
    expect(R.server.sent('hello', (r) => r.from === 'a' && r.to === '0').length).toBe(hellos);
  });

  it('a request for an offer that is already on its way does not start the connection over', async () => {
    const R = room();
    R.net.block('a', 'b');                // keeps the first attempt in setup
    const a = R.open('a'), b = R.open('b');
    for (let i = 0; i < 40 && !a.pcTo('b'); i++) await R.clock.advance(100);
    const pc = a.pcTo('b');
    expect(pc).toBeTruthy();
    R.server.insert('room-1', 'b', 'a', 'hello', { v: 2, sid: b.mesh.sid, to: null, gen: 0, body: null });
    await R.clock.advance(2500);
    expect(a.pcTo('b')).toBe(pc);
    expect(offersBetween(R.server, 'a', 'b').length).toBe(1);
  });

  it('a lost offer is asked for again by the answering side before the setup timeout', async () => {
    const R = room();
    let dropped = 0;
    R.server.drop = (b) => b.action === 'signal' && b.kind === 'sdp' && b.payload?.body?.type === 'offer' && dropped++ === 0;
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(13000);
    expect(dropped).toBeGreaterThan(0);
    expect(R.server.sent('hello', (r) => r.from === 'b').length).toBeGreaterThan(0);
    expect(a.lastState('b')).toBe('connected');
    expect(b.lastState('a')).toBe('connected');
  });
});

describe('signalling economy and ordering', () => {
  it('ICE candidates go out in batches, not one request each', async () => {
    const R = room();
    R.open('a'); R.open('b');
    await R.clock.advance(5000);
    const ice = R.server.sent('ice');
    expect(ice.length).toBe(2);                                   // one batch per side
    for (const r of ice) expect(r.payload.body.length).toBe(3);   // all three candidates in it
  });

  it('a row that becomes visible late is still read, and nothing is handled twice', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    R.server.hideNextMs = 1500;           // this broadcast commits after a later row
    a.mesh.broadcast({ type: 'chat', body: 'first' });
    await R.clock.advance(50);
    a.mesh.broadcast({ type: 'chat', body: 'second' });
    await R.clock.advance(6000);
    const got = b.ev.data.filter((d) => d[1]?.type === 'chat').map((d) => d[1].body);
    expect(got.sort()).toEqual(['first', 'second']);
    expect(got.length).toBe(2);
  });

  it('a new page does not act on what happened in the room before it joined', async () => {
    const R = room();
    const a = R.open('a');
    await R.clock.advance(1000);
    a.mesh.broadcast({ type: 'chat', body: 'before you came' });
    await R.clock.advance(1000);
    const b = R.open('b');
    await R.clock.advance(4000);
    expect(b.ev.data.length).toBe(0);
  });

  it('polls slowly when alone, quickly while connecting, and every two seconds once connected', async () => {
    const R = room();
    R.open('a');
    await R.clock.advance(20000);
    const alone = R.server.gets.get('a')!.filter((t) => t > R.clock.t - 12000);
    const gaps = alone.slice(1).map((t, i) => t - alone[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2900);       // settled at the 3 s ceiling
    R.open('b');
    await R.clock.advance(20000);
    const busy = R.server.gets.get('a')!.filter((t) => t > R.clock.t - 10000);
    const g2 = busy.slice(1).map((t, i) => t - busy[i]);
    expect(Math.max(...g2)).toBeLessThanOrEqual(2100);
  });

  it('the same join notice seen again does not tear down a working connection', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    const pc = a.pcTo('b');
    const join = R.server.sent('join', (r) => r.from === 'b')[0];
    R.server.insert('room-1', 'b', null, 'join', join.payload);
    await R.clock.advance(4000);
    expect(a.pcTo('b')).toBe(pc);
    expect(offersBetween(R.server, 'a', 'b').length).toBe(1);
  });

  it('a version 1 message in the room is ignored rather than fed into a connection', async () => {
    const R = room();
    const a = R.open('a');
    await R.clock.advance(1000);
    R.server.insert('room-1', 'z', 'a', 'sdp', { type: 'offer', sdp: 'v=0' });
    R.server.insert('room-1', 'z', null, 'join', { name: 'Old page' });
    await R.clock.advance(3000);
    expect(a.mesh.peerCount()).toBe(0);
  });
});

describe('leaving', () => {
  it('leave() closes every connection, tells the room once, and is safe to call twice', async () => {
    const R = room();
    const a = R.open('a'), b = R.open('b');
    await R.clock.advance(5000);
    a.mesh.leave();
    a.mesh.leave();
    await R.clock.advance(4000);
    expect(R.server.sent('leave', (r) => r.from === 'a').length).toBe(1);
    expect(b.ev.leaves).toContain('a');
    expect(R.net.live('a', 'b').length).toBe(0);
    expect(b.mesh.peerCount()).toBe(0);
  });
});

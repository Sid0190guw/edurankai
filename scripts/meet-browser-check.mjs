// scripts/meet-browser-check.mjs — public/meet-mesh.js in a real browser: real peer connections
// between headless Chrome tabs, a fake camera and microphone, and a local stand-in for the signalling
// endpoint with the same contract as src/pages/api/portal/meet/[id]/signal.ts.
//
//   node scripts/meet-browser-check.mjs            (CHROME=<path to chrome> to choose the browser)
//
// Touches no database and no outside service: the server is in memory on 127.0.0.1, the address
// server handed to the browser is a local address nothing listens on, so only same-machine routes are
// used. Checks: three people connect pairwise with video playing; a reload reconnects; a shared screen
// replaces the camera; somebody with no camera or microphone joins; five people connect all ten
// pairs; closing a tab is a leave. Then the room page's own script (src/pages/portal/meet/[id].astro)
// in the same way: tiles, sound, hand, mute, camera, a person with no devices who turns a camera on.
// src/lib/meet-mesh.test.ts covers the failure paths in simulation.
import http from 'node:http';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MESH = fileURLToPath(new URL('../public/meet-mesh.js', import.meta.url));
const PORT = 8765;
const BASE = 'http://127.0.0.1:' + PORT;
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME to its path.'); process.exit(2); }
const PROFILE = mkdtempSync(join(tmpdir(), 'meet-check-'));

// ---- the signalling stand-in -----------------------------------------------------------------
const rows = []; let nextId = 1; const presence = new Map();   // key room|peer
const sidOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(v) ? v : null);
const notice = (kind, sid, name) => (!sid ? (kind === 'join' ? { name } : {}) : { v: 2, sid, to: null, gen: 0, body: kind === 'join' ? { name } : null });
const roster = (room) => { const out = []; const now = Date.now(); for (const [k, p] of presence) { const [r, peer] = k.split('|'); if (r === room && p.seen > now - 12000) out.push({ peerId: peer, name: p.name }); } return out; };
const insert = (room, from, to, kind, payload) => { rows.push({ id: nextId++, room, from, to, kind, payload, at: Date.now() }); };
const PAGE = `<!doctype html><html><body>
<video id="v" autoplay muted playsinline></video><div id="remotes"></div>
<script src="/meet-mesh.js?v=2"></script>
<script>
const q = new URLSearchParams(location.search);
window.T = { states: {}, streams: {}, leaves: [], data: [], ready: false };
(async () => {
  let local = null;
  if (q.get('media') !== 'none') local = await navigator.mediaDevices.getUserMedia({ audio: true, video: { width: 320, height: 240 } });
  T.local = local;
  window.mesh = AquinMesh.join({ roomId: q.get('room'), peerId: q.get('id'), name: q.get('id'), localStream: local,
    iceServers: [{ urls: 'stun:127.0.0.1:3478' }],
    onPeerStream: (id, s) => { T.streams[id] = s; let v = document.getElementById('v-' + id); if (!v) { v = document.createElement('video'); v.id = 'v-' + id; v.autoplay = true; v.muted = true; v.playsInline = true; document.getElementById('remotes').appendChild(v); } if (v.srcObject !== s) v.srcObject = s; v.play().catch(() => {}); },
    onPeerLeave: (id) => { T.leaves.push(id); const v = document.getElementById('v-' + id); if (v) v.remove(); delete T.streams[id]; },
    onPeerState: (id, st) => { T.states[id] = st; },
    onData: (f, p) => T.data.push([f, p]) });
  addEventListener('pagehide', () => mesh.leave());
  T.ready = true;
})();
window.report = () => { const out = { states: T.states, leaves: T.leaves, data: T.data.length, videos: {} };
  document.querySelectorAll('#remotes video').forEach((v) => { out.videos[v.id.slice(2)] = { w: v.videoWidth, h: v.videoHeight, t: Math.round(v.currentTime * 10) / 10 }; });
  return out; };
</script></body></html>`;
// THE ROOM PAGE'S OWN SCRIPT, in a bare page. src/pages/portal/meet/[id].astro needs a session and the
// database to render, so the page is rebuilt here from its parts: one empty element for every id its
// template declares (same tag, same input type), the same helper scripts from public/, and its inline
// script wrapped exactly as Astro's define:vars wraps it. Nothing is styled: this checks behaviour.
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const ROOM_SRC = readFileSync(fileURLToPath(new URL('../src/pages/portal/meet/[id].astro', import.meta.url)), 'utf8');
function roomPage(q) {
  const fm = ROOM_SRC.indexOf('---', 3) + 3;
  const scriptAt = ROOM_SRC.indexOf('<script is:inline define:vars={{');
  const tpl = ROOM_SRC.slice(fm, scriptAt);
  const els = []; const seen = new Set();
  for (const m of tpl.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*?)\sid="([^"{}]+)"([^>]*)>/g)) {
    const [, tag, pre, id, post] = m; if (seen.has(id)) continue; seen.add(id);
    const type = /\stype="([^"]+)"/.exec(pre + post);
    const t = tag.toLowerCase();
    if (['input', 'img', 'br', 'hr'].includes(t)) els.push(`<${t} id="${id}"${type ? ` type="${type[1]}"` : ''}>`);
    else if (t === 'select') els.push(`<select id="${id}"><option>Default</option></select>`);
    else els.push(`<${t} id="${id}"></${t}>`);
  }
  const helpers = [...ROOM_SRC.slice(scriptAt - 2000, scriptAt).matchAll(/<script src="([^"]+)" is:inline><\/script>/g)].map((m) => m[1]);
  const open = ROOM_SRC.indexOf('}}>', scriptAt);
  const body = ROOM_SRC.slice(open + 3, ROOM_SRC.indexOf('</script>', open));
  const uid = String(q.get('uid') || 'u1').replace(/[^a-z0-9]/g, '');
  const noMedia = q.get('nomedia') === '1';
  return `<!doctype html><html><body><div id="__dom">${els.join('')}</div>
<script>${noMedia ? `(() => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); let refused = 0;
  navigator.mediaDevices.getUserMedia = (c) => (refused++ < 3 ? Promise.reject(new DOMException('no device', 'NotFoundError')) : real(c)); })();` : ''}</script>
${helpers.map((h) => `<script src="${h}"></script>`).join('\n')}
<script>(function(){ const roomId = ${JSON.stringify(String(q.get('room') || 'rm1'))}; const isHost = false; const userId = ${JSON.stringify(uid)}; const myDisplayName = ${JSON.stringify(uid)}; const isRecordingFlag = false; const isLockedFlag = false;
${body}
})();</script></body></html>`;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (u.pathname === '/meet-mesh.js') return send(200, 'text/javascript', readFileSync(MESH, 'utf8'));
  if (u.pathname === '/peer.html') return send(200, 'text/html', PAGE);
  if (u.pathname === '/room.html') return send(200, 'text/html', roomPage(u.searchParams));
  if (u.pathname === '/api/portal/meet/ice') return send(200, 'application/json', JSON.stringify({ ok: true, iceServers: [{ urls: ['stun:127.0.0.1:3478'] }], relay: false, reason: 'not-configured' }));
  if (req.method === 'GET' && /^\/[a-z0-9-]+\.js$/.test(u.pathname) && existsSync(PUBLIC + u.pathname)) return send(200, 'text/javascript', readFileSync(PUBLIC + u.pathname, 'utf8'));
  const m = /^\/api\/portal\/meet\/([^/]+)\/signal$/.exec(u.pathname);
  if (!m) return send(404, 'text/plain', 'no');
  const room = decodeURIComponent(m[1]);
  if (req.method === 'GET') {
    const peer = u.searchParams.get('peerId') || ''; const since = parseInt(u.searchParams.get('since') || '0', 10) || 0;
    const sig = rows.filter((r) => r.room === room && r.id > since && r.from !== peer && (r.to === peer || r.to === null)).sort((a, b) => a.id - b.id).slice(0, 100)
      .map((r) => ({ id: r.id, from: r.from, to: r.to, kind: r.kind, payload: r.payload }));
    return send(200, 'application/json', JSON.stringify({ ok: true, signals: sig, roster: roster(room), cursor: sig.length ? sig[sig.length - 1].id : since }));
  }
  let raw = ''; for await (const c of req) raw += c;
  const b = JSON.parse(raw || '{}'); const peer = String(b.peerId || ''); const sid = sidOf(b.sid);
  let out = { ok: true };
  if (b.action === 'join' || b.action === 'heartbeat') {
    let cursor = 0; if (b.action === 'join') cursor = rows.filter((r) => r.room === room).reduce((mx, r) => Math.max(mx, r.id), 0);
    presence.set(room + '|' + peer, { name: String(b.name || ''), seen: Date.now() });
    if (b.action === 'join') insert(room, peer, null, 'join', notice('join', sid, String(b.name || '')));
    out = { ok: true, roster: roster(room), ...(b.action === 'join' ? { cursor } : {}) };
  } else if (b.action === 'leave') { presence.delete(room + '|' + peer); insert(room, peer, null, 'leave', notice('leave', sid, '')); }
  else if (b.action === 'signal') { insert(room, peer, b.to ? String(b.to) : null, String(b.kind || 'msg'), b.payload || {}); }
  send(200, 'application/json', JSON.stringify(out));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// ---- the browser -----------------------------------------------------------------------------
const DBG = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${PROFILE}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
let ok = 0, bad = 0; const results = [];
const check = (name, cond, detail) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : '')); cond ? ok++ : bad++; };
async function waitFor(f, ms = 15000) { const end = Date.now() + ms; for (;;) { try { const v = await f(); if (v) return v; } catch {} if (Date.now() > end) return null; await sleep(300); } }
class Tab {
  static async open(url) {
    const t = await (await fetch(`http://127.0.0.1:${DBG}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
    const tab = new Tab(t); await tab.connect(); await tab.send('Runtime.enable'); return tab;
  }
  constructor(t) { this.t = t; this.id = 0; this.wait = new Map(); this.errors = []; }
  connect() { return new Promise((res, rej) => { this.ws = new WebSocket(this.t.webSocketDebuggerUrl); this.ws.onopen = res; this.ws.onerror = rej;
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
      if (m.id && this.wait.has(m.id)) { this.wait.get(m.id)(m); this.wait.delete(m.id); } }; }); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((r) => this.wait.set(id, r)); }
  async eval(expr) { const m = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails)); return m.result?.result?.value; }
  report() { return this.eval('window.report && window.report()'); }
  async close() { await fetch(`http://127.0.0.1:${DBG}/json/close/${this.t.id}`); try { this.ws.close(); } catch {} }
}
const flowing = async (tab, peer) => { const a = (await tab.report())?.videos?.[peer]; await sleep(1200); const b = (await tab.report())?.videos?.[peer]; return a && b && b.w > 0 && b.t > a.t ? b : null; };
try {
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DBG}/json/version`)).ok, 15000);
  const url = (id, room, extra = '') => `${BASE}/peer.html?id=${id}&room=${room}${extra}`;

  // 1. three people
  const a = await Tab.open(url('a', 'r1')), b = await Tab.open(url('b', 'r1')), c = await Tab.open(url('c', 'r1'));
  const allUp = await waitFor(async () => { const rs = await Promise.all([a, b, c].map((t) => t.report())); return rs.every((r) => r && Object.values(r.states).filter((s) => s === 'connected').length === 2) ? rs : null; }, 20000);
  check('three tabs: every pair connected', !!allUp, allUp && allUp.map((r) => r.states));
  for (const [tab, name, others] of [[a, 'a', ['b', 'c']], [b, 'b', ['a', 'c']], [c, 'c', ['a', 'b']]]) for (const o of others) {
    const f = await waitFor(() => flowing(tab, o), 10000);
    check(`video from ${o} is playing on ${name}`, !!f, f);
  }

  // 2. reload one of them
  await b.send('Page.reload');
  const backUp = await waitFor(async () => { const [ra, rb, rc] = await Promise.all([a.report(), b.report(), c.report()]);
    return ra?.states.b === 'connected' && rc?.states.b === 'connected' && rb && Object.values(rb.states).filter((s) => s === 'connected').length === 2 ? [ra, rb, rc] : null; }, 25000);
  check('after b reloads: a and c reconnect to the new page', !!backUp, backUp && backUp.map((r) => r.states));
  results.push('INFO the old page left before the new one joined, so a saw: ' + JSON.stringify(backUp && backUp[0].leaves) + ' then a reconnect');
  for (const [tab, name, o] of [[a, 'a', 'b'], [b, 'b', 'a'], [b, 'b', 'c']]) { const f = await waitFor(() => flowing(tab, o), 10000); check(`after reload, video from ${o} plays on ${name}`, !!f, f); }

  // 3. a shared screen replaces the camera without renegotiating
  await a.eval(`(() => { const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; const g = cv.getContext('2d'); let n = 0;
    setInterval(() => { g.fillStyle = 'hsl(' + (n++ % 360) + ',60%,50%)'; g.fillRect(0, 0, 640, 360); }, 50);
    const t = cv.captureStream(15).getVideoTracks()[0]; window.mesh.setTrack('video', t, { screen: true }); return true; })()`);
  const swapped = await waitFor(async () => { const v = (await b.report())?.videos?.a; return v && v.w === 640 && v.h === 360 ? v : null; }, 15000);
  check('a shared screen reaches b in place of the camera (640x360)', !!swapped, swapped || (await b.report())?.videos?.a);

  // 4. somebody with no camera or microphone
  const w = await Tab.open(url('w', 'r2', '&media=none')), d = await Tab.open(url('d', 'r2'));
  const wUp = await waitFor(async () => (await w.report())?.states.d === 'connected' && (await d.report())?.states.w === 'connected', 20000);
  check('a person with no camera or microphone connects', !!wUp);
  const wf = await waitFor(() => flowing(w, 'd'), 10000);
  check('and sees the other person', !!wf, wf);

  // 4b. five people, the size this is built for
  const five = [];
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) five.push(await Tab.open(url(id, 'r5')));
  const fiveUp = await waitFor(async () => { const rs = await Promise.all(five.map((t) => t.report())); return rs.every((r) => r && Object.values(r.states).filter((s) => s === 'connected').length === 4) ? rs : null; }, 30000);
  check('five tabs: all ten pairs connected', !!fiveUp, fiveUp ? fiveUp.map((r) => Object.keys(r.states).length) : (await Promise.all(five.map((t) => t.report()))).map((r) => r && r.states));
  for (const o of ['p1', 'p2', 'p3', 'p4']) { const f = await waitFor(() => flowing(five[4], o), 10000); check(`five tabs: video from ${o} plays on p5`, !!f, f); }
  for (const t of five) await t.close();

  // 5. closing a tab is a leave
  await c.close();
  const left = await waitFor(async () => (await a.report())?.leaves.includes('c') && (await b.report())?.leaves.includes('c'), 15000);
  check('closing a tab removes that person for the others', !!left);
  const stillAB = await a.report();
  check('the others stay connected', stillAB?.states.b === 'connected', stillAB?.states);

  // 6. THE ROOM PAGE'S OWN SCRIPT: two people, then a third with no devices who turns a camera on.
  const room = (uid, extra = '') => `${BASE}/room.html?room=rm1&uid=${uid}${extra}`;
  const tile = (pid) => `document.querySelector('#tileGrid .mt-tile[data-pid="${pid}"]')`;
  const vid = (pid) => `(${tile(pid)} && ${tile(pid)}.querySelector('video'))`;
  const u1 = await Tab.open(room('u1')), u2 = await Tab.open(room('u2'));
  const playing = async (tab, pid) => { const a0 = await tab.eval(`${vid(pid)} ? ${vid(pid)}.currentTime : -1`); await sleep(1200);
    const b0 = await tab.eval(`${vid(pid)} ? [${vid(pid)}.videoWidth, ${vid(pid)}.currentTime, ${vid(pid)}.paused] : null`); return b0 && b0[0] > 0 && b0[1] > a0 && !b0[2] ? b0 : null; };
  const r1 = await waitFor(() => playing(u1, 'u2'), 25000), r2 = await waitFor(() => playing(u2, 'u1'), 15000);
  check('room page: u1 sees u2 in a tile, video playing', !!r1, r1);
  check('room page: u2 sees u1 in a tile, video playing', !!r2, r2);
  const snd = await waitFor(() => u1.eval(`(() => { const a = document.querySelector('#remoteAudio audio'); return a && a.srcObject && a.srcObject.getAudioTracks().length && !a.paused ? true : null; })()`), 10000);
  check('room page: u2 is heard through an audio element outside the grid', !!snd);
  check('room page: every video element is muted (sound only from the audio elements)', await u1.eval(`[...document.querySelectorAll('#tileGrid video')].every((v) => v.muted)`));
  await u1.eval(`window.__keep = ${vid('u2')}; true`);
  await u2.eval(`document.getElementById('handBtn').click(); true`);
  const hand = await waitFor(() => u1.eval(`${tile('u2')} && ${tile('u2')}.querySelector('.mt-tile-icon.hand') ? true : null`), 10000);
  check('room page: a raised hand on u2 shows on u1', !!hand);
  check('room page: the redraw kept the same video element (no restart)', await u1.eval(`${vid('u2')} === window.__keep && !window.__keep.paused`));
  await u2.eval(`document.getElementById('micBtn').click(); true`);
  const muted = await waitFor(() => u1.eval(`(() => { const t = ${tile('u2')}; return t && t.querySelector('.mt-tile-name svg line[x1="1"]') ? true : null; })()`), 10000);
  check('room page: muting on u2 shows as muted on u1', !!muted);
  await u2.eval(`document.getElementById('camBtn').click(); true`);
  const camOff = await waitFor(() => u1.eval(`${tile('u2')} && ${tile('u2')}.querySelector('.placeholder') ? true : null`), 10000);
  check('room page: camera off on u2 shows the placeholder on u1', !!camOff);
  await u2.eval(`document.getElementById('camBtn').click(); true`);
  const camOn = await waitFor(() => u1.eval(`${tile('u2')} && !${tile('u2')}.querySelector('.placeholder') ? true : null`), 10000);
  check('room page: camera back on clears the placeholder', !!camOn);

  const u3 = await Tab.open(room('u3', '&nomedia=1'));
  const r3 = await waitFor(() => playing(u3, 'u1'), 25000);
  check('room page: u3 with no camera or microphone is in the call and sees u1', !!r3, r3);
  const u3tile = await waitFor(() => u1.eval(`${tile('u3')} && ${tile('u3')}.querySelector('.placeholder') ? true : null`), 10000);
  check('room page: u1 shows u3 with a placeholder', !!u3tile);
  await u3.eval(`document.getElementById('camBtn').click(); true`);
  const r3b = await waitFor(() => playing(u1, 'u3'), 20000);
  check('room page: u3 turns a camera on later and u1 sees it', !!r3b, r3b);
  check('room page: attendee count reads 3 IN ROOM', (await u1.eval(`document.getElementById('attendeeCount').textContent`)) === '3 IN ROOM', await u1.eval(`document.getElementById('attendeeCount').textContent`));
  for (const [n, t] of [['u1', u1], ['u2', u2], ['u3', u3]]) check(`room page: no uncaught error on ${n}`, t.errors.length === 0, t.errors.slice(0, 3));
} catch (e) { check('driver ran', false, String(e && e.stack || e)); }
finally { try { chrome.kill(); } catch {} server.close(); try { rmSync(PROFILE, { recursive: true, force: true }); } catch {} }
console.log(results.join('\n')); console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);

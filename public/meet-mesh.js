/*
 * meet-mesh.js (version 2) — the WebRTC mesh behind /portal/meet/<code> and the live classroom.
 *
 * Every participant holds one RTCPeerConnection to every other. Signalling goes over HTTP polling to
 * /api/portal/meet/<room>/signal, so it runs on serverless hosting with no socket server. A mesh is
 * right for small calls (each browser sends one copy of its video to each other participant), which
 * is what this is for: two to five people. Larger rooms need a media server, which this does not have.
 *
 * WHAT VERSION 1 GOT WRONG, AND WHAT REPLACES IT
 *
 *  - A connection that went 'disconnected' was closed for good. 'disconnected' is what a network blip,
 *    a Wi-Fi to mobile switch or a laptop lid looks like for a few seconds, and nothing ever rebuilt
 *    the connection, so one blip froze that person's tile for the rest of the call. Now: a grace
 *    period, then an ICE restart on the same connection, then a fresh connection, retried with
 *    back-off for as long as the person is still in the room. The page is told 'reconnecting', and
 *    'unreachable' after three attempts, so it can say so instead of showing a frozen picture.
 *  - Reloading the page broke the call. The other side kept its connection to the old page and fed the
 *    new page's offer into it, which a browser refuses (a different certificate), silently. Now every
 *    page load has its own session id (sid) and every connection a generation number (gen); a message
 *    for an earlier load or generation is ignored, and an offer from a new one replaces the connection.
 *  - Both sides offered at once on every join (the newcomer from the roster, the others on the join
 *    notice). Now exactly one side of each pair offers: the one whose peer id sorts first. No glare.
 *  - Without a camera or microphone you could not join at all, and a camera turned on later never
 *    reached anybody. Now the offerer always creates one audio and one video transceiver, the answerer
 *    adopts them, and tracks are swapped with replaceTrack: no renegotiation, and receive-only works.
 *  - Each ICE candidate was its own request (and its own database insert). Candidates are batched, and
 *    each peer's messages are sent one after another so they are stored in the order they were made.
 *  - A new page started reading signals from the beginning of the room's last minute, so it acted on
 *    joins, leaves and answers meant for whoever was there before. It now starts from its own join.
 *
 * API (unchanged where version 1 had it):
 *   AquinMesh.join({ roomId, peerId, name, localStream, iceServers,
 *                    onPeerStream(id, stream), onPeerLeave(id), onRoster(list), onData(from, payload),
 *                    onPeerState(id, 'connected'|'reconnecting'|'unreachable') })
 *     -> { leave(), replaceLocalStream(stream), setTrack(kind, track, { screen }), broadcast(payload),
 *          peerCount(), peerStates(), sid }
 */
(function () {
  'use strict';

  var VERSION = 2;
  var DEFAULT_ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

  var HEARTBEAT_MS = 5000;
  var POLL_FAST_MS = 1000;            // while anybody is still connecting
  var POLL_BUSY_MAX_MS = 2000;        // everybody connected
  var POLL_EMPTY_MAX_MS = 3000;       // alone in the room: a newcomer waits at most this long for us
  var POLL_EMPTY_HIDDEN_MAX_MS = 6000;
  var ICE_BATCH_MS = 120;
  var DISCONNECT_GRACE_MS = 4000;     // 'disconnected' often heals by itself within a few seconds
  var SETUP_TIMEOUT_MS = 15000;       // a connection that never connects is treated as failed
  var RESTART_CHECK_MS = 10000;
  var HELLO_AFTER_MS = 8000;          // the answerer asks for an offer it has waited this long for
  var UNREACHABLE_AFTER = 3;
  var ROSTER_MISSES_TO_REMOVE = 2;
  // Signal ids come from a sequence, and a sequence number is taken when a row is inserted but becomes
  // visible only when it commits. Two people inserting at once can commit out of order, so a poll can
  // see id 101 before id 100 exists, and a cursor that jumps to 101 never sees 100: an offer or answer
  // lost for good. Each poll therefore re-reads a few ids behind the cursor and skips the ones it has
  // already handled.
  var SINCE_OVERLAP = 25;

  // ---- pure helpers (exported for the tests) --------------------------------------------------------

  /** What one outgoing video may use, by how many people it is sent to. A mesh sends one copy each. */
  function videoBudget(peerCount, screen) {
    var n = Math.max(1, Math.floor(Number(peerCount) || 1));
    var bps = n <= 1 ? 1500000 : n === 2 ? 900000 : n === 3 ? 650000 : n === 4 ? 500000 : 380000;
    var scale = n <= 2 ? 1 : n === 3 ? 1.5 : 2;
    if (screen) { bps = Math.round(bps * 1.6); scale = 1; }   // text on a shared screen must stay sharp
    return { maxBitrate: bps, scaleResolutionDownBy: scale };
  }

  /** Exactly one side of a pair offers: the peer id that sorts first. Both sides compute the same answer. */
  function isOfferer(myId, otherId) { return String(myId) < String(otherId); }

  /** Version 2 messages only, and never one addressed to an earlier load of this page. */
  function accepts(env, mySid) {
    if (!env || typeof env !== 'object' || env.v !== VERSION) return false;
    if (env.to && env.to !== mySid) return false;
    return true;
  }

  function randomId(rand) {
    var s = '', abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (var i = 0; i < 12; i++) s += abc.charAt(Math.floor((rand() || 0) * abc.length) % abc.length);
    return s;
  }

  function connState(pc) {
    var s = pc && pc.connectionState;
    if (s) return s;
    var i = pc && pc.iceConnectionState;          // browsers without connectionState
    if (i === 'completed') return 'connected';
    if (i === 'checking') return 'connecting';
    return i || 'new';
  }

  function deps(o) {
    o = o || {};
    var g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    return {
      fetch: o.fetch || function (u, i) { return g.fetch(u, i); },
      RTC: o.RTCPeerConnection || g.RTCPeerConnection,
      MediaStream: o.MediaStream || g.MediaStream,
      setTimeout: o.setTimeout || function (f, ms) { return setTimeout(f, ms); },
      clearTimeout: o.clearTimeout || function (t) { return clearTimeout(t); },
      setInterval: o.setInterval || function (f, ms) { return setInterval(f, ms); },
      clearInterval: o.clearInterval || function (t) { return clearInterval(t); },
      now: o.now || function () { return Date.now(); },
      random: o.random || Math.random,
      doc: o.document !== undefined ? o.document : (typeof document !== 'undefined' ? document : null),
      log: o.log || function (m) { try { console.warn('[meet-mesh] ' + m); } catch (e) { } },
    };
  }

  // ---- one participant's mesh -----------------------------------------------------------------------

  function join(opts) {
    opts = opts || {};
    var d = deps(opts.deps);
    var roomId = String(opts.roomId || '');
    var myId = String(opts.peerId || '');
    var base = '/api/portal/meet/' + encodeURIComponent(roomId) + '/signal';
    var iceServers = (opts.iceServers && opts.iceServers.length) ? opts.iceServers : DEFAULT_ICE;
    var mySid = randomId(d.random);
    var local = { audio: null, video: null, screen: false };
    takeStream(opts.localStream);

    var peers = {};       // otherId -> the live connection record
    var gens = {};        // otherId -> the last generation I offered (I am the offerer)
    var attempts = {};    // otherId -> recovery attempts since that peer was last connected
    var waiting = {};     // otherId -> when I started waiting for their offer (I am the answerer)
    var misses = {};      // otherId -> polls in a row they were missing from the roster
    var states = {};      // otherId -> the last state the page was told
    var retries = {};     // otherId -> a scheduled reconnect
    var cursor = 0, floor = 0, seen = {}, alive = true, pollTimer = null, hbTimer = null, pollDelay = POLL_FAST_MS, lastRosterKey = null;

    function takeStream(stream) {
      if (!stream || !stream.getTracks) return;
      var a = stream.getAudioTracks ? stream.getAudioTracks()[0] : null;
      var v = stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
      if (a) local.audio = a;
      if (v) local.video = v;
    }

    function post(body) {
      return d.fetch(base, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ peerId: myId }, body)),
        keepalive: body.action === 'leave',
      }).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; });
    }

    /** Messages to one peer go one after another, so they are stored in the order they were made. */
    function send(P, kind, body) {
      var env = { v: VERSION, sid: mySid, to: P.remoteSid || null, gen: P.gen, body: body === undefined ? null : body };
      P.chain = P.chain.then(function () { if (alive) return post({ action: 'signal', to: P.id, kind: kind, payload: env }); });
      return P.chain;
    }
    function sendHello(id) {
      return post({ action: 'signal', to: id, kind: 'hello', payload: { v: VERSION, sid: mySid, to: null, gen: 0, body: null } });
    }

    function tell(id, state) {
      if (states[id] === state) return;
      states[id] = state;
      if (opts.onPeerState) { try { opts.onPeerState(id, state); } catch (e) { } }
    }
    function clearT(P, name) { if (P.timers[name]) { d.clearTimeout(P.timers[name]); P.timers[name] = null; } }

    function newPeer(id, offerer, gen) {
      var pc = new d.RTC({ iceServers: iceServers });
      var P = {
        id: id, pc: pc, offerer: offerer, gen: gen, remoteSid: null, chain: Promise.resolve(),
        pendingIce: [], iceOut: [], makingOffer: false, needsOffer: false, restartWanted: false,
        closed: false, connected: false, born: d.now(), tx: { audio: null, video: null },
        stream: d.MediaStream ? new d.MediaStream() : null, timers: {},
      };
      peers[id] = P;
      pc.onicecandidate = function (e) {
        if (P.closed || !e || !e.candidate) return;
        P.iceOut.push(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate);
        if (!P.timers.ice) P.timers.ice = d.setTimeout(function () { P.timers.ice = null; flushIce(P); }, ICE_BATCH_MS);
      };
      pc.ontrack = function (e) { if (!P.closed && e && e.track) onTrack(P, e.track); };
      pc.onconnectionstatechange = function () { onConnState(P); };
      pc.oniceconnectionstatechange = function () { if (!pc.connectionState) onConnState(P); };
      P.timers.setup = d.setTimeout(function () { P.timers.setup = null; if (!P.closed && !P.connected) recover(P, 'setup'); }, SETUP_TIMEOUT_MS);
      return P;
    }

    function flushIce(P) {
      clearT(P, 'ice');
      var batch = P.iceOut.splice(0);
      if (batch.length && !P.closed) send(P, 'ice', batch);
    }

    function onTrack(P, track) {
      var s = P.stream;
      if (s) {
        s.getTracks().forEach(function (t) { if (t.kind === track.kind && t !== track) s.removeTrack(t); });
        if (s.getTracks().indexOf(track) < 0) s.addTrack(track);
      }
      if (opts.onPeerStream) { try { opts.onPeerStream(P.id, s); } catch (e) { } }
    }

    function attachLocal(P) {
      ['audio', 'video'].forEach(function (k) {
        var t = P.tx[k];
        if (!t || !t.sender || !t.sender.replaceTrack) return;
        try { var r = t.sender.replaceTrack(local[k] || null); if (r && r.catch) r.catch(function (e) { d.log('replaceTrack ' + k + ': ' + (e && e.message)); }); } catch (e) { }
      });
    }

    /** A working connection about to be replaced (the other side reloaded): say so, do not go silent. */
    function replacing(id) {
      var P = peers[id];
      if (!P) return;
      if (P.connected) tell(id, 'reconnecting');
      closePeer(P);
    }

    function closePeer(P) {
      if (P.closed) return;
      P.closed = true;
      Object.keys(P.timers).forEach(function (n) { clearT(P, n); });
      try { P.pc.onicecandidate = P.pc.ontrack = P.pc.onconnectionstatechange = P.pc.oniceconnectionstatechange = null; } catch (e) { }
      try { P.pc.close(); } catch (e) { }
      if (peers[P.id] === P) delete peers[P.id];
    }

    function removePeer(id) {
      if (peers[id]) closePeer(peers[id]);
      if (retries[id]) { d.clearTimeout(retries[id]); delete retries[id]; }
      delete attempts[id]; delete waiting[id]; delete misses[id]; delete states[id];
      if (opts.onPeerLeave) { try { opts.onPeerLeave(id); } catch (e) { } }
      applyBitrates();
    }

    /** I am the offerer: a new connection, a new generation, both transceivers, then the offer. */
    function connect(id) {
      if (!alive) return null;
      if (retries[id]) { d.clearTimeout(retries[id]); delete retries[id]; }
      replacing(id);
      var gen = gens[id] = (gens[id] || 0) + 1;
      var P = newPeer(id, true, gen);
      try {
        P.tx.audio = P.pc.addTransceiver('audio', { direction: 'sendrecv' });
        P.tx.video = P.pc.addTransceiver('video', { direction: 'sendrecv' });
      } catch (e) { d.log('transceivers: ' + (e && e.message)); }
      attachLocal(P);
      negotiate(P, false);
      return P;
    }

    async function negotiate(P, restart) {
      if (P.closed) return;
      if (restart) P.restartWanted = true;
      if (P.makingOffer || P.pc.signalingState !== 'stable') { P.needsOffer = true; return; }
      P.needsOffer = false;
      var iceRestart = P.restartWanted;
      P.restartWanted = false;
      P.makingOffer = true;
      try {
        var offer = await P.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
        if (P.closed) return;
        await P.pc.setLocalDescription(offer);
        if (P.closed) return;
        var ld = P.pc.localDescription || offer;
        send(P, 'sdp', { type: ld.type, sdp: ld.sdp });
      } catch (e) {
        d.log('offer failed: ' + (e && e.message));
      } finally {
        P.makingOffer = false;
      }
    }

    function adoptTransceivers(P) {
      var list = P.pc.getTransceivers ? P.pc.getTransceivers() : [];
      list.forEach(function (t) {
        var kind = t && t.receiver && t.receiver.track && t.receiver.track.kind;
        if (!kind || P.tx[kind]) return;
        try { t.direction = 'sendrecv'; } catch (e) { }
        P.tx[kind] = t;
      });
      attachLocal(P);
    }

    function addIce(P, c) {
      try { var r = P.pc.addIceCandidate(c); if (r && r.catch) r.catch(function () { }); } catch (e) { }
    }
    function flushPendingIce(P) { P.pendingIce.splice(0).forEach(function (c) { addIce(P, c); }); }

    function onConnState(P) {
      if (P.closed) return;
      var s = connState(P.pc);
      if (s === 'connected') {
        P.connected = true;
        attempts[P.id] = 0;
        clearT(P, 'setup'); clearT(P, 'grace'); clearT(P, 'check');
        tell(P.id, 'connected');
        applyBitrates();
      } else if (s === 'disconnected') {
        P.connected = false;
        tell(P.id, 'reconnecting');
        if (!P.timers.grace) {
          P.timers.grace = d.setTimeout(function () {
            P.timers.grace = null;
            if (!P.closed && connState(P.pc) !== 'connected') recover(P, 'disconnected');
          }, DISCONNECT_GRACE_MS);
        }
      } else if (s === 'failed') {
        P.connected = false;
        tell(P.id, 'reconnecting');
        recover(P, 'failed');
      }
    }

    /** Bring a connection back: ICE restart first, then a fresh connection, then back-off. */
    function recover(P, why) {
      if (P.closed || !alive) return;
      var id = P.id;
      if (misses[id] >= 1) { removePeer(id); return; }       // not in the room any more: gone, not broken
      var n = attempts[id] = (attempts[id] || 0) + 1;
      if (n >= UNREACHABLE_AFTER) tell(id, 'unreachable');
      clearT(P, 'check');
      if (!P.offerer) {
        // Only the offerer offers. Ask it to, and ask again if nothing comes of it.
        send(P, 'restart', why || null);
        P.timers.check = d.setTimeout(function () {
          P.timers.check = null;
          if (!P.closed && !P.connected) recover(P, 'still-down');
        }, RESTART_CHECK_MS * Math.min(3, n));
        return;
      }
      if (n === 1 && P.pc.remoteDescription) {
        negotiate(P, true);
        P.timers.check = d.setTimeout(function () {
          P.timers.check = null;
          if (!P.closed && !P.connected) recover(P, 'restart-timeout');
        }, RESTART_CHECK_MS);
        return;
      }
      closePeer(P);
      var delay = n <= UNREACHABLE_AFTER ? 0 : Math.min(30000, 5000 * (n - UNREACHABLE_AFTER));
      if (!delay) { connect(id); return; }
      retries[id] = d.setTimeout(function () { delete retries[id]; if (alive && !peers[id]) connect(id); }, delay);
    }

    function applyBitrates() {
      var ids = Object.keys(peers);
      var connected = ids.filter(function (id) { return peers[id].connected; });
      var b = videoBudget(connected.length || ids.length, local.screen);
      connected.forEach(function (id) {
        var t = peers[id].tx.video;
        if (!t || !t.sender || !t.sender.getParameters || !t.sender.setParameters) return;
        try {
          var prm = t.sender.getParameters();
          if (!prm || !prm.encodings || !prm.encodings.length) return;
          prm.encodings[0].maxBitrate = b.maxBitrate;
          prm.encodings[0].scaleResolutionDownBy = b.scaleResolutionDownBy;
          var r = t.sender.setParameters(prm);
          if (r && r.catch) r.catch(function (e) { d.log('setParameters: ' + (e && e.message)); });
        } catch (e) { }
      });
    }

    // ---- incoming signals ---------------------------------------------------------------------------

    async function onSignal(from, kind, env) {
      from = String(from);
      if (from === myId) return;
      if (kind === 'data') { if (opts.onData) opts.onData(from, env); return; }   // app-level: chat, board, hands
      if (!accepts(env, mySid)) return;
      if (kind === 'join') return onJoin(from, env);
      if (kind === 'leave') return onLeave(from, env);
      if (kind === 'hello') return onHello(from, env);
      if (kind === 'restart') return onRestartRequest(from, env);
      if (kind === 'sdp') return onSdp(from, env);
      if (kind === 'ice') return onIce(from, env);
    }

    function onJoin(from, env) {
      var P = peers[from];
      misses[from] = 0;
      if (isOfferer(myId, from)) {
        if (P && !P.closed && P.remoteSid === env.sid) return;   // already talking to that page
        connect(from);                                           // replaces a connection to an earlier load
      } else {
        if (P && P.remoteSid && P.remoteSid !== env.sid) replacing(from);   // they reloaded; their offer follows
        if (!peers[from]) waiting[from] = d.now();
      }
    }

    function onLeave(from, env) {
      var P = peers[from];
      if (P && P.remoteSid && env.sid && P.remoteSid !== env.sid) return;   // the old page leaving after the new one arrived
      removePeer(from);
    }

    function onHello(from, env) {
      if (!isOfferer(myId, from)) return;
      var P = peers[from];
      if (P && !P.closed && P.connected && P.remoteSid === env.sid) return;
      // An offer made moments ago is probably still on its way; replacing it would only start over.
      if (P && !P.closed && !P.connected && d.now() - P.born < HELLO_AFTER_MS / 2) return;
      connect(from);
    }

    function onRestartRequest(from, env) {
      if (!isOfferer(myId, from)) return;
      var P = peers[from];
      if (!P) { connect(from); return; }
      // A request for an older connection, one already connected again, or one I am already restarting.
      if (env.gen !== P.gen || P.connected || P.timers.check) return;
      recover(P, 'asked');
    }

    async function onSdp(from, env) {
      var desc = env.body;
      if (!desc || !desc.type) return;
      var P = peers[from];
      if (desc.type === 'offer') {
        if (isOfferer(myId, from)) { d.log('an offer from a peer that should answer was ignored'); return; }
        var fresh = false;
        if (!P || P.closed || P.remoteSid !== env.sid || P.gen !== env.gen) {
          replacing(from);
          P = newPeer(from, false, env.gen);
          P.remoteSid = env.sid;
          fresh = true;
        }
        delete waiting[from];
        try {
          await P.pc.setRemoteDescription(desc);
          if (P.closed) return;
          if (fresh) adoptTransceivers(P);
          flushPendingIce(P);
          var answer = await P.pc.createAnswer();
          if (P.closed) return;
          await P.pc.setLocalDescription(answer);
          if (P.closed) return;
          var ld = P.pc.localDescription || answer;
          send(P, 'sdp', { type: ld.type, sdp: ld.sdp });
        } catch (e) {
          d.log('answer failed: ' + (e && e.message));
          recover(P, 'answer-failed');
        }
        return;
      }
      if (desc.type === 'answer') {
        if (!P || !P.offerer || P.closed || env.gen !== P.gen) return;
        if (P.pc.signalingState !== 'have-local-offer') return;
        P.remoteSid = env.sid;
        try {
          await P.pc.setRemoteDescription(desc);
          if (P.closed) return;
          flushPendingIce(P);
        } catch (e) {
          d.log('answer not applied: ' + (e && e.message));
          return;
        }
        if (P.needsOffer) negotiate(P, false);
      }
    }

    function onIce(from, env) {
      var P = peers[from];
      if (!P || P.closed || env.gen !== P.gen) return;
      if (!P.offerer && env.sid !== P.remoteSid) return;
      var list = Array.isArray(env.body) ? env.body : (env.body ? [env.body] : []);
      if (!P.pc.remoteDescription) { P.pendingIce.push.apply(P.pendingIce, list); return; }
      list.forEach(function (c) { addIce(P, c); });
    }

    // ---- the roster: who is here, and who should be connected to whom -----------------------------

    function reconcile(roster) {
      var present = {};
      (roster || []).forEach(function (p) {
        if (p && p.peerId != null && String(p.peerId) !== myId) present[String(p.peerId)] = true;
      });
      var known = {};
      [peers, waiting, retries].forEach(function (m) { Object.keys(m).forEach(function (id) { known[id] = true; }); });
      Object.keys(known).forEach(function (id) {
        if (present[id]) { misses[id] = 0; return; }
        misses[id] = (misses[id] || 0) + 1;
        var P = peers[id];
        // A connected peer is plainly here, whatever the roster says (a heartbeat can be late, and a
        // reloaded page's late 'leave' deletes the new page's presence until its next heartbeat). A
        // connection still being set up is left to its own setup timer, which asks the roster again.
        var settling = P && !P.closed && (P.connected || d.now() - P.born < SETUP_TIMEOUT_MS);
        if (misses[id] >= ROSTER_MISSES_TO_REMOVE && !settling) removePeer(id);
      });
      Object.keys(present).forEach(function (id) {
        if (peers[id] || retries[id]) return;
        if (isOfferer(myId, id)) { connect(id); return; }
        var now = d.now();
        if (!waiting[id]) waiting[id] = now;
        else if (now - waiting[id] >= HELLO_AFTER_MS) { waiting[id] = now; sendHello(id); }
      });
    }

    function rosterKeyOf(roster) {
      if (!roster || !roster.length) return '';
      return roster.map(function (p) { return p.peerId; }).sort().join(',');
    }
    function others(roster) { return (roster || []).filter(function (p) { return p && String(p.peerId) !== myId; }); }

    // ---- polling ------------------------------------------------------------------------------------
    //
    // Each poll is real work on the database, so the cadence follows what is happening: fast while a
    // connection is being set up, two seconds once everybody is connected, and slower only when this
    // page is alone in the room. Hidden is not absent (somebody presenting another window is hidden),
    // so visibility changes the cadence only for an empty room. A failed poll backs off too.

    function busy() {
      if (Object.keys(waiting).length) return true;
      return Object.keys(peers).some(function (id) { return !peers[id].connected; });
    }
    function pollCeiling() {
      if (busy()) return POLL_FAST_MS;
      if (Object.keys(peers).length > 0) return POLL_BUSY_MAX_MS;
      var hidden = false;
      try { hidden = !!(d.doc && d.doc.hidden); } catch (e) { }
      return hidden ? POLL_EMPTY_HIDDEN_MAX_MS : POLL_EMPTY_MAX_MS;
    }
    function schedulePoll(changed, failed) {
      var ceiling = pollCeiling();
      if (changed) pollDelay = POLL_FAST_MS;
      else if (failed) pollDelay = Math.max(2000, Math.min(Math.max(ceiling, 2000), pollDelay * 2));
      else pollDelay = Math.min(ceiling, Math.round(pollDelay * 1.5));
      if (alive) pollTimer = d.setTimeout(poll, pollDelay);
    }

    async function poll() {
      if (!alive) return;
      var changed = false, failed = false;
      try {
        // Never behind this page's own join: what came before it was meant for whoever was here then.
        var since = Math.max(floor, cursor - SINCE_OVERLAP);
        var r = await d.fetch(base + '?peerId=' + encodeURIComponent(myId) + '&since=' + since).then(function (x) { return x.json(); });
        if (!alive) return;
        if (r && r.ok) {
          if (r.cursor != null) cursor = Math.max(cursor, Number(r.cursor) || 0);
          var sigs = r.signals || [];
          // Signals before the roster: a join seen in the same poll as its roster entry is acted on
          // once, as a join, rather than twice.
          for (var i = 0; i < sigs.length; i++) {
            var sg = sigs[i];
            if (sg.id != null) {
              if (seen[sg.id]) continue;
              seen[sg.id] = true;
            }
            changed = true;
            try { await onSignal(sg.from, sg.kind, sg.payload); } catch (e) { d.log('signal: ' + (e && e.message)); }
            if (!alive) return;
          }
          Object.keys(seen).forEach(function (k) { if (Number(k) <= cursor - SINCE_OVERLAP * 2) delete seen[k]; });
          var key = rosterKeyOf(r.roster);
          if (key !== lastRosterKey) { changed = true; lastRosterKey = key; }
          if (opts.onRoster && r.roster) { try { opts.onRoster(others(r.roster)); } catch (e) { } }
          reconcile(r.roster || []);
        } else {
          failed = true;   // includes the endpoint's own {ok:false, degrade:true}, which arrives as HTTP 200
        }
      } catch (e) { failed = true; }
      schedulePoll(changed, failed);
    }

    function onVisible() {
      if (!alive) return;
      try { if (d.doc && d.doc.hidden) return; } catch (e) { return; }
      pollDelay = POLL_FAST_MS;
      d.clearTimeout(pollTimer);
      poll();
    }
    try { if (d.doc && d.doc.addEventListener) d.doc.addEventListener('visibilitychange', onVisible); } catch (e) { }

    post({ action: 'join', name: opts.name || '', sid: mySid }).then(function (r) {
      if (!alive) return;
      if (r && r.cursor != null) cursor = floor = Math.max(cursor, Number(r.cursor) || 0);
      if (r && r.roster) {
        lastRosterKey = rosterKeyOf(r.roster);
        if (opts.onRoster) { try { opts.onRoster(others(r.roster)); } catch (e) { } }
        reconcile(r.roster);
      }
      poll();
    });
    hbTimer = d.setInterval(function () { if (alive) post({ action: 'heartbeat', name: opts.name || '' }); }, HEARTBEAT_MS);

    function setTrack(kind, track, o) {
      if (kind !== 'audio' && kind !== 'video') return;
      local[kind] = track || null;
      if (kind === 'video') local.screen = !!(o && o.screen);
      Object.keys(peers).forEach(function (id) { attachLocal(peers[id]); });
      if (kind === 'video') applyBitrates();
    }

    return {
      sid: mySid,
      leave: function () {
        if (!alive) return;
        alive = false;
        d.clearTimeout(pollTimer);
        d.clearInterval(hbTimer);
        try { if (d.doc && d.doc.removeEventListener) d.doc.removeEventListener('visibilitychange', onVisible); } catch (e) { }
        Object.keys(retries).forEach(function (id) { d.clearTimeout(retries[id]); });
        Object.keys(peers).forEach(function (id) {
          closePeer(peers[id]);
          if (opts.onPeerLeave) { try { opts.onPeerLeave(id); } catch (e) { } }
        });
        post({ action: 'leave', sid: mySid });
      },
      /** Version 1's call: every kind of track the stream carries replaces the one being sent. */
      replaceLocalStream: function (stream) {
        if (!stream || !stream.getTracks) return;
        var a = stream.getAudioTracks ? stream.getAudioTracks()[0] : null;
        var v = stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
        if (a) setTrack('audio', a);
        if (v) setTrack('video', v);
      },
      setTrack: setTrack,
      broadcast: function (payload) { return post({ action: 'signal', to: null, kind: 'data', payload: payload }); },
      peerCount: function () { return Object.keys(peers).length; },
      peerStates: function () { var o = {}; Object.keys(states).forEach(function (k) { o[k] = states[k]; }); return o; },
    };
  }

  var api = { join: join, videoBudget: videoBudget, isOfferer: isOfferer, accepts: accepts, VERSION: VERSION };
  if (typeof window !== 'undefined') window.AquinMesh = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

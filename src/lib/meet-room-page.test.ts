// src/lib/meet-room-page.test.ts — the meeting room page is wired to the version 2 mesh.
//
// The room's call logic is an inline script (is:inline), and Astro passes an inline script through
// to the browser untouched: the build does not parse it, so a syntax error in it ships, and the
// whole room is dead on arrival with the build green. The first test below compiles that script.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => readFileSync(fileURLToPath(new URL('../../' + rel, import.meta.url)), 'utf8');
const PAGE = read('src/pages/portal/meet/[id].astro');
const CLASSROOM = read('src/pages/aquintutor/classroom/live.astro');

/** The room's own inline script: the one that receives the page's variables through define:vars. */
function roomScript(): { vars: string[]; body: string } {
  const open = PAGE.indexOf('<script is:inline define:vars={{');
  expect(open).toBeGreaterThan(0);
  const tagEnd = PAGE.indexOf('}}>', open);
  const varsSrc = PAGE.slice(open + '<script is:inline define:vars={{'.length, tagEnd);
  const vars = varsSrc.split(',').map((v) => v.split(':')[0].trim()).filter(Boolean);
  const close = PAGE.indexOf('</script>', tagEnd);
  return { vars, body: PAGE.slice(tagEnd + 3, close) };
}
/** The body of one function in the room script, up to the next top-level function. */
function fn(name: string): string {
  const { body } = roomScript();
  const re = new RegExp('(?:async )?function ' + name + '\\(');
  const m = re.exec(body);
  expect(m, name).toBeTruthy();
  const rest = body.slice(m!.index + 1);
  const next = rest.search(/\n(?:async )?function [A-Za-z_]+\(/);
  return body.slice(m!.index, next < 0 ? undefined : m!.index + 1 + next);
}

describe('the room script', () => {
  it('compiles', () => {
    const { vars, body } = roomScript();
    expect(vars).toEqual(['roomId', 'isHost', 'userId', 'myDisplayName', 'isRecordingFlag', 'isLockedFlag']);
    // eslint-disable-next-line no-new-func
    expect(() => new Function(...vars, body)).not.toThrow();
  });

  it('loads the version 2 mesh by a versioned address, on both pages that use it', () => {
    // The service worker serves unversioned static files stale-while-revalidate; a new address is
    // the only way the new file is used on the first load after the deploy.
    expect(PAGE).toContain('<script src="/meet-mesh.js?v=2" is:inline></script>');
    expect(CLASSROOM).toContain('<script src="/meet-mesh.js?v=2" is:inline></script>');
    expect(PAGE).not.toContain('<script src="/meet-mesh.js" is:inline>');
    expect(CLASSROOM).not.toContain('<script src="/meet-mesh.js" is:inline>');
  });
});

describe('joining', () => {
  it('starts the call whether or not a camera or microphone opened', () => {
    const init = fn('init');
    expect(init).toMatch(/await startLocalMedia\(\);\s*startMesh\(\);/);
    expect(init).not.toMatch(/if \(state\.localStream\) \{\s*startMesh\(\)/);
    expect(fn('startMesh')).not.toContain('!state.localStream');
  });

  it('falls back step by step: both, then sound only, then picture only', () => {
    const f = fn('startLocalMedia');
    expect(f).toContain('[{ video: VIDEO_C, audio: AUDIO_C }, { audio: AUDIO_C }, { video: VIDEO_C }]');
  });

  it('asks for the relay configuration before joining, and passes it and the call state handler', () => {
    const f = fn('startMesh');
    expect(f.indexOf('await meetIce()')).toBeGreaterThan(-1);
    expect(f.indexOf('await meetIce()')).toBeLessThan(f.indexOf('AquinMesh.join'));
    expect(f).toContain('iceServers: ice && ice.iceServers');
    expect(f).toContain('onPeerState: onPeerState');
    expect(fn('meetIce')).toContain("fetch('/api/portal/meet/ice'");
  });

  it('passes the server-recorded sender to the message handler, and av-state trusts only that', () => {
    expect(fn('startMesh')).toContain('onDataChannelMessage(JSON.stringify(payload), from)');
    const h = fn('onDataChannelMessage');
    expect(h).toContain("msg.type === 'av-state'");
    expect(h).toContain('participantFor(String(from))');
    expect(h).not.toMatch(/participantFor\(msg\./);
  });
});

describe('what is sent', () => {
  it('screen share, blur and device changes all replace the outgoing track', () => {
    expect(fn('startScreenShare')).toContain('syncOutgoing()');
    expect(fn('stopScreenShare')).toContain('syncOutgoing()');
    expect(fn('startBlur')).toContain('syncOutgoing()');
    expect(fn('stopBlur')).toContain('syncOutgoing()');
    expect(fn('switchDevice')).toContain('syncOutgoing()');
    expect(fn('toggleMic')).toContain('syncOutgoing()');
    expect(fn('toggleCam')).toContain('syncOutgoing()');
    const s = fn('syncOutgoing');
    expect(s).toContain("state.mesh.setTrack('audio'");
    expect(s).toContain("state.mesh.setTrack('video', v.track, { screen: v.screen })");
  });

  it('switches back to the camera before the screen track is stopped', () => {
    const f = fn('stopScreenShare');
    expect(f.indexOf('syncOutgoing()')).toBeLessThan(f.indexOf('.stop()'));
  });

  it('a missing camera or microphone can be opened later from the toggle', () => {
    expect(fn('toggleMic')).toContain("acquireTrack('audio')");
    expect(fn('toggleCam')).toContain("acquireTrack('video')");
  });

  it('the device pickers are wired', () => {
    const init = fn('init');
    expect(init).toContain("$('#camSelect')?.addEventListener('change'");
    expect(init).toContain("$('#micSelect')?.addEventListener('change'");
    expect(init).toContain("$('#spkSelect')?.addEventListener('change'");
  });
});

describe('what is shown and heard', () => {
  it('videos are kept across redraws instead of recreated', () => {
    const r = fn('renderTiles');
    expect(r).toContain('data-vslot');
    expect(r).toContain('slot.replaceWith(v)');
    expect(r).not.toMatch(/<video autoplay playsinline/);
    expect(fn('bindVideo')).toMatch(/if \(v\.srcObject !== \(stream \|\| null\)\)/);
  });

  it('sound comes from audio elements outside the grid, and every video is muted', () => {
    expect(fn('videoEl')).toContain('v.muted = true');
    expect(fn('attachRemoteAudio')).toContain("document.createElement('audio')");
    expect(fn('attachRemoteAudio')).toContain("$('#remoteAudio').appendChild(a)");
    expect(PAGE).toContain('<div id="remoteAudio" class="hidden" aria-hidden="true"></div>');
  });

  it('a browser that holds sound back gets one button, not a silent call', () => {
    expect(fn('playOrAsk')).toContain("NotAllowedError");
    expect(fn('playOrAsk')).toContain("$('#soundUnlock').classList.add('show')");
    expect(fn('init')).toContain("$('#soundUnlock')?.addEventListener('click', unlockSound)");
  });

  it('redraws from the roster only when who is here has changed', () => {
    const f = fn('onRoster');
    expect(f).toContain('if (key === state.rosterKey) return;');
    expect(f.indexOf('if (key === state.rosterKey) return;')).toBeLessThan(f.indexOf('renderTiles()'));
    expect(f.indexOf('if (key === state.rosterKey) return;')).toBeLessThan(f.indexOf("type: 'aquin-anim-req'"));
  });

  it('a share layout drops the count attribute that would override its columns', () => {
    expect(fn('renderTiles')).toContain("grid.removeAttribute('data-count')");
  });

  it('the call styles reach elements the script builds', () => {
    // A scoped block never matches script-built tiles. Both style blocks are global.
    expect((PAGE.match(/<style is:global>/g) || []).length).toBe(2);
    expect(PAGE).not.toMatch(/<style>\s/);
  });
});

describe('leaving', () => {
  it('leaves on pagehide as well as beforeunload, and restarts a page restored from the cache', () => {
    const { body } = roomScript();
    expect(body).toContain("window.addEventListener('beforeunload', leaveCall)");
    expect(body).toContain("window.addEventListener('pagehide', leaveCall)");
    expect(body).toContain("if (e.persisted) location.reload()");
    expect(fn('endCall')).toContain('state.mesh.leave()');
  });
});

describe('house rules in the changed files', () => {
  const FILES = [
    'src/pages/portal/meet/[id].astro',
    'public/meet-mesh.js',
    'src/lib/meet-ice.ts',
    'src/lib/meet-signal.ts',
    'src/pages/api/portal/meet/ice.ts',
    'src/pages/api/portal/meet/[id]/signal.ts',
  ];
  it('no emoji', () => {
    const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;
    for (const f of FILES) expect(EMOJI.test(read(f)), f).toBe(false);
  });
});

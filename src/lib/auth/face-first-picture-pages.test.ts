// Every other page that reads a face from the camera waits for its first picture too.
//
// The sign-in pages got this wait first (face-first-picture.test.ts). The same library rule applies
// wherever a face is read from a live video: public/vendor/face-api waits for a "load" event a video
// never fires unless readyState is already 3, so a look that starts before the first picture never
// ends. On these pages that left the ID card on "Looking for your face...", the ID check on "Looking
// for a face...", clock-out on "Reading a signature", an interview's preflight on "Detecting..." and
// the enrolment pages on a capture that never finished. Each now waits for a picture before its first
// look and says so when the camera sends none.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

function extract(src: string, page: string): string {
  const m = src.match(/function videoReady\(v, ms\) \{[\s\S]*?\n\s*\}\);\n\s*\}/);
  if (!m) throw new Error('videoReady not found on ' + page);
  return m[0];
}

function fakeVideo(readyState: number) {
  const listeners: Record<string, Set<() => void>> = {};
  return {
    readyState,
    addEventListener(n: string, f: () => void) { (listeners[n] ||= new Set()).add(f); },
    removeEventListener(n: string, f: () => void) { listeners[n]?.delete(f); },
    fire(n: string) { for (const f of [...(listeners[n] || [])]) f(); },
    count() { return Object.values(listeners).reduce((a, s) => a + s.size, 0); },
  };
}

/** Each page: where the camera is attached, the wait, and what must come after the wait. */
const PAGES: { file: string; attach: string; wait: string; after: string[]; failure: string }[] = [
  {
    file: 'src/pages/portal/employee/id-card.astro',
    attach: 'video.srcObject = s;',
    wait: 'return videoReady(video, 10000);',
    after: ["if (!hasPicture) throw new Error('camera-no-picture');", 'return grab();'],
    failure: "'The camera sent no picture.'",
  },
  {
    file: 'src/pages/verify/id/[token].astro',
    attach: 'video.srcObject = s;',
    wait: 'return videoReady(video, 10000);',
    after: ["if (!hasPicture) throw new Error('camera-no-picture');", 'return grab();'],
    failure: "'The camera sent no picture.'",
  },
  {
    file: 'src/pages/portal/employee/attendance/clock-out.astro',
    attach: 'video.srcObject = s;',
    wait: 'return videoReady(video, 10000).then(function (hasPicture) {',
    after: ["if (!hasPicture) throw new Error('camera-timeout');", 'return grab();'],
    failure: "'The camera did not start in time.'",
  },
  {
    file: 'src/pages/portal/face-setup.astro',
    attach: 'video.srcObject = stream;',
    wait: 'if (!(await videoReady(video, 10000))) {',
    after: ["throw new Error('no picture came from the camera');", 'enrollBtn.disabled = false;'],
    failure: "'Camera error: '",
  },
  {
    file: 'src/pages/portal/enroll-face.astro',
    attach: 'video.srcObject = stream;',
    wait: 'if (!(await videoReady(video, 10000))) {',
    after: ["throw new Error('no picture came from the camera');", 'captureBtn.disabled = false;', 'detectLoop();'],
    failure: "'Camera error: '",
  },
  {
    file: 'src/pages/enroll-face.astro',
    attach: 'videoEl.srcObject = stream;',
    wait: 'if (!(await videoReady(videoEl, 10000))) {',
    after: ["'The camera sent no picture. Close any other app using it, then press Camera on again.'", "snapBtn.disabled = false;"],
    failure: "'The camera sent no picture.",
  },
  {
    file: 'src/pages/identity-setup.astro',
    attach: 'video.srcObject = stream;',
    wait: 'if (!(await videoReady(video, 10000))) {',
    after: ['captureBtn.disabled = false;', 'requestAnimationFrame(trackFace);'],
    failure: "'The camera sent no picture.",
  },
  {
    file: 'src/pages/admin/settings/face.astro',
    attach: 'if (videoEl) videoEl.srcObject = stream;',
    wait: 'if (!(await videoReady(videoEl, 10000))) {',
    after: ["throw new Error('no picture came from the camera');", 'captureBtn.disabled = false;', '    detectLoop();'],
    failure: "'Camera error: '",
  },
  {
    file: 'src/pages/aquintutor/interview/[slug]/preflight.astro',
    attach: "document.getElementById('camVid').srcObject = stream;",
    wait: 'if (!(await videoReady(v, 10000))) throw new Error(',
    after: ['var det = await window.faceapi.detectSingleFace(v,'],
    failure: "'The camera sent no picture.",
  },
];

afterEach(() => { vi.useRealTimers(); });

describe.each(PAGES)('$file', (page) => {
  const src = read(page.file);
  const videoReady = new Function(extract(src, page.file) + '; return videoReady;')() as (v: any, ms: number) => Promise<boolean>;

  it('resolves at once with a picture, waits for the first one, and gives up at its limit', async () => {
    expect(await videoReady(fakeVideo(4), 1000)).toBe(true);
    vi.useFakeTimers();
    const arriving = fakeVideo(0);
    const p1 = videoReady(arriving, 10000);
    arriving.readyState = 4; arriving.fire('canplay');
    expect(await p1).toBe(true);
    expect(arriving.count()).toBe(0);
    const silent = fakeVideo(1);
    const p2 = videoReady(silent, 10000);
    vi.advanceTimersByTime(10000);
    expect(await p2).toBe(false);
    expect(silent.count()).toBe(0);
  });

  it('waits after the camera is attached and before the first look', () => {
    const attach = src.indexOf(page.attach);
    const wait = src.indexOf(page.wait);
    expect(attach).toBeGreaterThan(-1);
    expect(wait).toBeGreaterThan(attach);
    for (const later of page.after) {
      const at = src.indexOf(later, attach);
      expect(at, later).toBeGreaterThan(wait);
    }
  });

  it('says so when the camera sends no picture', () => {
    expect(src).toContain(page.failure);
  });

  it('adds no angle brackets to the page script', () => {
    expect(extract(src, page.file)).not.toMatch(/[<>]/);
  });
});

describe('a camera that never sends a picture is switched off, not left on', () => {
  for (const file of [
    'src/pages/portal/face-setup.astro', 'src/pages/portal/enroll-face.astro', 'src/pages/enroll-face.astro',
    'src/pages/identity-setup.astro', 'src/pages/admin/settings/face.astro',
  ]) {
    it(file, () => {
      const src = read(file);
      const wait = src.indexOf('(await videoReady(');
      expect(wait).toBeGreaterThan(0);
      // The branch the wait opens: its first few lines, up to the next statement after the block.
      const branch = src.slice(wait, wait + 450);
      expect(branch).toContain('getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });');
      expect(branch).toContain('srcObject = null;');
    });
  }
});

describe('a wait that is overtaken stays quiet', () => {
  it('clock-out: a run cancelled or restarted while it waited neither speaks nor switches the camera off', () => {
    const src = read('src/pages/portal/employee/attendance/clock-out.astro');
    const wait = src.indexOf('return videoReady(video, 10000).then(function (hasPicture) {');
    expect(wait).toBeGreaterThan(0);
    expect(src.lastIndexOf('var mine = stream;', wait)).toBeGreaterThan(wait - 80);
    const stale = src.indexOf("if (!mine || stream !== mine) throw new Error('camera-stale');", wait);
    expect(stale).toBeGreaterThan(wait);
    expect(src.indexOf("if (!hasPicture) throw new Error('camera-timeout');", wait)).toBeGreaterThan(stale);
    // The catch returns on a stale run before it touches the camera or the message.
    const handler = src.slice(src.indexOf('}).catch(function (e) {', wait));
    const quiet = handler.indexOf("if (e && e.message === 'camera-stale') return;");
    expect(quiet).toBeGreaterThan(0);
    expect(handler.indexOf('shutCamera();')).toBeGreaterThan(quiet);
  });

  it('identity set-up: the start button is held while the camera warms up, and given back if it fails', () => {
    const src = read('src/pages/identity-setup.astro');
    const wait = src.indexOf('if (!(await videoReady(video, 10000))) {');
    expect(src.lastIndexOf('startCamBtn.disabled = true;', wait)).toBeGreaterThan(src.indexOf('video.srcObject = stream;'));
    const branch = src.slice(wait, src.indexOf('return;', wait));
    expect(branch).toContain('startCamBtn.disabled = false;');
  });
});

describe('the admin face page checks for a picture before removing the factor', () => {
  it('waits before the capture that removal needs', () => {
    const src = read('src/pages/admin/settings/face.astro');
    const fn = src.slice(src.indexOf('async function startRemoveCapture() {'));
    const wait = fn.indexOf('if (!(await videoReady(videoEl, 5000))) {');
    expect(wait).toBeGreaterThan(0);
    expect(fn.indexOf('var det = await faceapi.detectSingleFace(videoEl,')).toBeGreaterThan(wait);
  });
});

describe('failure sentences read the error message, not only its name', () => {
  // An Error's name is always "Error", so `e.name || e.message` never reached the message and the
  // page's specific sentences (the model would not load, the camera did not start) never showed.
  for (const file of ['src/pages/portal/employee/id-card.astro', 'src/pages/portal/employee/attendance/clock-out.astro']) {
    it(file, () => {
      const src = read(file);
      expect(src).not.toContain('(e && (e.name || e.message))');
      expect(src).toContain("(e ? (e.name || '') + ' ' + (e.message || '') : '') + ''");
    });
  }

  it('which picks the specific sentence for a thrown Error', () => {
    const n = (e: any) => (e ? (e.name || '') + ' ' + (e.message || '') : '') + '';
    expect(/face-model-script/.test(n(new Error('face-model-script')))).toBe(true);
    expect(/camera-timeout/i.test(n(new Error('camera-timeout')))).toBe(true);
    expect(/NotAllowed/.test(n({ name: 'NotAllowedError', message: '' }))).toBe(true);
    expect(n(null)).toBe('');
  });
});

describe('clock-in waits for the first picture inside its reading', () => {
  it('videoReady (src/lib/attendance-capture.ts) resolves, waits and gives up like the inline copies', async () => {
    const { videoReady } = await import('@/lib/attendance-capture');
    expect(await videoReady(fakeVideo(3), 1000)).toBe(true);
    vi.useFakeTimers();
    const arriving = fakeVideo(0);
    const p1 = videoReady(arriving, 10000);
    arriving.readyState = 2; arriving.fire('loadeddata');
    arriving.readyState = 4; arriving.fire('playing');
    expect(await p1).toBe(true);
    expect(arriving.count()).toBe(0);
    const silent = fakeVideo(0);
    const p2 = videoReady(silent, 10000);
    vi.advanceTimersByTime(10000);
    expect(await p2).toBe(false);
    expect(silent.count()).toBe(0);
  });

  it('the page looks only after a picture, says the camera did not start when none came, and stops if the person moved on', () => {
    const src = read('src/pages/portal/employee/attendance/index.astro');
    const fn = src.slice(src.indexOf('const readFace = async (ticket: number)'));
    const wait = fn.indexOf("if (!(await videoReady(video, 10000))) throw new StepTimeout('camera');");
    expect(wait).toBeGreaterThan(0);
    const moved = fn.indexOf('if (!gate.isCurrent(ticket)) return null;');
    expect(moved).toBeGreaterThan(wait);
    expect(fn.indexOf('await f.detectSingleFace(video, opts)')).toBeGreaterThan(moved);
    expect(src).toMatch(/import \{[^}]*\bStepTimeout\b[^}]*\bvideoReady\b[^}]*\} from '@\/lib\/attendance-capture';/);
  });
});

describe('proctoring looks only at a video the face library will read', () => {
  // A tick at readyState 2 waited for ever; on the interview page that ended the face loop, because
  // the next tick is scheduled only after this one finishes. Detection stays advisory either way.
  const GUARDS: [string, string][] = [
    ['src/pages/aquintutor/interview/[slug]/run.astro', 'if (document.hidden || v.readyState < 3) { setTimeout(faceTick, FACE_INTERVAL); return; }'],
    ['src/pages/aquintutor/test/[slug]/run.astro', 'if (submitted || videoEl.readyState < 3) return;'],
    ['public/era-proctor.js', 'if (stopped || videoEl.readyState < 3) return;'],
  ];
  for (const [file, guard] of GUARDS) {
    it(file, () => {
      const src = read(file);
      expect(src).toContain(guard);
      expect(src).not.toContain(guard.replace('readyState < 3', 'readyState < 2'));
    });
  }
});

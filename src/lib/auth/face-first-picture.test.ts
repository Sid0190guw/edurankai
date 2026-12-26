// The face sign-in step waits for the camera's first picture, and gives up on a camera that sends none.
//
// The vendored face library (public/vendor/face-api) waits for a video's "load" event before it reads
// a frame, unless readyState is already 3. A video element never fires "load", so a look started
// before the first picture never ends: the button read "Checking..." for good. Each sign-in page now
// offers the button only after videoReady() sees a picture, and checks again before every look.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const PAGES = ['portal', 'admin', 'hei', 'aquintutor'];
const source = (page: string) => readFileSync(resolve(ROOT, 'src/pages', page, 'login.astro'), 'utf8');

function extract(src: string, page: string): string {
  const m = src.match(/function videoReady\(v, ms\) \{[\s\S]*?\n\s*\}\);\n\s*\}/);
  if (!m) throw new Error('videoReady not found on ' + page);
  return m[0];
}

/** A stand-in video element: a readyState and the three events videoReady listens for. */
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

afterEach(() => { vi.useRealTimers(); });

describe.each(PAGES)('%s/login.astro', (page) => {
  const src = source(page);
  const videoReady = new Function(extract(src, page) + '; return videoReady;')() as (v: any, ms: number) => Promise<boolean>;

  it('resolves at once when the picture is already there', async () => {
    expect(await videoReady(fakeVideo(4), 1000)).toBe(true);
    expect(await videoReady(fakeVideo(3), 1000)).toBe(true);
  });

  it('waits for the first picture, then lets go of its listeners', async () => {
    vi.useFakeTimers();
    const v = fakeVideo(0);
    const p = videoReady(v, 10000);
    v.readyState = 2; v.fire('loadeddata');
    v.readyState = 4; v.fire('canplay');
    expect(await p).toBe(true);
    expect(v.count()).toBe(0);
  });

  it('reports a camera that sends no picture instead of waiting for ever', async () => {
    vi.useFakeTimers();
    const v = fakeVideo(0);
    const p = videoReady(v, 10000);
    vi.advanceTimersByTime(10000);
    expect(await p).toBe(false);
    expect(v.count()).toBe(0);
  });

  it('offers the button only after a picture, and stops the camera when none comes', () => {
    const init = src.slice(src.indexOf('async function init() {'), src.indexOf('verifyBtn.onclick = capture;'));
    const wait = init.indexOf('if (!(await videoReady(video, 10000))) { shutCamera(); throw new Error(');
    expect(wait).toBeGreaterThan(init.indexOf('video.srcObject = stream;'));
    expect(init.indexOf('verifyBtn.disabled = false;')).toBeGreaterThan(wait);
  });

  it('checks for a picture again before every look', () => {
    const capture = src.slice(src.indexOf('async function capture() {'));
    const guard = capture.indexOf('if (!(await videoReady(video, 5000))) {');
    expect(guard).toBeGreaterThan(0);
    expect(capture.indexOf('var det = await findFace(video, isStopped);')).toBeGreaterThan(guard);
  });

  it('uses no angle brackets in the inline script it adds (it sits inside a JSX conditional)', () => {
    expect(extract(src, page)).not.toMatch(/[<>]/);
  });
});

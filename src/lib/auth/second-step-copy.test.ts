import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { codeBoxLabel, codeBoxNote, codesLeftForDisplay, showCodeBox, type CodeBoxFacts } from './second-step-copy';

const PAGES = [
  { page: 'portal', securityPath: '/portal/security', faceForm: 'form' },
  { page: 'admin', securityPath: '/admin/security', faceForm: 'successForm' },
  { page: 'hei', securityPath: '/portal/security', faceForm: 'form' },
  { page: 'aquintutor', securityPath: '/portal/security', faceForm: 'form' },
] as const;

const source = (page: string) => readFileSync(`src/pages/${page}/login.astro`, 'utf8');
const facts = (over: Partial<CodeBoxFacts>): CodeBoxFacts =>
  ({ offerCode: false, offerFace: false, codesLeft: true, securityPath: '/portal/security', ...over });

describe('the code box on the second sign-in step', () => {
  it('asks for an authenticator code only when the account has one', () => {
    expect(codeBoxLabel(facts({ offerCode: true }))).toBe('Authenticator code, or a recovery code');
    expect(codeBoxLabel(facts({ offerCode: false }))).toBe('Recovery code');
  });

  it('is drawn only when something typed into it could finish the step', () => {
    expect(showCodeBox(facts({ offerCode: true, codesLeft: false }))).toBe(true);
    expect(showCodeBox(facts({ offerCode: false, codesLeft: true }))).toBe(true);
    expect(showCodeBox(facts({ offerCode: false, codesLeft: false }))).toBe(false);
  });

  it('keeps the lost-phone line for an account that has an authenticator', () => {
    expect(codeBoxNote(facts({ offerCode: true }))).toMatch(/^Lost your phone\?/);
  });

  it('says why there is no authenticator box, and names the page that adds one', () => {
    for (const offerFace of [true, false]) {
      const note = codeBoxNote(facts({ offerFace, securityPath: '/admin/security' }));
      expect(note).toContain('No authenticator app is set up on this account');
      expect(note).toContain('recovery codes');
      expect(note).toContain('(/admin/security)');
      expect(note).not.toContain('Lost your phone');
      expect(note).not.toContain('when you turned this on');
    }
  });

  it('points at the camera only when the camera is on the step', () => {
    expect(codeBoxNote(facts({ offerFace: true }))).toContain('camera');
    expect(codeBoxNote(facts({ offerFace: false }))).not.toContain('camera');
  });

  it('with no authenticator and no recovery codes, says the camera is the only way and offers no box', () => {
    const f = facts({ offerFace: true, codesLeft: false });
    expect(showCodeBox(f)).toBe(false);
    const note = codeBoxNote(f);
    expect(note).toContain('the camera is the only way');
    expect(note).toContain('(/portal/security)');
    expect(note).not.toContain('this box');
  });

  it('with nothing left at all, says so instead of drawing a box', () => {
    const f = facts({ offerFace: false, codesLeft: false });
    expect(showCodeBox(f)).toBe(false);
    expect(codeBoxNote(f)).toContain('no way left');
  });
});

describe('codesLeftForDisplay', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes the read through', async () => {
    expect(await codesLeftForDisplay(async () => true, 't')).toBe(true);
    expect(await codesLeftForDisplay(async () => false, 't')).toBe(false);
  });

  it('draws the box as before when the read fails, and says why in the log', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = Object.assign(new Error('select failed'), { cause: new Error('relation missing') });
    expect(await codesLeftForDisplay(async () => { throw failed; }, 'portal/login codesLeft')).toBe(true);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain('portal/login codesLeft');
    expect(String(err.mock.calls[0][1])).toBe('relation missing');
  });
});

describe('each sign-in page', () => {
  for (const { page, securityPath, faceForm } of PAGES) {
    it(`${page}: uses the shared copy, draws the box only when it can be used, and names ${securityPath}`, () => {
      const src = source(page);
      expect(src).toContain('{codeBoxLabel(codeFacts)}');
      expect(src).toContain('{codeBoxNote(codeFacts)}');
      expect(src).toContain('showCodeBox(codeFacts) && (');
      expect(src).toContain(`securityPath: '${securityPath}'`);
      expect(src).toContain('codesLeftForDisplay(');
      expect(src).not.toContain('Lost your phone');
    });

    it(`${page}: a submit of any other form, or leaving, stops the face search before it can post`, () => {
      const src = source(page);
      expect(src).toContain(`document.addEventListener('submit', function (ev) { if (ev.target !== ${faceForm}) stopped = true; }, true);`);
      expect(src).toContain("window.addEventListener('pagehide', function () { stopped = true; });");
      expect(src).toMatch(/var det = await findFace\(video, isStopped\);\s*\/\/[^\n]*\n\s*if \(isStopped\(\)\) return;/);
      expect(src).not.toContain('new faceapi.TinyFaceDetectorOptions())');
    });
  }
});

// The face search itself, lifted out of each page and run against a stand-in detector.
type Frame = number | null | 'noscore';
function loadFindFace(page: string, frames: Frame[]) {
  const src = source(page);
  const m = src.match(/async function findFace\(el, stop\) \{[\s\S]*?return stop\(\) \? null : best;\s*\}/);
  if (!m) throw new Error('findFace not found on ' + page);
  let calls = 0;
  let options: any = null;
  const faceapi = {
    TinyFaceDetectorOptions: function (this: any, o: any) { options = o; },
    detectSingleFace: () => ({
      withFaceLandmarks: () => ({
        withFaceDescriptor: async () => {
          const f = frames[calls++];
          if (f === null || f === undefined) return undefined;
          if (f === 'noscore') return { frame: calls, detection: {} };
          return { frame: calls, detection: { score: f } };
        },
      }),
    }),
  };
  const immediately = (fn: () => void) => fn();
  const findFace = new Function('faceapi', 'setTimeout', m[0] + '; return findFace;')(faceapi, immediately);
  return { findFace, calls: () => calls, options: () => options };
}

describe('the face search on each sign-in page', () => {
  const never = () => false;
  for (const { page } of PAGES) {
    it(`${page}: sends a confident frame at once`, async () => {
      const t = loadFindFace(page, [0.8, 0.9]);
      expect((await t.findFace({}, never)).frame).toBe(1);
      expect(t.calls()).toBe(1);
      expect(t.options()).toEqual({ inputSize: 416, scoreThreshold: 0.4 });
    });

    it(`${page}: otherwise looks at six frames and sends the clearest`, async () => {
      const t = loadFindFace(page, [0.42, 0.47, null, 0.41, 0.45, 0.43]);
      const d = await t.findFace({}, never);
      expect(d.frame).toBe(2);
      expect(d.detection.score).toBe(0.47);
      expect(t.calls()).toBe(6);
    });

    it(`${page}: stops early once a confident frame arrives`, async () => {
      const t = loadFindFace(page, [0.42, 0.9, 0.95]);
      expect((await t.findFace({}, never)).frame).toBe(2);
      expect(t.calls()).toBe(2);
    });

    it(`${page}: finds nothing after six empty frames`, async () => {
      const t = loadFindFace(page, [null, null, null, null, null, null, 0.9]);
      expect(await t.findFace({}, never)).toBeNull();
      expect(t.calls()).toBe(6);
    });

    it(`${page}: a detection without a score is sent at once, as before`, async () => {
      const t = loadFindFace(page, ['noscore']);
      expect((await t.findFace({}, never)).frame).toBe(1);
    });

    it(`${page}: stops looking, and sends nothing, once the person chose something else`, async () => {
      const already = loadFindFace(page, [0.9]);
      expect(await already.findFace({}, () => true)).toBeNull();
      expect(already.calls()).toBe(0);

      const t = loadFindFace(page, [0.42, 0.45, 0.9]);
      let n = 0;
      expect(await t.findFace({}, () => ++n === 3)).toBeNull();
      expect(t.calls()).toBe(2);

      const late = loadFindFace(page, [0.42, 0.43, 0.41, 0.44, 0.45, 0.46]);
      let m = 0;
      expect(await late.findFace({}, () => ++m === 7)).toBeNull();
      expect(late.calls()).toBe(6);
    });
  }
});

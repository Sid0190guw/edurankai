// The browser half of a punch: every wait ends, one punch is sent once, and "recorded" is said only
// when the server said it.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_LIMITS, StepTimeout, createPunchGate, faceFailureLine, readPunchAnswer, sendPunch, withDeadline,
} from './attendance-capture';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const never = <T,>() => new Promise<T>(() => {});
const reply = (text: string, status = 200) =>
  ({ status, redirected: false, url: '', text: async () => text }) as unknown as Response;

describe('withDeadline', () => {
  it('passes a value or an error through and leaves no timer behind', async () => {
    await expect(withDeadline(Promise.resolve(7), 1000, 'models')).resolves.toBe(7);
    await expect(withDeadline(Promise.reject(new Error('no')), 1000, 'models')).rejects.toThrow('no');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up on a step that never answers, and names it', async () => {
    const p = withDeadline(never(), 1000, 'library').catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    const e = await p;
    expect(e).toBeInstanceOf(StepTimeout);
    expect((e as StepTimeout).step).toBe('library');
  });

  it('hands over a value that arrives late, so a late camera can be switched off', async () => {
    const late = vi.fn();
    let open: (v: string) => void = () => {};
    const p = withDeadline(new Promise<string>((r) => { open = r; }), 1000, 'camera', late).catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBeInstanceOf(StepTimeout);
    open('stream');
    await vi.advanceTimersByTimeAsync(0);
    expect(late.mock.calls).toEqual([['stream']]);
  });

  it('ignores an error that arrives late', async () => {
    let fail: (e: Error) => void = () => {};
    const p = withDeadline(new Promise((_, r) => { fail = r; }), 1000, 'camera').catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    fail(new Error('late'));
    expect(await p).toBeInstanceOf(StepTimeout);
  });
});

describe('createPunchGate', () => {
  it('lets the person take over a running check, and the check can then not send', () => {
    const gate = createPunchGate();
    const ticket = gate.begin();
    expect(gate.claim()).toBe(true);
    expect(gate.isCurrent(ticket)).toBe(false);
    expect(gate.claim(ticket)).toBe(false);
    expect(gate.claim()).toBe(false);
  });

  it('lets only one start, and only one send', () => {
    const gate = createPunchGate();
    const ticket = gate.begin();
    expect(ticket).toBeGreaterThan(0);
    expect(gate.begin()).toBe(0);
    expect(gate.claim(ticket)).toBe(true);
    expect(gate.claim()).toBe(false);
    expect(gate.begin()).toBe(0);
  });

  it('keeps a cancelled check cancelled after a new one starts', () => {
    const gate = createPunchGate();
    const first = gate.begin();
    gate.abandon();
    const second = gate.begin();
    expect(gate.isCurrent(first)).toBe(false);
    expect(gate.claim(first)).toBe(false);
    expect(gate.claim(second)).toBe(true);
  });

  it('does not cancel a punch that is already on its way', () => {
    const gate = createPunchGate();
    gate.claim();
    gate.abandon();
    expect(gate.phase()).toBe('sending');
  });

  it('reopens after a refusal and stays shut after anything else', () => {
    const refused = createPunchGate();
    refused.claim();
    refused.release(true);
    expect(refused.claim()).toBe(true);

    const closed = createPunchGate();
    closed.claim();
    closed.release(false);
    expect(closed.claim()).toBe(false);
    expect(closed.begin()).toBe(0);
  });
});

describe('readPunchAnswer', () => {
  const state = (status: number, text: string, extra: { redirected?: boolean; url?: string } = {}) =>
    readPunchAnswer({ status, text, ...extra }).state;

  it('says recorded only for a confirmed answer', () => {
    expect(state(200, '{"ok":true}')).toBe('recorded');
    expect(state(500, '{"ok":true}')).toBe('unknown');
    expect(state(200, '{}')).toBe('unknown');
    expect(state(200, '')).toBe('unknown');
    expect(state(200, '<html>Recorded</html>')).toBe('unknown');
  });

  it('shows the sentence and the note the server sent', () => {
    const a = readPunchAnswer({
      status: 200,
      text: JSON.stringify({ ok: true, verificationLine: 'Face check passed.', advisory: 'Scanned at Gate.' }),
    });
    expect(a.message).toContain('Face check passed. Scanned at Gate.');
  });

  it('shows a refusal exactly as the server worded it', () => {
    const a = readPunchAnswer({ status: 400, text: '{"ok":false,"error":"You are already checked in for today."}' });
    expect(a).toEqual({ state: 'refused', message: 'You are already checked in for today.' });
  });

  it('recognises a session that ended, as JSON or as the sign-in page', () => {
    expect(state(401, '{"ok":false,"error":"Please sign in to record a punch."}')).toBe('signed-out');
    expect(state(200, '<html></html>', { redirected: true, url: 'https://x.test/portal/login?next=%2Fa' })).toBe('signed-out');
    expect(state(200, '<html></html>', { redirected: true, url: 'https://x.test/elsewhere' })).toBe('unknown');
  });

  it('treats the empty 503 of an unreachable database as not recorded', () => {
    const a = readPunchAnswer({ status: 503, text: '' });
    expect(a.state).toBe('refused');
    expect(a.message).toContain('not recorded');
  });

  it('does not guess after a crash or a gateway timeout', () => {
    for (const status of [500, 502, 504]) {
      const a = readPunchAnswer({ status, text: '<html>error</html>' });
      expect(a.state).toBe('unknown');
      expect(a.message).toContain('may or may not be saved');
    }
  });
});

describe('sendPunch', () => {
  it('sends once and reads the answer', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => reply('{"ok":true}'));
    const a = await sendPunch('/x', { kind: 'clock_in', skipFace: true }, { fetch: f as any });
    expect(a.state).toBe('recorded');
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(f.mock.calls[0][1].body))).toEqual({ kind: 'clock_in', skipFace: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says so while waiting, then gives up without claiming either way', async () => {
    const onSlow = vi.fn();
    const signals: (AbortSignal | null | undefined)[] = [];
    const f = vi.fn((_url: string, init: RequestInit) => { signals.push(init.signal); return never<Response>(); });
    const p = sendPunch('/x', {}, { fetch: f as any, onSlow });
    await vi.advanceTimersByTimeAsync(CAPTURE_LIMITS.slowNotice);
    expect(onSlow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CAPTURE_LIMITS.submit);
    expect((await p).state).toBe('unknown');
    expect(signals.map((s) => s?.aborted)).toEqual([true]);
  });

  it('gives up when the headers arrive and the rest never does', async () => {
    const p = sendPunch('/x', {}, { fetch: (async () => ({ status: 200, text: () => never() })) as any });
    await vi.advanceTimersByTimeAsync(CAPTURE_LIMITS.submit);
    expect((await p).state).toBe('unknown');
  });

  it('does not call a dropped connection a failure, because the punch may have landed', async () => {
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect((await sendPunch('/x', {}, { fetch: f as any })).state).toBe('unknown');
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('faceFailureLine', () => {
  it('names what happened', () => {
    expect(faceFailureLine(new StepTimeout('camera'))).toContain('did not start in time');
    expect(faceFailureLine(new StepTimeout('library'))).toContain('too long to download');
    expect(faceFailureLine(new StepTimeout('models'))).toContain('too long to download');
    expect(faceFailureLine(new StepTimeout('reading'))).toContain('too long on this device');
    expect(faceFailureLine({ name: 'NotAllowedError' })).toContain('not allowed');
    expect(faceFailureLine({ name: 'NotFoundError' })).toContain('No camera');
    expect(faceFailureLine({ name: 'NotReadableError' })).toContain('Another app');
    expect(faceFailureLine(new Error('face-library'))).toContain('could not be downloaded');
    expect(faceFailureLine(undefined)).toBe('The face check could not run.');
  });
});

describe('the attendance page', () => {
  const page = readFileSync('src/pages/portal/employee/attendance/index.astro', 'utf8');

  it('puts a limit on the camera, the library, the models and the reading', () => {
    for (const step of ['camera', 'library', 'models', 'reading']) {
      expect(page).toMatch(new RegExp('CAPTURE_LIMITS\\.' + step + ", '" + step + "'"));
    }
  });

  it('has one place that sends a punch, and links a missed day to corrections', () => {
    expect(page.match(/sendPunch\(/g)).toHaveLength(1);
    expect(page).toMatch(/id="missed-day"[\s\S]{0,600}PATH \+ '\/corrections'/);
  });
});

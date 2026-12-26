// THE BROWSER HALF OF A PUNCH: HOW LONG EACH STEP MAY TAKE, WHO MAY SEND, AND WHAT THE ANSWER MEANS.
//
// Used by the script on /portal/employee/attendance. Nothing here touches the page or the camera, so
// all of it is tested in attendance-capture.test.ts. It must not import anything server-side.
//
// Three rules, each from something that left a person stuck or misled:
//
//   1. EVERY WAIT ENDS. A script tag's onerror fires on a refusal, never on a network that does not
//      answer, and a camera prompt nobody answers stays pending for ever.
//   2. ONE PUNCH, SENT ONCE. "Record without the face check" works during any step, so a step that
//      finishes late must find that it no longer has the right to send.
//   3. "RECORDED" ONLY WHEN THE SERVER SAID SO. No answer is not a failure either: the punch may have
//      been saved. That is its own outcome, and the page then checks before it lets anybody resend.

/** Milliseconds. Camera, library and models are the clock-out page's numbers. */
export const CAPTURE_LIMITS = {
  /** Long, because the person may be reading the browser's permission prompt. */
  camera: 30000,
  library: 10000,
  models: 15000,
  /** The page stops looking for a face after 12 seconds; this catches a detector that never returns. */
  reading: 20000,
  /** When to say "still waiting". */
  slowNotice: 10000,
  /** Above the server's own limits (several reads and a write at five seconds each), so giving up
   *  here nearly always means the request is over there too. */
  submit: 45000,
} as const;

export type CaptureStep = 'camera' | 'library' | 'models' | 'reading' | 'submit';

export class StepTimeout extends Error {
  readonly step: CaptureStep;
  constructor(step: CaptureStep) {
    super(step + ' took too long');
    this.name = 'StepTimeout';
    this.step = step;
  }
}

/** What videoReady() needs of a video element. A real HTMLVideoElement satisfies it. */
export interface PictureSource {
  readyState: number;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * THE FIRST PICTURE, BEFORE THE FIRST LOOK. The face library waits for a video's "load" event before
 * it reads a frame, unless readyState is already 3, and a video element never fires one: a look that
 * starts before the camera has delivered a picture never ends. On this page that ran into the reading
 * deadline and turned a working camera into "the face check took too long". Resolves true once a
 * picture is there, false when none came within `ms`; it never rejects, and it removes its listeners
 * either way. The sign-in pages and the other face pages carry the same wait inline.
 */
export function videoReady(v: PictureSource, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const hasPicture = () => (v.readyState || 0) >= 3;
    if (hasPicture()) { resolve(true); return; }
    const names = ['loadeddata', 'canplay', 'playing'];
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => { if (hasPicture()) finish(true); };
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      names.forEach((n) => v.removeEventListener(n, check));
      resolve(ok);
    };
    names.forEach((n) => v.addEventListener(n, check));
    timer = setTimeout(() => finish(hasPicture()), ms);
  });
}

/**
 * Wait for `work`, but not longer than `ms`. Rejects with StepTimeout when the time is up.
 *
 * `onLate` receives a value that arrives afterwards. A camera that opens late is a camera nobody is
 * using with its light on, so somebody has to be handed it to turn it off.
 */
export function withDeadline<T>(
  work: PromiseLike<T>,
  ms: number,
  step: CaptureStep,
  onLate?: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let over = false;
    const timer = setTimeout(() => {
      over = true;
      reject(new StepTimeout(step));
    }, ms);
    work.then(
      (value) => {
        if (over) { onLate?.(value); return; }
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (over) return;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Who may send the punch.
 *
 *   idle      nothing is running; a button may start.
 *   checking  the face check is running. It holds a ticket. The person can take over at any moment.
 *   sending   one request is out. Nobody else may send.
 *   closed    recorded, or we do not know. Only a fresh page may offer the buttons again.
 */
export function createPunchGate() {
  let phase: 'idle' | 'checking' | 'sending' | 'closed' = 'idle';
  let ticket = 0;
  const isCurrent = (t: number) => phase === 'checking' && t === ticket;
  return {
    phase: () => phase,
    /** Start a face check. Returns its ticket, or 0 when something is already running. */
    begin(): number {
      if (phase !== 'idle') return 0;
      phase = 'checking';
      return ++ticket;
    },
    /** Is this face check still the one the person is waiting for? */
    isCurrent,
    /** Stop the face check without sending anything. */
    abandon(): void {
      if (phase !== 'checking') return;
      ticket++;
      phase = 'idle';
    },
    /**
     * Take the right to send. The face check passes its ticket and is refused if it was cancelled or
     * overtaken. The person pressing a button passes nothing, and overtakes a running check.
     */
    claim(t?: number): boolean {
      if (phase === 'sending' || phase === 'closed') return false;
      if (t !== undefined && !isCurrent(t)) return false;
      ticket++;
      phase = 'sending';
      return true;
    },
    /** The request is over. `mayResend` only when the server is known to have said no. */
    release(mayResend: boolean): void {
      if (phase === 'sending') phase = mayResend ? 'idle' : 'closed';
    },
  };
}

export type PunchAnswer = {
  /**
   * recorded    the server confirmed it.
   * refused     the server said no, or turned the request away before recording. Safe to try again.
   * signed-out  nothing was recorded; signing in comes first.
   * unknown     no usable answer. It may or may not be saved.
   */
  state: 'recorded' | 'refused' | 'signed-out' | 'unknown';
  message: string;
};

const SIGNED_OUT: PunchAnswer = {
  state: 'signed-out',
  message: 'You have been signed out, so nothing was recorded. Sign in again, then press the button once more.',
};

const unknownAnswer = (why: string): PunchAnswer => ({
  state: 'unknown',
  message: why + ' Your punch may or may not be saved. Press "Check what is saved" before trying again.',
});

/** What a reply from the punch endpoint means. `text` is the body exactly as it arrived. */
export function readPunchAnswer(reply: {
  status: number;
  redirected?: boolean;
  url?: string;
  text: string;
}): PunchAnswer {
  const { status } = reply;
  let body: any = null;
  try { body = JSON.parse(reply.text); } catch { /* an HTML page or nothing at all; handled below */ }

  if (status === 401) return SIGNED_OUT;

  if (body && typeof body === 'object' && typeof body.ok === 'boolean') {
    if (body.ok && status >= 200 && status < 300) {
      const line = typeof body.verificationLine === 'string' ? body.verificationLine.trim() : '';
      const note = typeof body.advisory === 'string' ? body.advisory.trim() : '';
      return {
        state: 'recorded',
        message: (line || 'Your punch is recorded.')
          + (note ? ' ' + note + ' This is a note only. It changes nothing about your day.' : ''),
      };
    }
    if (!body.ok) {
      // The server's sentence is shown whole. Two of its refusals say the punch was, or may have
      // been, saved, so this must not add "nothing was recorded" to it.
      const error = typeof body.error === 'string' ? body.error.trim() : '';
      return { state: 'refused', message: error || 'The server did not accept that punch. Please try again.' };
    }
  }

  // Not the endpoint's own answer. A redirect to sign-in is followed by the browser and arrives here
  // as that page with a 200, so the address is what gives it away.
  if (reply.redirected && /\/login(?:[/?#]|$)/.test(String(reply.url || ''))) return SIGNED_OUT;
  if (status === 503) {
    // src/middleware.ts answers this before the endpoint runs, when the database cannot be reached.
    return {
      state: 'refused',
      message: 'The site is too busy right now, so your punch was not recorded. Wait a minute, then try again.',
    };
  }
  if (status >= 400 && status < 500) {
    return {
      state: 'refused',
      message: 'The server turned that request away, so your punch was not recorded. Try again, and tell HR if it keeps happening.',
    };
  }
  return unknownAnswer('The server had a problem and did not confirm anything.');
}

/** Send one punch. Never throws and always settles once, so the caller has exactly one answer to show. */
export async function sendPunch(
  api: string,
  body: Record<string, unknown>,
  opts: { fetch?: typeof fetch; onSlow?: () => void; slowMs?: number; ms?: number } = {},
): Promise<PunchAnswer> {
  const send = opts.fetch || fetch;
  const abort = new AbortController();
  const slow = setTimeout(() => opts.onSlow?.(), opts.slowMs ?? CAPTURE_LIMITS.slowNotice);
  try {
    // The body is inside the deadline too: headers can arrive and the rest never follow.
    return await withDeadline((async () => {
      const r = await send(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      return readPunchAnswer({ status: r.status, redirected: r.redirected, url: r.url, text: await r.text() });
    })(), opts.ms ?? CAPTURE_LIMITS.submit, 'submit');
  } catch (e) {
    if (e instanceof StepTimeout) {
      abort.abort();
      return unknownAnswer('The server took too long to answer.');
    }
    return unknownAnswer('The connection dropped before the server answered.');
  } finally {
    clearTimeout(slow);
  }
}

/** One plain sentence for why the face check stopped. Never blames the person. */
export function faceFailureLine(e: unknown): string {
  if (e instanceof StepTimeout) {
    if (e.step === 'camera') return 'The camera did not start in time.';
    if (e.step === 'reading') return 'The face check took too long on this device.';
    return 'The face check took too long to download. This is usually a slow connection.';
  }
  const err = e as { name?: string; message?: string } | null;
  const name = String(err?.name || '') + ' ' + String(err?.message || '');
  if (/NotAllowed|Security|denied|permission/i.test(name)) return 'The camera was not allowed.';
  if (/NotFound/i.test(name)) return 'No camera was found on this device.';
  if (/NotReadable|TrackStart/i.test(name)) return 'Another app is using the camera.';
  if (/face-library/i.test(name)) return 'The face check could not be downloaded.';
  return 'The face check could not run.';
}

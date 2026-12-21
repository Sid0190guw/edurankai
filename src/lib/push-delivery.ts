// src/lib/push-delivery.ts
//
// How a batch of browser pushes is sent, and which stored devices are removed afterwards.
// No database and no push library in here, so both rules can be tested with a fake sender.
//
// WHEN A STORED DEVICE IS REMOVED
//
// A device is tied to the key it was registered with. One registered with another key can never be
// reached again, and between 14 and 19 December those made up nearly all of 4,899 refusals. But the
// same answers also come back when OUR key or token is wrong, and then every device is refused at
// once. Deleting on the refusal alone would let one bad setting remove everybody.
//
//   404, 410               The device is gone. Always removed.
//   mismatch said in words The service names the cause. Removed only if this key has been accepted by
//                          the same service in this batch, or within PROOF_MS in this process.
//   401 and nothing else   Ambiguous: one service answers a mismatch with 401 and an empty body.
//                          Removed only if this key was accepted by the same service in THIS batch.
//                          Earlier proof is not enough, because a service having trouble with
//                          sign-in would then look like a hundred dead devices.
//   our token is bad       Never removed. It says nothing about the device.
//   anything else          Never removed.
//
// So if the key is changed on purpose and no device has registered again yet, nothing is accepted and
// nothing is removed. Each device registers again on its next visit (public/push-subscribe.js); the
// first one accepted is the proof that lets the old rows go. A device removed by mistake is not lost
// either: the same script stores it again on its next visit.

/** How many devices are contacted at once. Each send encrypts its payload, so this bounds CPU too. */
export const PUSH_PARALLEL = 10;
/** The longest a whole batch may keep a request waiting. */
export const PUSH_BATCH_MS = 3000;
/** The longest one push service may stay silent. */
export const PUSH_SEND_MS = 2500;
/** How long an accepted send counts as proof for a refusal that names the mismatch. */
export const PROOF_MS = 60 * 60 * 1000;

export interface PushTarget { id: string; endpoint: string }

export type Answer =
  | 'delivered'
  | 'gone'          // 404 or 410
  | 'mismatch'      // the service says the device was registered with another key
  | 'unauthorised'  // 401 with no usable reason
  | 'our-token'     // the service says our token is bad or expired
  | 'failed'        // anything else: too many requests, a fault at the service, no connection
  | 'not-finished'; // the time limit came first

/**
 * Which push service an endpoint belongs to. One service uses many host names, and a success on any
 * of them is evidence for all of them. An unknown host stands only for itself: endpoints come from
 * browsers, so a made-up host must never vouch for anyone else.
 */
export function pushService(endpoint: string): string {
  let host = '';
  try { host = new URL(endpoint).hostname.toLowerCase(); } catch { return 'invalid'; }
  const under = (domain: string) => host === domain || host.endsWith('.' + domain);
  if (under('notify.windows.com')) return 'windows';
  if (host === 'fcm.googleapis.com' || host === 'android.googleapis.com') return 'fcm';
  if (under('push.services.mozilla.com')) return 'mozilla';
  if (under('push.apple.com')) return 'apple';
  return host || 'invalid';
}

/**
 * Whether an address a browser sent us may be stored and later posted to.
 *
 * The server sends a request to whatever is stored, so an address is a place we agree to contact.
 * Every real push service is a public https host on the ordinary port. Anything else was typed by
 * hand: a plain http address, a bare IP number, a machine name inside somebody's network, or an
 * address carrying a user name. Unknown public hosts are allowed, because a browser we have not met
 * may use one, and pushService() already stops such a host from vouching for anybody else.
 */
export function acceptableEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.')) return false;
  return !/\.(local|localhost|internal|intranet|lan|home|corp|test|invalid|example|arpa)$/.test(host);
}

const KNOWN_SERVICES = ['windows', 'fcm', 'mozilla', 'apple'];
/** A host we do not recognise came from a browser, so it is not written to the log. */
const logName = (service: string) => (KNOWN_SERVICES.includes(service) ? service : 'other');

/** What a rejected send means. `err` is what web-push throws: { statusCode, body }. */
export function classifyRefusal(err: any): Exclude<Answer, 'delivered' | 'not-finished'> {
  const status = Number(err?.statusCode) || 0;
  const body = typeof err?.body === 'string' ? err.body : '';
  if (status === 404 || status === 410) return 'gone';
  if (status !== 401 && status !== 403) return 'failed';
  if (/VapidPkHashMismatch|do(es)? not correspond to the/i.test(body)) return 'mismatch';
  if (/BadJwtToken|ExpiredJwtToken|expired/i.test(body)) return 'our-token';
  // A 403 that gives some other reason is not evidence about the key.
  return status === 401 ? 'unauthorised' : 'failed';
}

/** What this process knows about its own key. The key cannot change while the process lives. */
export class KeyMemory {
  private acceptedAt = new Map<string, number>();
  private warned = new Set<string>();

  noteAccepted(service: string, now: number) { this.acceptedAt.set(service, now); }
  everAccepted(service: string) { return this.acceptedAt.has(service); }
  acceptedRecently(service: string, now: number) {
    const at = this.acceptedAt.get(service);
    return at !== undefined && now - at <= PROOF_MS;
  }
  /** True the first time only, so a possible key problem is reported once and not on every send. */
  firstWarning(service: string) {
    if (this.warned.has(service)) return false;
    this.warned.add(service);
    return true;
  }
}

export interface DeviceResult { id: string; service: string; answer: Answer; note: string }

export interface BatchResult {
  results: DeviceResult[];
  deliveredIds: string[];
  /** Devices to remove, by the rule at the top of this file. */
  retireIds: string[];
  /** Services that refused our key and have never accepted it here. Each is reported once. */
  keyProblems: string[];
}

/** The rule at the top of this file, as a function of what one batch was told. */
export function devicesToRetire(
  results: DeviceResult[],
  memory: KeyMemory,
  now: number,
  mayJudgeKeys = true,
): string[] {
  const acceptedHere = new Set(results.filter((r) => r.answer === 'delivered').map((r) => r.service));
  return results.filter((r) => {
    if (r.answer === 'gone') return true;
    if (!mayJudgeKeys) return false;
    if (r.answer === 'mismatch') return acceptedHere.has(r.service) || memory.acceptedRecently(r.service, now);
    if (r.answer === 'unauthorised') return acceptedHere.has(r.service);
    return false;
  }).map((r) => r.id);
}

/** A short cause that is safe to log. Never the body: it can repeat the endpoint. */
function safeNote(err: any): string {
  const status = Number(err?.statusCode) || 0;
  if (status) {
    const named = /"reason"\s*:\s*"([A-Za-z]{1,40})"/.exec(typeof err?.body === 'string' ? err.body : '');
    return String(status) + (named ? ' ' + named[1] : '');
  }
  const code = String(err?.code || '');
  return /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : 'no answer';
}

export interface BatchOptions {
  memory: KeyMemory;
  /** False where the key may not be the one real devices use (preview, development). */
  mayJudgeKeys?: boolean;
  parallel?: number;
  totalMs?: number;
}

/**
 * Send to every device, at most `parallel` at once, and return after `totalMs` whatever happens.
 * Never throws. A send still running at the limit is left to finish unwatched and is reported as not
 * finished, so it is neither counted as delivered nor used to remove anything.
 */
export async function deliverBatch<T extends PushTarget>(
  targets: T[],
  send: (target: T) => Promise<unknown>,
  opts: BatchOptions,
): Promise<BatchResult> {
  const parallel = Math.max(1, opts.parallel ?? PUSH_PARALLEL);
  const totalMs = opts.totalMs ?? PUSH_BATCH_MS;
  const answers: DeviceResult[] = targets.map((t) => ({
    id: t.id, service: pushService(t.endpoint), answer: 'not-finished', note: '',
  }));

  let next = 0;
  let closed = false;
  const worker = async () => {
    while (!closed && next < targets.length) {
      const i = next++;
      let answer: Answer = 'delivered';
      let note = '';
      try {
        await send(targets[i]);
      } catch (err: any) {
        answer = classifyRefusal(err);
        note = safeNote(err);
      }
      if (!closed) answers[i] = { ...answers[i], answer, note };
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: Math.min(parallel, targets.length) }, worker)),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, totalMs); }),
  ]);
  closed = true;
  clearTimeout(timer);

  const now = Date.now();
  for (const r of answers) if (r.answer === 'delivered') opts.memory.noteAccepted(r.service, now);

  const refusedKey = new Set(
    answers.filter((r) => r.answer === 'mismatch' || r.answer === 'unauthorised' || r.answer === 'our-token')
      .map((r) => r.service),
  );
  return {
    results: answers,
    deliveredIds: answers.filter((r) => r.answer === 'delivered').map((r) => r.id),
    retireIds: devicesToRetire(answers, opts.memory, now, opts.mayJudgeKeys !== false),
    keyProblems: [...refusedKey]
      .filter((s) => !opts.memory.everAccepted(s) && opts.memory.firstWarning(s))
      .map(logName),
  };
}

/**
 * One line for the whole batch, or '' when every device was reached and there is nothing to say.
 * Counts and status codes only. An endpoint identifies one person's device and is never included.
 */
export function batchSummary(batch: BatchResult): string {
  const missed = batch.results.filter((r) => r.answer !== 'delivered');
  if (missed.length === 0) return '';
  const counts = new Map<string, number>();
  for (const r of missed) {
    const key = r.answer === 'not-finished' ? 'not finished in time' : logName(r.service) + ' ' + r.note;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return batch.results.length + ' device(s), ' + batch.deliveredIds.length + ' reached; '
    + [...counts].map(([k, n]) => k + ' x' + n).join(', ');
}

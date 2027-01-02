// src/lib/mail-copies.ts — COPIES OF EACH PERSON'S EDURANKAI MAIL IN THEIR PERSONAL MAILBOX: THE ENGINE.
//
// The owner, 2027-01-01: people receive their mail in EduRankAI and should receive it in their personal mailbox
// as well, through the company's own mail server, under the EduRankAI name. The rules are in
// src/lib/mail-copies-rule.ts and the tables in src/lib/mail-copies-schema.ts.
//
// HOW A PERSON TURNS IT ON. On /portal/employee/mail/copies they type a personal address; a six-digit code is sent
// to it through the company mail server (startCopyCode); typing the code back proves the address is theirs and
// turns copies on from that moment (confirmCopyCode). Nothing that arrived before then is sent. They choose whole
// copies or notices only, turn copies off and on, and forget the address, there, at any time, whatever the switch.
//
// WHAT IS SENT, AND WHEN. There is no queue to lose: what is waiting is worked out from the mailboxes themselves
// (mail_box), as every message that reached an inbox, or was archived, after copies were turned on, in the last
// COPY_WINDOW_DAYS, with no row in mail_personal_copies yet. Claiming one is inserting that row (unique per
// person and message), so two runs can never send the same copy. A run (runCopies) holds a lease so only one
// sends at a time, and looks again for new mail before it ends. It is asked for after each scheduled inbound
// poll (/api/mail/imap-poll), when a mailbox opens, and after a message is sent from one (/api/mail/copies/flush).
// It stops at its time budget, at RUN_MAX_COPIES, at the owner's daily number, at PER_PERSON_DAILY_CAP for one
// person (the rest of theirs wait), and after STOP_AFTER_FAILURES failed sends in a row.
//
// WHO RECEIVES ONE. Only a person who may open their EduRankAI mailbox at the moment of sending, asked of
// canUseMailbox() itself, the gate the mailbox uses. A closed mailbox (no active employee record, or an account
// switched off) closes their copies too, and they must confirm an address again to restart them. A mailbox a
// super admin switched off is skipped without closing. A gate that could not be read sends nothing and leaves
// that person's copies waiting.
//
// NEVER SILENT, NEVER CLAIMED. A failed send is kept with the mail server's answer (addresses taken out) and
// tried again after 5, 15, 60 and 240 minutes, then shown as not sent. A copy is marked sent only after the mail
// server accepted it. A run cut off between the two leaves the copy claimed; it is tried again after
// COPY_LEASE_MINUTES with the same message id, so the personal mailbox holds it once, and that counts as a try.
//
// ASKED AT SIGN-IN. While the owner's switch mailPersonalAddressAsk is on, a person with a mailbox is sent to
// their copies page at each sign-in until they confirm an address, have a code on its way, or say they have none
// (declareNoPersonalAddress); the check is src/lib/mail-address-ask.ts and its rule mail-address-ask-rule.ts.
//
// NOTICES TOO. While the owner's switch mailPersonalNotices is on as well, the same run sends the person's
// EduRankAI notices to the same address, once no mail is due (src/lib/mail-notices.ts, the rules in
// mail-notices-rule.ts): whole for routine kinds, and for every other kind only that a notice is waiting. They count
// against the same daily numbers, and may use at most half of the owner's.
import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { featureSwitchState } from '@/lib/feature-flags';
import { getMailConfig, MAIL_DOMAIN } from '@/lib/mail';
import { sendExternal } from '@/lib/mail-transport';
import { outboundFrom } from '@/lib/mail-policy';
import { confidentialAddresses } from '@/lib/mail-log';
import { canUseMailbox } from '@/lib/auth/mail-access';
import { logAudit } from '@/lib/audit';
import { publicUrl } from '@/lib/public-origin';
import { textIn, uuidIn } from '@/lib/pg-array';
import { reasonOf, sqlStateOf } from '@/lib/mail-inbound-clean';
import { decodeCursor, encodeCursor } from '@/lib/mail-log-rule';
import {
  noticeSentCounts, noticesSwitchedOff, noticeTallyOf, sendDueNotices, startNotices,
  type Gate, type NoticeTally, type PersonFacts, type SharedRun,
} from '@/lib/mail-notices';
import { noticeDailyCap } from '@/lib/mail-notices-rule';
import {
  CODE_GAP_SECONDS, CODE_MAX_TRIES, CODE_TTL_MINUTES, CODES_PER_DAY, COPIES_PAGE, COPY_LEASE_MINUTES,
  COPY_MAX_ATTEMPTS, COPY_WINDOW_DAYS, CUT_OFF_ERROR, DEFAULT_DAILY_CAP, FLUSH_LEASE_SECONDS, MAILBOX_PAGE,
  PER_PERSON_DAILY_CAP, RUN_MAX_CLAIMS, RUN_MAX_COPIES, STOP_AFTER_FAILURES,
  addressProblem, afterFailure, buildCopy, cleanCode, codeHash, codeMatches, codeMessage, codeRequestProblem,
  decideCopy, destinationState, isCompanyAddress, isCopyMode, isOutsideMode, istDay, keptError, maskAddress, newCode,
  newSalt, normalizeAddress, parseDailyCap, recordedKind, serverSaid,
  type CopyMode, type DestinationState, type OutsideMode, type SkipReason,
} from '@/lib/mail-copies-rule';

// Declared before every function that uses them: `const` is not hoisted.
const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const NOT_SET_UP_STATES = ['42P01', '42703'];
const isNotSetUp = (e: unknown): boolean => NOT_SET_UP_STATES.indexOf(sqlStateOf(e) || '') >= 0;
const logFail = (where: string, e: unknown): void => {
  console.error('[mail-copies] ' + where + ':', sqlStateOf(e) || '', reasonOf(e));
};
const iso = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return isNaN(d.getTime()) ? null : d.toISOString();
};
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** With less time than this left, a run gives its lease back instead of looking once more (runCopies). */
const LOOK_AGAIN_MIN_MS = 3000;

export type Readiness = 'ready' | 'not-set-up' | 'unknown';

/**
 * The person's EduRankAI address, as the mailbox shows it, from their users row. Reads nothing, assigns nothing.
 * '' when the row holds no company address: the sign-in email is used only when it is one.
 */
export function mailboxAddressOf(u: { internal_handle?: unknown; mailbox_address?: unknown; email?: unknown }): string {
  const handle = normalizeAddress(u.internal_handle);
  if (handle.indexOf('@') > 0) return handle;
  const box = normalizeAddress(u.mailbox_address);
  if (box) return box;
  const email = normalizeAddress(u.email);
  return isCompanyAddress(email, MAIL_DOMAIN) ? email : '';
}

async function audit(p: { actor: string | null; person: string; action: string; diff: Record<string, unknown> }): Promise<void> {
  const r = await logAudit({ userId: p.actor, action: p.action, entity: 'mail_personal_destination', entityId: p.person, diff: p.diff });
  if (!r.ok) console.error('[mail-copies] audit line not written for ' + p.action + ':', r.error || 'unknown reason');
}

// =================================================================================================
// THE PERSON'S OWN PAGE
// =================================================================================================

export interface MyDestination {
  address: string | null;
  verifiedAt: string | null;
  mode: CopyMode;
  enabled: boolean;
  enabledAt: string | null;
  pendingAddress: string | null;
  codeExpiresAt: string | null;
  codeTries: number;
  codeSentAt: string | null;
  codesSentOn: string | null;
  codesSentCount: number;
  closedAt: string | null;
  closedReason: string | null;
  /** When they said they have no personal address; null when they have not, or the column is not there yet. */
  noneDeclaredAt: string | null;
}

export interface MyCopyLine {
  at: string | null;
  sentAt: string | null;
  status: string;
  kind: string | null;
  reason: string | null;
  attempts: number;
  nextAttemptAt: string | null;
}

export interface MyCopies {
  readiness: Readiness;
  error: string | null;
  destination: MyDestination | null;
  state: DestinationState;
  recent: MyCopyLine[];
}

function toDestination(d: any): MyDestination {
  return {
    address: d.address ? String(d.address) : null,
    verifiedAt: iso(d.verified_at),
    mode: isCopyMode(d.mode) ? d.mode : 'full',
    enabled: d.enabled === true,
    enabledAt: iso(d.enabled_at),
    pendingAddress: d.pending_address ? String(d.pending_address) : null,
    codeExpiresAt: iso(d.code_expires_at),
    codeTries: num(d.code_tries),
    codeSentAt: iso(d.code_sent_at),
    codesSentOn: d.codes_sent_on ? String(d.codes_sent_on).slice(0, 10) : null,
    codesSentCount: num(d.codes_sent_count),
    closedAt: iso(d.closed_at),
    closedReason: d.closed_reason ? String(d.closed_reason) : null,
    noneDeclaredAt: iso(d.none_declared_at),
  };
}

/**
 * The person's row. none_declared_at came a day after the rest, so on a database set up before it, the row is
 * read as it always was, with nothing declared: the page goes on working until the setup button is pressed again.
 */
async function readDestinationRow(userId: string): Promise<any> {
  try {
    return rows(await db.execute(sql`
      SELECT d.address, d.verified_at, d.mode, d.enabled, d.enabled_at, d.pending_address, d.code_expires_at,
             d.code_tries, d.code_sent_at, d.codes_sent_on::text AS codes_sent_on, d.codes_sent_count,
             d.closed_at, d.closed_reason, d.none_declared_at
        FROM mail_personal_destinations d
       WHERE d.user_id = ${userId}::uuid
    `))[0];
  } catch (e) {
    if (sqlStateOf(e) !== '42703') throw e;
    return rows(await db.execute(sql`
      SELECT d.address, d.verified_at, d.mode, d.enabled, d.enabled_at, d.pending_address, d.code_expires_at,
             d.code_tries, d.code_sent_at, d.codes_sent_on::text AS codes_sent_on, d.codes_sent_count,
             d.closed_at, d.closed_reason
        FROM mail_personal_destinations d
       WHERE d.user_id = ${userId}::uuid
    `))[0];
  }
}

/** Where this person's copies stand, and their last ten copies (when, and what became of them: never what they said). */
export async function readMyCopies(userId: string): Promise<MyCopies> {
  try {
    const d = await readDestinationRow(userId);
    const recent = rows(await db.execute(sql`
      SELECT c.created_at, c.sent_at, c.status, c.kind, c.reason, c.attempts, c.next_attempt_at
        FROM mail_personal_copies c
       WHERE c.user_id = ${userId}::uuid
       ORDER BY c.created_at DESC
       LIMIT 10
    `));
    const destination = d ? toDestination(d) : null;
    return {
      readiness: 'ready',
      error: null,
      destination,
      state: destinationState(destination),
      recent: recent.map((c: any) => ({
        at: iso(c.created_at),
        sentAt: iso(c.sent_at),
        status: String(c.status || ''),
        kind: c.kind ? String(c.kind) : null,
        reason: c.reason ? String(c.reason) : null,
        attempts: num(c.attempts),
        nextAttemptAt: iso(c.next_attempt_at),
      })),
    };
  } catch (e) {
    if (isNotSetUp(e)) return { readiness: 'not-set-up', error: null, destination: null, state: 'none', recent: [] };
    logFail('readMyCopies', e);
    return { readiness: 'unknown', error: reasonOf(e), destination: null, state: 'none', recent: [] };
  }
}

export type Outcome = { ok: true; note: string } | { ok: false; problem: string };

const NOT_SET_UP_PROBLEM = 'Copies to a personal address are not set up on this site yet, so nothing was changed.';
const WRITE_PROBLEM = 'That could not be saved just now, so nothing was changed. Try again in a moment.';

/**
 * The address a person signed in with, offered in the form when it could take copies: not an EduRankAI address
 * and not a confidential one. Empty otherwise. Only ever shown to that person, on their own page.
 */
export function suggestedCopyAddress(signInEmail: unknown): string {
  const a = normalizeAddress(signInEmail);
  if (!a) return '';
  return addressProblem(a, { companyDomain: MAIL_DOMAIN, confidential: confidentialAddresses() }) ? '' : a;
}

/**
 * Send a code to a personal address, to prove it belongs to this person. The address is not used for anything
 * until the code comes back. Limited to one code a minute and CODES_PER_DAY in an India day, in the same statement
 * that records the code, so two presses at once cannot both send. `mailbox` is the person's EduRankAI address,
 * named in the message so whoever receives it knows what it is for.
 */
export async function startCopyCode(p: { userId: string; mailbox: string; address: unknown }): Promise<Outcome> {
  const address = normalizeAddress(p.address);
  const problem = addressProblem(address, { companyDomain: MAIL_DOMAIN, confidential: confidentialAddresses() });
  if (problem) return { ok: false, problem };

  const cfg = await getMailConfig();
  const sender = cfg.fromAddress || cfg.smtpUser;
  if (cfg.readError || !cfg.smtpHost || !sender) {
    return { ok: false, problem: 'The company mail server is not set up to send, so no code can be sent. Nothing was changed.' };
  }

  const code = newCode();
  const salt = newSalt();
  const hash = codeHash(code, salt, p.userId, address);
  let recorded: any[];
  try {
    recorded = rows(await db.execute(sql`
      INSERT INTO mail_personal_destinations AS d
             (user_id, pending_address, code_hash, code_salt, code_expires_at, code_tries, code_sent_at, codes_sent_on, codes_sent_count, updated_at)
      VALUES (${p.userId}::uuid, ${address}, ${hash}, ${salt}, NOW() + (${CODE_TTL_MINUTES}::int * INTERVAL '1 minute'),
              0, NOW(), ${istDay(new Date())}::date, 1, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        pending_address = EXCLUDED.pending_address,
        code_hash = EXCLUDED.code_hash,
        code_salt = EXCLUDED.code_salt,
        code_expires_at = EXCLUDED.code_expires_at,
        code_tries = 0,
        code_sent_at = NOW(),
        codes_sent_on = EXCLUDED.codes_sent_on,
        codes_sent_count = CASE WHEN d.codes_sent_on = EXCLUDED.codes_sent_on THEN d.codes_sent_count + 1 ELSE 1 END,
        updated_at = NOW()
      WHERE (d.code_sent_at IS NULL OR d.code_sent_at < NOW() - (${CODE_GAP_SECONDS}::int * INTERVAL '1 second'))
        AND (d.codes_sent_on IS DISTINCT FROM EXCLUDED.codes_sent_on OR d.codes_sent_count < ${CODES_PER_DAY}::int)
      RETURNING d.user_id
    `));
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, problem: NOT_SET_UP_PROBLEM };
    logFail('startCopyCode record', e);
    return { ok: false, problem: 'The code could not be prepared just now, so none was sent. Try again in a moment.' };
  }

  if (!recorded.length) {
    // Which limit it was, in words. The statement above already refused; this only explains.
    let why: string | null = null;
    try {
      const s = rows(await db.execute(sql`
        SELECT d.code_sent_at, d.codes_sent_on::text AS codes_sent_on, d.codes_sent_count
          FROM mail_personal_destinations d
         WHERE d.user_id = ${p.userId}::uuid
      `))[0];
      if (s) {
        why = codeRequestProblem({
          codeSentAt: s.code_sent_at ? new Date(String(s.code_sent_at)) : null,
          codesSentOn: s.codes_sent_on ? String(s.codes_sent_on).slice(0, 10) : null,
          codesSentCount: num(s.codes_sent_count),
        }, new Date());
      }
    } catch (e) {
      logFail('startCopyCode limits', e);
    }
    return { ok: false, problem: why || 'Another code cannot be sent yet. Wait a minute and try again.' };
  }

  const msg = codeMessage(code, p.mailbox);
  // Not written to email_logs: the mail log shows every address in full to the owner, and this one is personal.
  // What happened is kept in the audit log instead, with the address partly hidden.
  const sent = await sendExternal({
    from: outboundFrom('', 'EduRankAI Mail', sender),
    to: address,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
    logToDb: false,
  });
  if (!sent.ok) {
    console.error('[mail-copies] code not sent:', keptError(sent.error));
    try {
      await db.execute(sql`
        UPDATE mail_personal_destinations
           SET pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, updated_at = NOW()
         WHERE user_id = ${p.userId}::uuid AND code_hash = ${hash}
      `);
    } catch (e) {
      logFail('startCopyCode undo', e);
    }
    // The code still counts towards the minute and the day: a mail server refusing an address is asked no faster.
    return { ok: false, problem: 'The code could not be sent. ' + serverSaid(sent.error) + ' Your settings were not changed. Try again in a minute.' };
  }
  await audit({ actor: p.userId, person: p.userId, action: 'mail.copies.code_sent', diff: { to: maskAddress(address) } });
  return { ok: true, note: 'A code has been sent to ' + address + '. It works for ' + CODE_TTL_MINUTES + ' minutes. If it has not arrived in a few minutes, look in that mailbox\'s spam folder.' };
}

/** Check a typed code. Right, it confirms the address and turns copies on from now; each try counts, right or wrong. */
export async function confirmCopyCode(p: { userId: string; code: unknown }): Promise<Outcome> {
  const typed = cleanCode(p.code);
  if (!typed) return { ok: false, problem: 'Type the six digits from the message.' };
  let r: any;
  try {
    r = rows(await db.execute(sql`
      UPDATE mail_personal_destinations AS d
         SET code_tries = d.code_tries + 1, updated_at = NOW()
       WHERE d.user_id = ${p.userId}::uuid AND d.pending_address IS NOT NULL AND d.code_hash IS NOT NULL
      RETURNING d.pending_address, d.code_hash, d.code_salt, d.code_tries, (d.code_expires_at > NOW()) AS live
    `))[0];
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, problem: NOT_SET_UP_PROBLEM };
    logFail('confirmCopyCode try', e);
    return { ok: false, problem: 'The code could not be checked just now. Try again in a moment.' };
  }
  if (!r) return { ok: false, problem: 'No code is waiting for this account. Ask for a new one.' };
  if (r.live !== true) return { ok: false, problem: 'That code has expired. Ask for a new one.' };
  const tries = num(r.code_tries);
  if (tries > CODE_MAX_TRIES) return { ok: false, problem: 'That code has been tried too many times. Ask for a new one.' };
  if (!codeMatches(typed, String(r.code_hash || ''), String(r.code_salt || ''), p.userId, String(r.pending_address || ''))) {
    const left = CODE_MAX_TRIES - tries;
    return {
      ok: false,
      problem: 'That is not the code that was sent.' + (left > 0 ? ' ' + left + (left === 1 ? ' try' : ' tries') + ' left.' : ' Ask for a new one.'),
    };
  }
  // A person moving their copies to a new address, with copies on, keeps the moment they were turned on: what
  // is waiting for them, and tries still to come, go to the new address. Otherwise copies start from now.
  let done: any;
  try {
    done = rows(await db.execute(sql`
      UPDATE mail_personal_destinations AS d
         SET address = d.pending_address, verified_at = NOW(), enabled = true,
             enabled_at = CASE WHEN d.enabled AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL THEN d.enabled_at ELSE NOW() END,
             pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, code_tries = 0,
             closed_at = NULL, closed_reason = NULL, updated_at = NOW()
       WHERE d.user_id = ${p.userId}::uuid AND d.code_hash = ${String(r.code_hash)}
      RETURNING d.address
    `))[0];
  } catch (e) {
    logFail('confirmCopyCode confirm', e);
    return { ok: false, problem: WRITE_PROBLEM };
  }
  if (!done) return { ok: false, problem: 'That code was already used, or a newer one was asked for. If copies are not on below, ask for a new code.' };
  // Having an address now ends having said there was none. In its own statement, after the one that confirmed:
  // the column came later, and a database set up before it must still confirm. A confirmed address comes before
  // it wherever both are read, so this failing changes nothing anyone is shown or asked.
  try {
    await db.execute(sql`
      UPDATE mail_personal_destinations SET none_declared_at = NULL
       WHERE user_id = ${p.userId}::uuid AND none_declared_at IS NOT NULL
    `);
  } catch (e) {
    if (sqlStateOf(e) !== '42703') logFail('confirmCopyCode none', e);
  }
  await audit({ actor: p.userId, person: p.userId, action: 'mail.copies.confirmed', diff: { to: maskAddress(done.address) } });
  return { ok: true, note: 'Confirmed. Mail that reaches your EduRankAI inbox from now on is sent to ' + String(done.address) + ' as well.' };
}

/**
 * The part of a statement that gives up on the copies still waiting for a person whose copies just stopped
 * (`d` is the update that stopped them, in the same statement, so both happen or neither). Without it a copy
 * waiting to be tried again would go out whenever copies came back on, days later, against "nothing that
 * arrived while they were off is sent". A copy being sent this moment is left to finish.
 */
function waitingGivenUp(userId: string, reason: SkipReason) {
  return sql`
    UPDATE mail_personal_copies x
       SET status = 'skipped', reason = ${reason}, claimed_at = NULL, next_attempt_at = NULL
     WHERE x.user_id = ${userId}::uuid AND EXISTS (SELECT 1 FROM d)
       AND (x.status = 'retry'
         OR (x.status = 'sending' AND x.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
  `;
}

async function oneChange(p: {
  userId: string; where: string; q: ReturnType<typeof sql>; action: string; diff: Record<string, unknown>;
  note: string; none: string;
}): Promise<Outcome> {
  let changed: any[];
  try {
    changed = rows(await db.execute(p.q));
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, problem: NOT_SET_UP_PROBLEM };
    logFail(p.where, e);
    return { ok: false, problem: WRITE_PROBLEM };
  }
  if (!changed.length) return { ok: false, problem: p.none };
  await audit({ actor: p.userId, person: p.userId, action: p.action, diff: p.diff });
  return { ok: true, note: p.note };
}

export function setCopyMode(userId: string, mode: unknown): Promise<Outcome> {
  if (!isCopyMode(mode)) return Promise.resolve({ ok: false, problem: 'Choose whole copies or notices only.' });
  return oneChange({
    userId, where: 'setCopyMode', action: 'mail.copies.mode', diff: { mode },
    q: sql`
      UPDATE mail_personal_destinations SET mode = ${mode}, updated_at = NOW()
       WHERE user_id = ${userId}::uuid AND address IS NOT NULL
      RETURNING user_id
    `,
    note: mode === 'full'
      ? 'Whole copies from now on: each message as it was written.'
      : 'Notices only from now on: who wrote, and a link, never what the message says.',
    none: 'There is no confirmed address to change this for.',
  });
}

export function turnCopiesOff(userId: string): Promise<Outcome> {
  return oneChange({
    userId, where: 'turnCopiesOff', action: 'mail.copies.off', diff: {},
    q: sql`
      WITH d AS (
        UPDATE mail_personal_destinations SET enabled = false, updated_at = NOW()
         WHERE user_id = ${userId}::uuid AND enabled = true
        RETURNING user_id
      ), given_up AS (${waitingGivenUp(userId, 'turned-off')})
      SELECT user_id FROM d
    `,
    note: 'Copies are off. Nothing more is sent to your personal address until you turn them on again.',
    none: 'Copies were already off.',
  });
}

export function turnCopiesOn(userId: string): Promise<Outcome> {
  return oneChange({
    userId, where: 'turnCopiesOn', action: 'mail.copies.on', diff: {},
    q: sql`
      UPDATE mail_personal_destinations SET enabled = true, enabled_at = NOW(), updated_at = NOW()
       WHERE user_id = ${userId}::uuid AND enabled = false AND address IS NOT NULL AND verified_at IS NOT NULL
         AND closed_at IS NULL
      RETURNING user_id
    `,
    note: 'Copies are on again, for mail that arrives from now on. Nothing that arrived while they were off is sent.',
    none: 'Nothing was changed: copies are already on, or there is no confirmed address to turn them on for.',
  });
}

export function cancelCopyCode(userId: string): Promise<Outcome> {
  return oneChange({
    userId, where: 'cancelCopyCode', action: 'mail.copies.code_cancelled', diff: {},
    q: sql`
      UPDATE mail_personal_destinations
         SET pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, code_tries = 0,
             updated_at = NOW()
       WHERE user_id = ${userId}::uuid AND pending_address IS NOT NULL
      RETURNING user_id
    `,
    note: 'The code was cancelled. Nothing else changed.',
    none: 'No code was waiting.',
  });
}

/**
 * Forget the personal address: copies stop, and the address is removed here and from the record of copies, in
 * one statement. A copy being sent this moment still goes; nothing after it does.
 */
export function forgetCopyAddress(userId: string): Promise<Outcome> {
  return oneChange({
    userId, where: 'forgetCopyAddress', action: 'mail.copies.forgotten', diff: {},
    q: sql`
      WITH d AS (
        UPDATE mail_personal_destinations
           SET address = NULL, verified_at = NULL, enabled = false, enabled_at = NULL, mode = 'full',
               pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, code_tries = 0,
               closed_at = NULL, closed_reason = NULL, updated_at = NOW()
         WHERE user_id = ${userId}::uuid AND (address IS NOT NULL OR pending_address IS NOT NULL)
        RETURNING user_id
      ), record AS (
        UPDATE mail_personal_copies x
           SET address = NULL,
               status = CASE WHEN x.status = 'retry' OR (x.status = 'sending' AND x.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute'))
                             THEN 'skipped' ELSE x.status END,
               reason = CASE WHEN x.status = 'retry' OR (x.status = 'sending' AND x.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute'))
                             THEN 'turned-off' ELSE x.reason END,
               next_attempt_at = CASE WHEN x.status = 'retry' THEN NULL ELSE x.next_attempt_at END
         WHERE x.user_id = ${userId}::uuid AND EXISTS (SELECT 1 FROM d)
      )
      SELECT user_id FROM d
    `,
    note: 'Your personal address is forgotten and copies have stopped.',
    none: 'There was no address to forget.',
  });
}

/**
 * Say there is no personal address to send copies to: the answer that ends being asked for one at sign-in. A
 * code waiting is cancelled with it. Refused while an address is on record, confirmed or stopped: forgetting it
 * is its own step, so no address is lost to the wrong button.
 */
export function declareNoPersonalAddress(userId: string): Promise<Outcome> {
  return oneChange({
    userId, where: 'declareNoPersonalAddress', action: 'mail.copies.none_declared', diff: {},
    q: sql`
      INSERT INTO mail_personal_destinations AS d (user_id, none_declared_at, updated_at)
      VALUES (${userId}::uuid, NOW(), NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        none_declared_at = NOW(),
        pending_address = NULL, code_hash = NULL, code_salt = NULL, code_expires_at = NULL, code_tries = 0,
        updated_at = NOW()
      WHERE d.address IS NULL
      RETURNING d.user_id
    `,
    note: 'Noted: you have no personal email address, so you will not be asked for one when you sign in. If you have one later, give it here.',
    none: 'Nothing was changed: an address is on record here. Forget it first if you have no personal email address.',
  });
}

// =================================================================================================
// SENDING
// =================================================================================================

export interface CopyRun {
  ran: boolean;
  /** Why nothing, or not everything, was sent. Null when the run found nothing more to do. */
  stopped: null | 'switch-off' | 'switch-unreadable' | 'not-set-up' | 'no-transport' | 'busy' | 'daily-number'
    | 'time' | 'run-limit' | 'failures' | 'failed';
  /** Sent: copies and notices together, as the daily numbers count them. `notices` has the notices' own part. */
  sent: number;
  skipped: number;
  /** Failed and to be tried again. */
  retrying: number;
  /** Failed for the last time. */
  failed: number;
  /** Left for a later run: one person's daily number was reached, or whether they may open their mailbox could not be read. */
  deferred: number;
  error: string | null;
  /** The notices (src/lib/mail-notices.ts): whether they were looked for, and their part of the counts above. */
  notices: NoticeTally;
}

const runOf = (stopped: CopyRun['stopped'], error: string | null = null, notices: NoticeTally = noticeTallyOf('not-reached')): CopyRun => ({
  ran: false, stopped, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error, notices,
});

export interface CopySettings {
  dailyCap: number;
  outsideMode: OutsideMode;
  /** Whether the owner has set the daily number, or it is the default. */
  capIsDefault: boolean;
  updatedAt: string | null;
  lastRunAt: string | null;
}

/** The owner's settings; the defaults when none were saved. Throws on a failed read, which the caller reports. */
export async function readCopySettings(): Promise<CopySettings> {
  const s = rows(await db.execute(sql`
    SELECT s.daily_cap, s.outside_mode, s.updated_at, s.last_flush_at FROM mail_personal_copy_settings s WHERE s.id = 1
  `))[0];
  const raw = s && s.daily_cap != null ? Number(s.daily_cap) : NaN;
  const cap = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : null;
  return {
    dailyCap: cap == null ? DEFAULT_DAILY_CAP : cap,
    outsideMode: s && isOutsideMode(s.outside_mode) ? s.outside_mode : 'full',
    capIsDefault: cap == null,
    updatedAt: s && s.daily_cap != null ? iso(s.updated_at) : null,
    lastRunAt: s ? iso(s.last_flush_at) : null,
  };
}

/** What one work item carries: the copy (or the message not yet copied), the person, and the message's header facts. */
interface Item extends PersonFacts {
  copy_id: string | null;
  copy_status: string | null;
  message_id: string;
  attempts: number;
  address: string;
  mode: string;
  thread_id: string | null;
  folder: string | null;
  rfc_message_id: string | null;
  from_email: string | null;
  from_name: string | null;
  from_user_id: string | null;
  subject: string | null;
  direction: string | null;
  in_reply_to: string | null;
  has_attachments: boolean | null;
  touches_confidential: boolean | null;
}

/**
 * What is due, oldest first: copies to try again, copies a cut-off run left claimed, and messages not copied yet.
 * People in `skipPeople` are left out (their daily number is reached, or their gate could not be read), so they
 * cannot crowd everyone else out of the list. The confidential addresses are compared inside the statement.
 */
async function dueItems(limit: number, skipPeople: readonly string[], confidential: readonly string[]): Promise<Item[]> {
  return rows(await db.execute(sql`
    WITH dest AS (
      SELECT d.user_id, d.address, d.mode, d.enabled_at
        FROM mail_personal_destinations d
       WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL
         AND d.enabled_at IS NOT NULL
         AND d.user_id NOT IN ${uuidIn(skipPeople)}
    ),
    due_old AS (
      SELECT c.id AS copy_id, c.status AS copy_status, c.user_id, c.message_id, c.attempts, c.created_at AS queued_at
        FROM mail_personal_copies c
        JOIN dest ON dest.user_id = c.user_id
       WHERE ((c.status = 'retry' AND c.next_attempt_at <= NOW())
           OR (c.status = 'sending' AND c.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
         AND c.created_at >= dest.enabled_at
       ORDER BY c.created_at ASC
       LIMIT ${limit}::int
    ),
    due_new AS (
      SELECT NULL::uuid AS copy_id, NULL::text AS copy_status, b.user_id, b.message_id, 0 AS attempts, b.created_at AS queued_at
        FROM dest
        JOIN mail_box b ON b.user_id = dest.user_id
       WHERE b.folder IN ('inbox', 'archive')
         AND b.created_at >= dest.enabled_at
         AND b.created_at > NOW() - (${COPY_WINDOW_DAYS}::int * INTERVAL '1 day')
         AND NOT EXISTS (SELECT 1 FROM mail_personal_copies c WHERE c.user_id = b.user_id AND c.message_id = b.message_id)
       ORDER BY b.created_at ASC
       LIMIT ${limit}::int
    )
    SELECT w.copy_id, w.copy_status, w.user_id, w.message_id, w.attempts,
           dest.address, dest.mode,
           u.email AS user_email, u.role AS user_role, u.is_active AS user_active,
           u.assigned_department_id AS user_department, u.internal_handle AS user_handle, u.mailbox_address AS user_mailbox,
           b.thread_id, b.folder,
           m.rfc_message_id, m.from_email, m.from_name, m.from_user_id, m.subject, m.direction, m.in_reply_to, m.has_attachments,
           (lower(coalesce(m.from_email, '')) IN ${textIn(confidential)}
            OR EXISTS (SELECT 1 FROM mail_recipients r
                        WHERE r.message_id = m.id AND lower(coalesce(r.email, '')) IN ${textIn(confidential)})) AS touches_confidential
      FROM (SELECT * FROM due_old UNION ALL SELECT * FROM due_new) w
      JOIN dest ON dest.user_id = w.user_id
      JOIN users u ON u.id = w.user_id
      JOIN mail_messages m ON m.id = w.message_id
      LEFT JOIN mail_box b ON b.user_id = w.user_id AND b.message_id = w.message_id
     ORDER BY w.queued_at ASC
     LIMIT ${limit}::int
  `)) as Item[];
}

/** Claim a message not copied yet. Null when another run claimed it first. */
async function claimNew(it: Item): Promise<{ id: string; attempts: number } | null> {
  const r = rows(await db.execute(sql`
    INSERT INTO mail_personal_copies (user_id, message_id, address, status, attempts, claimed_at)
    VALUES (${it.user_id}::uuid, ${it.message_id}::uuid, ${it.address}, 'sending', 0, NOW())
    ON CONFLICT (user_id, message_id) DO NOTHING
    RETURNING id, attempts
  `))[0];
  return r ? { id: String(r.id), attempts: num(r.attempts) } : null;
}

/**
 * Claim a copy due again. Null when another run claimed it first or it is no longer due. A copy a cut-off run
 * left claimed has that try counted now, since it was never counted, so a run that keeps dying cannot retry forever.
 */
async function reclaim(it: Item): Promise<{ id: string; attempts: number } | null> {
  const r = rows(await db.execute(sql`
    UPDATE mail_personal_copies AS c
       SET status = 'sending', claimed_at = NOW(), address = ${it.address},
           attempts = CASE WHEN c.status = 'sending' THEN c.attempts + 1 ELSE c.attempts END,
           error = CASE WHEN c.status = 'sending' THEN ${CUT_OFF_ERROR} ELSE c.error END
     WHERE c.id = ${it.copy_id}::uuid
       AND ((c.status = 'retry' AND c.next_attempt_at <= NOW())
         OR (c.status = 'sending' AND c.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
    RETURNING c.id, c.attempts
  `))[0];
  return r ? { id: String(r.id), attempts: num(r.attempts) } : null;
}

async function markSkipped(copyId: string, reason: SkipReason): Promise<void> {
  await db.execute(sql`
    UPDATE mail_personal_copies SET status = 'skipped', reason = ${reason}, claimed_at = NULL, next_attempt_at = NULL
     WHERE id = ${copyId}::uuid AND status = 'sending'
  `);
}

async function markSent(copyId: string, kind: 'full' | 'notice'): Promise<void> {
  await db.execute(sql`
    UPDATE mail_personal_copies
       SET status = 'sent', kind = ${kind}, attempts = attempts + 1, sent_at = NOW(), error = NULL,
           claimed_at = NULL, next_attempt_at = NULL
     WHERE id = ${copyId}::uuid AND status = 'sending'
  `);
}

async function markFailed(copyId: string, kind: 'full' | 'notice' | null, next: ReturnType<typeof afterFailure>, error: string, countTry: boolean): Promise<void> {
  const when = next.status === 'retry' ? sql`NOW() + (${next.delayMinutes}::int * INTERVAL '1 minute')` : sql`NULL`;
  await db.execute(sql`
    UPDATE mail_personal_copies
       SET status = ${next.status}, kind = COALESCE(${kind}, kind), attempts = attempts + ${countTry ? 1 : 0}::int,
           error = ${error}, claimed_at = NULL, next_attempt_at = ${when}
     WHERE id = ${copyId}::uuid AND status = 'sending'
  `);
}

/**
 * Copies stop for a person whose mailbox closed. They confirm an address again to restart them. Their notices stop
 * with them: the notices look only at people whose copies are on, and a notice of theirs waiting to be tried again
 * is given up on when the next run begins its notices (startNotices in src/lib/mail-notices.ts).
 */
async function closeDestination(userId: string): Promise<void> {
  const changed = rows(await db.execute(sql`
    WITH d AS (
      UPDATE mail_personal_destinations
         SET enabled = false, closed_at = NOW(), closed_reason = 'mailbox-closed', updated_at = NOW()
       WHERE user_id = ${userId}::uuid AND closed_at IS NULL
      RETURNING user_id
    ), given_up AS (${waitingGivenUp(userId, 'mailbox-closed')})
    SELECT user_id FROM d
  `));
  if (!changed.length) return;
  await audit({ actor: null, person: userId, action: 'mail.copies.closed', diff: { reason: 'mailbox-closed' } });
}

/** Whether a person may open their mailbox now, from the gate the mailbox itself uses. Asked for notices too. */
async function gateOf(it: PersonFacts): Promise<Gate> {
  if (it.user_active !== true) return 'closed';
  try {
    const a = await canUseMailbox({
      id: String(it.user_id),
      email: it.user_email,
      role: it.user_role,
      isActive: true,
      assignedDepartmentId: it.user_department,
    });
    if (a.allowed) return 'open';
    if (a.reason === 'suspended') return 'suspended';
    if (a.reason === 'lookup-failed' || a.reason === 'policy-unreadable') return 'unknown';
    return 'closed';
  } catch (e) {
    logFail('gate', e);
    return 'unknown';
  }
}

/**
 * Send what is due, within `budgetMs`. Called only by runCopies(), which has checked the switch and holds the
 * lease. Every send goes through the company's mail server (sendExternal), to the personal address alone: the
 * headers name the person's EduRankAI address, and the envelope names nothing but the personal one.
 *
 * `lookAgain`, from runCopies(), is asked when a look finds nothing new: true means a call found the lease taken
 * meanwhile, so its message may have arrived after that look, and this run looks once more; false means the
 * lease has been given back.
 *
 * `notices`, from runCopies(), is the notices switch as it read it (src/lib/mail-notices.ts). On: each time no mail
 * is due, the notices that are due are sent, in what is left of the same budget, run limit and numbers, before the
 * run looks again; mail always goes first. Off: from when notices go is forgotten, so nothing from while it was off
 * is sent when it comes back on. On, off or unreadable, the notices sent in the last 24 hours count against the
 * daily numbers. Left out, notices play no part in the run at all.
 */
export async function sendDueCopies(opts: {
  budgetMs: number;
  clock?: () => number;
  lookAgain?: () => Promise<boolean>;
  notices?: 'on' | 'off' | 'unreadable';
}): Promise<CopyRun> {
  const clock = opts.clock || Date.now;
  const started = clock();
  const notices = noticeTallyOf(opts.notices === 'off' ? 'switch-off' : opts.notices === 'unreadable' ? 'switch-unreadable' : 'not-reached');
  const out: CopyRun = { ran: true, stopped: null, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null, notices };
  const early = (stopped: CopyRun['stopped'], error: string | null = null): CopyRun => runOf(stopped, error, notices);

  let settings: CopySettings;
  try {
    settings = await readCopySettings();
  } catch (e) {
    if (isNotSetUp(e)) return early('not-set-up');
    logFail('sendDueCopies settings', e);
    return early('failed', reasonOf(e));
  }

  const cfg = await getMailConfig();
  const sender = cfg.fromAddress || cfg.smtpUser;
  if (cfg.readError || !cfg.smtpHost || !sender) return early('no-transport');

  let used: number;
  const sentTo = new Map<string, number>();
  const noticesTo = new Map<string, number>();
  const confidential = confidentialAddresses();
  try {
    const total = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM mail_personal_copies c WHERE c.sent_at > NOW() - INTERVAL '24 hours'
    `))[0];
    used = num(total?.n);
    if (settings.dailyCap - used <= 0) return { ...out, stopped: 'daily-number' };
    for (const r of rows(await db.execute(sql`
      SELECT c.user_id, COUNT(*)::int AS n FROM mail_personal_copies c
       WHERE c.sent_at > NOW() - INTERVAL '24 hours'
       GROUP BY c.user_id
    `))) sentTo.set(String(r.user_id), num(r.n));
  } catch (e) {
    if (isNotSetUp(e)) return early('not-set-up');
    logFail('sendDueCopies counts', e);
    return early('failed', reasonOf(e));
  }

  // The notices sent count against the same numbers, whatever their switch says now.
  let noticeRoom = 0;
  if (opts.notices) {
    const n = await noticeSentCounts();
    if (n.ok) {
      used += n.total;
      for (const [uid, k] of n.perPerson) {
        noticesTo.set(uid, k);
        sentTo.set(uid, (sentTo.get(uid) || 0) + k);
      }
      noticeRoom = noticeDailyCap(settings.dailyCap) - n.total;
      if (opts.notices === 'off') await noticesSwitchedOff();
    } else if (!n.notSetUp) {
      // Without them the daily numbers cannot be kept, so nothing is sent.
      notices.why = 'failed';
      notices.error = n.error;
      return early('failed', n.error);
    } else if (opts.notices === 'on') {
      notices.why = 'not-set-up';
    }
  }
  if (settings.dailyCap - used <= 0) return { ...out, stopped: 'daily-number' };

  const skipPeople = new Set<string>();
  for (const [uid, n] of sentTo) if (n >= PER_PERSON_DAILY_CAP) skipPeople.add(uid);
  const run: SharedRun = {
    started, clock, budgetMs: opts.budgetMs, sender,
    room: settings.dailyCap - used, noticeRoom, sentTo, noticesTo, skipPeople,
    gates: new Map<string, Gate>(), attempted: 0, claims: 0, failuresInARow: 0, noticesSeen: new Set<string>(),
    gate: gateOf,
    close: closeDestination,
    mailboxOf: (p) => mailboxAddressOf({ internal_handle: p.user_handle, mailbox_address: p.user_mailbox, email: p.user_email }),
  };
  const seen = new Set<string>();
  // Notices go in this run while their switch is on and their record is there, until their share is used.
  let noticesBegun = false;
  let noticesDone = opts.notices !== 'on' || notices.why === 'not-set-up';
  // Look again until a look finds nothing new: mail that arrives while this run sends is sent by it too.
  for (;;) {
    let items: Item[];
    try {
      items = (await dueItems(RUN_MAX_COPIES, Array.from(run.skipPeople), confidential))
        .filter((i) => !seen.has(String(i.user_id) + ':' + String(i.message_id)));
    } catch (e) {
      if (isNotSetUp(e)) return early('not-set-up');
      logFail('sendDueCopies due', e);
      return { ...out, stopped: 'failed', error: reasonOf(e) };
    }
    if (!items.length) {
      // No mail due. The notices now, after the mail, so a day of notices never holds a message back.
      if (!noticesDone) {
        if (!noticesBegun) {
          const s = await startNotices();
          if (s.ok) {
            noticesBegun = true;
            notices.ran = true;
            notices.why = null;
          } else {
            noticesDone = true;
            notices.why = s.notSetUp ? 'not-set-up' : 'failed';
            notices.error = s.error;
          }
        }
        if (noticesBegun) {
          const r = await sendDueNotices(run, out, notices);
          if (r.stopped === 'notice-share') {
            // Their share of the daily number is used: the rest wait, and the mail goes on.
            notices.stopped = 'notice-share';
            noticesDone = true;
          } else if (r.stopped) {
            notices.stopped = r.stopped;
            return { ...out, stopped: r.stopped, error: r.error || out.error };
          }
        }
      }
      // Nothing more. Mail delivered after that look, whose page then found the lease taken, is looked for once
      // more while there is time; with too little left, it goes with the next run.
      if (!opts.lookAgain || opts.budgetMs - (clock() - started) < LOOK_AGAIN_MIN_MS) return out;
      let again = false;
      try {
        again = await opts.lookAgain();
      } catch (e) {
        // What was sent stays sent; the lease runs out by itself after FLUSH_LEASE_SECONDS.
        logFail('sendDueCopies look again', e);
        return out;
      }
      if (again) continue;
      return out;
    }

    for (const it of items) {
      seen.add(String(it.user_id) + ':' + String(it.message_id));
      const uid = String(it.user_id);
      if (run.skipPeople.has(uid)) { out.deferred++; continue; }
      if (clock() - started >= opts.budgetMs) { out.stopped = 'time'; return out; }
      if (run.attempted >= RUN_MAX_COPIES || run.claims >= RUN_MAX_CLAIMS) { out.stopped = 'run-limit'; return out; }
      if (run.room <= 0) { out.stopped = 'daily-number'; return out; }
      if ((run.sentTo.get(uid) || 0) >= PER_PERSON_DAILY_CAP) { run.skipPeople.add(uid); out.deferred++; continue; }
      if (!run.gates.has(uid)) run.gates.set(uid, await gateOf(it));
      const gate = run.gates.get(uid) as Gate;
      if (gate === 'unknown') { run.skipPeople.add(uid); out.deferred++; continue; }

      try {
        const claim = it.copy_id ? await reclaim(it) : await claimNew(it);
        if (!claim) continue;
        run.claims++;
        if (gate === 'closed') {
          await markSkipped(claim.id, 'mailbox-closed');
          await closeDestination(uid);
          // Their destination is closed now, so the next look leaves them out by itself.
          run.skipPeople.add(uid);
          out.skipped++;
          continue;
        }
        if (gate === 'suspended') { await markSkipped(claim.id, 'mailbox-suspended'); out.skipped++; continue; }
        if (it.copy_status === 'sending' && claim.attempts >= COPY_MAX_ATTEMPTS) {
          // Cut off COPY_MAX_ATTEMPTS times. Not tried again, and not claimed as delivered.
          await markFailed(claim.id, null, { status: 'failed' }, CUT_OFF_ERROR, false);
          out.failed++;
          continue;
        }
        if (it.folder !== 'inbox' && it.folder !== 'archive') { await markSkipped(claim.id, 'moved'); out.skipped++; continue; }

        const decision = decideCopy({
          rfcMessageId: it.rfc_message_id,
          fromEmail: it.from_email,
          fromUserId: it.from_user_id,
          direction: it.direction,
          touchesConfidential: it.touches_confidential === true,
        }, {
          userId: uid,
          personalAddress: it.address,
          mode: isCopyMode(it.mode) ? it.mode : 'full',
          outsideMode: settings.outsideMode,
        });
        if (!decision.send) { await markSkipped(claim.id, decision.reason); out.skipped++; continue; }

        let bodyText: string | null = null;
        let bodyHtml: string | null = null;
        if (decision.kind === 'full') {
          const b = rows(await db.execute(sql`SELECT m.body_text, m.body_html FROM mail_messages m WHERE m.id = ${it.message_id}::uuid`))[0];
          bodyText = b?.body_text == null ? null : String(b.body_text);
          bodyHtml = b?.body_html == null ? null : String(b.body_html);
        }
        const mailbox = run.mailboxOf(it);
        const threadPath = MAILBOX_PAGE + '?folder=inbox' + (it.thread_id ? '&thread=' + encodeURIComponent(String(it.thread_id)) : '');
        const msg = buildCopy(decision.kind, {
          copyId: claim.id,
          domain: MAIL_DOMAIN,
          mailbox: mailbox || it.address,
          threadLink: publicUrl(threadPath),
          mailboxLink: publicUrl(MAILBOX_PAGE),
          settingsLink: publicUrl(COPIES_PAGE),
          subject: it.subject,
          fromName: it.from_name,
          fromEmail: it.from_email,
          bodyText,
          bodyHtml,
          rfcMessageId: it.rfc_message_id,
          inReplyTo: it.in_reply_to,
          hasAttachments: it.has_attachments === true,
          noticeWhy: it.mode === 'notice' ? 'person' : 'outside',
        });
        run.attempted++;
        const res = await sendExternal({
          from: msg.fromIsWriter ? outboundFrom(msg.fromName, 'EduRankAI', sender) : outboundFrom('', msg.fromName, sender),
          // The headers name the EduRankAI address (the personal one only for a person who has none on record);
          // the envelope is the personal address and nothing else, so the copy cannot come back to the company.
          to: mailbox || it.address,
          envelopeTo: [it.address],
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          replyTo: msg.replyTo || undefined,
          messageId: msg.messageId,
          inReplyTo: msg.inReplyTo || undefined,
          headers: msg.headers,
          logToDb: false,
        });
        const kind = recordedKind(decision.kind);
        if (res.ok) {
          await markSent(claim.id, kind);
          out.sent++;
          run.room--;
          run.sentTo.set(uid, (run.sentTo.get(uid) || 0) + 1);
          run.failuresInARow = 0;
        } else {
          const next = afterFailure(claim.attempts + 1);
          await markFailed(claim.id, kind, next, keptError(res.error), true);
          if (next.status === 'failed') out.failed++; else out.retrying++;
          run.failuresInARow++;
          if (res.provider === 'none' || run.failuresInARow >= STOP_AFTER_FAILURES) { out.stopped = 'failures'; return out; }
        }
      } catch (e) {
        // The database, not the mail server. Whatever this copy's row says now is what the next run reads:
        // a copy left claimed is tried again after COPY_LEASE_MINUTES.
        logFail('sendDueCopies item', e);
        return { ...out, stopped: 'failed', error: reasonOf(e) };
      }
    }
  }
}

/**
 * One run, if no other is running: checks the switch (an unreadable switch sends nothing), takes the lease, sends
 * within `budgetMs`, gives the lease back. What /api/mail/copies/flush and the inbound poll call. The notices
 * switch is read once the lease is this run's, and the notices go in the same run (sendDueCopies).
 *
 * A call that finds the lease taken does nothing itself, but the statement that found it taken also marks it
 * (flush_again), and the run holding it reads and clears that mark in the statement that would give the lease
 * back: marked, it keeps the lease and looks once more. Both statements lock the one row, so either the mark
 * comes first and is seen, or the lease has been given back and the call takes it itself. Mail delivered just
 * after a run's last look is then sent by that run, not left for the next one, unless its time has run out.
 */
export async function runCopies(opts: { budgetMs: number; clock?: () => number }): Promise<CopyRun> {
  const on = await featureSwitchState('mailPersonalCopies');
  if (on !== true) return runOf(on === null ? 'switch-unreadable' : 'switch-off');
  const token = randomUUID();
  let taken = false;
  try {
    taken = rows(await db.execute(sql`
      INSERT INTO mail_personal_copy_settings AS s (id, flush_token, flush_lease_until, last_flush_at, flush_again, updated_at)
      VALUES (1, ${token}::uuid, NOW() + (${FLUSH_LEASE_SECONDS}::int * INTERVAL '1 second'), NOW(), false, NOW())
      ON CONFLICT (id) DO UPDATE SET
        flush_token = CASE WHEN s.flush_lease_until IS NULL OR s.flush_lease_until < NOW() THEN EXCLUDED.flush_token ELSE s.flush_token END,
        flush_lease_until = CASE WHEN s.flush_lease_until IS NULL OR s.flush_lease_until < NOW() THEN EXCLUDED.flush_lease_until ELSE s.flush_lease_until END,
        last_flush_at = CASE WHEN s.flush_lease_until IS NULL OR s.flush_lease_until < NOW() THEN EXCLUDED.last_flush_at ELSE s.last_flush_at END,
        flush_again = NOT (s.flush_lease_until IS NULL OR s.flush_lease_until < NOW())
      RETURNING s.flush_token = ${token}::uuid AS taken
    `))[0]?.taken === true;
  } catch (e) {
    if (isNotSetUp(e)) return runOf('not-set-up');
    logFail('runCopies lease', e);
    return runOf('failed', reasonOf(e));
  }
  if (!taken) return runOf('busy');
  let released = false;
  // Kept, and the mark cleared, when a call found the lease taken since it was taken or last kept; else given back.
  const lookAgain = async (): Promise<boolean> => {
    const kept = rows(await db.execute(sql`
      UPDATE mail_personal_copy_settings AS s
         SET flush_lease_until = CASE WHEN s.flush_again THEN NOW() + (${FLUSH_LEASE_SECONDS}::int * INTERVAL '1 second') ELSE NULL END,
             flush_again = false
       WHERE s.id = 1 AND s.flush_token = ${token}::uuid
      RETURNING s.flush_lease_until IS NOT NULL AS again
    `))[0];
    if (kept && kept.again === true) return true;
    // Given back, or no longer this run's (it ran out and another run took it): nothing left to give back.
    released = true;
    return false;
  };
  try {
    // Read here, not before the lease: a call that finds the run busy reads nothing more. By its name, as the
    // catalogue's test looks for it (NOTICES_SWITCH in src/lib/mail-notices-rule.ts is the same name).
    const noticesOn = await featureSwitchState('mailPersonalNotices');
    const notices = noticesOn === true ? 'on' : noticesOn === null ? 'unreadable' : 'off';
    return await sendDueCopies({ budgetMs: opts.budgetMs, clock: opts.clock, lookAgain, notices });
  } catch (e) {
    logFail('runCopies', e);
    return runOf('failed', reasonOf(e));
  } finally {
    if (!released) {
      try {
        await db.execute(sql`UPDATE mail_personal_copy_settings SET flush_lease_until = NULL WHERE id = 1 AND flush_token = ${token}::uuid`);
      } catch (e) {
        // Not fatal: the lease runs out by itself after FLUSH_LEASE_SECONDS.
        logFail('runCopies release', e);
      }
    }
  }
}

// =================================================================================================
// THE OWNER'S PAGE
// =================================================================================================

export interface PersonLine {
  name: string;
  address: string;
  state: DestinationState;
  mode: CopyMode;
  verifiedAt: string | null;
  lastSentAt: string | null;
  failed: number;
}

export interface CopyOverview {
  readiness: Readiness;
  error: string | null;
  settings: CopySettings | null;
  /** none: who said they have no personal address; null when it could not be read (or the column is not there yet). */
  people: { on: number; off: number; pending: number; closed: number; none: number | null };
  /** Whether the column the asking at sign-in needs is there: 'not-set-up' until the setup button is pressed again. */
  askReadiness: Readiness;
  copies: { sent24h: number; failed7d: number; retrying: number; sending: number; skipped24h: number };
  /** Messages waiting to be copied now; at most 1,000 are counted. */
  waiting: number;
  waitingCapped: boolean;
  /** Messages that reached somebody's mailbox here in the last 24 hours, not their own: what copies for everyone would cost. */
  arrivals24h: number | null;
  /** The site's own sends the mail log recorded as sent in the last 24 hours, through the same account. */
  siteSends24h: number | null;
  list: PersonLine[];
}

const EMPTY_OVERVIEW = (readiness: Readiness, error: string | null): CopyOverview => ({
  readiness, error, settings: null,
  people: { on: 0, off: 0, pending: 0, closed: 0, none: null },
  askReadiness: readiness,
  copies: { sent24h: 0, failed7d: 0, retrying: 0, sending: 0, skipped24h: 0 },
  waiting: 0, waitingCapped: false, arrivals24h: null, siteSends24h: null, list: [],
});

/** Write the audit line for one view of the owner's page. The page reads nothing when this fails. */
export async function auditCopiesView(viewerId: string, older: boolean): Promise<{ ok: boolean; error: string | null }> {
  const r = await logAudit({ userId: viewerId || null, action: 'mail.copies.viewed', entity: 'mail_personal_copies', entityId: 'overview', diff: { older } });
  return r.ok ? { ok: true, error: null } : { ok: false, error: r.error || 'the audit log could not be written' };
}

/** The counts, the people with their addresses partly hidden, and what copies for everyone would cost. */
export async function readCopyOverview(): Promise<CopyOverview> {
  let settings: CopySettings;
  try {
    settings = await readCopySettings();
  } catch (e) {
    if (isNotSetUp(e)) return EMPTY_OVERVIEW('not-set-up', null);
    logFail('readCopyOverview settings', e);
    return EMPTY_OVERVIEW('unknown', reasonOf(e));
  }
  const o = EMPTY_OVERVIEW('ready', null);
  o.settings = settings;
  // One after another, not at once: each is small, and this page must not hold several connections.
  try {
    const p = rows(await db.execute(sql`
      SELECT COUNT(*) FILTER (WHERE d.enabled AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL)::int AS on_count,
             COUNT(*) FILTER (WHERE NOT d.enabled AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL)::int AS off_count,
             COUNT(*) FILTER (WHERE d.pending_address IS NOT NULL)::int AS pending_count,
             COUNT(*) FILTER (WHERE d.address IS NOT NULL AND d.closed_at IS NOT NULL)::int AS closed_count
        FROM mail_personal_destinations d
    `))[0] || {};
    o.people = { on: num(p.on_count), off: num(p.off_count), pending: num(p.pending_count), closed: num(p.closed_count), none: null };
    const c = rows(await db.execute(sql`
      SELECT COUNT(*) FILTER (WHERE c.sent_at > NOW() - INTERVAL '24 hours')::int AS sent_24h,
             COUNT(*) FILTER (WHERE c.status = 'failed' AND c.created_at > NOW() - INTERVAL '7 days')::int AS failed_7d,
             COUNT(*) FILTER (WHERE c.status = 'retry')::int AS retrying,
             COUNT(*) FILTER (WHERE c.status = 'sending')::int AS sending,
             COUNT(*) FILTER (WHERE c.status = 'skipped' AND c.created_at > NOW() - INTERVAL '24 hours')::int AS skipped_24h
        FROM mail_personal_copies c
    `))[0] || {};
    o.copies = { sent24h: num(c.sent_24h), failed7d: num(c.failed_7d), retrying: num(c.retrying), sending: num(c.sending), skipped24h: num(c.skipped_24h) };
    const w = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM (
        SELECT 1
          FROM mail_personal_destinations d
          JOIN mail_box b ON b.user_id = d.user_id
         WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL
           AND d.enabled_at IS NOT NULL
           AND b.folder IN ('inbox', 'archive')
           AND b.created_at >= d.enabled_at
           AND b.created_at > NOW() - (${COPY_WINDOW_DAYS}::int * INTERVAL '1 day')
           AND NOT EXISTS (SELECT 1 FROM mail_personal_copies x WHERE x.user_id = b.user_id AND x.message_id = b.message_id)
         LIMIT 1001) waiting
    `))[0] || {};
    o.waiting = Math.min(1000, num(w.n));
    o.waitingCapped = num(w.n) > 1000;
    const list = rows(await db.execute(sql`
      SELECT u.name, d.address, d.enabled, d.verified_at, d.closed_at, d.mode, d.pending_address,
             (SELECT MAX(x.sent_at) FROM mail_personal_copies x WHERE x.user_id = d.user_id) AS last_sent_at,
             (SELECT COUNT(*)::int FROM mail_personal_copies x WHERE x.user_id = d.user_id AND x.status = 'failed') AS failed
        FROM mail_personal_destinations d
        JOIN users u ON u.id = d.user_id
       WHERE d.address IS NOT NULL OR d.pending_address IS NOT NULL
       ORDER BY lower(u.name) ASC
       LIMIT 500
    `));
    o.list = list.map((r: any) => ({
      name: String(r.name || 'Unnamed'),
      // The confirmed address, or the one waiting for its code; either way, mostly hidden.
      address: maskAddress(r.address || r.pending_address || ''),
      state: destinationState({
        address: r.address ? String(r.address) : null,
        verifiedAt: r.verified_at,
        enabled: r.enabled === true,
        pendingAddress: r.pending_address ? String(r.pending_address) : null,
        closedAt: r.closed_at,
      }),
      mode: isCopyMode(r.mode) ? r.mode : 'full',
      verifiedAt: iso(r.verified_at),
      lastSentAt: iso(r.last_sent_at),
      failed: num(r.failed),
    }));
  } catch (e) {
    if (isNotSetUp(e)) return EMPTY_OVERVIEW('not-set-up', null);
    logFail('readCopyOverview', e);
    return { ...o, readiness: 'unknown', askReadiness: 'unknown', error: reasonOf(e) };
  }
  // Who said they have no personal address, in its own read: the column came later, and without it the rest of
  // this page is still right. Someone waiting for a code is counted there and not here.
  try {
    o.people.none = num(rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM mail_personal_destinations d
       WHERE d.none_declared_at IS NOT NULL AND d.address IS NULL AND d.pending_address IS NULL
    `))[0]?.n);
  } catch (e) {
    o.people.none = null;
    if (sqlStateOf(e) === '42703') o.askReadiness = 'not-set-up';
    else { logFail('readCopyOverview none', e); o.askReadiness = 'unknown'; }
  }
  // What copies for everyone would cost, and what else the account sends. A failed read leaves them unknown.
  try {
    o.arrivals24h = num(rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM (
        SELECT 1
          FROM mail_box b
          JOIN users u ON u.id = b.user_id AND u.is_active = true
          JOIN mail_messages m ON m.id = b.message_id
         WHERE b.folder IN ('inbox', 'archive') AND b.created_at > NOW() - INTERVAL '24 hours'
           AND (m.from_user_id IS NULL OR m.from_user_id <> b.user_id)
         LIMIT 100001) arrivals
    `))[0]?.n);
  } catch (e) {
    logFail('readCopyOverview arrivals', e);
  }
  try {
    o.siteSends24h = num(rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM email_logs l WHERE l.created_at > NOW() - INTERVAL '24 hours' AND l.status = 'sent'
    `))[0]?.n);
  } catch (e) {
    logFail('readCopyOverview site sends', e);
  }
  return o;
}

export interface CopyLogLine {
  id: string;
  at: string | null;
  person: string;
  kind: string | null;
  status: string;
  reason: string | null;
  attempts: number;
  sentAt: string | null;
  nextAttemptAt: string | null;
  error: string | null;
}

export const COPY_LOG_PAGE_SIZE = 100;

/** The record of copies, newest first, one page at a time. Never a subject, a body, or an address. */
export async function readCopyLog(beforeRaw: string | null): Promise<{ lines: CopyLogLine[]; older: string | null; error: string | null }> {
  const cursor = beforeRaw ? decodeCursor(beforeRaw) : null;
  const where = !cursor
    ? sql`TRUE`
    : cursor.id
      ? sql`(c.created_at, c.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
      : sql`c.created_at < ${cursor.at}::timestamptz`;
  try {
    const found = rows(await db.execute(sql`
      SELECT c.id, c.created_at, to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_key,
             u.name AS person, c.kind, c.status, c.reason, c.attempts, c.sent_at, c.next_attempt_at, c.error
        FROM mail_personal_copies c
        JOIN users u ON u.id = c.user_id
       WHERE ${where}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ${COPY_LOG_PAGE_SIZE + 1}::int
    `));
    const page = found.slice(0, COPY_LOG_PAGE_SIZE);
    const last = page[page.length - 1];
    const older = found.length > COPY_LOG_PAGE_SIZE && last ? encodeCursor(String(last.at_key), String(last.id)) : null;
    return {
      lines: page.map((r: any) => ({
        id: String(r.id),
        at: iso(r.created_at),
        person: String(r.person || 'Unnamed'),
        kind: r.kind ? String(r.kind) : null,
        status: String(r.status || ''),
        reason: r.reason ? String(r.reason) : null,
        attempts: num(r.attempts),
        sentAt: iso(r.sent_at),
        nextAttemptAt: iso(r.next_attempt_at),
        error: r.error ? String(r.error) : null,
      })),
      older,
      error: null,
    };
  } catch (e) {
    if (isNotSetUp(e)) return { lines: [], older: null, error: null };
    logFail('readCopyLog', e);
    return { lines: [], older: null, error: reasonOf(e) };
  }
}

/** Save the owner's settings. The audit line is written first; when it cannot be, nothing is changed. */
export async function saveCopySettings(p: { actorId: string; dailyCap: unknown; outsideMode: unknown }): Promise<Outcome> {
  const cap = parseDailyCap(p.dailyCap);
  if (!cap.ok) return { ok: false, problem: cap.problem };
  if (!isOutsideMode(p.outsideMode)) return { ok: false, problem: 'Choose whether mail from outside goes as a whole copy or as a notice.' };
  const a = await logAudit({
    userId: p.actorId || null, action: 'mail.copies.settings', entity: 'mail_personal_copies', entityId: 'settings',
    diff: { dailyCap: cap.cap, outsideMode: p.outsideMode },
  });
  if (!a.ok) return { ok: false, problem: 'The change could not be written to the audit log, so nothing was changed.' };
  try {
    await db.execute(sql`
      INSERT INTO mail_personal_copy_settings AS s (id, daily_cap, outside_mode, updated_at, updated_by)
      VALUES (1, ${cap.cap}::int, ${p.outsideMode}, NOW(), ${p.actorId || null}::uuid)
      ON CONFLICT (id) DO UPDATE SET
        daily_cap = EXCLUDED.daily_cap,
        outside_mode = EXCLUDED.outside_mode,
        updated_at = NOW(),
        updated_by = EXCLUDED.updated_by
    `);
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, problem: NOT_SET_UP_PROBLEM };
    logFail('saveCopySettings', e);
    return { ok: false, problem: WRITE_PROBLEM };
  }
  return {
    ok: true,
    note: (cap.cap === 0
      ? 'Saved: the daily number is 0, so no copies are sent to anyone until it is raised. Mail from outside will go '
      : 'Saved: at most ' + cap.cap + (cap.cap === 1 ? ' copy' : ' copies') + ' in any 24 hours, and mail from outside goes ')
      + (p.outsideMode === 'full' ? 'as a whole copy.' : 'as a notice.'),
  };
}

/** Whether the switch is on, off, or could not be read, for a page that says so. */
export async function copiesSwitchState(): Promise<boolean | null> {
  return featureSwitchState('mailPersonalCopies');
}

/** Whether people are asked for a personal address at sign-in (src/lib/mail-address-ask.ts): on, off, or unknown. */
export async function askSwitchState(): Promise<boolean | null> {
  return featureSwitchState('mailPersonalAddressAsk');
}

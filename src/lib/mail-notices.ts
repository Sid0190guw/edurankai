// src/lib/mail-notices.ts — EACH PERSON'S EDURANKAI NOTICES AT THEIR PERSONAL ADDRESS: THE ENGINE.
//
// The owner, 2026-12-31 (docs/enterprise-os/PERSONAL_MAILBOX_SPECIFICATION.md, PM-3): every official notice should
// reach the person's personal mailbox as well as their EduRankAI account. The rules are in
// src/lib/mail-notices-rule.ts and the record in src/lib/mail-notices-schema.ts.
//
// PART OF THE COPIES RUN. runCopies() (src/lib/mail-copies.ts) holds the one lease and sends the copies of mail that
// are due; then, while the switch mailPersonalNotices reads on, it sends the notices that are due (sendDueNotices),
// in the same time budget, run limit and daily number, before it looks for more of either. Mail goes first.
// Notices may use at most half the daily number in any 24 hours, and NOTICE_PER_PERSON_DAILY_CAP of one person's
// PER_PERSON_DAILY_CAP, so a day of notices never leaves anyone's mail waiting.
//
// WHAT IS DUE. Worked out from the notices themselves, as copies are from the mailboxes: every notice that reached
// the account of a person whose copies are on, after the later of the moment their copies were turned on and
// notices_from (when the switch was first found on), in the last NOTICE_WINDOW_HOURS, with no record yet, and not of
// a kind that is never sent. Claiming one is inserting its record, unique per notice, so two runs never send the
// same notice. A failed send is tried again after 5, 15, 60 and 240 minutes, then shown as not sent, as a copy is.
// Only a person whose mailbox is open to them at the moment of sending receives one, asked of the gate the copies
// ask; a closed mailbox closes their copies, and with them their notices.
//
// NEVER KEPT: a notice's title or text, and the personal address. Each is read at the moment of sending, and the
// record says only when, which form, what became of it, and what the mail server answered with every address
// taken out.
//
// Declared before every function that uses them: `const` is not hoisted.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { MAIL_DOMAIN } from '@/lib/mail';
import { sendExternal } from '@/lib/mail-transport';
import { outboundFrom } from '@/lib/mail-policy';
import { featureSwitchState } from '@/lib/feature-flags';
import { publicUrl } from '@/lib/public-origin';
import { textIn, uuidIn } from '@/lib/pg-array';
import { reasonOf, sqlStateOf } from '@/lib/mail-inbound-clean';
import { decodeCursor, encodeCursor } from '@/lib/mail-log-rule';
import {
  COPIES_PAGE, COPY_LEASE_MINUTES, COPY_MAX_ATTEMPTS, CUT_OFF_ERROR, PER_PERSON_DAILY_CAP, RUN_MAX_CLAIMS,
  RUN_MAX_COPIES, STOP_AFTER_FAILURES,
  afterFailure, isCopyMode, keptError,
} from '@/lib/mail-copies-rule';
import {
  NEVER_SENT_TYPES, NOTICE_PER_PERSON_DAILY_CAP, NOTICE_WINDOW_HOURS, NOTIFICATIONS_PAGE,
  buildNotice, decideNotice, noticeTarget,
  type NoticeForm, type NoticeSkipReason,
} from '@/lib/mail-notices-rule';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const NOT_SET_UP_STATES = ['42P01', '42703'];
const isNotSetUp = (e: unknown): boolean => NOT_SET_UP_STATES.indexOf(sqlStateOf(e) || '') >= 0;
const logFail = (where: string, e: unknown): void => {
  console.error('[mail-notices] ' + where + ':', sqlStateOf(e) || '', reasonOf(e));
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

// =================================================================================================
// WHAT A RUN SHARES WITH THE COPIES
// =================================================================================================

export type Gate = 'open' | 'closed' | 'suspended' | 'unknown';

/** What the gate is asked with, and the person's EduRankAI address is worked out from. */
export interface PersonFacts {
  user_id: string;
  user_email: string | null;
  user_role: string | null;
  user_active: boolean | null;
  user_department: string | null;
  user_handle: string | null;
  user_mailbox: string | null;
}

export interface RunTally {
  sent: number;
  skipped: number;
  /** Failed and to be tried again. */
  retrying: number;
  /** Failed for the last time. */
  failed: number;
  /** Left for a later run: a number was reached, or whether the mailbox is open could not be read. */
  deferred: number;
}

/** Why a pass over what is due stopped before the end of it. Null: nothing more was due. */
export type PassStop = null | 'time' | 'run-limit' | 'daily-number' | 'failures' | 'failed';

export interface NoticeTally extends RunTally {
  /** Whether this run looked for notices. */
  ran: boolean;
  /** Why it did not, when it did not: the run stopped first ('not-reached'), or the notices could not start. */
  why: null | 'switch-off' | 'switch-unreadable' | 'not-set-up' | 'not-reached' | 'failed';
  /**
   * Why the notices stopped with some still due, when they did: their share of the daily number ('notice-share',
   * and the mail goes on), or what stopped the whole run.
   */
  stopped: PassStop | 'notice-share';
  /** The database's reason, when the notices could not start. */
  error: string | null;
}

export function noticeTallyOf(why: NoticeTally['why']): NoticeTally {
  return { ran: false, why, stopped: null, sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null };
}

/** What one run shares between its copies and its notices. Made by sendDueCopies() in src/lib/mail-copies.ts. */
export interface SharedRun {
  started: number;
  clock: () => number;
  budgetMs: number;
  /** The company's sending address. */
  sender: string;
  /** What the owner's daily number still allows, copies and notices together. */
  room: number;
  /** What notices may still use of it. */
  noticeRoom: number;
  /** Sent to each person in the last 24 hours, copies and notices together. */
  sentTo: Map<string, number>;
  /** Notices sent to each person in the last 24 hours. */
  noticesTo: Map<string, number>;
  /** Left out for the rest of the run: their number is reached, their gate could not be read, or their mailbox closed. */
  skipPeople: Set<string>;
  gates: Map<string, Gate>;
  /** Sends tried in this run, copies and notices together. */
  attempted: number;
  claims: number;
  failuresInARow: number;
  /** Notices already looked at in this run. */
  noticesSeen: Set<string>;
  gate: (p: PersonFacts) => Promise<Gate>;
  close: (userId: string) => Promise<void>;
  mailboxOf: (p: PersonFacts) => string;
}

/** The notices sent to each person in the last 24 hours. Not set up: none, since none can have been sent. */
export async function noticeSentCounts(): Promise<
  { ok: true; total: number; perPerson: Map<string, number> } | { ok: false; notSetUp: boolean; error: string | null }
> {
  try {
    const perPerson = new Map<string, number>();
    let total = 0;
    for (const r of rows(await db.execute(sql`
      SELECT c.user_id, COUNT(*)::int AS n FROM mail_personal_notices c
       WHERE c.sent_at > NOW() - INTERVAL '24 hours'
       GROUP BY c.user_id
    `))) {
      perPerson.set(String(r.user_id), num(r.n));
      total += num(r.n);
    }
    return { ok: true, total, perPerson };
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, notSetUp: true, error: null };
    logFail('counts', e);
    return { ok: false, notSetUp: false, error: reasonOf(e) };
  }
}

/**
 * Begin the notices of one run, in one statement: from when notices go, set the first time the switch is found on;
 * and what was waiting to be tried again given up on, when it came from before that moment, its notice was deleted,
 * or the person's copies have stopped, closed or restarted since (the look would never find it again, and it would
 * stay "trying again" for ever). Not set up while the record or its settings column is not there yet.
 */
export async function startNotices(): Promise<{ ok: true } | { ok: false; notSetUp: boolean; error: string | null }> {
  let r: any;
  try {
    r = rows(await db.execute(sql`
      WITH s AS (
        UPDATE mail_personal_copy_settings SET notices_from = COALESCE(notices_from, NOW())
         WHERE id = 1
        RETURNING notices_from
      ), given_up AS (
        UPDATE mail_personal_notices x
           SET status = 'skipped',
               reason = CASE
                 WHEN x.created_at < s.notices_from THEN 'switched-off'
                 WHEN NOT EXISTS (SELECT 1 FROM notifications n WHERE n.id = x.notification_id) THEN 'gone'
                 WHEN EXISTS (SELECT 1 FROM mail_personal_destinations d WHERE d.user_id = x.user_id AND d.closed_at IS NOT NULL) THEN 'mailbox-closed'
                 ELSE 'turned-off' END,
               claimed_at = NULL, next_attempt_at = NULL
          FROM s
         WHERE (x.status = 'retry'
             OR (x.status = 'sending' AND x.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
           AND (x.created_at < s.notices_from
             OR NOT EXISTS (SELECT 1 FROM notifications n WHERE n.id = x.notification_id)
             OR NOT EXISTS (SELECT 1 FROM mail_personal_destinations d
                             WHERE d.user_id = x.user_id AND d.enabled = true AND d.address IS NOT NULL
                               AND d.verified_at IS NOT NULL AND d.closed_at IS NULL AND d.enabled_at IS NOT NULL
                               AND x.created_at >= d.enabled_at))
        RETURNING x.id
      )
      SELECT (SELECT COUNT(*)::int FROM s) AS settings, (SELECT COUNT(*)::int FROM given_up) AS given_up
    `))[0];
  } catch (e) {
    if (isNotSetUp(e)) return { ok: false, notSetUp: true, error: null };
    logFail('start', e);
    return { ok: false, notSetUp: false, error: reasonOf(e) };
  }
  // The settings row is made by the run's lease, before this; without it there is no moment to send from.
  if (!r || num(r.settings) < 1) {
    console.error('[mail-notices] start: the copies settings row is missing, so no notice is sent in this run');
    return { ok: false, notSetUp: false, error: 'the copies settings row is missing' };
  }
  return { ok: true };
}

/**
 * The switch found off: from when notices go is forgotten, so turning it on again sends nothing from before, and what
 * was waiting to be tried again is given up on. Only the first run after it went off changes anything.
 */
export async function noticesSwitchedOff(): Promise<void> {
  try {
    await db.execute(sql`
      WITH s AS (
        UPDATE mail_personal_copy_settings SET notices_from = NULL
         WHERE id = 1 AND notices_from IS NOT NULL
        RETURNING id
      )
      UPDATE mail_personal_notices x
         SET status = 'skipped', reason = 'switched-off', claimed_at = NULL, next_attempt_at = NULL
       WHERE EXISTS (SELECT 1 FROM s)
         AND (x.status = 'retry'
           OR (x.status = 'sending' AND x.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
    `);
  } catch (e) {
    if (!isNotSetUp(e)) logFail('switched off', e);
  }
}

// =================================================================================================
// SENDING
// =================================================================================================

/** One notice due: the record (or the notice not sent yet), the person, and the notice itself. */
interface NoticeItem extends PersonFacts {
  notice_id: string | null;
  notice_status: string | null;
  notification_id: string;
  attempts: number;
  address: string;
  mode: string;
  title: string | null;
  body: string | null;
  type: string | null;
  action_url: string | null;
  notified_at: unknown;
}

/**
 * What is due, oldest first: notices to try again, notices a cut-off run left claimed, and notices not sent yet.
 * People in `skipPeople` are left out. The kinds never sent reach the statement as a parameter, so it never returns
 * them and no record is made of them.
 */
async function dueNotices(limit: number, skipPeople: readonly string[]): Promise<NoticeItem[]> {
  return rows(await db.execute(sql`
    WITH notice_dest AS (
      SELECT d.user_id, d.address, d.mode, GREATEST(d.enabled_at, s.notices_from) AS since
        FROM mail_personal_destinations d
        JOIN mail_personal_copy_settings s ON s.id = 1 AND s.notices_from IS NOT NULL
       WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL
         AND d.enabled_at IS NOT NULL
         AND d.user_id NOT IN ${uuidIn(skipPeople)}
    ),
    due_old AS (
      SELECT c.id AS notice_id, c.status AS notice_status, c.user_id, c.notification_id, c.attempts, c.created_at AS queued_at
        FROM mail_personal_notices c
        JOIN notice_dest ON notice_dest.user_id = c.user_id
       WHERE ((c.status = 'retry' AND c.next_attempt_at <= NOW())
           OR (c.status = 'sending' AND c.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
         AND c.created_at >= notice_dest.since
       ORDER BY c.created_at ASC
       LIMIT ${limit}::int
    ),
    due_new AS (
      SELECT NULL::uuid AS notice_id, NULL::text AS notice_status, n.user_id, n.id AS notification_id, 0 AS attempts, n.created_at AS queued_at
        FROM notice_dest
        JOIN notifications n ON n.user_id = notice_dest.user_id
       WHERE n.created_at >= notice_dest.since
         AND n.created_at > NOW() - (${NOTICE_WINDOW_HOURS}::int * INTERVAL '1 hour')
         AND lower(coalesce(n.type, '')) NOT IN ${textIn(NEVER_SENT_TYPES)}
         AND NOT EXISTS (SELECT 1 FROM mail_personal_notices c WHERE c.notification_id = n.id)
       ORDER BY n.created_at ASC
       LIMIT ${limit}::int
    )
    SELECT w.notice_id, w.notice_status, w.user_id, w.notification_id, w.attempts,
           notice_dest.address, notice_dest.mode,
           u.email AS user_email, u.role AS user_role, u.is_active AS user_active,
           u.assigned_department_id AS user_department, u.internal_handle AS user_handle, u.mailbox_address AS user_mailbox,
           n.title, n.body, n.type, n.action_url, n.created_at AS notified_at
      FROM (SELECT * FROM due_old UNION ALL SELECT * FROM due_new) w
      JOIN notice_dest ON notice_dest.user_id = w.user_id
      JOIN users u ON u.id = w.user_id
      JOIN notifications n ON n.id = w.notification_id
     ORDER BY w.queued_at ASC
     LIMIT ${limit}::int
  `)) as NoticeItem[];
}

/** Claim a notice not sent yet. Null when another run claimed it first. */
async function claimNotice(it: NoticeItem): Promise<{ id: string; attempts: number } | null> {
  const r = rows(await db.execute(sql`
    INSERT INTO mail_personal_notices (user_id, notification_id, status, attempts, claimed_at)
    VALUES (${it.user_id}::uuid, ${it.notification_id}::uuid, 'sending', 0, NOW())
    ON CONFLICT (notification_id) DO NOTHING
    RETURNING id, attempts
  `))[0];
  return r ? { id: String(r.id), attempts: num(r.attempts) } : null;
}

/**
 * Claim a notice due again. Null when another run claimed it first or it is no longer due. One a cut-off run left
 * claimed has that try counted now, as a copy does, so a run that keeps dying cannot retry it forever.
 */
async function reclaimNotice(id: string): Promise<{ id: string; attempts: number } | null> {
  const r = rows(await db.execute(sql`
    UPDATE mail_personal_notices AS c
       SET status = 'sending', claimed_at = NOW(),
           attempts = CASE WHEN c.status = 'sending' THEN c.attempts + 1 ELSE c.attempts END,
           error = CASE WHEN c.status = 'sending' THEN ${CUT_OFF_ERROR} ELSE c.error END
     WHERE c.id = ${id}::uuid
       AND ((c.status = 'retry' AND c.next_attempt_at <= NOW())
         OR (c.status = 'sending' AND c.claimed_at < NOW() - (${COPY_LEASE_MINUTES}::int * INTERVAL '1 minute')))
    RETURNING c.id, c.attempts
  `))[0];
  return r ? { id: String(r.id), attempts: num(r.attempts) } : null;
}

async function markNoticeSkipped(id: string, reason: NoticeSkipReason): Promise<void> {
  await db.execute(sql`
    UPDATE mail_personal_notices SET status = 'skipped', reason = ${reason}, claimed_at = NULL, next_attempt_at = NULL
     WHERE id = ${id}::uuid AND status = 'sending'
  `);
}

async function markNoticeSent(id: string, form: NoticeForm): Promise<void> {
  await db.execute(sql`
    UPDATE mail_personal_notices
       SET status = 'sent', kind = ${form}, attempts = attempts + 1, sent_at = NOW(), error = NULL,
           claimed_at = NULL, next_attempt_at = NULL
     WHERE id = ${id}::uuid AND status = 'sending'
  `);
}

async function markNoticeFailed(id: string, form: NoticeForm | null, next: ReturnType<typeof afterFailure>, error: string, countTry: boolean): Promise<void> {
  const when = next.status === 'retry' ? sql`NOW() + (${next.delayMinutes}::int * INTERVAL '1 minute')` : sql`NULL`;
  await db.execute(sql`
    UPDATE mail_personal_notices
       SET status = ${next.status}, kind = COALESCE(${form}, kind), attempts = attempts + ${countTry ? 1 : 0}::int,
           error = ${error}, claimed_at = NULL, next_attempt_at = ${when}
     WHERE id = ${id}::uuid AND status = 'sending'
  `);
}

/**
 * Send the notices that are due, with what the run has left. Called only by sendDueCopies() (src/lib/mail-copies.ts),
 * which holds the lease, has read the numbers and has begun the notices of this run (startNotices). Every send goes
 * through the company's mail server (sendExternal), to the personal address alone: the headers name the person's
 * EduRankAI address, and the envelope names nothing but the personal one. `total` is the run's tally and `mine` the
 * notices' own, and each send is counted in both.
 */
export async function sendDueNotices(run: SharedRun, total: RunTally, mine: RunTally): Promise<{ stopped: PassStop | 'notice-share'; error: string | null }> {
  const count = (k: keyof RunTally): void => { total[k]++; mine[k]++; };
  // Left out of the notices: whoever is left out of the run, and whoever has had their notices for the day.
  const leftOut = new Set<string>(run.skipPeople);
  for (const [uid, n] of run.noticesTo) if (n >= NOTICE_PER_PERSON_DAILY_CAP) leftOut.add(uid);
  for (;;) {
    // Their share of the daily number used: the notices wait, and the mail does not.
    if (run.noticeRoom <= 0) return { stopped: 'notice-share', error: null };
    let items: NoticeItem[];
    try {
      items = (await dueNotices(RUN_MAX_COPIES, Array.from(leftOut)))
        .filter((i) => !run.noticesSeen.has(String(i.notification_id)));
    } catch (e) {
      logFail('due', e);
      return { stopped: 'failed', error: reasonOf(e) };
    }
    if (!items.length) return { stopped: null, error: null };

    for (const it of items) {
      run.noticesSeen.add(String(it.notification_id));
      const uid = String(it.user_id);
      if (leftOut.has(uid) || run.skipPeople.has(uid)) { count('deferred'); continue; }
      if (run.clock() - run.started >= run.budgetMs) return { stopped: 'time', error: null };
      if (run.attempted >= RUN_MAX_COPIES || run.claims >= RUN_MAX_CLAIMS) return { stopped: 'run-limit', error: null };
      if (run.room <= 0) return { stopped: 'daily-number', error: null };
      if (run.noticeRoom <= 0) return { stopped: 'notice-share', error: null };
      if ((run.sentTo.get(uid) || 0) >= PER_PERSON_DAILY_CAP || (run.noticesTo.get(uid) || 0) >= NOTICE_PER_PERSON_DAILY_CAP) {
        leftOut.add(uid);
        count('deferred');
        continue;
      }
      if (!run.gates.has(uid)) run.gates.set(uid, await run.gate(it));
      const gate = run.gates.get(uid) as Gate;
      if (gate === 'unknown') { run.skipPeople.add(uid); leftOut.add(uid); count('deferred'); continue; }

      try {
        const claim = it.notice_id ? await reclaimNotice(String(it.notice_id)) : await claimNotice(it);
        if (!claim) continue;
        run.claims++;
        if (gate === 'closed') {
          await markNoticeSkipped(claim.id, 'mailbox-closed');
          await run.close(uid);
          run.skipPeople.add(uid);
          leftOut.add(uid);
          count('skipped');
          continue;
        }
        if (gate === 'suspended') { await markNoticeSkipped(claim.id, 'mailbox-suspended'); count('skipped'); continue; }
        if (it.notice_status === 'sending' && claim.attempts >= COPY_MAX_ATTEMPTS) {
          // Cut off COPY_MAX_ATTEMPTS times. Not tried again, and not claimed as delivered.
          await markNoticeFailed(claim.id, null, { status: 'failed' }, CUT_OFF_ERROR, false);
          count('failed');
          continue;
        }
        const decision = decideNotice({ type: it.type, actionUrl: it.action_url }, { mode: isCopyMode(it.mode) ? it.mode : 'full' });
        if (!decision.send) { await markNoticeSkipped(claim.id, decision.reason); count('skipped'); continue; }

        const mailbox = run.mailboxOf(it);
        const msg = buildNotice(decision.form, {
          noticeId: claim.id,
          domain: MAIL_DOMAIN,
          mailbox,
          title: it.title,
          body: it.body,
          type: it.type,
          actionLink: publicUrl(noticeTarget(it.action_url)),
          notificationsLink: publicUrl(NOTIFICATIONS_PAGE),
          settingsLink: publicUrl(COPIES_PAGE),
          postedAt: it.notified_at,
          why: decision.why,
        });
        run.attempted++;
        const res = await sendExternal({
          from: outboundFrom('', msg.fromName, run.sender),
          // The headers name the EduRankAI address (the personal one only for a person who has none on record); the
          // envelope is the personal address and nothing else. A reply goes back to the person, and nobody else.
          to: mailbox || it.address,
          envelopeTo: [it.address],
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          replyTo: msg.replyTo || it.address,
          messageId: msg.messageId,
          headers: msg.headers,
          logToDb: false,
        });
        if (res.ok) {
          await markNoticeSent(claim.id, decision.form);
          count('sent');
          run.room--;
          run.noticeRoom--;
          run.sentTo.set(uid, (run.sentTo.get(uid) || 0) + 1);
          run.noticesTo.set(uid, (run.noticesTo.get(uid) || 0) + 1);
          run.failuresInARow = 0;
        } else {
          const next = afterFailure(claim.attempts + 1);
          await markNoticeFailed(claim.id, decision.form, next, keptError(res.error), true);
          count(next.status === 'failed' ? 'failed' : 'retrying');
          run.failuresInARow++;
          if (res.provider === 'none' || run.failuresInARow >= STOP_AFTER_FAILURES) return { stopped: 'failures', error: null };
        }
      } catch (e) {
        // The database, not the mail server. A notice left claimed is tried again after COPY_LEASE_MINUTES.
        logFail('item', e);
        return { stopped: 'failed', error: reasonOf(e) };
      }
    }
  }
}

// =================================================================================================
// THE PAGES
// =================================================================================================

export type NoticeReadiness = 'ready' | 'not-set-up' | 'unknown';

/** Whether the switch (NOTICES_SWITCH) is on, off, or could not be read, for a page that says so. */
export async function noticesSwitchState(): Promise<boolean | null> {
  return featureSwitchState('mailPersonalNotices');
}

export interface MyNoticeLine {
  at: string | null;
  sentAt: string | null;
  status: string;
  kind: string | null;
  reason: string | null;
  attempts: number;
  nextAttemptAt: string | null;
}

export interface MyNotices {
  readiness: NoticeReadiness;
  error: string | null;
  recent: MyNoticeLine[];
}

/** This person's last ten notices sent, or decided not to be: when, and what became of them. Never what they said. */
export async function readMyNotices(userId: string): Promise<MyNotices> {
  try {
    const recent = rows(await db.execute(sql`
      SELECT c.created_at, c.sent_at, c.status, c.kind, c.reason, c.attempts, c.next_attempt_at
        FROM mail_personal_notices c
       WHERE c.user_id = ${userId}::uuid
       ORDER BY c.created_at DESC
       LIMIT 10
    `));
    return {
      readiness: 'ready',
      error: null,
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
    if (isNotSetUp(e)) return { readiness: 'not-set-up', error: null, recent: [] };
    logFail('readMyNotices', e);
    return { readiness: 'unknown', error: reasonOf(e), recent: [] };
  }
}

export interface NoticeOverview {
  readiness: NoticeReadiness;
  error: string | null;
  /** From when notices go; null until a run has found the switch on. */
  from: string | null;
  counts: { sent24h: number; failed7d: number; retrying: number; sending: number; skipped24h: number };
  /** Notices waiting to be sent or passed over now; at most 1,000 are counted. */
  waiting: number;
  waitingCapped: boolean;
  /**
   * Notices that reached people whose copies are on in the last 24 hours, of the kinds that are sent: what notices
   * cost in a day, switch or no switch. Null when it could not be read.
   */
  would24h: number | null;
}

const EMPTY_NOTICE_OVERVIEW = (readiness: NoticeReadiness, error: string | null): NoticeOverview => ({
  readiness, error, from: null,
  counts: { sent24h: 0, failed7d: 0, retrying: 0, sending: 0, skipped24h: 0 },
  waiting: 0, waitingCapped: false, would24h: null,
});

/** The owner's counts: from when, what went, what failed, and what is waiting. Never who received what kind. */
export async function readNoticeOverview(): Promise<NoticeOverview> {
  const o = EMPTY_NOTICE_OVERVIEW('ready', null);
  // One after another, not at once: each is small, and the page must not hold several connections.
  try {
    const s = rows(await db.execute(sql`SELECT s.notices_from FROM mail_personal_copy_settings s WHERE s.id = 1`))[0];
    o.from = s ? iso(s.notices_from) : null;
    const c = rows(await db.execute(sql`
      SELECT COUNT(*) FILTER (WHERE c.sent_at > NOW() - INTERVAL '24 hours')::int AS sent_24h,
             COUNT(*) FILTER (WHERE c.status = 'failed' AND c.created_at > NOW() - INTERVAL '7 days')::int AS failed_7d,
             COUNT(*) FILTER (WHERE c.status = 'retry')::int AS retrying,
             COUNT(*) FILTER (WHERE c.status = 'sending')::int AS sending,
             COUNT(*) FILTER (WHERE c.status = 'skipped' AND c.created_at > NOW() - INTERVAL '24 hours')::int AS skipped_24h
        FROM mail_personal_notices c
    `))[0] || {};
    o.counts = { sent24h: num(c.sent_24h), failed7d: num(c.failed_7d), retrying: num(c.retrying), sending: num(c.sending), skipped24h: num(c.skipped_24h) };
    const w = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM (
        SELECT 1
          FROM mail_personal_destinations d
          JOIN mail_personal_copy_settings s ON s.id = 1 AND s.notices_from IS NOT NULL
          JOIN notifications n ON n.user_id = d.user_id
         WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL
           AND d.enabled_at IS NOT NULL
           AND n.created_at >= GREATEST(d.enabled_at, s.notices_from)
           AND n.created_at > NOW() - (${NOTICE_WINDOW_HOURS}::int * INTERVAL '1 hour')
           AND lower(coalesce(n.type, '')) NOT IN ${textIn(NEVER_SENT_TYPES)}
           AND NOT EXISTS (SELECT 1 FROM mail_personal_notices x WHERE x.notification_id = n.id)
         LIMIT 1001) waiting
    `))[0] || {};
    o.waiting = Math.min(1000, num(w.n));
    o.waitingCapped = num(w.n) > 1000;
  } catch (e) {
    if (isNotSetUp(e)) return EMPTY_NOTICE_OVERVIEW('not-set-up', null);
    logFail('readNoticeOverview', e);
    return { ...o, readiness: 'unknown', error: reasonOf(e) };
  }
  // What a day of notices costs. A failed read leaves it unknown; the counts above still stand.
  try {
    o.would24h = num(rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM (
        SELECT 1
          FROM mail_personal_destinations d
          JOIN notifications n ON n.user_id = d.user_id
         WHERE d.enabled = true AND d.address IS NOT NULL AND d.verified_at IS NOT NULL AND d.closed_at IS NULL
           AND d.enabled_at IS NOT NULL
           AND n.created_at > NOW() - INTERVAL '24 hours'
           AND lower(coalesce(n.type, '')) NOT IN ${textIn(NEVER_SENT_TYPES)}
         LIMIT 100001) arrivals
    `))[0]?.n);
  } catch (e) {
    logFail('readNoticeOverview would', e);
  }
  return o;
}

/**
 * One line of the owner's record of notices. No form: which people were sent only that something was waiting, and
 * when, would say when each was sent a notice of a confidential kind, such as one about their health or their pay.
 */
export interface NoticeLogLine {
  id: string;
  at: string | null;
  person: string;
  status: string;
  reason: string | null;
  attempts: number;
  sentAt: string | null;
  nextAttemptAt: string | null;
  error: string | null;
}

export const NOTICE_LOG_PAGE_SIZE = 100;

/** The record of notices, newest first, one page at a time. Never a title, a text, a kind, a form or an address. */
export async function readNoticeLog(beforeRaw: string | null): Promise<{ lines: NoticeLogLine[]; older: string | null; error: string | null }> {
  const cursor = beforeRaw ? decodeCursor(beforeRaw) : null;
  const where = !cursor
    ? sql`TRUE`
    : cursor.id
      ? sql`(c.created_at, c.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
      : sql`c.created_at < ${cursor.at}::timestamptz`;
  try {
    const found = rows(await db.execute(sql`
      SELECT c.id, c.created_at, to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_key,
             u.name AS person, c.status, c.reason, c.attempts, c.sent_at, c.next_attempt_at, c.error
        FROM mail_personal_notices c
        JOIN users u ON u.id = c.user_id
       WHERE ${where}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ${NOTICE_LOG_PAGE_SIZE + 1}::int
    `));
    const page = found.slice(0, NOTICE_LOG_PAGE_SIZE);
    const last = page[page.length - 1];
    const older = found.length > NOTICE_LOG_PAGE_SIZE && last ? encodeCursor(String(last.at_key), String(last.id)) : null;
    return {
      lines: page.map((r: any) => ({
        id: String(r.id),
        at: iso(r.created_at),
        person: String(r.person || 'Unnamed'),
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
    logFail('readNoticeLog', e);
    return { lines: [], older: null, error: reasonOf(e) };
  }
}

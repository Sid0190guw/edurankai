// src/lib/auth/identity-review.ts - somebody cannot sign in, sends their documents, and a person decides.
//
// WHAT WAS WRONG, because it hid behind a polite sentence.
//
// The live table identity_verifications accepts exactly three words in `verdict`: 'verified',
// 'rejected' and 'pending_review' (a CHECK on the column). Every place that queued a request for a
// person wrote 'pending'. Postgres refused the row, the refusal was logged and stepped over, and the
// page answered "Your documents have been securely submitted for manual review". So nobody who sent
// documents to get back into their account was ever in a queue, and both review screens, which also
// searched for 'pending', showed an empty one. The question-set route lost its record a second way:
// it left out `email`, which the table requires.
//
// So there is now one writer, one reader and one decider, and all three use the same list of words:
//   recordIdentity()          writes a row and says whether it was stored. A page may only tell
//                             somebody their documents were received when this returned ok.
//   listIdentityRequests()    the queue.
//   decideIdentityRequest()   a person accepts or refuses. Accepting a request from somebody who is
//                             locked out SENDS THEM THE LINK. Before, an approval set a flag on the
//                             account and the person waiting heard nothing.
//
// WHAT AN ACCEPTANCE IS NOT. It does not sign anybody in and does not set a password. The documents
// and the selfie both came from the person asking, so they cannot prove who owns the account; the
// link goes to the address already on that account, and holding that mailbox is the proof.
//
// WHO MAY DECIDE is not settled here. The page asks permissions.ts; this file never guesses.
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { publicOrigin } from '@/lib/public-origin';
import { causeOf, issueAndMailReset, STAFF_LINK_TTL_MINUTES, type DeliveryOutcome } from '@/lib/auth/recovery';

/** Every word the column accepts. identity-review.test.ts holds the rest of the code to this list. */
export const VERDICTS = ['verified', 'rejected', 'pending_review'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** How a request came in. Only the first kind is somebody who cannot get into their account. */
export const RECOVERY_METHODS = ['id_face'] as const;
export const SELF_UPLOAD = 'self_upload';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cut = (v: unknown, n: number): string | null => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, n) : null;
};

/** A real calendar day. The column is a DATE and refuses 31 February, taking the whole row with it. */
export function realDay(v: unknown): string | null {
  const t = String(v ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === t ? t : null;
}

export interface IdentityRecord {
  userId: string | null;
  email: string;
  verdict: Verdict;
  method: string;
  claimedName?: string | null;
  claimedDob?: string | null;
  idCardType?: string | null;
  idDocUrl?: string | null;
  distance?: number | null;
  faceMatched?: boolean | null;
  reason?: string | null;
  score?: number | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Store one attempt. Returns what happened instead of swallowing it: the caller is about to tell a
 * locked-out person whether their documents arrived, and may only say yes when they did.
 */
export async function recordIdentity(r: IdentityRecord): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  try {
    const row = rowsOf(await db.execute(sql`
      INSERT INTO identity_verifications
        (user_id, email, claimed_name, claimed_dob, id_card_type, id_card_blob_url, face_match_distance,
         face_match_passed, verdict, reject_reason, method, score, metadata, ip_address, user_agent)
      VALUES
        (${r.userId}, ${String(r.email || '').slice(0, 255)}, ${cut(r.claimedName, 200)}, ${realDay(r.claimedDob)},
         ${cut(r.idCardType, 50)}, ${cut(r.idDocUrl, 1000)}, ${r.distance ?? null},
         ${r.faceMatched ?? null}, ${r.verdict}, ${cut(r.reason, 200)}, ${r.method.slice(0, 40)}, ${r.score ?? null},
         ${r.metadata ? JSON.stringify(r.metadata) : null}::jsonb, ${cut(r.ip, 64)}, ${cut(r.userAgent, 500)})
      RETURNING id`))[0];
    if (!row?.id) return { ok: false, reason: 'the database did not confirm the record' };
    return { ok: true, id: String(row.id) };
  } catch (e: any) {
    const reason = causeOf(e);
    console.error('[identity-review] a ' + r.method + ' record was NOT stored -', reason);
    return { ok: false, reason };
  }
}

/** Tell the people who can help that somebody is waiting. Never blocks the person who is waiting. */
export async function announceRequest(): Promise<void> {
  try {
    const { sendPushToAdmins } = await import('@/lib/push');
    // No name and no address: this goes to several people's phones and lock screens.
    await sendPushToAdmins({
      title: 'Somebody cannot sign in',
      body: 'They have sent their ID so that a person can check it. Open Sign-in help to decide.',
      type: 'signin_help_request',
      url: '/admin/hr/sign-in-help',
    });
  } catch (e: any) {
    console.error('[identity-review] nobody was told about a waiting request -', causeOf(e));
  }
}

export interface IdentityRequest {
  id: string;
  verdict: string;
  method: string;
  /** True for somebody who is locked out; false for a signed-in person adding their ID. */
  lockedOut: boolean;
  email: string;
  claimedName: string;
  claimedDob: string | null;
  idCardType: string;
  idNumberEnd: string;
  idDocUrl: string;
  selfie: string;
  distance: number | null;
  note: string;
  createdAt: any;
  decidedBy: string;
  account: null | {
    id: string; name: string; email: string; role: string; isActive: boolean;
    /** The date of birth typed against the one on file: null when there is nothing on file. */
    dobMatches: boolean | null;
  };
}

function parseMeta(v: any): any {
  if (typeof v !== 'string') return v || {};
  try { return JSON.parse(v) || {}; } catch { return {}; }
}

const dayOf = (v: any): string | null => {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
};

export function toRequest(r: any): IdentityRequest {
  const meta = parseMeta(r.metadata);
  const method = String(r.method || 'id_face');
  const claimed = dayOf(r.claimed_dob);
  const onFile = dayOf(r.account_dob) || dayOf(r.application_dob);
  const number = String(meta.idNumber || '').replace(/\s+/g, '');
  return {
    id: String(r.id),
    verdict: String(r.verdict || ''),
    method,
    lockedOut: (RECOVERY_METHODS as readonly string[]).includes(method),
    email: String(r.email || ''),
    claimedName: String(r.claimed_name || ''),
    claimedDob: claimed,
    idCardType: String(r.id_card_type || ''),
    // The last four only. The whole number is on the document the reviewer opens beside this.
    idNumberEnd: number.length > 4 ? number.slice(-4) : '',
    idDocUrl: String(r.id_card_blob_url || meta.idDocUrl || ''),
    selfie: String(meta.selfie || meta.selfieDataUrl || ''),
    distance: r.face_match_distance == null ? null : Number(r.face_match_distance),
    note: String(r.reject_reason || ''),
    createdAt: r.created_at,
    decidedBy: String(meta.decidedBy || ''),
    account: r.account_id ? {
      id: String(r.account_id), name: String(r.account_name || ''), email: String(r.account_email || ''),
      role: String(r.account_role || ''), isActive: r.account_active !== false,
      dobMatches: claimed && onFile ? claimed === onFile : null,
    } : null,
  };
}

/**
 * The people waiting, oldest first: whoever has been locked out longest is dealt with first.
 * `decided: true` returns the recent decisions instead, newest first.
 */
export async function listIdentityRequests(opts: { decided?: boolean; limit?: number } = {}): Promise<{ ok: true; rows: IdentityRequest[] } | { ok: false; reason: string }> {
  const cap = Math.min(200, Math.max(1, Math.floor(opts.limit || 50)));
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT v.id, v.verdict, v.method, v.email, v.claimed_name, v.claimed_dob, v.id_card_type, v.id_card_blob_url,
             v.face_match_distance, v.reject_reason, v.metadata, v.created_at,
             u.id AS account_id, u.name AS account_name, u.email AS account_email, u.role::text AS account_role,
             u.is_active AS account_active, u.dob AS account_dob,
             (SELECT a.dob FROM applications a WHERE a.applicant_user_id = u.id AND a.dob IS NOT NULL
               ORDER BY a.created_at DESC LIMIT 1) AS application_dob
        FROM identity_verifications v
        LEFT JOIN users u ON u.id = v.user_id
       WHERE ${opts.decided
         ? sql`v.verdict IN ('verified', 'rejected') AND v.metadata ? 'decidedBy'`
         : sql`v.verdict = 'pending_review'`}
       ORDER BY ${opts.decided ? sql`v.created_at DESC` : sql`v.created_at ASC`}
       LIMIT ${cap}`));
    return { ok: true, rows: r.map(toRequest) };
  } catch (e: any) {
    const reason = causeOf(e);
    console.error('[identity-review] the queue could not be read -', reason);
    return { ok: false, reason };
  }
}

export interface Reviewer { userId: string | null; name: string }

export type DecisionResult =
  | { ok: true; decision: 'accept' | 'reject'; name: string; email: string; mailed: DeliveryOutcome | 'not-needed' }
  | { ok: false; error: string };

/**
 * Accept or refuse one request. The row is claimed by the UPDATE, so two reviewers pressing at the
 * same moment cannot both decide it, and the account acted on is always the one on the row: an id
 * posted from the browser never names a person.
 */
export async function decideIdentityRequest(o: {
  id: string; decision: 'accept' | 'reject'; reason?: string; by: Reviewer; ip?: string;
}): Promise<DecisionResult> {
  if (!UUID.test(o.id)) return { ok: false, error: 'That request could not be found. Reload the page.' };
  const reason = cut(o.reason, 200);
  if (o.decision === 'reject' && !reason) return { ok: false, error: 'Say why, in a few words. The person is told the reason.' };

  try {
    const row = rowsOf(await db.execute(sql`
      SELECT v.id, v.verdict, v.method, v.email, v.claimed_name, u.id AS account_id, u.name AS account_name,
             u.email AS account_email, u.is_active AS account_active
        FROM identity_verifications v LEFT JOIN users u ON u.id = v.user_id
       WHERE v.id = ${o.id}::uuid LIMIT 1`))[0];
    if (!row) return { ok: false, error: 'That request could not be found. Reload the page.' };
    if (row.verdict !== 'pending_review') return { ok: false, error: 'Somebody has already decided this one. Reload the page to see the current list.' };
    const lockedOut = (RECOVERY_METHODS as readonly string[]).includes(String(row.method || 'id_face'));
    const name = String(row.account_name || row.claimed_name || row.email || 'this person');

    if (o.decision === 'accept') {
      if (!row.account_id) return { ok: false, error: 'No account is linked to this request, so there is nobody to send a link to. Search for the person under Send a sign-in link, or refuse the request.' };
      if (row.account_active === false) return { ok: false, error: 'This account is switched off, so a link would not work. Switch the account back on first, or refuse the request.' };
    }

    const stamp = JSON.stringify({ decidedBy: o.by.name, decidedByUserId: o.by.userId, decidedAt: new Date().toISOString(), decision: o.decision });
    // ONE STATEMENT for an acceptance: the request and the account change together or not at all.
    const claimed = rowsOf(await db.execute(o.decision === 'accept'
      ? sql`WITH claimed AS (
              UPDATE identity_verifications SET verdict = 'verified', metadata = COALESCE(metadata, '{}'::jsonb) || ${stamp}::jsonb
               WHERE id = ${o.id}::uuid AND verdict = 'pending_review' RETURNING user_id)
            UPDATE users SET identity_verified = true, identity_verified_at = now(), photo_verified = true, updated_at = now()
             WHERE id IN (SELECT user_id FROM claimed) RETURNING id`
      : sql`UPDATE identity_verifications SET verdict = 'rejected', reject_reason = ${reason}, metadata = COALESCE(metadata, '{}'::jsonb) || ${stamp}::jsonb
             WHERE id = ${o.id}::uuid AND verdict = 'pending_review' RETURNING id`));
    if (!claimed.length) return { ok: false, error: 'Somebody has already decided this one. Reload the page to see the current list.' };

    // The decision is saved by now, so a mail that fails is reported as exactly that. The reviewer
    // can send the link again from the same page.
    let mailed: DeliveryOutcome | 'not-needed' = 'not-needed';
    if (o.decision === 'accept') {
      if (lockedOut) {
        mailed = await issueAndMailReset(
          { id: String(row.account_id), email: row.account_email, name: row.account_name },
          { ip: o.ip, method: 'manual_id_review', ttlMinutes: STAFF_LINK_TTL_MINUTES, byStaff: true },
        ).catch((e: any): DeliveryOutcome => {
          console.error('[identity-review] accepted, but the link was not sent -', causeOf(e));
          return 'no-transport';
        });
      }
    } else if (row.account_email) {
      mailed = await sendRefusal(String(row.account_email), String(row.account_name || ''), reason as string, lockedOut);
    }

    await logAudit({
      userId: o.by.userId, action: o.decision === 'accept' ? 'identity.request_accepted' : 'identity.request_refused',
      entity: 'identity_verification', entityId: o.id, ipAddress: o.ip,
      diff: { decidedBy: o.by.name, accountId: row.account_id ? String(row.account_id) : null, reason: reason || null, mailed },
    });
    return { ok: true, decision: o.decision, name, email: String(row.account_email || row.email || ''), mailed };
  } catch (e: any) {
    const why = causeOf(e);
    console.error('[identity-review] the decision on', o.id, 'failed -', why);
    return { ok: false, error: 'The decision could not be saved: ' + why + '. Reload the page and check before trying again.' };
  }
}

async function sendRefusal(to: string, name: string, reason: string, lockedOut: boolean): Promise<DeliveryOutcome> {
  const { sendEmail } = await import('@/lib/email');
  const lines = [
    name ? 'Hello ' + name + ',' : 'Hello,',
    'We checked the identity documents sent for your EduRankAI account and could not accept them.',
    'Reason: ' + reason,
    lockedOut
      ? 'You can send them again at ' + publicOrigin() + '/identity-setup, or reply to this email and a person will help you sign in.'
      : 'You can add the document again from your account, or reply to this email.',
    'If you did not send any documents, please tell hr@edurankai.in.',
  ];
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  try {
    const r = await sendEmail({
      to, subject: 'About the documents you sent us', replyTo: 'hr@edurankai.in', text: lines.join('\n\n'),
      html: '<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#111;">' + lines.map((l) => '<p>' + esc(l) + '</p>').join('') + '</div>',
    });
    if (r.ok) return 'sent';
    console.error('[identity-review] the refusal was not delivered -', r.error || 'unknown');
  } catch (e: any) {
    console.error('[identity-review] the refusal was not delivered -', causeOf(e));
  }
  return 'no-transport';
}

// ── a colleague helps somebody who wrote in ─────────────────────────────────

export interface HelpAccount {
  id: string; name: string; email: string; role: string; isActive: boolean;
  lastLoginAt: any; hasFace: boolean; employeeCode: string; workEmail: string;
}

/**
 * Find the account of somebody who says they cannot sign in. People write in from a different
 * address, or give their employee code, so those are searched as well as the sign-in address.
 */
export async function findAccounts(q: string): Promise<{ ok: true; rows: HelpAccount[] } | { ok: false; reason: string }> {
  const term = String(q || '').trim().toLowerCase().slice(0, 200);
  if (term.length < 3) return { ok: true, rows: [] };
  const like = '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT u.id, u.name, u.email, u.role::text AS role, u.is_active, u.last_login_at,
             EXISTS (SELECT 1 FROM user_face_enrollments f WHERE f.user_id = u.id AND f.is_active = true) AS has_face,
             e.employee_code, COALESCE(e.work_email, e.email) AS work_email
        FROM users u
        LEFT JOIN LATERAL (
          SELECT h.employee_code, h.work_email, h.email, h.personal_email FROM hr_employees h
           WHERE h.user_id = u.id ORDER BY h.is_active DESC NULLS LAST LIMIT 1) e ON true
       WHERE lower(u.email) = ${term} OR lower(e.email) = ${term} OR lower(e.work_email) = ${term}
          OR lower(e.personal_email) = ${term} OR lower(e.employee_code) = ${term} OR lower(u.name) LIKE ${like}
       ORDER BY (lower(u.email) = ${term}) DESC, u.last_login_at DESC NULLS LAST
       LIMIT 10`));
    return {
      ok: true,
      rows: r.map((x: any) => ({
        id: String(x.id), name: String(x.name || ''), email: String(x.email || ''), role: String(x.role || ''),
        isActive: x.is_active !== false, lastLoginAt: x.last_login_at, hasFace: x.has_face === true,
        employeeCode: String(x.employee_code || ''), workEmail: String(x.work_email || ''),
      })),
    };
  } catch (e: any) {
    const reason = causeOf(e);
    console.error('[identity-review] the account search failed -', reason);
    return { ok: false, reason };
  }
}

/** Mail a one-time sign-in link to the address already on an account. */
export async function sendSignInLink(o: { accountId: string; by: Reviewer; ip?: string }): Promise<
  { ok: true; name: string; email: string } | { ok: false; error: string }> {
  if (!UUID.test(o.accountId)) return { ok: false, error: 'Choose a person first.' };
  try {
    const u = rowsOf(await db.execute(sql`SELECT id, name, email, is_active FROM users WHERE id = ${o.accountId}::uuid LIMIT 1`))[0];
    if (!u) return { ok: false, error: 'That account no longer exists.' };
    if (u.is_active === false) return { ok: false, error: 'That account is switched off, so a link would not work. Switch the account back on first.' };
    const outcome = await issueAndMailReset({ id: String(u.id), email: u.email, name: u.name },
      { ip: o.ip, method: 'staff_help', ttlMinutes: STAFF_LINK_TTL_MINUTES, byStaff: true });
    await logAudit({
      userId: o.by.userId, action: 'auth.signin_link_sent', entity: 'user', entityId: String(u.id), ipAddress: o.ip,
      diff: { sentBy: o.by.name, outcome },
    });
    if (outcome === 'no-address') return { ok: false, error: 'That account has no email address on file, so a link cannot be sent to it.' };
    if (outcome === 'no-transport') return { ok: false, error: 'The email could not be sent just now. Nothing on the account has changed. Check Mail settings, then try again.' };
    return { ok: true, name: String(u.name || u.email), email: String(u.email) };
  } catch (e: any) {
    const why = causeOf(e);
    console.error('[identity-review] a sign-in link could not be sent -', why);
    return { ok: false, error: 'The link could not be sent: ' + why };
  }
}

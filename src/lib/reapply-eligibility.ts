// src/lib/reapply-eligibility.ts — one place that decides whether a person may apply to a role.
//
// Two rules, enforced together:
//   1. NO ACTIVE DUPLICATE — a person may hold at most one live application per role. (This is the
//      "one candidate applied twice / SUBMITTED + INTERVIEW" bug: there was no such rule, only a
//      racy app-level look-then-insert.)
//   2. 6-MONTH COOLING — after an application to a role ends (withdrawn / rejected — a declined
//      offer sets the linked application to 'rejected', not a separate 'declined' status; that
//      value only exists on offer_letters.status, never on applications.status),
//      the person cannot re-apply to the SAME role for 6 months.
//
// Matching is deliberately broad — by (user id OR email) AND (role id OR role title snapshot) — so
// it also catches guests, and the case where the same job exists as two different role rows.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
export const COOLING_DAYS = 180; // 6 months

// An application is "finished" (eligible to start the cooling clock) in these states.
// NOTE: applications.status is a Postgres ENUM that does NOT include 'declined' — a declined offer
// sets the linked application's status to 'rejected' instead (see offer/[token].astro). Never add
// 'declined' here or to any raw-SQL comparison against applications.status; it doesn't exist as a
// value and Postgres will reject it outright ("invalid input value for enum application_status").
const ENDED = ['withdrawn', 'rejected'];

export interface Eligibility {
  allowed: boolean;
  reason?: string;        // human message, safe to show the applicant
  retryAfter?: string;    // ISO date they may re-apply (cooling case)
  existingId?: string;    // the application that blocks them
  kind?: 'active_duplicate' | 'cooling' | 'active_elsewhere';
}

// 3. ONE ACTIVE APPLICATION PER PERSON, ACROSS ALL ROLES. An application is ACTIVE while it is still
//    being decided: submitted, under review, a task sent, interviewing, or an offer out. A person may
//    start a new application only once that one is decided (hired, rejected) or withdrawn. Hired is
//    not active: a hired person is moved on by HR (promotion, additional role), not by re-applying.
export const ACTIVE_STATUSES: readonly string[] = ['submitted', 'reviewing', 'task_sent', 'interview', 'offer'];

export interface ActiveApplication { id: string; number: string; roleId: string; roleTitle: string; status: string; createdAt: string }

/** The person's application that is still being decided, if any, matched by user id OR email. */
export async function activeApplicationFor(opts: { userId?: string | null; email?: string | null }): Promise<ActiveApplication | null> {
  const uid = opts.userId || null;
  const email = String(opts.email || '').trim().toLowerCase();
  if (!uid && !email) return null;
  try {
    const r = rows(await db.execute(sql`
      SELECT id, application_number, role_id, role_title_snapshot, status, created_at
        FROM applications
       WHERE (
               (${uid}::uuid IS NOT NULL AND applicant_user_id = ${uid})
            OR (${email} <> '' AND LOWER(email) = ${email})
             )
         AND status::text IN ('submitted', 'reviewing', 'task_sent', 'interview', 'offer')
       ORDER BY created_at DESC
       LIMIT 1`))[0];
    if (!r) return null;
    return {
      id: String(r.id), number: String(r.application_number || ''), roleId: r.role_id ? String(r.role_id) : '', roleTitle: String(r.role_title_snapshot || 'another role'),
      status: String(r.status || ''), createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
    };
  } catch (e: any) {
    // Never block an applicant on a lookup error; the later checks and the reviewer still see it.
    console.error('[reapply] active application lookup failed:', e?.cause?.message || e?.message);
    return null;
  }
}

// 4. WHICH APPLICATION A FINISHED FORM BELONGS TO, WHEN IT BECOMES ONE. The two places that make an
//    application from a form (materialiseFromIntent() in fee-waiver.ts, and the paid path in
//    payment-effects.ts) ask this just before they insert, and return the application it names instead.
//
//    A live application for the role is always the one: the form is a second copy of it. Live is every
//    status but the two that end an application, which is the database's own rule: the unique index
//    applications_one_live_per_user_role (db/reapply-and-dedup.sql) refuses a second live row for one
//    person and role, and allows one beside a closed row.
//
//    A closed application (withdrawn, rejected) is the one only when it was made after the form was
//    written. Step 6 is the only page that writes a form, it stamps the form's time each time the form
//    is submitted, and it refuses while the person has a live application for the role or is inside the
//    cooling period after a closed one (checkReapply() below). So a form older than an application was
//    written before that application existed: a form left in the portal, which its fee link, the pay page
//    or a staff approval can still turn into an application, is an earlier copy of that application, and
//    making a new one from it would skip the cooling period. A form written after the closed application
//    was made is a person applying again, which step 6 allowed, and it becomes a new application, however
//    much the closed one is touched afterwards (a message, a note, a move to Trash): the time of change
//    moves with all of those, so it cannot say when the form was written relative to the application.
//
//    Both places used to take the oldest application for the role whatever its status, so a person
//    applying again after a rejection or a withdrawal was sent back to the closed application, and what
//    they sent was dropped. Where step 6 let a form through that it should have refused (its lookup
//    failed, or a closed application's time of change was never moved when it closed), the form now
//    becomes an application a person can see and decide on, where it used to vanish into the closed one.

/**
 * The application a finished form for this role belongs to, or null when the form is a new application:
 * the person's live application for the role (the oldest, if more than one), or else a closed one made
 * after the form was written. Matched by user id OR email. A form whose time cannot be read counts as
 * just written.
 */
export async function existingApplicationFor(opts: {
  roleId?: string | null; userId?: string | null; email?: string | null; formWrittenAt?: Date | string | null;
}): Promise<string | null> {
  try {
    return await findExistingApplication(opts);
  } catch (e: any) {
    // A failed lookup does not stop the application being made, as before this was one place.
    console.error('[reapply] existing application lookup failed:', e?.cause?.message || e?.message);
    return null;
  }
}

/**
 * existingApplicationFor() without its catch: a failed lookup THROWS, so a caller can tell it from
 * "there is none". For the request the database has just refused (src/lib/one-form.ts), which must not
 * make another application on a "none" it does not know.
 */
export async function findExistingApplication(opts: {
  roleId?: string | null; userId?: string | null; email?: string | null; formWrittenAt?: Date | string | null;
}): Promise<string | null> {
  const roleId = opts.roleId ? String(opts.roleId) : null;
  const uid = opts.userId || null;
  const email = String(opts.email || '').trim().toLowerCase();
  if (!roleId || (!uid && !email)) return null;
  const at = opts.formWrittenAt ? new Date(opts.formWrittenAt as any) : null;
  const formAt = at && Number.isFinite(at.getTime()) ? at.toISOString() : null;
  const r = rows(await db.execute(sql`
      SELECT id FROM applications
       WHERE role_id = ${roleId}
         AND (
               (${uid}::uuid IS NOT NULL AND applicant_user_id = ${uid})
            OR (${email} <> '' AND LOWER(email) = ${email})
             )
         AND (
               status NOT IN ('withdrawn', 'rejected')
            OR (${formAt}::timestamptz IS NOT NULL AND created_at > ${formAt}::timestamptz)
             )
       ORDER BY CASE WHEN status IN ('withdrawn', 'rejected') THEN 1 ELSE 0 END, created_at ASC
       LIMIT 1`))[0];
  return r?.id ? String(r.id) : null;
}

/**
 * The time of change for a status set on many applications at once (the list of applications). The
 * cooling period counts from that time (checkReapply() below), so it moves only on a row whose status
 * the statement changes: a row already at that status keeps its time, and selecting it again does not
 * restart its period. For the SET of an UPDATE on applications; each column names the row as it was.
 */
export function updatedAtForStatus(newStatus: string) {
  return sql`CASE WHEN status::text = ${newStatus} THEN updated_at ELSE NOW() END`;
}

/** The sentence an applicant sees when another application is still being decided. */
export function activeElsewhereReason(a: ActiveApplication): string {
  const when = a.createdAt ? new Date(a.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  return 'You already have an application in progress for ' + a.roleTitle + (a.number ? ' (' + a.number + ')' : '')
    + (when ? ', submitted on ' + when : '') + '. Only one application can be active at a time. '
    + 'You can apply for another role once that one has been decided, or after you withdraw it from your portal.';
}

/** Decide if this person may (re)apply to this role right now. */
export async function checkReapply(opts: {
  userId?: string | null; email?: string | null; roleId?: string | null; roleTitle?: string | null;
}): Promise<Eligibility> {
  const uid = opts.userId || null;
  const email = String(opts.email || '').trim().toLowerCase();
  const roleId = opts.roleId || null;
  const roleTitle = String(opts.roleTitle || '').trim();
  if (!uid && !email) return { allowed: true };

  // Rule 3 first: an active application for ANY role blocks a new one. (When it is for this same
  // role the message below says so specifically.)
  const active = await activeApplicationFor({ userId: uid, email });
  const sameRole = !!active && ((!!roleId && active.roleId === roleId) || (!!roleTitle && active.roleTitle === roleTitle));
  if (active && !sameRole) {
    return { allowed: false, kind: 'active_elsewhere', existingId: active.id, reason: activeElsewhereReason(active) };
  }
  if (!roleId && !roleTitle) return active ? { allowed: false, kind: 'active_elsewhere', existingId: active.id, reason: activeElsewhereReason(active) } : { allowed: true };

  // Any live application for the role first, else the closed one that changed most recently, as the linked
  // forms decide (decidePriorApplication() in src/lib/forms/application-policy.ts). This read the newest
  // application by creation alone, so with two for one role an older one still live, or an older one closed
  // last week, went unseen.
  let prior: any;
  try {
    prior = rows(await db.execute(sql`
      SELECT id, status, created_at, updated_at
      FROM applications
      WHERE (
              (${uid}::uuid IS NOT NULL AND applicant_user_id = ${uid})
           OR (${email} <> '' AND LOWER(email) = ${email})
            )
        AND (
              (${roleId}::uuid IS NOT NULL AND role_id = ${roleId})
           OR (${roleTitle} <> '' AND role_title_snapshot = ${roleTitle})
            )
      ORDER BY
        CASE WHEN status IN ('withdrawn', 'rejected') THEN 1 ELSE 0 END,
        COALESCE(updated_at, created_at) DESC NULLS LAST,
        created_at DESC
      LIMIT 1
    `))[0];
  } catch { return { allowed: true }; }   // never block an applicant on a lookup error

  if (!prior) return { allowed: true };

  const status = String(prior.status || '');
  if (!ENDED.includes(status)) {
    return {
      allowed: false, kind: 'active_duplicate', existingId: String(prior.id),
      reason: 'You already have an application for this role. Track it in your portal — you do not need to apply again.',
    };
  }

  const endedAt = prior.updated_at ? new Date(prior.updated_at) : new Date(prior.created_at);
  const retry = new Date(endedAt.getTime() + COOLING_DAYS * 86400000);
  if (Date.now() < retry.getTime()) {
    const when = retry.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    return {
      allowed: false, kind: 'cooling', existingId: String(prior.id), retryAfter: retry.toISOString(),
      reason: `A 6-month cooling period applies before re-applying to the same role. You can apply again on ${when}.`,
    };
  }
  return { allowed: true };
}

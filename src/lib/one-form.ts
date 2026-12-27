// src/lib/one-form.ts — ONE FORM, ONE APPLICATION (Directive XXI, intake integrity).
//
// Two requests can turn one finished form into an application at the same moment: a second press of
// step 6's submit button, or the payer's browser and the payment provider's notice confirming the same
// payment together. Each reads "no application yet" before the other has made one, and each inserts.
// The database refused the second insert (the application number is unique, and one live application
// per person and role is an index), and the code read that refusal as bad data: it went on to its
// reduced inserts, the last of which leaves out the role, so the second request stored a copy of the
// application with no role. Where the database has no such index (db/reapply-and-dedup.sql is run by
// hand), the paid path, which took a fresh number, made a second live application instead.
//
// The two requests are told apart by a value both write and the database keeps unique: the application
// number. Both take the number the form carries, or, when somebody else's application already holds it,
// one made from the form's own id (numberForForm), the same for every request for that form; a number
// that cannot be checked is taken as the form's. So two requests for one form write the same number,
// and one that finds it taken by the other's application has looked after that application existed and
// finds it. Both work the number out BEFORE they look for an existing application, for the same reason.
// A form's number never changes once it is written: step 6, which rewrites a form it reuses, keeps it
// (keepFormNumber), so a request that read the form before the rewrite and one that reads it after
// work out the same number too.
// The database lets only one of two inserts with one number through, and the one refused takes the
// application the other made (applicationMadeFromForm) instead of making another. None of this needs
// the one-live index. Two copies of one form (step 6 can write two when both presses find none) are two
// forms; that, and what else is left, is in docs/enterprise-os/REMAINING_WORK.md.
import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { findExistingApplication } from '@/lib/reapply-eligibility';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The form's role id as the column can take it, or null. Both places check it against the roles table
 * before they insert; a check that FAILS keeps it (the foreign key still refuses a role that is gone, and
 * the reduced inserts follow), where it used to be dropped, so one request of two stored its copy with no
 * role and the other request's lookup by role could not find it.
 */
export function formRoleId(v: unknown): string | null {
  const s = v == null ? '' : String(v);
  return UUID_RE.test(s) ? s : null;
}

/** A refusal by a unique constraint or index (Postgres 23505). The code is on the cause, as with every drizzle error. */
export function isUniqueRefusal(e: any): boolean {
  return String(e?.cause?.code ?? e?.code ?? '') === '23505';
}

/**
 * The application number for a form whose own number another application already holds. Made from the
 * form's id, so every request for that form writes the same one: 'ERA-' and 15 characters, 19 in all,
 * inside the column's 20.
 */
export function numberForForm(intentId: string): string {
  return 'ERA-' + createHash('sha256').update('application-form:' + String(intentId)).digest('hex').slice(0, 15).toUpperCase();
}

/**
 * The data step 6 writes over a form it reuses (a person who walks the form again): what was sent this
 * time, with the application number the form already carries, or with none when it carries none. Step 6
 * wrote the number it had just worked out, which is not the form's once another application has been
 * stored, so a request already turning the form into an application (a first press, the fee page, a staff
 * approval) and a request that read the rewritten form could write two numbers, and both be stored. The
 * value of `data` in an UPDATE of application_intents: it reads the row's own data before the update.
 */
export function keepFormNumber(data: Record<string, unknown>) {
  return sql`(${JSON.stringify(data)}::jsonb - 'applicationNumber') || CASE WHEN application_intents.data->'applicationNumber' IS NOT NULL THEN jsonb_build_object('applicationNumber', application_intents.data->'applicationNumber') ELSE '{}'::jsonb END`;
}

export interface MadeFromForm {
  /** The application made from this form, or null when there is none. */
  id: string | null;
  /** False when a lookup failed, so "none" is not known. A caller must not make another application then. */
  checked: boolean;
}

/**
 * The role titles an insert from a form with this title may have stored: the column holds 200 characters,
 * and with no title the full and reduced inserts store none and the bare insert 'Application'.
 */
export function titlesForForm(roleTitle: string | null | undefined): string[] {
  const t = String(roleTitle || '');
  return t ? [t.slice(0, 200)] : ['', 'Application'];
}

/**
 * The application another request made from this same form, looked for after the database refused this
 * request's insert. The person's application for the role (findExistingApplication(): a live one, or a
 * closed one made after the form was written), or else their application with NO role that holds one of
 * the form's numbers and the form's role title: a form whose role is gone stores none, and so does the
 * last of the reduced inserts. A closed application from before the form is the person applying again,
 * and is never taken. A number alone names no application: step 6 gives the same number to every form
 * first written before the next `EDU-<year>-` application is stored, and a form keeps it when step 6
 * rewrites it, so the person's form for another role can carry this form's number, and keeps it when
 * that role is deleted later and its application has none.
 */
export async function applicationMadeFromForm(opts: {
  /** Every number a request for this form may have written: the form's own, and numberForForm(). */
  applicationNumbers?: (string | null | undefined)[];
  roleId?: string | null;
  /** The form's role title, which an application with no role made from it carries (titlesForForm()). */
  roleTitle?: string | null;
  userId?: string | null;
  email?: string | null;
  formWrittenAt?: Date | string | null;
}): Promise<MadeFromForm> {
  const nums = [...new Set((opts.applicationNumbers || []).filter(Boolean).map((n) => String(n).slice(0, 20)))];
  const uid = opts.userId || null;
  const email = String(opts.email || '').trim().toLowerCase();
  if (!uid && !email) return { id: null, checked: true };
  const at = opts.formWrittenAt ? new Date(opts.formWrittenAt as any) : null;
  const formAt = at && Number.isFinite(at.getTime()) ? at.toISOString() : null;
  if (opts.roleId) {
    try {
      const byRole = await findExistingApplication({ roleId: String(opts.roleId), userId: uid, email, formWrittenAt: formAt });
      if (byRole) return { id: byRole, checked: true };
    } catch (e: any) {
      console.error('[one-form] lookup by role failed:', e?.cause?.message || e?.message);
      return { id: null, checked: false };
    }
  }
  if (!nums.length) return { id: null, checked: true };
  try {
    const r = rows(await db.execute(sql`
      SELECT id FROM applications
       WHERE application_number IN (${sql.join(nums.map((n) => sql`${n}`), sql`, `)})
         AND role_id IS NULL
         AND role_title_snapshot IN (${sql.join(titlesForForm(opts.roleTitle).map((t) => sql`${t}`), sql`, `)})
         AND (
               (${uid}::uuid IS NOT NULL AND applicant_user_id = ${uid})
            OR (${email} <> '' AND LOWER(email) = ${email})
             )
         AND (
               status NOT IN ('withdrawn', 'rejected')
            OR (${formAt}::timestamptz IS NOT NULL AND created_at > ${formAt}::timestamptz)
             )
       LIMIT 1`))[0];
    return { id: r?.id ? String(r.id) : null, checked: true };
  } catch (e: any) {
    console.error('[one-form] lookup by application number failed:', e?.cause?.message || e?.message);
    return { id: null, checked: false };
  }
}

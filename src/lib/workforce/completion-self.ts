// IS THIS COMPLETION THE ACTOR'S OWN?
//
// Deciding a completion issues a certificate, and a hold or a reopen decides whether one is issued.
// Nobody does that about themselves. The lead's review (/portal/manager/completion/[employeeId]) asks
// through the viewer's own workspace; the admin completions page (/admin/hr/completions) acts on a
// record picked from a list, so it asks about that record here, before any per-person action.
//
// A RECORD IS THE ACTOR'S OWN when it carries their account (user_id), or carries no account at all and
// one of its three addresses is the actor's sign-in address. The address half exists because user_id is
// nullable and only backfilled when the person first opens their workspace, so a record that has never
// been linked is matched by address everywhere else (lookupWorkspace in src/lib/auth/workspace-access.ts).
// It is used here only to REFUSE, never to link or to show anything: a record wrongly taken for the
// actor's own costs one action that somebody else on the people team takes instead.
//
// A read that fails answers 'unknown', and the caller refuses: whether it is their own cannot be told.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

export type CompletionOwnership = 'own' | 'other' | 'unknown';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rowsOf(r: any): any[] { return Array.isArray(r) ? r : (r?.rows || []); }

export async function completionTargetOwnership(
  targetEmployeeId: string,
  actor: { id: string | null | undefined; email?: string | null },
): Promise<CompletionOwnership> {
  const target = String(targetEmployeeId || '').trim().toLowerCase();
  const actorId = String(actor.id || '').trim().toLowerCase();
  // Without both ids the question cannot be asked, and an unasked question is not a "no".
  if (!UUID.test(target) || !UUID.test(actorId)) return 'unknown';
  const email = String(actor.email || '').trim().toLowerCase();
  try {
    // The parameters are cast, never the columns, so the primary key and user_id stay usable.
    const r = rowsOf(await db.execute(sql`
      SELECT (user_id IS NOT NULL AND user_id = ${actorId}::uuid) AS by_account,
             (user_id IS NULL AND ${email} <> ''
               AND (lower(work_email) = ${email} OR lower(personal_email) = ${email} OR lower(email) = ${email})) AS by_address
        FROM hr_employees
       WHERE id = ${target}::uuid
       LIMIT 1`));
    if (!r.length) return 'other';
    const row = r[0] as any;
    return row.by_account === true || row.by_address === true ? 'own' : 'other';
  } catch (e: any) {
    console.error('[completion-self] ownership read failed -', e?.cause?.message || e?.message);
    return 'unknown';
  }
}

/** The sentence for a refused per-person action, or null when it may go ahead. */
export function completionSelfRefusal(o: CompletionOwnership): string | null {
  if (o === 'own') {
    return 'Nothing was changed: this is your own record. Your completion, your certificate and any '
      + 'recommendation about you are decided by your lead or by somebody else on the people team.';
  }
  if (o === 'unknown') {
    return 'Nothing was changed: whether this is your own record could not be confirmed just now. '
      + 'Try again in a moment, or ask somebody else on the people team.';
  }
  return null;
}

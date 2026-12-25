// src/lib/auth/role-labels.ts — ROLE LABELS THE CODE GIVES OUT THAT THE DATABASE MAY NOT HAVE YET.
//
// users.role is the Postgres enum user_role (src/lib/db/schema.ts). A role added in code
// (src/lib/auth/permissions.ts) cannot be given to anybody until the enum carries its label: the save
// on /admin/users fails with 22P02 and changes nothing. db/hr-staff-role.sql adds hr_staff by hand.
// This does the same from the "Create module tables" button on /admin/setup, so the owner does not
// have to run SQL to start using the HR staff role.
//
// ONE STATEMENT AND ONE CHECK. ALTER TYPE ... ADD VALUE IF NOT EXISTS adds a label and changes no
// row; run twice, it does nothing the second time. Nobody's access changes until somebody is given
// the role on /admin/users, which is its own audited act. Postgres cannot remove an enum label in
// place; db/hr-staff-role-rollback.sql moves anybody holding it back to `applicant` and leaves the
// unused label, which is harmless.
//
// NOT ensureOnce, deliberately: ensureOnce records a failure instead of throwing it, and the button
// reports a module as failed only when its run throws. A label that did not land must reach the
// operator as a failed row with the database's reason, not as a green one.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

/** Labels the code gives out beyond the ones user_role was created with. */
export const ADDED_ROLE_LABELS: readonly string[] = Object.freeze(['hr_staff']);

/**
 * Add the hr_staff label to user_role, then read the catalogue to confirm it is there.
 *
 * The statement carries no parameters, which is how the operator run recognises a schema statement
 * and sends it in its own message. The check is read as text from pg_enum after that message has
 * committed, so it answers about the database and not about what was sent. It throws only when the
 * catalogue answers and says the label is missing; a catalogue that returns no row at all proves
 * nothing either way and is not reported as a failure it did not show.
 */
export async function ensureRoleLabels(): Promise<void> {
  await db.execute(sql`ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_staff'`);
  const r = rowsOf(await db.execute(sql`
    SELECT EXISTS (
      SELECT 1
        FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'user_role' AND e.enumlabel = 'hr_staff'
    ) AS present`))[0];
  if (r && (r.present === false || r.present === 'f')) {
    throw new Error(
      'user_role still has no hr_staff label after ALTER TYPE ... ADD VALUE, so the statement did not take '
      + 'effect on this database. Run db/hr-staff-role.sql in the SQL editor and read the result of its last line.',
    );
  }
}

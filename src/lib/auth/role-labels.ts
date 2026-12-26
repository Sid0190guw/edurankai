// src/lib/auth/role-labels.ts — ROLE LABELS THE CODE GIVES OUT THAT THE DATABASE MAY NOT HAVE YET.
//
// users.role is the Postgres enum user_role (src/lib/db/schema.ts). A role added in code
// (src/lib/auth/permissions.ts) cannot be given to anybody until the enum carries its label: the save
// on /admin/users fails with 22P02 and changes nothing. db/portal-roles.sql adds every label below by
// hand (db/hr-staff-role.sql, which adds the first, still works). This does the same from the "Create
// module tables" button on /admin/setup, so the owner does not have to run SQL to use these roles.
//
// ONE STATEMENT PER LABEL AND ONE CHECK. ALTER TYPE ... ADD VALUE IF NOT EXISTS adds a label and
// changes no row; run twice, it does nothing the second time. Nobody's access changes until somebody
// is given the role on /admin/users, which is its own audited act. Postgres cannot remove an enum
// label in place; db/portal-roles-rollback.sql moves anybody holding one back to `applicant` and
// leaves the unused label, which is harmless.
//
// NOT ensureOnce, deliberately: ensureOnce records a failure instead of throwing it, and the button
// reports a module as failed only when its run throws. A label that did not land must reach the
// operator as a failed row with the database's reason, not as a green one.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';

// Declared first: `const` is not hoisted.
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

/**
 * Labels the code gives out beyond the ones user_role was created with. Each is a literal in the
 * statement below rather than a bound value: ALTER TYPE takes no parameters, and a label is never
 * built from input.
 *
 *   hr_staff         the HR desk on the portal (2026-12-24)
 *   hr_lead          the HR desk plus giving it to others, /portal/hr/access (2026-12-26)
 *   ops_coordinator  department heads and reporting lines, /portal/organization/assign (2026-12-26)
 */
export const ADDED_ROLE_LABELS: readonly string[] = Object.freeze(['hr_staff', 'hr_lead', 'ops_coordinator']);

/** One statement per label, written out, so the button's allow-list can match each exactly. */
const ADD_LABEL_STATEMENTS: Readonly<Record<string, SQL>> = Object.freeze({
  hr_staff: sql`ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_staff'`,
  hr_lead: sql`ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_lead'`,
  ops_coordinator: sql`ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ops_coordinator'`,
});

/**
 * Add every label in ADDED_ROLE_LABELS to user_role, then read the catalogue to confirm each is there.
 *
 * The statements carry no parameters, which is how the operator run recognises a schema statement
 * and sends it in its own message. The check is read as text from pg_enum after that message has
 * committed, so it answers about the database and not about what was sent. It throws only when the
 * catalogue answers and says a label is missing; a catalogue that returns no row at all proves
 * nothing either way and is not reported as a failure it did not show.
 */
export async function ensureRoleLabels(): Promise<void> {
  for (const label of ADDED_ROLE_LABELS) {
    const stmt = ADD_LABEL_STATEMENTS[label];
    if (!stmt) throw new Error('No ALTER TYPE statement is written for the role label ' + label + '.');
    await db.execute(stmt);
  }
  const r = rowsOf(await db.execute(sql`
    SELECT COALESCE(array_agg(e.enumlabel::text), ARRAY[]::text[]) AS labels
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'user_role'`))[0];
  if (!r || !Array.isArray(r.labels)) return;
  const present = new Set((r.labels as unknown[]).map((v) => String(v)));
  const missing = ADDED_ROLE_LABELS.filter((l) => !present.has(l));
  if (missing.length) {
    throw new Error(
      'user_role still has no ' + missing.join(', ') + ' label after ALTER TYPE ... ADD VALUE, so the statement did not take '
      + 'effect on this database. Run db/portal-roles.sql in the SQL editor and read the result of its last line.',
    );
  }
}

// src/lib/hr/onboarding-recheck.ts — A CHECKED RECORD GOES BACK TO SUBMITTED WHEN THE JOINER CHANGES IT.
//
// Onboarding has three settled steps: the joiner submits their joining details, a person on the people
// team checks them (onboarding_status 'verified', shown as Checked), and somebody finishes onboarding
// ('complete'). Finishing is allowed only from Checked (setOnboardingStatus in src/lib/hire-completion.ts
// with from: 'verified'), and it tells the person that the people desk has signed off their details.
//
// That sign-off is only true about the values that were checked. The joining form itself
// (/portal/employee/onboarding) sends a Checked record back to Submitted when a checked value changes.
// The same details can also be rewritten later: bank details and tax numbers on /portal/employee/profile
// (saveBank and saveTax in src/lib/profile.ts), and every one of them on /admin/profile for staff who
// edit their own record there. Without this rule a joiner could add an account number after the check
// and still be signed off over a value nobody read.
//
// THE RULE, IN THE SAME STATEMENT AS THE WRITE: onboarding_status becomes 'submitted' when it was
// 'verified' and any of the columns being written gets a different value. Unchanged values leave it
// Checked, so saving the same form twice costs nobody a second check. Complete stays complete: a
// finished onboarding is not reopened by a later profile edit. Every comparison is against the row as it
// was (the right-hand side of SET always sees the old row), with IS NOT DISTINCT FROM so that a blank
// becoming a value, or a value becoming blank, counts as a change.
//
// Edits made by an HR admin on the employee's record in the admin console are not covered: the person
// changing the value there is the people team itself.
import { sql, type SQL } from 'drizzle-orm';

/** The joining-detail columns a person can rewrite about themselves after the check. */
export const RECHECK_COLUMNS = Object.freeze([
  'bank_name',
  'bank_holder',
  'bank_account_number',
  'bank_ifsc',
  'bank_branch',
  'pan_number',
  'aadhaar_number',
  'uan_number',
  'pf_number',
  'esic_number',
] as const);

export type RecheckColumn = (typeof RECHECK_COLUMNS)[number];

const ALLOWED = new Set<string>(RECHECK_COLUMNS);

/**
 * The SET expression for onboarding_status when these columns are written with these values. Use it as
 * `onboarding_status = ${onboardingAfterSelfEdit([...])}` in the same UPDATE that writes the columns.
 * Throws on a column outside RECHECK_COLUMNS, because the column name is written into the SQL.
 */
export function onboardingAfterSelfEdit(writes: ReadonlyArray<readonly [RecheckColumn, string | null]>): SQL {
  if (!writes.length) return sql`onboarding_status`;
  const same: SQL[] = writes.map(([column, value]) => {
    if (!ALLOWED.has(column)) throw new Error('onboardingAfterSelfEdit: ' + String(column) + ' is not a joining-detail column');
    return sql`${sql.raw(column)} IS NOT DISTINCT FROM ${value}::text`;
  });
  return sql`CASE WHEN onboarding_status = 'verified' AND NOT (${sql.join(same, sql` AND `)}) THEN 'submitted' ELSE onboarding_status END`;
}

/**
 * The state the record was in before the write, read in the same statement. A subquery in RETURNING
 * reads the statement's snapshot, so it sees the row as it was, not as the UPDATE left it. Use it as
 * `RETURNING id, onboarding_status, ${onboardingBefore('table_alias')} AS onboarding_before`.
 */
export function onboardingBefore(alias: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('onboardingBefore: bad alias');
  return sql`(SELECT b.onboarding_status FROM hr_employees b WHERE b.id = ${sql.raw(alias)}.id)`;
}

/** Did this write send a Checked record back to Submitted? From the two RETURNING columns. */
export function sentBackForCheck(row: { onboarding_status?: unknown; onboarding_before?: unknown } | null | undefined): boolean {
  if (!row) return false;
  return String(row.onboarding_before || '') === 'verified' && String(row.onboarding_status || '') === 'submitted';
}

/** The sentence added to a save message when it sent the record back. */
export const RECHECK_NOTE = 'Your joining details had already been checked, and these have changed, so the people team will check them again before your onboarding is finished.';

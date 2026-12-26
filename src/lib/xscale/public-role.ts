// src/lib/xscale/public-role.ts — ONE RULE FOR "THIS POSTING IS ON OFFER", IN SQL AND IN JS.
//
// Before this file the public site answered that question three ways (Recruitment C2b, V10 and V11):
//   - effectiveJobStatus() for the job page, /apply and the submit check;
//   - is_open AND job_status PUBLISHED AND a deadline still ahead, written out by hand in the
//     listings, the counts and the sitemaps;
//   - is_open and the deadline alone in the jobs feed and form-linked applications, and is_open
//     alone in site search, the step-2 list of /apply, related roles and the referral list.
// So a posting closed with the status button but whose "Open for applications" box was ticked again
// left the careers pages and stayed in the jobs feed, which a mirror board copies; and a posting
// whose box was unticked vanished from every list while its own page went on taking applications.
//
// Now every public surface asks one of the two builders below (SQL) or effectiveJobStatus() (JS),
// and they are the same rule:
//   ON OFFER (listed, syndicated, takes applications):
//     is_open is true, AND the status is PUBLISHED or absent, AND no closing time has come.
//   PUBLIC (its own page answers rather than sending people to the "no longer here" notice):
//     the status is not DRAFT, PENDING_APPROVAL, ARCHIVED or HELD.
// The status is normalised the same way on both sides: trimmed, upper-cased, empty read as absent,
// 'ON_HOLD' read as HELD. jobStatusSql() below is normaliseJobStatus() in taxonomy.ts written in SQL,
// character for character (the same six whitespace characters, ASCII letters only).
//
// THE CLOSING DATE IS TODAY'S RULE, KEPT ON PURPOSE. A posting closes at the instant its
// application_deadline passes. Whether time should close hiring at all (V3) is the owner's decision;
// distribution() in src/lib/recruitment/seats.ts says it should not, and no public surface reads it.
//
// TWO WAYS TO READ THE STATUS. job_status is added by hand-run SQL (db/xscale-schema.sql), so it is
// not on every database. 'column' names it, for a statement that already depends on the extended
// columns; 'row' reads it as to_jsonb(<alias>)->>'job_status', which is NULL rather than an error
// when the column does not exist. A narrowed retry uses 'row', so it still applies the status
// instead of dropping it.
import { sql, type SQL } from 'drizzle-orm';
import { JOB_STATUSES, effectiveJobStatus } from './taxonomy';

export type StatusSource = 'column' | 'row';

/** Statuses whose posting has no public page (the job page sends people to /careers?gone=). */
export const NOT_PUBLIC_JOB_STATUSES: string[] = JOB_STATUSES.filter((s) => !s.publiclyVisible).map((s) => s.key);

const ALIAS = /^[a-z_][a-z0-9_]*$/;

function checkedAlias(alias: string): string {
  // The alias is spliced into the statement as SQL text, so only a plain identifier is accepted.
  // Every caller passes a constant; anything else is a programming error, not input.
  if (!ALIAS.test(alias)) throw new Error('public-role: not a table alias: ' + alias);
  return alias;
}

// normaliseJobStatus() in SQL. BTRIM's default trims spaces only, so the other five characters are
// named; TRANSLATE upper-cases a-z and nothing else, whatever the database's locale; the anchored
// REGEXP_REPLACE turns exactly 'ON_HOLD' into 'HELD' and leaves every other value as it is.
const EDGE_SPACE_SQL = "' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)";
const LOWER_SQL = "'abcdefghijklmnopqrstuvwxyz'";
const UPPER_SQL = "'ABCDEFGHIJKLMNOPQRSTUVWXYZ'";

/** The normalised job_status of <alias>: trimmed, upper-cased, 'ON_HOLD' read as HELD, NULL when absent or empty. */
export function jobStatusSql(alias = 'r', via: StatusSource = 'column'): SQL {
  const a = checkedAlias(alias);
  const raw = via === 'row' ? 'to_jsonb(' + a + ")->>'job_status'" : a + '.job_status';
  // The stored value appears ONCE. Read through the row it costs a to_jsonb() of the whole row, and
  // the database does not share a repeated sub-expression, so writing it twice would build every row's
  // JSON twice on the listing, search and feed statements.
  // Text only: no parameter, so the fragment can sit in any statement without a mis-bind.
  return sql.raw("NULLIF(REGEXP_REPLACE(TRANSLATE(BTRIM(" + raw + ", " + EDGE_SPACE_SQL + "), "
    + LOWER_SQL + ", " + UPPER_SQL + "), '^ON_HOLD$', 'HELD'), '')");
}

/** ON OFFER, as SQL: listed, syndicated and taking applications. */
export function liveRoleClause(alias = 'r', via: StatusSource = 'column'): SQL {
  const a = checkedAlias(alias);
  const col = (name: string) => sql.raw(a + '.' + name);
  return sql`(${col('is_open')} = TRUE
              AND COALESCE(${jobStatusSql(a, via)}, 'PUBLISHED') = 'PUBLISHED'
              AND (${col('application_deadline')} IS NULL OR ${col('application_deadline')} > NOW()))`;
}

/** PUBLIC, as SQL: the posting's own page answers (open or closed), rather than "no longer here". */
export function publicRoleClause(alias = 'r', via: StatusSource = 'row'): SQL {
  const list = sql.join(NOT_PUBLIC_JOB_STATUSES.map((k) => sql`${k}`), sql`, `);
  return sql`COALESCE(${jobStatusSql(alias, via)}, '') NOT IN (${list})`;
}

export interface RoleStatusFacts {
  jobStatus?: string | null;
  isOpen?: boolean | null;
  applicationDeadline?: Date | string | null;
}

/** ON OFFER, in JS: the same answer liveRoleClause() gives for the same row. */
export function roleIsLive(row: RoleStatusFacts, now: number = Date.now()): boolean {
  return effectiveJobStatus(row, now).acceptsApplications === true;
}

/** PUBLIC, in JS: the same answer publicRoleClause() gives for the same row. */
export function roleIsPublic(row: RoleStatusFacts): boolean {
  return effectiveJobStatus(row).publiclyVisible === true;
}

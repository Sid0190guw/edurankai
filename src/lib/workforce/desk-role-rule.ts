// src/lib/workforce/desk-role-rule.ts — WHEN THE HR DESK ROLE IS GIVEN, WHEN IT IS TAKEN BACK, AND
// WHAT IS SAID ABOUT EITHER.
//
// The owner approved this on 2026-12-26: when onboarding is marked Complete for somebody in People &
// Talent whose engagement is not an internship, their account moves from `applicant` to `hr_staff`,
// so the HR desk (/portal/hr) opens for them without anybody visiting /admin/users. The grant is
// recorded per person and taken back when the record stops qualifying.
//
// PURE: no database and no import that opens one. src/lib/hr/onboarding-flash.ts builds its sentence
// from this file, and the tests decide every case without a connection. The reads and the writes are
// in src/lib/workforce/desk-role-grant.ts.

/** The role this file gives. Nothing here ever gives any other. */
export const DESK_ROLE = 'hr_staff';
/** The only role it is given FROM. Every other role is left exactly as it is. */
export const PERSON_ROLE = 'applicant';

/**
 * The register's mark (revoke_surface) on a grant that ended while its account no longer held
 * `hr_staff`. Only three things move that role: this register's own take-backs, the lead's take-back
 * on /portal/hr/access (which ends its row itself, with its own mark), and a person editing the account
 * by hand on /admin/users. So a grant that ends to find the role already gone was ended by hand, and
 * the mark keeps that decision once the row is closed (desk-role-grant.ts endGrant).
 */
export const BY_HAND_SURFACE = '/admin/users';

/** What the grant register says about this account. */
export type GrantRecordState =
  /** No grant is open for the account. */
  | 'none'
  /** A grant is open for the account. */
  | 'open'
  /**
   * No grant is open, and the account's last one was taken back on /portal/hr/access. A person decided
   * that, and the automatic grant at onboarding does not undo it.
   */
  | 'taken-back-on-desk'
  /**
   * No grant is open, and the account's last one ended while the account no longer held `hr_staff`:
   * somebody had moved it off the desk by hand on /admin/users (BY_HAND_SURFACE). That was the owner's
   * decision. Neither the automatic grant nor a lead gives the desk back; only the owner does.
   */
  | 'taken-back-by-hand'
  /** hr_desk_role_grants does not exist yet: "Create module tables" has not been pressed. */
  | 'not-installed'
  /** The register exists but could not be read just now. */
  | 'unreadable';

/**
 * Everything the decision looks at. A null is a read that did not answer, and a read that did not
 * answer changes nothing: it is never taken as a yes or a no.
 */
export interface DeskGrantFacts {
  /** Open by the workspace's own rule (recordIsOpen below). */
  recordOpen: boolean | null;
  /** In People & Talent by the workbench's rule (position-access.ts inHrDepartment). */
  inHrDepartment: boolean | null;
  /** An internship by resolveIsIntern(), the rule requireHrDesk() refuses on. */
  isIntern: boolean | null;
  /** The account linked to the record (hr_employees.user_id). Null when none is linked. */
  accountId: string | null;
  /** users.role of that account. */
  accountRole: string | null;
  /** users.is_active of that account. */
  accountActive: boolean | null;
  grantRecord: GrantRecordState;
  /** Whoever marked onboarding complete. */
  actorId: string | null;
}

/** What happened, said once. 'closed' and 'not-hr' are the silent ones: most records are neither HR nor open to it. */
export type DeskGrantOutcome =
  | 'granted'
  | 'already'
  | 'other-role'
  | 'intern'
  | 'closed'
  | 'not-hr'
  | 'no-account'
  | 'inactive-account'
  | 'self'
  | 'taken-back'
  | 'unknown'
  | 'not-installed'
  | 'raced'
  | 'failed';

/** Every outcome, for the screens that carry one through a redirect and must accept no other word. */
export const DESK_GRANT_OUTCOMES: readonly DeskGrantOutcome[] = Object.freeze([
  'granted', 'already', 'other-role', 'intern', 'closed', 'not-hr', 'no-account', 'inactive-account',
  'self', 'taken-back', 'unknown', 'not-installed', 'raced', 'failed',
]);

export function isDeskGrantOutcome(v: unknown): v is DeskGrantOutcome {
  return DESK_GRANT_OUTCOMES.includes(String(v ?? '') as DeskGrantOutcome);
}

/** What giving the role came to, as setOnboardingStatus() reports it. */
export interface DeskGrantResult {
  outcome: DeskGrantOutcome;
  /** The account's role as read, for the 'other-role' sentence. */
  accountRole: string | null;
  grantId: string | null;
  /** Whether the audit row was written. Null when nothing changed, so nothing was audited. */
  audited: boolean | null;
  error: string | null;
}

/** What the decision asks for: 'grant' means write it; anything else is the outcome as it stands. */
export type DeskGrantDecision = 'grant' | Exclude<DeskGrantOutcome, 'granted' | 'raced' | 'failed'>;

const norm = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/**
 * IS THIS RECORD OPEN? The rule src/lib/auth/workspace-access.ts applies, word for word: is_active
 * must be true, and an employment_status of 'inactive' closes it. The desk gate refuses anything this
 * calls closed, so the role is never given to somebody the desk would then turn away.
 */
export function recordIsOpen(isActive: unknown, employmentStatus: unknown): boolean {
  const status = norm(employmentStatus) || 'active';
  return isActive === true && status !== 'inactive';
}

/**
 * MAY THE HR DESK ROLE BE GIVEN? Asked in this order, and the first answer stands:
 *
 *   1. the record is open, in People & Talent and not an internship;
 *   2. an account is linked, and it is not the account of whoever marked onboarding complete;
 *   3. the account holds `applicant`. `hr_staff` already is the answer; ANY OTHER ROLE IS LEFT ALONE,
 *      so an `hr`, `super_admin` or `editor` account can never be moved by this;
 *   4. the account is switched on;
 *   5. no grant is open for it. One that is, while the role reads `applicant`, means somebody took the
 *      role back by hand, and a person's decision is not undone by a status change. Nor is one recorded
 *      on a closed row: a take-back on the lead's desk, or a grant that ended after the role was moved
 *      by hand ('taken-back-on-desk', 'taken-back-by-hand').
 */
export function decideDeskGrant(f: DeskGrantFacts): DeskGrantDecision {
  if (f.recordOpen === null) return 'unknown';
  if (!f.recordOpen) return 'closed';
  if (f.inHrDepartment === null) return 'unknown';
  if (!f.inHrDepartment) return 'not-hr';
  if (f.isIntern === null) return 'unknown';
  if (f.isIntern) return 'intern';
  if (!f.accountId) return 'no-account';
  if (f.actorId && norm(f.actorId) === norm(f.accountId)) return 'self';
  if (f.accountRole === null) return 'unknown';
  const role = norm(f.accountRole);
  if (role === DESK_ROLE) return 'already';
  if (role !== PERSON_ROLE) return 'other-role';
  if (f.accountActive === null) return 'unknown';
  if (!f.accountActive) return 'inactive-account';
  if (f.grantRecord === 'unreadable') return 'unknown';
  if (f.grantRecord === 'not-installed') return 'not-installed';
  if (f.grantRecord === 'open' || f.grantRecord === 'taken-back-on-desk' || f.grantRecord === 'taken-back-by-hand') return 'taken-back';
  return 'grant';
}

/**
 * THE SENTENCE FOR WHOEVER MARKED ONBOARDING COMPLETE. Empty for the silent outcomes and for any word
 * this file does not know, so a hand-typed address can print nothing it did not list.
 */
export function deskGrantSentence(outcome: unknown, opts: { role?: string | null; error?: string | null } = {}): string {
  switch (String(outcome ?? '')) {
    case 'granted':
      return 'Their account now holds the HR staff role, so the HR desk is open to them at /portal/hr. '
        + 'It is taken back automatically if this record closes, leaves People & Talent or becomes an internship.';
    case 'already':
      return 'Their account already holds the HR staff role.';
    case 'other-role':
      return 'Their account keeps its own role' + (opts.role ? ' (' + opts.role + ')' : '')
        + '; the HR staff role is only given automatically to an account that holds the applicant role.';
    case 'intern':
      return 'The HR desk is not given to an internship, so their account keeps its role.';
    case 'no-account':
      return 'No account is linked to this record yet, so the HR staff role was not given. After they first sign in, '
        + 'set onboarding to Checked and then Complete again to give it.';
    case 'inactive-account':
      return 'Their account is switched off, so the HR staff role was not given.';
    case 'self':
      return 'The HR staff role is never given by the person it is for, so their role was not changed.';
    case 'taken-back':
      return 'The HR staff role was given to this account before and later taken back by hand, so it is not given again automatically.';
    case 'unknown':
      return 'Whether the HR desk applies to them could not be read just now, so their role was not changed.';
    case 'not-installed':
      return 'The HR staff role could not be given: the database is not set up for it yet. Press Create module tables '
        + 'on /admin/setup, then set onboarding to Checked and back to Complete.';
    case 'raced':
      return 'Their account changed while this was being decided, so their role was not changed.';
    case 'failed':
      return 'The HR staff role could not be given' + (opts.error ? ': ' + opts.error : '') + '. Nothing else changed.';
    default:
      return '';
  }
}

/** Why a grant ended. Stored on the grant row as revoke_reason. */
export type DeskRecheckVerdict = 'keeps' | 'unknown' | 'record-removed' | 'record-closed' | 'left-hr' | 'left-scope' | 'internship';

/**
 * Where a grant came from, which decides the department it is kept in. 'onboarding': the automatic
 * grant to a People & Talent hire, kept while the record is in People & Talent. 'lead': given on
 * /portal/hr/access, kept while the record is in People & Talent or the Founder's & Executive Office.
 */
export type DeskGrantSource = 'onboarding' | 'lead';

/**
 * DOES A GRANT STILL STAND? Asked whenever its record changes and once a day for all of them. Only a
 * definite "no longer qualifies" ends it; a read that did not answer leaves it as it is.
 *
 * `inHrDepartment` is the department answer for the grant's own source: People & Talent for an
 * automatic grant, the lead's two departments for one a lead gave. `source` names which, so the
 * stored reason says the right thing.
 */
export function recheckVerdict(f: {
  recordFound: boolean | null;
  recordOpen: boolean | null;
  inHrDepartment: boolean | null;
  isIntern: boolean | null;
  source?: DeskGrantSource;
}): DeskRecheckVerdict {
  if (f.recordFound === null) return 'unknown';
  if (!f.recordFound) return 'record-removed';
  if (f.recordOpen === null) return 'unknown';
  if (!f.recordOpen) return 'record-closed';
  if (f.inHrDepartment === null) return 'unknown';
  if (!f.inHrDepartment) return f.source === 'lead' ? 'left-scope' : 'left-hr';
  if (f.isIntern === null) return 'unknown';
  if (f.isIntern) return 'internship';
  return 'keeps';
}

/**
 * THE SENTENCE FOR WHOEVER CHANGED THE RECORD, after a recheck. Empty when there was no grant to
 * look at, which is nearly always: only People & Talent hires given the role at onboarding have one.
 */
export function recheckSentence(r: { hadGrant: boolean; returned: number; ended: number; error: string | null } | null | undefined): string {
  if (!r || !r.hadGrant) return '';
  if (r.error) {
    return ' Their HR desk role could not be checked just now (' + r.error + '); the daily check will try again.';
  }
  if (r.returned > 0) return ' Their account is back on the applicant role, so the HR desk is closed to them.';
  if (r.ended > 0) {
    return ' The HR desk grant on this record has ended. Their account role was left as it is: it no longer reads HR staff, '
      + 'or another open record of theirs still carries the desk.';
  }
  return '';
}

/** The words stored on the grant row and in the audit entry for each way a grant ends. */
export const RECHECK_REASON: Readonly<Record<Exclude<DeskRecheckVerdict, 'keeps' | 'unknown'>, string>> = Object.freeze({
  'record-removed': 'the employee record no longer exists',
  'record-closed': 'the employee record closed',
  'left-hr': 'the employee record left People & Talent',
  'left-scope': 'the employee record left People & Talent and the Founder\u2019s & Executive Office',
  internship: 'the employee record is now an internship',
});

// src/lib/workforce/desk-access-rule.ts — WHO AN HR LEAD MAY GIVE THE HR DESK TO, AND TAKE IT BACK FROM.
//
// The owner asked on 2026-12-26 that the lead of Talent Acquisition give HR desk access to other HR
// people and to members of the executive office, from the portal and without the admin console. This
// file is that power, written as a rule with no database in the room, so every refusal can be read in
// one place and tested without a connection. src/lib/workforce/desk-access.ts reads the facts and
// makes the one change it allows; /portal/hr/access is the screen.
//
// WHAT THE POWER IS, AND ALL IT IS.
//   - It gives exactly one role: `hr_staff`, the HR desk (src/lib/workforce/desk-role-rule.ts DESK_ROLE).
//     Never `hr_lead`, so the power to give access is never itself given; never a console role.
//   - Only to an account that holds `applicant`. Any other role is left exactly as it is, so nothing
//     here can move the owner, a console account, or another lead.
//   - Only for an OPEN employee record that is NOT an internship (the desk refuses both anyway), in
//     People & Talent or the Founder's & Executive Office, by the record's own department.
//   - Never by the person it is for.
//   - Every grant is a row in hr_desk_role_grants with the lead's reason, and the audit row is written
//     in the same statement as the role change, so a grant with no trail cannot exist.
//   - It takes back only what a register row records: a desk given at onboarding or by a lead. A role
//     the owner set by hand on /admin/users has no row, and only the owner changes it.
//
// SPEC 35, STATED RATHER THAN HIDDEN. src/lib/auth/permissions.ts keeps access administration away
// from People Operations on purpose: the desk that decides somebody joins should not also decide what
// they can reach. This is the owner's bounded exception to that rule, and the bounds above are what
// keep it an exception: one role, two departments, no self-grant, a reason, and a register the owner
// reads.
//
// PURE: no database and no import that opens one.
import { DESK_ROLE, PERSON_ROLE, type GrantRecordState } from '@/lib/workforce/desk-role-rule';

/** The role that holds this power. Given only by the owner, on /admin/users. */
export const LEAD_ROLE = 'hr_lead';

/** Where the power is used, recorded on every grant row it writes and every one it ends. */
export const ACCESS_SURFACE = '/portal/hr/access';

/** The grant row's source for a desk given here. The automatic grant at onboarding is 'onboarding'. */
export const LEAD_SOURCE = 'lead';

/**
 * The departments whose people a lead may give the desk to, by the ids the role catalogue gives them
 * (src/data/role-catalog.ts CATALOG_DEPARTMENTS): People & Talent, and the Founder's & Executive Office.
 */
export const LEAD_GRANT_DEPARTMENTS: readonly string[] = Object.freeze(['people', 'executive-office']);

/** The shortest reason a grant or a take-back accepts. Long enough to say why, short enough to type. */
export const REASON_MIN = 15;
export const REASON_MAX = 500;

const norm = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/**
 * DOES THE HR DESK OPEN ON AN INTERNSHIP RECORD? Only for the HR lead.
 *
 * The desk refuses an internship whatever role the account carries (src/lib/workforce/hr-desk.ts),
 * because the escalation this codebase once suffered began with a role handed out automatically. The
 * owner made one exception on 2026-12-30: people here come up through internships and some of them
 * lead the HR team, and a lead needs the whole desk. `hr_lead` is the one desk role nothing in the
 * code gives. The owner sets it by hand on /admin/users, one account at a time, and the lead's own
 * power gives only `hr_staff` (above). So an internship record whose account is the HR lead is the
 * owner's decision, not a value that went wrong. `hr_staff` is given automatically, at onboarding and
 * by a lead, and each time only to a record that is not an internship, so on an internship record it
 * stays refused.
 */
export function internshipOpensDesk(role: unknown): boolean {
  return norm(role) === LEAD_ROLE;
}

/**
 * Is this record's own department one a lead may give the desk in? Compared as trimmed lower-case
 * text, because departments.id is a slug in one schema and a UUID in the other: a UUID, or an empty
 * department, is not one of the two, and the refusal says to set the department first.
 */
export function inLeadGrantScope(recordDepartmentId: unknown): boolean {
  const d = norm(recordDepartmentId);
  return d !== '' && LEAD_GRANT_DEPARTMENTS.includes(d);
}

/** A reason, cleaned, or '' when it is too short to be one. */
export function cleanReason(raw: unknown): string {
  const r = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
  return r.length >= REASON_MIN ? r : '';
}

export interface LeadGrantFacts {
  /** users.id of the lead giving the desk. */
  actorUserId: string | null;
  /** False: no employee record with that id. Null: the read did not answer. */
  recordFound: boolean | null;
  recordOpen: boolean | null;
  /** hr_employees.department_id, as text. */
  departmentId: string | null;
  /** resolveIsIntern() over the record, the rule the desk itself refuses on. Null: not known. */
  isIntern: boolean | null;
  /** hr_employees.user_id. */
  accountId: string | null;
  /** False: the record names an account that does not exist. */
  accountExists: boolean | null;
  accountRole: string | null;
  accountActive: boolean | null;
  grantRecord: GrantRecordState;
}

export type LeadGrantDecision =
  | 'grant'
  | 'unknown'
  | 'no-record'
  | 'closed'
  | 'out-of-scope'
  | 'intern'
  | 'no-account'
  | 'self'
  | 'already'
  | 'other-role'
  | 'inactive-account'
  | 'taken-back'
  | 'not-installed';

/**
 * MAY THIS LEAD GIVE THIS PERSON THE HR DESK? First answer stands.
 *
 * A null anywhere is a read that did not answer, and it refuses: this decides whether access is given.
 */
export function decideLeadGrant(f: LeadGrantFacts): LeadGrantDecision {
  if (f.recordFound === null) return 'unknown';
  if (!f.recordFound) return 'no-record';
  if (f.recordOpen === null) return 'unknown';
  if (!f.recordOpen) return 'closed';
  if (!inLeadGrantScope(f.departmentId)) return 'out-of-scope';
  if (f.isIntern === null) return 'unknown';
  if (f.isIntern) return 'intern';
  if (!f.accountId || f.accountExists === false) return 'no-account';
  if (f.actorUserId && norm(f.actorUserId) === norm(f.accountId)) return 'self';
  if (f.accountExists === null || f.accountRole === null) return 'unknown';
  const role = norm(f.accountRole);
  if (role === DESK_ROLE || role === LEAD_ROLE) return 'already';
  if (role !== PERSON_ROLE) return 'other-role';
  if (f.accountActive === null) return 'unknown';
  if (!f.accountActive) return 'inactive-account';
  if (f.grantRecord === 'unreadable') return 'unknown';
  if (f.grantRecord === 'not-installed') return 'not-installed';
  // An OPEN grant while the account reads `applicant` means somebody moved it off the desk by hand on
  // /admin/users. That was the owner's decision, and a lead does not undo it; nor once the row has
  // closed, which the register marks ('taken-back-by-hand'). A desk a lead took back on this page
  // ('taken-back-on-desk') a lead may give again.
  if (f.grantRecord === 'open' || f.grantRecord === 'taken-back-by-hand') return 'taken-back';
  return 'grant';
}

/** The sentence for the lead, for every refusal. Empty for 'grant' and for any word not listed. */
export function leadGrantSentence(d: unknown, opts: { name?: string | null; role?: string | null } = {}): string {
  const who = String(opts.name || '').trim() || 'This person';
  switch (String(d ?? '')) {
    case 'unknown':
      return 'Whether ' + who + ' qualifies could not be read just now, so nothing was changed. Try again in a minute.';
    case 'no-record':
      return 'No employee record matched, so nothing was changed. Reload the list.';
    case 'closed':
      return who + ' has a closed employee record, so the HR desk is not given. Nothing was changed.';
    case 'out-of-scope':
      return who + ' is not recorded in People & Talent or the Founder\u2019s & Executive Office, so the HR desk is not yours to give. '
        + 'If their department on the record is wrong, HR corrects it first; otherwise ask the owner. Nothing was changed.';
    case 'intern':
      return who + ' is recorded as an internship, and the HR desk is never opened to an internship. If they have moved into a new role, '
        + 'HR records the move on the promotions register first. Nothing was changed.';
    case 'no-account':
      return who + ' has no sign-in linked to their employee record yet, so there is no account to give the desk to. Nothing was changed.';
    case 'self':
      return 'The HR desk is never given by the person it is for. Nothing was changed.';
    case 'already':
      return who + ' already has the HR desk.';
    case 'other-role':
      return who + '\u2019s account holds another role' + (opts.role ? ' (' + opts.role + ')' : '')
        + ', which this desk does not change. Only the owner changes it, on the admin console. Nothing was changed.';
    case 'inactive-account':
      return who + '\u2019s account is switched off, so the HR desk is not given. Nothing was changed.';
    case 'taken-back':
      return who + ' was moved off the HR desk by hand on the admin console, so it is not given again from here. Ask the owner. Nothing was changed.';
    case 'not-installed':
      return 'The desk cannot be given yet: the database is not set up for it. The owner presses Create module tables on /admin/setup first. Nothing was changed.';
    default:
      return '';
  }
}

export interface LeadTakeBackFacts {
  actorUserId: string | null;
  /** The grant register exists on this database. */
  installed: boolean;
  /** An open grant row for the record. Null: the read did not answer. */
  grantFound: boolean | null;
  /** users.id on that grant row. */
  grantUserId: string | null;
  /** users.role of that account, as it reads now. Null: not read. */
  accountRole: string | null;
}

export type LeadTakeBackDecision = 'take-back' | 'unknown' | 'not-installed' | 'no-grant' | 'self' | 'other-role';

/**
 * MAY THIS LEAD TAKE THE DESK BACK FROM THIS RECORD? First answer stands.
 *
 * Only a desk the register gave, only while the account still holds exactly `hr_staff`: an account the
 * owner has since moved to another role (another lead, a console role) is the owner's to change, so
 * the take-back is the exact inverse of the grant and reaches nothing the grant could not.
 */
export function decideLeadTakeBack(f: LeadTakeBackFacts): LeadTakeBackDecision {
  if (!f.installed) return 'not-installed';
  if (f.grantFound === null) return 'unknown';
  if (!f.grantFound) return 'no-grant';
  if (f.actorUserId && f.grantUserId && norm(f.actorUserId) === norm(f.grantUserId)) return 'self';
  if (f.accountRole === null) return 'unknown';
  if (norm(f.accountRole) !== DESK_ROLE) return 'other-role';
  return 'take-back';
}

export function leadTakeBackSentence(d: unknown, opts: { name?: string | null; role?: string | null } = {}): string {
  const who = String(opts.name || '').trim() || 'This person';
  switch (String(d ?? '')) {
    case 'unknown':
      return 'The register could not be read just now, so nothing was changed. Try again in a minute.';
    case 'not-installed':
      return 'Nothing can be taken back yet: the database is not set up for the register. The owner presses Create module tables on /admin/setup first. Nothing was changed.';
    case 'no-grant':
      return who + '\u2019s HR desk was not given from the register (at onboarding or by a lead), so it is not taken back from here. '
        + 'Only the owner changes a role set on the admin console. Nothing was changed.';
    case 'self':
      return 'Your own HR desk is not taken back from here. Ask the owner. Nothing was changed.';
    case 'other-role':
      return who + '\u2019s account now holds another role' + (opts.role ? ' (' + opts.role + ')' : '')
        + ', set by the owner, which this desk does not change. Nothing was changed.';
    default:
      return '';
  }
}

/** How a desk holder came to hold it, for the register on /portal/hr/access. */
export type HolderSource = 'onboarding' | 'lead' | 'by-hand';

export function holderSourceLabel(s: HolderSource): string {
  if (s === 'onboarding') return 'Given when onboarding finished';
  if (s === 'lead') return 'Given by a lead';
  return 'Set by the owner on the admin console';
}

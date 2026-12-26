// src/lib/workforce/org-desk-rule.ts — WHAT AN OPERATIONS COORDINATOR MAY RECORD ABOUT WHO LEADS WHOM.
//
// The owner asked on 2026-12-26 that the Operations coordinators assign leads from the portal only,
// with the access checks the console has and every action restricted. This file is every refusal,
// decided with no database in the room, so the whole rule can be read in one place and tested without
// a connection. src/lib/workforce/org-desk.ts reads the facts; an allowed change goes to
// src/lib/org-assignment.ts, the one writer the console uses, which applies its own refusals as well
// (a manager with no sign-in, a closed record, a person as their own manager) and writes the audit row.
//
// WHAT THE POWER IS, AND ALL IT IS.
//   - Who heads a department (an Organization Graph department_head edge), and who a person reports to
//     (the reporting_manager edge and its column mirror). No role, no record field, no pay, no leave.
//   - NEVER ABOUT THE COORDINATOR THEMSELVES. They are never the person re-lined, never the new manager,
//     never the new head, and never the head being replaced. Authority over other people is not
//     self-awarded, and nobody chooses their own manager.
//   - NEVER FOR OR ONTO AN ACCOUNT THAT OPENS THE ADMIN CONSOLE. A console account's reach (a department
//     head reads hiring for the department the graph says they head) is the owner's to change, on the
//     console. This keeps the power inside the portal population.
//   - NEVER AN INTERNSHIP AS A HEAD OR A MANAGER: "an intern is never a team lead" (requireTeamLead in
//     src/lib/auth/workspace-access.ts). An intern may be given a new manager. Somebody whose internship
//     has ended and who holds a new role is recorded on the promotions register first, and then counts
//     as the role they hold.
//   - NEVER A REPORTING LOOP. The new manager must not already sit under the person being re-lined, at
//     any depth; a loop check that did not answer refuses.
//   - ALWAYS WITH A WRITTEN REASON, kept on the graph edge's note and in the audit row.
//
// A null anywhere is a read that did not answer, and it refuses: this decides who may act for whom.
//
// PURE: no database and no import that opens one.
import { cleanReason, REASON_MIN, REASON_MAX } from '@/lib/workforce/desk-access-rule';

/** The role that holds this power. Given only by the owner, on /admin/users. */
export const ORG_ROLE = 'ops_coordinator';

/** Where the power is used, named on every graph edge it writes. */
export const ORG_SURFACE = '/portal/organization/assign';

/** The note written on every edge, followed by the coordinator's reason. */
export const ORG_NOTE_PREFIX = 'Operations desk (' + ORG_SURFACE + '): ';

export { cleanReason, REASON_MIN, REASON_MAX };

const norm = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/** What was read about one person, before anything is written. */
export interface OrgPerson {
  /** False: no employee record with that id. Null: the read did not answer. */
  found: boolean | null;
  /** Open by the workspace rule (desk-role-rule.ts recordIsOpen). */
  open: boolean | null;
  /** resolveIsIntern() over the record, the rule every desk refuses on. */
  isIntern: boolean | null;
  /** users.id of the sign-in linked to the record, when one exists. */
  userId: string | null;
  /** users.is_active of that sign-in. Null when there is none or it was not read. */
  accountActive: boolean | null;
  /** The sign-in opens the admin console (admin.access in the compiled matrix). False with no sign-in. */
  console: boolean | null;
  name: string | null;
}

const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && norm(a) === norm(b);

// ---------------------------------------------------------------------------------------------
// Department heads
// ---------------------------------------------------------------------------------------------

export interface HeadChangeFacts {
  actorUserId: string | null;
  /** cleanReason() of what was typed: '' when it is too short. */
  reason: string;
  /** False: no department with that id. Null: the register did not answer. */
  departmentKnown: boolean | null;
  /** The current head could be read (a department with no head reads as read, with none). */
  currentHeadRead: boolean;
  currentHeadEmployeeId: string | null;
  /** The current head, read the same way as the new one. Null when the department has none. */
  currentHead: OrgPerson | null;
  /** Null: clear the headship. */
  newHeadEmployeeId: string | null;
  newHead: OrgPerson | null;
}

export type HeadChangeDecision =
  | 'set' | 'clear'
  | 'no-reason' | 'unknown' | 'no-department' | 'same' | 'nothing-to-clear'
  | 'current-console' | 'current-self'
  | 'new-not-found' | 'new-self' | 'new-closed' | 'new-intern' | 'new-no-sign-in' | 'new-console';

/** MAY THIS COORDINATOR RECORD THIS HEAD? First answer stands. */
export function decideHeadChange(f: HeadChangeFacts): HeadChangeDecision {
  if (!f.reason) return 'no-reason';
  if (f.departmentKnown === null) return 'unknown';
  if (!f.departmentKnown) return 'no-department';
  if (!f.currentHeadRead) return 'unknown';
  if (f.currentHeadEmployeeId) {
    const cur = f.currentHead;
    if (!cur || cur.found === null) return 'unknown';
    if (cur.found) {
      if (same(cur.userId, f.actorUserId)) return 'current-self';
      if (cur.console === null) return 'unknown';
      if (cur.console) return 'current-console';
    }
  }
  if (!f.newHeadEmployeeId) return f.currentHeadEmployeeId ? 'clear' : 'nothing-to-clear';
  if (same(f.currentHeadEmployeeId, f.newHeadEmployeeId)) return 'same';
  const n = f.newHead;
  if (!n || n.found === null) return 'unknown';
  if (!n.found) return 'new-not-found';
  if (same(n.userId, f.actorUserId)) return 'new-self';
  if (n.open === null) return 'unknown';
  if (!n.open) return 'new-closed';
  if (n.isIntern === null) return 'unknown';
  if (n.isIntern) return 'new-intern';
  if (!n.userId || n.accountActive === false) return 'new-no-sign-in';
  if (n.accountActive === null || n.console === null) return 'unknown';
  if (n.console) return 'new-console';
  return 'set';
}

const REASON_SENTENCE = 'Write why, in at least ' + REASON_MIN + ' characters. The reason is kept with the change. Nothing was changed.';

/** The sentence for every refusal. Empty for 'set', 'clear' and any word not listed. */
export function headChangeSentence(d: unknown, o: { department?: string | null; current?: string | null; head?: string | null } = {}): string {
  const dept = String(o.department || '').trim() || 'this department';
  const cur = String(o.current || '').trim() || 'The current head';
  const head = String(o.head || '').trim() || 'That person';
  switch (String(d ?? '')) {
    case 'no-reason': return REASON_SENTENCE;
    case 'unknown': return 'Something this depends on could not be read just now, so nothing was changed. Try again in a minute.';
    case 'no-department': return 'That department is not on the department register, so nothing was changed. Reload the page.';
    case 'same': return head + ' already heads ' + dept + '. Nothing was changed.';
    case 'nothing-to-clear': return dept + ' has no recorded head, so there is nothing to clear.';
    case 'current-console': return cur + ' has the admin console, so their headship of ' + dept + ' is changed only by the owner. Nothing was changed.';
    case 'current-self': return 'You head ' + dept + ', so its headship is changed by somebody else. Nothing was changed.';
    case 'new-not-found': return 'The person chosen has no employee record, so they cannot head ' + dept + '. Nothing was changed.';
    case 'new-self': return 'Nobody makes themselves the head of a department from here. Nothing was changed.';
    case 'new-closed': return head + ' has a closed employee record, so they cannot head ' + dept + '. Nothing was changed.';
    case 'new-intern': return head + ' is recorded as an internship, and an internship is never a lead. If they now hold a new role, HR records the move on the promotions register first. Nothing was changed.';
    case 'new-no-sign-in': return head + ' has no working sign-in linked to their record, so no signed-in session could ever act as the head. Nothing was changed.';
    case 'new-console': return head + ' has the admin console, so making them a head is the owner\u2019s decision, on the console. Nothing was changed.';
    default: return '';
  }
}

// ---------------------------------------------------------------------------------------------
// Reporting lines
// ---------------------------------------------------------------------------------------------

export interface LineChangeFacts {
  actorUserId: string | null;
  reason: string;
  subjectEmployeeId: string;
  subject: OrgPerson;
  /** Who the subject reports to now, in the graph. Null when nobody, or when it could not be read. */
  currentManagerEmployeeId: string | null;
  /** Null: clear the reporting line. */
  newManagerEmployeeId: string | null;
  newManager: OrgPerson | null;
  /** The new manager already sits under the subject, at any depth. Null: the check did not answer. */
  loops: boolean | null;
}

export type LineChangeDecision =
  | 'set' | 'clear'
  | 'no-reason' | 'unknown' | 'subject-not-found' | 'subject-self' | 'subject-closed' | 'subject-console' | 'same'
  | 'manager-not-found' | 'manager-is-subject' | 'manager-self' | 'manager-closed' | 'manager-intern'
  | 'manager-no-sign-in' | 'manager-console' | 'loop';

/** MAY THIS COORDINATOR RECORD THIS REPORTING LINE? First answer stands. */
export function decideLineChange(f: LineChangeFacts): LineChangeDecision {
  if (!f.reason) return 'no-reason';
  const s = f.subject;
  if (s.found === null) return 'unknown';
  if (!s.found) return 'subject-not-found';
  if (same(s.userId, f.actorUserId)) return 'subject-self';
  if (s.open === null) return 'unknown';
  if (!s.open) return 'subject-closed';
  if (s.console === null) return 'unknown';
  if (s.console) return 'subject-console';
  if (!f.newManagerEmployeeId) return 'clear';
  const m = f.newManager;
  if (!m || m.found === null) return 'unknown';
  if (!m.found) return 'manager-not-found';
  if (same(f.newManagerEmployeeId, f.subjectEmployeeId) || same(m.userId, s.userId)) return 'manager-is-subject';
  if (same(m.userId, f.actorUserId)) return 'manager-self';
  if (m.open === null) return 'unknown';
  if (!m.open) return 'manager-closed';
  if (m.isIntern === null) return 'unknown';
  if (m.isIntern) return 'manager-intern';
  if (!m.userId || m.accountActive === false) return 'manager-no-sign-in';
  if (m.accountActive === null || m.console === null) return 'unknown';
  if (m.console) return 'manager-console';
  if (same(f.currentManagerEmployeeId, f.newManagerEmployeeId)) return 'same';
  if (f.loops === null) return 'unknown';
  if (f.loops) return 'loop';
  return 'set';
}

export function lineChangeSentence(d: unknown, o: { subject?: string | null; manager?: string | null } = {}): string {
  const who = String(o.subject || '').trim() || 'This person';
  const mgr = String(o.manager || '').trim() || 'That person';
  switch (String(d ?? '')) {
    case 'no-reason': return REASON_SENTENCE;
    case 'unknown': return 'Something this depends on could not be read just now, so nothing was changed. Try again in a minute.';
    case 'subject-not-found': return 'No employee record matched, so nothing was changed. Reload the page.';
    case 'subject-self': return 'Your own reporting line is set by somebody else, never from your own account. Nothing was changed.';
    case 'subject-closed': return who + ' has a closed employee record, so their reporting line is not changed here. Nothing was changed.';
    case 'subject-console': return who + ' has the admin console, so their reporting line is changed only by the owner. Nothing was changed.';
    case 'same': return who + ' already reports to ' + mgr + '. Nothing was changed.';
    case 'manager-not-found': return 'The person chosen as manager has no employee record, so nothing was changed.';
    case 'manager-is-subject': return 'Nobody can be their own reporting manager. Nothing was changed.';
    case 'manager-self': return 'Nobody makes themselves somebody\u2019s manager from here. Nothing was changed.';
    case 'manager-closed': return mgr + ' has a closed employee record, so nothing they are named on could be approved. Nothing was changed.';
    case 'manager-intern': return mgr + ' is recorded as an internship, and an internship is never a lead. If they now hold a new role, HR records the move on the promotions register first. Nothing was changed.';
    case 'manager-no-sign-in': return mgr + ' has no working sign-in linked to their record, so they could never approve anything. Nothing was changed.';
    case 'manager-console': return mgr + ' has the admin console, so naming them as a manager is the owner\u2019s decision, on the console. Nothing was changed.';
    case 'loop': return mgr + ' already reports to ' + who + ', directly or further down, so this would make a loop with nobody at the top. Nothing was changed.';
    default: return '';
  }
}

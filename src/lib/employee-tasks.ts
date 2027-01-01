// src/lib/employee-tasks.ts — assigned work: who owes what, to whom, by when.
//
// WHY THIS IS NEW. Nothing in this repo lets one person give work to another. `hr_task_log`,
// `hr_time_logs` and `hr_daily_reports` are all SELF-REPORTS: the person types what they did, at
// clock-out, about a day that has already happened. There is no assigner, no due date, no
// completion event, and `hr_task_log` has zero admin readers, so what someone writes at clock-out
// reaches nobody. A surface that said "tasks assigned to me" on top of those tables would be
// showing something that does not exist. This module is the thing that has to exist first.
//
// THE ACCESS MODEL, and why it is in the WHERE clause rather than in a page:
//
//   1. A PERSON SEES THEIR OWN TASKS. Scoped by employee_id, and the employee_id is resolved from
//      the session by requireEmployee() and from nowhere else. Nothing the browser sends may decide
//      whose rows come back.
//
//   2. A LEAD SEES THEIR OWN DEPARTMENT. Pass `gate.scopeDepartmentId`, which workspace-access.ts
//      populates only for role === 'department_head' and leaves null for everyone else. Both filters
//      fail closed: an empty scope compiles to `false`, so a caller that forgets its gate renders an
//      empty list rather than the whole organisation.
//
//   3. NOBODY WRITES A STATUS THEY DO NOT OWN. An open status field that anyone can POST to is not
//      a task system, it is a shared whiteboard. Every write re-derives the actor's right to make it
//      FROM THE DATABASE, inside the same statement that performs the write — see the note on
//      atomicity above updateTaskStatus.
//
// WHO MAY ASSIGN. Three routes, all re-derived from the target's own row: the person themselves
// (self-assigned work is ordinary and this file should not forbid it), their recorded reporting
// manager, or a department head scoped to that department. Not "any admin" and not a boolean the
// caller passes — the set of people who can put work on someone else's list is exactly the set the
// HR record already says has authority over them. If HR or the founder ever need to assign, that
// belongs behind an explicit capability check in src/lib/auth/registry.ts, not a parameter.
//
// =================================================================================================
// SECOND PASS — the workflow, the collaborators and the board.
// =================================================================================================
//
// A STATUS FIELD THAT ACCEPTS ANYTHING IS A SHARED TEXT BOX, NOT A WORKFLOW. The first version of
// this module stored one of four free strings and let either of two people write any of them at any
// time. That is enough for a personal to-do list and not enough for work that is handed over,
// reviewed and signed off: there is no way to say "this was approved", no way to tell "not started"
// from "cancelled", and nothing refuses a move that makes no sense. TASK_STATUSES + TRANSITIONS
// below replace it with an explicit graph — every edge names the statuses it joins AND the roles
// allowed to walk it, and canTransition() refuses everything else IN WORDS.
//
// TWO VOCABULARIES, ONE COLUMN, AND WHY NOTHING IS REWRITTEN. Rows already in production carry the
// old values 'open' and 'done'. This module does NOT run a bulk UPDATE over a live table on a render
// path to tidy that up: reads normalise instead (see CANON), so a legacy row is understood exactly
// like a canonical one, and it is rewritten in the canonical vocabulary the first time somebody
// moves it. A migration that is not needed is a migration that cannot fail at 9am.
//
// THE OLD SHAPE IS STILL THE OLD SHAPE. src/pages/portal/employee.astro renders a four-value select
// ('open' / 'in_progress' / 'blocked' / 'done') and filters its list on `status !== 'done'`. That
// page is live and is not edited by this change, so `EmployeeTask.status` — the type it reads —
// still speaks the four legacy values, projected from the canonical one (legacyStatusOf). The
// canonical status is carried alongside it as `EmployeeTask.state`. New surfaces use BoardTask,
// whose `status` is canonical and needs no translation. One entity, two views, neither lying.
//
// NEW SCHEMA CANNOT TAKE DOWN OLD SURFACES. employee_task_collaborators and the columns added with
// it are asserted in their OWN try/catch inside ensureTaskTables(), and no query that the existing
// portal calls names any of them. If that DDL fails, the board and the detail view fail closed and
// say so; "my tasks" on somebody's phone keeps working. A column that is declared is not a column
// that exists — that mistake (hr_employees.work_email) cost three outages in one day, and the answer
// is to keep the blast radius of new schema inside the new surfaces.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { ensureOnce } from '@/lib/ensure-once';
import { employeeFilter, departmentFilter } from '@/lib/auth/workspace-access';
import { rolesHolding } from '@/lib/auth/capability';
import { logAudit } from '@/lib/audit';
import { ensureTaskTimeSchema } from '@/lib/task-duration-schema';
import { ensureTaskTimeRequestSchema } from '@/lib/task-time-request-schema';
import { ensureTaskWorkTimeSchema } from '@/lib/task-work-time-schema';
import { ensureTaskEstimateSchema } from '@/lib/task-estimate-schema';
import { civilToday } from '@/lib/page-safety';
import {
  changeReasonError,
  checkTimeChoice,
  cleanTimeReason,
  formatTimeAllowed,
  parseStoredUs,
  sameTime,
  timeIsSet,
  type CurrentTime,
  type TimeChoice,
} from '@/lib/task-duration-rule';
import {
  APPROVED_CHANGE_REASON,
  askWords,
  baselineMatches,
  checkDecisionNote,
  checkTimeAsk,
  dayWords,
  isoDay,
  latestDueOn,
  type AskBaseline,
} from '@/lib/task-time-request-rule';
import {
  WORK_TIME_ZONE,
  checkHandEntry,
  checkVoidReason,
  clockOf,
  dayOfInstant,
  type HandSpan,
  type WorkSource,
} from '@/lib/task-work-time-rule';
import {
  ESTIMATE_METHOD,
  HISTORY_DAYS,
  HISTORY_LIMIT,
  buildSuggestion,
  overrideReasonError,
  storedOverrideReason,
  type NoSuggestionReason,
  type TimeSuggestion,
} from '@/lib/task-estimate-rule';

// postgres-js resolves to a plain array, never a { rows } object. Declared before everything that
// uses it: `const` is not hoisted, and a handler reaching a later declaration has taken pages down
// in this repo before.
const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
// The real Postgres reason is on e.cause; e.message is only the SQL that failed. Never a bare
// catch {} — that is what hid both of today's outages for hours.
const logFail = (tag: string, e: any) => console.error('[employee-tasks] ' + tag, e?.cause?.message || e?.message);

/** One message for every refusal, so probing ids cannot distinguish "no such task" from "not yours". */
const NOT_AVAILABLE = 'That task is not available.';

/** Refusal for an assignee whose internship or fixed term has ended. Says where to go if it has not. */
const ENGAGEMENT_ENDED = 'That person’s engagement has ended, so work is not assigned to them. '
  + 'If they are continuing, start a new term for them on /admin/hr/completions first.';

/**
 * What a person is shown when a write fails. Deliberately NOT the database's own words.
 *
 * `e.cause.message` is the real Postgres reason and it belongs in the log, every time — that is the
 * house rule and nothing here weakens it. It does not belong in a redirect query string on somebody's
 * HR page: 'column "blocked_reason" of relation "employee_tasks" does not exist' names the schema to
 * whoever asks, and tells the person reading it nothing they can act on.
 */
const WRITE_FAILED = 'Something went wrong saving that. Nothing was changed. Try again in a moment.';

/** A value going into a ::uuid cast must look like one, or the cast throws on the render path. */
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// ---------------------------------------------------------------------------------------------
// THE STATUS MODEL. Declared at the very top of the file, above every function and every SQL
// fragment that reads it — `const` is not hoisted, and a fragment built from a constant declared
// further down throws at module load with a message that names neither.
// ---------------------------------------------------------------------------------------------

export type TaskStatus =
  | 'draft'
  | 'assigned'
  | 'accepted'
  | 'in_progress'
  | 'blocked'
  | 'under_review'
  | 'approved'
  | 'completed'
  | 'cancelled'
  | 'archived';

/** The four values written before this file grew a workflow. Still accepted, still projected. */
export type LegacyTaskStatus = 'open' | 'in_progress' | 'blocked' | 'done';

/** Anything a caller may hand to a write: canonical, or one of the two legacy names. */
export type AnyTaskStatus = TaskStatus | LegacyTaskStatus;

/** Board column order, and the order every list of statuses is rendered in. */
export const TASK_STATUSES: TaskStatus[] = [
  'draft', 'assigned', 'accepted', 'in_progress', 'blocked',
  'under_review', 'approved', 'completed', 'cancelled', 'archived',
];

/** Plain words for a screen. No emoji anywhere in this codebase — SVG only, and never from a lib. */
export const STATUS_LABELS: Record<TaskStatus, string> = {
  draft: 'Draft',
  assigned: 'Assigned',
  accepted: 'Accepted',
  in_progress: 'In progress',
  blocked: 'Blocked',
  under_review: 'Under review',
  approved: 'Approved',
  completed: 'Completed',
  cancelled: 'Cancelled',
  archived: 'Archived',
};

/** Nothing is owed on these, so they are never overdue and never counted as outstanding work. */
export const CLOSED_STATUSES: TaskStatus[] = ['completed', 'cancelled', 'archived'];

/**
 * Handed in. `under_review` is waiting on a reviewer. `approved` has been signed off and is waiting
 * to be closed, which is bookkeeping (see approved -> completed in TRANSITIONS below). Both are still
 * open, so both are still outstanding work, and neither is the assignee's lateness: the work they
 * owed has been handed in.
 */
export const HANDED_IN_STATUSES: TaskStatus[] = ['under_review', 'approved'];

/**
 * Not given to anyone yet. createTask() writes 'draft' only when asked to hold a task back until it
 * is deliberately assigned, and nobody can be late with work they have not been given.
 */
export const NOT_YET_GIVEN_STATUSES: TaskStatus[] = ['draft'];

/**
 * Never the assignee's lateness, whatever the due date says: closed, handed in, or not yet given to
 * them. IS_OVERDUE and isOverdueForAssignee() both leave out exactly this list, and so do the
 * overdue counts on the manager screen (src/lib/manager-intelligence/read.ts, through
 * neverLateStatusSql()), so none of them keeps a list of its own.
 */
export const NEVER_LATE_STATUSES: TaskStatus[] = [
  ...CLOSED_STATUSES, ...HANDED_IN_STATUSES, ...NOT_YET_GIVEN_STATUSES,
];

/**
 * When the time allowed for a task may be set or changed: while the work is still to be done. Once it has
 * been handed in (HANDED_IN_STATUSES) or closed (CLOSED_STATUSES) the allowance is fixed, so the time the
 * work is judged against cannot be raised after the work exists (the owner's directive, III.5.6). Derived
 * from those two lists, never typed out, so a status added to either is covered here too.
 */
export const TIME_SETTABLE_STATUSES: TaskStatus[] = TASK_STATUSES.filter(
  (s) => CLOSED_STATUSES.indexOf(s) < 0 && HANDED_IN_STATUSES.indexOf(s) < 0,
);

/**
 * When more time may be asked for on a task, and a request approved: while the work has been given out
 * and is still to be done. A draft has not been given to anybody (NOT_YET_GIVEN_STATUSES), so there is
 * nobody to ask. Derived from the lists above, never typed out.
 */
export const TIME_ASKABLE_STATUSES: TaskStatus[] = TIME_SETTABLE_STATUSES.filter(
  (s) => NOT_YET_GIVEN_STATUSES.indexOf(s) < 0,
);

/**
 * When time worked may be recorded on a task, by a timer started or by hand: while the work has been given out
 * and is still to be done, the same statuses more time may be asked in. Once it has been handed in or closed,
 * the record of the time it took is closed with it; a timer still running can always be stopped, and a mistake
 * always voided, because neither adds any time. Derived from the lists above, never typed out.
 */
export const TIME_RECORDABLE_STATUSES: TaskStatus[] = TIME_ASKABLE_STATUSES.slice();

/**
 * The old names, mapped once. 'open' meant "given out, not started" — that is `assigned`. 'done'
 * meant "finished" — that is `completed`. Any other string in the column (there should be none) is
 * read as `assigned`, which is the safe direction: it keeps the task visible and outstanding rather
 * than quietly filing it as finished.
 */
const STATUS_ALIASES: Record<string, TaskStatus> = {
  open: 'assigned',
  done: 'completed',
};

const STATUS_SET = new Set<string>(TASK_STATUSES);

export function isTaskStatus(v: unknown): v is TaskStatus {
  return typeof v === 'string' && STATUS_SET.has(v);
}

/**
 * Canonical form of any status string, or null if it is not one we know at all. canonicalStatusSql()
 * is the same reading in SQL, for a status that is still in the database.
 */
export function canonicalStatus(v: unknown): TaskStatus | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (STATUS_SET.has(s)) return s as TaskStatus;
  // An own key only. A plain lookup handed back Object.prototype members for 'constructor' and
  // '__proto__', which are neither a status nor null.
  return Object.prototype.hasOwnProperty.call(STATUS_ALIASES, s) ? STATUS_ALIASES[s] : null;
}

/**
 * The canonical status seen through the four-value window the live portal renders.
 *
 * `under_review` and `approved` project to 'in_progress' because from the assignee's phone they are
 * both "still open, not finished". `cancelled` and `archived` project to 'done' so they drop off a
 * list of outstanding work — they are not achievements, and nothing on that page calls them one.
 */
export function legacyStatusOf(status: TaskStatus): LegacyTaskStatus {
  if (status === 'draft' || status === 'assigned' || status === 'accepted') return 'open';
  if (status === 'blocked') return 'blocked';
  if (status === 'completed' || status === 'cancelled' || status === 'archived') return 'done';
  return 'in_progress';
}

// ---------------------------------------------------------------------------------------------
// WHO MAY WALK WHICH EDGE.
// ---------------------------------------------------------------------------------------------

/** A row in employee_task_collaborators. Each of these means something different below. */
export type TaskCollaboratorRole = 'assignee' | 'co_assignee' | 'reviewer' | 'approver' | 'watcher';

export const TASK_COLLABORATOR_ROLES: TaskCollaboratorRole[] =
  ['assignee', 'co_assignee', 'reviewer', 'approver', 'watcher'];

export const COLLABORATOR_ROLE_LABELS: Record<TaskCollaboratorRole, string> = {
  assignee: 'Assignee',
  co_assignee: 'Working on it',
  reviewer: 'Reviewer',
  approver: 'Approver',
  watcher: 'Watching',
};

/**
 * The roles an ACTOR can hold on a task. Two of them are not collaborator rows at all:
 *   'assigner' — they created the task (employee_tasks.assigned_by_user_id).
 *   'lead'     — they are the department head over the assignee's department. This is the only
 *                team-lead signal that exists in this database (users.role = 'department_head' plus
 *                users.assigned_department_id); see the long note in workspace-access.ts.
 * A person can hold several at once, and every check below tests the whole set, not a "primary" one.
 */
export type TaskActorRole = TaskCollaboratorRole | 'assigner' | 'lead';

export const ACTOR_ROLE_LABELS: Record<TaskActorRole, string> = {
  assignee: 'the assignee',
  co_assignee: 'someone working on it',
  reviewer: 'a reviewer',
  approver: 'an approver',
  watcher: 'a watcher',
  assigner: 'the person who assigned it',
  lead: 'the department lead',
};

// The four rights, named once. WORK moves the task along, MANAGE governs its existence, APPROVE
// signs it off, REVISE sends it back. `watcher` appears in NONE of them, which is the entire
// definition of a watcher: they can read the task and comment on it, and that is all.
const WORK: TaskActorRole[] = ['assignee', 'co_assignee', 'assigner', 'lead'];
const MANAGE: TaskActorRole[] = ['assigner', 'lead'];
const APPROVE: TaskActorRole[] = ['approver', 'lead'];
const REVISE: TaskActorRole[] = ['reviewer', 'approver', 'lead'];
const REOPEN: TaskActorRole[] = ['assignee', 'co_assignee', 'assigner', 'lead', 'approver'];
const BACK_TO_WORK: TaskActorRole[] = ['assignee', 'co_assignee', 'assigner', 'lead', 'reviewer', 'approver'];

/**
 * THE GRAPH. from -> to -> the roles allowed to make that move.
 *
 * The spine is draft -> assigned -> accepted -> in_progress -> (blocked | under_review) ->
 * approved -> completed, with cancelled and archived reachable from almost anywhere. The extra
 * edges are deliberate and each is a real thing a person does:
 *
 *   - assigned/accepted/blocked -> completed. The chain is the expected path, not a maze. Somebody
 *     who did a ten-minute job without first clicking "In progress" may still say it is done, and a
 *     workflow that refuses that trains people to lie to it.
 *   - under_review -> completed is APPROVE only. Once work is under review, closing it is the
 *     reviewer's call, not the author's — that is the whole point of putting it under review.
 *   - under_review -> in_progress is the revision path. A reviewer holds it (that is what "may
 *     request revision" means), and so does the assignee, who is allowed to pull their own work back
 *     before somebody reads it.
 *   - approved -> completed is WORK: the sign-off has happened, closing it is bookkeeping.
 *   - completed -> in_progress reopens. Audited, like every other move.
 *
 * An edge that is absent is absent on purpose. `draft -> completed` is not here because a task
 * nobody was ever given cannot have been finished.
 */
const TRANSITIONS: Record<TaskStatus, Partial<Record<TaskStatus, TaskActorRole[]>>> = {
  draft: {
    assigned: MANAGE,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  assigned: {
    accepted: WORK,
    in_progress: WORK,
    blocked: WORK,
    completed: WORK,
    draft: MANAGE,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  accepted: {
    in_progress: WORK,
    blocked: WORK,
    under_review: WORK,
    completed: WORK,
    assigned: WORK,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  in_progress: {
    blocked: WORK,
    under_review: WORK,
    completed: WORK,
    accepted: WORK,
    assigned: WORK,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  blocked: {
    in_progress: WORK,
    accepted: WORK,
    assigned: WORK,
    under_review: WORK,
    completed: WORK,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  under_review: {
    approved: APPROVE,
    completed: APPROVE,
    in_progress: BACK_TO_WORK,
    blocked: WORK,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  approved: {
    completed: WORK,
    in_progress: REVISE,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  completed: {
    in_progress: REOPEN,
    under_review: REOPEN,
    cancelled: MANAGE,
    archived: MANAGE,
  },
  cancelled: {
    assigned: MANAGE,
    archived: MANAGE,
  },
  archived: {
    assigned: MANAGE,
  },
};

/** Statuses that mean nothing unless somebody says why. Enforced in moveTask, before the write. */
const REASON_REQUIRED: TaskStatus[] = ['blocked', 'cancelled'];
const REASON_MIN = 5;

export function statusNeedsReason(status: TaskStatus): boolean {
  return REASON_REQUIRED.indexOf(status) >= 0;
}

/**
 * The answer to "may this person make this move", and WHY NOT when the answer is no.
 *
 * READ THIS BEFORE CALLING IT: this returns an OBJECT, not a boolean. `if (canTransition(a, b, r))`
 * is always true and would wave every move through. Test `.ok`, or use isAllowedTransition() when a
 * plain predicate is what you want.
 *
 * @param role one role or several — a person is often the assignee AND the assigner, and holding any
 *             one qualifying role is enough.
 */
export interface TransitionCheck {
  ok: boolean;
  /** Null when ok. A sentence for a person, never a database message. */
  reason: string | null;
  /** The roles that WOULD have been allowed, so a screen can say who to ask. */
  allowedRoles: TaskActorRole[];
}

export function canTransition(
  from: AnyTaskStatus | string,
  to: AnyTaskStatus | string,
  role: TaskActorRole | TaskActorRole[] | null | undefined,
): TransitionCheck {
  const a = canonicalStatus(from);
  const b = canonicalStatus(to);

  if (!a) return { ok: false, reason: 'That task is in a state this workflow does not recognise.', allowedRoles: [] };
  if (!b) return { ok: false, reason: 'That is not a status we track.', allowedRoles: [] };
  if (a === b) {
    return { ok: false, reason: 'It is already ' + STATUS_LABELS[b].toLowerCase() + '.', allowedRoles: [] };
  }

  const held: TaskActorRole[] = Array.isArray(role) ? role.filter(Boolean) : (role ? [role] : []);
  const allowed = TRANSITIONS[a]?.[b];

  if (!allowed || allowed.length === 0) {
    const onward = Object.keys(TRANSITIONS[a] || {}) as TaskStatus[];
    const names = onward.map((s) => STATUS_LABELS[s]).join(', ');
    return {
      ok: false,
      allowedRoles: [],
      reason: names
        ? STATUS_LABELS[a] + ' does not move to ' + STATUS_LABELS[b] + '. From here it can go to: ' + names + '.'
        : STATUS_LABELS[a] + ' is where this task ends; it does not move to ' + STATUS_LABELS[b] + '.',
    };
  }

  if (held.length === 0) {
    return { ok: false, allowedRoles: allowed, reason: 'You are not on this task, so you cannot move it.' };
  }
  if (!held.some((r) => allowed.indexOf(r) >= 0)) {
    const who = allowed.map((r) => ACTOR_ROLE_LABELS[r]).join(' or ');
    return {
      ok: false,
      allowedRoles: allowed,
      reason: 'Moving this to ' + STATUS_LABELS[b] + ' is for ' + who + '. Ask them, or add a comment saying it is ready.',
    };
  }

  return { ok: true, reason: null, allowedRoles: allowed };
}

/** The same question as a plain predicate, for the places that only need a yes or no. */
export function isAllowedTransition(
  from: AnyTaskStatus | string,
  to: AnyTaskStatus | string,
  role: TaskActorRole | TaskActorRole[] | null | undefined,
): boolean {
  return canTransition(from, to, role).ok;
}

/**
 * Every move this person may make from here, in board order.
 *
 * Render the buttons from THIS, not from TASK_STATUSES: a control that exists only to be refused is
 * a control that teaches people the system is broken.
 */
export function allowedTransitionsFor(
  from: AnyTaskStatus | string,
  role: TaskActorRole | TaskActorRole[] | null | undefined,
): TaskStatus[] {
  const a = canonicalStatus(from);
  if (!a) return [];
  return TASK_STATUSES.filter((s) => s !== a && canTransition(a, s, role).ok);
}

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export const TASK_PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'urgent'];
const PRIORITIES = TASK_PRIORITIES;

// ---------------------------------------------------------------------------------------------
// Types.
// ---------------------------------------------------------------------------------------------

/**
 * THE COMPATIBILITY SHAPE. `status` here is one of the four legacy values because
 * src/pages/portal/employee.astro reads exactly that and is not edited by this change. The canonical
 * status is `state`. New code should read BoardTask instead, whose `status` is canonical.
 */
export interface EmployeeTask {
  id: string;
  employeeId: string;
  employeeName: string | null;
  assignedByUserId: string | null;
  assignedByName: string | null;
  selfAssigned: boolean;
  title: string;
  description: string | null;
  priority: TaskPriority;
  /** Legacy four-value projection of `state`. See legacyStatusOf. */
  status: LegacyTaskStatus;
  /** The real status. */
  state: TaskStatus;
  stateLabel: string;
  dueOn: string | null;
  isOverdue: boolean;
  blockedReason: string | null;
  commentCount: number;
  createdAt: string;
  completedAt: string | null;
}

/** What the board and the detail view render. `status` is canonical here — no translation. */
export interface BoardTask {
  id: string;
  employeeId: string;
  employeeName: string | null;
  assignedByUserId: string | null;
  assignedByName: string | null;
  selfAssigned: boolean;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  statusLabel: string;
  /** For a surface that still speaks the old four values. */
  legacyStatus: LegacyTaskStatus;
  dueOn: string | null;
  isOverdue: boolean;
  blockedReason: string | null;
  cancelReason: string | null;
  commentCount: number;
  collaboratorCount: number;
  createdAt: string;
  updatedAt: string | null;
  completedAt: string | null;
  statusChangedAt: string | null;
  /** Every role the VIEWER holds on this task. Resolved in SQL, never claimed by the caller. */
  viewerRoles: TaskActorRole[];
  /** Exactly the moves this viewer may make. Render controls from this and nothing else. */
  allowedTransitions: TaskStatus[];
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorUserId: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface TaskCollaborator {
  id: string;
  taskId: string;
  userId: string;
  name: string | null;
  role: TaskCollaboratorRole;
  roleLabel: string;
  addedByUserId: string | null;
  addedAt: string | null;
}

export interface TaskCounts {
  open: number;
  inProgress: number;
  blocked: number;
  done: number;
  overdue: number;
  total: number;
}

/** Declared before the readers that return it. `const` is not hoisted. */
const EMPTY_COUNTS: TaskCounts = { open: 0, inProgress: 0, blocked: 0, done: 0, overdue: 0, total: 0 };

export interface MyTasksView {
  ok: boolean;
  tasks: EmployeeTask[];
  counts: TaskCounts;
}

export interface BoardColumn {
  status: TaskStatus;
  label: string;
  count: number;
  tasks: BoardTask[];
}

export interface BoardFilters {
  assigneeEmployeeId: string | null;
  priority: TaskPriority | null;
  overdueOnly: boolean;
  includeArchived: boolean;
}

export interface BoardView {
  /** False means the read did not happen. An empty board with ok:true means there is genuinely
   *  nothing — the same distinction MyTasksView makes, for the same reason. */
  ok: boolean;
  reason: 'ok' | 'no-viewer' | 'lookup-failed';
  columns: BoardColumn[];
  /** The same task objects, flat, for a list rendering or a count. */
  tasks: BoardTask[];
  total: number;
  overdue: number;
  /** The filters ACTUALLY applied. An unusable value is dropped and reported, never applied silently. */
  filters: BoardFilters;
  notice: string | null;
}

/**
 * The assignee's department, for the detail page's properties column.
 *
 * `name` is null when the id points at no departments row, and — separately — when the name could
 * not be read at all. A missing label is not a missing department, so the id is kept either way and
 * the screen can still say "recorded, but we could not name it" rather than "none".
 */
export interface TaskDepartment {
  id: string;
  name: string | null;
}

export interface TaskDetail {
  task: BoardTask;
  comments: TaskComment[];
  collaborators: TaskCollaborator[];
  viewerRoles: TaskActorRole[];
  /** Whether the viewer may write a comment. True for everyone who can see the task, watchers too. */
  viewerMayComment: boolean;
  /**
   * The department the work sits in, off the ASSIGNEE's hr_employees row.
   *
   * Null is the ordinary case, not an error: hr_employees.department_id is written by exactly one
   * code path (src/lib/hr/sync.ts, when an application turns 'hired'), so anyone HR added by hand
   * has none. See DEPARTMENT_COVERAGE_NOTICE in workspace-access.ts. A screen must say "not
   * recorded", never imply the person has no team.
   */
  department: TaskDepartment | null;
}

export interface TaskDetailView {
  ok: boolean;
  reason: 'ok' | 'no-viewer' | 'not-visible' | 'lookup-failed';
  detail: TaskDetail | null;
}

// ---------------------------------------------------------------------------------------------
// Schema.
// ---------------------------------------------------------------------------------------------

/**
 * Self-bootstrapped, no migration. Two things here are deliberate rather than belt-and-braces:
 *
 * CREATE TABLE IF NOT EXISTS IS A NO-OP ON AN EXISTING TABLE, INCLUDING A TABLE THAT IS MISSING
 * COLUMNS. That is precisely how `hr_employees.work_email` came to be declared in db/hr-schema.sql
 * and absent from the live table, which locked every administrator out of /admin and told every
 * employee "no employee profile found" — twice, today. So every column past the primary key is also
 * asserted with ADD COLUMN IF NOT EXISTS. On a fresh database those are no-ops; on a database
 * carrying an older revision of this table they are the difference between working and a 500.
 *
 * THE hr_employees ALTER RUNS LAST AND IN ITS OWN try/catch, so a failure there cannot stop this
 * module's own tables from being created. `reporting_manager_id` is ALTERed in by only two admin
 * pages, at page load, so on a database where neither has ever been opened the column does not
 * exist — and createTask NAMES it. A `SELECT *` tolerates a missing column; a query that names one
 * throws. If that ALTER somehow fails, createTask throws and refuses rather than mis-authorising,
 * which is the correct direction to fail.
 */
export function ensureTaskSchema(): Promise<void> {
  // ensureOnce() SWALLOWS whatever this callback throws (src/lib/ensure-once.ts:24) so callers keep
  // their tolerate-missing-schema behaviour. That is the right contract for callers and the wrong
  // one for the logs: without the try/catch below, a CREATE TABLE that fails leaves no trace
  // anywhere, and the only symptom is an empty task list. Log the real reason, then RE-THROW — the
  // rethrow is what makes ensureOnce drop the cache entry and retry on the next request instead of
  // remembering a failure for the life of the process.
  //
  // The key is v2 because the second pass adds tables and columns. A running process that already
  // ensured v1 is a process running the old code, so there is no version of this that skips the new
  // DDL and then queries it.
  // v3 because the third pass adds employee_tasks.project_id. A running process that already ensured
  // v2 is a process running the old code, so there is no version of this that skips the new DDL and
  // then queries it.
  return ensureOnce('employee_tasks_v3', async () => {
    try {
      await ensureTaskTables();
    } catch (e: any) {
      logFail('ensureTaskSchema', e);
      throw e;
    }
  });
}

async function ensureTaskTables(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS employee_tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL,
      assigned_by_user_id UUID,
      title TEXT NOT NULL,
      description TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'open',
      due_on DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ,
      blocked_reason TEXT
    )`);
    // No FK to hr_employees: the hr_* tables do not use one (hr_task_log, hr_time_logs), and a task
    // history should outlive a row deletion rather than vanish with it.
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS assigned_by_user_id UUID`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS description TEXT`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal'`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open'`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS due_on DATE`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`);
    await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS blocked_reason TEXT`);

    await db.execute(sql`CREATE TABLE IF NOT EXISTS employee_task_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
      author_user_id UUID NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);

    // The personal list ("my open work, soonest due") and the overdue sweep both ride this.
    await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_tasks_scope_idx ON employee_tasks (employee_id, status, due_on)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_tasks_assigner_idx ON employee_tasks (assigned_by_user_id, created_at DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_task_comments_task_idx ON employee_task_comments (task_id, created_at)`);

    try {
      await db.execute(sql`ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS reporting_manager_id UUID`);
    } catch (e: any) {
      logFail('ensureTaskSchema reporting_manager_id', e);
    }

    // -------------------------------------------------------------------------------------------
    // SECOND PASS SCHEMA — deliberately non-fatal, and here is exactly what that buys.
    //
    // Everything above this line is what "my tasks" on somebody's phone depends on. Everything below
    // is what the board, the detail view and every WRITE need. It is wrapped so a failure here cannot
    // blank a page that has worked for months.
    //
    // WHAT STILL WORKS IF THIS BLOCK LOGS: reading. listMyTasks / myTasksView / listTasksForTeam /
    // taskCounts name no column and no table created below (see the note on TASK_COLUMNS), so the
    // portal card keeps rendering somebody's real work.
    // WHAT STOPS: the board, the task detail, and moveTask / updateTaskStatus, which read the
    // collaborator roles and write status_changed_at. They refuse in words and the log line names the
    // real Postgres reason. A person who can see their tasks but cannot tick one off is a bad day;
    // a person whose task list renders empty is told a lie about their own work. This block chooses
    // the first.
    // -------------------------------------------------------------------------------------------
    try {
      await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ`);
      // "Cancelled" with no stated cause is as useless as "blocked" with none: nobody reading the
      // board later can tell whether the work stopped mattering or somebody clicked the wrong thing.
      await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS cancel_reason TEXT`);
      // Catalogue-only change, no table rewrite. New rows land in the canonical vocabulary even if
      // something inserts without naming a status; createTask names one regardless.
      await db.execute(sql`ALTER TABLE employee_tasks ALTER COLUMN status SET DEFAULT 'assigned'`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS employee_task_collaborators (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        task_id UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        role TEXT NOT NULL DEFAULT 'watcher',
        added_by_user_id UUID,
        added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await db.execute(sql`ALTER TABLE employee_task_collaborators ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'watcher'`);
      await db.execute(sql`ALTER TABLE employee_task_collaborators ADD COLUMN IF NOT EXISTS added_by_user_id UUID`);
      await db.execute(sql`ALTER TABLE employee_task_collaborators ADD COLUMN IF NOT EXISTS added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_task_collab_task_idx ON employee_task_collaborators (task_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_task_collab_user_idx ON employee_task_collaborators (user_id, role)`);
    } catch (e: any) {
      logFail('ensureTaskSchema collaborators', e);
    }

    // Its own try/catch, one level deeper. A UNIQUE index is the one piece of DDL here that can fail
    // on data rather than on syntax, and addCollaborator does NOT depend on it: the insert is an
    // INSERT ... SELECT ... WHERE NOT EXISTS, which is correct with or without the constraint. This
    // is insurance against a concurrent double-click, not the mechanism.
    try {
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS employee_task_collab_uidx
        ON employee_task_collaborators (task_id, user_id, role)`);
    } catch (e: any) {
      logFail('ensureTaskSchema collaborators unique index', e);
    }

    // -------------------------------------------------------------------------------------------
    // THIRD PASS — THE PROJECT REFERENCE, AND WHY IT IS ONE COLUMN HERE RATHER THAN A TABLE THERE.
    //
    // src/lib/projects.ts needs "the tasks on this project". There were exactly two ways to give it
    // one, and only one of them is safe:
    //
    //   A SECOND TASK TABLE, or a project_tasks join table with its own status column, would mean a
    //   second set of transition rules, a second definition of who may assign work, and a second
    //   answer to "may this person see this task" — three things that would start agreeing and end
    //   up disagreeing. On this project two CREATE TABLE IF NOT EXISTS for one table with different
    //   shapes already meant no encrypted message could be sent for four months.
    //
    //   ONE NULLABLE COLUMN ON THIS TABLE, declared HERE, in the module that owns the table. Every
    //   task is still an employee_tasks row; TRANSITIONS, visibleToSql(), moveTask() and the whole
    //   collaborator model apply to a project task exactly as they do to any other, because it IS
    //   any other. A project is a label on the work, not a different kind of work.
    //
    // NO FOREIGN KEY to `projects`. This module must not assume another module's table exists — the
    // same rule procurement.ts states about the asset register — and a task whose project row is
    // deleted should lose its label, not vanish. listProjectTasks() reads it as text and a project
    // that is gone simply matches nothing.
    //
    // NOTHING ABOVE THIS LINE NAMES project_id. myTasksView(), listMyTasks(), listTasksForTeam(),
    // taskCounts(), listBoard(), getTaskView() and moveTask() are byte-for-byte unaffected: their
    // column lists are explicit, so an added column is invisible to them. If this ALTER fails, the
    // project surfaces fail closed and say so; every existing task surface keeps working.
    // -------------------------------------------------------------------------------------------
    try {
      await db.execute(sql`ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS project_id UUID`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS employee_tasks_project_idx
        ON employee_tasks (project_id, status)`);
    } catch (e: any) {
      logFail('ensureTaskSchema project_id', e);
    }
}

// ---------------------------------------------------------------------------------------------
// Shared fragments. Every one of them is built from constants declared above, and every one takes
// its ids as bound parameters — nothing in this file interpolates request input into SQL text.
// ---------------------------------------------------------------------------------------------

/**
 * Ids arrive as strings and are compared as text throughout, exactly as employeeFilter() and
 * departmentFilter() do. Two reasons, both load-bearing: a malformed id must return no rows rather
 * than throw "invalid input syntax for type uuid" on the render path, and `department_id` is
 * genuinely a UUID in db/hr-schema.sql and a varchar(50) slug in src/lib/db/schema.ts, so ::uuid
 * would throw on half the estate.
 */
const eq = (column: SQL, value: string | null | undefined): SQL => {
  const v = String(value || '').trim();
  if (!v) return sql`false`;
  return sql`${column}::text = ${v}`;
};

const statusList = (list: TaskStatus[]): SQL => sql.join(list.map((s) => sql`${s}`), sql`, `);

/**
 * THE NORMALISER, for any column that holds a task status. It reads the stored value the way code
 * reads it with `canonicalStatus(v) || 'assigned'`, so the board and a count made in JavaScript file
 * the same row under the same status:
 *
 *   - case and surrounding spaces are ignored: lower(btrim(column)), as trim().toLowerCase() does;
 *   - a TASK_STATUSES value is itself;
 *   - an old name maps through STATUS_ALIASES ('open' is 'assigned', 'done' is 'completed');
 *   - anything else, an empty string and NULL included, is 'assigned'.
 *
 * Built from TASK_STATUSES and STATUS_ALIASES rather than restated, so adding a status or an alias
 * cannot leave this fragment behind: a hand-written list here that drifted from the union would
 * silently file real tasks as 'assigned' and nobody would see it happen.
 *
 * One difference is left, and it is stated here rather than discovered: btrim() strips spaces only,
 * where trim() strips every kind of whitespace, so a status with a tab or a line break at either end
 * reads as 'assigned' here and as its trimmed name in code. No write in this file stores one; every
 * write stores a canonical value.
 */
export function canonicalStatusSql(column: SQL): SQL {
  const v = sql`lower(btrim(${column}))`;
  const aliases = sql.join(
    Object.keys(STATUS_ALIASES).map((from) => sql`WHEN ${v} = ${from} THEN ${STATUS_ALIASES[from]}`),
    sql` `,
  );
  return sql`(CASE
    WHEN ${v} IN (${statusList(TASK_STATUSES)}) THEN ${v}
    ${aliases}
    ELSE 'assigned' END)`;
}

/** The stored status of the task row `t`, read canonically. No query in this file reads t.status raw. */
const CANON: SQL = canonicalStatusSql(sql`t.status`);

/**
 * NEVER_LATE_STATUSES as a bound list, for `NOT IN (...)` over a status that has already been read
 * through canonicalStatusSql(). For a module that counts late work in its own query, so that it uses
 * this list instead of writing its own.
 */
export function neverLateStatusSql(): SQL {
  return statusList(NEVER_LATE_STATUSES);
}

/**
 * Whether the status in `column` reads as closed (CLOSED_STATUSES), read canonically. As an ORDER BY
 * key it puts open work first: false sorts before true.
 */
export function isClosedSql(column: SQL): SQL {
  return sql`(${canonicalStatusSql(column)} IN (${statusList(CLOSED_STATUSES)}))`;
}

/**
 * Late, and still owed BY THE ASSIGNEE: a due date earlier than CURRENT_DATE, on a status that is not
 * in NEVER_LATE_STATUSES. Closed work has nothing left to be late for. Work handed in is waiting on a
 * reviewer (under_review) or on being closed (approved), and counting it would show that wait as the
 * employee's lateness. A draft has not been given to anyone.
 */
const IS_OVERDUE: SQL = sql`(t.due_on IS NOT NULL AND t.due_on < CURRENT_DATE
    AND ${CANON} NOT IN (${statusList(NEVER_LATE_STATUSES)}))`;

/** Exactly YYYY-MM-DD. A date of any other shape is not compared. */
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * IS_OVERDUE for a row already in hand, for code that counts in JavaScript rather than in SQL.
 *
 * Late means what IS_OVERDUE means: a due date earlier than today, on a status that is not in
 * NEVER_LATE_STATUSES. The status is read with `canonicalStatus(status) || 'assigned'`, which is how
 * canonicalStatusSql() reads it in SQL, so a legacy 'done' is closed and a value nobody knows is
 * 'assigned'. Both dates are compared by their first ten characters, which must read as YYYY-MM-DD;
 * when either does not, the answer is false.
 *
 * `todayIso` should be the date CURRENT_DATE gives, because that is the date IS_OVERDUE compares
 * against. src/lib/db/index.ts sets no session time zone, so CURRENT_DATE is the server default's
 * date, which today() in attendance.ts records as UTC. Pass the India date instead and this count and
 * the board's disagree for five and a half hours every night.
 */
export function isOverdueForAssignee(status: unknown, dueOnIso: string | null | undefined, todayIso: string): boolean {
  const due = String(dueOnIso || '').slice(0, 10);
  const today = String(todayIso || '').slice(0, 10);
  if (!ISO_DAY_RE.test(due) || !ISO_DAY_RE.test(today) || !(due < today)) return false;
  const s = canonicalStatus(status) || 'assigned';
  return NEVER_LATE_STATUSES.indexOf(s) < 0;
}

/**
 * The assignee, re-derived from the row rather than taken on trust.
 *
 * An IN over hr_employees rather than a single id because one person can hold more than one
 * hr_employees row — a closed internship plus a current contract. A task sitting on the older row is
 * still theirs to update.
 *
 * (This replaces the first pass's actorOwnsTask(), which was "assignee OR assigner" and was the
 * whole access model when neither collaborators nor leads existed. It is not kept alongside
 * visibleToSql(): two fragments that both mean "may touch this task" is how one of them ends up
 * being the one nobody remembered to update.)
 */
const isAssigneeSql = (viewer: string): SQL =>
  sql`(t.employee_id IN (SELECT ae.id FROM hr_employees ae WHERE ae.user_id::text = ${viewer}))`;

const isAssignerSql = (viewer: string): SQL =>
  sql`(t.assigned_by_user_id IS NOT NULL AND t.assigned_by_user_id::text = ${viewer})`;

/**
 * THE ROLES THAT HOLD 'department.lead', DERIVED FROM THE CAPABILITY MATRIX — never typed out here.
 *
 * This module decides which task rows a viewer may read inside the WHERE clause, deliberately: a row
 * the viewer may not see is never fetched, and filtering after the query is not access control. A
 * capability cannot be evaluated in Postgres, so the fragment below has to name roles — and a
 * hardcoded role name in SQL is exactly the defect this migration removes. rolesHolding() reads
 * PERMS_BY_ROLE, so a grant added to or taken from 'department.lead' in permissions.ts moves this
 * fragment with it instead of leaving it behind.
 *
 * IDENTICAL POPULATION TODAY. 'department.lead' is granted to department_head and to nobody else
 * (not even super_admin — it is a scope, not a rank), so this list is exactly ['department_head'],
 * which is the literal the fragment used to carry.
 *
 * HONEST LIMIT, stated because it is the one thing this does NOT fix: rolesHolding() reads the
 * compiled matrix only, exactly as can() does. A CUSTOM role granted department.lead through the
 * registry is invisible to it — and equally invisible to requireTeamLead() and to the composer, so
 * all three still agree. Resolving custom roles here would ADD holders to the task board, which is a
 * widening and not a mechanism swap.
 *
 * Declared ABOVE isLeadSql because `const` is not hoisted and a reader reaching a later declaration
 * has taken pages down on this project.
 */
const LEAD_ROLE_KEYS: readonly string[] = rolesHolding('department.lead');
const LEAD_ROLE_LIST: SQL = LEAD_ROLE_KEYS.length > 0
  ? sql.join(LEAD_ROLE_KEYS.map((r) => sql`${r}`), sql`, `)
  : sql`NULL`;

/**
 * A department head over the assignee's department.
 *
 * users.role is a Postgres enum, so it is cast to text before lower() — `lower(anyenum)` has no
 * function match and the statement would fail outright. Both department keys are compared as text:
 * departments.id is a varchar(50) slug in src/lib/db/schema.ts and a UUID in db/hr-schema.sql, and a
 * ::uuid cast would throw on half the estate. NULL on either side matches nothing, which is the
 * correct answer for a lead whose department was never set.
 *
 * `lu.is_active` IS NOW CHECKED, and it is the one behavioural line in this fragment. can() — which
 * every other lead test resolves through — denies a deactivated account, and this fragment did not,
 * making it the only lead test in the codebase that did not require the viewer to be active. The
 * population is unchanged for every reachable path: validateSessionToken() deletes the session and
 * returns null for a deactivated account (src/lib/auth/session.ts:59-62), so the signed-in viewer
 * whose id reaches this fragment is an active one either way. What changes is that the SQL now says
 * what the capability says, instead of relying on a second module to have said it first.
 *
 * WHAT IS STILL DIVERGENT, AND WAS NOT FIXED HERE — read this before touching the fragment.
 * requireTeamLead() and the composer's leadsDepartment() BOTH additionally refuse an internship
 * engagement; this does not, so an intern holding the department_head role sees, and can move, every
 * task belonging to their department. Closing it would mean re-expressing the four ordered arms of
 * src/lib/auth/intern-signals.ts resolveIsIntern() in SQL — a fourth copy of the very rule that file
 * exists to hold once — or lifting the decision into TypeScript and threading a boolean through
 * every exported function here, which changes signatures in src/pages. Both are real changes to who
 * reads which rows, so under the mechanism-not-policy rule the divergence is REPORTED and the code is
 * left as it is. The fix, when it is approved: resolve the viewer once through resolveWorkspace() and
 * pass `isIntern` down, so this fragment asks the same question the other two ask.
 */
const isLeadSql = (viewer: string): SQL => {
  // No role holds the capability: nobody is a lead by this route. Fail closed rather than emitting
  // `IN ()`, which is a syntax error and would take every task query down.
  if (LEAD_ROLE_KEYS.length === 0) return sql`false`;
  return sql`EXISTS (
    SELECT 1 FROM users lu, hr_employees le
     WHERE le.id = t.employee_id
       AND lu.id::text = ${viewer}
       AND lu.is_active = true
       AND lower(lu.role::text) IN (${LEAD_ROLE_LIST})
       AND lu.assigned_department_id IS NOT NULL
       AND le.department_id IS NOT NULL
       AND lu.assigned_department_id::text = le.department_id::text)`;
};

const hasCollabRoleSql = (viewer: string, role: TaskCollaboratorRole): SQL => sql`EXISTS (
    SELECT 1 FROM employee_task_collaborators c
     WHERE c.task_id = t.id AND c.user_id::text = ${viewer} AND c.role = ${role})`;

const isCollaboratorSql = (viewer: string): SQL => sql`EXISTS (
    SELECT 1 FROM employee_task_collaborators c
     WHERE c.task_id = t.id AND c.user_id::text = ${viewer})`;

/**
 * MAY THIS PERSON SEE THIS TASK AT ALL. The assignee, the assigner, anyone listed as a collaborator,
 * or the lead of the assignee's department — decided here, in the WHERE clause, so a row the viewer
 * may not see is never read in the first place. Filtering afterwards is not access control; by then
 * the row has already been fetched into a page's memory.
 *
 * An empty viewer compiles to `false`: an unresolvable viewer sees nothing, never everything.
 */
const visibleToSql = (viewerUserId: string | null | undefined): SQL => {
  const v = String(viewerUserId || '').trim();
  if (!v) return sql`false`;
  return sql`(${isAssigneeSql(v)} OR ${isAssignerSql(v)} OR ${isCollaboratorSql(v)} OR ${isLeadSql(v)})`;
};

/**
 * Does the actor hold ANY of these roles on this task? Used inside the UPDATE that moves a task, so
 * the role that authorised the move is re-derived by the database in the same statement that writes.
 * A role revoked a moment ago cannot be spent on a move a moment later.
 */
const actorHasAnyRoleSql = (viewerUserId: string | null | undefined, roles: TaskActorRole[]): SQL => {
  const v = String(viewerUserId || '').trim();
  if (!v || !roles || roles.length === 0) return sql`false`;
  const parts: SQL[] = [];
  for (const role of roles) {
    if (role === 'assigner') parts.push(isAssignerSql(v));
    else if (role === 'lead') parts.push(isLeadSql(v));
    else if (role === 'assignee') parts.push(sql`(${isAssigneeSql(v)} OR ${hasCollabRoleSql(v, 'assignee')})`);
    else parts.push(hasCollabRoleSql(v, role));
  }
  if (parts.length === 0) return sql`false`;
  return sql`(${sql.join(parts, sql` OR `)})`;
};

/**
 * A person's display name from their users id.
 *
 * Correlated subquery against hr_employees, NOT a join to `users`. `users` has `name`, not
 * `full_name` (src/lib/db/schema.ts:50), yet four files already query `u.full_name` and at least one
 * is on a render path with no try/catch — an unresolved landmine this module declines to become the
 * fifth instance of. The ORDER BY is not cosmetic: the multiple-rows-per-person case above means
 * this join can match more than once.
 */
const nameOfUser = (column: SQL): SQL => sql`(
  SELECT n.full_name FROM hr_employees n
   WHERE n.user_id = ${column}
   ORDER BY n.is_active DESC, n.created_at DESC
   LIMIT 1
)`;

/**
 * The legacy read list. It names ONLY columns that existed before this pass — status_changed_at,
 * cancel_reason and the collaborators table are absent on purpose. myTasksView() runs on somebody's
 * phone through src/pages/portal/employee.astro, and if the second-pass DDL ever fails this query
 * must still work. A query that names a column it is not certain of is how three outages started.
 */
const TASK_COLUMNS = sql`
  t.id, t.employee_id, t.assigned_by_user_id, t.title, t.description, t.priority,
  t.due_on, t.created_at, t.completed_at, t.blocked_reason,
  ${CANON} AS canonical_status,
  ${IS_OVERDUE} AS is_overdue,
  ${nameOfUser(sql`t.assigned_by_user_id`)} AS assigned_by_name,
  (SELECT COUNT(*)::int FROM employee_task_comments c WHERE c.task_id = t.id) AS comment_count
`;

const asPriority = (v: any): TaskPriority =>
  (PRIORITIES.indexOf(String(v) as TaskPriority) >= 0 ? String(v) : 'normal') as TaskPriority;

const mapTask = (r: any): EmployeeTask => {
  const state = canonicalStatus(r.canonical_status) || 'assigned';
  return {
    id: r.id,
    employeeId: r.employee_id,
    employeeName: r.employee_name ?? null,
    assignedByUserId: r.assigned_by_user_id ?? null,
    assignedByName: r.assigned_by_name ?? null,
    selfAssigned: !!r.self_assigned,
    title: r.title,
    description: r.description ?? null,
    priority: asPriority(r.priority),
    status: legacyStatusOf(state),
    state,
    stateLabel: STATUS_LABELS[state],
    dueOn: r.due_on ? String(r.due_on).slice(0, 10) : null,
    isOverdue: !!r.is_overdue,
    blockedReason: r.blocked_reason ?? null,
    commentCount: Number(r.comment_count) || 0,
    createdAt: String(r.created_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
};

/** The roles a row's boolean flags and role list say the viewer holds. Order is stable for display. */
const rolesFromRow = (r: any): TaskActorRole[] => {
  const out: TaskActorRole[] = [];
  if (r.is_assignee === true) out.push('assignee');
  if (r.is_assigner === true) out.push('assigner');
  if (r.is_lead === true) out.push('lead');
  for (const raw of String(r.collab_roles || '').split(',')) {
    const role = raw.trim();
    if (!role) continue;
    if (TASK_COLLABORATOR_ROLES.indexOf(role as TaskCollaboratorRole) < 0) continue;
    if (out.indexOf(role as TaskActorRole) >= 0) continue;
    out.push(role as TaskActorRole);
  }
  return out;
};

const mapBoardTask = (r: any): BoardTask => {
  const status = canonicalStatus(r.canonical_status) || 'assigned';
  const viewerRoles = rolesFromRow(r);
  return {
    id: String(r.id),
    employeeId: String(r.employee_id),
    employeeName: r.employee_name ?? null,
    assignedByUserId: r.assigned_by_user_id ?? null,
    assignedByName: r.assigned_by_name ?? null,
    selfAssigned: !!r.self_assigned,
    title: String(r.title || ''),
    description: r.description ?? null,
    priority: asPriority(r.priority),
    status,
    statusLabel: STATUS_LABELS[status],
    legacyStatus: legacyStatusOf(status),
    dueOn: r.due_on ? String(r.due_on).slice(0, 10) : null,
    isOverdue: !!r.is_overdue,
    blockedReason: r.blocked_reason ?? null,
    cancelReason: r.cancel_reason ?? null,
    commentCount: Number(r.comment_count) || 0,
    collaboratorCount: Number(r.collaborator_count) || 0,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : null,
    completedAt: r.completed_at ? String(r.completed_at) : null,
    statusChangedAt: r.status_changed_at ? String(r.status_changed_at) : null,
    viewerRoles,
    allowedTransitions: allowedTransitionsFor(status, viewerRoles),
  };
};

// ---------------------------------------------------------------------------------------------
// Reads.
// ---------------------------------------------------------------------------------------------

/**
 * One person's tasks, open work first and soonest due at the top.
 *
 * `employeeId` MUST come from the session — gate.workspace.employeeId — and never from a query
 * string, a route parameter or a hidden field. employeeFilter() compiles an empty value to `false`,
 * so a caller that skipped its gate gets nothing instead of everyone.
 */
async function readMyTasks(employeeId: string, limit: number): Promise<EmployeeTask[]> {
  return rows(await db.execute(sql`
    SELECT ${TASK_COLUMNS},
           (t.assigned_by_user_id IS NOT NULL
            AND t.assigned_by_user_id = (SELECT e.user_id FROM hr_employees e WHERE e.id = t.employee_id))
             AS self_assigned
      FROM employee_tasks t
     WHERE ${employeeFilter({ employeeId }, sql`t.employee_id`)}
     ORDER BY (${CANON} IN (${statusList(CLOSED_STATUSES)})),
              (t.due_on IS NULL), t.due_on ASC,
              CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
              t.created_at DESC
     LIMIT ${Math.min(Math.max(limit, 1), 300)}`)).map(mapTask);
}

export async function listMyTasks(employeeId: string, limit = 100): Promise<EmployeeTask[]> {
  try {
    await ensureTaskSchema();
    return await readMyTasks(employeeId, limit);
  } catch (e: any) {
    logFail('listMyTasks', e);
    return [];
  }
}

/**
 * The same rows, plus WHETHER THE READ ACTUALLY HAPPENED.
 *
 * listMyTasks() returns [] both when a person has no tasks and when the query threw, and a caller
 * cannot tell those apart. On a screen that is the difference between an absence and a claim: "Nothing
 * on your list right now" printed because employee_tasks could not be read is the page telling
 * somebody they owe no work when it does not know. That is the same shape as the green flash over a
 * failed clock-in, and it is worth an extra return field to avoid.
 *
 * ensureTaskSchema() cannot throw — ensureOnce() swallows — so a database with no employee_tasks
 * table surfaces here as ok:false from the SELECT, which is exactly the intended signal.
 */
export async function myTasksView(employeeId: string, limit = 100): Promise<MyTasksView> {
  try {
    await ensureTaskSchema();
    const tasks = await readMyTasks(employeeId, limit);
    const counts = await readTaskCounts(employeeId);
    return { ok: true, tasks, counts };
  } catch (e: any) {
    logFail('myTasksView', e);
    return { ok: false, tasks: [], counts: { ...EMPTY_COUNTS } };
  }
}

/**
 * Every task in one department, for a team lead.
 *
 * Pass `gate.scopeDepartmentId` from requireEmployee(). workspace-access.ts populates it only for
 * role === 'department_head' and leaves it null for everyone else, and departmentFilter() turns a
 * null into `false` — so the entitlement decision stays in the gate that already owns it, and this
 * function cannot be talked into a wider scope by its caller.
 *
 * Only `full_name` and `designation` are read from hr_employees. The portal's existing `SELECT *`
 * lookups drag gender, Aadhaar, PAN and bank details into the render context of pages that show
 * none of them; `gender` is the exact column read in the 2026-08-02 breach.
 */
export async function listTasksForTeam(departmentId: string | null | undefined, limit = 200): Promise<EmployeeTask[]> {
  try {
    await ensureTaskSchema();
    return rows(await db.execute(sql`
      SELECT ${TASK_COLUMNS},
             e.full_name AS employee_name,
             (t.assigned_by_user_id IS NOT NULL AND t.assigned_by_user_id = e.user_id) AS self_assigned
        FROM employee_tasks t
        JOIN hr_employees e ON e.id = t.employee_id
       WHERE ${departmentFilter({ scopeDepartmentId: departmentId ?? null }, sql`e.department_id`)}
         AND e.is_active = true
       ORDER BY (${CANON} IN (${statusList(CLOSED_STATUSES)})),
                (t.due_on IS NULL), t.due_on ASC,
                e.full_name ASC,
                t.created_at DESC
       LIMIT ${Math.min(Math.max(limit, 1), 500)}`)).map(mapTask);
  } catch (e: any) {
    logFail('listTasksForTeam', e);
    return [];
  }
}

/**
 * The counts, in the four buckets the portal card renders.
 *
 * `open` is everything given out but not started (draft, assigned, accepted); `inProgress` covers
 * work in flight including review and sign-off; `done` is `completed` ONLY. Cancelled and archived
 * tasks are in `total` and in no bucket — calling a cancelled task "finished" would inflate somebody's
 * completion count with work that never happened.
 */
async function readTaskCounts(employeeId: string): Promise<TaskCounts> {
  const r = rows(await db.execute(sql`
    SELECT COUNT(*) FILTER (WHERE ${CANON} IN ('draft', 'assigned', 'accepted'))::int        AS open_count,
           COUNT(*) FILTER (WHERE ${CANON} IN ('in_progress', 'under_review', 'approved'))::int AS in_progress_count,
           COUNT(*) FILTER (WHERE ${CANON} = 'blocked')::int                                 AS blocked_count,
           COUNT(*) FILTER (WHERE ${CANON} = 'completed')::int                               AS done_count,
           COUNT(*) FILTER (WHERE ${IS_OVERDUE})::int                                        AS overdue_count,
           COUNT(*)::int AS total_count
      FROM employee_tasks t
     WHERE ${employeeFilter({ employeeId }, sql`t.employee_id`)}`))[0];
  if (!r) return { ...EMPTY_COUNTS };
  return {
    open: Number(r.open_count) || 0,
    inProgress: Number(r.in_progress_count) || 0,
    blocked: Number(r.blocked_count) || 0,
    done: Number(r.done_count) || 0,
    overdue: Number(r.overdue_count) || 0,
    total: Number(r.total_count) || 0,
  };
}

/** Headline numbers for one person. Same scoping rule as listMyTasks: employeeId from the session. */
export async function taskCounts(employeeId: string): Promise<TaskCounts> {
  try {
    await ensureTaskSchema();
    return await readTaskCounts(employeeId);
  } catch (e: any) {
    logFail('taskCounts', e);
    return { ...EMPTY_COUNTS };
  }
}

/** One person's line on a load view: what they are still carrying, and how much of it is late. */
export interface TaskLoadRow extends TaskCounts {
  employeeId: string;
  /** open + inProgress + blocked. Everything still owed, in one number a column can sort on. */
  active: number;
}

export interface TaskLoadView {
  /** False means the read did not happen. An empty `rows` with ok:true means genuinely no tasks. */
  ok: boolean;
  rows: TaskLoadRow[];
  /** The same objects, keyed by employee id, so a caller joining to a roster does no scanning. */
  byEmployee: Record<string, TaskLoadRow>;
}

/**
 * THE SAME COUNTS AS taskCounts(), FOR A BATCH OF PEOPLE, IN ONE QUERY.
 *
 * WHY IT LIVES HERE. A load view over a whole roster needs one row per person, and the only two ways
 * to get that were N calls to taskCounts() — forty-two round trips for forty-two employees — or a
 * fresh SELECT over employee_tasks written on the surface that needed it. The second is the one that
 * costs: it would be a FIFTH reader of these rows with its own idea of what "open" and "overdue"
 * mean, and the day CANON gains a status the surface would go on filing it somewhere else. So the
 * aggregate is written once, here, beside CANON and IS_OVERDUE, from the SAME two fragments
 * readTaskCounts() uses. There is one definition of a late task in this codebase and this shares it.
 *
 * IT IS NOT SCOPED, AND THAT IS THE CALLER'S JOB. taskCounts() takes an employeeId the session
 * already established; this takes a LIST, so the list is the scope. Every caller must pass ids it has
 * already established the viewer may see — the same contract allocationFor() states in projects.ts —
 * and an empty list returns an empty answer rather than everybody.
 *
 * ok:false ON FAILURE, NEVER AN EMPTY ROSTER. "Nobody has any work" and "we could not read the work"
 * are opposite facts, and a load view that renders the second as the first tells a founder their
 * whole company is idle.
 */
export async function taskLoadFor(employeeIds: string[]): Promise<TaskLoadView> {
  const ids = Array.from(
    new Set((employeeIds || []).map((v) => String(v || '').trim()).filter((v) => UUID_RE.test(v))),
  );
  if (ids.length === 0) return { ok: true, rows: [], byEmployee: {} };

  try {
    await ensureTaskSchema();
    // Individual placeholders, never = ANY($jsArray): postgres-js rejects a JS array on the right of
    // ANY on this driver ("op ANY/ALL (array) requires array on right side").
    const idList = sql.join(ids.map((v) => sql`${v}`), sql`, `);
    const list = rows(await db.execute(sql`
      SELECT t.employee_id::text AS employee_id,
             COUNT(*) FILTER (WHERE ${CANON} IN ('draft', 'assigned', 'accepted'))::int           AS open_count,
             COUNT(*) FILTER (WHERE ${CANON} IN ('in_progress', 'under_review', 'approved'))::int AS in_progress_count,
             COUNT(*) FILTER (WHERE ${CANON} = 'blocked')::int                                    AS blocked_count,
             COUNT(*) FILTER (WHERE ${CANON} = 'completed')::int                                  AS done_count,
             COUNT(*) FILTER (WHERE ${IS_OVERDUE})::int                                           AS overdue_count,
             COUNT(*)::int AS total_count
        FROM employee_tasks t
       WHERE t.employee_id::text IN (${idList})
       GROUP BY t.employee_id`));

    const byEmployee: Record<string, TaskLoadRow> = {};
    // Every id asked for gets a row, including the ones with no tasks at all. A person missing from
    // the GROUP BY has nothing assigned, and that is a fact worth rendering, not a row to drop.
    for (const id of ids) {
      byEmployee[id] = { ...EMPTY_COUNTS, employeeId: id, active: 0 };
    }
    for (const r of list) {
      const id = String(r.employee_id || '').trim();
      if (!byEmployee[id]) continue;
      const open = Number(r.open_count) || 0;
      const inProgress = Number(r.in_progress_count) || 0;
      const blocked = Number(r.blocked_count) || 0;
      byEmployee[id] = {
        employeeId: id,
        open,
        inProgress,
        blocked,
        done: Number(r.done_count) || 0,
        overdue: Number(r.overdue_count) || 0,
        total: Number(r.total_count) || 0,
        active: open + inProgress + blocked,
      };
    }
    return { ok: true, rows: ids.map((id) => byEmployee[id]), byEmployee };
  } catch (e: any) {
    logFail('taskLoadFor', e);
    return { ok: false, rows: [], byEmployee: {} };
  }
}

/**
 * Comments on one task, for anyone who may see the task: the assignee, the assigner, a collaborator
 * of any role, or the department lead. Anyone else gets an empty list.
 *
 * WIDENED IN THE SECOND PASS. It used to be the assignee and the assigner only, which predates
 * collaborators existing at all — a reviewer who could not read the conversation could not review
 * anything. The clause is the same visibleToSql() the detail view uses, so there is one definition of
 * "may see this task" and not two that drift.
 */
export async function listComments(taskId: string, viewerUserId: string): Promise<TaskComment[]> {
  try {
    await ensureTaskSchema();
    return rows(await db.execute(sql`
      SELECT c.id, c.task_id, c.author_user_id, c.body, c.created_at,
             ${nameOfUser(sql`c.author_user_id`)} AS author_name
        FROM employee_task_comments c
        JOIN employee_tasks t ON t.id = c.task_id
       WHERE ${eq(sql`c.task_id`, taskId)} AND ${visibleToSql(viewerUserId)}
       ORDER BY c.created_at ASC
       LIMIT 200`)).map((r: any) => ({
        id: r.id,
        taskId: r.task_id,
        authorUserId: r.author_user_id,
        authorName: r.author_name ?? null,
        body: r.body,
        createdAt: String(r.created_at),
      }));
  } catch (e: any) {
    logFail('listComments', e);
    return [];
  }
}

/** Who is on a task, for anyone who may see the task. Same clause, same reason. */
export async function listCollaborators(taskId: string, viewerUserId: string): Promise<TaskCollaborator[]> {
  try {
    await ensureTaskSchema();
    return rows(await db.execute(sql`
      SELECT col.id, col.task_id, col.user_id, col.role, col.added_by_user_id, col.added_at,
             ${nameOfUser(sql`col.user_id`)} AS person_name
        FROM employee_task_collaborators col
        JOIN employee_tasks t ON t.id = col.task_id
       WHERE ${eq(sql`col.task_id`, taskId)} AND ${visibleToSql(viewerUserId)}
       ORDER BY col.added_at ASC
       LIMIT 200`)).map((r: any) => {
        const role = (TASK_COLLABORATOR_ROLES.indexOf(String(r.role) as TaskCollaboratorRole) >= 0
          ? String(r.role) : 'watcher') as TaskCollaboratorRole;
        return {
          id: String(r.id),
          taskId: String(r.task_id),
          userId: String(r.user_id),
          name: r.person_name ?? null,
          role,
          roleLabel: COLLABORATOR_ROLE_LABELS[role],
          addedByUserId: r.added_by_user_id ?? null,
          addedAt: r.added_at ? String(r.added_at) : null,
        };
      });
  } catch (e: any) {
    logFail('listCollaborators', e);
    return [];
  }
}

/**
 * The full board row list for one viewer: the task, and the roles that viewer holds on it, resolved
 * by the database in the same statement. Nothing downstream may claim a role this did not return.
 */
const VIEWER_ROLE_COLUMNS = (viewer: string): SQL => sql`
  ${isAssigneeSql(viewer)} AS is_assignee,
  ${isAssignerSql(viewer)} AS is_assigner,
  ${isLeadSql(viewer)} AS is_lead,
  COALESCE((SELECT string_agg(DISTINCT c.role, ',')
              FROM employee_task_collaborators c
             WHERE c.task_id = t.id AND c.user_id::text = ${viewer}), '') AS collab_roles`;

/** The board/detail column list. Names the second-pass columns, so it is used only by new surfaces. */
const BOARD_TASK_COLUMNS = sql`
  t.id, t.employee_id, t.assigned_by_user_id, t.title, t.description, t.priority,
  t.due_on, t.created_at, t.updated_at, t.completed_at, t.blocked_reason, t.cancel_reason,
  t.status_changed_at,
  ${CANON} AS canonical_status,
  ${IS_OVERDUE} AS is_overdue,
  ${nameOfUser(sql`t.assigned_by_user_id`)} AS assigned_by_name,
  (SELECT COUNT(*)::int FROM employee_task_comments c WHERE c.task_id = t.id) AS comment_count,
  (SELECT COUNT(*)::int FROM employee_task_collaborators c WHERE c.task_id = t.id) AS collaborator_count,
  (SELECT e.full_name FROM hr_employees e WHERE e.id = t.employee_id
    ORDER BY e.is_active DESC, e.created_at DESC LIMIT 1) AS employee_name,
  (t.assigned_by_user_id IS NOT NULL
   AND t.assigned_by_user_id = (SELECT e.user_id FROM hr_employees e WHERE e.id = t.employee_id))
    AS self_assigned`;

/**
 * The detail view's columns: the board's, plus the assignee's department KEY.
 *
 * A separate fragment rather than an extra line in BOARD_TASK_COLUMNS, because that one runs once
 * per row for a whole department on /portal/tasks and this is wanted once, on one task. The board
 * does not render a department and must not pay a correlated subquery per card for it.
 *
 * Only the key is read here. The NAME is looked up afterwards, in its own try/catch — the same split
 * workspace-access.ts makes, and for the same reason: a department name is a label, not a
 * permission, and losing the whole task detail because `departments` could not be read would be the
 * wrong failure. `department_id` is a UUID in db/hr-schema.sql and a varchar(50) slug in
 * src/lib/db/schema.ts, so it is carried as text and never cast.
 */
const DETAIL_TASK_COLUMNS = sql`${BOARD_TASK_COLUMNS},
  (SELECT e.department_id FROM hr_employees e WHERE e.id = t.employee_id
    ORDER BY e.is_active DESC, e.created_at DESC LIMIT 1) AS employee_department_id`;

/**
 * ONE task, with its comments and the people on it — or nothing, if this viewer may not see it.
 *
 * The visibility decision is a WHERE clause (visibleToSql), not a filter applied to a row that has
 * already been read. src/pages/admin/users/[id].astro is the shape being avoided: it SELECTs the
 * target first and redirects afterwards, which means the data was in memory before the check ran.
 *
 * Returns `ok:false` with a reason rather than a bare null, because "you may not see this" and "the
 * database did not answer" must not render the same sentence at somebody.
 */
export async function getTaskView(taskId: string, viewerUserId: string): Promise<TaskDetailView> {
  const viewer = String(viewerUserId || '').trim();
  // ok:false, not ok:true with nothing in it. No read happened, so "there is no such task" is not a
  // fact this function is in a position to state.
  if (!viewer || !String(taskId || '').trim()) {
    return { ok: false, reason: 'no-viewer', detail: null };
  }

  try {
    await ensureTaskSchema();

    const row = rows(await db.execute(sql`
      SELECT ${DETAIL_TASK_COLUMNS}, ${VIEWER_ROLE_COLUMNS(viewer)}
        FROM employee_tasks t
       WHERE ${eq(sql`t.id`, taskId)}
         AND ${visibleToSql(viewer)}
       LIMIT 1`))[0];

    if (!row) return { ok: true, reason: 'not-visible', detail: null };

    const task = mapBoardTask(row);
    const [comments, collaborators] = await Promise.all([
      listComments(taskId, viewer),
      listCollaborators(taskId, viewer),
    ]);

    // The label, allowed to fail on its own. See the note on DETAIL_TASK_COLUMNS.
    const deptId = row.employee_department_id === null || row.employee_department_id === undefined
      ? null
      : String(row.employee_department_id).trim() || null;
    let department: TaskDepartment | null = deptId ? { id: deptId, name: null } : null;
    if (department) {
      try {
        const d = rows(await db.execute(sql`
          SELECT name FROM departments WHERE id::text = ${department.id} LIMIT 1`))[0];
        if (d?.name) department.name = String(d.name);
      } catch (e: any) {
        logFail('getTaskView department', e);
      }
    }

    return {
      ok: true,
      reason: 'ok',
      detail: {
        task,
        comments,
        collaborators,
        viewerRoles: task.viewerRoles,
        // Everyone who can see it can say something about it. That IS the watcher's whole right.
        viewerMayComment: task.viewerRoles.length > 0,
        department,
      },
    };
  } catch (e: any) {
    logFail('getTaskView', e);
    return { ok: false, reason: 'lookup-failed', detail: null };
  }
}

/**
 * One task with its comments, or null if the viewer may not see it.
 *
 * Thin wrapper over getTaskView. Note that a database failure also lands as null here, which is why
 * getTaskView exists: a page that must distinguish "no such task" from "we could not read" should
 * call that one and render two different sentences.
 */
export async function getTask(taskId: string, viewerUserId: string): Promise<TaskDetail | null> {
  return (await getTaskView(taskId, viewerUserId)).detail;
}

// ---------------------------------------------------------------------------------------------
// THE ACTIVITY TRAIL. What was done to this task, by whom, in what capacity, and when.
//
// WHY IT IS READ FROM audit_log AND NOT FROM THE TASK ROW. employee_tasks carries the CURRENT
// status and status_changed_at, which answers "where is it now" and nothing else. Who moved it out
// of `under_review` three weeks ago, whether the approver or the lead signed it off, and what reason
// was given when it was blocked are only in the audit records the writes above already emit. That is
// the difference between a status field and a defensible record.
//
// THE VISIBILITY CLAUSE IS THE SAME ONE. The read joins employee_tasks and carries visibleToSql(),
// so history is readable exactly by the people who may read the task — decided in the WHERE clause,
// not filtered afterwards. Calling this without being able to see the task returns nothing.
//
// WHAT IT IS NOT: A COMPLETE LOG, AND NOTHING HERE MAY CLAIM OTHERWISE.
//   1. logAudit() swallows its own failures (src/lib/audit.ts:21) — by design, so a task write is
//      never lost because the audit insert failed. The consequence is that a move CAN have happened
//      with no record of it here.
//   2. addComment() is not audited at all. Comments are their own list; the trail does not repeat
//      them, and a screen must not describe this as "everything that happened".
//   3. Nothing before the audit call existed is in here, and old rows are never backfilled.
// Word the heading accordingly: it records status changes, changes to the time allowed (setTaskTime,
// from the fourth pass) and changes to who is on the task.
// ---------------------------------------------------------------------------------------------

/** One row of the trail, already turned into the words a screen renders. */
export interface TaskActivityEntry {
  actorName: string;
  /** The capacity they acted in AS RECORDED AT THE TIME, not as it stands today. */
  actorRole: string | null;
  /** A verb phrase: 'created this task', 'moved this task'. */
  action: string;
  /** Previous and new value. Raw status keys when kind is 'status' — a badge derives its own word. */
  from: string | null;
  to: string | null;
  kind: 'status' | 'text';
  note: string | null;
  at: string;
}

export interface TaskActivityView {
  /** False means the trail was not read. An empty trail with ok:true means there is genuinely
   *  nothing recorded — never render "nothing has happened" on a failed read. */
  ok: boolean;
  reason: 'ok' | 'no-viewer' | 'lookup-failed';
  entries: TaskActivityEntry[];
}

/**
 * The actor's own roles, as a phrase. Reads ACTOR_ROLE_LABELS so the trail says "the department
 * lead" in the same words canTransition() uses when it refuses somebody.
 *
 * WHICH KEY HOLDS THEM DEPENDS ON THE ACTION, and getting it wrong would put a false capacity next
 * to a person's name. moveTask writes the actor's roles as `roles`; addCollaborator and
 * removeCollaborator write them as `byRoles`, and removeCollaborator's `roles` is something else
 * entirely — the roles that were REMOVED from the target. Each branch below names its own key.
 */
const roleLabelsOf = (v: any): string | null => {
  const list = Array.isArray(v) ? v : (v ? [v] : []);
  const names: string[] = [];
  for (const raw of list) {
    const label = ACTOR_ROLE_LABELS[String(raw) as TaskActorRole];
    if (label && names.indexOf(label) < 0) names.push(label);
  }
  return names.length > 0 ? names.join(' and ') : null;
};

const collabRoleLabel = (v: any): string => {
  const key = String(v || '').trim().toLowerCase() as TaskCollaboratorRole;
  return COLLABORATOR_ROLE_LABELS[key] || String(v || '').trim() || 'a role we no longer use';
};

const mapActivity = (r: any): TaskActivityEntry => {
  // jsonb comes back as an object; a null column and a legacy string both fall back to {}.
  const diff: any = (r.diff && typeof r.diff === 'object' && !Array.isArray(r.diff)) ? r.diff : {};
  const action = String(r.action || '').trim();
  const at = String(r.created_at);
  // A name is not a permission and its absence is not an error — hr_employees may simply carry no
  // row for that account. Never render a bare UUID at somebody.
  const actorName = String(r.actor_name || '').trim() || 'Someone whose name is not on record';
  const targetName = String(r.target_name || '').trim();
  const base = { actorName, at, from: null as string | null, to: null as string | null };

  if (action === 'task.assign') {
    const to = canonicalStatus(diff.status);
    const bits: string[] = [];
    if (diff.priority && String(diff.priority) !== 'normal') bits.push('Priority ' + String(diff.priority) + '.');
    if (diff.dueOn) bits.push('Due ' + String(diff.dueOn).slice(0, 10) + '.');
    // Written by createTask() and createProjectTask() since the fourth pass; absent on older rows.
    const allowedUs = parseStoredUs(diff.allocatedUs);
    if (allowedUs !== null) bits.push('Time allowed ' + formatTimeAllowed(allowedUs) + '.');
    else if (diff.timeException) bits.push('No set time: ' + String(diff.timeException));
    return {
      ...base,
      actorRole: ACTOR_ROLE_LABELS.assigner,
      action: 'created this task',
      to,
      kind: 'status',
      note: bits.length > 0 ? bits.join(' ') : null,
    };
  }

  if (action === 'task.status' || action === 'task.complete') {
    return {
      ...base,
      actorRole: roleLabelsOf(diff.roles),
      action: 'moved this task',
      from: canonicalStatus(diff.from),
      to: canonicalStatus(diff.to),
      kind: 'status',
      // moveTask only stores a reason for the statuses that demand one; null everywhere else.
      note: diff.reason ? String(diff.reason) : null,
    };
  }

  if (action === 'task.duration.set') {
    // setTaskTime() writes the actor's roles as `roles`, and the values before and after as
    // { allocatedUs, exception } each.
    const before: any = diff.from && typeof diff.from === 'object' ? diff.from : {};
    const after: any = diff.to && typeof diff.to === 'object' ? diff.to : {};
    const words = (v: any): string | null => {
      const us = parseStoredUs(v.allocatedUs);
      if (us !== null) return formatTimeAllowed(us);
      return v.exception ? 'No set time' : null;
    };
    const was = words(before);
    const notes: string[] = [];
    if (parseStoredUs(after.allocatedUs) === null && after.exception) notes.push('No set time: ' + String(after.exception));
    if (diff.reason) notes.push('Why it changed: ' + String(diff.reason));
    return {
      ...base,
      actorRole: roleLabelsOf(diff.roles),
      action: was ? 'changed the time allowed' : 'set the time allowed',
      from: was,
      to: words(after),
      kind: 'text',
      note: notes.length > 0 ? notes.join(' ') : null,
    };
  }

  if (action === 'task.time.ask' || action === 'task.time.decline' || action === 'task.time.withdraw'
    || action === 'task.time.approve') {
    // The fifth pass writes the actor's roles as `roles`, what the request asked for as `asked`, and what
    // the task carried when it was asked as `from`, each { allocatedUs, dueOn }. No reason and no note is
    // ever in these records, so none is shown: they are read on the task's page, by the people they are for.
    const point = (v: any): { us: number | null; dueOn: string | null } => {
      const o: any = v && typeof v === 'object' ? v : {};
      return { us: parseStoredUs(o.allocatedUs), dueOn: isoDay(o.dueOn) };
    };
    const asked = point(diff.asked);
    const from = point(diff.from);
    const what = askWords(asked, { us: from.us, exception: null, dueOn: from.dueOn });
    const verb = action === 'task.time.ask' ? 'asked for more time'
      : action === 'task.time.approve' ? 'approved more time'
        : action === 'task.time.decline' ? 'declined a request for more time'
          : 'withdrew a request for more time';
    let note: string | null = null;
    if (action === 'task.time.approve') {
      const bits: string[] = [];
      if (asked.us !== null) bits.push('Time allowed now ' + formatTimeAllowed(asked.us) + '.');
      if (asked.dueOn !== null) bits.push('Due ' + dayWords(asked.dueOn) + '.');
      note = bits.length > 0 ? bits.join(' ') : null;
    } else if (what) {
      note = (action === 'task.time.ask' ? 'Asked for ' : 'It asked for ') + what + '.';
    }
    return { ...base, actorRole: roleLabelsOf(diff.roles), action: verb, kind: 'text', note };
  }

  if (action === 'task.collaborator.add') {
    return {
      ...base,
      actorRole: roleLabelsOf(diff.byRoles),
      action: targetName ? 'added ' + targetName : 'added someone whose name is not on record',
      to: collabRoleLabel(diff.role),
      kind: 'text',
      note: null,
    };
  }

  if (action === 'task.collaborator.remove') {
    const removed = (Array.isArray(diff.roles) ? diff.roles : []).map(collabRoleLabel).join(', ');
    return {
      ...base,
      actorRole: roleLabelsOf(diff.byRoles),
      action: diff.selfRemoval === true
        ? 'took themselves off this task'
        : 'took ' + (targetName || 'someone whose name is not on record') + ' off this task',
      from: removed || null,
      kind: 'text',
      note: null,
    };
  }

  // An action this function has not been taught. Shown as itself rather than dropped: a trail that
  // silently omits what it does not recognise is worse than one that shows a bare verb, because the
  // reader cannot tell the difference between "nothing happened" and "we hid it".
  return { ...base, actorRole: null, action: action || 'did something we no longer have a name for', kind: 'text', note: null };
};

/**
 * The trail for one task, oldest first.
 *
 * Chronological rather than newest-first on purpose: this is read months later to reconstruct what
 * happened in order, and a history that runs backwards has to be read backwards.
 *
 * Both name lookups compare as TEXT and cast nothing. `diff->>'userId'` is whatever was written into
 * a jsonb blob; `(...)::uuid` on it would throw on the render path the first time anything put a
 * non-uuid there, and a page that cannot render is a worse outcome than a name that resolves to null.
 */
export async function listTaskActivity(
  taskId: string,
  viewerUserId: string,
  limit = 200,
): Promise<TaskActivityView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer || !String(taskId || '').trim()) return { ok: false, reason: 'no-viewer', entries: [] };

  try {
    await ensureTaskSchema();

    const list = rows(await db.execute(sql`
      SELECT a.action, a.diff, a.created_at,
             ${nameOfUser(sql`a.user_id`)} AS actor_name,
             (SELECT n.full_name FROM hr_employees n
               WHERE n.user_id::text = a.diff->>'userId'
               ORDER BY n.is_active DESC, n.created_at DESC
               LIMIT 1) AS target_name
        FROM audit_log a
        JOIN employee_tasks t ON t.id::text = a.entity_id
       WHERE a.entity = 'employee_task'
         AND ${eq(sql`a.entity_id`, taskId)}
         AND ${visibleToSql(viewer)}
       ORDER BY a.created_at ASC
       LIMIT ${Math.min(Math.max(limit, 1), 500)}`)).map(mapActivity);

    return { ok: true, reason: 'ok', entries: list };
  } catch (e: any) {
    logFail('listTaskActivity', e);
    // ok:false, never an empty trail presented as fact. "Nothing has been done to this task" is a
    // claim about a record, and a failed read is not in a position to make it.
    return { ok: false, reason: 'lookup-failed', entries: [] };
  }
}

/**
 * EVERYTHING THIS VIEWER MAY SEE, GROUPED FOR THE BOARD, IN ONE QUERY.
 *
 * One query, not one per column. Ten SELECTs — one per status — would be ten round trips that can
 * disagree with each other: a task moved between the third and the seventh appears twice or not at
 * all, and the board shows a state that never existed. One statement, grouped in memory afterwards,
 * cannot do that.
 *
 * The scope is the same four routes as getTask, decided in the WHERE clause. An unresolvable viewer
 * gets an empty board, never everyone's.
 */
export async function listBoard(
  viewerUserId: string,
  opts: {
    assigneeEmployeeId?: string | null;
    priority?: string | null;
    overdueOnly?: boolean;
    includeArchived?: boolean;
    limit?: number;
  } = {},
): Promise<BoardView> {
  const viewer = String(viewerUserId || '').trim();

  const wantedPriority = String(opts.priority || '').trim().toLowerCase();
  const priority: TaskPriority | null =
    PRIORITIES.indexOf(wantedPriority as TaskPriority) >= 0 ? (wantedPriority as TaskPriority) : null;
  // An unusable filter is DROPPED and SAID OUT LOUD. Applying nothing while the chip still reads
  // "Urgent" would show a full board under a label claiming it is filtered.
  const notice = wantedPriority && !priority
    ? 'That priority is not one we track, so the board is not filtered by priority.'
    : null;

  const assignee = String(opts.assigneeEmployeeId || '').trim() || null;
  const overdueOnly = opts.overdueOnly === true;
  const includeArchived = opts.includeArchived === true;

  const filters: BoardFilters = {
    assigneeEmployeeId: assignee,
    priority,
    overdueOnly,
    includeArchived,
  };

  const columnsFor = (list: BoardTask[]): BoardColumn[] => {
    const shown = TASK_STATUSES.filter((s) => includeArchived || s !== 'archived');
    return shown.map((status) => {
      const tasks = list.filter((t) => t.status === status);
      return { status, label: STATUS_LABELS[status], count: tasks.length, tasks };
    });
  };

  // An unresolvable viewer sees nothing — and the board is told the read did not happen, so it
  // renders "we could not load this" rather than an empty board that reads as "no work exists".
  if (!viewer) {
    return { ok: false, reason: 'no-viewer', columns: columnsFor([]), tasks: [], total: 0, overdue: 0, filters, notice };
  }

  try {
    await ensureTaskSchema();

    const assigneeClause = assignee ? sql`AND ${eq(sql`t.employee_id`, assignee)}` : sql``;
    const priorityClause = priority ? sql`AND t.priority = ${priority}` : sql``;
    const overdueClause = overdueOnly ? sql`AND ${IS_OVERDUE}` : sql``;
    const archivedClause = includeArchived ? sql`` : sql`AND ${CANON} <> 'archived'`;
    const limit = Math.min(Math.max(Number(opts.limit) || 400, 1), 1000);

    // Open work first, as every other list here reads it. Ordered by due date alone, finished work,
    // which has the oldest dates, filled the LIMIT on a busy board and pushed current and late work
    // off it, so the columns and the late tally disagreed with every screen that counts all rows.
    const list = rows(await db.execute(sql`
      SELECT ${BOARD_TASK_COLUMNS}, ${VIEWER_ROLE_COLUMNS(viewer)}
        FROM employee_tasks t
       WHERE ${visibleToSql(viewer)}
         ${assigneeClause}
         ${priorityClause}
         ${overdueClause}
         ${archivedClause}
       ORDER BY ${isClosedSql(sql`t.status`)}, (t.due_on IS NULL), t.due_on ASC,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                t.created_at DESC
       LIMIT ${limit}`)).map(mapBoardTask);

    return {
      ok: true,
      reason: 'ok',
      columns: columnsFor(list),
      tasks: list,
      total: list.length,
      overdue: list.filter((t) => t.isOverdue).length,
      filters,
      notice,
    };
  } catch (e: any) {
    logFail('listBoard', e);
    // Fail closed AND say so. An empty board rendered as fact would tell a lead their department has
    // no work in flight.
    return { ok: false, reason: 'lookup-failed', columns: columnsFor([]), tasks: [], total: 0, overdue: 0, filters, notice };
  }
}

// ---------------------------------------------------------------------------------------------
// Writes. Every one of them re-derives the actor's authority inside the statement that writes.
// ---------------------------------------------------------------------------------------------

/**
 * WHO `assigner` MAY PUT WORK ON, as the predicate over hr_employees e that createTask() and
 * createProjectTask() insert under and that the suggestion for an assignee is read under. One function, so the
 * three cannot drift apart.
 *
 * Without a project: the people-under scope (src/lib/workforce/people-under.ts), across the whole organisation
 * when the SESSION user is the assigner and may manage employee records (`actor`, ignored unless its id is the
 * assigner's). With a project: that scope without the organisation-wide arm, or anybody when the assigner runs
 * that project, as createProjectTask() has always allowed.
 */
async function assignScope(input: {
  assigner: string;
  actor?: any;
  scopeDepartmentId?: string | null;
  projectId?: string | null;
}) {
  const { assignableScopeSql, engagedSql, orgGraphReady, endedEngagements } = await import('@/lib/workforce/people-under');
  const assigner = input.assigner;
  const project = String(input.projectId || '').trim();
  let orgWide = false;
  if (!project && input.actor && String(input.actor.id || '').trim() === assigner) {
    const { can } = await import('@/lib/auth/permissions');
    orgWide = can(input.actor, 'employee.manage');
  }
  const graphReady = await orgGraphReady();
  const under = assignableScopeSql({ viewerUserId: assigner, scopeDepartmentId: input.scopeDepartmentId || null, orgWide, graphReady });
  const scopeSql = project
    ? sql`(
           ${under}
           OR ${runsProjectSql(assigner, project)}
         )`
    : under;
  return { scopeSql, engagedSql, endedEngagements };
}

/**
 * Put a task on someone's list.
 *
 * The INSERT is written as INSERT ... SELECT so that the right to assign is evaluated by the
 * database, in the same statement, against the target's own row. There is no read-then-write gap
 * for a concurrent change to slip through, and no code path where a caller's claim about who they
 * are is believed. If the SELECT matches nothing the INSERT writes nothing and the refusal is the
 * same sentence whether the employee does not exist, is inactive, or simply is not theirs to assign.
 *
 * `scopeDepartmentId` is the department-head route and must come from gate.scopeDepartmentId; when
 * it is absent the clause is not in the statement at all.
 */
export async function createTask(input: {
  employeeId: string;
  assignedByUserId: string;
  title: string;
  description?: string | null;
  priority?: TaskPriority;
  dueOn?: string | null;
  scopeDepartmentId?: string | null;
  /** 'draft' keeps it off the assignee's list until it is deliberately assigned. Defaults to assigned. */
  status?: 'draft' | 'assigned';
  ipAddress?: string | null;
  /**
   * The SESSION user, when it is the assigner. Used for one question only — may they manage employee
   * records, which lets them assign to anybody — and ignored unless its id IS assignedByUserId, so a
   * caller cannot borrow somebody else's authority by passing their object.
   */
  actor?: any;
  /**
   * The time allowed, or no set time with the reason. Pass it only after taskTimeReadiness() answered
   * 'ready': it makes the statement name the columns the fourth pass adds. Absent, the task is created
   * exactly as before, with nothing set.
   */
  time?: TimeChoice | null;
  /**
   * Why the time allowed is outside the range suggested from finished work (the seventh pass). Read only when
   * it is: a reason typed for a time inside the range is not stored.
   */
  overrideReason?: string | null;
}): Promise<{ ok: boolean; id?: string; error?: string; suggestion?: TimeSuggestion | null; departmentName?: string | null }> {
  const title = (input.title || '').trim();
  const assigner = String(input.assignedByUserId || '').trim();
  const employeeId = String(input.employeeId || '').trim();

  if (title.length < 3) return { ok: false, error: 'Give the task a title.' };
  if (!employeeId || !assigner) return { ok: false, error: NOT_AVAILABLE };
  // The value goes into a ::uuid cast below, where a malformed string throws rather than refuses.
  if (!UUID_RE.test(assigner)) return { ok: false, error: NOT_AVAILABLE };

  const priority: TaskPriority = PRIORITIES.indexOf(input.priority as TaskPriority) >= 0
    ? (input.priority as TaskPriority) : 'normal';

  const status: TaskStatus = input.status === 'draft' ? 'draft' : 'assigned';

  // A malformed date reaching a DATE column throws. Validate the shape here and refuse in words.
  const dueRaw = String(input.dueOn || '').trim();
  if (dueRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dueRaw)) {
    return { ok: false, error: 'Give the due date as YYYY-MM-DD, or leave it empty.' };
  }
  const dueOn = dueRaw || null;

  // The form checked it; it is checked again here, so no caller can hand in what the form would refuse.
  let time: TimeChoice | null = null;
  if (input.time) {
    const checked = checkTimeChoice(input.time);
    if (!checked.ok) return { ok: false, error: checked.error };
    time = checked.choice;
  }

  const scope = String(input.scopeDepartmentId || '').trim();

  try {
    await ensureTaskSchema();

    // THE SAME SCOPE THE BOARD DRAWS ITS PICKER FROM (src/lib/workforce/people-under.ts). This used to
    // be its own narrower clause — yourself, the reporting_manager_id column, your department — while
    // the board offered the whole company to anybody who manages employee records and everybody under
    // them through the Organization Graph. Every one of those picks came back "not available".
    const { scopeSql, engagedSql, endedEngagements } = await assignScope({
      assigner,
      actor: input.actor,
      scopeDepartmentId: scope || null,
    });

    // An internship that has ended (certificate issued, or its end date passed) still has an open
    // record until somebody closes it. Work is not put on it.
    const ended = await endedEngagements(employeeId);
    if (ended.ok && ended.ended.has(employeeId)) {
      return { ok: false, error: ENGAGEMENT_ENDED };
    }

    if (time) await ensureTaskTimeSchema();

    // THE SUGGESTION FROM FINISHED WORK (the seventh pass), read under the same scope as the INSERT below, so a
    // person this assigner may not put work on yields no suggestion and the INSERT refuses them as before. A
    // first time allowed outside its range needs a reason; nothing is written without one.
    let estimate: EstimateRecord | null = null;
    let override: string | null = null;
    if (time) {
      estimate = await estimateForWrite(assigner, (narrow) => assigneeTargetSql(employeeId, engagedSql(narrow), scopeSql));
      const s = estimate ? estimate.suggestion : null;
      const why = overrideReasonError(nothingSet(), time, s, input.overrideReason);
      if (why) return { ok: false, error: why, suggestion: s, departmentName: await departmentNameOf(estimate ? estimate.departmentId : null) };
      override = storedOverrideReason(nothingSet(), time, s, input.overrideReason);
    }

    const insert = async (narrow: boolean) => rows(await db.execute(insertTaskSql(
      sql`employee_id, assigned_by_user_id, title, description, priority, status, due_on`,
      sql`e.id, ${assigner}::uuid, ${title.slice(0, 300)},
             ${(input.description || '').trim().slice(0, 4000) || null},
             ${priority}, ${status}, ${dueOn}::date`,
      sql`FROM hr_employees e
       WHERE e.id::text = ${employeeId}
         AND ${engagedSql(narrow)}
         AND ${scopeSql}`,
      time,
      assigner,
      estimate,
      override,
    )))[0];

    let r: any;
    try {
      r = await insert(false);
    } catch (e: any) {
      // 42703: a lifecycle column (exit_date, employment_status) was never added on this database.
      // Ask again with is_active alone rather than refuse every assignment.
      if (String(e?.cause?.code || e?.code || '') !== '42703') throw e;
      r = await insert(true);
    }

    if (!r?.id) return { ok: false, error: NOT_AVAILABLE };

    await logAudit({
      userId: assigner,
      action: 'task.assign',
      entity: 'employee_task',
      entityId: String(r.id),
      diff: { employeeId: r.employee_id, title: title.slice(0, 300), priority, dueOn, status, ...timeDiff(time), ...estimateDiff(estimate, override) },
      ipAddress: input.ipAddress || undefined,
    });

    // SEED THE TWO OBVIOUS COLLABORATORS, and never at the cost of the task itself.
    //
    // The person who handed the work out is its approver by default — otherwise every task would
    // reach `under_review` with nobody entitled to sign it off, and only a department lead could
    // unstick it. Best-effort on purpose: base visibility (assignee, assigner, lead) does NOT come
    // from these rows, so a task with no collaborator rows is still readable and workable by exactly
    // the people it was before. A failure here is logged and the task still exists.
    await seedCollaborators(String(r.id), String(r.employee_id), assigner);

    return { ok: true, id: String(r.id) };
  } catch (e: any) {
    logFail('createTask', e);
    // Handed a time allowed on a database where the fourth pass is not there (undone after the page
    // checked): say that, rather than that something went wrong.
    if (time && (await timeNotSetUp(e))) return { ok: false, error: TIME_NOT_SET_UP };
    // logFail above already recorded e.cause.message. See WRITE_FAILED for why it is not echoed back.
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * Assignee -> 'assignee', assigner -> 'approver'. Never throws; the caller has already committed the
 * task and must not fail after the fact because a convenience row could not be written.
 */
async function seedCollaborators(taskId: string, employeeId: string, assignerUserId: string): Promise<void> {
  try {
    await db.execute(sql`
      INSERT INTO employee_task_collaborators (task_id, user_id, role, added_by_user_id)
      SELECT ${taskId}::uuid, e.user_id, 'assignee', ${assignerUserId}::uuid
        FROM hr_employees e
       WHERE e.id::text = ${employeeId}
         AND e.user_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM employee_task_collaborators c
                          WHERE c.task_id = ${taskId}::uuid AND c.user_id = e.user_id AND c.role = 'assignee')`);

    await db.execute(sql`
      INSERT INTO employee_task_collaborators (task_id, user_id, role, added_by_user_id)
      SELECT ${taskId}::uuid, ${assignerUserId}::uuid, 'approver', ${assignerUserId}::uuid
       WHERE NOT EXISTS (SELECT 1 FROM employee_task_collaborators c
                          WHERE c.task_id = ${taskId}::uuid AND c.user_id = ${assignerUserId}::uuid
                            AND c.role = 'approver')`);
  } catch (e: any) {
    logFail('createTask seedCollaborators', e);
  }
}

/** The status and the viewer's roles, read once, for a write that is about to be validated. */
interface TaskAccessSnapshot {
  id: string;
  employeeId: string;
  title: string;
  status: TaskStatus;
  roles: TaskActorRole[];
}

async function readTaskAccess(taskId: string, viewerUserId: string): Promise<TaskAccessSnapshot | null> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer) return null;

  const r = rows(await db.execute(sql`
    SELECT t.id, t.employee_id, t.title, ${CANON} AS canonical_status, ${VIEWER_ROLE_COLUMNS(viewer)}
      FROM employee_tasks t
     WHERE ${eq(sql`t.id`, taskId)}
       AND ${visibleToSql(viewer)}
     LIMIT 1`))[0];

  if (!r) return null;
  return {
    id: String(r.id),
    employeeId: String(r.employee_id),
    title: String(r.title || ''),
    status: canonicalStatus(r.canonical_status) || 'assigned',
    roles: rolesFromRow(r),
  };
}

/**
 * MOVE A TASK. The one write both the drag island and the no-JS form call.
 *
 * Three things have to be true and all three are checked before anything is written: the transition
 * exists in the graph, this actor holds a role allowed to walk it, and any status that demands a
 * reason has one. A refusal comes back as a sentence — an invalid move is REFUSED, never quietly
 * written and never silently ignored, because a status field that accepts anything is a shared text
 * box and not a workflow.
 *
 * THE READ AND THE WRITE CANNOT DISAGREE. The UPDATE carries three guards of its own: the id, the
 * status it was validated against (`${CANON} = from`, so a concurrent move makes this one write zero
 * rows rather than overwrite it), and actorHasAnyRoleSql() for exactly the roles this edge allows. A
 * role removed between the read and the write cannot be spent, and a task somebody else moved in the
 * meantime is reported as moved rather than clobbered.
 */
export async function moveTask(
  taskId: string,
  actorUserId: string,
  toStatus: AnyTaskStatus | string,
  opts: { reason?: string | null; ipAddress?: string | null } = {},
): Promise<{ ok: boolean; status?: TaskStatus; changed?: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const to = canonicalStatus(toStatus);

  if (!to) return { ok: false, error: 'That is not a status we track.' };
  if (!actor || !String(taskId || '').trim()) return { ok: false, error: NOT_AVAILABLE };

  const reason = String(opts.reason || '').trim();

  try {
    await ensureTaskSchema();

    const snap = await readTaskAccess(taskId, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };

    // Dropping a card back in the column it came from is not an error and must not be reported as
    // one. Nothing is written and nothing is audited, because nothing happened.
    if (snap.status === to) return { ok: true, status: to, changed: false };

    const check = canTransition(snap.status, to, snap.roles);
    if (!check.ok) return { ok: false, error: check.reason || NOT_AVAILABLE };

    if (statusNeedsReason(to) && reason.length < REASON_MIN) {
      return {
        ok: false,
        error: to === 'blocked'
          ? 'Say what is blocking it, so someone can unblock it.'
          : 'Say why it is being cancelled, so the record explains itself later.',
      };
    }

    const allowedRoles = TRANSITIONS[snap.status]?.[to] || [];
    if (allowedRoles.length === 0) return { ok: false, error: NOT_AVAILABLE };

    // Reaching `completed` stamps completed_at; leaving it clears it, so a reopened task does not
    // keep claiming a completion date that no longer happened. The two reason columns work the same
    // way: a task that is no longer blocked must not still show why it once was.
    const completedAt = to === 'completed' ? sql`NOW()` : sql`NULL`;
    const blockedReason = to === 'blocked' ? sql`${reason.slice(0, 2000)}` : sql`NULL`;
    const cancelReason = to === 'cancelled' ? sql`${reason.slice(0, 2000)}` : sql`NULL`;

    const r = rows(await db.execute(sql`
      UPDATE employee_tasks AS t
         SET status = ${to},
             blocked_reason = ${blockedReason},
             cancel_reason = ${cancelReason},
             completed_at = ${completedAt},
             status_changed_at = NOW(),
             updated_at = NOW()
       WHERE ${eq(sql`t.id`, taskId)}
         AND ${CANON} = ${snap.status}
         AND ${actorHasAnyRoleSql(actor, allowedRoles)}
      RETURNING t.id, t.employee_id, t.title`))[0];

    if (!r?.id) {
      // Zero rows after the checks passed means the row changed underneath us — a colleague moved
      // the same card. Say that, rather than "not available", which would read as a permission
      // problem and send somebody to ask for access they already have.
      return { ok: false, error: 'That task changed while this page was open. Reload it and try again.' };
    }

    await logAudit({
      userId: actor,
      action: to === 'completed' ? 'task.complete' : 'task.status',
      entity: 'employee_task',
      entityId: String(r.id),
      diff: {
        employeeId: r.employee_id,
        title: r.title,
        from: snap.status,
        to,
        roles: snap.roles,
        reason: statusNeedsReason(to) ? reason.slice(0, 2000) : null,
      },
      ipAddress: opts.ipAddress || undefined,
    });

    return { ok: true, status: to, changed: true };
  } catch (e: any) {
    logFail('moveTask', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * Move a task's status — the original signature, still exactly what src/pages/portal/employee.astro
 * posts to.
 *
 * It speaks the four legacy values ('open', 'in_progress', 'blocked', 'done'), which
 * canonicalStatus() maps onto the real ones before moveTask validates the transition. Behaviour that
 * page relies on is unchanged: the assignee and the assigner can still start, block and finish work
 * from their phone, and `blocked` still demands a stated cause. What is new is that a move the
 * workflow does not allow now comes back as a sentence explaining who may make it, instead of being
 * written because nobody was checking.
 */
export async function updateTaskStatus(
  taskId: string,
  actorUserId: string,
  status: AnyTaskStatus,
  opts: { blockedReason?: string | null; ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const res = await moveTask(taskId, actorUserId, status, {
    reason: opts.blockedReason || '',
    ipAddress: opts.ipAddress || null,
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/**
 * Comment on a task. Anyone who may SEE the task may comment on it, watchers included — that is the
 * whole of a watcher's rights, and a person who can read the work but not say "this is blocked on
 * me" is a person the board silences for no reason.
 *
 * Enforced the same way as every other write here: INSERT ... SELECT, so the entitlement is part of
 * the statement rather than a check standing in front of it.
 */
export async function addComment(
  taskId: string,
  authorUserId: string,
  body: string,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const text = (body || '').trim();
  if (text.length < 1) return { ok: false, error: 'Write something first.' };

  const author = String(authorUserId || '').trim();
  if (!author) return { ok: false, error: NOT_AVAILABLE };
  if (!UUID_RE.test(author)) return { ok: false, error: NOT_AVAILABLE };

  try {
    await ensureTaskSchema();
    const r = rows(await db.execute(sql`
      INSERT INTO employee_task_comments (task_id, author_user_id, body)
      SELECT t.id, ${author}::uuid, ${text.slice(0, 4000)}
        FROM employee_tasks t
       WHERE ${eq(sql`t.id`, taskId)}
         AND ${visibleToSql(author)}
      RETURNING id`))[0];

    if (!r?.id) return { ok: false, error: NOT_AVAILABLE };
    return { ok: true, id: String(r.id) };
  } catch (e: any) {
    logFail('addComment', e);
    // logFail above already recorded e.cause.message. See WRITE_FAILED for why it is not echoed back.
    return { ok: false, error: WRITE_FAILED };
  }
}

// ---------------------------------------------------------------------------------------------
// Collaborators.
//
// WHO MAY ADD WHOM, and why it is not simply "anyone on the task". Roles are not labels here: an
// approver is the only person who can sign work off. If the assignee could add themselves as an
// approver, every review gate in this file would be one form POST away from meaningless — the person
// doing the work would approve the work. So:
//
//   - the assigner or the department lead may add ANY role, including reviewer and approver;
//   - the assignee or a co-assignee may pull in help — 'watcher' and 'co_assignee' only;
//   - a reviewer, an approver or a watcher may add nobody.
//
// Removal is narrower still: the assigner, the lead, or a person taking themselves off. Both are
// audited, because a change to who may approve work is a change to who holds authority.
// ---------------------------------------------------------------------------------------------

const CAN_ADD_ANY_ROLE: TaskActorRole[] = ['assigner', 'lead'];
const CAN_ADD_HELPERS: TaskActorRole[] = ['assignee', 'co_assignee', 'assigner', 'lead'];
const HELPER_ROLES: TaskCollaboratorRole[] = ['watcher', 'co_assignee'];

const holdsAny = (held: TaskActorRole[], allowed: TaskActorRole[]): boolean =>
  held.some((r) => allowed.indexOf(r) >= 0);

/**
 * WHICH COLLABORATOR ROLES THIS ACTOR MAY HAND OUT — the question a screen has to answer before it
 * draws a dropdown, answered from the SAME constants addCollaborator() enforces with.
 *
 * Read allowedTransitionsFor() for the precedent: a control that exists only to be refused teaches
 * people the system is broken, so a page builds its options from what the engine will accept. The
 * alternative — a page listing the roles it believes an assignee may add — is a second copy of the
 * rights model, and the second copy is the one nobody remembers to update. There is no version of
 * this that can drift from the write, because there is nothing here to keep in step.
 *
 * An empty array means "draw no control": a reviewer, an approver and a watcher may add nobody.
 * This is presentation only. addCollaborator() re-derives the same authority inside the INSERT.
 */
export function collaboratorRolesAddableBy(held: TaskActorRole[] | null | undefined): TaskCollaboratorRole[] {
  const roles = Array.isArray(held) ? held : [];
  if (holdsAny(roles, CAN_ADD_ANY_ROLE)) return TASK_COLLABORATOR_ROLES.slice();
  if (holdsAny(roles, CAN_ADD_HELPERS)) return HELPER_ROLES.slice();
  return [];
}

/**
 * May this actor take OTHER people off the task? Anyone on it may always take themselves off, which
 * is why that case is not a parameter here — see removeCollaborator's `isSelf` branch.
 */
export function mayRemoveOtherCollaborators(held: TaskActorRole[] | null | undefined): boolean {
  return holdsAny(Array.isArray(held) ? held : [], CAN_ADD_ANY_ROLE);
}

export async function addCollaborator(
  taskId: string,
  actorUserId: string,
  targetUserId: string,
  role: TaskCollaboratorRole | string,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const target = String(targetUserId || '').trim();
  const wanted = String(role || '').trim().toLowerCase() as TaskCollaboratorRole;

  if (!actor || !target || !String(taskId || '').trim()) return { ok: false, error: NOT_AVAILABLE };
  if (TASK_COLLABORATOR_ROLES.indexOf(wanted) < 0) {
    return { ok: false, error: 'Pick one of: ' + TASK_COLLABORATOR_ROLES.join(', ') + '.' };
  }
  // Both go into ::uuid casts below. A malformed id must refuse in words, not throw on the render
  // path with "invalid input syntax for type uuid".
  if (!UUID_RE.test(actor) || !UUID_RE.test(target)) return { ok: false, error: NOT_AVAILABLE };

  try {
    await ensureTaskSchema();

    const snap = await readTaskAccess(taskId, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };

    const isHelperRole = HELPER_ROLES.indexOf(wanted) >= 0;
    const mayAdd = holdsAny(snap.roles, CAN_ADD_ANY_ROLE)
      || (isHelperRole && holdsAny(snap.roles, CAN_ADD_HELPERS));

    if (!mayAdd) {
      return {
        ok: false,
        error: isHelperRole
          ? 'Only the people working on this task, the person who assigned it or the department lead can add someone to it.'
          : 'Only the person who assigned this task or the department lead can name a reviewer or an approver. That is what stops work being signed off by whoever did it.',
      };
    }

    // The authority is re-derived by the database in the same statement that writes, against exactly
    // the roles the check above allowed. WHERE NOT EXISTS rather than ON CONFLICT: the unique index
    // is created in its own try/catch and correctness must not depend on it having succeeded.
    const authority = actorHasAnyRoleSql(actor, isHelperRole ? CAN_ADD_HELPERS : CAN_ADD_ANY_ROLE);

    const r = rows(await db.execute(sql`
      INSERT INTO employee_task_collaborators (task_id, user_id, role, added_by_user_id)
      SELECT t.id, ${target}::uuid, ${wanted}, ${actor}::uuid
        FROM employee_tasks t
       WHERE ${eq(sql`t.id`, taskId)}
         AND ${authority}
         AND NOT EXISTS (SELECT 1 FROM employee_task_collaborators c
                          WHERE c.task_id = t.id AND c.user_id::text = ${target} AND c.role = ${wanted})
      RETURNING id`))[0];

    if (!r?.id) {
      // Zero rows is either "already on the task with that role" or "not allowed". They are
      // different facts and only one of them is a problem, so ask rather than guess.
      const already = rows(await db.execute(sql`
        SELECT 1 FROM employee_task_collaborators
         WHERE task_id::text = ${String(taskId).trim()} AND user_id::text = ${target} AND role = ${wanted}
         LIMIT 1`));
      if (already.length > 0) return { ok: true };
      return { ok: false, error: NOT_AVAILABLE };
    }

    await logAudit({
      userId: actor,
      action: 'task.collaborator.add',
      entity: 'employee_task',
      entityId: snap.id,
      diff: { taskTitle: snap.title, employeeId: snap.employeeId, userId: target, role: wanted, byRoles: snap.roles },
      ipAddress: opts.ipAddress || undefined,
    });

    return { ok: true };
  } catch (e: any) {
    logFail('addCollaborator', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * Take somebody off a task.
 *
 * @param role omit to remove every role that person holds on the task. Passing one removes only that
 *             row, so a reviewer who is also a watcher can stop reviewing without losing sight of it.
 */
export async function removeCollaborator(
  taskId: string,
  actorUserId: string,
  targetUserId: string,
  role?: TaskCollaboratorRole | string | null,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const target = String(targetUserId || '').trim();

  if (!actor || !target || !String(taskId || '').trim()) return { ok: false, error: NOT_AVAILABLE };

  const wanted = String(role || '').trim().toLowerCase();
  if (wanted && TASK_COLLABORATOR_ROLES.indexOf(wanted as TaskCollaboratorRole) < 0) {
    return { ok: false, error: 'Pick one of: ' + TASK_COLLABORATOR_ROLES.join(', ') + '.' };
  }

  try {
    await ensureTaskSchema();

    const snap = await readTaskAccess(taskId, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };

    const isSelf = actor === target;
    if (!isSelf && !holdsAny(snap.roles, CAN_ADD_ANY_ROLE)) {
      return {
        ok: false,
        error: 'Only the person who assigned this task or the department lead can take someone off it. You can always take yourself off.',
      };
    }

    // Self-removal needs no role at all beyond being on the task, which readTaskAccess already
    // established; otherwise the assigner/lead check is re-derived by the database here.
    const authority = isSelf ? sql`true` : actorHasAnyRoleSql(actor, CAN_ADD_ANY_ROLE);
    const roleClause = wanted ? sql`AND col.role = ${wanted}` : sql``;

    const removed = rows(await db.execute(sql`
      DELETE FROM employee_task_collaborators AS col
       USING employee_tasks AS t
       WHERE t.id = col.task_id
         AND ${eq(sql`col.task_id`, taskId)}
         AND col.user_id::text = ${target}
         ${roleClause}
         AND ${authority}
      RETURNING col.id, col.role`));

    if (removed.length === 0) return { ok: true };   // nothing to remove; nothing happened, nothing to log

    await logAudit({
      userId: actor,
      action: 'task.collaborator.remove',
      entity: 'employee_task',
      entityId: snap.id,
      diff: {
        taskTitle: snap.title,
        employeeId: snap.employeeId,
        userId: target,
        roles: removed.map((x: any) => String(x.role)),
        selfRemoval: isSelf,
        byRoles: snap.roles,
      },
      ipAddress: opts.ipAddress || undefined,
    });

    return { ok: true };
  } catch (e: any) {
    logFail('removeCollaborator', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// =================================================================================================
// PROJECT TASKS — ADDITIVE. Nothing above this line changes behaviour because of anything below it.
// =================================================================================================
//
// A PROJECT TASK IS AN ORDINARY TASK WITH A LABEL ON IT. It is the same row in the same table, moved
// by the same moveTask() through the same TRANSITIONS graph, read through the same visibleToSql(),
// and commented on and staffed through the same collaborator model. The only thing project_id adds
// is the answer to "which project is this for". Everything a project surface does to a task — accept
// it, block it, review it, complete it — it does by calling the functions already above.
//
// WHAT IS DIFFERENT, AND IT IS EXACTLY ONE THING: WHO MAY PUT WORK ON SOMEBODY'S LIST.
//
// createTask() admits three assigners, re-derived from the target's own row: the person themselves,
// their recorded reporting manager, and a department head scoped to that department. A PROJECT
// MANAGER is none of those, and running a project without being able to hand out its work is not
// running it. So createProjectTask() adds a FOURTH arm — and the shape of that arm is the point:
//
//   IT IS A RELATIONSHIP, RESOLVED PER ROW, FROM THE ORGANIZATION GRAPH. `project_manager` is a
//   value of org_relationships.type, scoped to ONE project. It is never users.role, never a
//   capability, and never a boolean the caller passes — a caller-supplied "I am the PM" flag would
//   be the caller's claim about itself, which is precisely what the INSERT ... SELECT shape in this
//   file exists to refuse. The edge is checked BY THE DATABASE, IN THE SAME STATEMENT AS THE WRITE,
//   against the effective-dated row, so an edge closed a moment ago cannot be spent a moment later.
//
//   IT REACHES NO FURTHER THAN THE PROJECT. The clause requires scope_id = this project id, so
//   running project A confers nothing at all on project B and nothing outside projects. That is the
//   difference between a per-row relationship and a per-user grant, and it is the difference this
//   whole architecture exists to keep.
//
// The one SQL fragment below is the only place in this module that reads org_relationships, and it
// reads exactly the edge src/lib/org-graph.ts documents (isProjectManager / getManagedProjectIds
// answer the same question in TypeScript, for surfaces that need it before a write).

/**
 * "This user runs that project", as an in-force graph edge, for use inside a write.
 *
 * Effective dating is checked here the same way org-graph.ts checks it: status active,
 * effective_from at or before now, effective_to null or in the future. scope_id is TEXT and the
 * project id is compared as text — org_relationships.scope_id holds department slugs too, and a
 * ::uuid cast would throw the first time one arrives.
 */
const runsProjectSql = (viewerUserId: string, projectId: string): SQL => {
  const v = String(viewerUserId || '').trim();
  const p = String(projectId || '').trim();
  if (!v || !p) return sql`false`;
  return sql`EXISTS (
    SELECT 1
      FROM org_relationships r
      JOIN hr_employees pe ON pe.id = r.subject_employee_id
     WHERE r.type = 'project_manager'
       AND r.scope_type = 'project'
       AND r.scope_id = ${p}
       AND r.status = 'active'
       AND r.effective_from <= NOW()
       AND (r.effective_to IS NULL OR r.effective_to > NOW())
       AND pe.user_id::text = ${v})`;
};

/** A project task, as a board task plus the project it belongs to. */
export interface ProjectBoardTask extends BoardTask {
  projectId: string | null;
}

const mapProjectTask = (r: any): ProjectBoardTask => ({
  ...mapBoardTask(r),
  projectId: r.project_id ? String(r.project_id) : null,
});

/**
 * THE TASKS ON ONE PROJECT THAT THIS VIEWER MAY SEE.
 *
 * Scoped by visibleToSql() exactly as the board is: being on a project does NOT hand somebody every
 * task on it. They see the ones they are the assignee, the assigner, a collaborator or the
 * department lead of — the same four routes, unwidened. A project manager sees the rest because the
 * project surface asks with `includeAll` only after resolving that relationship from the graph, and
 * that decision is made by src/lib/projects.ts, never claimed here.
 *
 * @param includeAll pass ONLY after org-graph has confirmed the viewer runs this project, or after a
 *                   projects.view capability check. It widens the read to every task on the project.
 */
export async function listProjectTasks(
  viewerUserId: string,
  projectId: string,
  opts: { includeAll?: boolean; includeArchived?: boolean; limit?: number } = {},
): Promise<{ ok: boolean; reason: 'ok' | 'no-viewer' | 'lookup-failed'; tasks: ProjectBoardTask[] }> {
  const viewer = String(viewerUserId || '').trim();
  const project = String(projectId || '').trim();
  if (!viewer || !project) return { ok: false, reason: 'no-viewer', tasks: [] };

  try {
    await ensureTaskSchema();
    const scopeClause = opts.includeAll === true ? sql`true` : visibleToSql(viewer);
    const archivedClause = opts.includeArchived === true ? sql`` : sql`AND ${CANON} <> 'archived'`;
    const limit = Math.min(Math.max(Number(opts.limit) || 300, 1), 1000);

    const list = rows(await db.execute(sql`
      SELECT ${BOARD_TASK_COLUMNS}, t.project_id, ${VIEWER_ROLE_COLUMNS(viewer)}
        FROM employee_tasks t
       WHERE t.project_id::text = ${project}
         AND ${scopeClause}
         ${archivedClause}
       ORDER BY (${CANON} IN (${statusList(CLOSED_STATUSES)})),
                (t.due_on IS NULL), t.due_on ASC,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                t.created_at DESC
       LIMIT ${limit}`)).map(mapProjectTask);

    return { ok: true, reason: 'ok', tasks: list };
  } catch (e: any) {
    logFail('listProjectTasks', e);
    // ok:false, never an empty list presented as fact. "This project has no work on it" is a claim.
    return { ok: false, reason: 'lookup-failed', tasks: [] };
  }
}

/** Progress on one project's work, in the same buckets the rest of this module counts in. */
export interface ProjectTaskProgress {
  ok: boolean;
  total: number;
  open: number;
  inProgress: number;
  blocked: number;
  completed: number;
  overdue: number;
  /** Completed as a percentage of everything not cancelled or archived. Null when there is nothing. */
  percentComplete: number | null;
}

/**
 * Counts for a project's whole task set, WITHOUT a per-row visibility filter — deliberately.
 *
 * This is an aggregate: it returns seven integers and no titles, no names and no descriptions. A
 * member seeing "14 tasks, 9 done" for a project they are on discloses nothing about who is doing
 * what, and a progress bar built only from the tasks one person can see would report a different
 * completion figure to every member of the same project. Rows are never returned from here; the
 * function that lists tasks is listProjectTasks(), which IS filtered.
 */
export async function projectTaskProgress(projectId: string): Promise<ProjectTaskProgress> {
  const empty: ProjectTaskProgress = {
    ok: false, total: 0, open: 0, inProgress: 0, blocked: 0, completed: 0, overdue: 0, percentComplete: null,
  };
  const project = String(projectId || '').trim();
  if (!project) return empty;

  try {
    await ensureTaskSchema();
    const r = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS total_count,
             COUNT(*) FILTER (WHERE ${CANON} IN ('draft', 'assigned', 'accepted'))::int           AS open_count,
             COUNT(*) FILTER (WHERE ${CANON} IN ('in_progress', 'under_review', 'approved'))::int AS in_progress_count,
             COUNT(*) FILTER (WHERE ${CANON} = 'blocked')::int                                    AS blocked_count,
             COUNT(*) FILTER (WHERE ${CANON} = 'completed')::int                                  AS done_count,
             COUNT(*) FILTER (WHERE ${IS_OVERDUE})::int                                           AS overdue_count,
             COUNT(*) FILTER (WHERE ${CANON} NOT IN ('cancelled', 'archived'))::int               AS counted
        FROM employee_tasks t
       WHERE t.project_id::text = ${project}`))[0];

    if (!r) return empty;
    const counted = Number(r.counted) || 0;
    const done = Number(r.done_count) || 0;
    return {
      ok: true,
      total: Number(r.total_count) || 0,
      open: Number(r.open_count) || 0,
      inProgress: Number(r.in_progress_count) || 0,
      blocked: Number(r.blocked_count) || 0,
      completed: done,
      overdue: Number(r.overdue_count) || 0,
      // Cancelled and archived work is excluded from BOTH sides. Counting a cancelled task as
      // outstanding would make a finished project look unfinished forever; counting it as done would
      // let a project be completed by cancelling everything on it.
      percentComplete: counted > 0 ? Math.round((done / counted) * 100) : null,
    };
  } catch (e: any) {
    logFail('projectTaskProgress', e);
    return empty;
  }
}

/**
 * PUT WORK ON SOMEBODY'S LIST, FOR A PROJECT.
 *
 * Identical to createTask() in every respect except the fourth assigner arm and the project_id it
 * writes. It is a separate function rather than an optional argument on createTask() so that the
 * widened arm can only ever be reached by a caller that named a project: there is no value of any
 * parameter to createTask() that turns the project-manager route on.
 *
 * The INSERT is still an INSERT ... SELECT. The right to assign is evaluated by the database, in the
 * same statement, against the target's own row and the graph's own edge. Nothing the caller says
 * about itself is believed, here or anywhere else in this file.
 */
export async function createProjectTask(input: {
  projectId: string;
  employeeId: string;
  assignedByUserId: string;
  title: string;
  description?: string | null;
  priority?: TaskPriority;
  dueOn?: string | null;
  scopeDepartmentId?: string | null;
  status?: 'draft' | 'assigned';
  ipAddress?: string | null;
  /** As createTask()'s: pass it only after taskTimeReadiness() answered 'ready'. */
  time?: TimeChoice | null;
  /** As createTask()'s: why the time allowed is outside the range suggested from finished work. */
  overrideReason?: string | null;
}): Promise<{ ok: boolean; id?: string; error?: string; suggestion?: TimeSuggestion | null; departmentName?: string | null }> {
  const title = (input.title || '').trim();
  const assigner = String(input.assignedByUserId || '').trim();
  const employeeId = String(input.employeeId || '').trim();
  const projectId = String(input.projectId || '').trim();

  if (title.length < 3) return { ok: false, error: 'Give the task a title.' };
  if (!employeeId || !assigner || !projectId) return { ok: false, error: NOT_AVAILABLE };
  if (!UUID_RE.test(assigner)) return { ok: false, error: NOT_AVAILABLE };
  if (!UUID_RE.test(projectId)) return { ok: false, error: NOT_AVAILABLE };

  const priority: TaskPriority = PRIORITIES.indexOf(input.priority as TaskPriority) >= 0
    ? (input.priority as TaskPriority) : 'normal';
  const status: TaskStatus = input.status === 'draft' ? 'draft' : 'assigned';

  const dueRaw = String(input.dueOn || '').trim();
  if (dueRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dueRaw)) {
    return { ok: false, error: 'Give the due date as YYYY-MM-DD, or leave it empty.' };
  }
  const dueOn = dueRaw || null;

  let time: TimeChoice | null = null;
  if (input.time) {
    const checked = checkTimeChoice(input.time);
    if (!checked.ok) return { ok: false, error: checked.error };
    time = checked.choice;
  }

  const scope = String(input.scopeDepartmentId || '').trim();

  try {
    await ensureTaskSchema();
    if (time) await ensureTaskTimeSchema();

    // The same people createTask() accepts — yourself, everyone under you by either kind of reporting
    // line, the departments you head — plus anybody, when you run this project (assignScope()).
    const { scopeSql, engagedSql, endedEngagements } = await assignScope({
      assigner,
      scopeDepartmentId: scope || null,
      projectId,
    });
    const ended = await endedEngagements(employeeId);
    if (ended.ok && ended.ended.has(employeeId)) return { ok: false, error: ENGAGEMENT_ENDED };

    // The suggestion from finished work, under the same scope as the INSERT, as in createTask().
    let estimate: EstimateRecord | null = null;
    let override: string | null = null;
    if (time) {
      estimate = await estimateForWrite(assigner, (narrow) => assigneeTargetSql(employeeId, engagedSql(narrow), scopeSql));
      const s = estimate ? estimate.suggestion : null;
      const why = overrideReasonError(nothingSet(), time, s, input.overrideReason);
      if (why) return { ok: false, error: why, suggestion: s, departmentName: await departmentNameOf(estimate ? estimate.departmentId : null) };
      override = storedOverrideReason(nothingSet(), time, s, input.overrideReason);
    }

    const insert = async (narrow: boolean) => rows(await db.execute(insertTaskSql(
      sql`employee_id, assigned_by_user_id, title, description, priority, status, due_on, project_id`,
      sql`e.id, ${assigner}::uuid, ${title.slice(0, 300)},
             ${(input.description || '').trim().slice(0, 4000) || null},
             ${priority}, ${status}, ${dueOn}::date, ${projectId}::uuid`,
      sql`FROM hr_employees e
       WHERE e.id::text = ${employeeId}
         AND ${engagedSql(narrow)}
         AND ${scopeSql}`,
      time,
      assigner,
      estimate,
      override,
    )))[0];

    let r: any;
    try {
      r = await insert(false);
    } catch (e: any) {
      if (String(e?.cause?.code || e?.code || '') !== '42703') throw e;
      r = await insert(true);
    }

    if (!r?.id) return { ok: false, error: NOT_AVAILABLE };

    await logAudit({
      userId: assigner,
      action: 'task.assign',
      entity: 'employee_task',
      entityId: String(r.id),
      diff: { employeeId: r.employee_id, projectId, title: title.slice(0, 300), priority, dueOn, status, ...timeDiff(time), ...estimateDiff(estimate, override) },
      ipAddress: input.ipAddress || undefined,
    });

    await seedCollaborators(String(r.id), String(r.employee_id), assigner);

    return { ok: true, id: String(r.id) };
  } catch (e: any) {
    logFail('createProjectTask', e);
    if (time && (await timeNotSetUp(e))) return { ok: false, error: TIME_NOT_SET_UP };
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * Move an EXISTING task onto a project, or off one (pass null).
 *
 * The authority is the same as any other change to the shape of a task — the assigner or the
 * department lead (MANAGE) — or the project manager of the project it is being moved ONTO, checked
 * in the same statement, against the graph. Somebody who runs project A cannot pull a task off
 * project B, because the arm they qualify under only ever names the destination.
 */
export async function setTaskProject(
  taskId: string,
  actorUserId: string,
  projectId: string | null,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  const project = projectId === null ? null : (String(projectId || '').trim() || null);

  if (!actor || !id) return { ok: false, error: NOT_AVAILABLE };
  if (project && !UUID_RE.test(project)) return { ok: false, error: NOT_AVAILABLE };

  try {
    await ensureTaskSchema();

    const snap = await readTaskAccess(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };

    const manageSql = actorHasAnyRoleSql(actor, MANAGE);
    const authority = project
      ? sql`(${manageSql} OR ${runsProjectSql(actor, project)})`
      : manageSql;

    const updated = rows(await db.execute(sql`
      UPDATE employee_tasks AS t
         SET project_id = ${project}::uuid,
             updated_at = NOW()
       WHERE ${eq(sql`t.id`, id)}
         AND ${authority}
      RETURNING t.id`));

    if (updated.length === 0) {
      return {
        ok: false,
        error: project
          ? 'Moving a task onto a project is for the person who assigned it, the department lead, or whoever runs that project.'
          : 'Taking a task off a project is for the person who assigned it or the department lead.',
      };
    }

    await logAudit({
      userId: actor,
      action: 'task.project.set',
      entity: 'employee_task',
      entityId: snap.id,
      diff: { taskTitle: snap.title, employeeId: snap.employeeId, projectId: project, byRoles: snap.roles },
      ipAddress: opts.ipAddress || undefined,
    });

    return { ok: true };
  } catch (e: any) {
    logFail('setTaskProject', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// =================================================================================================
// FOURTH PASS — THE TIME ALLOWED FOR A TASK (the owner, 2026-12-30; directive I.4, II.4 and III.5).
// =================================================================================================
//
// WHAT IT IS. How long the work is expected to take, set by whoever hands it out. On the task row,
// allocated_us is the time allowed NOW, in whole microseconds, or duration_exception is the stated reason
// the task has no set time ("No set time" is an explicit choice with a reason, never a blank). Who set
// either, and when, are on the row too. Every setting, the first included, is also a row in
// employee_task_duration_changes, written by the SAME statement that changes the task, so the record of
// who allocated what, when and why cannot miss one (III.5.4, I.12.3). The rules for the numbers and the
// words are in src/lib/task-duration-rule.ts; the schema in src/lib/task-duration-schema.ts.
//
// SEPARATE FROM THE DUE DATE (I.4.4). due_on is a calendar date: when the work is wanted by. The time
// allowed is working time: how long the work should take. A task with three hours of work in it can be due
// in two days. Neither is derived from the other, and nothing here compares them.
//
// WHO MAY SET IT: the people who already govern a task's existence, MANAGE above — the person who assigned
// it and the department lead over its assignee. Nobody's access changes: the people who may set a time
// allowed are exactly the people who could already cancel the task. A task somebody gave themselves is
// theirs to time; the screens say so, because nobody else allocated it (III.5.5 asks for an independent
// approval before such an allocation bears on pay, and nothing here bears on pay).
//
// WHEN: while the work is still to be done (TIME_SETTABLE_STATUSES). Once it has been handed in or closed,
// the allowance is fixed, so the time the work is judged against cannot be raised afterwards (III.5.6).
//
// NOT A PENALTY (I.11.3). Nothing in this file compares the time allowed with the time taken, flags anybody
// or changes anything because of it. It is recorded and shown. What uses it is a later decision.
//
// NEW SCHEMA CANNOT TAKE DOWN OLD SURFACES, as in the second and third passes. No reader that existed
// before names these columns. createTask() and createProjectTask() name them only when handed a time, and
// a page hands one in only after taskTimeReadiness() said 'ready'. Every reader below reports
// 'not-set-up' for a database without them (42703, 42P01) rather than failing the page.
// -------------------------------------------------------------------------------------------------

/** Whether the fourth pass's columns and table are there: 'unknown' when the check itself failed. */
export type TaskTimeReadiness = 'ready' | 'not-set-up' | 'unknown';

/** A task's time allowed as it stands. */
export interface TaskTime {
  taskId: string;
  /** Whole microseconds, or null when no duration is set. */
  allocatedUs: number | null;
  /** The stated reason the task has no set time, or null. */
  exception: string | null;
  setByUserId: string | null;
  setByName: string | null;
  /** The assignee set it on their own task: nobody else allocated it. */
  setBySelf: boolean;
  setAt: string | null;
}

/** One setting, as recorded by the statement that made it. */
export interface TaskTimeChange {
  allocatedUs: number | null;
  exception: string | null;
  /** Why it changed. Null for the first setting, which is the allocation rather than a change to one. */
  changeReason: string | null;
  setByName: string | null;
  setBySelf: boolean;
  setAt: string;
  /**
   * The suggestion from finished work this setting was made with (the seventh pass), or nulls when it was made
   * with none: before suggestions were set up, with too little history, or by the approval of a request.
   */
  suggestedUs: number | null;
  suggestedLowUs: number | null;
  suggestedHighUs: number | null;
  suggestionTasks: number | null;
  /** Why a first time allowed was set outside the suggested range. Null otherwise. */
  overrideReason: string | null;
}

export interface TaskTimesView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'lookup-failed';
  /** Keyed by task id. A task this viewer may not see is not in it. */
  byId: { [taskId: string]: TaskTime };
}

export interface TaskTimeView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'not-visible' | 'lookup-failed';
  current: TaskTime | null;
  /** Newest first. */
  changes: TaskTimeChange[];
  /** False when the current value was read but its record could not be; the screen says so. */
  changesOk: boolean;
  /** May this viewer set or change it now: they govern the task, and it is still to be done. */
  mayChange: boolean;
  /** Set when the viewer governs the task but it has been handed in or closed. */
  lockedReason: string | null;
}

const TIME_NOT_SET_UP = 'Recording a time allowed is not switched on yet, so nothing was saved.';
const TIME_NOT_YOURS = 'The time allowed is set by the person who assigned this task or by the department lead.';
const TIME_LOCKED = 'The time allowed is fixed once the work has been handed in or closed, so the time it is '
  + 'judged against cannot be changed afterwards.';
const TIME_CHANGED_UNDERNEATH = 'That task changed while this page was open. Reload it and try again.';

/** 42703 (a column is missing) or 42P01 (a table is missing): the fourth pass has not been set up. */
function timeSchemaMissing(e: any): boolean {
  const code = String(e?.cause?.code || e?.code || '');
  return code === '42703' || code === '42P01';
}

/**
 * A create that was handed a time allowed has failed: is the fourth pass missing from this database? Asked
 * again rather than read off the error alone, because a 42703 there can also be a lifecycle column the
 * narrowed retry already stepped around, and only a fresh look tells the two apart.
 */
async function timeNotSetUp(e: any): Promise<boolean> {
  if (!timeSchemaMissing(e)) return false;
  return (await taskTimeReadiness()) === 'not-set-up';
}

/** The task with this id, compared as a uuid so the primary key's index is used. A malformed id matches nothing. */
function taskIdIs(taskId: string): SQL {
  const v = String(taskId || '').trim();
  return UUID_RE.test(v) ? sql`t.id = ${v}::uuid` : sql`false`;
}

/** Whether the user in `column` is the assignee of task `t`: a time they set on their own work. */
function setBySelfSql(column: SQL): SQL {
  return sql`(${column} IS NOT NULL AND ${column} IN (
    SELECT se.user_id FROM hr_employees se WHERE se.id = t.employee_id AND se.user_id IS NOT NULL))`;
}

/** A timestamp as an ISO string, whichever way the driver handed it back. */
function instantOf(v: any): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  return String(v);
}

/** The time allowed in the audit record of a new task: what the trail shows next to "created this task". */
function timeDiff(time: TimeChoice | null): { allocatedUs?: number; timeException?: string } {
  if (!time) return {};
  return time.kind === 'duration' ? { allocatedUs: time.us } : { timeException: time.reason };
}

/**
 * The INSERT ... SELECT a creator sends, with the time allowed when one was given.
 *
 * Without a time it is the statement it always was. With one, the task row carries it and the first row of
 * employee_task_duration_changes is written by the same statement, through a data-modifying WITH: both rows
 * are written or neither is, so no task exists with a time allowed and no record of who set it. When the
 * SELECT matches nothing (not theirs to assign), neither insert writes anything.
 *
 * With a suggestion from finished work (the seventh pass), the record carries it and the reason for leaving it,
 * through estimateColumnsSql() and estimateValuesSql(); with none they add nothing, and the statement is
 * exactly the one it was before suggestions existed.
 */
function insertTaskSql(
  columns: SQL,
  values: SQL,
  source: SQL,
  time: TimeChoice | null,
  setBy: string,
  estimate: EstimateRecord | null = null,
  override: string | null = null,
): SQL {
  if (!time) {
    return sql`INSERT INTO employee_tasks (${columns})
      SELECT ${values}
        ${source}
      RETURNING id, employee_id`;
  }
  const us = time.kind === 'duration' ? String(time.us) : null;
  const exception = time.kind === 'exception' ? time.reason : null;
  return sql`WITH ins AS (
      INSERT INTO employee_tasks (${columns}, allocated_us, duration_exception, duration_set_by_user_id, duration_set_at)
      SELECT ${values}, ${us}::bigint, ${exception}, ${setBy}::uuid, NOW()
        ${source}
      RETURNING id, employee_id, allocated_us, duration_exception, duration_set_at
    ), rec AS (
      INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at${estimateColumnsSql(estimate)})
      SELECT ins.id, ins.allocated_us, ins.duration_exception, NULL, ${setBy}::uuid, ins.duration_set_at${estimateValuesSql(estimate, override)}
        FROM ins
      RETURNING task_id
    )
    SELECT ins.id, ins.employee_id FROM ins`;
}

/** The current time allowed of task `t`, for a reader. Names the fourth pass's columns. */
function timeColumnsSql(): SQL {
  return sql`t.id, t.allocated_us, t.duration_exception, t.duration_set_by_user_id, t.duration_set_at,
    ${nameOfUser(sql`t.duration_set_by_user_id`)} AS time_set_by_name,
    ${setBySelfSql(sql`t.duration_set_by_user_id`)} AS time_set_by_self`;
}

function mapTaskTime(r: any): TaskTime {
  const exception = cleanTimeReason(r.duration_exception);
  return {
    taskId: String(r.id),
    allocatedUs: parseStoredUs(r.allocated_us),
    exception: exception || null,
    setByUserId: r.duration_set_by_user_id ? String(r.duration_set_by_user_id) : null,
    setByName: r.time_set_by_name ? String(r.time_set_by_name) : null,
    setBySelf: r.time_set_by_self === true,
    setAt: instantOf(r.duration_set_at),
  };
}

/**
 * Are the columns and the table there? One statement that names every one of them and reads nothing
 * (WHERE false). Postgres resolves every name before it runs anything, so a database without them answers
 * 42703 or 42P01 here instead of at somebody's first assignment.
 */
export async function taskTimeReadiness(): Promise<TaskTimeReadiness> {
  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await db.execute(sql`
      SELECT t.allocated_us, t.duration_exception, t.duration_set_by_user_id, t.duration_set_at,
             c.id AS change_id, c.task_id AS change_task_id, c.allocated_us AS change_allocated_us,
             c.exception_reason, c.change_reason, c.set_by_user_id, c.set_at
        FROM employee_tasks t, employee_task_duration_changes c
       WHERE false`);
    return 'ready';
  } catch (e: any) {
    if (timeSchemaMissing(e)) return 'not-set-up';
    logFail('taskTimeReadiness', e);
    return 'unknown';
  }
}

/**
 * The time allowed for a set of tasks, for a list such as the board. Scoped by the same visibility clause
 * as every other read here, so a task id this viewer may not see returns nothing, whoever passed it in.
 * An empty list reads nothing.
 */
export async function readTaskTimes(viewerUserId: string, taskIds: string[]): Promise<TaskTimesView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer) return { ok: false, reason: 'no-viewer', byId: {} };
  const ids = Array.from(new Set((taskIds || []).map((s) => String(s || '').trim()).filter((s) => UUID_RE.test(s))))
    .slice(0, 1000);
  if (ids.length === 0) return { ok: true, reason: 'ok', byId: {} };

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    const list = rows(await db.execute(sql`
      SELECT ${timeColumnsSql()}
        FROM employee_tasks t
       WHERE t.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         AND ${visibleToSql(viewer)}`));
    const byId: { [taskId: string]: TaskTime } = {};
    for (const r of list) byId[String(r.id)] = mapTaskTime(r);
    return { ok: true, reason: 'ok', byId };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, reason: 'not-set-up', byId: {} };
    logFail('readTaskTimes', e);
    return { ok: false, reason: 'lookup-failed', byId: {} };
  }
}

/**
 * One task's time allowed, its record, and whether this viewer may change it, for the task's own page.
 * Null-safe in the way getTaskView() is: 'not-visible' and 'lookup-failed' are different sentences.
 */
export async function getTaskTimeView(taskId: string, viewerUserId: string): Promise<TaskTimeView> {
  const viewer = String(viewerUserId || '').trim();
  const empty = (reason: TaskTimeView['reason'], ok: boolean): TaskTimeView =>
    ({ ok, reason, current: null, changes: [], changesOk: false, mayChange: false, lockedReason: null });
  if (!viewer || !String(taskId || '').trim()) return empty('no-viewer', false);

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();

    const row = rows(await db.execute(sql`
      SELECT ${timeColumnsSql()}, ${CANON} AS canonical_status, ${VIEWER_ROLE_COLUMNS(viewer)}
        FROM employee_tasks t
       WHERE ${taskIdIs(taskId)}
         AND ${visibleToSql(viewer)}
       LIMIT 1`))[0];
    if (!row) return empty('not-visible', true);

    const current = mapTaskTime(row);
    const status = canonicalStatus(row.canonical_status) || 'assigned';
    const roles = rolesFromRow(row);
    const governs = roles.some((r) => MANAGE.indexOf(r) >= 0);
    const open = TIME_SETTABLE_STATUSES.indexOf(status) >= 0;

    let changes: TaskTimeChange[] = [];
    let changesOk = true;
    // The record, with the suggestion each setting was made with (the seventh pass) when its columns are there.
    // Without them, the read the fourth pass always made, so a database that has the time allowed and not yet
    // the suggestions serves this page exactly as before.
    const readChanges = async (withEstimates: boolean): Promise<any[]> => rows(await db.execute(sql`
        SELECT c.allocated_us, c.exception_reason, c.change_reason, c.set_at,
               ${nameOfUser(sql`c.set_by_user_id`)} AS set_by_name,
               ${setBySelfSql(sql`c.set_by_user_id`)} AS set_by_self${withEstimates
                 ? sql`,
               c.suggested_us, c.suggested_low_us, c.suggested_high_us, c.suggestion_tasks, c.override_reason`
                 : sql``}
          FROM employee_task_duration_changes c
          JOIN employee_tasks t ON t.id = c.task_id
         WHERE ${taskIdIs(taskId)}
           AND ${visibleToSql(viewer)}
         ORDER BY c.set_at DESC, c.id DESC
         LIMIT 50`));
    try {
      let list: any[];
      try {
        list = await readChanges(true);
      } catch (e: any) {
        if (!timeSchemaMissing(e)) throw e;
        list = await readChanges(false);
      }
      changes = list.map((r: any): TaskTimeChange => ({
        allocatedUs: parseStoredUs(r.allocated_us),
        exception: cleanTimeReason(r.exception_reason) || null,
        changeReason: cleanTimeReason(r.change_reason) || null,
        setByName: r.set_by_name ? String(r.set_by_name) : null,
        setBySelf: r.set_by_self === true,
        setAt: instantOf(r.set_at) || '',
        suggestedUs: parseStoredUs(r.suggested_us),
        suggestedLowUs: parseStoredUs(r.suggested_low_us),
        suggestedHighUs: parseStoredUs(r.suggested_high_us),
        suggestionTasks: wholeCount(r.suggestion_tasks),
        overrideReason: cleanTimeReason(r.override_reason) || null,
      }));
    } catch (e: any) {
      // The columns are there and the record is not: a half-applied setup. Say not set up, so nobody is
      // offered a form whose save would fail.
      if (timeSchemaMissing(e)) return empty('not-set-up', false);
      logFail('getTaskTimeView changes', e);
      changes = [];
      changesOk = false;
    }

    return {
      ok: true,
      reason: 'ok',
      current,
      changes,
      changesOk,
      mayChange: governs && open,
      lockedReason: governs && !open ? TIME_LOCKED : null,
    };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return empty('not-set-up', false);
    logFail('getTaskTimeView', e);
    return empty('lookup-failed', false);
  }
}

/** What a write needs to know first: the task, the viewer's roles on it, and what it carries now. */
interface TaskTimeSnapshot {
  id: string;
  employeeId: string;
  title: string;
  status: TaskStatus;
  roles: TaskActorRole[];
  current: CurrentTime;
  /** The stored values as they are, for the guard that refuses to overwrite a concurrent change. */
  storedUs: string | null;
  storedException: string | null;
}

async function readTaskTimeSnapshot(taskId: string, viewer: string): Promise<TaskTimeSnapshot | null> {
  const r = rows(await db.execute(sql`
    SELECT t.id, t.employee_id, t.title, ${CANON} AS canonical_status,
           t.allocated_us, t.duration_exception, ${VIEWER_ROLE_COLUMNS(viewer)}
      FROM employee_tasks t
     WHERE ${taskIdIs(taskId)}
       AND ${visibleToSql(viewer)}
     LIMIT 1`))[0];
  if (!r) return null;
  const exception = cleanTimeReason(r.duration_exception);
  return {
    id: String(r.id),
    employeeId: String(r.employee_id),
    title: String(r.title || ''),
    status: canonicalStatus(r.canonical_status) || 'assigned',
    roles: rolesFromRow(r),
    current: { us: parseStoredUs(r.allocated_us), exception: exception || null },
    storedUs: r.allocated_us === null || r.allocated_us === undefined ? null : String(r.allocated_us),
    storedException: r.duration_exception === null || r.duration_exception === undefined ? null : String(r.duration_exception),
  };
}

/**
 * SET OR CHANGE A TASK'S TIME ALLOWED, or record that it has no set time and why.
 *
 * Checked before anything is written: the viewer can see the task, governs it (MANAGE), the work is still
 * to be done, the choice is within the rules, and a change to something already set says why. A choice
 * that would leave the task as it is writes nothing and says so.
 *
 * THE READ AND THE WRITE CANNOT DISAGREE, as in moveTask(). The UPDATE carries its own guards: the id, a
 * status that is still to be done, actorHasAnyRoleSql() for MANAGE, and the values the checks were made
 * against, so a concurrent change makes this write nothing rather than overwrite it unseen. The change
 * record is written by the same statement, from the UPDATE's own RETURNING: no update without its record,
 * no record without its update.
 *
 * THE SUGGESTION FROM FINISHED WORK (the seventh pass) is worked out after those checks and recorded with the
 * setting. A FIRST time allowed outside its range needs `overrideReason`, and is refused without one, with the
 * suggestion returned so the page can show it. A change already needs its reason, which is its justification.
 */
export async function setTaskTime(
  taskId: string,
  actorUserId: string,
  choice: TimeChoice,
  opts: { reason?: string | null; overrideReason?: string | null; ipAddress?: string | null } = {},
): Promise<{ ok: boolean; changed?: boolean; error?: string; suggestion?: TimeSuggestion | null }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  if (!actor || !id || !UUID_RE.test(actor) || !UUID_RE.test(id)) return { ok: false, error: NOT_AVAILABLE };

  const checked = checkTimeChoice(choice);
  if (!checked.ok) return { ok: false, error: checked.error };
  const next = checked.choice;
  const reason = cleanTimeReason(opts.reason);

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();

    const snap = await readTaskTimeSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    if (!snap.roles.some((r) => MANAGE.indexOf(r) >= 0)) return { ok: false, error: TIME_NOT_YOURS };
    if (TIME_SETTABLE_STATUSES.indexOf(snap.status) < 0) return { ok: false, error: TIME_LOCKED };

    if (sameTime(snap.current, next)) return { ok: true, changed: false };
    const why = changeReasonError(snap.current, reason);
    if (why) return { ok: false, error: why };
    const isChange = timeIsSet(snap.current);

    // The suggestion for this task's assignee, read as this person sees the history. None when suggestions are
    // not set up or the read failed, and then nothing is asked for and nothing extra is recorded.
    const estimate = await estimateForWrite(actor, () => taskTargetSql(id, actor), false);
    const suggestion = estimate ? estimate.suggestion : null;
    const overrideWhy = overrideReasonError(snap.current, next, suggestion, opts.overrideReason);
    if (overrideWhy) return { ok: false, error: overrideWhy, suggestion };
    const override = storedOverrideReason(snap.current, next, suggestion, opts.overrideReason);

    const us = next.kind === 'duration' ? String(next.us) : null;
    const exception = next.kind === 'exception' ? next.reason : null;

    const r = rows(await db.execute(sql`
      WITH upd AS (
        UPDATE employee_tasks AS t
           SET allocated_us = ${us}::bigint,
               duration_exception = ${exception},
               duration_set_by_user_id = ${actor}::uuid,
               duration_set_at = NOW(),
               updated_at = NOW()
         WHERE ${taskIdIs(id)}
           AND ${CANON} IN (${statusList(TIME_SETTABLE_STATUSES)})
           AND ${actorHasAnyRoleSql(actor, MANAGE)}
           AND t.allocated_us IS NOT DISTINCT FROM ${snap.storedUs}::bigint
           AND t.duration_exception IS NOT DISTINCT FROM ${snap.storedException}::text
        RETURNING t.id, t.allocated_us, t.duration_exception, t.duration_set_at
      )
      INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at${estimateColumnsSql(estimate)})
      SELECT upd.id, upd.allocated_us, upd.duration_exception, ${isChange ? reason : null}, ${actor}::uuid, upd.duration_set_at${estimateValuesSql(estimate, override)}
        FROM upd
      RETURNING task_id`))[0];

    // Zero rows after the checks passed: the task moved, its time changed, or a role went, in between.
    if (!r?.task_id) return { ok: false, error: TIME_CHANGED_UNDERNEATH };

    await logAudit({
      userId: actor,
      action: 'task.duration.set',
      entity: 'employee_task',
      entityId: snap.id,
      diff: {
        employeeId: snap.employeeId,
        title: snap.title,
        from: { allocatedUs: snap.current.us, exception: snap.current.exception },
        to: next.kind === 'duration'
          ? { allocatedUs: next.us, exception: null }
          : { allocatedUs: null, exception: next.reason },
        reason: isChange ? reason : null,
        roles: snap.roles,
        ...estimateDiff(estimate, override),
      },
      ipAddress: opts.ipAddress || undefined,
    });

    return { ok: true, changed: true };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: TIME_NOT_SET_UP };
    logFail('setTaskTime', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// -------------------------------------------------------------------------------------------------
// FIFTH PASS — ASKING FOR MORE TIME (the owner, 2026-12-30; directive I.6.2, I.9.2, I.11.4 and II.5).
//
// WHO ASKS: the person doing the work (ASK_MORE_TIME: the assignee, or somebody named as working on it)
// who does not govern the task. Somebody who governs it changes the time allowed directly, through the
// fourth pass, and the page says so. WHO DECIDES: the people who set the time allowed, MANAGE (the
// person who assigned the task and the department lead over its assignee), and never the person who
// asked, even one who has come to govern the task since. WHEN: while the work has been given out and is
// still to be done (TIME_ASKABLE_STATUSES). A request still open when the work is handed in or closed can
// be declined or withdrawn, not approved.
//
// WHAT AN APPROVAL DOES (II.5): it sets the time allowed and the due date the request asked for, in one
// statement with the request's closing and, when it moved the time allowed, a row in the record of the
// time allowed. Only if the task still carries what the request was asked against: approving "5 hours
// instead of 3" on a task somebody has since set to 6 would cut it, so the statement writes nothing and
// the page says the task changed since. The request row is locked first (FOR UPDATE), so an approval and
// a withdrawal or a second decision made at the same moment cannot both land.
//
// PRIVATE: the reason and the decider's note. They are the asker's and the decider's own words and may
// say something personal, so every read returns them only to the person who asked and to the people who
// decide, inside the SELECT (a CASE, not a filter afterwards). That a request exists, what it asked for
// and how it ended are part of the task's history, visible to whoever can see the task, as its status
// is. The audit record of each step carries no reason and no note.
//
// NOT A PENALTY (I.11.3). Nothing counts requests, compares anybody with anybody or changes anything
// because of one. Asking is always allowed while the work is to be done.
//
// NEW SCHEMA CANNOT TAKE DOWN OLD SURFACES. No reader that existed before names the new table. Every
// reader below reports 'not-set-up' for a database without it (42P01) or without the fourth pass's
// columns (42703), and the task page then says asking for more time is not switched on yet.
// -------------------------------------------------------------------------------------------------

/** Who may ask for more time on a task: the people doing it. Those who govern it change it instead. */
const ASK_MORE_TIME: TaskActorRole[] = ['assignee', 'co_assignee'];

const REQUESTS_NOT_SET_UP = 'Asking for more time is not switched on yet, so nothing was sent.';
const ASK_GOVERNS = 'You can set the time allowed on this task yourself, so change it directly on this page.';
const ASK_NOT_YOURS = 'More time is asked for by the person doing this task.';
const ASK_NOT_GIVEN = 'This task has not been given out yet, so there is no time to ask for.';
const ASK_LOCKED = 'More time can be asked for while the work is still to be done. This task has been handed in or closed.';
const ASK_ALREADY_OPEN = 'A request for more time is already open on this task. It has to be decided or withdrawn '
  + 'before another is sent.';
const ASK_NOBODY = 'Nobody can decide a request on this task yet: whoever assigned it is no longer here and its '
  + 'department has no lead. Ask HR who looks after it now.';
const ASK_NOTHING_TO_EXTEND = 'This task has no time allowed and no due date, so there is nothing to extend. '
  + 'The person who assigned it sets the time allowed.';
const DECIDE_NOT_YOURS = 'A request for more time is decided by the person who assigned this task or by the department lead.';
const DECIDE_OWN = 'A request you made yourself is decided by somebody else.';
const REQUEST_GONE = 'That request has already been decided or withdrawn. Reload the page to see where it stands.';
const REQUEST_STALE = 'The time allowed or the due date has changed since this was asked, so approving it would '
  + 'change something else. Decline it with a reason, or the person can withdraw it and ask again.';
const APPROVE_LOCKED = 'The work has been handed in or closed, so the time it is judged against is fixed. The '
  + 'request can be declined, with a reason.';
const APPROVE_DATE_PASSED = 'The due date asked for has already passed. Decline it with a reason, and the person can '
  + 'ask again for a new date.';

/** How a request ended. Null while it is open. */
export type TimeRequestOutcome = 'approved' | 'declined' | 'withdrawn';

/** One request for more time, as this viewer may read it. */
export interface TimeRequest {
  id: string;
  askedByName: string | null;
  /** This viewer asked it. */
  askedByViewer: boolean;
  /** The time allowed asked for, in whole microseconds, or null when only a later due date was asked. */
  askedUs: number | null;
  /** The due date asked for, YYYY-MM-DD, or null when only a longer time allowed was asked. */
  askedDueOn: string | null;
  /** What the task carried when it was asked. */
  from: AskBaseline;
  askedAt: string;
  outcome: TimeRequestOutcome | null;
  closedByName: string | null;
  closedAt: string | null;
  /** The asker's reason. Null unless this viewer asked it or decides it. */
  reason: string | null;
  /** The decider's note. Null unless this viewer asked it or decides it, and when none was written. */
  note: string | null;
}

export interface TaskTimeRequestsView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'not-visible' | 'lookup-failed';
  /** What the task carries now, or null when it was not read. */
  now: AskBaseline | null;
  /** The open request, if there is one. */
  open: TimeRequest | null;
  /** Closed requests, newest first. */
  past: TimeRequest[];
  /** This viewer decides requests on this task. */
  decides: boolean;
  /** This viewer may send a request now. */
  mayAsk: boolean;
  /** Why this viewer, who is doing the work, may not ask now. Null when they may, or are not doing it. */
  askNote: string | null;
  mayWithdraw: boolean;
  mayDecline: boolean;
  mayApprove: boolean;
  /** Why this viewer, who decides, may not approve the open request now. */
  approveNote: string | null;
  /** The latest due date a request may ask for, when the task has a due date. */
  latestDueOn: string | null;
  /** Today, as the rules were judged. */
  today: string;
}

/** A request waiting on a decider, for the board. */
export interface WaitingTimeRequest {
  requestId: string;
  taskId: string;
  title: string;
  askedByName: string | null;
  askedAt: string;
}

export interface WaitingTimeRequestsView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'lookup-failed';
  /** Oldest first, at most WAITING_LIMIT. */
  items: WaitingTimeRequest[];
  /** There were more than WAITING_LIMIT. */
  more: boolean;
}

const WAITING_LIMIT = 50;

/** A DATE as YYYY-MM-DD, whichever way the driver handed it back, or null. */
function dayOf(v: any): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  return isoDay(String(v).slice(0, 10));
}

/**
 * Somebody who can decide a request on task `t` is still here: the person who assigned it, on an active
 * account, or an active lead over the assignee's department (the same test isLeadSql makes for a viewer).
 */
function decidersExistSql(): SQL {
  const lead = LEAD_ROLE_KEYS.length === 0 ? sql`false` : sql`EXISTS (
    SELECT 1 FROM users lu, hr_employees le
     WHERE le.id = t.employee_id
       AND lu.is_active = true
       AND lower(lu.role::text) IN (${LEAD_ROLE_LIST})
       AND lu.assigned_department_id IS NOT NULL
       AND le.department_id IS NOT NULL
       AND lu.assigned_department_id::text = le.department_id::text)`;
  return sql`((t.assigned_by_user_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM users du WHERE du.id = t.assigned_by_user_id AND du.is_active = true))
    OR ${lead})`;
}

/** What a write or the page needs first: the task, the viewer's roles on it, what it carries now. */
interface RequestSnapshot {
  id: string;
  title: string;
  status: TaskStatus;
  roles: TaskActorRole[];
  now: AskBaseline;
  /** The stored values as they are, for the guards that refuse to write over a concurrent change. */
  storedUs: string | null;
  storedException: string | null;
  storedDueOn: string | null;
  hasOpen: boolean;
  decidersExist: boolean;
}

async function readRequestSnapshot(taskId: string, viewer: string): Promise<RequestSnapshot | null> {
  const r = rows(await db.execute(sql`
    SELECT t.id, t.title, ${CANON} AS canonical_status,
           t.allocated_us, t.duration_exception, t.due_on,
           ${VIEWER_ROLE_COLUMNS(viewer)},
           EXISTS (SELECT 1 FROM employee_task_time_requests o
                    WHERE o.task_id = t.id AND o.closed_at IS NULL) AS has_open,
           ${decidersExistSql()} AS deciders_exist
      FROM employee_tasks t
     WHERE ${taskIdIs(taskId)}
       AND ${visibleToSql(viewer)}
     LIMIT 1`))[0];
  if (!r) return null;
  const exception = r.duration_exception === null || r.duration_exception === undefined ? null : String(r.duration_exception);
  return {
    id: String(r.id),
    title: String(r.title || ''),
    status: canonicalStatus(r.canonical_status) || 'assigned',
    roles: rolesFromRow(r),
    now: { us: parseStoredUs(r.allocated_us), exception, dueOn: dayOf(r.due_on) },
    storedUs: r.allocated_us === null || r.allocated_us === undefined ? null : String(r.allocated_us),
    storedException: exception,
    storedDueOn: dayOf(r.due_on),
    hasOpen: r.has_open === true,
    decidersExist: r.deciders_exist === true,
  };
}

/** Why the person doing the work may not ask now, or null when they may. Not asked of anybody else. */
function askRefusal(snap: RequestSnapshot): string | null {
  if (holdsAny(snap.roles, MANAGE)) return ASK_GOVERNS;
  if (!holdsAny(snap.roles, ASK_MORE_TIME)) return ASK_NOT_YOURS;
  if (NOT_YET_GIVEN_STATUSES.indexOf(snap.status) >= 0) return ASK_NOT_GIVEN;
  if (TIME_ASKABLE_STATUSES.indexOf(snap.status) < 0) return ASK_LOCKED;
  if (snap.hasOpen) return ASK_ALREADY_OPEN;
  if (!snap.decidersExist) return ASK_NOBODY;
  if (snap.now.us === null && snap.now.dueOn === null) return ASK_NOTHING_TO_EXTEND;
  return null;
}

function mapTimeRequest(r: any): TimeRequest {
  const outcome = String(r.outcome || '').trim();
  const reason = r.reason === null || r.reason === undefined ? null : (cleanTimeReason(r.reason) || null);
  const note = r.closing_note === null || r.closing_note === undefined ? null : (cleanTimeReason(r.closing_note) || null);
  return {
    id: String(r.id),
    askedByName: r.asked_by_name ? String(r.asked_by_name) : null,
    askedByViewer: r.asked_by_viewer === true,
    askedUs: parseStoredUs(r.asked_us),
    askedDueOn: dayOf(r.asked_due_on),
    from: {
      us: parseStoredUs(r.from_us),
      exception: r.from_exception === null || r.from_exception === undefined ? null : String(r.from_exception),
      dueOn: dayOf(r.from_due_on),
    },
    askedAt: instantOf(r.asked_at) || '',
    outcome: outcome === 'approved' || outcome === 'declined' || outcome === 'withdrawn' ? outcome : null,
    closedByName: r.closed_by_name ? String(r.closed_by_name) : null,
    closedAt: instantOf(r.closed_at),
    reason,
    note,
  };
}

/**
 * One task's requests for more time, as this viewer may read them, and what this viewer may do about
 * them now. Read under the task's own visibility clause; the reason and the note come back only for the
 * person who asked and the people who decide.
 */
export async function getTaskTimeRequests(
  taskId: string,
  viewerUserId: string,
  opts: { todayIso?: string } = {},
): Promise<TaskTimeRequestsView> {
  const viewer = String(viewerUserId || '').trim();
  const today = isoDay(opts.todayIso) || civilToday();
  const empty = (reason: TaskTimeRequestsView['reason'], ok: boolean): TaskTimeRequestsView => ({
    ok, reason, now: null, open: null, past: [], decides: false, mayAsk: false, askNote: null,
    mayWithdraw: false, mayDecline: false, mayApprove: false, approveNote: null, latestDueOn: null, today,
  });
  if (!viewer || !UUID_RE.test(viewer) || !String(taskId || '').trim()) return empty('no-viewer', false);

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskTimeRequestSchema();

    const snap = await readRequestSnapshot(taskId, viewer);
    if (!snap) return empty('not-visible', true);

    const list = rows(await db.execute(sql`
      SELECT q.id, q.asked_us, q.asked_due_on, q.from_us, q.from_exception, q.from_due_on,
             q.asked_at, q.outcome, q.closed_at,
             ${nameOfUser(sql`q.asked_by_user_id`)} AS asked_by_name,
             ${nameOfUser(sql`q.closed_by_user_id`)} AS closed_by_name,
             (q.asked_by_user_id = ${viewer}::uuid) AS asked_by_viewer,
             CASE WHEN q.asked_by_user_id = ${viewer}::uuid OR ${actorHasAnyRoleSql(viewer, MANAGE)}
                  THEN q.reason END AS reason,
             CASE WHEN q.asked_by_user_id = ${viewer}::uuid OR ${actorHasAnyRoleSql(viewer, MANAGE)}
                  THEN q.closing_note END AS closing_note
        FROM employee_task_time_requests q
        JOIN employee_tasks t ON t.id = q.task_id
       WHERE ${taskIdIs(taskId)}
         AND ${visibleToSql(viewer)}
       ORDER BY q.asked_at DESC, q.id DESC
       LIMIT 50`)).map(mapTimeRequest);

    // At most one is open (the unique index); it is the newest, since none can be asked while it is.
    const open = list.find((x) => x.outcome === null) || null;
    const past = list.filter((x) => x.outcome !== null);
    const decides = holdsAny(snap.roles, MANAGE);
    const doing = holdsAny(snap.roles, ASK_MORE_TIME) && !decides;
    const refusal = doing ? askRefusal(snap) : null;
    const mayDecline = !!open && decides && !open.askedByViewer;
    let approveNote: string | null = null;
    if (mayDecline && open) {
      if (TIME_ASKABLE_STATUSES.indexOf(snap.status) < 0) approveNote = APPROVE_LOCKED;
      else if (!baselineMatches(snap.now, open.from)) approveNote = REQUEST_STALE;
      else if (open.askedDueOn !== null && open.askedDueOn < today) approveNote = APPROVE_DATE_PASSED;
    }
    return {
      ok: true,
      reason: 'ok',
      now: snap.now,
      open,
      past,
      decides,
      mayAsk: doing && refusal === null,
      // Their own open request is shown with its withdraw button, so it needs no sentence besides.
      askNote: refusal === ASK_ALREADY_OPEN && open && open.askedByViewer ? null : refusal,
      mayWithdraw: !!open && open.askedByViewer,
      mayDecline,
      mayApprove: mayDecline && approveNote === null,
      approveNote,
      latestDueOn: snap.now.dueOn ? latestDueOn(snap.now.dueOn, today) : null,
      today,
    };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return empty('not-set-up', false);
    logFail('getTaskTimeRequests', e);
    return empty('lookup-failed', false);
  }
}

/**
 * The requests waiting on this viewer: open, on a task this viewer decides, asked by somebody else.
 * Oldest first, so the longest wait is at the top. For the board, which has no other way to tell a
 * decider that somebody is waiting: the task engine sends no notifications.
 */
export async function listTimeRequestsWaitingOn(viewerUserId: string): Promise<WaitingTimeRequestsView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer || !UUID_RE.test(viewer)) return { ok: false, reason: 'no-viewer', items: [], more: false };
  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskTimeRequestSchema();
    const list = rows(await db.execute(sql`
      SELECT q.id, q.task_id, t.title, q.asked_at,
             ${nameOfUser(sql`q.asked_by_user_id`)} AS asked_by_name
        FROM employee_task_time_requests q
        JOIN employee_tasks t ON t.id = q.task_id
       WHERE q.closed_at IS NULL
         AND q.asked_by_user_id <> ${viewer}::uuid
         AND ${actorHasAnyRoleSql(viewer, MANAGE)}
       ORDER BY q.asked_at ASC, q.id ASC
       LIMIT ${WAITING_LIMIT + 1}`));
    const items = list.slice(0, WAITING_LIMIT).map((r: any): WaitingTimeRequest => ({
      requestId: String(r.id),
      taskId: String(r.task_id),
      title: String(r.title || '') || 'Untitled task',
      askedByName: r.asked_by_name ? String(r.asked_by_name) : null,
      askedAt: instantOf(r.asked_at) || '',
    }));
    return { ok: true, reason: 'ok', items, more: list.length > WAITING_LIMIT };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, reason: 'not-set-up', items: [], more: false };
    logFail('listTimeRequestsWaitingOn', e);
    return { ok: false, reason: 'lookup-failed', items: [], more: false };
  }
}

/** The values an audit record of a request carries: never a reason, never a note. */
const auditPoint = (us: number | null, dueOn: string | null) => ({ allocatedUs: us, dueOn });

/**
 * ASK FOR MORE TIME on a task: a longer time allowed, a later due date, or both, with a reason.
 *
 * Checked before anything is written: the asker can see the task, is doing it and does not govern it,
 * the work has been given out and is still to be done, no request is open, somebody can decide it, and
 * what is asked is more than the task carries now (checkTimeAsk). The INSERT re-checks the status and the
 * roles, and copies what the task carries from the row itself, guarded on the values the checks were made
 * against, so a concurrent change makes it write nothing. The unique index refuses a second open request
 * sent at the same moment.
 */
export async function askForMoreTime(
  taskId: string,
  actorUserId: string,
  ask: { us?: unknown; dueOn?: unknown; reason?: unknown },
  opts: { ipAddress?: string | null; todayIso?: string } = {},
): Promise<{ ok: boolean; requestId?: string; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  if (!actor || !id || !UUID_RE.test(actor) || !UUID_RE.test(id)) return { ok: false, error: NOT_AVAILABLE };
  const today = isoDay(opts.todayIso) || civilToday();

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskTimeRequestSchema();

    const snap = await readRequestSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    const refusal = askRefusal(snap);
    if (refusal) return { ok: false, error: refusal };

    const checked = checkTimeAsk(ask, snap.now, today);
    if (!checked.ok) return { ok: false, error: checked.error };
    const a = checked.ask;

    let r: any;
    try {
      r = rows(await db.execute(sql`
        INSERT INTO employee_task_time_requests
               (task_id, asked_by_user_id, asked_us, asked_due_on, from_us, from_exception, from_due_on, reason)
        SELECT t.id, ${actor}::uuid, ${a.us === null ? null : String(a.us)}::bigint, ${a.dueOn}::date,
               t.allocated_us, t.duration_exception, t.due_on, ${a.reason}
          FROM employee_tasks t
         WHERE ${taskIdIs(id)}
           AND ${CANON} IN (${statusList(TIME_ASKABLE_STATUSES)})
           AND ${actorHasAnyRoleSql(actor, ASK_MORE_TIME)}
           AND NOT ${actorHasAnyRoleSql(actor, MANAGE)}
           AND t.allocated_us IS NOT DISTINCT FROM ${snap.storedUs}::bigint
           AND t.duration_exception IS NOT DISTINCT FROM ${snap.storedException}::text
           AND t.due_on IS NOT DISTINCT FROM ${snap.storedDueOn}::date
        RETURNING id`))[0];
    } catch (e: any) {
      // 23505: the unique index, a request sent at the same moment as this one.
      if (String(e?.cause?.code || e?.code || '') === '23505') return { ok: false, error: ASK_ALREADY_OPEN };
      throw e;
    }
    if (!r?.id) return { ok: false, error: TIME_CHANGED_UNDERNEATH };

    await logAudit({
      userId: actor,
      action: 'task.time.ask',
      entity: 'employee_task',
      entityId: snap.id,
      diff: {
        requestId: String(r.id),
        title: snap.title,
        asked: auditPoint(a.us, a.dueOn),
        from: auditPoint(snap.now.us, snap.now.dueOn),
        roles: snap.roles,
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true, requestId: String(r.id) };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: REQUESTS_NOT_SET_UP };
    logFail('askForMoreTime', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/** The open request with this id on this task, for a decision or a withdrawal. Read under the task's visibility. */
async function readOpenRequest(taskId: string, requestId: string, viewer: string): Promise<TimeRequest & { askedByUserId: string } | null> {
  const r = rows(await db.execute(sql`
    SELECT q.id, q.asked_by_user_id, q.asked_us, q.asked_due_on, q.from_us, q.from_exception, q.from_due_on,
           q.asked_at, q.outcome, q.closed_at,
           (q.asked_by_user_id = ${viewer}::uuid) AS asked_by_viewer
      FROM employee_task_time_requests q
      JOIN employee_tasks t ON t.id = q.task_id
     WHERE q.id = ${requestId}::uuid
       AND ${taskIdIs(taskId)}
       AND q.closed_at IS NULL
       AND ${visibleToSql(viewer)}
     LIMIT 1`))[0];
  if (!r) return null;
  return { ...mapTimeRequest(r), askedByUserId: String(r.asked_by_user_id) };
}

/**
 * DECIDE A REQUEST FOR MORE TIME: approve it, which sets what it asked for, or decline it, with a reason.
 *
 * Only somebody who governs the task (MANAGE) and did not ask it. Approving also needs the work to be still
 * to be done, the task to carry what the request was asked against, and a due date asked for not to have
 * passed. The approval is one statement: the request row locked, the task updated under the same guards,
 * the request closed from the update's own RETURNING, and the record of the time allowed written when it
 * moved, so a request is approved exactly when the task carries what it asked for.
 */
export async function decideTimeRequest(
  taskId: string,
  actorUserId: string,
  requestId: string,
  decision: 'approve' | 'decline',
  opts: { note?: string | null; ipAddress?: string | null; todayIso?: string } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  const reqId = String(requestId || '').trim();
  if (!actor || !id || !reqId || !UUID_RE.test(actor) || !UUID_RE.test(id) || !UUID_RE.test(reqId)) {
    return { ok: false, error: NOT_AVAILABLE };
  }
  if (decision !== 'approve' && decision !== 'decline') return { ok: false, error: NOT_AVAILABLE };
  const noteRead = checkDecisionNote(decision, opts.note);
  if (!noteRead.ok) return { ok: false, error: noteRead.error };
  const note = noteRead.note;
  const today = isoDay(opts.todayIso) || civilToday();

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskTimeRequestSchema();

    const snap = await readRequestSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    if (!holdsAny(snap.roles, MANAGE)) return { ok: false, error: DECIDE_NOT_YOURS };
    const req = await readOpenRequest(id, reqId, actor);
    if (!req) return { ok: false, error: REQUEST_GONE };
    if (req.askedByUserId === actor) return { ok: false, error: DECIDE_OWN };

    if (decision === 'decline') {
      const r = rows(await db.execute(sql`
        UPDATE employee_task_time_requests AS q
           SET outcome = 'declined', closed_by_user_id = ${actor}::uuid, closed_at = NOW(), closing_note = ${note}
         WHERE q.id = ${reqId}::uuid
           AND q.task_id = ${snap.id}::uuid
           AND q.closed_at IS NULL
           AND q.asked_by_user_id <> ${actor}::uuid
           AND EXISTS (SELECT 1 FROM employee_tasks t WHERE t.id = q.task_id AND ${actorHasAnyRoleSql(actor, MANAGE)})
        RETURNING q.id`))[0];
      if (!r?.id) return { ok: false, error: REQUEST_GONE };
      await logAudit({
        userId: actor,
        action: 'task.time.decline',
        entity: 'employee_task',
        entityId: snap.id,
        diff: {
          requestId: reqId,
          title: snap.title,
          asked: auditPoint(req.askedUs, req.askedDueOn),
          from: auditPoint(req.from.us, req.from.dueOn),
          roles: snap.roles,
        },
        ipAddress: opts.ipAddress || undefined,
      });
      return { ok: true };
    }

    if (TIME_ASKABLE_STATUSES.indexOf(snap.status) < 0) return { ok: false, error: APPROVE_LOCKED };
    if (!baselineMatches(snap.now, req.from)) return { ok: false, error: REQUEST_STALE };
    if (req.askedDueOn !== null && req.askedDueOn < today) return { ok: false, error: APPROVE_DATE_PASSED };

    const r = rows(await db.execute(sql`
      WITH lk AS (
        SELECT q.id, q.task_id, q.asked_us, q.asked_due_on, q.from_us, q.from_exception, q.from_due_on
          FROM employee_task_time_requests q
         WHERE q.id = ${reqId}::uuid
           AND q.task_id = ${snap.id}::uuid
           AND q.closed_at IS NULL
           AND q.asked_by_user_id <> ${actor}::uuid
         FOR UPDATE
      ), upd AS (
        UPDATE employee_tasks AS t
           SET allocated_us = CASE WHEN lk.asked_us IS NULL THEN t.allocated_us ELSE lk.asked_us END,
               duration_exception = CASE WHEN lk.asked_us IS NULL THEN t.duration_exception ELSE NULL END,
               duration_set_by_user_id = CASE WHEN lk.asked_us IS NULL THEN t.duration_set_by_user_id ELSE ${actor}::uuid END,
               duration_set_at = CASE WHEN lk.asked_us IS NULL THEN t.duration_set_at ELSE NOW() END,
               due_on = CASE WHEN lk.asked_due_on IS NULL THEN t.due_on ELSE lk.asked_due_on END,
               updated_at = NOW()
          FROM lk
         WHERE t.id = lk.task_id
           AND ${CANON} IN (${statusList(TIME_ASKABLE_STATUSES)})
           AND ${actorHasAnyRoleSql(actor, MANAGE)}
           AND t.allocated_us IS NOT DISTINCT FROM lk.from_us
           AND t.duration_exception IS NOT DISTINCT FROM lk.from_exception
           AND t.due_on IS NOT DISTINCT FROM lk.from_due_on
        RETURNING t.id, t.allocated_us, t.duration_exception, t.duration_set_at, lk.id AS request_id, lk.asked_us
      ), dec AS (
        UPDATE employee_task_time_requests AS q
           SET outcome = 'approved', closed_by_user_id = ${actor}::uuid, closed_at = NOW(), closing_note = ${note}
          FROM upd
         WHERE q.id = upd.request_id
        RETURNING q.id
      ), rec AS (
        INSERT INTO employee_task_duration_changes (task_id, allocated_us, exception_reason, change_reason, set_by_user_id, set_at)
        SELECT upd.id, upd.allocated_us, upd.duration_exception, ${APPROVED_CHANGE_REASON}, ${actor}::uuid, upd.duration_set_at
          FROM upd
         WHERE upd.asked_us IS NOT NULL
        RETURNING task_id
      )
      SELECT upd.id, upd.request_id, (SELECT COUNT(*)::int FROM dec) AS closed FROM upd`))[0];

    // Zero rows after the checks passed: the request was decided or withdrawn, the task moved or changed,
    // or a role went, in between.
    if (!r?.id) return { ok: false, error: TIME_CHANGED_UNDERNEATH };

    await logAudit({
      userId: actor,
      action: 'task.time.approve',
      entity: 'employee_task',
      entityId: snap.id,
      diff: {
        requestId: reqId,
        title: snap.title,
        asked: auditPoint(req.askedUs, req.askedDueOn),
        from: auditPoint(req.from.us, req.from.dueOn),
        roles: snap.roles,
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: REQUESTS_NOT_SET_UP };
    logFail('decideTimeRequest', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/** WITHDRAW A REQUEST FOR MORE TIME, by the person who asked it, while it is open. */
export async function withdrawTimeRequest(
  taskId: string,
  actorUserId: string,
  requestId: string,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  const reqId = String(requestId || '').trim();
  if (!actor || !id || !reqId || !UUID_RE.test(actor) || !UUID_RE.test(id) || !UUID_RE.test(reqId)) {
    return { ok: false, error: NOT_AVAILABLE };
  }

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskTimeRequestSchema();

    const snap = await readRequestSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    const req = await readOpenRequest(id, reqId, actor);
    if (!req) return { ok: false, error: REQUEST_GONE };
    if (req.askedByUserId !== actor) return { ok: false, error: 'Only the person who asked for more time can withdraw the request.' };

    const r = rows(await db.execute(sql`
      UPDATE employee_task_time_requests AS q
         SET outcome = 'withdrawn', closed_by_user_id = ${actor}::uuid, closed_at = NOW()
       WHERE q.id = ${reqId}::uuid
         AND q.task_id = ${snap.id}::uuid
         AND q.closed_at IS NULL
         AND q.asked_by_user_id = ${actor}::uuid
         AND EXISTS (SELECT 1 FROM employee_tasks t WHERE t.id = q.task_id AND ${visibleToSql(actor)})
      RETURNING q.id`))[0];
    if (!r?.id) return { ok: false, error: REQUEST_GONE };

    await logAudit({
      userId: actor,
      action: 'task.time.withdraw',
      entity: 'employee_task',
      entityId: snap.id,
      diff: {
        requestId: reqId,
        title: snap.title,
        asked: auditPoint(req.askedUs, req.askedDueOn),
        from: auditPoint(req.from.us, req.from.dueOn),
        roles: snap.roles,
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: REQUESTS_NOT_SET_UP };
    logFail('withdrawTimeRequest', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// -------------------------------------------------------------------------------------------------
// SIXTH PASS — THE TIME WORKED ON A TASK, AND THE TIME LEFT (the owner, 2026-12-30; directive I.3, I.4, I.5,
// I.6, I.8, I.12 and I.14).
//
// WHAT IT IS. A record, kept by the people doing a task, of the time they spent on it: one row in
// employee_task_time_entries per stretch of time, in the name of the person who recorded it. There are two
// ways, and both are that person's own act. A timer, started and stopped on the task's page, whose two ends
// are the database's clock (NOW()), never the browser's (I.3). Or a span typed in by hand, in India time, for
// work done away from the page; it says it was entered by hand, and when. Nothing is ever recorded because
// somebody is signed in, has a page open or is moving a mouse (I.5): the time is what the person recorded and
// nothing else. The rules for a hand entry, and how times read, are in src/lib/task-work-time-rule.ts; the
// table is in src/lib/task-work-time-schema.ts. The daily time logs are a different record and are not read.
//
// WHO RECORDS: whoever is doing the work (RECORD_TIME: the assignee, or somebody named as working on it), for
// themselves only; nobody records time in somebody else's name. WHEN: while the work has been given out and is
// still to be done (TIME_RECORDABLE_STATUSES). A running timer can always be stopped by its owner, from the
// task's page or the board, even after the task has moved on or they were taken off it: a stop adds nothing
// that was not already running. A mistake is voided by the person who recorded it, with a reason, and the
// entry stays in the record, struck through (I.14). Nothing is edited and nothing is deleted.
//
// ONE STRETCH OF TIME IS RECORDED ONCE (I.8). A person has at most one running timer, on any task, and the
// database holds that with a unique index. Nothing a person records may overlap anything else they recorded,
// on this task or another, a running timer included. That rule spans rows, so no index can hold it: each write
// that adds time runs in a transaction that first takes a lock on the person (pg_advisory_xact_lock), so two
// of their writes at the same moment run one after the other, and the second one's check, a later statement
// than the lock, sees the first one's row.
//
// THE TIME LEFT is the time allowed (the fourth pass) less the time recorded on the task, by everybody, in
// entries that have stopped and are not voided. A running timer is shown as running and counted once it stops.
// NOT A PENALTY (I.11.3): more recorded than allowed is said in plain words and nothing follows from it; the
// person doing the work can ask for more time (the fifth pass).
//
// WHO SEES WHAT. How much has been recorded on the task, by how many people, since when, and the time left are
// part of the task, visible to whoever can see it, as the time allowed is (I.4: "recorded execution
// duration"). The entries themselves, with their notes, and the time per person are read only by the person
// who recorded them and by the people who govern the task (MANAGE), chosen in the WHERE clause. Nothing ranks
// anybody: the time per person is in name order. The audit records go under their own entity, so the task's
// activity trail does not fill up with every timer, and they carry no note and no reason.
//
// NEW SCHEMA CANNOT TAKE DOWN OLD SURFACES. No reader that existed before names the new table. Every reader
// below reports 'not-set-up' for a database without it (42P01) or without the fourth pass's columns (42703).
// -------------------------------------------------------------------------------------------------

/** Who records time on a task: the people doing it, each for themselves. Governing a task is not doing it. */
const RECORD_TIME: TaskActorRole[] = ['assignee', 'co_assignee'];

/** The audit records of time worked go under their own entity, so the task's activity trail is not filled. */
const WORK_AUDIT_ENTITY = 'employee_task_time_entry';

/** The lock a write that adds time takes on the person first: one key per person, whatever the task. */
const WORK_LOCK_PREFIX = 'task-work-time:';

/** At most this many entries are read for one task's page. The totals are always over every entry. */
const WORK_ENTRY_LIMIT = 100;

/** How long the entry `e`, a running timer, has run so far, by the database's clock: never less than zero. */
const ELAPSED_US: SQL = sql`GREATEST(0, (EXTRACT(EPOCH FROM (NOW() - e.started_at)) * 1000000)::bigint)`;

const WORK_NOT_SET_UP = 'Recording time worked is not switched on yet, so nothing was saved.';
const WORK_NOT_YOURS = 'Time on a task is recorded by the people doing it, each for themselves.';
const WORK_NOT_GIVEN = 'This task has not been given out yet, so there is no work to record time on.';
const WORK_LOCKED = 'Time is recorded while the work is still to be done. This task has been handed in or closed.';
const TIMER_ALREADY_HERE = 'Your timer is already running on this task.';
const TIMER_JUST_STARTED = 'A timer of yours was started a moment ago, perhaps in another tab. Only one timer runs '
  + 'at a time: stop that one first.';
const TIMER_GONE = 'That timer is not running any more. Reload the page to see what was recorded.';
const ENTRY_RUNNING = 'That entry is a timer that is still running. Stop it first, then void it if it was a mistake.';
const ENTRY_GONE = 'That is not an entry you can void. It may have been voided already: reload the page to see '
  + 'where it stands.';
const HAND_FUTURE = 'That ends later than now. Time can be entered once it has been worked.';

/** One stretch of time on a task, as this viewer may read it. */
export interface WorkEntry {
  id: string;
  /** The person who recorded it. */
  whoName: string | null;
  /** This viewer recorded it. */
  mine: boolean;
  source: WorkSource;
  startedAt: string;
  /** Null while a timer is running. */
  endedAt: string | null;
  /** Whole microseconds. Null while a timer is running. */
  workedUs: number | null;
  /** How long a running timer has run so far, by the database's clock. Null once it has stopped. */
  runningUs: number | null;
  /** When it was written: for a hand entry, when it was typed in. */
  recordedAt: string;
  /** The note on a hand entry, in the words of the person who entered it. */
  note: string | null;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string | null;
}

/** How much one person has recorded on a task, for the people who govern it. */
export interface WorkPerson {
  name: string | null;
  mine: boolean;
  /** Stopped and not voided. */
  totalUs: number;
  /** A timer of theirs is running on it now. */
  running: boolean;
}

/** A person's running timer, wherever it is. */
export interface RunningTimer {
  entryId: string;
  taskId: string;
  /** The task's title, or null when the person can no longer see the task. */
  title: string | null;
  startedAt: string;
  /** How long it has run so far, by the database's clock. */
  runningUs: number;
}

export interface TaskWorkTimeView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'not-visible' | 'lookup-failed';
  /** Recorded on the task by everybody: entries that have stopped and are not voided. */
  totalUs: number;
  /** How many people recorded that. */
  people: number;
  /** When the earliest entry that still counts began (I.4: the actual start), or null. */
  firstStartedAt: string | null;
  /** The time allowed now, or null when there is none: none set yet, or No set time. */
  allocatedUs: number | null;
  /** The task has No set time, with a reason. */
  noSetTime: boolean;
  /** This viewer's own recorded total on this task. */
  mineUs: number;
  /** This viewer's timer, when it is running on this task. */
  running: RunningTimer | null;
  /** This viewer's timer, when it is running on another task. Only for somebody doing this one. */
  runningElsewhere: RunningTimer | null;
  /** This viewer's own entries, or everybody's for the people who govern the task; newest first. */
  entries: WorkEntry[];
  /** There were more than WORK_ENTRY_LIMIT. */
  entriesMore: boolean;
  /** The time per person, in name order, for the people who govern the task. Empty for everybody else. */
  byPerson: WorkPerson[];
  /** This viewer governs the task, so the entries and the time per person are everybody's. */
  seesEveryone: boolean;
  /** This viewer is doing the work. */
  doing: boolean;
  /** This viewer may start a timer or enter time now. */
  mayRecord: boolean;
  /** Why this viewer, who is doing the work, may not record now. Null when they may, or are not doing it. */
  recordNote: string | null;
  /** The first day a hand entry may name, YYYY-MM-DD: the day the task was created, in India. */
  firstDay: string | null;
  /** Today in India, as the rules were judged. */
  today: string;
}

export interface MyRunningTimerView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'lookup-failed';
  running: RunningTimer | null;
}

export interface TaskWorkTotalsView {
  ok: boolean;
  reason: 'ok' | 'not-set-up' | 'no-viewer' | 'lookup-failed';
  /** Keyed by task id: the time recorded, stopped and not voided. A task with none, or not visible, is absent. */
  byId: { [taskId: string]: number };
}

/** A stored count of microseconds that may be zero. A SUM comes back from postgres-js as a string. */
function usOrZero(v: any): number {
  return parseStoredUs(v) ?? 0;
}

/** Why the viewer may not record time on a task now, or null when they may. */
function recordRefusal(status: TaskStatus, roles: TaskActorRole[]): string | null {
  if (!holdsAny(roles, RECORD_TIME)) return WORK_NOT_YOURS;
  if (NOT_YET_GIVEN_STATUSES.indexOf(status) >= 0) return WORK_NOT_GIVEN;
  if (TIME_RECORDABLE_STATUSES.indexOf(status) < 0) return WORK_LOCKED;
  return null;
}

/** Where somebody's running timer is, said to them when they try to start another. */
function timerElsewhere(title: string | null): string {
  return title === null
    ? 'Your timer is running on a task you are no longer on. Only one timer runs at a time: stop it from your '
      + 'task board first.'
    : 'Your timer is running on another task, "' + title + '". Only one timer runs at a time: stop that one first.';
}

/** What a write needs to know first: the task, the viewer's roles on it, and the India day it was created. */
interface WorkSnapshot {
  id: string;
  title: string;
  status: TaskStatus;
  roles: TaskActorRole[];
  createdDay: string | null;
}

async function readWorkSnapshot(taskId: string, viewer: string): Promise<WorkSnapshot | null> {
  const r = rows(await db.execute(sql`
    SELECT t.id, t.title, ${CANON} AS canonical_status,
           ((t.created_at AT TIME ZONE ${WORK_TIME_ZONE})::date)::text AS created_day,
           ${VIEWER_ROLE_COLUMNS(viewer)}
      FROM employee_tasks t
     WHERE ${taskIdIs(taskId)}
       AND ${visibleToSql(viewer)}
     LIMIT 1`))[0];
  if (!r) return null;
  return {
    id: String(r.id),
    title: String(r.title || ''),
    status: canonicalStatus(r.canonical_status) || 'assigned',
    roles: rolesFromRow(r),
    createdDay: dayOf(r.created_day),
  };
}

/** This person's running timer, on any task, or null. The title only where they can still see the task. */
async function readRunningTimer(viewer: string): Promise<RunningTimer | null> {
  const r = rows(await db.execute(sql`
    SELECT e.id, e.task_id, e.started_at, ${ELAPSED_US} AS running_us,
           (SELECT COALESCE(t.title, '') FROM employee_tasks t
             WHERE t.id = e.task_id AND ${visibleToSql(viewer)}) AS title
      FROM employee_task_time_entries e
     WHERE e.user_id = ${viewer}::uuid
       AND e.ended_at IS NULL
     ORDER BY e.started_at DESC, e.id DESC
     LIMIT 1`))[0];
  if (!r) return null;
  return {
    entryId: String(r.id),
    taskId: String(r.task_id),
    title: r.title === null || r.title === undefined ? null : (String(r.title) || 'Untitled task'),
    startedAt: instantOf(r.started_at) || '',
    runningUs: usOrZero(r.running_us),
  };
}

function mapWorkEntry(r: any): WorkEntry {
  const source = String(r.source || '').trim();
  return {
    id: String(r.id),
    whoName: r.who_name ? String(r.who_name) : null,
    mine: r.mine === true,
    source: source === 'hand' ? 'hand' : 'timer',
    startedAt: instantOf(r.started_at) || '',
    endedAt: instantOf(r.ended_at),
    workedUs: r.ended_at === null || r.ended_at === undefined ? null : usOrZero(r.worked_us),
    runningUs: r.ended_at === null || r.ended_at === undefined ? usOrZero(r.running_us) : null,
    recordedAt: instantOf(r.recorded_at) || '',
    note: r.note === null || r.note === undefined ? null : (cleanTimeReason(r.note) || null),
    voidedAt: instantOf(r.voided_at),
    voidedByName: r.voided_by_name ? String(r.voided_by_name) : null,
    voidReason: r.void_reason === null || r.void_reason === undefined ? null : (cleanTimeReason(r.void_reason) || null),
  };
}

/**
 * One task's time worked, as this viewer may read it, and what they may do about it now. The totals are read
 * under the task's own visibility clause; the entries and the time per person only for the person who recorded
 * them and for the people who govern the task.
 */
export async function getTaskWorkTime(
  taskId: string,
  viewerUserId: string,
  opts: { todayIso?: string } = {},
): Promise<TaskWorkTimeView> {
  const viewer = String(viewerUserId || '').trim();
  const today = isoDay(opts.todayIso) || civilToday();
  const empty = (reason: TaskWorkTimeView['reason'], ok: boolean): TaskWorkTimeView => ({
    ok, reason, totalUs: 0, people: 0, firstStartedAt: null, allocatedUs: null, noSetTime: false, mineUs: 0,
    running: null, runningElsewhere: null, entries: [], entriesMore: false, byPerson: [], seesEveryone: false,
    doing: false, mayRecord: false, recordNote: null, firstDay: null, today,
  });
  if (!viewer || !UUID_RE.test(viewer) || !String(taskId || '').trim()) return empty('no-viewer', false);

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskWorkTimeSchema();

    const head = rows(await db.execute(sql`
      SELECT t.id, ${CANON} AS canonical_status, t.allocated_us, t.duration_exception,
             ((t.created_at AT TIME ZONE ${WORK_TIME_ZONE})::date)::text AS created_day,
             ${VIEWER_ROLE_COLUMNS(viewer)},
             (SELECT COALESCE(SUM(w.worked_us), 0)::bigint FROM employee_task_time_entries w
               WHERE w.task_id = t.id AND w.voided_at IS NULL AND w.ended_at IS NOT NULL) AS total_us,
             (SELECT COUNT(DISTINCT w.user_id)::int FROM employee_task_time_entries w
               WHERE w.task_id = t.id AND w.voided_at IS NULL AND w.ended_at IS NOT NULL) AS people,
             (SELECT MIN(w.started_at) FROM employee_task_time_entries w
               WHERE w.task_id = t.id AND w.voided_at IS NULL) AS first_started_at,
             (SELECT COALESCE(SUM(w.worked_us), 0)::bigint FROM employee_task_time_entries w
               WHERE w.task_id = t.id AND w.voided_at IS NULL AND w.ended_at IS NOT NULL
                 AND w.user_id = ${viewer}::uuid) AS mine_us
        FROM employee_tasks t
       WHERE ${taskIdIs(taskId)}
         AND ${visibleToSql(viewer)}
       LIMIT 1`))[0];
    if (!head) return empty('not-visible', true);

    const status = canonicalStatus(head.canonical_status) || 'assigned';
    const roles = rolesFromRow(head);
    const seesEveryone = holdsAny(roles, MANAGE);
    const doing = holdsAny(roles, RECORD_TIME);
    const refusal = doing ? recordRefusal(status, roles) : null;
    const allocatedUs = parseStoredUs(head.allocated_us);

    const list = rows(await db.execute(sql`
      SELECT e.id, e.source, e.started_at, e.ended_at, e.worked_us, e.note, e.recorded_at,
             e.voided_at, e.void_reason,
             CASE WHEN e.ended_at IS NULL THEN ${ELAPSED_US} END AS running_us,
             (e.user_id = ${viewer}::uuid) AS mine,
             ${nameOfUser(sql`e.user_id`)} AS who_name,
             ${nameOfUser(sql`e.voided_by_user_id`)} AS voided_by_name
        FROM employee_task_time_entries e
        JOIN employee_tasks t ON t.id = e.task_id
       WHERE ${taskIdIs(taskId)}
         AND ${visibleToSql(viewer)}
         AND (e.user_id = ${viewer}::uuid OR ${actorHasAnyRoleSql(viewer, MANAGE)})
       ORDER BY e.started_at DESC, e.id DESC
       LIMIT ${WORK_ENTRY_LIMIT + 1}`));

    let byPerson: WorkPerson[] = [];
    if (seesEveryone) {
      byPerson = rows(await db.execute(sql`
        SELECT (e.user_id = ${viewer}::uuid) AS mine,
               ${nameOfUser(sql`e.user_id`)} AS who_name,
               COALESCE(SUM(e.worked_us) FILTER (WHERE e.ended_at IS NOT NULL), 0)::bigint AS total_us,
               BOOL_OR(e.ended_at IS NULL) AS running
          FROM employee_task_time_entries e
          JOIN employee_tasks t ON t.id = e.task_id
         WHERE ${taskIdIs(taskId)}
           AND ${visibleToSql(viewer)}
           AND ${actorHasAnyRoleSql(viewer, MANAGE)}
           AND e.voided_at IS NULL
         GROUP BY e.user_id
         ORDER BY who_name ASC NULLS LAST, e.user_id ASC`)).map((r: any): WorkPerson => ({
        name: r.who_name ? String(r.who_name) : null,
        mine: r.mine === true,
        totalUs: usOrZero(r.total_us),
        running: r.running === true,
      }));
    }

    const timer = await readRunningTimer(viewer);
    const here = timer && timer.taskId === String(head.id) ? timer : null;

    return {
      ok: true,
      reason: 'ok',
      totalUs: usOrZero(head.total_us),
      people: Number(head.people) || 0,
      firstStartedAt: instantOf(head.first_started_at),
      allocatedUs,
      noSetTime: allocatedUs === null && !!cleanTimeReason(head.duration_exception),
      mineUs: usOrZero(head.mine_us),
      running: here,
      runningElsewhere: timer && !here && doing ? timer : null,
      entries: list.slice(0, WORK_ENTRY_LIMIT).map(mapWorkEntry),
      entriesMore: list.length > WORK_ENTRY_LIMIT,
      byPerson,
      seesEveryone,
      doing,
      mayRecord: doing && refusal === null,
      recordNote: refusal,
      firstDay: dayOf(head.created_day),
      today,
    };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return empty('not-set-up', false);
    logFail('getTaskWorkTime', e);
    return empty('lookup-failed', false);
  }
}

/**
 * This viewer's running timer, wherever it is, for the board: the one place somebody taken off a task can still
 * stop a timer they left running on it.
 */
export async function getMyRunningTimer(viewerUserId: string): Promise<MyRunningTimerView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer || !UUID_RE.test(viewer)) return { ok: false, reason: 'no-viewer', running: null };
  try {
    await ensureTaskSchema();
    await ensureTaskWorkTimeSchema();
    return { ok: true, reason: 'ok', running: await readRunningTimer(viewer) };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, reason: 'not-set-up', running: null };
    logFail('getMyRunningTimer', e);
    return { ok: false, reason: 'lookup-failed', running: null };
  }
}

/**
 * The time recorded on each of a set of tasks, for a list such as the board. Scoped by the same visibility
 * clause as every other read here, so a task id this viewer may not see returns nothing, whoever passed it in.
 */
export async function readTaskWorkTotals(viewerUserId: string, taskIds: string[]): Promise<TaskWorkTotalsView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer || !UUID_RE.test(viewer)) return { ok: false, reason: 'no-viewer', byId: {} };
  const ids = Array.from(new Set((taskIds || []).map((s) => String(s || '').trim()).filter((s) => UUID_RE.test(s))))
    .slice(0, 1000);
  if (ids.length === 0) return { ok: true, reason: 'ok', byId: {} };

  try {
    await ensureTaskSchema();
    await ensureTaskWorkTimeSchema();
    const list = rows(await db.execute(sql`
      SELECT e.task_id, COALESCE(SUM(e.worked_us), 0)::bigint AS total_us
        FROM employee_task_time_entries e
        JOIN employee_tasks t ON t.id = e.task_id
       WHERE e.task_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         AND e.voided_at IS NULL
         AND e.ended_at IS NOT NULL
         AND ${visibleToSql(viewer)}
       GROUP BY e.task_id`));
    const byId: { [taskId: string]: number } = {};
    for (const r of list) {
      const us = usOrZero(r.total_us);
      if (us > 0) byId[String(r.task_id)] = us;
    }
    return { ok: true, reason: 'ok', byId };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, reason: 'not-set-up', byId: {} };
    logFail('readTaskWorkTotals', e);
    return { ok: false, reason: 'lookup-failed', byId: {} };
  }
}

/**
 * START A TIMER on a task, for the viewer, now by the database's clock.
 *
 * Checked before anything is written: the viewer can see the task, is doing the work, the work has been given
 * out and is still to be done, and no timer of theirs is running anywhere. The INSERT runs after the person's
 * lock, re-checks the status and the roles from the row, and writes nothing if anything of theirs is still
 * running or reaches past now. The unique index refuses a second running timer started at the same moment.
 */
export async function startTaskTimer(
  taskId: string,
  actorUserId: string,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; entryId?: string; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  if (!actor || !id || !UUID_RE.test(actor) || !UUID_RE.test(id)) return { ok: false, error: NOT_AVAILABLE };

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskWorkTimeSchema();

    const snap = await readWorkSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    const refusal = recordRefusal(snap.status, snap.roles);
    if (refusal) return { ok: false, error: refusal };
    const running = await readRunningTimer(actor);
    if (running) return { ok: false, error: running.taskId === snap.id ? TIMER_ALREADY_HERE : timerElsewhere(running.title) };

    let entryId: string | null = null;
    try {
      entryId = await db.transaction(async (tx: any) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${WORK_LOCK_PREFIX + actor}, 0))`);
        const r = rows(await tx.execute(sql`
        INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at)
        SELECT t.id, ${actor}::uuid, 'timer', NOW()
          FROM employee_tasks t
         WHERE ${taskIdIs(id)}
           AND ${CANON} IN (${statusList(TIME_RECORDABLE_STATUSES)})
           AND ${actorHasAnyRoleSql(actor, RECORD_TIME)}
           AND NOT EXISTS (
             SELECT 1 FROM employee_task_time_entries o
              WHERE o.user_id = ${actor}::uuid
                AND o.voided_at IS NULL
                AND (o.ended_at IS NULL OR o.ended_at > NOW()))
        RETURNING id`))[0];
        return r?.id ? String(r.id) : null;
      });
    } catch (e: any) {
      // 23505: the unique index, a timer of theirs started at the same moment as this one.
      if (String(e?.cause?.code || e?.code || '') === '23505') return { ok: false, error: TIMER_JUST_STARTED };
      throw e;
    }
    if (!entryId) {
      // Zero rows after the checks passed: a timer of theirs started, or the task moved or a role went, in between.
      const again = await readRunningTimer(actor);
      if (again) return { ok: false, error: again.taskId === snap.id ? TIMER_ALREADY_HERE : timerElsewhere(again.title) };
      return { ok: false, error: TIME_CHANGED_UNDERNEATH };
    }

    await logAudit({
      userId: actor,
      action: 'task.work.start',
      entity: WORK_AUDIT_ENTITY,
      entityId: entryId,
      diff: { taskId: snap.id, title: snap.title, source: 'timer', roles: snap.roles },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true, entryId };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: WORK_NOT_SET_UP };
    logFail('startTaskTimer', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * STOP A TIMER: the viewer's own, running, by its id; on the task's page, also only on that task. Always
 * allowed, whatever the task's status and whether or not they are still on it, because a stop adds nothing that
 * was not already running. The end is the database's clock, and the length is written with it, never less than
 * zero should that clock ever be set back.
 */
export async function stopTaskTimer(
  actorUserId: string,
  entryId: string,
  opts: { taskId?: string | null; ipAddress?: string | null } = {},
): Promise<{ ok: boolean; taskId?: string; workedUs?: number; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const eid = String(entryId || '').trim();
  const onTask = opts.taskId === null || opts.taskId === undefined ? null : String(opts.taskId).trim();
  if (!actor || !eid || !UUID_RE.test(actor) || !UUID_RE.test(eid)) return { ok: false, error: NOT_AVAILABLE };
  if (onTask !== null && !UUID_RE.test(onTask)) return { ok: false, error: NOT_AVAILABLE };

  try {
    await ensureTaskSchema();
    await ensureTaskWorkTimeSchema();
    const r = rows(await db.execute(sql`
      UPDATE employee_task_time_entries AS e
         SET ended_at = GREATEST(NOW(), e.started_at),
             worked_us = ${ELAPSED_US}
       WHERE e.id = ${eid}::uuid
         AND e.user_id = ${actor}::uuid
         AND e.ended_at IS NULL
         ${onTask === null ? sql`` : sql`AND e.task_id = ${onTask}::uuid`}
      RETURNING e.id, e.task_id, e.started_at, e.ended_at, e.worked_us`))[0];
    if (!r?.id) return { ok: false, error: TIMER_GONE };

    const workedUs = usOrZero(r.worked_us);
    await logAudit({
      userId: actor,
      action: 'task.work.stop',
      entity: WORK_AUDIT_ENTITY,
      entityId: eid,
      diff: {
        taskId: String(r.task_id),
        source: 'timer',
        startedAt: instantOf(r.started_at),
        endedAt: instantOf(r.ended_at),
        workedUs,
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true, taskId: String(r.task_id), workedUs };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: WORK_NOT_SET_UP };
    logFail('stopTaskTimer', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/** The entry a hand entry overlaps, in words: when it was, and on which task. */
function clashWords(c: any): string {
  const start = instantOf(c.started_at) || '';
  const end = instantOf(c.ended_at);
  const where = c.same_task === true
    ? 'on this task'
    : (c.title === null || c.title === undefined
      ? 'on a task you are no longer on'
      : 'on another task, "' + (String(c.title) || 'Untitled task') + '"');
  const startDay = dayOfInstant(start);
  let when: string;
  if (!end) {
    when = 'Your timer has been running since ' + clockOf(start) + ' on ' + dayWords(startDay);
  } else {
    const endDay = dayOfInstant(end);
    when = 'You already recorded time from ' + clockOf(start)
      + (endDay === startDay
        ? ' to ' + clockOf(end) + ' on ' + dayWords(startDay)
        : ' on ' + dayWords(startDay) + ' to ' + clockOf(end) + ' on ' + dayWords(endDay));
  }
  return when + ', ' + where + '. That overlaps this entry, and a stretch of time is recorded once.';
}

/** Why a hand entry that passed every check wrote nothing: what it overlaps, a clock that says it is not over, or a change. */
async function handRefusal(actor: string, taskId: string, s: HandSpan): Promise<string> {
  const clash = rows(await db.execute(sql`
    SELECT o.started_at, o.ended_at, (o.task_id = ${taskId}::uuid) AS same_task,
           (SELECT COALESCE(t.title, '') FROM employee_tasks t
             WHERE t.id = o.task_id AND ${visibleToSql(actor)}) AS title
      FROM employee_task_time_entries o
     WHERE o.user_id = ${actor}::uuid
       AND o.voided_at IS NULL
       AND o.started_at < ${s.endIso}::timestamptz
       AND (o.ended_at IS NULL OR o.ended_at > ${s.startIso}::timestamptz)
     ORDER BY o.started_at ASC, o.id ASC
     LIMIT 1`))[0];
  if (clash) return clashWords(clash);
  const clock = rows(await db.execute(sql`SELECT (${s.endIso}::timestamptz <= NOW()) AS over`))[0];
  if (clock && clock.over === false) return HAND_FUTURE;
  return TIME_CHANGED_UNDERNEATH;
}

/**
 * ENTER TIME BY HAND on a task: a day, a start and an end, in India time, and an optional note.
 *
 * Checked before anything is written: the viewer can see the task and is doing the work, the work has been given
 * out and is still to be done, and the span passes the rules (checkHandEntry: the end after the start, nothing in
 * the future, nothing before the day the task was created). The INSERT runs after the person's lock and
 * re-checks the status, the roles, the end against the database's own clock, the start against the task's
 * creation, and that nothing else the person recorded, on any task, overlaps it. When it writes nothing, the
 * refusal says which.
 */
export async function addHandTime(
  taskId: string,
  actorUserId: string,
  input: { day?: unknown; from?: unknown; to?: unknown; note?: unknown },
  opts: { ipAddress?: string | null; now?: Date } = {},
): Promise<{ ok: boolean; entryId?: string; workedUs?: number; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  if (!actor || !id || !UUID_RE.test(actor) || !UUID_RE.test(id)) return { ok: false, error: NOT_AVAILABLE };
  const now = opts.now instanceof Date && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();

  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskWorkTimeSchema();

    const snap = await readWorkSnapshot(id, actor);
    if (!snap) return { ok: false, error: NOT_AVAILABLE };
    const refusal = recordRefusal(snap.status, snap.roles);
    if (refusal) return { ok: false, error: refusal };
    const checked = checkHandEntry(input, { todayIso: dayOfInstant(now), nowHm: clockOf(now), createdDay: snap.createdDay });
    if (!checked.ok) return { ok: false, error: checked.error };
    const s = checked.span;

    const entryId: string | null = await db.transaction(async (tx: any) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${WORK_LOCK_PREFIX + actor}, 0))`);
      const r = rows(await tx.execute(sql`
        INSERT INTO employee_task_time_entries (task_id, user_id, source, started_at, ended_at, worked_us, note)
        SELECT t.id, ${actor}::uuid, 'hand', ${s.startIso}::timestamptz, ${s.endIso}::timestamptz,
               ${String(s.us)}::bigint, ${s.note}
          FROM employee_tasks t
         WHERE ${taskIdIs(id)}
           AND ${CANON} IN (${statusList(TIME_RECORDABLE_STATUSES)})
           AND ${actorHasAnyRoleSql(actor, RECORD_TIME)}
           AND ${s.endIso}::timestamptz <= NOW()
           AND ${s.startIso}::timestamptz >= ((t.created_at AT TIME ZONE ${WORK_TIME_ZONE})::date::timestamp AT TIME ZONE ${WORK_TIME_ZONE})
           AND NOT EXISTS (
             SELECT 1 FROM employee_task_time_entries o
              WHERE o.user_id = ${actor}::uuid
                AND o.voided_at IS NULL
                AND o.started_at < ${s.endIso}::timestamptz
                AND (o.ended_at IS NULL OR o.ended_at > ${s.startIso}::timestamptz))
        RETURNING id`))[0];
      return r?.id ? String(r.id) : null;
    });
    if (!entryId) return { ok: false, error: await handRefusal(actor, snap.id, s) };

    await logAudit({
      userId: actor,
      action: 'task.work.add',
      entity: WORK_AUDIT_ENTITY,
      entityId: entryId,
      diff: {
        taskId: snap.id,
        title: snap.title,
        source: 'hand',
        startedAt: s.startIso,
        endedAt: s.endIso,
        workedUs: s.us,
        roles: snap.roles,
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true, entryId, workedUs: s.us };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: WORK_NOT_SET_UP };
    logFail('addHandTime', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/**
 * VOID AN ENTRY recorded by mistake: the viewer's own, stopped, on this task, with a reason. The entry stays in
 * the record, struck through, with who voided it, when and why, and no longer counts. Allowed whatever the
 * task's status, because voiding only ever takes time away.
 */
export async function voidTimeEntry(
  taskId: string,
  actorUserId: string,
  entryId: string,
  reason: unknown,
  opts: { ipAddress?: string | null } = {},
): Promise<{ ok: boolean; error?: string }> {
  const actor = String(actorUserId || '').trim();
  const id = String(taskId || '').trim();
  const eid = String(entryId || '').trim();
  if (!actor || !id || !eid || !UUID_RE.test(actor) || !UUID_RE.test(id) || !UUID_RE.test(eid)) {
    return { ok: false, error: NOT_AVAILABLE };
  }
  const why = checkVoidReason(reason);
  if (!why.ok) return { ok: false, error: why.error };

  try {
    await ensureTaskSchema();
    await ensureTaskWorkTimeSchema();
    const r = rows(await db.execute(sql`
      UPDATE employee_task_time_entries AS e
         SET voided_at = NOW(), voided_by_user_id = ${actor}::uuid, void_reason = ${why.reason}
       WHERE e.id = ${eid}::uuid
         AND e.task_id = ${id}::uuid
         AND e.user_id = ${actor}::uuid
         AND e.ended_at IS NOT NULL
         AND e.voided_at IS NULL
         AND EXISTS (SELECT 1 FROM employee_tasks t WHERE t.id = e.task_id AND ${visibleToSql(actor)})
      RETURNING e.id, e.source, e.started_at, e.ended_at, e.worked_us`))[0];
    if (!r?.id) {
      const left = rows(await db.execute(sql`
        SELECT (e.ended_at IS NULL) AS running
          FROM employee_task_time_entries e
          JOIN employee_tasks t ON t.id = e.task_id
         WHERE e.id = ${eid}::uuid
           AND e.task_id = ${id}::uuid
           AND e.user_id = ${actor}::uuid
           AND e.voided_at IS NULL
           AND ${visibleToSql(actor)}
         LIMIT 1`))[0];
      return { ok: false, error: left && left.running === true ? ENTRY_RUNNING : ENTRY_GONE };
    }

    await logAudit({
      userId: actor,
      action: 'task.work.void',
      entity: WORK_AUDIT_ENTITY,
      entityId: eid,
      diff: {
        taskId: id,
        source: String(r.source || '') === 'hand' ? 'hand' : 'timer',
        startedAt: instantOf(r.started_at),
        endedAt: instantOf(r.ended_at),
        workedUs: usOrZero(r.worked_us),
      },
      ipAddress: opts.ipAddress || undefined,
    });
    return { ok: true };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { ok: false, error: WORK_NOT_SET_UP };
    logFail('voidTimeEntry', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// -------------------------------------------------------------------------------------------------
// SEVENTH PASS — A SUGGESTED TIME FROM FINISHED WORK (the owner, 2026-12-30; directive I.11.1, I.11.2, III.5.3
// and III.5.4).
//
// WHAT IT IS. When somebody sets a task's time allowed, they are shown how long finished work like it took,
// and the suggestion is filled in. The method and every rule about the numbers and the words are in
// src/lib/task-estimate-rule.ts (method finished-work-v1); this pass reads the history and records what was
// suggested with each setting, in the same statement as the setting (task-estimate-schema.ts).
//
// WHOSE HISTORY. Tasks whose assignee is in the same department as the person the work is for, read under
// visibleToSql() for the person setting the time: a suggestion is made only from tasks they can already see,
// so it can tell them nothing they could not read themselves, and two people may be shown different
// suggestions for the same task. Never the history of one person: this is not a measure of anybody's speed.
//
// THE OVERRIDE (I.11.2). A first time allowed outside the suggested range is refused without a reason, which is
// then stored with the setting as override_reason. The refusal carries the suggestion so the form can show it.
// Inside the range, a change (whose own reason is its justification), No set time, or no suggestion at all:
// nothing more is asked. The approval of a request for more time records no suggestion: the request is the
// proposal and the decision its approval (III.5.4).
//
// NOT A PENALTY (I.11.3). Nothing here compares a person with anybody, flags anybody or follows from a time
// being outside the range on its own. The suggestion and the reason are recorded and shown, nothing more.
//
// NEW SCHEMA CANNOT TAKE DOWN OLD SURFACES. One statement reads the history and names every column this pass
// adds in a subquery that reads nothing, so a database without them answers 42703 or 42P01 before anything
// runs. That answer, a failed read, or an unconfirmed one all mean the same thing to a writer: no suggestion,
// nothing asked for, and the statement it always sent. The record's reader falls back to the columns it always
// read (getTaskTimeView()).
// -------------------------------------------------------------------------------------------------

/** The statuses whose work counts as finished: signed off by its approver, or done. */
const FINISHED_STATUSES: TaskStatus[] = ['approved', 'completed'];

/** When a task finished, for the window: when it was completed, else when it last moved, else when last touched. */
const FINISHED_AT: SQL = sql`COALESCE(t.completed_at, t.status_changed_at, t.updated_at)`;

/** What a writer records with a setting. Null in its place means no suggestion could be worked out at all. */
interface EstimateRecord {
  /** The suggestion, or null when there was too little history or no department. */
  suggestion: TimeSuggestion | null;
  /** How many finished tasks the history held; null when there was no department to read. */
  tasks: number | null;
  departmentId: string | null;
}

/** What one read of the history came to, before anybody words it. */
type EstimateRead =
  | { kind: 'read'; targets: number; departmentId: string | null; build: ReturnType<typeof buildSuggestion> }
  | { kind: 'not-set-up' }
  | { kind: 'unconfirmed' }
  | { kind: 'failed' };

/** A suggestion for the person setting a time, or the reason there is none. */
export interface TimeSuggestionView {
  ok: boolean;
  reason: 'ok' | NoSuggestionReason;
  suggestion: TimeSuggestion | null;
  /** How many finished tasks the history held, when it was read: the count a too-few answer names. */
  tasks: number | null;
  departmentId: string | null;
  /** The department's name, for suggestTimeForAssignee(). A task's own page already has it. */
  departmentName: string | null;
}

/** A task with nothing set yet: the state a new task's first time allowed is judged against. */
function nothingSet(): CurrentTime {
  return { us: null, exception: null };
}

/** A count stored as an INTEGER, whichever way the driver handed it back. Null for anything but a whole number. */
function wholeCount(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** The department of the task's assignee, when this person can see the task. At most one row. */
function taskTargetSql(taskId: string, viewer: string): SQL {
  return sql`SELECT (SELECT he.department_id::text FROM hr_employees he WHERE he.id = t.employee_id LIMIT 1) AS department_id
      FROM employee_tasks t
     WHERE ${taskIdIs(taskId)}
       AND ${visibleToSql(viewer)}
     LIMIT 1`;
}

/** The department of a person, when they are still engaged and within the assigner's scope. At most one row. */
function assigneeTargetSql(employeeId: string, engaged: SQL, scope: SQL): SQL {
  return sql`SELECT e.department_id::text AS department_id
      FROM hr_employees e
     WHERE e.id::text = ${String(employeeId || '').trim()}
       AND ${engaged}
       AND ${scope}
     LIMIT 1`;
}

/**
 * THE ONE STATEMENT A SUGGESTION IS MADE FROM. It answers three things at once, and always returns exactly one
 * row:
 *   probe          a subquery that names every column this pass adds and reads nothing (WHERE false). Postgres
 *                  resolves every name before it runs anything, so without them this fails with 42703;
 *   targets        whether the target (taskTargetSql or assigneeTargetSql) was found, and its department;
 *   the history    the finished tasks of that department this person can see, from the last HISTORY_DAYS days,
 *                  with time recorded on them, the HISTORY_LIMIT most recent: how many, and the 10th, 50th and
 *                  90th percentiles of their totals, rounded to whole microseconds.
 * Department ids are compared as text: a UUID in db/hr-schema.sql, a varchar slug in src/lib/db/schema.ts.
 */
function estimateSql(viewer: string, target: SQL): SQL {
  return sql`SELECT (SELECT COUNT(*)::int FROM (
           SELECT c.suggested_us, c.suggested_low_us, c.suggested_high_us, c.suggestion_tasks, c.suggestion_method,
                  c.suggestion_department_id, c.override_reason
             FROM employee_task_duration_changes c
            WHERE false) probe) AS probe,
         tg.targets, tg.department_id, h.tasks, h.p10, h.p50, h.p90
    FROM (SELECT COUNT(*)::int AS targets, MAX(x.department_id) AS department_id
            FROM (${target}) x) tg
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::int AS tasks,
             round(percentile_cont(0.1) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p10,
             round(percentile_cont(0.5) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p50,
             round(percentile_cont(0.9) WITHIN GROUP (ORDER BY hist.total_us))::bigint AS p90
        FROM (
          SELECT s.total_us
            FROM employee_tasks t
            JOIN hr_employees he ON he.id = t.employee_id
            CROSS JOIN LATERAL (
              SELECT COALESCE(SUM(w.worked_us), 0)::bigint AS total_us
                FROM employee_task_time_entries w
               WHERE w.task_id = t.id
                 AND w.voided_at IS NULL
                 AND w.ended_at IS NOT NULL
            ) s
           WHERE ${CANON} IN (${statusList(FINISHED_STATUSES)})
             AND he.department_id IS NOT NULL
             AND he.department_id::text = tg.department_id
             AND ${FINISHED_AT} >= NOW() - (${HISTORY_DAYS}::int * INTERVAL '1 day')
             AND s.total_us > 0
             AND ${visibleToSql(viewer)}
           ORDER BY ${FINISHED_AT} DESC, t.id DESC
           LIMIT ${HISTORY_LIMIT}
        ) hist
    ) h`;
}

/**
 * Read the history for one target. `narrowable` targets (a person) are asked again with is_active alone on a
 * 42703, because their engagement clause names lifecycle columns that may never have been added, as
 * createTask() does; a column this pass adds is missing from that second statement too, so it still reads as
 * not set up.
 */
async function readEstimate(viewer: string, target: (narrow: boolean) => SQL, narrowable: boolean): Promise<EstimateRead> {
  const run = async (narrow: boolean) => rows(await db.execute(estimateSql(viewer, target(narrow))))[0];
  try {
    await ensureTaskSchema();
    await ensureTaskTimeSchema();
    await ensureTaskWorkTimeSchema();
    await ensureTaskEstimateSchema();
    let r: any;
    try {
      r = await run(false);
    } catch (e: any) {
      if (!narrowable || String(e?.cause?.code || e?.code || '') !== '42703') throw e;
      r = await run(true);
    }
    // Real Postgres always answers this statement with one row. None is an answer nobody confirmed.
    if (!r) return { kind: 'unconfirmed' };
    const raw = r.department_id === null || r.department_id === undefined ? '' : String(r.department_id).trim();
    const build = buildSuggestion({ tasks: r.tasks, p10: r.p10, p50: r.p50, p90: r.p90 });
    if (build.kind === 'unreadable') logFail('readEstimate', { message: 'the history read returned values that are not whole positive numbers in order' });
    return { kind: 'read', targets: wholeCount(r.targets) || 0, departmentId: raw || null, build };
  } catch (e: any) {
    if (timeSchemaMissing(e)) return { kind: 'not-set-up' };
    logFail('readEstimate', e);
    return { kind: 'failed' };
  }
}

/**
 * What a writer records with a setting, or null when no suggestion could be worked out at all: not set up, a
 * failed or unconfirmed read, or a target that is not there (the write then refuses it as it always did).
 */
async function estimateForWrite(viewer: string, target: (narrow: boolean) => SQL, narrowable = true): Promise<EstimateRecord | null> {
  const read = await readEstimate(viewer, target, narrowable);
  if (read.kind !== 'read' || read.targets === 0) return null;
  if (!read.departmentId) return { suggestion: null, tasks: null, departmentId: null };
  if (read.build.kind === 'ok') {
    return { suggestion: read.build.suggestion, tasks: read.build.suggestion.tasks, departmentId: read.departmentId };
  }
  if (read.build.kind === 'too-few') return { suggestion: null, tasks: read.build.tasks, departmentId: read.departmentId };
  return null;
}

/** The record's extra columns, in TASK_ESTIMATE_COLUMNS order, or nothing at all when there is no estimate. */
function estimateColumnsSql(estimate: EstimateRecord | null): SQL {
  if (!estimate) return sql``;
  return sql`, suggested_us, suggested_low_us, suggested_high_us, suggestion_tasks, suggestion_method, suggestion_department_id, override_reason`;
}

/** The values for estimateColumnsSql(), in the same order. */
function estimateValuesSql(estimate: EstimateRecord | null, override: string | null): SQL {
  if (!estimate) return sql``;
  const s = estimate.suggestion;
  return sql`, ${s ? String(s.us) : null}::bigint, ${s ? String(s.lowUs) : null}::bigint, ${s ? String(s.highUs) : null}::bigint, ${estimate.tasks === null ? null : String(estimate.tasks)}::int, ${ESTIMATE_METHOD}, ${estimate.departmentId}, ${override}`;
}

/** The suggestion in a setting's audit record. Nothing at all when there was none to record. */
function estimateDiff(estimate: EstimateRecord | null, override: string | null): { [key: string]: unknown } {
  if (!estimate) return {};
  const s = estimate.suggestion;
  return {
    suggestion: s ? { us: s.us, lowUs: s.lowUs, highUs: s.highUs, tasks: s.tasks } : null,
    suggestionTasks: estimate.tasks,
    suggestionMethod: ESTIMATE_METHOD,
    overrideReason: override,
  };
}

/** A department's name, for a sentence. Allowed to fail on its own: a name is a label, never a permission. */
async function departmentNameOf(departmentId: string | null): Promise<string | null> {
  if (!departmentId) return null;
  try {
    const d = rows(await db.execute(sql`SELECT name FROM departments WHERE id::text = ${departmentId} LIMIT 1`))[0];
    return d?.name ? String(d.name).trim() || null : null;
  } catch (e: any) {
    logFail('departmentNameOf', e);
    return null;
  }
}

function suggestionView(read: EstimateRead, unseen: 'not-visible' | 'not-available'): TimeSuggestionView {
  const none = { suggestion: null, tasks: null, departmentId: null, departmentName: null };
  if (read.kind === 'not-set-up') return { ok: false, reason: 'not-set-up', ...none };
  if (read.kind !== 'read') return { ok: false, reason: 'lookup-failed', ...none };
  if (read.targets === 0) return { ok: true, reason: unseen, ...none };
  if (!read.departmentId) return { ok: true, reason: 'no-department', ...none };
  if (read.build.kind === 'too-few') {
    return { ok: true, reason: 'too-few', ...none, tasks: read.build.tasks, departmentId: read.departmentId };
  }
  if (read.build.kind === 'unreadable') return { ok: false, reason: 'lookup-failed', ...none };
  return {
    ok: true,
    reason: 'ok',
    suggestion: read.build.suggestion,
    tasks: read.build.suggestion.tasks,
    departmentId: read.departmentId,
    departmentName: null,
  };
}

const NO_VIEWER_SUGGESTION: TimeSuggestionView = Object.freeze({
  ok: false, reason: 'no-viewer', suggestion: null, tasks: null, departmentId: null, departmentName: null,
}) as TimeSuggestionView;

/**
 * THE SUGGESTION FOR A TASK'S OWN PAGE: from the finished work of its assignee's department that this viewer
 * can see. The page shows it to the people who may set the time. The department's name is not read here: the
 * page already has it from getTaskView().
 */
export async function suggestTimeForTask(taskId: string, viewerUserId: string): Promise<TimeSuggestionView> {
  const viewer = String(viewerUserId || '').trim();
  if (!viewer || !UUID_RE.test(viewer)) return { ...NO_VIEWER_SUGGESTION };
  const id = String(taskId || '').trim();
  if (!UUID_RE.test(id)) return { ok: true, reason: 'not-visible', suggestion: null, tasks: null, departmentId: null, departmentName: null };
  return suggestionView(await readEstimate(viewer, () => taskTargetSql(id, viewer), false), 'not-visible');
}

/**
 * THE SUGGESTION FOR A PERSON WORK IS ABOUT TO BE PUT ON (the board's and a project's "Suggest a time"), read
 * under exactly the scope createTask() (or, with projectId, createProjectTask()) inserts under. Somebody outside
 * it gets 'not-available' and nothing else, not even their department.
 */
export async function suggestTimeForAssignee(input: {
  employeeId: string;
  assignedByUserId: string;
  actor?: any;
  scopeDepartmentId?: string | null;
  projectId?: string | null;
}): Promise<TimeSuggestionView> {
  const viewer = String(input.assignedByUserId || '').trim();
  if (!viewer || !UUID_RE.test(viewer)) return { ...NO_VIEWER_SUGGESTION };
  const employeeId = String(input.employeeId || '').trim();
  const projectId = String(input.projectId || '').trim();
  const unavailable: TimeSuggestionView = { ok: true, reason: 'not-available', suggestion: null, tasks: null, departmentId: null, departmentName: null };
  if (!employeeId || (projectId && !UUID_RE.test(projectId))) return unavailable;
  let scope: Awaited<ReturnType<typeof assignScope>>;
  try {
    scope = await assignScope({
      assigner: viewer,
      actor: input.actor,
      scopeDepartmentId: input.scopeDepartmentId || null,
      projectId: projectId || null,
    });
  } catch (e: any) {
    logFail('suggestTimeForAssignee scope', e);
    return { ok: false, reason: 'lookup-failed', suggestion: null, tasks: null, departmentId: null, departmentName: null };
  }
  const view = suggestionView(
    await readEstimate(viewer, (narrow) => assigneeTargetSql(employeeId, scope.engagedSql(narrow), scope.scopeSql), true),
    'not-available',
  );
  if (view.departmentId) view.departmentName = await departmentNameOf(view.departmentId);
  return view;
}

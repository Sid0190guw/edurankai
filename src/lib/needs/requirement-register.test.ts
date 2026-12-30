// src/lib/needs/requirement-register.test.ts — the requirement registry's reads and writes (Directive
// XXIII slice N1), against a fake database that records each statement and answers by what it asks.
// Nothing here opens a connection; every id and name is synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string } | ((params: unknown[], text: string) => any[]);

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[]; tx: boolean }[],
  routes: [] as { match: RegExp; answer: any }[],
  committed: 0,
  rolledBack: 0,
  gate: new Map<string, { employeeId: string; fullName: string; isIntern?: boolean }>(),
  deskUsers: new Set<string>(),
  graphReady: true,
  managers: new Map<string, any>(),
  reports: new Map<string, any[]>(),
  headed: new Map<string, string[]>(),
  heads: new Map<string, any>(),
  pms: new Map<string, any>(),
  owners: new Map<string, any>(),
  responsible: new Set<string>(),
  desks: new Map<string, any>(),
  registry: 'off' as 'off' | 'on' | 'fail2' | 'reason' | 'reason2' | 'throw',
  registryCalls: [] as any[],
  audits: [] as any[],
  auditOk: true,
  conversions: new Map<string, string>() as Map<string, string> | null,
  /** Organisation-graph readers that fail closed (null, false or []) and record it, as the real ones do. */
  graphFail: new Set<string>(),
  graphScope: null as string[] | null,
  chains: new Map<string, any[]>(),
  /** Projects the projects module shows each user, as userId>projectId. */
  projectSee: new Set<string>(),
  projects: [] as any[],
  projectsFail: false,
  /** The projects module answers that its read failed, without a graph read failing. */
  projectReadFailed: false,
  /** Teams and positions, and who is placed in which (employeeId>unitId). */
  units: new Map<string, { kind: 'team' | 'position'; name: string; department_id: string | null; is_active: boolean }>(),
  placed: new Set<string>(),
  /** Everybody the recursive "under the viewer" read finds, for any viewer. */
  under: new Set<string>(),
}));

function answerFor(text: string, params: unknown[]): any[] {
  const hit = world.routes.find((x) => x.match.test(text));
  const answer = hit ? hit.answer : [];
  if (typeof answer === 'function') return answer(params, text);
  if (!Array.isArray(answer)) {
    const err: any = new Error('Failed query: ' + text);
    err.cause = { code: answer.code, message: answer.message };
    throw err;
  }
  return answer;
}

vi.mock('@/lib/db', () => {
  const run = (tx: boolean) => async (q: any) => {
    const r = new PgDialect().sqlToQuery(q);
    const text = r.sql.replace(/\s+/g, ' ').trim();
    world.queries.push({ text, params: r.params, tx });
    return answerFor(text, r.params);
  };
  return {
    db: {
      execute: run(false),
      transaction: async (fn: (tx: any) => Promise<unknown>) => {
        try {
          const out = await fn({ execute: run(true) });
          world.committed += 1;
          return out;
        } catch (e) {
          world.rolledBack += 1;
          throw e;
        }
      },
    },
  };
});
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));
vi.mock('@/lib/audit', () => ({
  logAudit: async (a: any) => {
    world.audits.push(a);
    return world.auditOk ? { ok: true } : { ok: false, error: 'audit table refused the row' };
  },
}));
vi.mock('@/lib/auth/intern-conversion', () => ({ readConversions: async () => world.conversions }));
// The employee gate and the HR desk gate are tested in their own files; here they answer as told.
vi.mock('@/lib/auth/workspace-access', () => ({
  requireEmployee: async (user: any) => {
    const w = user?.id ? world.gate.get(String(user.id)) : undefined;
    return w
      ? { ok: true, workspace: { employeeId: w.employeeId, fullName: w.fullName, isIntern: w.isIntern === true, scopeDepartmentId: null }, scopeDepartmentId: null, title: null, reason: null, redirect: null }
      : { ok: false, workspace: null, title: 'No employee record', reason: 'Refused by the employee gate.', redirect: null };
  },
}));
vi.mock('@/lib/workforce/hr-desk', () => ({
  requireHrDesk: async (user: any) => (world.deskUsers.has(String(user?.id)) ? { ok: true } : { ok: false, reason: 'Not the HR desk.' }),
}));
vi.mock('@/lib/org-graph', () => {
  const read = <T,>(name: string, empty: T, answer: () => T): T => {
    if (world.graphFail.has(name)) { world.graphScope?.push(name); return empty; }
    return answer();
  };
  return {
    graphReadsChecked: async (fn: () => Promise<any>) => {
      const failed: string[] = [];
      const outer = world.graphScope;
      world.graphScope = failed;
      try {
        return { value: await fn(), failed };
      } finally {
        world.graphScope = outer;
      }
    },
    isInitialized: async () => read('isInitialized', false, () => world.graphReady),
    getManager: async (id: string) => read('getManager', null, () => world.managers.get(id) || null),
    getDirectReports: async (id: string) => read('getDirectReports', [], () => world.reports.get(id) || []),
    getHeadedDepartmentIds: async (id: string) => read('getHeadedDepartmentIds', [], () => world.headed.get(id) || []),
    getDepartmentHead: async (d: string) => read('getDepartmentHead', null, () => world.heads.get(d) || null),
    getProjectManager: async (p: string) => read('getProjectManager', null, () => world.pms.get(p) || null),
    getApprovalOwner: async (domain: string) => read('getApprovalOwner', null, () => world.owners.get(domain) || null),
    isResponsibleFor: async (a: string, t: string) => read('isResponsibleFor', false, () => world.responsible.has(a + '>' + t)),
    getReportingChain: async (id: string) => read('getReportingChain', [], () => world.chains.get(id) || []),
  };
});
// The projects module decides who sees a project; here it answers as told. Its own scope is tested in its file.
vi.mock('@/lib/projects', () => ({
  listProjects: async (actor: any) => {
    if (world.graphFail.has('projects')) world.graphScope?.push('resolveProjectScope');
    if (world.projectsFail) return { ok: false, projects: [] };
    return { ok: true, projects: world.projects.filter((p) => world.projectSee.has(String(actor?.id) + '>' + p.id)) };
  },
  projectAuthority: async (actor: any, id: string) => {
    if (world.graphFail.has('projects')) { world.graphScope?.push('resolveProjectScope'); return { maySee: false }; }
    if (world.projectReadFailed) return { maySee: false, readFailed: true };
    return { maySee: world.projectSee.has(String(actor?.id) + '>' + id) };
  },
}));
vi.mock('@/lib/helpdesk', () => ({
  resolveDeskRoute: async (cat: string) => {
    const p = world.desks.get(cat);
    return p
      ? { ok: true, employeeId: p.employeeId, userId: p.userId, fullName: p.fullName, routeNote: null }
      : { ok: false, employeeId: null, userId: null, fullName: null, routeNote: 'No owner is recorded for the ' + cat + ' desk.' };
  },
}));
vi.mock('@/lib/horizon/governance/ledger', () => ({
  recordDecisionEvent: async (input: any) => {
    world.registryCalls.push(input);
    if (world.registry === 'off') return { ok: false, error: 'The decision registry is switched off, so nothing was recorded.' };
    if (world.registry === 'fail2' && input.decisionKey) return { ok: false, error: 'the chain was busy' };
    if (world.registry === 'reason2' && input.decisionKey) return { ok: false, error: 'The decision was not recorded: deadlock detected' };
    if (world.registry === 'reason') return { ok: false, error: 'The decision could not be read, so nothing was recorded: relation "decision_events" does not exist' };
    if (world.registry === 'throw') throw new Error('connect ETIMEDOUT 10.0.0.1:6543');
    return { ok: true, data: { decisionKey: input.decisionKey || 'dec_test_0001', id: 'row', step: input.decisionKey ? 2 : 1 } };
  },
}));

import {
  readMyRequirements, readRequirement, readRaiseOptions, readPeopleOptions, raiseRequirement, moveRequirement,
  handOverRequirement, setReviewDate, updateRequirement, addRequirementNote, linkRecord, unlinkRecord,
  rerouteRequirement, historyLine, plainRegistryAnswer, NOT_SET_UP, NOT_FOUND, ACCOUNTABLE_CANNOT_ACT, FULL_VIEW_CAPABILITY,
  STANDING_UNREAD_HR, STANDING_UNREAD_REPORTS, STANDING_UNREAD_REPORTS_DESK, STANDING_UNREAD_HEADED, STANDING_UNREAD_HEADED_DESK,
  ROUTE_UNREAD_AT_RAISE, ROUTE_UNREAD_AT_REROUTE, ROUTE_NOBODY, PROJECT_OPTION_LIMIT, NOT_OFFERED, TARGET_UNCHECKED,
  PEOPLE_UNREAD_HR, PEOPLE_UNREAD_LINE, PEOPLE_UNREAD_TREE,
  OPTION_LIMIT, LIST_LIMIT, HISTORY_LIMIT, LINK_LIMIT, type Requirement,
} from './requirement-register';
import {
  PASSED_OVER_NOTE, OWN_APPROVAL, SUBJECT_DECIDES_NOT, INTERN_DECIDES_NOT, ONLY_ROUTE_DECIDES, HANDOVER_NOT_YOURS, ACCOUNTABLE_UNREAD,
  REVIEW_NOT_YOURS, ONLY_ACCOUNTABLE_CHANGES, LINK_NOT_YOURS, UNLINK_NOT_YOURS, REROUTE_NOT_YOURS, detailsFrozen,
} from './requirement-rule';
import { _resetGraphCache } from '@/lib/workforce/people-under';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const TODAY = '2027-03-15';
const REASON = 'The support queue has doubled since the new product launched';

// The people. Each user id is its employee id plus 500.
const RAISER = U(2);
const MANAGER = U(10);
const DESK = U(20);
const STRANGER = U(4);
const REPORT = U(5);
const ASSIGNEE = U(6);
const INTERN = U(7);
const LEAVER = U(8);
const uid = (emp: string): string => U(Number(emp.slice(-12)) + 500);
const userOf = (emp: string) => ({ id: uid(emp), role: 'employee', isActive: true });
const P = (emp: string, name: string) => ({ employeeId: emp, userId: uid(emp), fullName: name, designation: 'Staff', departmentId: 'eng' });

const REQ = U(900);
const TEAM = U(201);
const NEW_ID = U(901);
const TICKET = U(700);
const PROJECT = U(301);
const POSITION = U(401);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCOPE_UNKNOWN = 'Whether that person is one of the people offered to you could not be checked just now, so nothing was saved. Try again in a moment.';
const COULD_NOT_CHECK_UNIT = 'What it is about could not be checked just now, so nothing was saved. Try again in a moment.';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
/** An answer that wins over the standard ones, for one test. */
const first = (match: RegExp, answer: Answer) => world.routes.unshift({ match, answer });
const ran = (re: RegExp) => world.queries.filter((q) => re.test(q.text));
const MISSING_REGISTRY = { code: '42P01', message: 'relation "org_requirements" does not exist' };

/**
 * Is the person namedOnSql bound named on this row, as the database would answer it? Its parameters, in
 * order: the employee id four times, the route as JSON, then the sign-in; or the sign-in alone.
 */
function namedOn(row: any, bound: unknown[]): boolean {
  let e: string | null = null;
  let u: string | null = null;
  if (bound.length >= 5 && UUID_RE.test(String(bound[0]))) {
    e = String(bound[0]);
    u = bound.length >= 6 && UUID_RE.test(String(bound[5])) ? String(bound[5]) : null;
  } else if (bound.length >= 1 && UUID_RE.test(String(bound[0]))) u = String(bound[0]);
  const legs: any[] = Array.isArray(row.route) ? row.route : JSON.parse(String(row.route || '[]'));
  return (!!e && (row.raised_by_employee_id === e || row.accountable_employee_id === e || row.assignee_employee_id === e
      || (row.unit_kind === 'individual' && row.unit_id === e) || legs.some((l) => l.employeeId === e)))
    || (!!u && row.raised_by_user_id === u);
}

/** One requirement as REQ_SELECT returns it: under review, accountable the manager, routed to the manager and the desk. */
function reqRow(over: Record<string, unknown> = {}) {
  return {
    id: REQ, ref_no: 7, category: 'workforce', unit_kind: 'team', unit_id: TEAM, unit_name: 'Support', unit_department_id: 'eng',
    origin_kind: 'employee', origin_engine: null, raised_by_user_id: uid(RAISER), raised_by_employee_id: RAISER, raised_by_name: 'Raiser Two',
    title: 'Two more support engineers', current_situation: 'Tickets wait three days for a first answer.',
    desired_outcome: 'A first answer within a day.', evidence: null, urgency: 'high', expected_impact: null, recommended_action: null,
    alternatives: null, required_resources: null, required_approvals: null, estimated_duration_days: null, estimated_cost: null,
    cost_currency: null, confidence: null, uncertainty: null, status: 'under_review', accountable_employee_id: MANAGER,
    assignee_employee_id: null, next_review_on: '2027-03-20',
    route: [
      { leg: 'unit_authority', employeeId: MANAGER, userId: uid(MANAGER), name: 'Manager Ten', why: null },
      { leg: 'hr_desk', employeeId: DESK, userId: uid(DESK), name: 'Desk Twenty', why: null },
    ],
    route_note: null, outcome_kind: null, outcome: null, version: 3, created_on: '2027-03-01',
    accountable_name: 'Manager Ten', assignee_name: null, ...over,
  };
}

/** A person as personNow() reads them: an open record, a sign-in that works, not an internship. */
function personRow(emp: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id: emp, full_name: name, designation: 'Engineer', is_active: true, employment_status: 'active', employment_type: 'full-time',
    classification: null, classification_reviewed_at: null, seniority: 'associate', user_id: uid(emp), account_active: true,
    department_id: 'eng', ...over,
  };
}

let reqs: Map<string, any>;
let people: Map<string, any>;

/** The statements every test may need, answered from the maps above. */
function standardRoutes() {
  route(/^INSERT INTO org_requirements /, () => [{ id: NEW_ID, ref_no: 42 }]);
  route(/^INSERT INTO org_requirement_events /, []);
  route(/^INSERT INTO org_requirement_links /, []);
  route(/^UPDATE org_requirements /, () => [{ version: 4 }]);
  route(/^UPDATE org_requirement_links /, () => [{ link_kind: 'helpdesk_ticket', link_id: TICKET }]);
  // One requirement, read only for somebody named on it (the condition is in the query: namedOnSql).
  route(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE r\.id = \$1::uuid/, (p) => {
    const row = reqs.get(String(p[0]));
    return row && namedOn(row, p.slice(1)) ? [{ ...row }] : [];
  });
  route(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE \(r\.raised_by_employee_id = /, (p) => [...reqs.values()].filter((r) => namedOn(r, p)).map((r) => ({ ...r })));
  route(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, (p) => (people.has(String(p[0])) ? [{ ...people.get(String(p[0])) }] : []));
  route(/^SELECT full_name, is_active, department_id::text AS department_id FROM hr_employees WHERE id = /, (p) => (people.has(String(p[0])) ? [{ ...people.get(String(p[0])) }] : []));
  route(/FROM departments WHERE lower\(id::text\) = /, (p) => (String(p[0]) === 'eng' ? [{ id: 'eng', name: 'Engineering' }] : []));
  // A team or a position, by id, within the scope the store built: every one for the HR desk ("AND true"),
  // the ones in a department the viewer heads (its ids are bound as text), the ones they are placed in.
  const inUnitScope = (id: string, p: unknown[], text: string): boolean => {
    const u = world.units.get(id);
    if (!u) return false;
    if (/ AND true (ORDER|LIMIT)/.test(text)) return true;
    const rest = p.map(String);
    const depts = rest.filter((x) => !UUID_RE.test(x));
    const emps = rest.filter((x) => UUID_RE.test(x) && x !== id);
    return (!!u.department_id && depts.indexOf(u.department_id) >= 0) || emps.some((e) => world.placed.has(e + '>' + id));
  };
  route(/FROM org_teams t WHERE t\.id = /, (p, text) => {
    const id = String(p[0]);
    const u = world.units.get(id);
    return u && u.kind === 'team' && inUnitScope(id, p.slice(1), text) ? [{ name: u.name, department_id: u.department_id, is_active: u.is_active }] : [];
  });
  route(/FROM org_positions p WHERE p\.id = /, (p, text) => {
    const id = String(p[0]);
    const u = world.units.get(id);
    return u && u.kind === 'position' && inUnitScope(id, p.slice(1), text) ? [{ name: u.name, department_id: u.department_id, is_active: u.is_active }] : [];
  });
  route(/FROM org_teams t WHERE t\.is_active = true/, (p, text) => [...world.units.entries()]
    .filter(([id, u]) => u.kind === 'team' && u.is_active && inUnitScope(id, p, text)).map(([id, u]) => ({ id, name: u.name })));
  route(/FROM org_positions p WHERE p\.is_active = true/, (p, text) => [...world.units.entries()]
    .filter(([id, u]) => u.kind === 'position' && u.is_active && inUnitScope(id, p, text)).map(([id, u]) => ({ id, title: u.name })));
  route(/^SELECT name, code, department_id FROM projects WHERE id = /, (p) => {
    const x = world.projects.find((y) => y.id === String(p[0]));
    return x ? [{ name: x.name, code: x.code, department_id: x.department_id }] : [];
  });
  route(/^SELECT department_id::text AS d FROM org_teams WHERE id = /, (p) => {
    const u = world.units.get(String(p[0]));
    return u ? [{ d: u.department_id }] : [];
  });
  route(/^SELECT department_id::text AS d FROM hr_employees WHERE id = /, (p) => (people.has(String(p[0])) ? [{ d: people.get(String(p[0])).department_id }] : []));
  route(/to_regclass\('public\.org_relationships'\)/, [{ ok: true }]);
  route(/FROM org_requirement_events WHERE requirement_id = /, []);
  route(/FROM org_requirement_links WHERE requirement_id = /, []);
  route(/JOIN org_requirement_links l ON l\.requirement_id = r\.id WHERE l\.link_kind = /, []);
  route(/^SELECT 1 AS one FROM helpdesk_tickets WHERE id = /, (p) => (String(p[0]) === TICKET ? [{ one: 1 }] : []));
  route(/FROM hr_employees e JOIN users u ON u\.id = e\.user_id/, [
    { id: MANAGER, full_name: 'Manager Ten', designation: 'Lead' },
    { id: ASSIGNEE, full_name: 'Assignee Six', designation: 'Engineer' },
  ]);
  // Is one person within the scope the store built? Everybody for the HR desk; else a person named among
  // the bound ids (themself, their line, the people named on it), or one the recursive read finds under them.
  route(/^SELECT 1 AS one FROM hr_employees e WHERE e\.id = \$1::uuid AND /, (p, text) => {
    const target = String(p[0]);
    if (/ AND true LIMIT/.test(text)) return people.has(target) ? [{ one: 1 }] : [];
    return p.slice(1).map(String).indexOf(target) >= 0 || world.under.has(target) ? [{ one: 1 }] : [];
  });
  // The HR desk's raise list: every open record, sign-in or not.
  route(/^SELECT e\.id::text AS id, e\.full_name, e\.designation FROM hr_employees e WHERE e\.is_active IS NOT FALSE/, [
    { id: MANAGER, full_name: 'Manager Ten', designation: 'Lead' },
    { id: ASSIGNEE, full_name: 'Assignee Six', designation: 'Engineer' },
  ]);
  route(/FROM departments ORDER BY name/, [{ id: 'eng', name: 'Engineering' }]);
}

/** Each history row the change wrote, read back from the INSERT. */
const events = () => ran(/^INSERT INTO org_requirement_events /).map((q) => ({
  action: q.params[1], from: q.params[2], to: q.params[3], actedAs: q.params[7], note: q.params[8],
  changes: JSON.parse(String(q.params[9])), correlation: q.params[10], tx: q.tx,
}));

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.committed = 0;
  world.rolledBack = 0;
  world.gate = new Map([
    [uid(RAISER), { employeeId: RAISER, fullName: 'Raiser Two' }],
    [uid(MANAGER), { employeeId: MANAGER, fullName: 'Manager Ten' }],
    [uid(DESK), { employeeId: DESK, fullName: 'Desk Twenty' }],
    [uid(STRANGER), { employeeId: STRANGER, fullName: 'Stranger Four' }],
    [uid(REPORT), { employeeId: REPORT, fullName: 'Report Five' }],
    [uid(ASSIGNEE), { employeeId: ASSIGNEE, fullName: 'Assignee Six' }],
  ]);
  world.deskUsers = new Set();
  world.graphReady = true;
  world.managers = new Map();
  world.reports = new Map();
  world.headed = new Map();
  world.heads = new Map([['eng', P(MANAGER, 'Manager Ten')]]);
  world.pms = new Map();
  world.owners = new Map();
  world.responsible = new Set();
  world.desks = new Map([['hr', P(DESK, 'Desk Twenty')]]);
  world.registry = 'off';
  world.registryCalls = [];
  world.audits = [];
  world.auditOk = true;
  world.conversions = new Map();
  world.graphFail = new Set();
  world.graphScope = null;
  world.chains = new Map();
  world.projectSee = new Set();
  world.projects = [{ id: PROJECT, name: 'Launch', code: 'LCH', department_id: 'eng' }];
  world.projectsFail = false;
  world.projectReadFailed = false;
  world.units = new Map([
    [TEAM, { kind: 'team', name: 'Support', department_id: 'eng', is_active: true }],
    [POSITION, { kind: 'position', name: 'Support engineer', department_id: 'eng', is_active: true }],
  ]);
  // The raiser works in the support team. Nobody else is placed anywhere unless a test says so.
  world.placed = new Set([RAISER + '>' + TEAM]);
  // The recursive read finds these under whoever asks; a test that needs somebody out of reach clears it.
  world.under = new Set([ASSIGNEE, INTERN, LEAVER, REPORT, U(31), U(32), U(33), U(34)]);
  _resetGraphCache();
  reqs = new Map([[REQ, reqRow()]]);
  people = new Map([
    [RAISER, personRow(RAISER, 'Raiser Two')],
    [MANAGER, personRow(MANAGER, 'Manager Ten')],
    [DESK, personRow(DESK, 'Desk Twenty')],
    [REPORT, personRow(REPORT, 'Report Five')],
    [ASSIGNEE, personRow(ASSIGNEE, 'Assignee Six')],
    [INTERN, personRow(INTERN, 'Intern Seven', { classification: 'intern' })],
    [LEAVER, personRow(LEAVER, 'Leaver Eight', { is_active: false, employment_status: 'exited' })],
  ]);
  standardRoutes();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

describe('readMyRequirements', () => {
  it('says the registry is not set up when its table is missing', async () => {
    first(/FROM org_requirements r/, MISSING_REGISTRY);
    expect(await readMyRequirements(RAISER, uid(RAISER))).toEqual({ state: 'not-installed' });
  });

  it('calls another missing table a failure, never "not set up" and never "none"', async () => {
    first(/FROM org_requirements r/, { code: '42P01', message: 'relation "hr_employees" does not exist' });
    expect(await readMyRequirements(RAISER, uid(RAISER))).toEqual({ state: 'failed', reason: 'relation "hr_employees" does not exist' });
  });

  it('refuses an employee id that is not one, asking nothing', async () => {
    expect(await readMyRequirements('x', null)).toMatchObject({ state: 'failed' });
    expect(world.queries).toEqual([]);
  });

  it('asks only for the requirements this person is named on, in the WHERE clause itself', async () => {
    await readMyRequirements(MANAGER, uid(MANAGER));
    const q = ran(/FROM org_requirements r/)[0];
    for (const part of [
      'WHERE (r.raised_by_employee_id = $1::uuid', 'r.accountable_employee_id = $2::uuid', 'r.assignee_employee_id = $3::uuid',
      "r.unit_kind = 'individual' AND r.unit_id = $4", 'r.route @> $5::jsonb', 'r.raised_by_user_id = $6::uuid)',
    ]) expect(q.text).toContain(part);
    expect(JSON.parse(String(q.params[4]))).toEqual([{ employeeId: MANAGER }]);
    expect(q.params.slice(0, 4)).toEqual([MANAGER, MANAGER, MANAGER, MANAGER]);
    expect(q.params[5]).toBe(uid(MANAGER));
    expect(q.text).toMatch(/ORDER BY \(r\.status IN \('rejected', 'closed'\)\) ASC, r\.next_review_on ASC NULLS LAST/);
  });

  it('says how the person is named on each', async () => {
    reqs.set(U(902), reqRow({ id: U(902), unit_kind: 'individual', unit_id: MANAGER, accountable_employee_id: DESK, route: [] }));
    const r = await readMyRequirements(MANAGER, uid(MANAGER));
    if (r.state !== 'ok') throw new Error('expected ok');
    expect(r.rows.find((x) => x.id === REQ)!.mine).toEqual({ raised: false, accountable: true, assigned: false, routed: true, about: false });
    expect(r.rows.find((x) => x.id === U(902))!.mine).toEqual({ raised: false, accountable: false, assigned: false, routed: false, about: true });
    expect(r.rows[0].ref).toBe('REQ-000007');
    expect(r.limited).toBe(false);
  });

  it('says when the list was cut at its limit, rather than showing part of it as all', async () => {
    first(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE \(r\.raised_by_employee_id = /, Array.from({ length: LIST_LIMIT + 1 }, (_, i) => reqRow({ id: U(5000 + i), ref_no: i + 1 })));
    const r = await readMyRequirements(RAISER, uid(RAISER));
    expect(r).toMatchObject({ state: 'ok', limited: true });
    if (r.state === 'ok') expect(r.rows).toHaveLength(LIST_LIMIT);
    expect(ran(/FROM org_requirements r/)[0].params).toContain(LIST_LIMIT + 1);
  });
});

describe('readRequirement', () => {
  const viewer = (emp: string) => ({ userId: uid(emp), employeeId: emp });

  it('finds nothing for an id that is not one, asking nothing', async () => {
    expect(await readRequirement('nope', viewer(RAISER))).toEqual({ state: 'not-found' });
    expect(world.queries).toEqual([]);
  });

  it('says not found, not set up, or failed, each for its own reason', async () => {
    expect(await readRequirement(U(999), viewer(RAISER))).toEqual({ state: 'not-found' });
    first(/FROM org_requirements r/, MISSING_REGISTRY);
    expect(await readRequirement(REQ, viewer(RAISER))).toEqual({ state: 'not-installed' });
    world.routes.shift();
    first(/FROM org_requirements r/, { code: '57014', message: 'canceling statement due to statement timeout' });
    expect(await readRequirement(REQ, viewer(RAISER))).toEqual({ state: 'failed', reason: 'canceling statement due to statement timeout' });
  });

  it('shows a stranger nothing, and does not even read its history or links', async () => {
    expect(await readRequirement(REQ, viewer(STRANGER))).toEqual({ state: 'not-found' });
    expect(ran(/FROM org_requirement_events/)).toEqual([]);
    expect(ran(/FROM org_requirement_links/)).toEqual([]);
  });

  it('reads the row only for somebody named on it: the condition is in the query, not after it', async () => {
    await readRequirement(REQ, viewer(STRANGER));
    const q = ran(/FROM org_requirements r LEFT JOIN hr_employees ae/)[0];
    expect(q.text).toContain('WHERE r.id = $1::uuid AND (r.raised_by_employee_id = $2::uuid OR r.accountable_employee_id = $3::uuid');
    expect(q.text).toContain('r.route @> $6::jsonb OR r.raised_by_user_id = $7::uuid) LIMIT 1');
    expect(q.params).toEqual([REQ, STRANGER, STRANGER, STRANGER, STRANGER, JSON.stringify([{ employeeId: STRANGER }]), uid(STRANGER)]);
    // A database that answered a row anyway is still refused by the same test made in code: the narrower answer wins.
    first(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE r\.id = \$1::uuid/, [reqRow()]);
    expect(await readRequirement(REQ, viewer(STRANGER))).toEqual({ state: 'not-found' });
    expect(ran(/FROM org_requirement_events/)).toEqual([]);
  });

  it('shows the raiser, the person it is about, the accountable, the assignee and the route', async () => {
    for (const emp of [RAISER, MANAGER, DESK]) expect((await readRequirement(REQ, viewer(emp))).state, emp).toBe('ok');
    reqs.set(REQ, reqRow({ unit_kind: 'individual', unit_id: REPORT, assignee_employee_id: ASSIGNEE }));
    for (const emp of [REPORT, ASSIGNEE]) expect((await readRequirement(REQ, viewer(emp))).state, emp).toBe('ok');
  });

  it('returns the requirement, the history newest first, and the links', async () => {
    first(/FROM org_requirement_events WHERE requirement_id = /, [
      { seq: 2, action: 'review', from_status: 'proposed', to_status: 'under_review', actor_name: 'Manager Ten', acted_as: 'accountable', note: null, changes: '{"status":{"from":"proposed","to":"under_review"}}', at: '2027-03-02 10:15' },
      { seq: 1, action: 'raise', from_status: null, to_status: 'proposed', actor_name: 'Raiser Two', acted_as: 'raiser', note: null, changes: {}, at: '2027-03-01 09:00' },
    ]);
    first(/FROM org_requirement_links WHERE requirement_id = /, [
      { id: U(800), link_kind: 'helpdesk_ticket', link_id: TICKET, status: 'active', linked_by_name: 'Manager Ten', linked_on: '2027-03-03', removed_by_name: null, removed_reason: null },
      { id: U(801), link_kind: 'payslip', link_id: U(1), status: 'active', linked_by_name: 'x', linked_on: null, removed_by_name: null, removed_reason: null },
    ]);
    const r = await readRequirement(REQ, viewer(RAISER));
    if (r.state !== 'ok') throw new Error('expected ok');
    expect(r.req).toMatchObject({ id: REQ, ref: 'REQ-000007', status: 'under_review', accountableName: 'Manager Ten', nextReviewOn: '2027-03-20' });
    expect(r.req.route.map((l) => l.leg)).toEqual(['unit_authority', 'hr_desk']);
    expect(r.facts).toMatchObject({ isRaiser: true, isAccountable: false, onRoute: false, accountableCanAct: true });
    expect(r.history.map((h) => h.seq)).toEqual([2, 1]);
    expect(r.history[0].changes).toEqual({ status: { from: 'proposed', to: 'under_review' } });
    // A link of a kind the registry does not know is left out, not shown as something else.
    expect(r.links.map((l) => l.kind)).toEqual(['helpdesk_ticket']);
    expect(r).toMatchObject({ historyFailed: false, historyLimited: false, linksFailed: false, linksLimited: false, partFailed: null, accountableWhy: null });
    // Dates are read in India's time, as the rest of the portal shows them.
    expect(ran(/FROM org_requirement_events WHERE/)[0].text).toContain("AT TIME ZONE 'Asia/Kolkata'");
  });

  it('says which part could not be read, and still shows the rest', async () => {
    first(/FROM org_requirement_events WHERE requirement_id = /, { code: '57014', message: 'timeout' });
    first(/FROM org_requirement_links WHERE requirement_id = /, { code: '57014', message: 'timeout' });
    const r = await readRequirement(REQ, viewer(RAISER));
    expect(r).toMatchObject({ state: 'ok', historyFailed: true, linksFailed: true, history: [], links: [] });
    if (r.state === 'ok') {
      expect(r.partFailed).toContain('The history could not be read just now');
      expect(r.historyProblem).toBe('The history could not be read just now, so it is not shown here. That does not mean nothing happened.');
      expect(r.linksProblem).toBe('The linked records could not be read just now, so none are shown here. That does not mean there are none.');
      // The database's own words stay in the server log; the page gets a sentence.
      expect(r.partFailed).not.toContain('timeout');
    }
  });

  it('says the registry is not set up when its history or links table is missing, never that the read failed', async () => {
    first(/FROM org_requirement_events WHERE requirement_id = /, { code: '42P01', message: 'relation "org_requirement_events" does not exist' });
    first(/FROM org_requirement_links WHERE requirement_id = /, { code: '42P01', message: 'relation "org_requirement_links" does not exist' });
    const r = await readRequirement(REQ, viewer(RAISER));
    if (r.state !== 'ok') throw new Error('expected ok');
    expect(r.historyProblem).toBe('The registry\'s history table is not set up on this database, so the history cannot be shown. ' + NOT_SET_UP);
    expect(r.linksProblem).toBe('The registry\'s links table is not set up on this database, so linked records cannot be shown. ' + NOT_SET_UP);
  });

  it('knows the raiser by their sign-in too, so somebody rehired under a new record still sees what they raised', async () => {
    const r = await readRequirement(REQ, { userId: uid(RAISER), employeeId: U(30) });
    expect(r).toMatchObject({ state: 'ok', facts: { isRaiser: true, isAccountable: false, onRoute: false } });
  });

  it('never takes a record that could not be read for a closed one: nobody takes it over on a guess', async () => {
    first(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, { code: '57014', message: 'canceling statement due to statement timeout' });
    const r = await readRequirement(REQ, viewer(DESK));
    expect(r).toMatchObject({ state: 'ok', accountableWhy: null, facts: { accountableCanAct: true, accountableUnread: true } });
    // And so the route is not offered a takeover it could not be sure of.
    const ok = await readRequirement(REQ, viewer(MANAGER));
    if (ok.state === 'ok') expect(ok.facts.accountableUnread).toBe(true);
    world.routes.shift();
    const fine = await readRequirement(REQ, viewer(DESK));
    expect(fine).toMatchObject({ state: 'ok', facts: { accountableCanAct: true, accountableUnread: false } });
  });

  it('says when the history was cut at its limit', async () => {
    first(/FROM org_requirement_events WHERE requirement_id = /, Array.from({ length: HISTORY_LIMIT + 1 }, (_, i) => ({ seq: HISTORY_LIMIT + 1 - i, action: 'note', from_status: 'under_review', to_status: 'under_review', actor_name: 'Manager Ten', acted_as: 'accountable', note: 'n' + i, changes: {}, at: null })));
    const r = await readRequirement(REQ, viewer(RAISER));
    expect(r).toMatchObject({ state: 'ok', historyLimited: true, historyFailed: false });
    if (r.state === 'ok') expect(r.history).toHaveLength(HISTORY_LIMIT);
  });

  it('says when the links were cut at their limit', async () => {
    first(/FROM org_requirement_links WHERE requirement_id = /, Array.from({ length: LINK_LIMIT + 1 }, (_, i) => ({ id: U(6000 + i), link_kind: 'helpdesk_ticket', link_id: U(7000 + i), status: 'removed', linked_by_name: 'Manager Ten', linked_on: '2027-03-03', removed_by_name: 'Manager Ten', removed_reason: 'Linked by mistake' })));
    const r = await readRequirement(REQ, viewer(RAISER));
    expect(r).toMatchObject({ state: 'ok', linksLimited: true, linksFailed: false });
    if (r.state === 'ok') expect(r.links).toHaveLength(LINK_LIMIT);
  });

  it('says when the person accountable can no longer act, never which of the reasons it is', async () => {
    reqs.set(REQ, reqRow({ accountable_employee_id: LEAVER, accountable_name: 'Leaver Eight' }));
    const r = await readRequirement(REQ, viewer(DESK));
    expect(r).toMatchObject({ state: 'ok', accountableWhy: ACCOUNTABLE_CANNOT_ACT });
    if (r.state === 'ok') expect(r.facts.accountableCanAct).toBe(false);
    // The same sentence for a closed record and a switched-off sign-in: everybody named on it reads it.
    expect(ACCOUNTABLE_CANNOT_ACT).toBe('Their employee record or their sign-in is no longer open.');
    people.set(LEAVER, personRow(LEAVER, 'Leaver Eight', { account_active: false }));
    expect(await readRequirement(REQ, viewer(DESK))).toMatchObject({ state: 'ok', accountableWhy: ACCOUNTABLE_CANNOT_ACT });
  });

  it('reads nothing about anybody on it for a stranger: not even whether the person accountable can act', async () => {
    reqs.set(REQ, reqRow({ accountable_employee_id: LEAVER, accountable_name: 'Leaver Eight' }));
    expect(await readRequirement(REQ, viewer(STRANGER))).toEqual({ state: 'not-found' });
    expect(ran(/FROM hr_employees e LEFT JOIN users u/)).toEqual([]);
  });

  it('carries the viewer\'s internship into what they may do', async () => {
    const r = await readRequirement(REQ, { ...viewer(DESK), isIntern: true });
    expect(r).toMatchObject({ state: 'ok', facts: { isIntern: true, onRoute: true } });
  });
});

describe('readRaiseOptions', () => {
  const ws = (emp: string, name: string, over: Record<string, unknown> = {}) => ({ employeeId: emp, fullName: name, ...over });

  it('offers a manager themself and the people who report to them directly, and the origins they hold', async () => {
    world.reports.set(MANAGER, [P(REPORT, 'Report Five')]);
    world.headed.set(MANAGER, ['eng']);
    const o = await readRaiseOptions(userOf(MANAGER), ws(MANAGER, 'Manager Ten'));
    expect(o.people.map((p) => p.id)).toEqual([MANAGER, REPORT]);
    expect(o.people[0].name).toBe('Manager Ten (you)');
    expect(o.hrDesk).toBe(false);
    expect(o.origins).toEqual(['employee', 'reporting_lead', 'manager', 'senior_authority']);
    expect(o.departments).toEqual([{ id: 'eng', name: 'Engineering', detail: null }]);
    // The teams and positions in the department they head.
    expect(o.teams.map((t) => t.id)).toEqual([TEAM]);
    expect(o.positions.map((t) => t.id)).toEqual([POSITION]);
    expect(o.unread).toEqual([]);
  });

  it('offers the teams and positions somebody is placed in, and no others', async () => {
    const o = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(o.teams.map((t) => t.id)).toEqual([TEAM]);
    expect(o.positions).toEqual([]);
    // The placement is read in force now, for this person, from the assignments table.
    const q = ran(/FROM org_teams t WHERE t\.is_active = true/)[0];
    expect(q.text).toContain("EXISTS (SELECT 1 FROM org_employee_assignments x WHERE x.team_id = t.id AND x.employee_id = $1::uuid AND x.status = 'active' AND x.effective_from <= NOW()");
    expect(q.params[0]).toBe(RAISER);
    // A position counts when they hold it, or when it sits in a team they are placed in.
    const pq = ran(/FROM org_positions p WHERE p\.is_active = true/)[0];
    expect(pq.text).toContain('EXISTS (SELECT 1 FROM org_employee_assignments x WHERE (x.position_id = p.id OR (p.team_id IS NOT NULL AND x.team_id = p.team_id)) AND x.employee_id = $1::uuid');
    const stranger = await readRaiseOptions(userOf(STRANGER), ws(STRANGER, 'Stranger Four'));
    expect(stranger.teams).toEqual([]);
    expect(stranger.positions).toEqual([]);
  });

  it('answers from the departments alone on a database without the placements table', async () => {
    world.headed.set(MANAGER, ['eng']);
    first(/org_employee_assignments/, { code: '42P01', message: 'relation "org_employee_assignments" does not exist' });
    const o = await readRaiseOptions(userOf(MANAGER), ws(MANAGER, 'Manager Ten'));
    expect(o.teams.map((t) => t.id)).toEqual([TEAM]);
    expect(o.unread).toEqual([]);
  });

  it('offers no team or position, rather than every one, to somebody who heads none on a database without the placements table', async () => {
    first(/org_employee_assignments/, { code: '42P01', message: 'relation "org_employee_assignments" does not exist' });
    const o = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(o.teams).toEqual([]);
    expect(o.positions).toEqual([]);
    expect(o.unread).toEqual([]);
  });

  it('offers the projects the projects module shows them, and no others', async () => {
    world.projects.push({ id: U(302), name: 'Hidden', code: 'HID', department_id: 'ops' });
    world.projectSee.add(uid(RAISER) + '>' + PROJECT);
    const o = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(o.projects).toEqual([{ id: PROJECT, name: 'Launch', detail: 'LCH' }]);
    world.projectsFail = true;
    const failed = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(failed.projects).toEqual([]);
    expect(failed.unread).toContain('The projects you can see could not be read just now, so none are offered.');
  });

  it('says when the projects module could not check them all, or gave as many as it gives', async () => {
    world.projectSee.add(uid(RAISER) + '>' + PROJECT);
    world.graphFail.add('projects');
    const o = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(o.unread).toContain('Which projects you can see could not all be checked just now, so some may be missing from the list.');
    world.graphFail.clear();
    world.projects = Array.from({ length: PROJECT_OPTION_LIMIT }, (_, i) => ({ id: U(10000 + i), name: 'P' + i, code: null, department_id: null }));
    for (const x of world.projects) world.projectSee.add(uid(RAISER) + '>' + x.id);
    const full = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(full.unread).toContain('Only the first ' + PROJECT_OPTION_LIMIT + ' projects you can see are offered.');
  });

  it('offers the HR desk everybody with an open record, sign-in or not, and every team and position', async () => {
    world.deskUsers.add(uid(DESK));
    const o = await readRaiseOptions(userOf(DESK), ws(DESK, 'Desk Twenty'));
    expect(o.hrDesk).toBe(true);
    expect(o.people.map((p) => p.id)).toEqual([DESK, MANAGER, ASSIGNEE]);
    expect(o.origins).toEqual(['employee', 'hr']);
    expect(o.teams.map((t) => t.id)).toEqual([TEAM]);
    expect(o.positions.map((t) => t.id)).toEqual([POSITION]);
    expect(ran(/FROM hr_employees e WHERE e\.is_active IS NOT FALSE/)[0].text).not.toContain('JOIN users');
  });

  it('says what it could not read about the person, instead of offering less in silence', async () => {
    world.reports.set(MANAGER, [P(REPORT, 'Report Five')]);
    world.headed.set(MANAGER, ['eng']);
    world.graphFail.add('getDirectReports');
    const o = await readRaiseOptions(userOf(MANAGER), ws(MANAGER, 'Manager Ten'));
    expect(o.unread).toEqual([STANDING_UNREAD_REPORTS]);
    expect(o.people.map((p) => p.id)).toEqual([MANAGER]);
    // The departments they head were read, and answer for themselves.
    expect(o.origins).toEqual(['employee', 'senior_authority']);
    expect(o.teams.map((t) => t.id)).toEqual([TEAM]);
    // The other way round: the reports are offered and the departments are said to be missing.
    world.graphFail = new Set(['getHeadedDepartmentIds']);
    const h = await readRaiseOptions(userOf(MANAGER), ws(MANAGER, 'Manager Ten'));
    expect(h.unread).toEqual([STANDING_UNREAD_HEADED]);
    expect(h.people.map((p) => p.id)).toEqual([MANAGER, REPORT]);
    expect(h.origins).toEqual(['employee', 'reporting_lead', 'manager']);
    expect(h.teams).toEqual([]);
    // The HR desk is offered everybody and every team whatever it heads: only the ways of raising it are missing.
    world.deskUsers.add(uid(DESK));
    world.graphFail = new Set(['getDirectReports', 'getHeadedDepartmentIds']);
    const d = await readRaiseOptions(userOf(DESK), ws(DESK, 'Desk Twenty'));
    expect(d.unread).toEqual([STANDING_UNREAD_REPORTS_DESK, STANDING_UNREAD_HEADED_DESK]);
    expect(d.teams.map((t) => t.id)).toEqual([TEAM]);
    world.deskUsers.clear();
    world.graphFail = new Set(['getDirectReports']);
    // A holder of the HR permission whom the HR desk did not admit: that is not known to be a no.
    const hr = await readRaiseOptions({ id: uid(DESK), role: 'hr_staff', isActive: true }, ws(DESK, 'Desk Twenty'));
    expect(hr.unread).toContain(STANDING_UNREAD_HR);
    // An internship is never the HR desk, so nothing is unknown about it.
    const intern = await readRaiseOptions({ id: uid(INTERN), role: 'hr_staff', isActive: true }, ws(INTERN, 'Intern Seven', { isIntern: true }));
    expect(intern.unread).not.toContain(STANDING_UNREAD_HR);
  });

  it('says which list could not be read, rather than offering an empty one', async () => {
    first(/FROM departments ORDER BY name/, { code: '57014', message: 'timeout' });
    // A table that does not exist on this database is simply not offered.
    first(/FROM org_positions p WHERE p\.is_active = true/, { code: '42P01', message: 'relation "org_positions" does not exist' });
    const o = await readRaiseOptions(userOf(RAISER), ws(RAISER, 'Raiser Two'));
    expect(o.unread).toEqual(['The departments could not be read just now, so none are offered.']);
    expect(o.positions).toEqual([]);
  });
});

describe('readPeopleOptions', () => {
  const ws = (emp: string) => ({ employeeId: emp, fullName: 'x' });
  const load = async (emp: string, over: Record<string, unknown> = {}): Promise<Requirement> => {
    reqs.set(REQ, reqRow(over));
    const r = await readRequirement(REQ, { userId: uid(emp), employeeId: emp });
    if (r.state !== 'ok') throw new Error('expected ok');
    return r.req;
  };

  it('lists open records with a working sign-in, within what this person can see, and says when the list was cut', async () => {
    const req = await load(MANAGER);
    const listed = [{ id: MANAGER, name: 'Manager Ten', detail: 'Lead' }, { id: ASSIGNEE, name: 'Assignee Six', detail: 'Engineer' }];
    expect(await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req)).toEqual({ ok: true, limited: false, unread: [], error: null, people: listed, accountable: listed, accountableUnchecked: 0 });
    const q = ran(/FROM hr_employees e JOIN users u/)[0];
    expect(q.text).toContain("NOT IN ('exited', 'terminated', 'resigned', 'inactive')");
    // A closed record, and a sign-in that is switched off, are not offered.
    expect(q.text).toContain('WHERE e.is_active IS NOT FALSE AND lower(COALESCE(e.employment_status, \'\'))');
    expect(q.text).toContain('AND u.is_active IS NOT FALSE AND (');
    // Themself, everybody under them at any depth, the departments they head, and the people named on it.
    expect(q.text).toContain('e.user_id = $');
    expect(q.text).toContain('e.id IN (WITH RECURSIVE edges(report_id, mgr_emp, mgr_user)');
    for (const named of [MANAGER, RAISER, DESK]) expect(q.params, named).toContain(named);
    expect(q.params).not.toContain(STRANGER);
    first(/FROM hr_employees e JOIN users u/, Array.from({ length: OPTION_LIMIT + 1 }, (_, i) => ({ id: U(3000 + i), full_name: 'P' + i, designation: null })));
    const big = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(big).toMatchObject({ ok: true, limited: true });
    expect(big.people).toHaveLength(OPTION_LIMIT);
    first(/FROM hr_employees e JOIN users u/, { code: '57014', message: 'timeout' });
    expect(await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req)).toEqual({ ok: false, people: [], accountable: [], accountableUnchecked: 0, limited: false, unread: [], error: 'The list of people could not be read just now.' });
  });

  it('adds their reporting line up, and says when it could not be read', async () => {
    const req = await load(MANAGER);
    world.chains.set(MANAGER, [{ employeeId: U(40), fullName: 'Director Forty', depth: 1 }]);
    await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(ran(/FROM hr_employees e JOIN users u/)[0].params).toContain(U(40));
    world.graphFail.add('getReportingChain');
    const o = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(o.unread).toEqual([PEOPLE_UNREAD_LINE]);
    expect(PEOPLE_UNREAD_LINE).toBe('Your reporting line could not be read just now, so the people above you may be missing from the list.');
  });

  it('offers for a handover only who can be made accountable, and counts, without naming, who could not be checked', async () => {
    const req = await load(MANAGER);
    first(/FROM hr_employees e JOIN users u/, [
      { id: MANAGER, full_name: 'Manager Ten', designation: 'Lead', employment_type: 'full-time', classification: null, classification_reviewed_at: null, seniority: 'lead' },
      { id: INTERN, full_name: 'Intern Seven', designation: 'Engineer', employment_type: 'full-time', classification: 'intern', classification_reviewed_at: null, seniority: null },
      { id: U(34), full_name: 'Hired Four', designation: 'Engineer', employment_type: 'full-time', classification: null, classification_reviewed_at: null, seniority: 'intern' },
    ]);
    world.conversions = null;
    const o = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    // Everybody can be assigned the work; only the first can be made accountable for it.
    expect(o.people.map((p) => p.id)).toEqual([MANAGER, INTERN, U(34)]);
    expect(o.accountable.map((p) => p.id)).toEqual([MANAGER]);
    expect(o.accountableUnchecked).toBe(1);
    // The signals are read as the handover reads one person: the record, and the role they were hired into.
    const q = ran(/FROM hr_employees e JOIN users u/).pop()!;
    expect(q.text).toContain('e.classification, e.classification_reviewed_at, ro.level AS seniority');
    expect(q.text).toContain('LEFT JOIN applications ap ON ap.id = e.application_id LEFT JOIN roles ro ON ro.id = ap.role_id');
    // Once the conversion out of the internship reads as applied, they are offered.
    world.conversions = new Map([[U(34), 'Full-time']]);
    const after = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(after.accountable.map((p) => p.id)).toEqual([MANAGER, U(34)]);
    expect(after.accountableUnchecked).toBe(0);
  });

  it('reads the list without the intern signals on a database that does not have their columns', async () => {
    const req = await load(MANAGER);
    first(/FROM hr_employees e JOIN users u .*LEFT JOIN applications/, { code: '42703', message: 'column e.classification does not exist' });
    const o = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(o.ok).toBe(true);
    expect(o.accountable.map((p) => p.id)).toEqual([MANAGER, ASSIGNEE]);
    expect(ran(/FROM hr_employees e JOIN users u/).pop()!.text).not.toContain('classification');
  });

  it('says the organisation chart could not be read, rather than offering the people under them as nobody', async () => {
    const req = await load(MANAGER);
    world.graphFail.add('isInitialized');
    const o = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(o.unread).toEqual([PEOPLE_UNREAD_TREE]);
    // A handover to somebody outside what could be read is not refused as out of reach: that is not known.
    world.under.clear();
    const r = await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: { toEmployeeId: ASSIGNEE, reason: 'Moving to the platform team from next week', version: '3' } });
    expect(r).toEqual({ ok: false, error: SCOPE_UNKNOWN });
    // A chart that is not set up is no failure: it is simply not read from.
    world.graphFail.clear();
    world.graphReady = false;
    expect((await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req)).unread).toEqual([]);
  });

  it('offers the HR desk everybody, and says so when whether it is the HR desk could not be checked', async () => {
    const req = await load(DESK);
    world.deskUsers.add(uid(DESK));
    await readPeopleOptions(userOf(DESK), ws(DESK), req);
    expect(ran(/FROM hr_employees e JOIN users u/)[0].text).toMatch(/AND true ORDER BY e\.full_name/);
    world.deskUsers.clear();
    const o = await readPeopleOptions({ id: uid(DESK), role: 'hr_staff', isActive: true }, ws(DESK), req);
    expect(o.unread).toEqual([PEOPLE_UNREAD_HR]);
    expect(PEOPLE_UNREAD_HR).toBe('Whether you hold the HR desk could not be checked just now, so only the people you can see in the organisation chart are offered.');
    expect(ran(/FROM hr_employees e JOIN users u/).pop()!.text).not.toMatch(/AND true ORDER/);
  });

  it('reads people from the reporting-manager column alone on a database without the organisation graph', async () => {
    const req = await load(MANAGER);
    world.graphReady = false;
    const o = await readPeopleOptions(userOf(MANAGER), ws(MANAGER), req);
    expect(o.ok).toBe(true);
    const q = ran(/FROM hr_employees e JOIN users u/).pop()!;
    // The column is still read; the graph's table, which is not there, is never named.
    expect(q.text).toContain('x.reporting_manager_id');
    expect(q.text).not.toContain('org_relationships');
  });
});

// ---------------------------------------------------------------------------------------------
// Raising
// ---------------------------------------------------------------------------------------------

const RAISE = {
  category: 'workforce', unit: 'team:' + TEAM, origin: 'employee', title: 'Two more support engineers',
  situation: 'Tickets wait three days for a first answer.', desiredOutcome: 'A first answer within a day.', urgency: 'high',
};
const insertParams = () => ran(/^INSERT INTO org_requirements /)[0]?.params || [];

describe('raiseRequirement', () => {
  it('refuses somebody the employee gate refuses, asking the database nothing', async () => {
    const r = await raiseRequirement({ user: { id: U(77) }, input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Refused by the employee gate.' });
    expect(world.queries).toEqual([]);
  });

  it('refuses an incomplete form before anything is written', async () => {
    const r = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, title: '', urgency: 'whenever' }, today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.error).toBe('Give it a short title. Choose how urgent it is.');
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('raises a team requirement, routed from the graph, accountable the first person found', async () => {
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: true, error: null, id: NEW_ID, refNo: 42, audited: true });
    const p = insertParams();
    expect(p.slice(0, 9)).toEqual(['workforce', 'team', TEAM, 'Support', 'eng', 'employee', uid(RAISER), RAISER, 'Raiser Two']);
    expect(p[13]).toBe('high');
    // Accountable: the head of the team's department, the first kind on a workforce route.
    expect(p[22]).toBe(MANAGER);
    // The first review by urgency: high is a week.
    expect(p[23]).toBe('2027-03-22');
    expect(JSON.parse(String(p[24])).map((l: any) => [l.leg, l.employeeId])).toEqual([['unit_authority', MANAGER], ['hr_desk', DESK]]);
    expect(ran(/^INSERT INTO org_requirements /)[0].text).toContain("'proposed'");
    // The first history row is written in the same transaction as the requirement.
    expect(events()).toEqual([expect.objectContaining({ action: 'raise', from: null, to: 'proposed', actedAs: 'raiser', tx: true })]);
    expect(events()[0].changes).toMatchObject({ category: 'workforce', level: 'team', accountable: MANAGER, viaRoute: true, nextReviewOn: '2027-03-22' });
    expect(world.committed).toBe(1);
    expect(world.audits).toEqual([expect.objectContaining({ action: 'requirement.raise', entity: 'org_requirement', entityId: NEW_ID, userId: uid(RAISER) })]);
  });

  it('keeps the raiser accountable, with the reason, when the route finds nobody', async () => {
    world.heads = new Map();
    world.desks = new Map();
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r.ok).toBe(true);
    const p = insertParams();
    expect(p[22]).toBe(RAISER);
    expect(String(p[25])).toContain('the person who raised it is accountable until they hand it on');
  });

  it('stores a department under its own key, as the departments table writes it', async () => {
    await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'department:ENG' }, today: TODAY });
    expect(insertParams().slice(1, 5)).toEqual(['department', 'eng', 'Engineering', 'eng']);
  });

  it('refuses a team that is no longer active', async () => {
    world.units.set(TEAM, { kind: 'team', name: 'Old support', department_id: 'eng', is_active: false });
    expect(await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).toEqual({ ok: false, error: 'That team is no longer active. Nothing was saved.' });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('never makes an intern accountable for one whose route finds nobody, and saves it when the route finds someone', async () => {
    world.gate.set(uid(INTERN), { employeeId: INTERN, fullName: 'Intern Seven', isIntern: true });
    const mine = { ...RAISE, category: 'training', unit: 'individual:' + INTERN };
    const r = await raiseRequirement({ user: userOf(INTERN), input: mine, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Nobody on its route could be found who can be made accountable for it, and an internship is not made accountable for a requirement, so nothing was saved. Ask your reporting lead to raise it, or raise it again once the people it goes to are recorded.' });
    expect(ran(/^INSERT/)).toEqual([]);
    world.managers.set(INTERN, P(MANAGER, 'Manager Ten'));
    expect((await raiseRequirement({ user: userOf(INTERN), input: mine, today: TODAY })).ok).toBe(true);
    expect(insertParams()[22]).toBe(MANAGER);
  });

  it('refuses a unit that does not exist', async () => {
    const r = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'department:sales' }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'That department could not be found. Nothing was saved.' });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('lets a person raise one about themself, or someone they are responsible for, and nobody else', async () => {
    expect((await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'training', unit: 'individual:' + RAISER }, today: TODAY })).ok).toBe(true);
    const refused = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT }, today: TODAY });
    expect(refused).toEqual({ ok: false, error: 'You can raise a requirement about yourself, or about someone you are responsible for. Nothing was saved.' });
    world.responsible.add(RAISER + '>' + REPORT);
    expect((await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT }, today: TODAY })).ok).toBe(true);
  });

  it('lets the HR desk raise one about anybody with an open record, as HR', async () => {
    world.deskUsers.add(uid(DESK));
    const r = await raiseRequirement({ user: userOf(DESK), input: { ...RAISE, category: 'professional_assistance', unit: 'individual:' + REPORT, origin: 'hr' }, today: TODAY });
    expect(r.ok).toBe(true);
    expect(insertParams().slice(1, 6)).toEqual(['individual', REPORT, 'Report Five', 'eng', 'hr']);
  });

  it('refuses an origin the raiser does not hold, and allows "their reporting lead" to the manager of the person', async () => {
    const hr = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, origin: 'hr' }, today: TODAY });
    expect(hr.error).toBe('You cannot raise it as that. Choose how you are raising it from the list.');
    world.managers.set(REPORT, P(MANAGER, 'Manager Ten'));
    world.responsible.add(MANAGER + '>' + REPORT);
    const lead = await raiseRequirement({ user: userOf(MANAGER), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT, origin: 'reporting_lead' }, today: TODAY });
    expect(lead.ok).toBe(true);
    // The HR desk may raise one about anybody, but not as their reporting lead when it is not that.
    world.deskUsers.add(uid(DESK));
    const notLead = await raiseRequirement({ user: userOf(DESK), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT, origin: 'reporting_lead' }, today: TODAY });
    expect(notLead.error).toBe('You raise it as their reporting lead only about one person who reports to you directly. Choose that person, or another way of raising it.');
    expect((await raiseRequirement({ user: userOf(DESK), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT, origin: 'hr' }, today: TODAY })).ok).toBe(true);
  });

  it('refuses a person whose record is closed, and says so only to somebody responsible for them', async () => {
    const asked = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'individual:' + LEAVER }, today: TODAY });
    expect(asked).toEqual({ ok: false, error: 'You can raise a requirement about yourself, or about someone you are responsible for. Nothing was saved.' });
    // Their record was not even read.
    expect(ran(/FROM hr_employees WHERE id = /)).toEqual([]);
    world.responsible.add(RAISER + '>' + LEAVER);
    const r = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'individual:' + LEAVER }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Leaver Eight\'s record is closed. Nothing was saved.' });
  });

  it('says whether they are responsible could not be checked, rather than that they are not', async () => {
    world.graphFail.add('isResponsibleFor');
    const r = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Whether you are responsible for them could not be checked just now, so nothing was saved. Try again in a moment.' });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('accepts only a team or a position the raiser is placed in, or one in a department they head', async () => {
    world.placed.clear();
    const out = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(out).toEqual({ ok: false, error: 'That team is not one you can raise a requirement about: one you are placed in, or one in a department you head. Nothing was saved.' });
    // The same sentence for a team that does not exist: an id cannot be probed.
    const none = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'team:' + U(299) }, today: TODAY });
    expect(none.error).toBe(out.error);
    world.headed.set(RAISER, ['eng']);
    expect((await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, unit: 'position:' + POSITION }, today: TODAY })).ok).toBe(true);
    expect(insertParams().slice(1, 5)).toEqual(['position', POSITION, 'Support engineer', 'eng']);
  });

  it('tells the HR desk a team that does not exist could not be found, since it may name any', async () => {
    world.deskUsers.add(uid(DESK));
    const r = await raiseRequirement({ user: userOf(DESK), input: { ...RAISE, unit: 'team:' + U(299) }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'That team could not be found. Nothing was saved.' });
    const pos = await raiseRequirement({ user: userOf(DESK), input: { ...RAISE, unit: 'position:' + U(499) }, today: TODAY });
    expect(pos).toEqual({ ok: false, error: 'That position could not be found. Nothing was saved.' });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('says a project could not be checked when the projects module says its own read failed', async () => {
    world.projectReadFailed = true;
    const r = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'resources', unit: 'project:' + PROJECT }, today: TODAY });
    expect(r).toEqual({ ok: false, error: COULD_NOT_CHECK_UNIT });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('says a team could not be checked when which departments they head could not be read', async () => {
    world.placed.clear();
    world.graphFail.add('getHeadedDepartmentIds');
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'What it is about could not be checked just now, so nothing was saved. Try again in a moment.' });
  });

  it('accepts a project only when the projects module shows it to the raiser', async () => {
    const input = { ...RAISE, category: 'resources', unit: 'project:' + PROJECT };
    const hidden = await raiseRequirement({ user: userOf(RAISER), input, today: TODAY });
    expect(hidden).toEqual({ ok: false, error: 'That project is not one you can see, so a requirement cannot be raised about it here. Nothing was saved.' });
    // Its name was not read for somebody who cannot see it.
    expect(ran(/FROM projects WHERE id = /)).toEqual([]);
    world.graphFail.add('projects');
    expect((await raiseRequirement({ user: userOf(RAISER), input, today: TODAY })).error).toBe('What it is about could not be checked just now, so nothing was saved. Try again in a moment.');
    world.graphFail.clear();
    world.projectSee.add(uid(RAISER) + '>' + PROJECT);
    world.pms.set(PROJECT, P(MANAGER, 'Manager Ten'));
    expect((await raiseRequirement({ user: userOf(RAISER), input, today: TODAY })).ok).toBe(true);
    expect(insertParams().slice(1, 5)).toEqual(['project', PROJECT, 'Launch', 'eng']);
  });

  it('saves nothing when the organisation chart could not be read for its route', async () => {
    world.graphFail.add('getDepartmentHead');
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: false, error: ROUTE_UNREAD_AT_RAISE });
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('passes over somebody on the route who has left, is an internship, or is the person it is about', async () => {
    // The department head has left: the HR desk, next on the route, is made accountable, and it says why.
    world.heads = new Map([['eng', P(LEAVER, 'Leaver Eight')]]);
    expect((await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).ok).toBe(true);
    expect(insertParams()[22]).toBe(DESK);
    expect(insertParams()[25]).toBe(PASSED_OVER_NOTE);
    world.queries = [];
    world.heads = new Map([['eng', P(INTERN, 'Intern Seven')]]);
    expect((await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).ok).toBe(true);
    expect(insertParams()[22]).toBe(DESK);
    // A requirement about the HR desk's owner is not made theirs to answer for.
    world.queries = [];
    world.responsible.add(RAISER + '>' + DESK);
    world.managers.set(DESK, P(MANAGER, 'Manager Ten'));
    world.graphFail.clear();
    const aboutDesk = await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'workforce', unit: 'individual:' + DESK }, today: TODAY });
    expect(aboutDesk.ok).toBe(true);
    expect(insertParams()[22]).toBe(MANAGER);
    world.queries = [];
    world.managers = new Map();
    expect((await raiseRequirement({ user: userOf(RAISER), input: { ...RAISE, category: 'workforce', unit: 'individual:' + DESK }, today: TODAY })).ok).toBe(true);
    // Nobody else on the route: the raiser, never the person it is about.
    expect(insertParams()[22]).toBe(RAISER);
  });

  it('reads the people on its route only until one can be made accountable', async () => {
    // The HR desk, second on the route, could not be read; the department head, first, can act, so it is never asked.
    first(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, (p) => {
      if (String(p[0]) === DESK) throw Object.assign(new Error('Failed query'), { cause: { code: '57014', message: 'timeout' } });
      return people.has(String(p[0])) ? [{ ...people.get(String(p[0])) }] : [];
    });
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r.ok).toBe(true);
    expect(insertParams()[22]).toBe(MANAGER);
    // Nobody before them was passed over, so it says nothing about anybody passed over.
    expect(insertParams()[25]).toBeNull();
    expect(ran(/FROM hr_employees e LEFT JOIN users u/).filter((q) => q.params.indexOf(DESK) >= 0)).toEqual([]);
  });

  it('saves nothing when a person on its route could not be read', async () => {
    first(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, { code: '57014', message: 'timeout' });
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Whether the people on its route can be made accountable for it could not be checked just now, so nothing was saved. Try again in a moment.' });
    world.routes.shift();
    // An internship that may have ended, when the end could not be read, is not passed over on a guess.
    world.heads = new Map([['eng', P(U(34), 'Hired Four')]]);
    people.set(U(34), personRow(U(34), 'Hired Four', { seniority: 'intern' }));
    world.conversions = null;
    expect((await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).error).toBe('Whether the people on its route can be made accountable for it could not be checked just now, so nothing was saved. Try again in a moment.');
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('says a way of raising it could not be checked, rather than that they do not hold it', async () => {
    world.graphFail.add('getDirectReports');
    const r = await raiseRequirement({ user: userOf(MANAGER), input: { ...RAISE, unit: 'department:eng', origin: 'manager' }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Whether you can raise it as that could not be checked just now, so nothing was saved. Try again in a moment.' });
    world.graphFail.clear();
    world.graphFail.add('getManager');
    world.responsible.add(MANAGER + '>' + REPORT);
    const lead = await raiseRequirement({ user: userOf(MANAGER), input: { ...RAISE, category: 'training', unit: 'individual:' + REPORT, origin: 'reporting_lead' }, today: TODAY });
    expect(lead.error).toBe('Whether you can raise it as that could not be checked just now, so nothing was saved. Try again in a moment.');
    const hr = await raiseRequirement({ user: { id: uid(DESK), role: 'hr_staff', isActive: true }, input: { ...RAISE, unit: 'department:eng', origin: 'hr' }, today: TODAY });
    expect(hr.error).toBe('Whether you can raise it as that could not be checked just now, so nothing was saved. Try again in a moment.');
    // Each way of raising it waits on its own read: the departments they head decide a senior authority.
    world.graphFail = new Set(['getHeadedDepartmentIds']);
    world.reports.set(MANAGER, [P(REPORT, 'Report Five')]);
    const senior = await raiseRequirement({ user: userOf(MANAGER), input: { ...RAISE, unit: 'department:eng', origin: 'senior_authority' }, today: TODAY });
    expect(senior.error).toBe('Whether you can raise it as that could not be checked just now, so nothing was saved. Try again in a moment.');
    // Who reports to them was read, so raising it as a manager goes on.
    expect((await raiseRequirement({ user: userOf(MANAGER), input: { ...RAISE, unit: 'department:eng', origin: 'manager' }, today: TODAY })).ok).toBe(true);
    expect(ran(/^INSERT INTO org_requirements /)).toHaveLength(1);
  });

  it('says the registry is not set up when its table is missing, and that nothing was saved otherwise', async () => {
    first(/^INSERT INTO org_requirements /, MISSING_REGISTRY);
    expect(await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).toEqual({ ok: false, error: NOT_SET_UP });
    world.routes.shift();
    first(/^INSERT INTO org_requirement_events /, { code: '57014', message: 'timeout' });
    const r = await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'The requirement could not be saved just now, so nothing was recorded. Try again in a moment.' });
    // Both attempts were rolled back whole: the requirement never stands without its first history row.
    expect(world.rolledBack).toBe(2);
    expect(world.committed).toBe(0);
    expect(world.audits).toEqual([]);
  });

  it('says when the requirement stands and its audit line did not', async () => {
    world.auditOk = false;
    expect(await raiseRequirement({ user: userOf(RAISER), input: RAISE, today: TODAY })).toMatchObject({ ok: true, audited: false });
  });
});

// ---------------------------------------------------------------------------------------------
// Moving
// ---------------------------------------------------------------------------------------------

describe('moveRequirement', () => {
  const approve = (over: Record<string, unknown> = {}) => ({ action: 'approve', note: REASON, version: '3', ...over });
  const updates = () => ran(/^UPDATE org_requirements /);

  it('lets a person on the route approve, under the lock, and writes the history in the same transaction', async () => {
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r).toMatchObject({ ok: true, error: null, id: REQ, refNo: 7, audited: true });
    expect(ran(/FOR UPDATE OF r/)).toHaveLength(1);
    const u = updates()[0];
    expect(u.tx).toBe(true);
    expect(u.params[0]).toBe('approved');
    expect(u.text).toContain('WHERE id = $7::uuid AND version = $8 AND status = $9');
    expect(u.params.slice(-3)).toEqual([REQ, 3, 'under_review']);
    const ev = events();
    expect(ev[0]).toMatchObject({ action: 'approve', from: 'under_review', to: 'approved', actedAs: 'route', note: REASON, tx: true });
    expect(world.audits[0]).toMatchObject({ action: 'requirement.approve', entityId: REQ });
  });

  it('records the decision in the registry, and says so in the history, when it is switched off', async () => {
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Not recorded in the decision registry: The decision registry is switched off, so nothing was recorded.');
    const reg = events().find((e) => e.action === 'registry')!;
    // Written after the change's transaction, in one of its own that takes the requirement's row lock first.
    expect(reg).toMatchObject({ note: r.registry, tx: true, changes: { decision: 'approve' } });
    const lock = world.queries.findIndex((q) => /^SELECT id FROM org_requirements WHERE id = \$1::uuid FOR UPDATE$/.test(q.text));
    const insert = world.queries.findIndex((q) => /^INSERT INTO org_requirement_events /.test(q.text) && q.params[1] === 'registry');
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(insert);
    expect(world.committed).toBe(2);
    // One correlation id joins the change, its registry answer and its audit line.
    expect(reg.correlation).toBe(events()[0].correlation);
    expect(world.audits[0].diff.correlationId).toBe(events()[0].correlation);
  });

  it('opens the decision as proposed and settles it, under one correlation id, when the registry is on', async () => {
    world.registry = 'on';
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Recorded in the decision registry as dec_test_0001.');
    expect(world.registryCalls.map((c) => [c.state, c.decisionKey || null])).toEqual([['proposed', null], ['approved', 'dec_test_0001']]);
    const [open, settle] = world.registryCalls;
    expect(open).toMatchObject({
      category: 'workforce_requirement', subject: { kind: 'requirement', id: REQ, idScheme: 'org_requirements' }, decidedBy: uid(DESK),
      actedVia: 'self', rationale: REASON, recordRef: 'org_requirements:' + REQ, actor: { id: uid(DESK), name: 'Desk Twenty' },
    });
    expect(settle.correlationId).toBe(open.correlationId);
    expect(open.correlationId).toBe(events()[0].correlation);
  });

  it('sends the registry the longest outcome the form takes, whole, and the registry\'s own check accepts it', async () => {
    world.registry = 'on';
    const longest = 'A first answer within a day. '.repeat(200).trim().slice(0, 4000);
    expect(longest).toHaveLength(4000);
    reqs.set(REQ, reqRow({ desired_outcome: longest, title: 'T'.repeat(200) }));
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Recorded in the decision registry as dec_test_0001.');
    expect(world.registryCalls[0].description).toBe(longest);
    // The title is the registry's list label, cut to its place; the requirement keeps the whole one.
    expect(world.registryCalls[0].title).toHaveLength(200);
  });

  it('names its own category for the registry\'s "other"', async () => {
    world.registry = 'on';
    reqs.set(REQ, reqRow({ category: 'training' }));
    await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(world.registryCalls[0]).toMatchObject({ category: 'other', details: { categoryLabel: 'Training requirement', requirement: 'REQ-000007' } });
  });

  it('says when the decision was opened in the registry and its settling was not', async () => {
    world.registry = 'fail2';
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Opened in the decision registry as dec_test_0001, but how it was settled was not recorded: the chain was busy');
  });

  it('keeps a database reason out of the history when the registry opened the decision and could not settle it', async () => {
    world.registry = 'reason2';
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Opened in the decision registry as dec_test_0001, but how it was settled was not recorded: The decision was not recorded.');
    expect(events().find((e) => e.action === 'registry')!.note).toBe(r.registry);
    expect(JSON.stringify(events())).not.toContain('deadlock');
  });

  it('keeps a database reason the registry gives out of the history, which everybody named on it reads', async () => {
    world.registry = 'reason';
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r.registry).toBe('Not recorded in the decision registry: The decision could not be read, so nothing was recorded.');
    expect(events().find((e) => e.action === 'registry')!.note).toBe(r.registry);
  });

  it('says plainly when the registry could not be reached, and the decision still stands', async () => {
    world.registry = 'throw';
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r).toMatchObject({ ok: true, registry: 'Not recorded in the decision registry: it could not be reached just now.' });
    expect(JSON.stringify(events())).not.toContain('ETIMEDOUT');
  });

  it('tries the registry\'s history row again when another row took its number at the same moment', async () => {
    let registryTries = 0;
    first(/^INSERT INTO org_requirement_events /, (p) => {
      if (p[1] === 'registry' && ++registryTries === 1) {
        const e: any = new Error('Failed query');
        e.cause = { code: '23505', message: 'duplicate key value violates unique constraint "org_requirement_events_seq_uq"' };
        throw e;
      }
      return [];
    });
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(r).toMatchObject({ ok: true, registryNoted: true });
    expect(ran(/^INSERT INTO org_requirement_events /).filter((q) => q.params[1] === 'registry').map((q) => q.tx)).toEqual([true, true]);
    expect(ran(/^SELECT id FROM org_requirements WHERE id = \$1::uuid FOR UPDATE$/)).toHaveLength(2);
  });

  it('says when the registry\'s answer could not be added to the history, and the decision still stands', async () => {
    first(/^INSERT INTO org_requirement_events /, (p) => {
      if (p[1] === 'registry') { const e: any = new Error('Failed query'); e.cause = { code: '57014', message: 'timeout' }; throw e; }
      return [];
    });
    expect(await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY })).toMatchObject({ ok: true, registryNoted: false });
    // A failure that is not a lost number is not tried again.
    expect(ran(/^INSERT INTO org_requirement_events /).filter((q) => q.params[1] === 'registry')).toHaveLength(1);
  });

  it('records nothing in the registry for a step that is not a decision', async () => {
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'verify', version: '3' }, today: TODAY });
    expect(r).toMatchObject({ ok: true, registry: null });
    expect(world.registryCalls).toEqual([]);
    expect(events().map((e) => e.action)).toEqual(['verify']);
  });

  it('never lets the raiser approve their own', async () => {
    reqs.set(REQ, reqRow({ accountable_employee_id: RAISER }));
    const r = await moveRequirement({ user: userOf(RAISER), id: REQ, input: approve(), today: TODAY });
    expect(r).toEqual({ ok: false, error: OWN_APPROVAL });
    expect(updates()).toEqual([]);
    expect(world.rolledBack).toBe(1);
  });

  it('lets only the route decide: whoever it was handed to cannot approve it', async () => {
    // The raiser handed it to somebody who reports to them; they are accountable now and not on its route.
    reqs.set(REQ, reqRow({ accountable_employee_id: REPORT, accountable_name: 'Report Five' }));
    for (const action of ['approve', 'reject', 'defer']) {
      const r = await moveRequirement({ user: userOf(REPORT), id: REQ, input: approve({ action, reviewOn: '2027-04-01' }), today: TODAY });
      expect(r, action).toEqual({ ok: false, error: ONLY_ROUTE_DECIDES });
    }
    // The steps that are not decisions stay theirs.
    expect((await moveRequirement({ user: userOf(REPORT), id: REQ, input: { action: 'verify', version: '3' }, today: TODAY })).ok).toBe(true);
    // The route still decides it.
    expect((await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY })).ok).toBe(true);
    expect(updates().map((u) => u.params[0])).toEqual(['under_verification', 'approved']);
    expect(world.registryCalls.length).toBeGreaterThan(0);
  });

  it('tells somebody not named on it what it would tell them if it did not exist, whatever version they send', async () => {
    expect(await moveRequirement({ user: userOf(STRANGER), id: REQ, input: approve(), today: TODAY })).toEqual({ ok: false, error: NOT_FOUND });
    // The row is locked only for somebody named on it: the condition is in the locking read itself.
    const lock = ran(/FOR UPDATE OF r/)[0];
    expect(lock.text).toContain('WHERE r.id = $1::uuid AND (r.raised_by_employee_id = $2::uuid');
    expect(lock.params.slice(1, 5)).toEqual([STRANGER, STRANGER, STRANGER, STRANGER]);
    expect(await moveRequirement({ user: userOf(STRANGER), id: REQ, input: approve({ version: '2' }), today: TODAY })).toEqual({ ok: false, error: NOT_FOUND });
    expect(await moveRequirement({ user: userOf(STRANGER), id: U(999), input: approve(), today: TODAY })).toEqual({ ok: false, error: NOT_FOUND });
    expect(updates()).toEqual([]);
  });

  it('never lets the person it is about, or an internship, decide it', async () => {
    reqs.set(REQ, reqRow({ unit_kind: 'individual', unit_id: DESK }));
    expect(await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY })).toEqual({ ok: false, error: SUBJECT_DECIDES_NOT });
    reqs.set(REQ, reqRow());
    world.gate.set(uid(DESK), { employeeId: DESK, fullName: 'Desk Twenty', isIntern: true });
    expect(await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY })).toEqual({ ok: false, error: INTERN_DECIDES_NOT });
    expect(updates()).toEqual([]);
    expect(world.registryCalls).toEqual([]);
  });

  it('refuses a change made from a page that was out of date', async () => {
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve({ version: '2' }), today: TODAY });
    expect(r.error).toMatch(/^Somebody changed this requirement while you were looking at it/);
    expect(updates()).toEqual([]);
    first(/^UPDATE org_requirements /, []);
    const raced = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve(), today: TODAY });
    expect(raced.error).toMatch(/^Somebody changed this requirement/);
    expect(events()).toEqual([]);
  });

  it('refuses a decision without its reason', async () => {
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: approve({ note: 'ok' }), today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Say why, in a sentence: a decision on a requirement is recorded with its reason.' });
    expect(updates()).toEqual([]);
  });

  it('refuses what is not a move, and a requirement that is not there', async () => {
    expect(await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'erase' }, today: TODAY })).toEqual({ ok: false, error: 'That is not something a requirement can do.' });
    expect(await moveRequirement({ user: userOf(MANAGER), id: U(999), input: approve(), today: TODAY })).toEqual({ ok: false, error: NOT_FOUND });
    expect(await moveRequirement({ user: userOf(MANAGER), id: 'nope', input: approve(), today: TODAY })).toEqual({ ok: false, error: NOT_FOUND });
  });

  it('says what the table refused when its own rule is broken', async () => {
    first(/^UPDATE org_requirements /, { code: '23514', message: 'violates check constraint "org_requirements_active_ck"' });
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'verify', version: '3' }, today: TODAY });
    expect(r.error).toBe('That would leave the requirement without someone accountable, a review date or its outcome, so nothing was saved.');
  });

  it('assigns it only to somebody who can act, read before anything is locked', async () => {
    reqs.set(REQ, reqRow({ status: 'approved' }));
    const closed = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: LEAVER, version: '3' }, today: TODAY });
    // Told as not offered, as somebody the list leaves out is: why they cannot act is not this person's to learn.
    expect(closed).toEqual({ ok: false, error: NOT_OFFERED });
    expect(ran(/FOR UPDATE/)).toEqual([]);
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE, version: '3' }, today: TODAY });
    expect(r.ok).toBe(true);
    expect(updates()[0].params.slice(0, 3)).toEqual(['assigned', '2027-03-20', ASSIGNEE]);
    expect(events()[0].changes.assignee).toEqual({ from: null, to: ASSIGNEE, name: 'Assignee Six' });
  });

  it('assigns it only to somebody this person can see, and reads nobody for a stranger', async () => {
    reqs.set(REQ, reqRow({ status: 'approved' }));
    world.under.clear();
    const out = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE, version: '3' }, today: TODAY });
    expect(out).toEqual({ ok: false, error: 'That person is not one of the people offered to you here, so nothing was saved. Choose from the list.' });
    // Nothing about them was read.
    expect(ran(/FROM hr_employees e LEFT JOIN users u/)).toEqual([]);
    // Somebody named on it is in reach: the HR desk, on its route.
    expect((await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: DESK, version: '3' }, today: TODAY })).ok).toBe(true);
    world.queries = [];
    const stranger = await moveRequirement({ user: userOf(STRANGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE, version: '3' }, today: TODAY });
    expect(stranger).toEqual({ ok: false, error: NOT_FOUND });
    expect(ran(/FROM hr_employees/)).toEqual([]);
  });

  it('says whether the person is in reach could not be checked, when the reporting line could not be read', async () => {
    reqs.set(REQ, reqRow({ status: 'approved' }));
    world.under.clear();
    world.graphFail.add('getReportingChain');
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE, version: '3' }, today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Whether that person is one of the people offered to you could not be checked just now, so nothing was saved. Try again in a moment.' });
  });

  it('holds an assignment to the requirement as it was checked: a change in between refuses it', async () => {
    reqs.set(REQ, reqRow({ status: 'approved' }));
    let reads = 0;
    first(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE r\.id = \$1::uuid/, () => [reqRow({ status: 'approved', version: ++reads === 1 ? 3 : 4 })]);
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE }, today: TODAY });
    expect(r.error).toMatch(/^Somebody changed this requirement/);
    expect(updates()).toEqual([]);
  });

  it('lets the raiser withdraw it before anybody has started looking at it, with the outcome', async () => {
    reqs.set(REQ, reqRow({ status: 'proposed' }));
    const r = await moveRequirement({ user: userOf(RAISER), id: REQ, input: { action: 'close', outcomeKind: 'withdrawn', note: 'Two people transferred in from sales, so it is no longer needed', version: '3' }, today: TODAY });
    expect(r.ok).toBe(true);
    const u = updates()[0];
    expect(u.params.slice(0, 5)).toEqual(['closed', null, null, 'withdrawn', 'Two people transferred in from sales, so it is no longer needed']);
    expect(u.text).toContain('closed_at = NOW()');
    expect(events()[0]).toMatchObject({ actedAs: 'raiser', to: 'closed', changes: { outcome: { kind: 'withdrawn' } } });
  });

  it('clears the outcome when it is reopened, and keeps what it was in the history', async () => {
    reqs.set(REQ, reqRow({ status: 'closed', outcome_kind: 'not_pursued', outcome: 'Budget went elsewhere this year.', next_review_on: null }));
    const r = await moveRequirement({ user: userOf(MANAGER), id: REQ, input: { action: 'reopen', note: 'The budget came back in the second quarter review', reviewOn: '2027-04-01', version: '3' }, today: TODAY });
    expect(r.ok).toBe(true);
    const u = updates()[0];
    expect(u.params.slice(0, 5)).toEqual(['reopened', '2027-04-01', null, null, null]);
    expect(u.text).toContain('closed_at = NULL');
    expect(events()[0].changes.outcome).toEqual({ from: 'not_pursued', text: 'Budget went elsewhere this year.' });
  });
});

// ---------------------------------------------------------------------------------------------
// The other changes
// ---------------------------------------------------------------------------------------------

describe('handOverRequirement', () => {
  const to = (emp: string, over: Record<string, unknown> = {}) => ({ toEmployeeId: emp, reason: 'Moving to the platform team from next week', version: '3', ...over });

  it('hands it on, with the reason, from the person accountable', async () => {
    const r = await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE) });
    expect(r).toMatchObject({ ok: true, id: REQ });
    expect(ran(/^UPDATE org_requirements SET accountable_employee_id/)[0].params[0]).toBe(ASSIGNEE);
    expect(events()[0]).toMatchObject({ action: 'handover', actedAs: 'accountable', note: 'Moving to the platform team from next week', changes: { accountable: { from: MANAGER, to: ASSIGNEE, name: 'Assignee Six' } } });
  });

  it('never makes an internship or a closed record accountable, and tells neither apart from anybody not offered', async () => {
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(INTERN) })).error).toBe(NOT_OFFERED);
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(LEAVER) })).error).toBe(NOT_OFFERED);
    expect(ran(/^UPDATE/)).toEqual([]);
    expect(ran(/FOR UPDATE/)).toEqual([]);
  });

  it('never hands it to somebody who has resigned, has no sign-in, or whose sign-in is switched off, and says which only as "not open"', async () => {
    people.set(U(31), personRow(U(31), 'Resigned One', { employment_status: 'Resigned' }));
    people.set(U(32), personRow(U(32), 'Unsigned Two', { user_id: null, account_active: null }));
    people.set(U(33), personRow(U(33), 'Switched Three', { account_active: false }));
    for (const [id, name] of [[U(31), 'Resigned One'], [U(32), 'Unsigned Two'], [U(33), 'Switched Three']]) {
      expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(id) })).error, name).toBe(NOT_OFFERED);
    }
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('says an internship\'s end could not be checked, rather than that it is one, while the conversion could not be read', async () => {
    people.set(U(34), personRow(U(34), 'Hired Four', { seniority: 'intern' }));
    world.conversions = null;
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(U(34)) })).error).toBe(TARGET_UNCHECKED);
    expect(ran(/^UPDATE/)).toEqual([]);
    // Once a conversion out of the internship reads as applied, they can be made accountable.
    world.conversions = new Map([[U(34), 'Full-time']]);
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(U(34)) })).ok).toBe(true);
  });

  it('lets the route take it over only when the person accountable can no longer act', async () => {
    expect((await handOverRequirement({ user: userOf(DESK), id: REQ, input: to(ASSIGNEE) })).error).toBe(HANDOVER_NOT_YOURS);
    reqs.set(REQ, reqRow({ accountable_employee_id: LEAVER, accountable_name: 'Leaver Eight' }));
    const r = await handOverRequirement({ user: userOf(DESK), id: REQ, input: to(ASSIGNEE) });
    expect(r.ok).toBe(true);
    expect(events()[0].actedAs).toBe('route');
  });

  it('never lets the route take it over on a guess: a record that could not be read is not taken for a closed one', async () => {
    first(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, { code: '57014', message: 'canceling statement due to statement timeout' });
    // Said as not checked, so the person on its route knows to try again, never that it is not theirs.
    expect((await handOverRequirement({ user: userOf(DESK), id: REQ, input: to(ASSIGNEE) })).error).toBe(ACCOUNTABLE_UNREAD);
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('reads nothing about the person it would go to, for somebody named on it who may not hand it over', async () => {
    for (const who of [DESK, RAISER]) {
      world.queries = [];
      expect((await handOverRequirement({ user: userOf(who), id: REQ, input: to(ASSIGNEE) })).error, who).toBe(HANDOVER_NOT_YOURS);
      expect(ran(/FROM hr_employees/).filter((q) => q.params.indexOf(ASSIGNEE) >= 0)).toEqual([]);
    }
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('says whether the person is in reach could not be checked, when the reporting line could not be read', async () => {
    world.under.clear();
    world.graphFail.add('getReportingChain');
    const r = await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE) });
    expect(r).toEqual({ ok: false, error: 'Whether that person is one of the people offered to you could not be checked just now, so nothing was saved. Try again in a moment.' });
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('records nothing when the row changed under its update', async () => {
    first(/^UPDATE org_requirements SET accountable_employee_id/, []);
    const r = await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE) });
    expect(r.error).toMatch(/^Somebody changed this requirement/);
    expect(events()).toEqual([]);
  });

  it('refuses without a reason, and to the person already accountable', async () => {
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE, { reason: 'ok' }) })).error).toBe('Say why it is handed over, in a sentence.');
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(MANAGER) })).error).toBe('Manager Ten is already accountable for it. Nothing changed.');
  });

  it('never makes the person it is about accountable for it', async () => {
    reqs.set(REQ, reqRow({ unit_kind: 'individual', unit_id: REPORT }));
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(REPORT) })).error).toBe('It is about them, so somebody else is made accountable for it. Nothing was saved.');
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('hands on a rejected or closed requirement too, so it never waits on somebody who cannot close or reopen it', async () => {
    reqs.set(REQ, reqRow({ status: 'rejected', accountable_employee_id: LEAVER, accountable_name: 'Leaver Eight' }));
    expect((await handOverRequirement({ user: userOf(DESK), id: REQ, input: to(ASSIGNEE) })).ok).toBe(true);
    reqs.set(REQ, reqRow({ status: 'closed', outcome_kind: 'not_pursued', outcome: 'x', next_review_on: null }));
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE) })).ok).toBe(true);
  });

  it('hands it only to somebody this person can see, and reads nobody for a stranger', async () => {
    world.under.clear();
    expect((await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE) })).error).toBe('That person is not one of the people offered to you here, so nothing was saved. Choose from the list.');
    // Nothing about them was read (the person accountable, who is asking, was).
    expect(ran(/FROM hr_employees e LEFT JOIN users u/).filter((q) => q.params.indexOf(ASSIGNEE) >= 0)).toEqual([]);
    world.queries = [];
    expect((await handOverRequirement({ user: userOf(STRANGER), id: REQ, input: to(ASSIGNEE) })).error).toBe(NOT_FOUND);
    expect(ran(/FROM hr_employees/)).toEqual([]);
  });

  it('holds the handover to the requirement as it was checked: a change in between refuses it', async () => {
    let reads = 0;
    first(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE r\.id = \$1::uuid/, () => [reqRow({ version: ++reads === 1 ? 3 : 4 })]);
    const r = await handOverRequirement({ user: userOf(MANAGER), id: REQ, input: to(ASSIGNEE, { version: '' }) });
    expect(r.error).toMatch(/^Somebody changed this requirement/);
    expect(ran(/^UPDATE/)).toEqual([]);
  });
});

describe('setReviewDate', () => {
  it('moves the next review, and refuses a past day or the same one', async () => {
    expect((await setReviewDate({ user: userOf(MANAGER), id: REQ, input: { reviewOn: '2027-03-01' }, today: TODAY })).error).toBe('The review date has already passed.');
    expect((await setReviewDate({ user: userOf(MANAGER), id: REQ, input: { reviewOn: '2027-03-20' }, today: TODAY })).error).toMatch(/^It is already due for review on/);
    const r = await setReviewDate({ user: userOf(MANAGER), id: REQ, input: { reviewOn: '2027-04-10', note: 'Waiting for the budget round' }, today: TODAY });
    expect(r.ok).toBe(true);
    expect(events()[0]).toMatchObject({ action: 'review_date', changes: { nextReviewOn: { from: '2027-03-20', to: '2027-04-10' } }, note: 'Waiting for the budget round' });
  });

  it('is the accountable person\'s, not the route\'s', async () => {
    expect((await setReviewDate({ user: userOf(DESK), id: REQ, input: { reviewOn: '2027-04-10' }, today: TODAY })).error).toBe(REVIEW_NOT_YOURS);
  });
});

describe('updateRequirement', () => {
  const details = (over: Record<string, unknown> = {}) => ({
    title: 'Two more support engineers', situation: 'Tickets wait three days for a first answer.', desiredOutcome: 'A first answer within a day.',
    urgency: 'high', version: '3', ...over,
  });

  it('keeps every changed field in the history, before and after', async () => {
    const r = await updateRequirement({ user: userOf(MANAGER), id: REQ, input: details({ title: 'Three more support engineers', urgency: 'critical', cost: '1,20,000', currency: 'inr' }) });
    expect(r.ok).toBe(true);
    expect(events()[0].changes).toEqual({
      title: { from: 'Two more support engineers', to: 'Three more support engineers' },
      urgency: { from: 'high', to: 'critical' },
      cost: { from: null, to: '120000 INR' },
    });
    expect(world.audits[0].diff.fields).toEqual(['title', 'urgency', 'cost']);
  });

  it('changes nothing when nothing is different', async () => {
    expect((await updateRequirement({ user: userOf(MANAGER), id: REQ, input: details() })).error).toBe('Nothing was different, so nothing changed.');
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('lets the raiser change it only before it is under review', async () => {
    expect((await updateRequirement({ user: userOf(RAISER), id: REQ, input: details({ title: 'Changed' }) })).error).toBe(ONLY_ACCOUNTABLE_CHANGES);
    reqs.set(REQ, reqRow({ status: 'proposed' }));
    expect((await updateRequirement({ user: userOf(RAISER), id: REQ, input: details({ title: 'Changed' }) })).ok).toBe(true);
  });

  it('changes nothing of what was approved, for anybody named on it', async () => {
    for (const status of ['approved', 'in_progress', 'fulfilled']) {
      reqs.set(REQ, reqRow({ status }));
      expect((await updateRequirement({ user: userOf(MANAGER), id: REQ, input: details({ title: 'Changed after the approval' }) })).error, status).toBe(detailsFrozen(status));
    }
    expect(ran(/^UPDATE/)).toEqual([]);
    expect(events()).toEqual([]);
  });

  it('refuses a missing title or a wrong estimate', async () => {
    expect((await updateRequirement({ user: userOf(MANAGER), id: REQ, input: details({ title: '' }) })).error).toBe('Give it a short title.');
    expect((await updateRequirement({ user: userOf(MANAGER), id: REQ, input: details({ durationDays: '0' }) })).error).toMatch(/^The estimated duration is a whole number of days/);
  });
});

describe('addRequirementNote', () => {
  it('lets anybody named on it add a note, in their own capacity', async () => {
    reqs.set(REQ, reqRow({ unit_kind: 'individual', unit_id: REPORT }));
    const r = await addRequirementNote({ user: userOf(REPORT), id: REQ, input: { note: 'I would rather pair with someone for the first month.' } });
    expect(r.ok).toBe(true);
    expect(events()[0]).toMatchObject({ action: 'note', actedAs: 'subject', from: 'under_review', to: 'under_review' });
  });

  it('refuses a stranger and an empty note', async () => {
    expect((await addRequirementNote({ user: userOf(STRANGER), id: REQ, input: { note: 'Hello there' } })).error).toBe(NOT_FOUND);
    expect((await addRequirementNote({ user: userOf(MANAGER), id: REQ, input: { note: '   ' } })).error).toBe('Write the note first.');
  });
});

describe('linkRecord and unlinkRecord', () => {
  it('links a record that exists, reading it from a table on a fixed list', async () => {
    const r = await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET.toUpperCase() } });
    expect(r.ok).toBe(true);
    expect(ran(/^SELECT 1 AS one FROM helpdesk_tickets WHERE id = \$1::uuid/)[0].params).toEqual([TICKET]);
    expect(ran(/^INSERT INTO org_requirement_links /)[0].params.slice(0, 3)).toEqual([REQ, 'helpdesk_ticket', TICKET]);
    expect(events()[0]).toMatchObject({ action: 'link', changes: { link: { kind: 'helpdesk_ticket', id: TICKET } } });
  });

  it('refuses an unknown kind before asking anything, and a record that is not there', async () => {
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'payslips; DROP TABLE x', linkId: TICKET } })).error).toBe('Choose what kind of record it is.');
    expect(world.queries).toEqual([]);
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: U(701) } })).error).toBe('No support ticket has that id. Nothing was linked.');
  });

  it('keeps a record on one requirement at a time, naming the other only to somebody named on it', async () => {
    first(/JOIN org_requirement_links l ON l\.requirement_id = r\.id WHERE l\.link_kind = /, [{ id: U(903), ref_no: 3, named: true }]);
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe('That support ticket is already linked to REQ-000003. A record holds one requirement; nothing was linked.');
    // The other requirement is read as its number and whether this person is named on it, and nothing else.
    const held = ran(/JOIN org_requirement_links l ON l\.requirement_id = r\.id WHERE l\.link_kind = /)[0];
    expect(held.text).toMatch(/^SELECT r\.id::text AS id, r\.ref_no, \(r\.raised_by_employee_id = \$1::uuid OR .*\) AS named FROM org_requirements r JOIN org_requirement_links l/);
    expect(held.text).not.toMatch(/title|current_situation|desired_outcome|hr_employees/);
    world.routes.shift();
    first(/JOIN org_requirement_links l ON l\.requirement_id = r\.id WHERE l\.link_kind = /, [{ id: U(904), ref_no: 4, named: false }]);
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe('That support ticket is already linked to another requirement. A record holds one requirement; nothing was linked.');
    world.routes.shift();
    first(/^INSERT INTO org_requirement_links /, { code: '23505', message: 'duplicate key value violates unique constraint "org_requirement_links_one_uq"' });
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toMatch(/^That record was linked to a requirement at the same moment/);
    world.routes.shift();
    // Another unique index is not that race, and is not told as it.
    first(/^INSERT INTO org_requirement_events /, { code: '23505', message: 'duplicate key value violates unique constraint "org_requirement_events_seq_uq"' });
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe('The record could not be linked just now, so nothing was linked. Try again in a moment.');
  });

  it('says a record already on this requirement is on this one, not by its number', async () => {
    first(/JOIN org_requirement_links l ON l\.requirement_id = r\.id WHERE l\.link_kind = /, [{ id: REQ.toUpperCase(), ref_no: 7, named: true }]);
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe('That support ticket is already linked to this requirement. A record holds one requirement; nothing was linked.');
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('asks whether the record exists only for somebody who may link it', async () => {
    expect((await linkRecord({ user: userOf(RAISER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe(LINK_NOT_YOURS);
    expect((await linkRecord({ user: userOf(STRANGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).error).toBe(NOT_FOUND);
    expect(ran(/FROM helpdesk_tickets/)).toEqual([]);
    expect(ran(/^INSERT/)).toEqual([]);
  });

  it('says when that kind of record is not set up on this database', async () => {
    first(/^SELECT 1 AS one FROM hiring_requisitions/, { code: '42P01', message: 'relation "hiring_requisitions" does not exist' });
    expect((await linkRecord({ user: userOf(MANAGER), id: REQ, input: { kind: 'hiring_requisition', linkId: TICKET } })).error).toBe('Hiring requisitions are not set up on this database, so none can be linked.');
  });

  it('unlinks with a reason, keeping the link row marked removed', async () => {
    expect((await unlinkRecord({ user: userOf(MANAGER), id: REQ, input: { linkRowId: U(800), reason: 'no' } })).error).toBe('Say why it is unlinked, in a sentence.');
    const r = await unlinkRecord({ user: userOf(MANAGER), id: REQ, input: { linkRowId: U(800), reason: 'Linked to the wrong requirement by mistake' } });
    expect(r.ok).toBe(true);
    const u = ran(/^UPDATE org_requirement_links /)[0];
    expect(u.text).toContain("SET status = 'removed'");
    expect(u.text).toContain("AND status = 'active'");
    // Only a link on this requirement: a person named on one cannot unlink another's through it.
    expect(u.text).toMatch(/WHERE id = \$\d+::uuid AND requirement_id = \$\d+::uuid AND status = 'active'/);
    expect(u.params).toContain(REQ);
    first(/^UPDATE org_requirement_links /, []);
    expect((await unlinkRecord({ user: userOf(MANAGER), id: REQ, input: { linkRowId: U(800), reason: 'Linked to the wrong requirement by mistake' } })).error).toBe('That link is not on this requirement any more. Nothing was changed.');
  });

  it('lets the route link, and only the person accountable unlink', async () => {
    expect((await linkRecord({ user: userOf(DESK), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })).ok).toBe(true);
    expect((await unlinkRecord({ user: userOf(DESK), id: REQ, input: { linkRowId: U(800), reason: 'Linked to the wrong requirement by mistake' } })).error).toBe(UNLINK_NOT_YOURS);
  });
});

describe('rerouteRequirement', () => {
  const reroutes = () => ran(/^UPDATE org_requirements SET route/);

  it('finds the route again from the graph and the unit as they are now, keeping who is accountable', async () => {
    world.heads = new Map([['eng', P(ASSIGNEE, 'Assignee Six')]]);
    const r = await rerouteRequirement({ user: userOf(DESK), id: REQ, input: { version: '3' } });
    expect(r.ok).toBe(true);
    const u = reroutes()[0];
    expect(JSON.parse(String(u.params[0])).map((l: any) => l.employeeId)).toEqual([ASSIGNEE, DESK]);
    expect(u.params[1]).toBeNull();
    expect(u.params[2]).toBe('eng');
    expect(u.text).not.toContain('accountable_employee_id');
    expect(events()[0].changes.route.from.map((l: any) => l.employeeId)).toEqual([MANAGER, DESK]);
  });

  it('follows the unit into the department it has moved to, and keeps that in the history', async () => {
    world.units.set(TEAM, { kind: 'team', name: 'Support', department_id: 'ops', is_active: true });
    world.heads.set('ops', P(ASSIGNEE, 'Assignee Six'));
    expect((await rerouteRequirement({ user: userOf(MANAGER), id: REQ, input: { version: '3' } })).ok).toBe(true);
    expect(reroutes()[0].params[2]).toBe('ops');
    expect(JSON.parse(String(reroutes()[0].params[0]))[0].employeeId).toBe(ASSIGNEE);
    expect(events()[0].changes.unitDepartmentId).toEqual({ from: 'eng', to: 'ops' });
  });

  it('keeps the department it was raised in when its team is gone from the teams table', async () => {
    world.units.delete(TEAM);
    expect((await rerouteRequirement({ user: userOf(DESK), id: REQ, input: { version: '3' } })).ok).toBe(true);
    expect(reroutes()[0].params[2]).toBe('eng');
    expect(JSON.parse(String(reroutes()[0].params[0]))[0].employeeId).toBe(MANAGER);
    expect(events()[0].changes.unitDepartmentId).toBeUndefined();
  });

  it('follows a person into the department they have moved to', async () => {
    reqs.set(REQ, reqRow({ unit_kind: 'individual', unit_id: REPORT, unit_name: 'Report Five' }));
    people.set(REPORT, personRow(REPORT, 'Report Five', { department_id: 'ops' }));
    expect((await rerouteRequirement({ user: userOf(DESK), id: REQ, input: { version: '3' } })).ok).toBe(true);
    expect(reroutes()[0].params[2]).toBe('ops');
    expect(events()[0].changes.unitDepartmentId).toEqual({ from: 'eng', to: 'ops' });
  });

  it('changes nothing when the organisation chart could not be read', async () => {
    world.graphFail.add('getDepartmentHead');
    expect(await rerouteRequirement({ user: userOf(DESK), id: REQ, input: { version: '3' } })).toEqual({ ok: false, error: ROUTE_UNREAD_AT_REROUTE });
    expect(ran(/^UPDATE/)).toEqual([]);
    world.graphFail.clear();
    first(/^SELECT department_id::text AS d FROM org_teams/, { code: '57014', message: 'timeout' });
    expect((await rerouteRequirement({ user: userOf(DESK), id: REQ, input: { version: '3' } })).error).toBe('Where it sits in the organisation could not be read just now, so the route was not found again. Nothing was changed. Try again in a moment.');
    expect(ran(/^UPDATE/)).toEqual([]);
  });

  it('says so when it finds nobody, without taking the accountable person off it', async () => {
    world.heads = new Map();
    world.desks = new Map();
    expect((await rerouteRequirement({ user: userOf(MANAGER), id: REQ, input: { version: '3' } })).ok).toBe(true);
    expect(reroutes()[0].params[1]).toBe(ROUTE_NOBODY);
    expect(events()[0].note).toBe(ROUTE_NOBODY);
  });

  it('lets anybody named on it find the route again once the person accountable can no longer act', async () => {
    expect((await rerouteRequirement({ user: userOf(RAISER), id: REQ, input: { version: '3' } })).error).toBe(REROUTE_NOT_YOURS);
    // Whether the person accountable can act could not be read: not taken as "cannot", and said so.
    first(/FROM hr_employees e LEFT JOIN users u ON u\.id = e\.user_id/, { code: '57014', message: 'timeout' });
    expect((await rerouteRequirement({ user: userOf(RAISER), id: REQ, input: { version: '3' } })).error).toBe(ACCOUNTABLE_UNREAD);
    world.routes.shift();
    reqs.set(REQ, reqRow({ accountable_employee_id: LEAVER, accountable_name: 'Leaver Eight', route: [] }));
    const r = await rerouteRequirement({ user: userOf(RAISER), id: REQ, input: { version: '3' } });
    expect(r.ok).toBe(true);
    expect(events()[0].actedAs).toBe('raiser');
  });

  it('tells somebody not named on it what it would tell them if it did not exist', async () => {
    expect((await rerouteRequirement({ user: userOf(STRANGER), id: REQ, input: { version: '3' } })).error).toBe(NOT_FOUND);
    expect(ran(/^UPDATE/)).toEqual([]);
    expect(ran(/FROM hr_employees/)).toEqual([]);
  });

  it('holds the new route to the requirement it was found for', async () => {
    let reads = 0;
    first(/FROM org_requirements r LEFT JOIN hr_employees ae .* WHERE r\.id = \$1::uuid/, () => [reqRow({ version: ++reads === 1 ? 3 : 4 })]);
    expect((await rerouteRequirement({ user: userOf(DESK), id: REQ, input: {} })).error).toMatch(/^Somebody changed this requirement/);
    expect(ran(/^UPDATE/)).toEqual([]);
  });
});

describe('every write, for somebody not named on it', () => {
  it('reads the requirement only with the condition that they are named on it, and so refuses as if it did not exist', async () => {
    const writes: [string, () => Promise<any>][] = [
      ['assign', () => moveRequirement({ user: userOf(STRANGER), id: REQ, input: { action: 'assign', assigneeId: ASSIGNEE, version: '3' }, today: TODAY })],
      ['approve', () => moveRequirement({ user: userOf(STRANGER), id: REQ, input: { action: 'approve', note: REASON, version: '3' }, today: TODAY })],
      ['handover', () => handOverRequirement({ user: userOf(STRANGER), id: REQ, input: { toEmployeeId: ASSIGNEE, reason: 'Moving to the platform team from next week', version: '3' } })],
      ['review date', () => setReviewDate({ user: userOf(STRANGER), id: REQ, input: { reviewOn: '2027-04-10' }, today: TODAY })],
      ['update', () => updateRequirement({ user: userOf(STRANGER), id: REQ, input: { title: 'x', situation: 'x', desiredOutcome: 'x', urgency: 'high' } })],
      ['note', () => addRequirementNote({ user: userOf(STRANGER), id: REQ, input: { note: 'Hello there' } })],
      ['link', () => linkRecord({ user: userOf(STRANGER), id: REQ, input: { kind: 'helpdesk_ticket', linkId: TICKET } })],
      ['unlink', () => unlinkRecord({ user: userOf(STRANGER), id: REQ, input: { linkRowId: U(800), reason: 'Linked to the wrong requirement by mistake' } })],
      ['reroute', () => rerouteRequirement({ user: userOf(STRANGER), id: REQ, input: { version: '3' } })],
    ];
    for (const [name, write] of writes) {
      world.queries = [];
      expect((await write()).error, name).toBe(NOT_FOUND);
      const reads = ran(/FROM org_requirements r LEFT JOIN hr_employees ae/);
      expect(reads.length, name).toBeGreaterThan(0);
      for (const q of reads) {
        expect(q.text, name).toContain('WHERE r.id = $1::uuid AND (r.raised_by_employee_id = $2::uuid OR');
        expect(q.params[1], name).toBe(STRANGER);
      }
      expect(ran(/^UPDATE|^INSERT/), name).toEqual([]);
    }
  });
});

describe('the decision registry\'s answer, as the history keeps it', () => {
  it('keeps the registry\'s own sentence and drops a database reason after it', () => {
    expect(plainRegistryAnswer('The decision registry is switched off, so nothing was recorded.')).toBe('The decision registry is switched off, so nothing was recorded.');
    expect(plainRegistryAnswer('The decision could not be read, so nothing was recorded: relation "x" does not exist')).toBe('The decision could not be read, so nothing was recorded.');
    expect(plainRegistryAnswer('The decision was not recorded: duplicate key value')).toBe('The decision was not recorded.');
    expect(plainRegistryAnswer('The decision registry was busy and the decision could not be placed after 3 tries. Nothing was recorded. could not serialize access')).toBe('The decision registry was busy and the decision could not be placed after 3 tries. Nothing was recorded.');
    expect(plainRegistryAnswer('A decision must name the person who took it.')).toBe('A decision must name the person who took it.');
  });

  it('covers every place the registry appends a database reason: each follows "recorded:" or "recorded."', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const ledger = readFileSync(resolve(here, '..', 'horizon', 'governance', 'ledger.ts'), 'utf8').replace(/\r\n/g, '\n');
    const start = ledger.indexOf('export async function recordDecisionEvent(');
    expect(start).toBeGreaterThan(0);
    const end = ledger.indexOf('\n}\n', start);
    const body = ledger.slice(start, end);
    const appended = [...body.matchAll(/\+\s*(reason\(e\)|lastError)\b/g)];
    expect(appended.length).toBeGreaterThan(0);
    const covered = [...body.matchAll(/'([^']*)'\s*\+\s*(?:reason\(e\)|lastError)\b/g)].map((m) => m[1]);
    expect(covered).toHaveLength(appended.length);
    for (const lit of covered) expect(lit, lit).toMatch(/recorded[:.] $/);
  });

  it('says a category it does not know is why a decision was not recorded', async () => {
    reqs.set(REQ, reqRow({ category: 'payroll' }));
    const r = await moveRequirement({ user: userOf(DESK), id: REQ, input: { action: 'reject', note: REASON, version: '3' }, today: TODAY });
    expect(r.registry).toBe('Not recorded in the decision registry: its category is not one this release knows.');
  });
});

describe('historyLine', () => {
  const h = (action: string, over: Record<string, unknown> = {}) => ({ seq: 1, action, fromStatus: null, toStatus: null, actorName: 'Manager Ten', actedAs: 'accountable', note: null, changes: {}, at: null, ...over });

  it('says each change in a sentence', () => {
    expect(historyLine(h('raise'))).toBe('Manager Ten raised it.');
    expect(historyLine(h('approve', { toStatus: 'approved' }))).toBe('Manager Ten moved it to approved.');
    expect(historyLine(h('close', { toStatus: 'closed', changes: { outcome: { kind: 'withdrawn' } } }))).toBe('Manager Ten closed it: withdrawn.');
    expect(historyLine(h('handover', { changes: { accountable: { name: 'Assignee Six' } } }))).toBe('Manager Ten handed it to Assignee Six.');
    expect(historyLine(h('review_date', { changes: { nextReviewOn: { to: '2027-04-10' } } }))).toMatch(/^Manager Ten moved the next review to 10 Apr 2027\.$/);
    expect(historyLine(h('update', { changes: { title: {}, urgency: {} } }))).toBe('Manager Ten changed 2 of its details.');
    expect(historyLine(h('link', { changes: { link: { kind: 'helpdesk_ticket' } } }))).toBe('Manager Ten linked a support ticket.');
    expect(historyLine(h('registry', { note: 'Recorded in the decision registry as dec_x.' }))).toBe('Recorded in the decision registry as dec_x.');
    expect(historyLine(h('note', { actorName: null }))).toBe('Someone added a note.');
  });
});

// ---------------------------------------------------------------------------------------------
// What the store may touch
// ---------------------------------------------------------------------------------------------

describe('the store, read as source', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const src = strip(readFileSync(resolve(here, 'requirement-register.ts'), 'utf8'));

  it('writes only the registry\'s own three tables, and never deletes a row', () => {
    // A row lock (FOR UPDATE OF r) is not a write.
    const targets = [...src.matchAll(/(?<!FOR )\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/g)].map((m) => m[1]);
    expect(new Set(targets)).toEqual(new Set(['org_requirements', 'org_requirement_events', 'org_requirement_links']));
    expect(src).not.toMatch(/\bDELETE\b|\bTRUNCATE\b|\bDROP\b/);
    // It reads the organisation graph through its readers and writes no edge of it.
    expect(src).not.toMatch(/org_relationships/);
    // It reads no email address.
    expect(src).not.toMatch(/\bemail\b/i);
  });

  it('reads a requirement\'s row nowhere without the condition that the reader is named on it', () => {
    const reads = [...src.matchAll(/\$\{REQ_SELECT\}[^`]*`/g)].map((m) => m[0]);
    // The list, the detail, the peek before a write and the lock inside one.
    expect(reads.length).toBe(4);
    for (const r of reads) expect(r).toContain('namedOnSql(');
  });

  it('opens every write with the employee gate', () => {
    for (const name of ['raiseRequirement', 'moveRequirement', 'handOverRequirement', 'setReviewDate', 'updateRequirement', 'addRequirementNote', 'linkRecord', 'unlinkRecord', 'rerouteRequirement']) {
      const at = src.indexOf('export async function ' + name + '(');
      expect(at, name).toBeGreaterThan(0);
      const firstLine = src.slice(at).split('\n')[1];
      expect(firstLine.trim(), name).toBe('const gate = await requireEmployee(args.user, PAGE);');
    }
  });

  it('names the capability the organisation chart and the HR desk decide the whole organisation by', () => {
    expect(FULL_VIEW_CAPABILITY).toBe('employee.manage');
    const chart = readFileSync(resolve(here, '..', 'org-chart.ts'), 'utf8');
    expect(chart).toContain("export const ORG_FULL_VIEW_CAPABILITY = '" + FULL_VIEW_CAPABILITY + "';");
    const desk = readFileSync(resolve(here, '..', 'workforce', 'hr-desk.ts'), 'utf8');
    expect(desk).toContain("if (!holdsCapability(user, '" + FULL_VIEW_CAPABILITY + "')) {");
  });

  it('runs every read of the organisation graph it keeps or decides on inside graphReadsChecked', () => {
    // Each call to a graph reader sits in a graphReadsChecked(...) callback, so a failed read is never
    // kept as "nobody".
    for (const m of src.matchAll(/g\.(getDirectReports|getHeadedDepartmentIds|getManager|isResponsibleFor|getReportingChain|isInitialized)\(/g)) {
      const before = src.slice(Math.max(0, (m.index || 0) - 160), m.index);
      expect(before, m[1]).toMatch(/graphReadsChecked\(/);
    }
    expect(src).not.toMatch(/import\s*\{[^}]*\b(getDirectReports|getManager|isResponsibleFor|isInitialized)\b[^}]*\}\s*from '@\/lib\/org-graph'/);
    // people-under's cached answer about the graph keeps a failed read as "nobody recorded" for a minute: not read here.
    expect(src).not.toMatch(/orgGraphReady/);
  });

  it('leaves the pages nothing to do but ask the store', () => {
    for (const page of ['index.astro', '[id].astro']) {
      const p = readFileSync(resolve(here, '..', '..', 'pages', 'portal', 'employee', 'requirements', page), 'utf8');
      expect(p, page).not.toMatch(/from '@\/lib\/db'|drizzle-orm|sql`/);
      expect(p, page).toMatch(/requireEmployee\(user, /);
    }
  });
});

// src/lib/hr/partner-register.test.ts — the HR partner register's reads and writes (Directive XXIII
// slice J1), against a fake database that records each statement and answers by what it asks.
// Nothing here opens a connection; every id and name is synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string } | ((params: unknown[]) => any[]);

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[]; tx: boolean }[],
  routes: [] as { match: RegExp; answer: any }[],
  rolledBack: 0,
  committed: 0,
  deskOk: true,
  auditOk: true,
  audits: [] as any[],
  conversions: new Map<string, string>() as Map<string, string> | null,
}));

function answerFor(text: string, params: unknown[]): any[] {
  const hit = world.routes.find((x) => x.match.test(text));
  const answer = hit ? hit.answer : [];
  if (typeof answer === 'function') return answer(params);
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
// The HR desk's own gate is tested in src/lib/workforce/hr-desk.test.ts; here it answers as told.
vi.mock('@/lib/workforce/hr-desk', () => ({
  requireHrDesk: async (user: any) => (world.deskOk && user?.id
    ? { ok: true, workspace: { fullName: 'Desk Holder' }, decidesLeave: true, title: null, reason: null, redirect: null }
    : { ok: false, workspace: null, decidesLeave: false, title: 'The HR desk is for the people team', reason: 'Refused by the desk gate.', redirect: null }),
}));

import {
  readStanding, readHistory, readScopeOptions, nameScopes, readPartnerCandidates, readCoverage, readWorkload,
  readPersonOption, partnersForPerson, assignPartner, endPartnerAssignment, withdrawPartnerAssignment,
  NOT_SET_UP, STANDING_LIMIT, PERSON_ROW_LIMIT, type StandingAssignment,
} from './partner-register';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ACTOR = U(1);
const PERSON = U(2);
const P1 = U(101);
const P2 = U(102);
const TEAM = U(201);
const PARENT = U(202);
const TODAY = '2027-03-15';
const user = { id: ACTOR, role: 'hr_staff', isActive: true };
const REASON = 'Moving to the recruitment team from Monday';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
const ran = (re: RegExp) => world.queries.filter((q) => re.test(q.text));
const MISSING_REGISTER = { code: '42P01', message: 'relation "hr_partner_assignments" does not exist' };

/** One assignment row as the readers select it, partner usable unless told otherwise. */
function aRow(over: Record<string, unknown> = {}) {
  return {
    id: U(9001), scope_type: 'department', scope_id: 'engineering', role: 'primary', partner_employee_id: P1,
    coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active', note: null,
    created_by_name: 'Desk Holder', created_on: '2027-01-01',
    partner_found: true, partner_name: 'Partner One', partner_designation: 'HR Partner', partner_active: true,
    partner_status: 'active', partner_user_id: U(501), partner_role: 'hr_staff', partner_account_active: true,
    ...over,
  };
}

/** The partner record partnerNow() reads: open, not an internship, sign-in on, holding the HR desk. */
function partnerRecord(over: Record<string, unknown> = {}) {
  return {
    id: P1, full_name: 'Partner One', designation: 'HR Partner', is_active: true, employment_status: 'active',
    employment_type: 'full-time', classification: null, classification_reviewed_at: null, seniority: 'associate',
    user_id: U(501), role: 'hr_staff', account_active: true, ...over,
  };
}

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.rolledBack = 0;
  world.committed = 0;
  world.deskOk = true;
  world.auditOk = true;
  world.audits = [];
  world.conversions = new Map();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

describe('readStanding', () => {
  it('says the register is not set up, and nothing more, when its table is missing', async () => {
    route(/FROM hr_partner_assignments a/, MISSING_REGISTER);
    expect(await readStanding(TODAY)).toEqual({ ok: true, installed: false, rows: [], reason: null, capped: false });
  });

  it('a different missing table is a failure that says why, not "not set up"', async () => {
    route(/FROM hr_partner_assignments a/, { code: '42P01', message: 'relation "users" does not exist' });
    const r = await readStanding(TODAY);
    expect(r).toMatchObject({ ok: false, installed: true, rows: [], reason: 'relation "users" does not exist' });
  });

  it('reads rows in force today or to come, and words each partner\'s standing', async () => {
    route(/FROM hr_partner_assignments a/, [
      aRow(),
      aRow({ id: U(9002), role: 'secondary', partner_employee_id: P2, partner_role: 'applicant', partner_name: 'Partner Two' }),
      aRow({ id: U(9003), role: 'escalation', partner_active: false }),
      aRow({ id: U(9004), role: 'escalation', partner_found: false, partner_name: null, partner_user_id: null, partner_role: null }),
      aRow({ id: U(9005), role: 'secondary', partner_account_active: false }),
      aRow({ id: U(9006), role: 'secondary', partner_user_id: null, partner_role: null }),
      aRow({ id: U(9007), scope_id: 'Sales', partner_employee_id: P2.toUpperCase() }),
    ]);
    const r = await readStanding(TODAY);
    expect(r.ok).toBe(true);
    expect(r.rows.map((x) => x.partnerStanding)).toEqual(['usable', 'not-on-desk', 'record-closed', 'no-record', 'account-off', 'no-account', 'usable']);
    expect(r.rows[0]).toMatchObject({
      id: U(9001), scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared',
      effectiveFrom: '2027-01-01', effectiveUntil: null, status: 'active', partnerName: 'Partner One', partnerDesignation: 'HR Partner',
      createdByName: 'Desk Holder', createdOn: '2027-01-01', scopeName: null,
    });
    expect(r.rows[3].partnerName).toBe('A removed record');
    expect(r.rows[6]).toMatchObject({ scopeId: 'sales', partnerEmployeeId: P2 });
    const q = ran(/FROM hr_partner_assignments a/)[0];
    expect(q.text).toContain("WHERE a.status = 'active' AND (a.effective_until IS NULL OR a.effective_until >= $1::date)");
    expect(q.params).toEqual([TODAY, STANDING_LIMIT + 1]);
    // Names, titles and standing: never an email address.
    expect(q.text).not.toMatch(/email/i);
  });

  it('leaves out a row in a vocabulary it does not know, rather than reading it as something else', async () => {
    route(/FROM hr_partner_assignments a/, [
      aRow({ role: 'owner' }), aRow({ scope_type: 'company' }), aRow({ partner_employee_id: 'nobody' }), aRow({ status: 'pending' }), aRow(),
    ]);
    expect((await readStanding(TODAY)).rows).toHaveLength(1);
  });

  it('says when there are more rows than the list holds', async () => {
    route(/FROM hr_partner_assignments a/, Array.from({ length: STANDING_LIMIT + 1 }, (_, k) => aRow({ id: U(20000 + k) })));
    const r = await readStanding(TODAY);
    expect(r.capped).toBe(true);
    expect(r.rows).toHaveLength(STANDING_LIMIT);
  });

  it('a read that fails says why, with the reason from the cause', async () => {
    route(/FROM hr_partner_assignments a/, { code: '57014', message: 'canceling statement due to statement timeout' });
    expect(await readStanding(TODAY)).toMatchObject({ ok: false, installed: true, reason: 'canceling statement due to statement timeout' });
  });
});

describe('readHistory', () => {
  it('reads ended and withdrawn rows newest first, with who and why', async () => {
    route(/FROM hr_partner_assignments a/, [aRow({ status: 'revoked', revoked_by_name: 'Desk Holder', revoke_reason: 'Named for the wrong department', revoked_on: '2027-02-01' })]);
    const r = await readHistory(TODAY);
    expect(r.rows[0]).toMatchObject({ status: 'revoked', revokedByName: 'Desk Holder', revokeReason: 'Named for the wrong department', revokedOn: '2027-02-01' });
    const q = ran(/FROM hr_partner_assignments a/)[0];
    expect(q.text).toContain("WHERE a.status = 'revoked' OR a.effective_until < $1::date");
    expect(q.params).toEqual([TODAY, 51]);
  });

  it('not set up is not a failure', async () => {
    route(/FROM hr_partner_assignments a/, MISSING_REGISTER);
    expect((await readHistory(TODAY)).installed).toBe(false);
  });

  it('keeps the limit between one and two hundred', async () => {
    await readHistory(TODAY, 100000);
    await readHistory(TODAY, -4);
    expect(ran(/FROM hr_partner_assignments a/).map((q) => q.params[1])).toEqual([201, 2]);
  });
});

describe('readScopeOptions and nameScopes', () => {
  it('reads departments and active teams first; a missing team table is "not set up", not a failure', async () => {
    route(/FROM departments ORDER BY name/, [{ id: 'Engineering', name: 'Engineering' }]);
    route(/FROM org_teams ORDER BY is_active DESC/, { code: '42P01', message: 'relation "org_teams" does not exist' });
    const o = await readScopeOptions();
    expect(o.departments.rows).toEqual([{ id: 'engineering', name: 'Engineering' }]);
    expect(o.teams).toEqual({ ok: true, installed: false, rows: [], reason: null, capped: false });
  });

  it('a department read that fails says why, and teams are still read', async () => {
    route(/FROM departments ORDER BY name/, { code: '08006', message: 'connection failure' });
    route(/FROM org_teams ORDER BY is_active DESC/, [{ id: TEAM.toUpperCase(), name: 'Platform', parent_team_id: PARENT, department_id: 'engineering', is_active: true }]);
    const o = await readScopeOptions();
    expect(o.departments).toMatchObject({ ok: false, reason: 'connection failure' });
    expect(o.teams.rows).toEqual([{ id: TEAM, name: 'Platform', parentTeamId: PARENT, departmentId: 'engineering', isActive: true }]);
  });

  it('names each row\'s scope, people in one read, and says when that read fails', async () => {
    const rows = [
      { scopeType: 'department', scopeId: 'engineering', scopeName: null },
      { scopeType: 'team', scopeId: TEAM, scopeName: null },
      { scopeType: 'person', scopeId: PERSON, scopeName: null },
      { scopeType: 'person', scopeId: PERSON, scopeName: null },
    ] as unknown as StandingAssignment[];
    const options = {
      departments: { ok: true, installed: true, rows: [{ id: 'engineering', name: 'Engineering' }], reason: null, capped: false },
      teams: { ok: true, installed: true, rows: [{ id: TEAM, name: 'Platform', parentTeamId: null, departmentId: null, isActive: true }], reason: null, capped: false },
    };
    route(/SELECT id::text AS id, full_name FROM hr_employees WHERE id IN/, [{ id: PERSON, full_name: 'Person Two' }]);
    expect(await nameScopes(rows, options)).toEqual({ ok: true, reason: null });
    expect(rows.map((r) => r.scopeName)).toEqual(['Engineering', 'Platform', 'Person Two', 'Person Two']);
    expect(ran(/FROM hr_employees WHERE id IN/)[0].params).toEqual([PERSON]);

    world.routes = [];
    route(/FROM hr_employees WHERE id IN/, { code: '08006', message: 'connection failure' });
    expect(await nameScopes(rows, options)).toEqual({ ok: false, reason: 'connection failure' });
  });

  it('reads one person for naming, and nothing for an id that is not one', async () => {
    expect(await readPersonOption('not-an-id')).toEqual({ ok: true, person: null, reason: null });
    expect(world.queries).toHaveLength(0);
    route(/FROM hr_employees e LEFT JOIN departments d .* WHERE e.id = \$1::uuid/, [{ id: PERSON, full_name: 'Person Two', designation: null, is_active: false, department_name: 'Sales' }]);
    expect((await readPersonOption(PERSON.toUpperCase())).person).toEqual({ id: PERSON, fullName: 'Person Two', designation: null, departmentName: 'Sales', isActive: false });
  });
});

describe('readPartnerCandidates', () => {
  it('lists open records on the HR desk, leaving out internships and counting them', async () => {
    route(/SELECT e.id::text AS employee_id, e.full_name, e.designation, e.employment_type, d.name AS department_name, e.classification/, [
      { employee_id: P1, full_name: 'Partner One', designation: 'HR Partner', employment_type: 'full-time', department_name: 'People', classification: null, classification_reviewed_at: null, seniority: 'associate' },
      { employee_id: P2, full_name: 'Partner Two', designation: 'HR Intern', employment_type: 'Internship', department_name: 'People', classification: null, classification_reviewed_at: null, seniority: 'intern' },
    ]);
    const r = await readPartnerCandidates();
    expect(r.rows).toEqual([{ employeeId: P1, name: 'Partner One', designation: 'HR Partner', departmentName: 'People' }]);
    expect(r.excludedInterns).toBe(1);
    const q = world.queries[0];
    expect(q.text).toContain('AND u.is_active = true');
    expect(q.text).toMatch(/lower\(u.role::text\) IN \(/);
    // The roles are the compiled matrix's employee.manage holders, not a list kept here.
    expect(q.params).toEqual(expect.arrayContaining(['hr_staff', 'hr_lead', 'hr', 'super_admin']));
    expect(q.params).not.toContain('applicant');
  });

  it('an intern-level hire converted out of the internship is listed; one whose conversion cannot be read is not', async () => {
    const converted = { employee_id: P1, full_name: 'Partner One', designation: 'HR Associate', employment_type: 'full-time', department_name: 'People', classification: null, classification_reviewed_at: null, seniority: 'intern' };
    route(/e.classification, e.classification_reviewed_at, ro.level AS seniority/, [converted]);
    world.conversions = new Map([[P1, 'full-time']]);
    expect((await readPartnerCandidates()).rows.map((r) => r.employeeId)).toEqual([P1]);
    world.conversions = null;
    const r = await readPartnerCandidates();
    expect(r.rows).toEqual([]);
    expect(r.excludedInterns).toBe(1);
  });

  it('reads the narrower columns when the classification columns are not there', async () => {
    route(/e.classification/, { code: '42703', message: 'column e.classification does not exist' });
    route(/SELECT e.id::text AS employee_id/, [{ employee_id: P1, full_name: 'Partner One', designation: 'HR Partner', employment_type: 'full-time', department_name: null }]);
    const r = await readPartnerCandidates();
    expect(r.ok).toBe(true);
    expect(r.rows.map((x) => x.employeeId)).toEqual([P1]);
    expect(world.queries).toHaveLength(2);
  });

  it('a read that fails says why', async () => {
    route(/SELECT e.id::text AS employee_id/, { code: '08006', message: 'connection failure' });
    expect(await readPartnerCandidates()).toMatchObject({ ok: false, reason: 'connection failure', excludedInterns: 0 });
  });
});

describe('readCoverage', () => {
  const people = [
    { id: U(11), full_name: 'Alpha', designation: 'Engineer', department_id: 'engineering', department_name: 'Engineering' },
    { id: U(12), full_name: 'Beta', designation: null, department_id: 'sales', department_name: 'Sales' },
    { id: U(13), full_name: 'Gamma', designation: null, department_id: 'engineering', department_name: 'Engineering' },
  ];
  const standing = (over: Partial<StandingAssignment>[]): StandingAssignment[] => over.map((o, k) => ({
    id: U(9100 + k), scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared',
    effectiveFrom: '2027-01-01', effectiveUntil: null, status: 'active', note: null, createdByName: null, createdOn: null,
    partnerName: 'Partner One', partnerDesignation: null, partnerStanding: 'usable', scopeName: null, ...o,
  } as StandingAssignment));

  it('counts who has a primary partner and lists who has none, with what they do have', async () => {
    route(/FROM hr_employees e LEFT JOIN departments d .* WHERE e.is_active = true/, people);
    const rows = standing([{}, { scopeId: 'sales', role: 'secondary', partnerEmployeeId: P2, partnerName: 'Partner Two' }]);
    const c = await readCoverage(TODAY, rows, [], true);
    expect(c).toMatchObject({ ok: true, people: 3, withPrimary: 2, peopleCapped: false, teamsUnread: false });
    expect(c.withoutPrimary).toEqual([{ id: U(12), fullName: 'Beta', designation: null, departmentName: 'Sales', partial: 'Secondary: Partner Two' }]);
    expect(c.byPartner.get(P1)).toEqual({ primary: 2, secondary: 0, escalation: 0 });
    // No team has a partner, so who is in which team was not read.
    expect(ran(/org_employee_assignments/)).toHaveLength(0);
  });

  it('reads postings when a team has a partner, and applies the team\'s partner', async () => {
    route(/FROM hr_employees e LEFT JOIN departments d .* WHERE e.is_active = true/, people);
    route(/FROM org_employee_assignments WHERE is_primary = TRUE/, [{ employee_id: U(12), team_id: TEAM }]);
    const rows = standing([{ scopeType: 'team', scopeId: TEAM, partnerEmployeeId: P2, partnerName: 'Partner Two' }]);
    const c = await readCoverage(TODAY, rows, [{ id: TEAM, name: 'Platform', parentTeamId: null, departmentId: 'sales', isActive: true }], true);
    expect(c.withPrimary).toBe(1);
    expect(c.byPartner.get(P2)).toEqual({ primary: 1, secondary: 0, escalation: 0 });
  });

  it('says team partners were not applied when teams cannot be read, and does not read postings blind', async () => {
    route(/FROM hr_employees e LEFT JOIN departments d .* WHERE e.is_active = true/, people);
    const rows = standing([{ scopeType: 'team', scopeId: TEAM }]);
    expect((await readCoverage(TODAY, rows, [], false)).teamsUnread).toBe(true);
    expect(ran(/org_employee_assignments/)).toHaveLength(0);
    route(/org_employee_assignments/, { code: '42P01', message: 'relation "org_employee_assignments" does not exist' });
    expect((await readCoverage(TODAY, rows, [], true)).teamsUnread).toBe(true);
  });

  it('a partner who cannot act as one covers nobody', async () => {
    route(/FROM hr_employees e LEFT JOIN departments d .* WHERE e.is_active = true/, people);
    const c = await readCoverage(TODAY, standing([{ partnerStanding: 'not-on-desk' }]), [], true);
    expect(c.withPrimary).toBe(0);
  });

  it('a people read that fails says why instead of counting nobody', async () => {
    route(/WHERE e.is_active = true/, { code: '08006', message: 'connection failure' });
    expect(await readCoverage(TODAY, [], [], true)).toMatchObject({ ok: false, reason: 'connection failure', people: 0 });
  });
});

describe('readWorkload', () => {
  it('reads nothing for nobody', async () => {
    const w = await readWorkload(['not-an-id']);
    expect(world.queries).toHaveLength(0);
    expect(w.tickets.ok && w.onboarding.ok).toBe(true);
  });

  it('counts open HR tickets and onboarding steps not done, per partner', async () => {
    route(/FROM helpdesk_tickets/, [{ id: P1, n: 3 }]);
    route(/FROM hr_onboarding_journey_items/, [{ id: P1.toUpperCase(), n: 2 }, { id: P2, n: 1 }]);
    const w = await readWorkload([P1, P2, P1.toUpperCase()]);
    expect(w.tickets.counts.get(P1)).toBe(3);
    expect(w.onboarding.counts.get(P1)).toBe(2);
    expect(w.onboarding.counts.get(P2)).toBe(1);
    const t = ran(/FROM helpdesk_tickets/)[0];
    expect(t.text).toContain("WHERE category = 'hr' AND status IN ('assigned', 'in_progress')");
    expect(t.params).toEqual([P1, P2]);
    expect(ran(/FROM hr_onboarding_journey_items/)[0].text).toContain("WHERE state IN ('pending', 'blocked')");
  });

  it('a missing table is "not set up"; a failed read says why; neither is a zero', async () => {
    route(/FROM helpdesk_tickets/, { code: '42P01', message: 'relation "helpdesk_tickets" does not exist' });
    route(/FROM hr_onboarding_journey_items/, { code: '08006', message: 'connection failure' });
    const w = await readWorkload([P1]);
    expect(w.tickets).toMatchObject({ ok: true, installed: false });
    expect(w.onboarding).toMatchObject({ ok: false, installed: true, reason: 'connection failure' });
  });
});

describe('partnersForPerson', () => {
  const PERSON_READ = /SELECT e.id::text AS id, e.department_id::text AS department_id, d.name AS department_name FROM hr_employees e/;
  const ASSIGNMENTS = /FROM hr_partner_assignments a .* a.effective_from <= \$1::date/;

  it('an id that is not one, or a record that is not there, is "no record"', async () => {
    expect(await partnersForPerson('nobody', TODAY)).toEqual({ state: 'no-record' });
    expect(world.queries).toHaveLength(0);
    route(PERSON_READ, []);
    expect(await partnersForPerson(PERSON, TODAY)).toEqual({ state: 'no-record' });
  });

  it('a register that is not set up says so, and a failed read says it failed', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, MISSING_REGISTER);
    expect(await partnersForPerson(PERSON, TODAY)).toEqual({ state: 'not-installed' });
    world.routes = [];
    route(PERSON_READ, { code: '08006', message: 'connection failure' });
    expect(await partnersForPerson(PERSON, TODAY)).toEqual({ state: 'failed', reason: 'connection failure' });
  });

  it('finds their department\'s partner, reading only rows that could apply to them', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'Engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, [aRow(), aRow({ id: U(9002), role: 'escalation', partner_employee_id: P2, partner_name: 'Partner Two', effective_until: '2027-06-30' })]);
    const r = await partnersForPerson(PERSON, TODAY, { forSelf: true });
    expect(r).toEqual({
      state: 'ok',
      primary: { role: 'primary', name: 'Partner One', designation: 'HR Partner', coverage: 'shared', basis: 'For your department, Engineering', scopeType: 'department', from: '2027-01-01', until: null },
      secondary: null,
      escalation: { role: 'escalation', name: 'Partner Two', designation: 'HR Partner', coverage: 'shared', basis: 'For your department, Engineering', scopeType: 'department', from: '2027-01-01', until: '2027-06-30' },
      teamsUnread: false,
    });
    const q = ran(ASSIGNMENTS)[0];
    expect(q.text).toContain("((a.scope_type = 'person' AND a.scope_id = $3) OR a.scope_type = 'team' OR (a.scope_type = 'department' AND a.scope_id = $4))");
    expect(q.params).toEqual([TODAY, TODAY, PERSON, 'engineering', PERSON_ROW_LIMIT + 1]);
    // No team row, so their team was not read.
    expect(ran(/org_employee_assignments|org_teams/)).toHaveLength(0);
  });

  it('walks their team and its parents when a team has a partner, and words it for the HR desk', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, [aRow(), aRow({ id: U(9003), scope_type: 'team', scope_id: PARENT, partner_employee_id: P2, partner_name: 'Partner Two' })]);
    route(/FROM org_employee_assignments WHERE employee_id = \$1::uuid/, [{ team_id: TEAM }]);
    route(/FROM org_teams WHERE id = \$1::uuid/, (params) => (params[0] === TEAM
      ? [{ id: TEAM, name: 'Platform', parent_team_id: PARENT, department_id: 'engineering' }]
      : [{ id: PARENT, name: 'Core', parent_team_id: null, department_id: 'engineering' }]));
    const r: any = await partnersForPerson(PERSON, TODAY, { forSelf: false });
    expect(r.primary).toMatchObject({ name: 'Partner Two', scopeType: 'team', basis: 'For the Core team, which their team is part of' });
    expect(ran(/FROM org_teams WHERE id/).map((q) => q.params[0])).toEqual([TEAM, PARENT]);
  });

  it('when their team cannot be read, says a team\'s partner may be missing, and still answers from the department', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, [aRow(), aRow({ id: U(9003), scope_type: 'team', scope_id: TEAM, partner_employee_id: P2 })]);
    route(/FROM org_employee_assignments/, { code: '42P01', message: 'relation "org_employee_assignments" does not exist' });
    const r: any = await partnersForPerson(PERSON, TODAY);
    expect(r.state).toBe('ok');
    expect(r.teamsUnread).toBe(true);
    expect(r.primary.name).toBe('Partner One');
  });

  it('passes over a partner who can no longer act as one, and themself', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, [
      // A partner's standing comes from their own record, so every row naming them carries the same one.
      aRow({ scope_type: 'person', scope_id: PERSON, partner_employee_id: P2, partner_role: 'applicant', partner_name: 'Off The Desk' }),
      aRow({ id: U(9002), role: 'secondary', partner_employee_id: PERSON, partner_name: 'Themself' }),
      aRow({ id: U(9003) }),
    ]);
    const r: any = await partnersForPerson(PERSON, TODAY);
    expect(r.primary).toMatchObject({ name: 'Partner One', scopeType: 'department' });
    expect(r.secondary).toBeNull();
  });

  it('with no department, reads every department row and takes their team\'s department', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: null, department_name: null }]);
    route(ASSIGNMENTS, [aRow({ scope_id: 'platform-dept' })]);
    route(/FROM org_employee_assignments WHERE employee_id/, [{ team_id: TEAM }]);
    route(/FROM org_teams WHERE id/, [{ id: TEAM, name: 'Platform', parent_team_id: null, department_id: 'platform-dept' }]);
    const r: any = await partnersForPerson(PERSON, TODAY);
    expect(r.primary).toMatchObject({ basis: 'For your department', scopeType: 'department' });
    expect(ran(ASSIGNMENTS)[0].text).toContain("(a.scope_type = 'department' AND TRUE)");
  });

  it('says it failed, rather than guessing, when more rows are in force than one read takes', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, Array.from({ length: PERSON_ROW_LIMIT + 1 }, (_, k) => aRow({ id: U(30000 + k), scope_type: 'team', scope_id: U(40000 + k) })));
    expect((await partnersForPerson(PERSON, TODAY)).state).toBe('failed');
  });

  it('installed with nobody named answers ok with no partner, which the card words as "none named"', async () => {
    route(PERSON_READ, [{ id: PERSON, department_id: 'engineering', department_name: 'Engineering' }]);
    route(ASSIGNMENTS, []);
    expect(await partnersForPerson(PERSON, TODAY)).toEqual({ state: 'ok', primary: null, secondary: null, escalation: null, teamsUnread: false });
  });
});

// ---------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------

const assignInput = (over: Record<string, unknown> = {}) => ({
  scope: 'department:engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared', effectiveFrom: TODAY, note: 'Covers the whole department', ...over,
});

/** A world in which naming P1 primary for engineering from TODAY passes every check. */
function assignableWorld(existing: any[] = []) {
  route(/FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, [partnerRecord()]);
  route(/SELECT name FROM departments WHERE lower\(id::text\) = \$1/, [{ name: 'Engineering' }]);
  route(/FOR UPDATE$/, existing);
  route(/^UPDATE hr_partner_assignments/, [{ id: 'updated' }]);
  route(/^INSERT INTO hr_partner_assignments/, [{ id: U(9999) }]);
}

describe('assignPartner', () => {
  it('runs the HR desk gate first, and reads nothing when it refuses', async () => {
    world.deskOk = false;
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r).toEqual({ ok: false, error: 'Refused by the desk gate.', id: null, ended: 0, withdrawn: 0, audited: false });
    expect(world.queries).toHaveLength(0);
    expect(world.audits).toHaveLength(0);
  });

  it('refuses a form with something missing before anything is read', async () => {
    const r = await assignPartner({ user, input: assignInput({ role: '', partnerEmployeeId: 'x' }), today: TODAY });
    expect(r.error).toBe('Choose the role: primary, secondary or escalation. Choose the HR partner.');
    expect(world.queries).toHaveLength(0);
  });

  it('names the partner: one transaction that locks the scope\'s rows and inserts, then one audit line', async () => {
    assignableWorld();
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r).toEqual({ ok: true, error: null, id: U(9999), ended: 0, withdrawn: 0, audited: true });
    expect(world.committed).toBe(1);
    const lock = ran(/FOR UPDATE$/)[0];
    expect(lock.tx).toBe(true);
    expect(lock.params).toEqual(['department', 'engineering']);
    const ins = ran(/^INSERT INTO hr_partner_assignments/)[0];
    expect(ins.tx).toBe(true);
    expect(ins.params).toEqual(['department', 'engineering', 'primary', P1, 'shared', TODAY, 'Covers the whole department', ACTOR, 'Desk Holder']);
    expect(world.audits).toHaveLength(1);
    const a = world.audits[0];
    expect(a).toMatchObject({ userId: ACTOR, action: 'hr_partner.assign', entity: 'hr_partner_assignment', entityId: U(9999) });
    expect(a.diff).toMatchObject({ scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared', effectiveFrom: TODAY, ended: [], withdrawn: [] });
    expect(a.diff.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('writes nothing but its own table: no routing edge, no ticket, no onboarding step', async () => {
    assignableWorld();
    await assignPartner({ user, input: assignInput(), today: TODAY });
    const writes = world.queries.filter((q) => /^(INSERT|UPDATE|DELETE)\b/i.test(q.text));
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w.text).toMatch(/^(INSERT INTO|UPDATE) hr_partner_assignments\b/);
    expect(world.queries.some((q) => /org_relationships|helpdesk_tickets|hr_onboarding_journey_items/.test(q.text))).toBe(false);
  });

  it('ends the row that started earlier and withdraws the one that had not started, in the same transaction', async () => {
    assignableWorld([
      { id: U(9001), scope_type: 'department', scope_id: 'engineering', role: 'primary', partner_employee_id: P2, coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active' },
      { id: U(9002), scope_type: 'department', scope_id: 'engineering', role: 'primary', partner_employee_id: P2, coverage: 'shared', effective_from: '2027-05-01', effective_until: null, status: 'active' },
      { id: U(9003), scope_type: 'department', scope_id: 'engineering', role: 'secondary', partner_employee_id: P2, coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active' },
    ]);
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r).toMatchObject({ ok: true, ended: 1, withdrawn: 1 });
    const close = ran(/^UPDATE hr_partner_assignments SET effective_until/);
    expect(close).toHaveLength(1);
    expect(close[0].params).toEqual(['2027-03-14', ACTOR, 'Desk Holder', 'Replaced by Partner One from 15 Mar 2027.', U(9001)]);
    const withdraw = ran(/^UPDATE hr_partner_assignments SET status = 'revoked'/);
    expect(withdraw).toHaveLength(1);
    expect(withdraw[0].params).toEqual([ACTOR, 'Desk Holder', 'Replaced by Partner One from 15 Mar 2027, before it took effect.', U(9002)]);
    expect([...close, ...withdraw].every((q) => q.tx)).toBe(true);
    expect(world.audits[0].diff).toMatchObject({ ended: [U(9001)], withdrawn: [U(9002)] });
  });

  it('refuses the same person twice in a scope, rolls back, and writes nothing', async () => {
    assignableWorld([
      { id: U(9003), scope_type: 'department', scope_id: 'engineering', role: 'escalation', partner_employee_id: P1, coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active' },
    ]);
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.error).toBe('Partner One is the escalation contact for the Engineering department. One person holds one role for a scope: end that first, or choose somebody else. Nothing was changed.');
    expect(world.rolledBack).toBe(1);
    expect(ran(/^(INSERT|UPDATE)/)).toHaveLength(0);
    expect(world.audits).toHaveLength(0);
  });

  it('refuses a partner who is not on the HR desk, is closed, or is an internship, from a fresh read', async () => {
    assignableWorld();
    world.routes[0] = { match: /FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, answer: [partnerRecord({ role: 'applicant' })] };
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error)
      .toBe('Partner One no longer holds the HR desk. Only somebody on the HR desk can be named an HR partner. Nothing was saved.');
    world.routes[0] = { match: /FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, answer: [partnerRecord({ is_active: false })] };
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error).toMatch(/^Partner One's employee record is closed\./);
    world.routes[0] = { match: /FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, answer: [partnerRecord({ designation: 'HR Intern', employment_type: 'Internship' })] };
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error)
      .toBe('Partner One\'s record is an internship. An HR partner is somebody on the HR team, not an internship. Nothing was saved.');
    world.routes[0] = { match: /FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, answer: [] };
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error).toMatch(/no longer has an employee record/);
    expect(ran(/FOR UPDATE|^INSERT|^UPDATE/)).toHaveLength(0);
  });

  it('an intern-level hire is refused unless a conversion out of the internship was read', async () => {
    assignableWorld();
    world.routes[0] = { match: /FROM hr_employees e LEFT JOIN users u ON u.id = e.user_id/, answer: [partnerRecord({ seniority: 'intern', designation: 'HR Associate' })] };
    world.conversions = null;
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error).toMatch(/is an internship/);
    world.conversions = new Map([[P1, 'full-time']]);
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).ok).toBe(true);
  });

  it('falls back to the narrower partner read when the classification columns are not there', async () => {
    assignableWorld();
    world.routes.unshift({ match: /e.classification, e.classification_reviewed_at/, answer: { code: '42703', message: 'column e.classification does not exist' } });
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).ok).toBe(true);
  });

  it('a partner read that does not answer refuses, and says so', async () => {
    route(/FROM hr_employees e LEFT JOIN users u/, { code: '08006', message: 'connection failure' });
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error)
      .toBe('The partner\'s record could not be checked just now, so nothing was saved. Try again in a moment.');
  });

  it('refuses a scope that is not there or cannot have a partner', async () => {
    assignableWorld();
    world.routes[1] = { match: /SELECT name FROM departments/, answer: [] };
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error).toBe('That department could not be found. Nothing was saved.');

    route(/SELECT name, is_active FROM org_teams WHERE id/, [{ name: 'Platform', is_active: false }]);
    expect((await assignPartner({ user, input: assignInput({ scope: 'team:' + TEAM }), today: TODAY })).error).toBe('That team is no longer active. Nothing was saved.');

    world.routes = world.routes.filter((x) => !/org_teams/.test(String(x.match)));
    route(/SELECT name, is_active FROM org_teams WHERE id/, { code: '42P01', message: 'relation "org_teams" does not exist' });
    expect((await assignPartner({ user, input: assignInput({ scope: 'team:' + TEAM }), today: TODAY })).error)
      .toBe('Teams are not set up on this database, so a partner cannot be named for one. Name one for the department instead.');

    route(/SELECT full_name, is_active FROM hr_employees WHERE id/, [{ full_name: 'Person Two', is_active: false }]);
    expect((await assignPartner({ user, input: assignInput({ scope: 'person:' + PERSON }), today: TODAY })).error)
      .toBe('Person Two\'s record is closed, so no partner is named for them. Nothing was saved.');
    expect(ran(/FOR UPDATE|^INSERT|^UPDATE/)).toHaveLength(0);
  });

  it('the department is matched as text, never cast to a uuid', async () => {
    assignableWorld();
    await assignPartner({ user, input: assignInput({ scope: 'department:People-Ops' }), today: TODAY });
    const q = ran(/SELECT name FROM departments/)[0];
    expect(q.text).toContain('WHERE lower(id::text) = $1');
    expect(q.params).toEqual(['people-ops']);
  });

  it('two people naming a partner at once: the second is refused in words and nothing of it is kept', async () => {
    assignableWorld();
    world.routes.unshift({ match: /^INSERT INTO hr_partner_assignments/, answer: { code: '23505', message: 'duplicate key value violates unique constraint "hr_partner_one_open_uq"' } });
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r.error).toBe('Somebody changed the partner for this at the same moment, so nothing was saved. Reload the page and try again.');
    expect(world.rolledBack).toBe(1);
    expect(world.audits).toHaveLength(0);
  });

  it('a row that changed between the lock and the update loses, and nothing is inserted', async () => {
    assignableWorld([
      { id: U(9001), scope_type: 'department', scope_id: 'engineering', role: 'primary', partner_employee_id: P2, coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active' },
    ]);
    world.routes.unshift({ match: /^UPDATE hr_partner_assignments/, answer: [] });
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r.error).toBe('That assignment changed while you were looking at it, so nothing was saved. Reload the page and try again.');
    expect(ran(/^INSERT/)).toHaveLength(0);
    expect(world.rolledBack).toBe(1);
  });

  it('a register that is not set up says how to set it up', async () => {
    assignableWorld();
    world.routes.unshift({ match: /FOR UPDATE$/, answer: MISSING_REGISTER });
    expect((await assignPartner({ user, input: assignInput(), today: TODAY })).error).toBe(NOT_SET_UP);
  });

  it('any other failure is said in words, and nothing is kept', async () => {
    assignableWorld();
    world.routes.unshift({ match: /^INSERT INTO hr_partner_assignments/, answer: { code: '08006', message: 'connection failure' } });
    const r = await assignPartner({ user, input: assignInput(), today: TODAY });
    expect(r.error).toBe('The partner could not be saved just now, so nothing was changed. Try again in a moment.');
    expect(world.rolledBack).toBe(1);
  });

  it('an audit line that could not be written is reported, and the change stands', async () => {
    assignableWorld();
    world.auditOk = false;
    expect(await assignPartner({ user, input: assignInput(), today: TODAY })).toMatchObject({ ok: true, audited: false });
    expect(world.committed).toBe(1);
  });
});

describe('endPartnerAssignment and withdrawPartnerAssignment', () => {
  const ONE = /FROM hr_partner_assignments WHERE id = \$1::uuid LIMIT 1/;
  const standingRow = { id: U(9001), scope_type: 'department', scope_id: 'engineering', role: 'primary', partner_employee_id: P1, coverage: 'shared', effective_from: '2027-01-01', effective_until: null, status: 'active' };

  it('run the HR desk gate first, and read nothing when it refuses', async () => {
    world.deskOk = false;
    expect((await endPartnerAssignment({ user, id: U(9001), lastDay: TODAY, reason: REASON, today: TODAY })).error).toBe('Refused by the desk gate.');
    expect((await withdrawPartnerAssignment({ user, id: U(9001), reason: REASON })).error).toBe('Refused by the desk gate.');
    expect(world.queries).toHaveLength(0);
  });

  it('refuse an id that is not one, without reading', async () => {
    expect((await endPartnerAssignment({ user, id: 'x', lastDay: TODAY, reason: REASON, today: TODAY })).error).toBe('That assignment could not be identified. Nothing was changed.');
    expect((await withdrawPartnerAssignment({ user, id: null, reason: REASON })).error).toBe('That assignment could not be identified. Nothing was changed.');
    expect(world.queries).toHaveLength(0);
  });

  it('ends a standing row on a day it covers, restating every check in the update, then audits', async () => {
    route(ONE, [standingRow]);
    route(/^UPDATE hr_partner_assignments SET effective_until/, [{ id: U(9001) }]);
    const r = await endPartnerAssignment({ user, id: U(9001).toUpperCase(), lastDay: TODAY, reason: REASON, today: TODAY });
    expect(r).toEqual({ ok: true, error: null, id: U(9001), ended: 1, withdrawn: 0, audited: true });
    const u = ran(/^UPDATE/)[0];
    expect(u.text).toContain("WHERE id = $5::uuid AND status = 'active' AND effective_from <= $6::date AND (effective_until IS NULL OR effective_until > $7::date)");
    expect(u.params).toEqual([TODAY, ACTOR, 'Desk Holder', REASON, U(9001), TODAY, TODAY]);
    expect(world.audits[0]).toMatchObject({ action: 'hr_partner.end', entityId: U(9001), diff: { lastDay: TODAY, reason: REASON, role: 'primary', scopeType: 'department', scopeId: 'engineering' } });
  });

  it('refuses an end that breaks a rule, without writing', async () => {
    route(ONE, [standingRow]);
    expect((await endPartnerAssignment({ user, id: U(9001), lastDay: '2026-12-31', reason: REASON, today: TODAY })).error).toMatch(/cannot end before then/);
    expect((await endPartnerAssignment({ user, id: U(9001), lastDay: TODAY, reason: 'short', today: TODAY })).error).toBe('Say why it ends, in a sentence (at least 15 characters).');
    expect(ran(/^UPDATE/)).toHaveLength(0);
  });

  it('a row not found, a register not set up, and a row that changed meanwhile are each said', async () => {
    route(ONE, []);
    expect((await endPartnerAssignment({ user, id: U(9001), lastDay: TODAY, reason: REASON, today: TODAY })).error).toBe('That assignment could not be found. Nothing was changed.');
    world.routes = [];
    route(ONE, MISSING_REGISTER);
    expect((await withdrawPartnerAssignment({ user, id: U(9001), reason: REASON })).error).toBe(NOT_SET_UP);
    world.routes = [];
    route(ONE, [standingRow]);
    route(/^UPDATE/, []);
    expect((await endPartnerAssignment({ user, id: U(9001), lastDay: TODAY, reason: REASON, today: TODAY })).error).toBe('That assignment changed while you were looking at it, so nothing was saved. Reload the page and try again.');
    expect((await withdrawPartnerAssignment({ user, id: U(9001), reason: REASON })).error).toBe('That assignment changed while you were looking at it, so nothing was saved. Reload the page and try again.');
    expect(world.audits).toHaveLength(0);
  });

  it('withdraws a row entered in error, keeping it with the reason, then audits', async () => {
    route(ONE, [standingRow]);
    route(/^UPDATE hr_partner_assignments SET status = 'revoked'/, [{ id: U(9001) }]);
    world.auditOk = false;
    const r = await withdrawPartnerAssignment({ user, id: U(9001), reason: 'Named for the wrong department' });
    expect(r).toEqual({ ok: true, error: null, id: U(9001), ended: 0, withdrawn: 1, audited: false });
    const u = ran(/^UPDATE/)[0];
    expect(u.text).toContain("WHERE id = $4::uuid AND status = 'active'");
    expect(u.text).not.toMatch(/DELETE/);
    expect(world.audits[0]).toMatchObject({ action: 'hr_partner.withdraw', diff: { reason: 'Named for the wrong department' } });
  });

  it('refuses to withdraw one already withdrawn', async () => {
    route(ONE, [{ ...standingRow, status: 'revoked' }]);
    expect((await withdrawPartnerAssignment({ user, id: U(9001), reason: REASON })).error).toBe('That assignment was withdrawn already. Nothing was changed.');
  });
});

// ---------------------------------------------------------------------------------------------
// Information, not access (AD-7), read from the source
// ---------------------------------------------------------------------------------------------

describe('the register routes nothing and opens nothing', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, '..', '..', '..');
  const code = (rel: string): string => readFileSync(resolve(repoRoot, rel), 'utf8')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  const FILES = ['src/lib/hr/partner-register.ts', 'src/lib/hr/partner-rule.ts', 'src/lib/hr/partner-schema.ts', 'src/pages/portal/hr/partners.astro'];

  it('writes hr_partner_assignments and nothing else', () => {
    for (const f of FILES) {
      for (const m of code(f).matchAll(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(\w+)/g)) expect(m[1], f).toBe('hr_partner_assignments');
    }
  });

  it('names no organisation-graph edge and no routing table in any statement', () => {
    for (const f of FILES) {
      expect(code(f), f).not.toMatch(/org_relationships|helpdesk\.hr|approval_owner|ensureOrgGraph|writeRelationship/);
    }
  });

  it('every write runs the HR desk gate as its first statement', () => {
    const src = code('src/lib/hr/partner-register.ts');
    for (const fn of ['assignPartner', 'endPartnerAssignment', 'withdrawPartnerAssignment']) {
      const body = src.slice(src.indexOf('export async function ' + fn));
      const firstLine = body.split('\n')[1].trim();
      expect(firstLine, fn).toBe("const gate = await requireHrDesk(args.user, '/portal/hr/partners');");
    }
  });
});

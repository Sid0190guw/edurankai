// The Operations desk, against a fake database that records each statement and answers by what the
// statement asks. Nothing here opens a connection, and the console's writer is replaced by a recorder:
// what reaches it, and what never does, is the whole question.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { PgDialect } from 'drizzle-orm/pg-core';

type Failure = { code: string; message: string };
type Answer = any[] | Failure | ((params: unknown[]) => any[] | Failure);

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  routes: [] as { match: RegExp; answer: any }[],
  graphReady: true,
  employee: null as any,
  employeeThrows: false,
  employeeCalls: 0,
  writes: [] as { fn: 'head' | 'line'; input: any }[],
  writerResult: null as any,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      const hit = world.routes.find((x) => x.match.test(text));
      let answer = hit ? hit.answer : [];
      if (typeof answer === 'function') answer = answer(r.params);
      if (!Array.isArray(answer)) {
        const err: any = new Error('Failed query: ' + text);
        err.cause = { code: answer.code, message: answer.message };
        throw err;
      }
      return answer;
    },
  },
}));

// The reader's own record is the workspace gate's answer, tested in its own file; here it answers as told.
vi.mock('@/lib/auth/workspace-access', () => ({
  requireEmployee: async () => {
    world.employeeCalls += 1;
    if (world.employeeThrows) throw new Error('lookup exploded');
    return world.employee;
  },
}));

vi.mock('@/lib/workforce/people-under', () => ({
  orgGraphReady: async () => world.graphReady,
}));

vi.mock('@/lib/org-assignment', () => ({
  setDepartmentHead: async (input: any) => {
    world.writes.push({ fn: 'head', input });
    return world.writerResult ?? { ok: true, edgeWritten: true, headEmployeeId: input.headEmployeeId, headName: '' };
  },
  setReportingLine: async (input: any) => {
    world.writes.push({ fn: 'line', input });
    return world.writerResult ?? {
      ok: true, edgeWritten: true, edgeId: 'edge-1', columnWritten: true,
      managerEmployeeId: input.managerEmployeeId, managerUserId: null, managerName: '',
    };
  },
}));

import {
  requireOrgDesk, assignHead, assignLine, readOrgPeople, readDepartmentHeads, readOrgPerson, readWouldLoop, ORG_LIST_LIMIT,
} from './org-desk';
import { ORG_NOTE_PREFIX } from './org-desk-rule';
import { NAV_DESTINATIONS } from './navigation';
import { holdsCapability } from '@/lib/auth/capability';

const id = (n: number, head = 'e0000000') => head + '-0000-4000-8000-' + String(n).padStart(12, '0');
const COORD = id(100, 'c0000000');
const COORD_EMP = id(100);
const HEAD_EMP = id(1); const HEAD_USER = id(1, 'a0000000');
const OLD_EMP = id(2); const OLD_USER = id(2, 'a0000000');
const INTERN_EMP = id(3); const INTERN_USER = id(3, 'a0000000');
const CONSOLE_EMP = id(4); const CONSOLE_USER = id(4, 'a0000000');
const NOSIGN_EMP = id(5);
const SUBJ_EMP = id(6); const SUBJ_USER = id(6, 'a0000000');
const MGR_EMP = id(7); const MGR_USER = id(7, 'a0000000');
const GRAD_EMP = id(8); const GRAD_USER = id(8, 'a0000000');
const PENDING_EMP = id(9); const PENDING_USER = id(9, 'a0000000');
const OFF_EMP = id(10); const OFF_USER = id(10, 'a0000000');

const coord = { id: COORD, role: 'ops_coordinator', isActive: true };
const REASON = 'Runs the support rota from January onward';
const NOTE = ORG_NOTE_PREFIX + REASON;

/** One record as readOrgPerson() reads it: open, linked to a switched-on applicant account. */
const rec = (name: string, employmentType: string, designation: string, userId: string | null, over: Record<string, unknown> = {}) => ({
  full_name: name, is_active: true, employment_status: 'active', employment_type: employmentType, designation,
  user_id: userId, account_id: userId, role: userId ? 'applicant' : null, account_active: userId ? true : null, ...over,
});

const PEOPLE: Record<string, any> = {
  [COORD_EMP]: rec('Coordinator Self', 'Full-time', 'Operations Coordinator', COORD, { role: 'ops_coordinator' }),
  [HEAD_EMP]: rec('Head Person', 'Full-time', 'Support Lead', HEAD_USER),
  [OLD_EMP]: rec('Old Head', 'Full-time', 'Support Manager', OLD_USER),
  [INTERN_EMP]: rec('Intern Person', 'Intern', 'Operations Intern', INTERN_USER),
  [CONSOLE_EMP]: rec('Console Person', 'Full-time', 'HR Manager', CONSOLE_USER, { role: 'hr' }),
  [NOSIGN_EMP]: rec('No Sign-in', 'Full-time', 'Field Associate', null),
  [SUBJ_EMP]: rec('Subject Person', 'Full-time', 'Support Associate', SUBJ_USER),
  [MGR_EMP]: rec('Manager Person', 'Full-time', 'Support Manager', MGR_USER),
  // Hired into an internship role; the title no longer says intern. One has an applied conversion.
  [GRAD_EMP]: rec('Graduate Person', 'Full-time', 'Operations Associate', GRAD_USER),
  [PENDING_EMP]: rec('Pending Person', 'Full-time', 'Operations Associate', PENDING_USER),
  [OFF_EMP]: rec('Switched Off', 'Full-time', 'Support Associate', OFF_USER, { account_active: false }),
};
/** The hired role's level, by record. Everybody else was hired at associate. */
const SENIORITY: Record<string, string> = { [GRAD_EMP]: 'intern', [PENDING_EMP]: 'intern' };
/** Applied conversions on the promotions register. */
const CONVERTED: Record<string, string> = { [GRAD_EMP]: 'Full-time' };

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
const asked = (re: RegExp) => world.queries.filter((q) => re.test(q.text));

/** A database where the department register, both people and the graph all answer. */
function standardWorld(o: { currentHead?: string | null; currentManager?: string | null; loops?: Answer } = {}) {
  route(/^SELECT id::text AS id, name FROM departments WHERE id::text = /, (p) => (p[0] === 'operations' ? [{ id: 'operations', name: 'Operations' }] : []));
  route(/^SELECT r\.subject_employee_id::text AS id FROM org_relationships r WHERE r\.type = 'department_head'/, o.currentHead ? [{ id: o.currentHead }] : []);
  route(/^SELECT r\.subject_employee_id::text AS id FROM org_relationships r WHERE r\.type = 'reporting_manager'/, o.currentManager ? [{ id: o.currentManager }] : []);
  route(/^SELECT e\.full_name, e\.is_active, e\.employment_status/, (p) => (PEOPLE[String(p[0])] ? [PEOPLE[String(p[0])]] : []));
  route(/^SELECT e\.classification, e\.classification_reviewed_at, ro\.level AS seniority FROM hr_employees e/, (p) => [
    { classification: null, classification_reviewed_at: null, seniority: SENIORITY[String(p[0])] || 'associate' },
  ]);
  route(/FROM hr_promotions p/, (p) => p.map(String).filter((x) => CONVERTED[x]).map((x) => ({ employee_id: x, to_employment_type: CONVERTED[x], applied_on: '2026-12-01' })));
  route(/^WITH RECURSIVE/, o.loops ?? [{ loops: false }]);
}

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.graphReady = true;
  world.employee = { ok: true, workspace: { isIntern: false } };
  world.employeeThrows = false;
  world.employeeCalls = 0;
  world.writes = [];
  world.writerResult = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the fixtures', () => {
  it('use a console role that really opens the console, and a coordinator role that really does not', () => {
    expect(holdsCapability({ role: 'hr', isActive: true }, 'admin.access')).toBe(true);
    expect(holdsCapability({ role: 'ops_coordinator', isActive: true }, 'admin.access')).toBe(false);
    expect(holdsCapability({ role: 'applicant', isActive: true }, 'admin.access')).toBe(false);
  });
});

describe('requireOrgDesk', () => {
  it('admits the Operations coordinator with an open record, and the founder with none', async () => {
    expect((await requireOrgDesk(coord)).ok).toBe(true);
    world.employee = { ok: false, code: 'no-employee-record', title: 'x', reason: 'y', redirect: null };
    expect((await requireOrgDesk({ id: COORD, role: 'super_admin', isActive: true })).ok).toBe(true);
  });

  it('refuses every role without org.assign before reading anything, the HR roles included', async () => {
    for (const role of ['applicant', 'hr_staff', 'hr_lead', 'department_head', 'hr', 'admin']) {
      const g = await requireOrgDesk({ id: COORD, role, isActive: true });
      expect(g.ok, role).toBe(false);
      expect(g.title).toBe('This page is for Operations coordinators');
    }
    expect(await requireOrgDesk({ ...coord, isActive: false })).toMatchObject({ ok: false });
    expect(world.employeeCalls).toBe(0);
    expect(world.queries).toHaveLength(0);
  });

  it('sends somebody signed out to sign in, and back to the page', async () => {
    const g = await requireOrgDesk(null);
    expect(g.ok).toBe(false);
    expect(g.redirect).toBe('/portal/login?next=%2Fportal%2Forganization%2Fassign');
  });

  it('refuses an internship, and says how a graduate gets in', async () => {
    world.employee = { ok: true, workspace: { isIntern: true } };
    const g = await requireOrgDesk(coord);
    expect(g.ok).toBe(false);
    expect(g.title).toBe('Not open to an internship');
    expect(g.reason).toMatch(/promotions register/);
  });

  it('refuses a closed record, an unreadable one, and one the lookup could not settle', async () => {
    world.employee = { ok: false, code: 'inactive', title: 't', reason: 'r', redirect: null };
    expect((await requireOrgDesk(coord)).title).toBe('Your employee record is closed');
    world.employee = { ok: false, code: 'ambiguous-record', title: 'More than one employee record uses your email address', reason: 'r', redirect: null };
    expect((await requireOrgDesk(coord)).title).toBe('More than one employee record uses your email address');
    world.employeeThrows = true;
    expect((await requireOrgDesk(coord)).title).toBe('We could not confirm your record just now');
  });
});

describe('assignHead', () => {
  it('hands the console writer the department, the head, the coordinator and the reason, and nothing else', async () => {
    standardWorld();
    const r = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/^Head Person now heads Operations\./);
    expect(r.message).toMatch(/audit log/);
    expect(world.writes).toEqual([{ fn: 'head', input: { departmentId: 'operations', headEmployeeId: HEAD_EMP, actorUserId: COORD, note: NOTE } }]);
    // Nothing on this desk writes a record itself.
    expect(world.queries.filter((q) => /^(INSERT|UPDATE|DELETE|WITH )/i.test(q.text))).toHaveLength(0);
  });

  it('replaces a head and clears one', async () => {
    standardWorld({ currentHead: OLD_EMP });
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON })).ok).toBe(true);
    const r = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: '', reason: REASON });
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Operations has no recorded head now. The change and your reason are in the audit log.');
    expect(world.writes[1]).toEqual({ fn: 'head', input: { departmentId: 'operations', headEmployeeId: null, actorUserId: COORD, note: NOTE } });
  });

  it('makes a graduate with an applied conversion a head, and refuses one whose conversion is not applied', async () => {
    standardWorld();
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: GRAD_EMP, reason: REASON })).ok).toBe(true);
    const r = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: PENDING_EMP, reason: REASON });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Pending Person is recorded as an internship/);
    expect(world.writes).toHaveLength(1);
  });

  it('refuses each head it must, and the writer is never reached', async () => {
    standardWorld();
    const tries: [string, RegExp][] = [
      [INTERN_EMP, /^Intern Person is recorded as an internship/],
      [COORD_EMP, /^Nobody makes themselves the head of a department/],
      [CONSOLE_EMP, /^Console Person has the admin console/],
      [NOSIGN_EMP, /^No Sign-in has no working sign-in/],
      [OFF_EMP, /^Switched Off has no working sign-in/],
      [id(999), /has no employee record/],
    ];
    for (const [who, msg] of tries) {
      const r = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: who, reason: REASON });
      expect(r.ok, who).toBe(false);
      expect(r.message, who).toMatch(msg);
    }
    expect(world.writes).toHaveLength(0);
  });

  it('leaves alone a headship held by a console account or by the coordinator', async () => {
    standardWorld({ currentHead: CONSOLE_EMP });
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON })).message)
      .toMatch(/^Console Person has the admin console, so their headship of Operations is changed only by the owner/);
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: '', reason: REASON })).ok).toBe(false);
    world.routes = [];
    standardWorld({ currentHead: COORD_EMP });
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON })).message)
      .toMatch(/^You head Operations/);
    expect(world.writes).toHaveLength(0);
  });

  it('says so, without writing, when the head is already the head or there is nothing to clear', async () => {
    standardWorld({ currentHead: HEAD_EMP });
    const same = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON });
    expect(same).toEqual({ ok: true, message: 'Head Person already heads Operations. Nothing was changed.' });
    world.routes = [];
    standardWorld();
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: '', reason: REASON })).message)
      .toBe('Operations has no recorded head, so there is nothing to clear.');
    expect(world.writes).toHaveLength(0);
  });

  it('refuses before reading anything without the power, a reason, a readable department id or the graph', async () => {
    standardWorld();
    const cases: [any, RegExp][] = [
      [{ user: { id: COORD, role: 'hr_lead', isActive: true }, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON }, /Operations coordinator role/],
      [{ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: 'because' }, /at least 15 characters/],
      [{ user: coord, departmentId: "operations'; --", headEmployeeId: HEAD_EMP, reason: REASON }, /not on the department register/],
      [{ user: coord, departmentId: 'operations', headEmployeeId: 'not-an-id', reason: REASON }, /has no employee record/],
    ];
    for (const [input, msg] of cases) {
      const r = await assignHead(input);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(msg);
    }
    world.graphReady = false;
    expect((await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON })).message)
      .toMatch(/Organization Graph is not set up on this database/);
    expect(world.queries).toHaveLength(0);
    expect(world.writes).toHaveLength(0);
  });

  it('refuses a department that is not on the register', async () => {
    standardWorld();
    expect((await assignHead({ user: coord, departmentId: 'nowhere', headEmployeeId: HEAD_EMP, reason: REASON })).message)
      .toMatch(/not on the department register/);
    expect(world.writes).toHaveLength(0);
  });

  it('changes nothing when any read it rests on fails', async () => {
    const failing: RegExp[] = [
      /^SELECT id::text AS id, name FROM departments/,
      /^SELECT r\.subject_employee_id::text AS id FROM org_relationships r WHERE r\.type = 'department_head'/,
      /^SELECT e\.full_name, e\.is_active/,
      /^SELECT e\.classification/,
    ];
    for (const re of failing) {
      world.routes = [];
      route(re, { code: '57014', message: 'canceling statement due to statement timeout' });
      standardWorld();
      const r = await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON });
      expect(r.ok, String(re)).toBe(false);
      expect(r.message, String(re)).toMatch(/could not be read just now/);
    }
    expect(world.writes).toHaveLength(0);
  });

  it('passes on the writer\'s own refusal', async () => {
    standardWorld();
    world.writerResult = { ok: false, edgeWritten: false, headEmployeeId: null, headName: '', error: 'Another head was recorded a moment ago.' };
    expect(await assignHead({ user: coord, departmentId: 'operations', headEmployeeId: HEAD_EMP, reason: REASON }))
      .toEqual({ ok: false, message: 'Another head was recorded a moment ago.' });
  });
});

describe('assignLine', () => {
  it('hands the console writer the person, the manager, the coordinator and the reason, after the loop check', async () => {
    standardWorld();
    const r = await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON });
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Subject Person now reports to Manager Person. The line is in force now, and the change and your reason are in the audit log.');
    expect(world.writes).toEqual([{ fn: 'line', input: { employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, actorUserId: COORD, note: NOTE } }]);
    const loop = asked(/^WITH RECURSIVE/);
    expect(loop).toHaveLength(1);
    expect(loop[0].params).toEqual(expect.arrayContaining([SUBJ_EMP, MGR_EMP, 40]));
    expect(world.queries.filter((q) => /^(INSERT|UPDATE|DELETE)/i.test(q.text))).toHaveLength(0);
  });

  it('gives an internship a manager, and makes a converted graduate one', async () => {
    standardWorld();
    expect((await assignLine({ user: coord, employeeId: INTERN_EMP, managerEmployeeId: MGR_EMP, reason: REASON })).ok).toBe(true);
    expect((await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: GRAD_EMP, reason: REASON })).ok).toBe(true);
    expect(asked(/FROM hr_promotions p/).length).toBeGreaterThan(0);
    const r = await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: PENDING_EMP, reason: REASON });
    expect(r.message).toMatch(/^Pending Person is recorded as an internship/);
    expect(world.writes).toHaveLength(2);
  });

  it('clears a line without asking the loop check', async () => {
    standardWorld({ currentManager: MGR_EMP });
    const r = await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: '', reason: REASON });
    expect(r).toEqual({ ok: true, message: 'Subject Person has no recorded reporting manager now. The change and your reason are in the audit log.' });
    expect(world.writes).toEqual([{ fn: 'line', input: { employeeId: SUBJ_EMP, managerEmployeeId: null, actorUserId: COORD, note: NOTE } }]);
    expect(asked(/^WITH RECURSIVE/)).toHaveLength(0);
  });

  it('refuses a loop, and a loop check that did not answer', async () => {
    standardWorld({ loops: [{ loops: true }] });
    expect((await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON })).message)
      .toBe('Manager Person already reports to Subject Person, directly or further down, so this would make a loop with nobody at the top. Nothing was changed.');
    world.routes = [];
    standardWorld({ loops: { code: 'XX000', message: 'internal error' } });
    expect((await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON })).message)
      .toMatch(/could not be read just now/);
    expect(world.writes).toHaveLength(0);
  });

  it('refuses each line it must, and the writer is never reached', async () => {
    standardWorld();
    const tries: [string, string, RegExp][] = [
      [COORD_EMP, MGR_EMP, /^Your own reporting line is set by somebody else/],
      [CONSOLE_EMP, MGR_EMP, /^Console Person has the admin console, so their reporting line is changed only by the owner/],
      [SUBJ_EMP, COORD_EMP, /^Nobody makes themselves somebody.s manager/],
      [SUBJ_EMP, SUBJ_EMP, /^Nobody can be their own reporting manager/],
      [SUBJ_EMP, INTERN_EMP, /^Intern Person is recorded as an internship/],
      [SUBJ_EMP, CONSOLE_EMP, /^Console Person has the admin console, so naming them as a manager/],
      [SUBJ_EMP, NOSIGN_EMP, /^No Sign-in has no working sign-in/],
      [SUBJ_EMP, OFF_EMP, /^Switched Off has no working sign-in/],
      [SUBJ_EMP, id(999), /^The person chosen as manager has no employee record/],
      [id(999), MGR_EMP, /^No employee record matched/],
    ];
    for (const [who, mgr, msg] of tries) {
      const r = await assignLine({ user: coord, employeeId: who, managerEmployeeId: mgr, reason: REASON });
      expect(r.ok, who + ' to ' + mgr).toBe(false);
      expect(r.message, who + ' to ' + mgr).toMatch(msg);
    }
    expect(world.writes).toHaveLength(0);
  });

  it('says so, without writing, when the line is already in force', async () => {
    standardWorld({ currentManager: MGR_EMP });
    expect(await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON }))
      .toEqual({ ok: true, message: 'Subject Person already reports to Manager Person. Nothing was changed.' });
    expect(world.writes).toHaveLength(0);
  });

  it('refuses before reading anything without the power, a reason, readable ids or the graph', async () => {
    standardWorld();
    const cases: [any, RegExp][] = [
      [{ user: { id: COORD, role: 'hr_staff', isActive: true }, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON }, /Operations coordinator role/],
      [{ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: '  short  ' }, /at least 15 characters/],
      [{ user: coord, employeeId: 'nobody', managerEmployeeId: MGR_EMP, reason: REASON }, /No employee record matched/],
      [{ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: 'nobody', reason: REASON }, /has no employee record/],
    ];
    for (const [input, msg] of cases) {
      const r = await assignLine(input);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(msg);
    }
    world.graphReady = false;
    expect((await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON })).message)
      .toMatch(/Organization Graph is not set up on this database/);
    world.graphReady = true;
    world.employee = { ok: true, workspace: { isIntern: true } };
    expect((await assignLine({ user: coord, employeeId: SUBJ_EMP, managerEmployeeId: MGR_EMP, reason: REASON })).message)
      .toMatch(/internship does not assign leads/);
    expect(world.queries).toHaveLength(0);
    expect(world.writes).toHaveLength(0);
  });
});

describe('readWouldLoop', () => {
  it('follows both kinds of line, and the graph alone on a database without the older column', async () => {
    route(/^WITH RECURSIVE.*UNION ALL SELECT x\.id, NULL::uuid, x\.reporting_manager_id/, { code: '42703', message: 'column x.reporting_manager_id does not exist' });
    route(/^WITH RECURSIVE/, [{ loops: 't' }]);
    expect(await readWouldLoop(SUBJ_EMP, MGR_EMP)).toBe(true);
    const runs = asked(/^WITH RECURSIVE/);
    expect(runs).toHaveLength(2);
    expect(runs[0].text).toContain('reporting_manager_id');
    expect(runs[1].text).not.toContain('reporting_manager_id');
    expect(runs[1].text).toContain("r.type = 'reporting_manager'");
    expect(runs[1].text).toContain("r.status = 'active' AND r.effective_from <= NOW()");
  });

  it('is null, never false, when the check fails or answers nothing', async () => {
    route(/^WITH RECURSIVE/, { code: '57014', message: 'timeout' });
    expect(await readWouldLoop(SUBJ_EMP, MGR_EMP)).toBeNull();
    world.routes = [];
    route(/^WITH RECURSIVE/, []);
    expect(await readWouldLoop(SUBJ_EMP, MGR_EMP)).toBeNull();
  });
});

describe('readOrgPerson', () => {
  it('reads an id on the record with no account behind it as no sign-in, and a failed read as nothing known', async () => {
    route(/^SELECT e\.full_name, e\.is_active/, [rec('Dangling', 'Full-time', 'Associate', SUBJ_USER, { account_id: null, role: null, account_active: null })]);
    const p = await readOrgPerson(SUBJ_EMP);
    expect(p).toMatchObject({ found: true, open: true, userId: null, accountActive: null, console: false, name: 'Dangling' });
    world.routes = [];
    route(/^SELECT e\.full_name, e\.is_active/, { code: '08006', message: 'connection failure' });
    expect(await readOrgPerson(SUBJ_EMP)).toEqual({ found: null, open: null, isIntern: null, userId: null, accountActive: null, console: null, name: null });
  });
});

describe('readOrgPeople', () => {
  const listRow = (empId: string, name: string, over: Record<string, unknown> = {}) => ({
    employee_id: empId, full_name: name, employee_code: 'ERA-' + empId.slice(-3), designation: 'Support Associate',
    employment_type: 'Full-time', user_id: empId.replace('e0000000', 'a0000000'), account_id: empId.replace('e0000000', 'a0000000'),
    role: 'applicant', account_active: true, department_name: 'Operations', classification: null,
    classification_reviewed_at: null, seniority: 'associate', graph_manager: null, column_manager: null, ...over,
  });

  it('marks who can be offered where, reads conversions once for the whole list, and names the older field', async () => {
    route(/^SELECT e\.id::text AS employee_id/, [
      listRow(HEAD_EMP, 'Head Person', { graph_manager: 'Old Head', column_manager: 'Someone Else' }),
      listRow(SUBJ_EMP, 'Subject Person', { column_manager: 'Manager Person' }),
      listRow(INTERN_EMP, 'Intern Person', { employment_type: 'Intern', designation: 'Operations Intern' }),
      listRow(GRAD_EMP, 'Graduate Person', { seniority: 'intern', designation: 'Operations Associate' }),
      listRow(PENDING_EMP, 'Pending Person', { seniority: 'intern', designation: 'Operations Associate' }),
      listRow(CONSOLE_EMP, 'Console Person', { role: 'hr' }),
      listRow(NOSIGN_EMP, 'No Sign-in', { user_id: null, account_id: null, role: null, account_active: null }),
      listRow(OFF_EMP, 'Switched Off', { account_active: false }),
      listRow(COORD_EMP, 'Coordinator Self', { account_id: COORD, user_id: COORD, role: 'ops_coordinator' }),
    ]);
    route(/FROM hr_promotions p/, [{ employee_id: GRAD_EMP, to_employment_type: 'Full-time', applied_on: '2026-12-01' }]);
    const r = await readOrgPeople(COORD.toUpperCase(), true);
    expect(r.ok).toBe(true);
    expect(r.capped).toBe(false);
    const by = Object.fromEntries(r.rows.map((p) => [p.name, p]));
    expect(by['Head Person']).toMatchObject({ managerName: 'Old Head', managerFromOlderField: false, isIntern: false, hasSignIn: true, console: false, own: false });
    expect(by['Subject Person']).toMatchObject({ managerName: 'Manager Person', managerFromOlderField: true });
    expect(by['Intern Person'].isIntern).toBe(true);
    expect(by['Graduate Person'].isIntern).toBe(false);
    expect(by['Pending Person'].isIntern).toBe(true);
    expect(by['Console Person'].console).toBe(true);
    expect(by['No Sign-in']).toMatchObject({ hasSignIn: false, console: false });
    expect(by['Switched Off'].hasSignIn).toBe(false);
    expect(by['Coordinator Self'].own).toBe(true);
    const conv = asked(/FROM hr_promotions p/);
    expect(conv).toHaveLength(1);
    expect(conv[0].params).toEqual(expect.arrayContaining([GRAD_EMP, PENDING_EMP]));
    expect(conv[0].params).not.toContain(HEAD_EMP);
    // Never an address, pay or leave.
    const list = asked(/^SELECT e\.id::text AS employee_id/)[0].text;
    expect(list).not.toMatch(/email|salary|stipend|leave/i);
    expect(list).toContain("r.type = 'reporting_manager'");
  });

  it('shows no graph manager on a database without the graph, and falls back to the narrow read', async () => {
    route(/^SELECT e\.id::text AS employee_id.*e\.classification/, { code: '42703', message: 'column e.classification does not exist' });
    route(/^SELECT e\.id::text AS employee_id/, [listRow(INTERN_EMP, 'Intern Person', { employment_type: 'Intern', designation: 'Operations Intern' })]);
    const r = await readOrgPeople(COORD, false);
    expect(r.ok).toBe(true);
    expect(r.rows[0]).toMatchObject({ isIntern: true, managerName: null });
    const runs = asked(/^SELECT e\.id::text AS employee_id/);
    expect(runs).toHaveLength(2);
    for (const q of runs) {
      expect(q.text).toContain('SELECT NULL::text AS full_name');
      expect(q.text).not.toContain('org_relationships');
    }
    expect(runs[1].text).not.toContain('classification');
  });

  it('says a failed read, and caps a long one', async () => {
    route(/^SELECT e\.id::text AS employee_id/, { code: '57014', message: 'canceling statement due to statement timeout' });
    expect(await readOrgPeople(COORD, true)).toEqual({ ok: false, rows: [], reason: 'canceling statement due to statement timeout', capped: false });
    world.routes = [];
    route(/^SELECT e\.id::text AS employee_id/, Array.from({ length: ORG_LIST_LIMIT + 1 }, (_, i) => listRow(id(1000 + i), 'Person ' + i)));
    const r = await readOrgPeople(COORD, true);
    expect(r.capped).toBe(true);
    expect(r.rows).toHaveLength(ORG_LIST_LIMIT);
  });
});

describe('readDepartmentHeads', () => {
  it('reads the graph\'s heads in force now, the departments alone without the graph, and says a failure', async () => {
    route(/^SELECT d\.id::text AS id, d\.name, h\.id::text AS head_employee_id/, [
      { id: 'operations', name: 'Operations', head_employee_id: HEAD_EMP, head_name: 'Head Person', head_designation: 'Support Lead' },
      { id: 'people', name: 'People & Talent', head_employee_id: null, head_name: null, head_designation: null },
    ]);
    const r = await readDepartmentHeads(true);
    expect(r.rows).toEqual([
      { id: 'operations', name: 'Operations', headEmployeeId: HEAD_EMP, headName: 'Head Person', headDesignation: 'Support Lead' },
      { id: 'people', name: 'People & Talent', headEmployeeId: null, headName: null, headDesignation: null },
    ]);
    expect(world.queries[0].text).toContain("r.type = 'department_head' AND r.scope_type = 'department'");

    world.queries = [];
    route(/^SELECT d\.id::text AS id, d\.name FROM departments d/, [{ id: 'operations', name: 'Operations' }]);
    const bare = await readDepartmentHeads(false);
    expect(bare.rows[0].headName).toBeNull();
    expect(world.queries[0].text).not.toContain('org_relationships');

    world.routes = [];
    route(/FROM departments d/, { code: '42P01', message: 'relation "departments" does not exist' });
    expect(await readDepartmentHeads(true)).toEqual({ ok: false, rows: [], reason: 'relation "departments" does not exist', capped: false });
  });
});

describe('the page', () => {
  const ROOT = resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
  const page = read('src/pages/portal/organization/assign.astro');

  it('runs the whole gate before any read or change, and changes only through the library', () => {
    const iWhy = page.indexOf('const why = ');
    const iGate = page.indexOf('const gate = await requireOrgDesk(user, PAGE);');
    const iRedirect = page.indexOf('if (!gate.ok && gate.redirect) return Astro.redirect(gate.redirect);');
    const iPost = page.indexOf("if (gate.ok && Astro.request.method === 'POST') {");
    const iCross = page.indexOf('if (crossSitePost(Astro.request)) {');
    const iHead = page.indexOf('await assignHead({ user,');
    const iLine = page.indexOf('await assignLine({ user,');
    const iDepts = page.indexOf('await readDepartmentHeads(graphReady)');
    const iPeople = page.indexOf('await readOrgPeople(viewerId, graphReady)');
    expect(iGate).toBeGreaterThan(0);
    expect(iRedirect).toBeGreaterThan(iGate);
    expect(iWhy).toBeGreaterThan(iRedirect);
    expect(iPost).toBeGreaterThan(iWhy);
    expect(iCross).toBeGreaterThan(iPost);
    expect(iHead).toBeGreaterThan(iCross);
    expect(iLine).toBeGreaterThan(iHead);
    expect(iDepts).toBeGreaterThan(iLine);
    expect(iPeople).toBeGreaterThan(iDepts);
    expect(page).not.toMatch(/db\.execute|from '@\/lib\/db'|from '@\/lib\/org-assignment'|setDepartmentHead|setReportingLine/);
  });

  it('posts exactly two actions, each with a reason the browser also holds to the minimum, and shows no email address', () => {
    const actions = [...page.matchAll(/name="action" value="([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(actions).toEqual(['head', 'line']);
    expect((page.match(/name="reason" required minlength=\{REASON_MIN\} maxlength=\{REASON_MAX\}/g) || []).length).toBe(2);
    expect(page).not.toMatch(/\.email\b/);
  });

  it('offers as a lead nobody the change would refuse', () => {
    expect(page).toContain('const leadChoices = people.rows.filter((p) => !p.isIntern && p.hasSignIn && !p.console && !p.own);');
    expect(page).toContain('const lineSubjects = people.rows.filter((p) => !p.console && !p.own);');
  });

  it('links from the organisation page only for a holder of org.assign', () => {
    const org = read('src/pages/portal/organization.astro');
    expect(org).toContain("const mayAssign = holds('org.assign');");
    expect(org).toContain('{mayAssign && <p class="scopeline"><a href="/portal/organization/assign">');
  });

  it('no /api route asks for org.assign, so the role opens no endpoint by it', () => {
    let out = '';
    try { out = String(execSync('git grep -l "org.assign" -- src/pages/api', { cwd: ROOT })); } catch { out = ''; }
    expect(out.trim()).toBe('');
  });
});

describe('the drawer entry', () => {
  const entry = NAV_DESTINATIONS.find((d) => d.key === 'org-assign')!;
  const view = (holds: (k: string) => boolean, engagement: string): any => ({ ctx: { holds, engagement }, has: () => false });

  it('is the page, in the people band, never on the bar', () => {
    expect(entry).toBeTruthy();
    expect(entry.href).toBe('/portal/organization/assign');
    expect(entry.group).toBe('people');
    expect(entry.bar).toBeNull();
  });

  it('is offered exactly where the page opens: org.assign, and not an internship', () => {
    expect(entry.audience(view((k) => k === 'org.assign', 'employment'))).toBe(true);
    expect(entry.audience(view((k) => k === 'org.assign', 'internship'))).toBe(false);
    expect(entry.audience(view((k) => k === 'employee.manage' || k === 'admin.access', 'employment'))).toBe(false);
  });
});

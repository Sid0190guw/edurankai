// src/lib/needs/requirement-route.test.ts — who a requirement goes to (Directive XXIII-21, slice N1).
// The organisation graph and the desks answer as each test tells them; every id and name is synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  ready: true as boolean | 'throws' | 'fails',
  managers: new Map<string, any>(),
  heads: new Map<string, any>(),
  pms: new Map<string, any>(),
  owners: new Map<string, any>(),
  /** An owner recorded for one person, keyed domain:employeeId, as an approval-owner edge scoped to them is. */
  ownersFor: new Map<string, any>(),
  desks: new Map<string, any>(),
  calls: [] as string[],
  explode: '' as string,
  /** A reader that fails as the real ones do: null, with the failure recorded for graphReadsChecked. */
  silent: '' as string,
  scope: null as string[] | null,
}));

vi.mock('@/lib/org-graph', () => ({
  graphReadsChecked: async (fn: () => Promise<any>) => {
    const failed: string[] = [];
    world.scope = failed;
    try {
      return { value: await fn(), failed };
    } finally {
      world.scope = null;
    }
  },
  isInitialized: async () => {
    if (world.ready === 'throws') throw new Error('graph unreadable');
    if (world.ready === 'fails') { world.scope?.push('isInitialized'); return false; }
    return world.ready;
  },
  getManager: async (id: string) => {
    world.calls.push('manager:' + id);
    if (world.explode === 'manager') throw new Error('boom');
    if (world.silent === 'manager') { world.scope?.push('getManager'); return null; }
    return world.managers.get(id) || null;
  },
  getDepartmentHead: async (d: string) => {
    world.calls.push('head:' + d);
    if (world.silent === 'head') { world.scope?.push('getDepartmentHead'); return null; }
    return world.heads.get(d) || null;
  },
  getProjectManager: async (p: string) => {
    world.calls.push('pm:' + p);
    return world.pms.get(p) || null;
  },
  getApprovalOwner: async (domain: string, o?: { employeeId?: string | null }) => {
    world.calls.push('owner:' + domain + ':' + (o?.employeeId || ''));
    return world.ownersFor.get(domain + ':' + (o?.employeeId || '')) || world.owners.get(domain) || null;
  },
}));
vi.mock('@/lib/helpdesk', () => ({
  resolveDeskRoute: async (cat: string, subject: string | null) => {
    world.calls.push('desk:' + cat + ':' + (subject || ''));
    const p = world.desks.get(cat);
    return p
      ? { ok: true, employeeId: p.employeeId, userId: p.userId, fullName: p.fullName, routeNote: null }
      : { ok: false, employeeId: null, userId: null, fullName: null, routeNote: 'No owner is recorded for the ' + cat + ' desk.' };
  },
}));

import { resolveRequirementRoute, legLine, GRAPH_NOT_SET_UP, GRAPH_UNREAD, type RouteUnit } from './requirement-route';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const P = (n: number, name: string) => ({ employeeId: U(n), userId: U(n + 500), fullName: name, designation: null, departmentId: null });
const SUBJECT = U(2);

const person = (over: Partial<RouteUnit> = {}): RouteUnit => ({ level: 'individual', unitId: SUBJECT, departmentId: null, subjectEmployeeId: SUBJECT, ...over });

beforeEach(() => {
  world.ready = true;
  world.managers = new Map();
  world.heads = new Map();
  world.pms = new Map();
  world.owners = new Map();
  world.ownersFor = new Map();
  world.desks = new Map();
  world.calls = [];
  world.explode = '';
  world.silent = '';
  world.scope = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('resolveRequirementRoute', () => {
  it('finds a person\'s reporting manager, then the HR desk, for a workforce need about them', async () => {
    world.managers.set(SUBJECT, P(10, 'Manager Ten'));
    world.desks.set('hr', P(20, 'Desk Twenty'));
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.note).toBeNull();
    expect(r.unread).toBe(false);
    expect(r.legs).toEqual([
      { leg: 'unit_authority', employeeId: U(10), userId: U(510), name: 'Manager Ten', why: null },
      { leg: 'hr_desk', employeeId: U(20), userId: U(520), name: 'Desk Twenty', why: null },
    ]);
    // The HR desk is asked about the person, as an HR ticket about them would be routed.
    expect(world.calls).toContain('desk:hr:' + SUBJECT);
  });

  it('says why when nobody is behind a kind, and keeps the kind on the route', async () => {
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.legs).toEqual([
      { leg: 'unit_authority', employeeId: null, userId: null, name: null, why: 'No reporting manager is recorded for them.' },
      { leg: 'hr_desk', employeeId: null, userId: null, name: null, why: 'No owner is recorded for the hr desk.' },
    ]);
  });

  it('asks a department\'s head for a department, a team or a position, through its department', async () => {
    world.heads.set('eng', P(11, 'Head Eleven'));
    for (const level of ['department', 'team', 'position']) {
      const r = await resolveRequirementRoute('operational_capacity', { level, unitId: level === 'department' ? 'eng' : U(201), departmentId: 'eng', subjectEmployeeId: null });
      expect(r.legs[0], level).toMatchObject({ leg: 'unit_authority', employeeId: U(11) });
    }
    const loose = await resolveRequirementRoute('operational_capacity', { level: 'team', unitId: U(201), departmentId: null, subjectEmployeeId: null });
    expect(loose.legs[0]).toMatchObject({ leg: 'unit_authority', employeeId: null, why: 'It belongs to no department, so there is no department head to ask.' });
  });

  it('asks a project\'s manager for a project', async () => {
    world.pms.set(U(301), P(12, 'PM Twelve'));
    const r = await resolveRequirementRoute('resources', { level: 'project', unitId: U(301), departmentId: null, subjectEmployeeId: null });
    expect(r.legs[0]).toMatchObject({ leg: 'unit_authority', employeeId: U(12) });
    expect(r.legs[1]).toMatchObject({ leg: 'procurement', employeeId: null, why: 'No owner is recorded for procurement (an approval-owner edge in the organisation graph).' });
    expect(world.calls).toContain('owner:procurement:');
  });

  it('finds the senior authority above the unit authority', async () => {
    world.managers.set(SUBJECT, P(10, 'Manager Ten'));
    world.managers.set(U(10), P(13, 'Director Thirteen'));
    const r = await resolveRequirementRoute('new_position', person());
    expect(r.legs.map((l) => [l.leg, l.employeeId])).toEqual([
      ['unit_authority', U(10)], ['senior_authority', U(13)], ['hr_desk', null],
    ]);
  });

  it('asks the executive approval owner when there is no unit authority: the whole organisation', async () => {
    world.owners.set('requirements.executive', P(14, 'Exec Fourteen'));
    const r = await resolveRequirementRoute('restructuring', { level: 'enterprise', unitId: 'organisation', departmentId: null, subjectEmployeeId: null });
    expect(r.legs.map((l) => [l.leg, l.employeeId])).toEqual([['senior_authority', U(14)], ['hr_desk', null]]);
  });

  it('reads the learning, recognition, security and compliance owners from their own approval domains', async () => {
    world.owners.set('requirements.learning', P(15, 'Learning Fifteen'));
    world.owners.set('requirements.security', P(16, 'Security Sixteen'));
    expect((await resolveRequirementRoute('training', person())).legs[1]).toMatchObject({ leg: 'learning', employeeId: U(15) });
    expect((await resolveRequirementRoute('security', person())).legs).toEqual([{ leg: 'security', employeeId: U(16), userId: U(516), name: 'Security Sixteen', why: null }]);
    const rec = await resolveRequirementRoute('recognition', person());
    expect(rec.legs[1]).toMatchObject({ leg: 'recognition', employeeId: null, why: 'No owner is recorded for requirements.recognition (an approval-owner edge in the organisation graph).' });
    expect(world.calls).toContain('owner:requirements.learning:' + SUBJECT);
  });

  it('routes a compliance need to the compliance owner, then the person above the one who answers for it', async () => {
    world.owners.set('requirements.compliance', P(19, 'Compliance Nineteen'));
    world.managers.set(SUBJECT, P(10, 'Manager Ten'));
    world.managers.set(U(10), P(13, 'Director Thirteen'));
    const r = await resolveRequirementRoute('compliance', person());
    // The unit authority is read to find who is above it, and is not itself on this route.
    expect(r.legs.map((l) => [l.leg, l.employeeId])).toEqual([['compliance', U(19)], ['senior_authority', U(13)]]);
    expect(world.calls).toContain('manager:' + SUBJECT);
    expect(world.calls).toContain('owner:requirements.compliance:' + SUBJECT);
    // A team's: the head of its department, then whoever that head reports to.
    world.heads.set('eng', P(11, 'Head Eleven'));
    world.managers.set(U(11), P(14, 'Exec Fourteen'));
    const team = await resolveRequirementRoute('compliance', { level: 'team', unitId: U(201), departmentId: 'eng', subjectEmployeeId: null });
    expect(team.legs.map((l) => [l.leg, l.employeeId])).toEqual([['compliance', U(19)], ['senior_authority', U(14)]]);
  });

  it('asks for the owner recorded for the person it is about, and takes the general owner for anybody else', async () => {
    world.owners.set('requirements.learning', P(15, 'Learning Fifteen'));
    world.ownersFor.set('requirements.learning:' + SUBJECT, P(21, 'Mentor Twenty-one'));
    const mine = await resolveRequirementRoute('training', person());
    expect(mine.legs.find((l) => l.leg === 'learning')).toMatchObject({ employeeId: U(21), name: 'Mentor Twenty-one' });
    const other = U(3);
    const theirs = await resolveRequirementRoute('training', person({ unitId: other, subjectEmployeeId: other }));
    expect(theirs.legs.find((l) => l.leg === 'learning')).toMatchObject({ employeeId: U(15), name: 'Learning Fifteen' });
    // A requirement about no one person asks for the general owner, naming nobody.
    await resolveRequirementRoute('training', { level: 'department', unitId: 'eng', departmentId: 'eng', subjectEmployeeId: null });
    expect(world.calls).toContain('owner:requirements.learning:');
  });

  it('routes the technical and finance kinds to the IT and finance desks', async () => {
    world.desks.set('it', P(17, 'IT Seventeen'));
    world.desks.set('finance', P(18, 'Finance Eighteen'));
    const infra = await resolveRequirementRoute('infrastructure', { level: 'department', unitId: 'eng', departmentId: 'eng', subjectEmployeeId: null });
    expect(infra.legs[0]).toMatchObject({ leg: 'technical', employeeId: U(17) });
    const money = await resolveRequirementRoute('financial_allocation', { level: 'department', unitId: 'eng', departmentId: 'eng', subjectEmployeeId: null });
    expect(money.legs[0]).toMatchObject({ leg: 'finance', employeeId: U(18) });
  });

  it('keeps one person once, at the first kind that found them', async () => {
    world.managers.set(SUBJECT, P(10, 'Manager Ten'));
    world.desks.set('hr', P(10, 'Manager Ten'));
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.legs).toHaveLength(1);
    expect(r.legs[0].leg).toBe('unit_authority');
  });

  it('names nobody when the graph is not set up, and says so for every kind', async () => {
    world.ready = false;
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.note).toBe(GRAPH_NOT_SET_UP);
    expect(r.unread).toBe(false);
    expect(r.legs.every((l) => l.employeeId === null && l.why === GRAPH_NOT_SET_UP)).toBe(true);
    expect(world.calls).toEqual([]);
  });

  it('tells a graph whose set-up check failed from one that is not set up: unread, never "not set up"', async () => {
    world.ready = 'fails';
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.note).toBe(GRAPH_UNREAD);
    expect(r.unread).toBe(true);
    expect(r.legs.every((l) => l.employeeId === null && l.why === GRAPH_UNREAD)).toBe(true);
  });

  it('says the graph could not be read when its set-up check throws', async () => {
    world.ready = 'throws';
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.note).toBe(GRAPH_UNREAD);
    expect(r.unread).toBe(true);
  });

  it('says the graph could not be read when a reader throws', async () => {
    world.explode = 'manager';
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.note).toBe(GRAPH_UNREAD);
    expect(r.unread).toBe(true);
    expect(r.legs.map((l) => l.leg)).toEqual(['unit_authority', 'hr_desk']);
    expect(r.legs.every((l) => l.employeeId === null)).toBe(true);
  });

  it('never takes a reader that failed closed as "nobody is recorded": the whole route is unread', async () => {
    world.silent = 'manager';
    world.desks.set('hr', P(20, 'Desk Twenty'));
    const r = await resolveRequirementRoute('workforce', person());
    expect(r.unread).toBe(true);
    expect(r.note).toBe(GRAPH_UNREAD);
    // Not the desk found after it, and not "No reporting manager is recorded for them."
    expect(r.legs.every((l) => l.employeeId === null && l.why === GRAPH_UNREAD)).toBe(true);
    world.silent = 'head';
    const t = await resolveRequirementRoute('operational_capacity', { level: 'team', unitId: U(201), departmentId: 'eng', subjectEmployeeId: null });
    expect(t.unread).toBe(true);
  });

  it('refuses a category it does not know, asking nobody', async () => {
    expect(await resolveRequirementRoute('payroll', person())).toEqual({ legs: [], note: 'That is not a category of requirement.', unread: false });
    expect(world.calls).toEqual([]);
  });

  it('writes a leg as a line for a page', () => {
    expect(legLine({ leg: 'hr_desk', employeeId: U(20), userId: null, name: 'Desk Twenty', why: null })).toBe('HR desk: Desk Twenty');
    expect(legLine({ leg: 'learning', employeeId: null, userId: null, name: null, why: 'No owner.' })).toBe('Learning and development: nobody yet. No owner.');
  });
});

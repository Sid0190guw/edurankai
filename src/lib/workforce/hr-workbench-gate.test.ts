// src/lib/workforce/hr-workbench-gate.test.ts — the reads behind the HR workbench, and its doors.
//
// The database is a fake that records each statement and answers from the test's own table. Nothing
// here opens a connection. requireEmployee is replaced so each record state can be walked through.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  /** Answers by statement: return rows, or throw an error carrying a Postgres code on its cause. */
  answer: (_text: string): any[] => [],
  own: { ok: false, code: 'no-employee-record', title: 't', reason: 'r', redirect: null } as any,
  ownThrows: false,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      return world.answer(text);
    },
  },
}));
vi.mock('@/lib/auth/workspace-access', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    requireEmployee: async () => {
      if (world.ownThrows) throw new Error('lookup exploded');
      return world.own;
    },
  };
});

import { requireHrWorkbench, hiredRoleFor, featuresOpenedBy } from './hr-workbench-gate';
import { HR_SPECIALISATION_LISTINGS } from '@/lib/recruitment/internship-terms';
import { SPECIALISATION_TOOLS, specialisationCard } from '@/lib/hrms/hr-workbench';
import { WIDGETS, validateRegistry } from './widgets';
import { NAV_DESTINATIONS } from './navigation';

const EMP = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const USER = '7d1e2f3a-4b5c-4d6e-8f70-112233445566';
const R02_SLUG = HR_SPECIALISATION_LISTINGS.R02!.slug;
const pgError = (code: string) => Object.assign(new Error('Failed query'), { cause: { code, message: 'pg says ' + code } });
const isHiredRoleRead = (t: string) => /JOIN applications a ON a\.id = e\.application_id/.test(t);
const isRecordRead = (t: string) => /^SELECT department_id::text AS department_id, is_active FROM hr_employees/.test(t);

const workspace = (over: Record<string, unknown> = {}) => ({
  employeeId: EMP, isIntern: true, isActive: true, onboardingStatus: 'complete', designation: 'Intern',
  department: { id: 'engineering', name: 'Engineering' }, ...over,
});
const intern = { id: USER, role: 'applicant', isActive: true, email: 'person@example.test' } as any;
const hrStaff = { id: USER, role: 'hr_staff', isActive: true, email: 'person@example.test' } as any;

beforeEach(() => {
  world.queries = [];
  world.answer = () => [];
  world.own = { ok: false, code: 'no-employee-record', title: 't', reason: 'r', redirect: null };
  world.ownThrows = false;
});

describe('hiredRoleFor', () => {
  it('reads one row, by the record id, through the application the record was hired from', async () => {
    world.answer = (t) => (isHiredRoleRead(t) ? [{ slug: R02_SLUG, title: 'Talent Acquisition Intern', department_id: 'people' }] : []);
    const r = await hiredRoleFor(EMP);
    expect(r).toEqual({ read: 'ok', role: { slug: R02_SLUG, title: 'Talent Acquisition Intern', departmentId: 'people' } });
    expect(world.queries).toHaveLength(1);
    expect(world.queries[0].text).toContain('JOIN roles ro ON ro.id = a.role_id');
    expect(world.queries[0].text).toMatch(/LIMIT 1$/);
    expect(world.queries[0].params).toEqual([EMP]);
  });
  it('answers none, without a query, for an id that is not a uuid', async () => {
    expect(await hiredRoleFor('not-an-id')).toEqual({ read: 'none', role: null });
    expect(world.queries).toHaveLength(0);
  });
  it('answers none for a record with no application, and for a database without the column', async () => {
    expect(await hiredRoleFor(EMP)).toEqual({ read: 'none', role: null });
    world.answer = () => { throw pgError('42703'); };
    expect(await hiredRoleFor(EMP)).toEqual({ read: 'none', role: null });
  });
  it('answers failed, never none, when the read itself fails', async () => {
    world.answer = () => { throw pgError('57014'); };
    expect(await hiredRoleFor(EMP)).toEqual({ read: 'failed', role: null });
  });
});

describe('requireHrWorkbench', () => {
  it('sends a signed-out visitor to sign in, before any read', async () => {
    const g = await requireHrWorkbench(null);
    expect(g).toMatchObject({ ok: false, kind: 'redirect', to: '/portal/login?next=%2Fportal%2Femployee%2Fworkbench' });
    expect(world.queries).toHaveLength(0);
  });

  it('opens for HR staff with no employee record, and reads nobody', async () => {
    const g = await requireHrWorkbench(hrStaff);
    expect(g.ok && g.view).toBe('staff');
    expect(world.queries).toHaveLength(0);
  });

  it('refuses a closed record without reading the hired role', async () => {
    world.own = { ok: false, code: 'inactive', title: 'closed', reason: 'closed', redirect: null };
    const g = await requireHrWorkbench(hrStaff);
    expect(g.ok === false && g.kind).toBe('refused');
    expect(world.queries).toHaveLength(0);
  });

  it('refuses, in place, when the record lookup itself throws', async () => {
    world.ownThrows = true;
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind === 'refused' && g.title).toBe('We could not confirm your record just now');
  });

  it('waits for an HR intern whose onboarding is still open', async () => {
    world.own = { ok: true, workspace: workspace({ department: { id: 'people', name: 'People & Talent' }, onboardingStatus: 'submitted' }) };
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind).toBe('waiting');
    expect(world.queries.filter((q) => isHiredRoleRead(q.text))).toHaveLength(1);
    expect(world.queries[0].params).toEqual([EMP]);
  });

  it('opens an intern\'s specialisation by the listing they were hired into when the record names no readable department', async () => {
    world.own = { ok: true, workspace: workspace({ department: null }) };
    world.answer = (t) => (isHiredRoleRead(t) ? [{ slug: R02_SLUG, title: 'Talent Acquisition Intern', department_id: 'people' }] : []);
    const g = await requireHrWorkbench(intern);
    expect(g.ok && g.view).toBe('intern');
    expect(g.ok && g.specialisation && g.specialisation.key).toBe('R02');
    expect(g.ok && g.toolKeys).toEqual([...SPECIALISATION_TOOLS.R02]);
    expect(g.workspace && g.workspace.employeeId).toBe(EMP);
  });

  it('refuses as "could not confirm" when the hired role read fails and the record names no department', async () => {
    world.own = { ok: true, workspace: workspace({ department: null }) };
    world.answer = () => { throw pgError('57014'); };
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind === 'refused' && g.title).toBe('We could not confirm your role just now');
  });

  it('lets the record\'s own department answer when the hired role read fails', async () => {
    world.own = { ok: true, workspace: workspace() };
    world.answer = () => { throw pgError('57014'); };
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind === 'refused' && g.title).toBe('The HR workbench is for People & Talent');
  });

  it('refuses somebody hired into an HR listing whose record has since moved to another department', async () => {
    world.own = { ok: true, workspace: workspace() };
    world.answer = (t) => (isHiredRoleRead(t) ? [{ slug: R02_SLUG, title: 'Talent Acquisition Intern', department_id: 'people' }] : []);
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind === 'refused' && g.title).toBe('The HR workbench is for People & Talent');
  });

  it('refuses an intern outside HR', async () => {
    world.own = { ok: true, workspace: workspace() };
    world.answer = (t) => (isHiredRoleRead(t) ? [{ slug: 'backend-intern', title: 'Backend Intern', department_id: 'engineering' }] : []);
    const g = await requireHrWorkbench(intern);
    expect(g.ok === false && g.kind === 'refused' && g.title).toBe('The HR workbench is for People & Talent');
  });
});

describe('featuresOpenedBy: what finishing onboarding opened, said to the person and to HR', () => {
  it('reads nothing for an id that is not a uuid', async () => {
    expect(await featuresOpenedBy('x')).toBeNull();
    expect(world.queries).toHaveLength(0);
  });
  it('says nothing when the record is not there, or could not be read', async () => {
    expect(await featuresOpenedBy(EMP)).toBeNull();
    world.answer = () => { throw pgError('57014'); };
    expect(await featuresOpenedBy(EMP)).toBeNull();
  });
  it('opens nothing on a closed record, and does not read further', async () => {
    world.answer = (t) => (isRecordRead(t) ? [{ department_id: 'people', is_active: false }] : []);
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: false, specialisation: null });
    expect(world.queries).toHaveLength(1);
  });
  it('names the workbench and the specialisation for an HR hire', async () => {
    world.answer = (t) => (isRecordRead(t) ? [{ department_id: null, is_active: true }]
      : isHiredRoleRead(t) ? [{ slug: R02_SLUG, title: 'Talent Acquisition Intern', department_id: 'people' }] : []);
    const card = specialisationCard('R02')!;
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: true, specialisation: 'R02 ' + card.name });
  });
  it('opens the workbench on the record\'s own department when no role is linked', async () => {
    world.answer = (t) => (isRecordRead(t) ? [{ department_id: 'people', is_active: true }] : []);
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: true, specialisation: null });
  });
  it('opens nothing extra outside HR', async () => {
    world.answer = (t) => (isRecordRead(t) ? [{ department_id: 'engineering', is_active: true }]
      : isHiredRoleRead(t) ? [{ slug: 'backend-intern', title: 'Backend Intern', department_id: 'engineering' }] : []);
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: false, specialisation: null });
  });
  it('does not guess when the hired role could not be read and the record names no department', async () => {
    world.answer = (t) => {
      if (isRecordRead(t)) return [{ department_id: null, is_active: true }];
      throw pgError('57014');
    };
    expect(await featuresOpenedBy(EMP)).toBeNull();
  });
  it('lets the record\'s own department answer when the hired role could not be read', async () => {
    world.answer = (t) => {
      if (isRecordRead(t)) return [{ department_id: 'engineering', is_active: true }];
      throw pgError('57014');
    };
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: false, specialisation: null });
  });
  it('opens nothing for somebody hired into an HR listing who has moved department, and names no specialisation', async () => {
    world.answer = (t) => (isRecordRead(t) ? [{ department_id: 'engineering', is_active: true }]
      : isHiredRoleRead(t) ? [{ slug: R02_SLUG, title: 'Talent Acquisition Intern', department_id: 'people' }] : []);
    expect(await featuresOpenedBy(EMP)).toEqual({ hrWorkbench: false, specialisation: null });
  });
});

describe('the doors to it', () => {
  const widget = WIDGETS.find((w) => w.key === 'hr.workbench')!;
  const ctx = { engagement: 'internship', holds: () => false } as any;
  it('is a link card with no permission, kept only when the composer says open or waiting', () => {
    expect(widget).toBeTruthy();
    expect(widget.render).toBe('link');
    expect(widget.href).toBe('/portal/employee/workbench');
    expect(widget.requires).toEqual([]);
    expect(widget.audience({ ...ctx, hrWorkbench: 'open' })).toBe(true);
    expect(widget.audience({ ...ctx, hrWorkbench: 'waiting' })).toBe(true);
    expect(widget.audience({ ...ctx, hrWorkbench: null })).toBe(false);
    expect(widget.audience({ ...ctx })).toBe(false);
  });
  it('has a nav entry that follows the card', () => {
    const nav = NAV_DESTINATIONS.find((d) => d.key === 'hr-workbench')!;
    expect(nav.href).toBe('/portal/employee/workbench');
    expect(nav.audience({ ctx, has: (k) => k === 'hr.workbench' })).toBe(true);
    expect(nav.audience({ ctx, has: () => false })).toBe(false);
  });
  it('sits near the top of the work band with the HR desk, and the registry has no clash left', () => {
    const desk = WIDGETS.find((w) => w.key === 'hr.desk')!;
    expect(desk.group).toBe('work');
    expect(widget.group).toBe('work');
    expect(widget.priority).not.toBe(desk.priority);
    expect(validateRegistry()).toEqual([]);
  });
});

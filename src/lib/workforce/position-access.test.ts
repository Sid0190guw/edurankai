// src/lib/workforce/position-access.test.ts — what a position opens for the person hired into it, and
// when: the HR workbench decision, the door on the workspace, and the preview on the role editor.
import { describe, expect, it } from 'vitest';
import {
  decideWorkbench, workbenchDoor, previewPositionAccess, inHrDepartment, isHrDepartment, isOnboarded,
  HR_DEPARTMENT_IDS, ONBOARDED, type WorkbenchFacts, type RecordState,
} from './position-access';
import { SPECIALISATION_TOOLS } from '@/lib/hrms/hr-workbench';
import { HR_SPECIALISATION_LISTINGS } from '@/lib/recruitment/internship-terms';

const NEXT = '/portal/employee/workbench';
const R02_SLUG = HR_SPECIALISATION_LISTINGS.R02!.slug;

/** An open internship record with no readable department, onboarding complete, no hired role read. */
const base = (over: Partial<WorkbenchFacts> = {}): WorkbenchFacts => ({
  holdsEmployeeManage: false,
  record: 'ok',
  isIntern: true,
  onboardingStatus: 'complete',
  recordDepartmentId: null,
  designation: 'Intern',
  hiredRole: null,
  hiredRoleRead: 'none',
  ...over,
});
const hiredR02 = { slug: R02_SLUG, title: 'Talent Acquisition Intern', departmentId: 'people' };

describe('the HR department and onboarding words', () => {
  it('knows People & Talent by its catalogue id, compared as trimmed lower-case text', () => {
    expect(HR_DEPARTMENT_IDS).toEqual(['people']);
    expect(isHrDepartment('people')).toBe(true);
    expect(isHrDepartment(' People ')).toBe(true);
    expect(isHrDepartment('engineering')).toBe(false);
    expect(isHrDepartment('6f1c1c62-3c1e-4a8e-9a43-0d3c8f0a9b11')).toBe(false);
    expect(isHrDepartment(null)).toBe(false);
    expect(isHrDepartment('')).toBe(false);
  });
  it('opens on complete and nothing else', () => {
    expect(ONBOARDED).toBe('complete');
    expect(isOnboarded('complete')).toBe(true);
    expect(isOnboarded(' Complete ')).toBe(true);
    for (const s of ['pending', 'submitted', 'verified', '', null, undefined]) expect(isOnboarded(s)).toBe(false);
  });
  it('counts a record as HR by its own department first, then by the role it was hired into', () => {
    // The record's own department, when it is a readable catalogue id, decides on its own.
    expect(inHrDepartment({ hiredRole: null, recordDepartmentId: 'people' })).toBe(true);
    expect(inHrDepartment({ hiredRole: hiredR02, recordDepartmentId: 'people' })).toBe(true);
    // No department on the record, or one stored as a uuid that cannot be compared: the hired role answers.
    expect(inHrDepartment({ hiredRole: hiredR02, recordDepartmentId: null })).toBe(true);
    expect(inHrDepartment({ hiredRole: hiredR02, recordDepartmentId: '6f1c1c62-3c1e-4a8e-9a43-0d3c8f0a9b11' })).toBe(true);
    expect(inHrDepartment({ hiredRole: { slug: 'not-a-listing', title: null, departmentId: 'people' }, recordDepartmentId: null })).toBe(true);
    expect(inHrDepartment({ hiredRole: { slug: 'backend-intern', title: null, departmentId: 'engineering' }, recordDepartmentId: 'engineering' })).toBe(false);
    expect(inHrDepartment({ hiredRole: null, recordDepartmentId: null })).toBe(false);
  });
  it('stops counting somebody hired into HR who has since moved to another department', () => {
    expect(inHrDepartment({ hiredRole: hiredR02, recordDepartmentId: 'engineering' })).toBe(false);
    expect(inHrDepartment({ hiredRole: { slug: 'not-a-listing', title: null, departmentId: 'people' }, recordDepartmentId: 'x' })).toBe(false);
    const moved = decideWorkbench(base({ hiredRole: hiredR02, hiredRoleRead: 'ok', recordDepartmentId: 'engineering' }), NEXT);
    expect(moved.ok === false && moved.kind === 'refused' && moved.title).toBe('The HR workbench is for People & Talent');
  });
});

describe('decideWorkbench', () => {
  it('sends a signed-out visitor to sign in, and comes back here', () => {
    const d = decideWorkbench(base({ record: 'not-signed-in' }), NEXT);
    expect(d).toEqual({ ok: false, kind: 'redirect', to: '/portal/login?next=%2Fportal%2Femployee%2Fworkbench' });
  });

  it('refuses a closed record, whatever the account holds', () => {
    for (const holdsEmployeeManage of [false, true]) {
      const d = decideWorkbench(base({ record: 'inactive', holdsEmployeeManage, hiredRole: hiredR02 }), NEXT);
      expect(d.ok).toBe(false);
      expect(d.ok === false && d.kind).toBe('refused');
      expect(d.ok === false && d.kind === 'refused' && d.title).toBe('Your employee record is closed');
    }
  });

  it('refuses a record it could not read or could not pin to one person, in that check\'s own words', () => {
    for (const record of ['failed', 'ambiguous'] as RecordState[]) {
      const own = decideWorkbench(base({ record, denial: { title: 'T', reason: 'R' } }), NEXT);
      expect(own).toEqual({ ok: false, kind: 'refused', title: 'T', reason: 'R' });
      const generic = decideWorkbench(base({ record }), NEXT);
      expect(generic.ok === false && generic.kind).toBe('refused');
    }
  });

  it('opens every tool for HR staff by capability with no record', () => {
    const d = decideWorkbench(base({ record: 'none', holdsEmployeeManage: true, isIntern: false }), NEXT);
    expect(d.ok && d.view).toBe('staff');
    expect(d.ok && d.toolKeys).toEqual([]);
  });

  it('puts an HR staff member\'s own specialisation first when their hired role maps to one', () => {
    const d = decideWorkbench(base({ holdsEmployeeManage: true, isIntern: false, hiredRole: hiredR02, hiredRoleRead: 'ok', onboardingStatus: 'pending' }), NEXT);
    expect(d.ok && d.view).toBe('staff');
    expect(d.ok && d.specialisation && d.specialisation.key).toBe('R02');
    expect(d.ok && d.toolKeys).toEqual([...SPECIALISATION_TOOLS.R02]);
    expect(d.ok && d.roleTitle).toBe('Talent Acquisition Intern');
  });

  it('does not give the staff view to an internship, even with the capability', () => {
    const hr = decideWorkbench(base({ holdsEmployeeManage: true, recordDepartmentId: 'people' }), NEXT);
    expect(hr.ok && hr.view).toBe('intern');
    const elsewhere = decideWorkbench(base({ holdsEmployeeManage: true }), NEXT);
    expect(elsewhere.ok).toBe(false);
    expect(elsewhere.ok === false && elsewhere.kind === 'refused' && elsewhere.title).toBe('The HR workbench is for People & Talent');
  });

  it('refuses an account with no record and no HR capability', () => {
    const d = decideWorkbench(base({ record: 'none' }), NEXT);
    expect(d.ok === false && d.kind).toBe('refused');
  });

  it('waits, and says why, while an HR hire\'s onboarding is not complete', () => {
    for (const [status, word] of [['pending', 'not started'], ['submitted', 'submitted'], ['verified', 'checked by HR'], [null, 'not started']] as const) {
      const d = decideWorkbench(base({ hiredRole: hiredR02, hiredRoleRead: 'ok', onboardingStatus: status }), NEXT);
      expect(d.ok, String(status)).toBe(false);
      if (d.ok || d.kind !== 'waiting') throw new Error('expected waiting for ' + status);
      expect(d.reason).toContain(word);
      expect(d.reason).toContain('Nobody has to give you anything else');
      expect(d.specialisation && d.specialisation.key).toBe('R02');
      expect(d.onboardingStatus).toBe(status || 'pending');
    }
  });

  it('opens an HR intern\'s specialisation the moment onboarding is complete', () => {
    const d = decideWorkbench(base({ hiredRole: hiredR02, hiredRoleRead: 'ok' }), NEXT);
    expect(d.ok && d.view).toBe('intern');
    expect(d.ok && d.specialisation && d.specialisation.key).toBe('R02');
    expect(d.ok && d.match).toBe(HR_SPECIALISATION_LISTINGS.R02!.match);
    expect(d.ok && d.toolKeys).toEqual([...SPECIALISATION_TOOLS.R02]);
  });

  it('opens on the record\'s own department when no hired role is linked, with every tool', () => {
    const d = decideWorkbench(base({ recordDepartmentId: 'people' }), NEXT);
    expect(d.ok && d.view).toBe('intern');
    expect(d.ok && d.specialisation).toBeNull();
    expect(d.ok && d.toolKeys).toEqual([]);
    expect(d.ok && d.roleTitle).toBe('Intern');
  });

  it('gives an HR employee who is not an intern the employee view', () => {
    const d = decideWorkbench(base({ isIntern: false, recordDepartmentId: ' People ' }), NEXT);
    expect(d.ok && d.view).toBe('employee');
  });

  it('never reads a failed hired-role read as "not in HR"', () => {
    const d = decideWorkbench(base({ hiredRoleRead: 'failed' }), NEXT);
    expect(d.ok === false && d.kind === 'refused' && d.title).toBe('We could not confirm your role just now');
    // The record's own department still answers on its own.
    const hr = decideWorkbench(base({ hiredRoleRead: 'failed', recordDepartmentId: 'people' }), NEXT);
    expect(hr.ok).toBe(true);
  });

  it('refuses anybody else, and says where their own workspace is', () => {
    const d = decideWorkbench(base({ hiredRole: { slug: 'backend-intern', title: 'Backend Intern', departmentId: 'engineering' }, hiredRoleRead: 'ok' }), NEXT);
    expect(d.ok === false && d.kind === 'refused' && d.reason).toContain('/portal/employee');
  });
});

describe('the door on the workspace is never wider than the page', () => {
  it('follows the record and the capability', () => {
    const f = { hasRecord: true, recordActive: true, isIntern: true, holdsEmployeeManage: false, recordDepartmentId: 'people', onboardingStatus: 'complete' };
    expect(workbenchDoor(f)).toBe('open');
    expect(workbenchDoor({ ...f, onboardingStatus: 'verified' })).toBe('waiting');
    expect(workbenchDoor({ ...f, recordActive: false })).toBeNull();
    expect(workbenchDoor({ ...f, recordActive: false, holdsEmployeeManage: true, isIntern: false })).toBeNull();
    expect(workbenchDoor({ ...f, recordDepartmentId: 'engineering' })).toBeNull();
    expect(workbenchDoor({ ...f, recordDepartmentId: 'engineering', holdsEmployeeManage: true })).toBeNull();
    expect(workbenchDoor({ ...f, recordDepartmentId: 'engineering', holdsEmployeeManage: true, isIntern: false })).toBe('open');
    expect(workbenchDoor({ ...f, hasRecord: false, holdsEmployeeManage: true })).toBe('open');
    expect(workbenchDoor({ ...f, hasRecord: false })).toBeNull();
  });

  it('in every combination: a door that shows leads to an open page or a waiting page, never a refusal', () => {
    const bools = [false, true];
    for (const hasRecord of bools) for (const recordActive of bools) for (const isIntern of bools)
    for (const holdsEmployeeManage of bools) for (const dept of ['people', 'engineering', null])
    for (const status of ['pending', 'submitted', 'verified', 'complete', null]) {
      const door = workbenchDoor({ hasRecord, recordActive, isIntern, holdsEmployeeManage, recordDepartmentId: dept, onboardingStatus: status });
      if (!door) continue;
      const record: RecordState = !hasRecord ? 'none' : recordActive ? 'ok' : 'inactive';
      // The page knows less than nothing extra here: no hired role read at all.
      const page = decideWorkbench({ holdsEmployeeManage, record, isIntern: hasRecord && isIntern, onboardingStatus: status,
        recordDepartmentId: hasRecord ? dept : null, designation: null, hiredRole: null, hiredRoleRead: 'none' }, NEXT);
      const label = JSON.stringify({ hasRecord, recordActive, isIntern, holdsEmployeeManage, dept, status, door });
      expect(page.ok || (page.ok === false && page.kind === 'waiting'), label).toBe(true);
      expect(door === 'open' ? page.ok : page.ok === false && page.kind === 'waiting', label).toBe(true);
    }
  });
});

describe('the permission preview on the role editor', () => {
  const PICTO = /\p{Extended_Pictographic}/u;
  const allText = (p: ReturnType<typeof previewPositionAccess>) =>
    [p.publishing, ...p.never, ...p.opens.flatMap((o) => [o.label, o.detail, o.href || ''])].join(' ');

  it('says publishing gives applicants nothing, for every role', () => {
    for (const r of [
      { slug: R02_SLUG, title: 'Talent Acquisition Intern', departmentId: 'people', level: 'Intern', engagementType: 'Internship' },
      { slug: 'backend-engineer', title: 'Backend Engineer', departmentId: 'engineering', level: 'Mid', engagementType: 'Full-Time' },
    ]) {
      const p = previewPositionAccess(r);
      expect(p.publishing).toContain('gives applicants nothing');
      expect(PICTO.test(allText(p))).toBe(false);
    }
  });

  it('shows an HR internship its specialisation, the workbench, and what it never opens', () => {
    const p = previewPositionAccess({ slug: R02_SLUG, title: 'Talent Acquisition Intern', departmentId: 'people', level: 'Intern', engagementType: 'Internship' });
    expect(p.internship).toBe(true);
    expect(p.hrDepartment).toBe(true);
    expect(p.specialisation && p.specialisation.key).toBe('R02');
    expect(p.opens.map((o) => o.href)).toEqual(['/portal/employee', '/portal/employee/workbench']);
    expect(p.opens[1].detail).toContain('R02');
    expect(p.opens[1].detail).toContain(String(SPECIALISATION_TOOLS.R02.length) + ' calculators');
    expect(p.opens[1].detail).toContain('onboarding complete');
    expect(p.never.join(' ')).toContain('The HR desk and the admin console');
    expect(p.never.join(' ')).toContain('fictional or anonymised');
    expect(p.consoleSeesInternship).toBe(true);
    expect(p.mismatch).toBeNull();
  });

  it('never promises the admin console refusal for an internship the console cannot recognise', () => {
    // Level says Intern, so the desk refuses it; the title does not say Intern, so the console does not.
    const p = previewPositionAccess({ slug: 'campus-ambassador', title: 'Campus Ambassador', departmentId: 'people', level: 'Intern', engagementType: 'Internship' });
    expect(p.internship).toBe(true);
    expect(p.consoleSeesInternship).toBe(false);
    expect(p.never.join(' ')).not.toContain('The HR desk and the admin console');
  });

  it('tells an HR role that is not an internship that the HR desk is given per person, not by the position', () => {
    const p = previewPositionAccess({ slug: 'people-partner', title: 'People Partner', departmentId: 'people', level: 'Senior', engagementType: 'Full-Time' });
    expect(p.internship).toBe(false);
    expect(p.hrDepartment).toBe(true);
    expect(p.specialisation).toBeNull();
    expect(p.opens[1].detail).toContain('All 27');
    expect(p.never.join(' ')).toContain('HR desk is not opened by the position');
  });

  it('opens only the workspace for any other department', () => {
    const p = previewPositionAccess({ slug: 'backend-engineer', title: 'Backend Engineer', departmentId: 'engineering', level: 'Mid', engagementType: 'Full-Time' });
    expect(p.hrDepartment).toBe(false);
    expect(p.opens.map((o) => o.href)).toEqual(['/portal/employee']);
    expect(p.never.join(' ')).toContain('never from the position');
  });

  it('recognises an internship by level, engagement type or title', () => {
    const r = { slug: 'x', title: 'Analyst', departmentId: 'engineering', level: 'Mid', engagementType: 'Full-Time' };
    expect(previewPositionAccess(r).internship).toBe(false);
    expect(previewPositionAccess({ ...r, level: 'Intern' }).internship).toBe(true);
    expect(previewPositionAccess({ ...r, title: 'Research Intern' }).internship).toBe(true);
    // A word that merely contains the letters is not one.
    expect(previewPositionAccess({ ...r, title: 'Internal Auditor' }).internship).toBe(false);
    expect(previewPositionAccess({ ...r, title: 'Internal Auditor' }).mismatch).toBeNull();
    expect(previewPositionAccess(r).mismatch).toBeNull();
  });

  it('warns, rather than over-claims, when the role reads as an internship the platform will not treat as one', () => {
    // The hire writes a full-time record with the role's title; nothing reads the engagement type.
    const r = { slug: 'x', title: 'Analyst', departmentId: 'engineering', level: 'Mid', engagementType: 'Apprenticeship' };
    const p = previewPositionAccess(r);
    expect(p.internship).toBe(false);
    expect(p.mismatch).toContain('treated as an employee');
    expect(p.publishing).toBe('Publishing this role gives applicants nothing. Access starts only when a hire creates the employee record.');
  });
});

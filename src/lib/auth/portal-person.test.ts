// The HR desk role keeps the person's own portal, and gains nothing a stranger could not reach.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));

import { isPortalPerson, PORTAL_PERSON_ROLES } from './portal-person';
import { PORTAL_WORKSPACE_ROLES } from '@/lib/workforce/landing';
import { PERMS_BY_ROLE } from '@/lib/auth/permissions';
import { treatedAsEmployee, audienceAllows } from '@/lib/course-pricing';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

describe('isPortalPerson', () => {
  it('is the applicant role plus the roles /admin sends back to the portal', () => {
    expect([...PORTAL_PERSON_ROLES]).toEqual(['applicant', ...PORTAL_WORKSPACE_ROLES]);
    expect(isPortalPerson('applicant')).toBe(true);
    expect(isPortalPerson('hr_staff')).toBe(true);
    expect(isPortalPerson(' HR_STAFF ')).toBe(true);
    // The HR lead works from the same portal desk (src/lib/workforce/landing.ts PORTAL_WORKSPACE_ROLES).
    expect(isPortalPerson('hr_lead')).toBe(true);
    // So does the Operations coordinator.
    expect(isPortalPerson('ops_coordinator')).toBe(true);
  });

  it('is false for every other role, and for no role', () => {
    for (const role of Object.keys(PERMS_BY_ROLE)) {
      if (['applicant', 'hr_staff', 'hr_lead', 'ops_coordinator'].includes(role)) continue;
      expect(isPortalPerson(role), role).toBe(false);
    }
    expect(isPortalPerson('')).toBe(false);
    expect(isPortalPerson(null)).toBe(false);
    expect(isPortalPerson(undefined)).toBe(false);
  });

  it('opens nothing: no role it names holds the admin console', () => {
    for (const role of PORTAL_PERSON_ROLES) {
      expect((PERMS_BY_ROLE as any)[role] || []).not.toContain('admin.access');
    }
  });
});

/** The pages and endpoints that show or act on only the signed-in person's own data. */
const OWN_PAGES = [
  'pages/portal/applications/[id].astro', 'pages/portal/profile/edit.astro', 'pages/portal/requests/index.astro',
  'pages/portal/requests/fee-waiver/[id].astro', 'pages/portal/requests/visvambhara/[id].astro',
  'pages/portal/study-abroad/index.astro', 'pages/portal/study-abroad/new.astro', 'pages/portal/study-abroad/[id].astro',
  'pages/portal/visvambhara.astro', 'pages/portal/waivers.astro', 'pages/portal/wallet.astro',
];
const APPLY_PAGES = [
  'pages/apply/index.astro', 'pages/apply/level.astro', 'pages/apply/pay.astro', 'pages/apply/waiver.astro',
  'pages/apply/confirmation.astro', 'pages/apply/step-1.astro', 'pages/apply/step-2.astro', 'pages/apply/step-3.astro',
  'pages/apply/step-4.astro', 'pages/apply/step-5.astro', 'pages/apply/step-6.astro',
];
const OWN_APIS = [
  'pages/api/portal/fee-waiver-coupons/redeem.ts', 'pages/api/portal/fee-waivers/submit.ts',
  'pages/api/portal/intl-payment-request.ts', 'pages/api/portal/requests/fee-waiver/reply.ts',
  'pages/api/forms/submit.ts', 'pages/f/[slug].astro',
];

describe('the person\'s own portal stays theirs under the HR desk role', () => {
  it('every own-data page, apply step and endpoint asks isPortalPerson and no longer the bare role', () => {
    for (const rel of [...OWN_PAGES, ...APPLY_PAGES, ...OWN_APIS]) {
      const s = read(rel);
      expect(s, rel).toContain("from '@/lib/auth/portal-person'");
      expect(s, rel).toMatch(/isPortalPerson\(/);
      expect(s, rel).not.toMatch(/role !== 'applicant'/);
    }
  });

  it('the eleven own-data pages scope their reads to the signed-in account', () => {
    for (const rel of OWN_PAGES) {
      expect(read(rel), rel).toMatch(/user\.id/);
    }
  });

  it('the recruitment form tests the role in code, never as an enum literal the database may not have', () => {
    const s = read('pages/api/forms/submit.ts');
    expect(s).not.toMatch(/AND role = 'applicant'/);
    expect(s).toContain('role::text AS role');
  });
});

describe('what the HR desk role does NOT get by not being an applicant', () => {
  it('cannot schedule interviews: the route refuses every portal person', () => {
    const s = read('pages/api/interviews/schedule.ts');
    expect(s).toMatch(/if \(!user \|\| isPortalPerson\(user\.role\)\)/);
    expect(s).not.toMatch(/if \(!user \|\| user\.role === 'applicant'\)/);
  });

  it('cannot post course announcements', () => {
    expect(read('pages/api/discuss/thread.ts')).toMatch(/const isStaff = !!user\.role && !isPortalPerson\(user\.role\)/);
  });

  it('is not offered the ID-card face check, whose endpoint asks for the admin console', () => {
    expect(read('pages/verify/id/[token].astro')).toMatch(/!isPortalPerson\(viewer\.role\) && can\(viewer as any, 'employee\.manage'\)/);
  });

  it('is priced and shown courses as every other hired person is', () => {
    expect(treatedAsEmployee({ role: 'hr_staff' } as any)).toBe(false);
    expect(treatedAsEmployee({ role: 'applicant' } as any)).toBe(false);
    expect(treatedAsEmployee({ role: 'hr' } as any)).toBe(true);
    expect(audienceAllows('employees', { role: 'hr_staff' } as any)).toBe(false);
    expect(audienceAllows('applicants', { role: 'hr_staff' } as any)).toBe(true);
    expect(read('pages/portal/courses/index.astro')).toContain('treatedAsEmployee(');
    expect(read('lib/external-learning.ts')).toContain('isEmployee: treatedAsEmployee({ role })');
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|astro)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

describe('every write that closes an employee record ends its HR desk grant', () => {
  // An UPDATE on hr_employees that sets is_active = false before any WHERE, inside one SQL literal.
  const CLOSE = /UPDATE hr_employees\s+(?:\w+\s+)?SET\b(?:(?!\bWHERE\b)[^`])*?\bis_active\s*=\s*false/i;

  it('finds the close paths, and each file that has one calls recheckDeskGrant', () => {
    const closing = walk(SRC).filter((f) => CLOSE.test(readFileSync(f, 'utf8')));
    const rel = closing.map((f) => f.slice(SRC.length + 1).replace(/\\/g, '/')).sort();
    // The scan still sees the paths it was written against; a new one is added here deliberately.
    expect(rel).toEqual([
      'lib/hr-separation.ts',
      'lib/hr/completion-engine.ts',
      'lib/hr/sync.ts',
      'pages/admin/hr/employees/[id].astro',
      'pages/admin/hr/employees/index.astro',
    ]);
    for (const f of closing) expect(readFileSync(f, 'utf8'), f).toContain('recheckDeskGrant(');
  });

  it('the department and engagement edits recheck too', () => {
    for (const rel of ['lib/hr-lifecycle.ts', 'pages/admin/hr/classification/index.astro', 'pages/admin/hr/employees/[id].astro']) {
      expect(read(rel), rel).toContain('recheckDeskGrant(');
    }
  });

  it('the daily completion run sweeps every open grant', () => {
    expect(read('pages/api/cron/engagement-completion.ts')).toContain('sweepDeskGrants()');
  });
});

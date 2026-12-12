import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolveTrack, resolveLevel, hasLeadPortal, allPortals, PORTALS, TRACKS } from '@/lib/workforce/portals';

describe('which portal a person belongs to', () => {
  it('the intern decision wins over everything else', () => {
    expect(resolveTrack({ isIntern: true, classification: 'permanent', employmentType: 'Full-time' }).track).toBe('intern');
  });
  it('a reviewed classification decides, and freelance is a contractor engaged through a marketplace', () => {
    const reviewed = '2026-10-01';
    expect(resolveTrack({ classification: 'contractor', classificationReviewedAt: reviewed, engagedVia: 'marketplace' }).track).toBe('freelance');
    expect(resolveTrack({ classification: 'contractor', classificationReviewedAt: reviewed, engagedVia: 'contractor_direct' }).track).toBe('contract');
    expect(resolveTrack({ classification: 'consultant', classificationReviewedAt: reviewed }).track).toBe('consultant');
    expect(resolveTrack({ classification: 'volunteer', classificationReviewedAt: reviewed }).track).toBe('volunteer');
    expect(resolveTrack({ classification: 'fixed_term', classificationReviewedAt: reviewed, employmentType: 'Contract' }).track).toBe('employee');
  });
  it('without a review, the employment type on the record decides', () => {
    // The register column defaults to 'permanent', which must not override what HR typed.
    expect(resolveTrack({ classification: 'permanent', employmentType: 'Freelance' }).track).toBe('freelance');
    expect(resolveTrack({ classification: 'permanent', employmentType: 'Contract' }).track).toBe('contract');
    expect(resolveTrack({ classification: 'permanent', employmentType: 'Consultant' }).track).toBe('consultant');
    expect(resolveTrack({ classification: 'permanent', employmentType: 'Volunteer' }).track).toBe('volunteer');
    expect(resolveTrack({ classification: 'permanent', employmentType: 'Internship' }).track).toBe('intern');
    expect(resolveTrack({ classification: 'permanent', employmentType: 'full_time' }).track).toBe('employee');
  });
  it('"Internal Auditor" is not an intern', () => {
    expect(resolveTrack({ employmentType: 'Internal Auditor' }).track).toBe('employee');
  });
  it('nothing recorded means the employee portal, and says why', () => {
    const d = resolveTrack({});
    expect(d.track).toBe('employee');
    expect(d.basis.length).toBeGreaterThan(10);
  });
});

describe('level', () => {
  it('C-level, director and chief titles are leadership', () => {
    expect(resolveLevel({ designation: 'Chief AI Officer' }, 'employee').band).toBe('leadership');
    expect(resolveLevel({ seniority: 'C-Level' }, 'employee').band).toBe('leadership');
    expect(resolveLevel({ designation: 'Director of Programs' }, 'employee').band).toBe('leadership');
    expect(resolveLevel({ designation: 'Head of Design' }, 'employee').band).toBe('leadership');
  });
  it('people under you make you a lead, whatever the title', () => {
    expect(resolveLevel({ designation: 'Engineer', peopleUnder: 2 }, 'employee').band).toBe('lead');
    expect(resolveLevel({ seniority: 'Lead' }, 'employee').band).toBe('lead');
  });
  it('interns are trainees and everybody else is a professional', () => {
    expect(resolveLevel({ designation: 'APM Intern' }, 'intern').band).toBe('trainee');
    expect(resolveLevel({ seniority: 'Mid', designation: 'Engineer' }, 'employee').band).toBe('professional');
  });
  it('the leadership portal follows leading people or a leadership level', () => {
    expect(hasLeadPortal(resolveLevel({ designation: 'Engineer' }, 'employee'), 0)).toBe(false);
    expect(hasLeadPortal(resolveLevel({ designation: 'Engineer' }, 'employee'), 3)).toBe(true);
    expect(hasLeadPortal(resolveLevel({ designation: 'Chief AI Officer' }, 'employee'), 0)).toBe(true);
  });
});

describe('what each portal holds', () => {
  const route = (href: string) => {
    const p = 'src/pages' + href;
    return existsSync(p + '.astro') || existsSync(p + '/index.astro') || existsSync(p + '.ts');
  };
  it('every track has a portal page, and every section is a real route', () => {
    for (const t of TRACKS) expect(route(PORTALS[t].path), PORTALS[t].path).toBe(true);
    expect(route(PORTALS.lead.path)).toBe(true);
    for (const p of allPortals()) for (const s of p.sections) expect(route(s.href), p.key + ' ' + s.href).toBe(true);
  });
  it('payslips, loans and benefits are only in the employee portal', () => {
    for (const p of allPortals()) {
      if (p.key === 'employee') continue;
      const hrefs = p.sections.map((s) => s.href);
      for (const only of ['/portal/employee/payslips', '/portal/employee/loans', '/portal/employee/benefits']) {
        expect(hrefs, p.key).not.toContain(only);
      }
    }
  });
  it('the intern portal leads with the internship and the contract portals with the contract', () => {
    expect(PORTALS.intern.sections[0].href).toBe('/portal/employee/internship');
    for (const k of ['contract', 'freelance', 'consultant'] as const) {
      expect(PORTALS[k].sections.map((s) => s.href)).toContain('/portal/employee/contract');
    }
  });
  it('no emoji and no company names in anything a portal shows', () => {
    const text = JSON.stringify(allPortals()) + readFileSync('src/components/workforce/TrackPortal.astro', 'utf8')
      + readFileSync('src/pages/portal/lead.astro', 'utf8') + readFileSync('src/pages/admin/hr/portals.astro', 'utf8');
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    for (const n of ['Upwork', 'Fiverr', 'Deel', 'Coursera', 'Google', 'LinkedIn']) expect(text.includes(n), n).toBe(false);
  });
});

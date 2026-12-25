// The seventeen HR specialisation listings in the role catalogue: one listing per specialisation
// (R01 to R17 in src/lib/hrms/catalogue-seed.ts, mapped in src/lib/recruitment/internship-terms.ts),
// eight seats and eight positions each, a mentor line and the way the work is judged, and terms that
// pass every check a listing's own text can pass. What only the owner can settle (the 40 or 36 hour
// week, and the lawful basis for an unpaid placement) is the only thing left held.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

import { ROLE_CATALOG, type CatalogRole } from '@/data/role-catalog';
import { HR_INTERN_MENTOR_LINE, HR_INTERN_REVIEW_LINE } from '@/data/hr-internship-lines';
import { SEED_ROWS } from '@/lib/hrms/catalogue-seed';
import { ENGAGEMENT_POLICIES, SENIOR_TITLE } from '@/lib/engagement-policy';
import { publicCompensation } from '@/lib/compensation-text';
import { HR_SPECIALISATION_LISTINGS, SEATS_PER_SPECIALISATION, SPEC_HOURS_PER_WEEK, checkInternshipTerms, mentorNamesSomebody } from '@/lib/recruitment/internship-terms';
import { internshipWeek, internshipListing } from '@/lib/recruitment/vacancy-register';
import { catalogueDraft } from '@/lib/recruitment/specialisation-plan';

const KEYS = SEED_ROWS.filter((s) => /^R(0[1-9]|1[0-7])$/.test(s.role_id)).map((s) => s.role_id);
const mapped = KEYS.map((k) => ({ key: k, m: HR_SPECIALISATION_LISTINGS[k] }));
const entry = (slug: string): CatalogRole[] => ROLE_CATALOG.filter((c) => c.slug === slug);
// Built from code points, so this file holds no arrow character itself.
const ARROWS = new RegExp('[' + String.fromCharCode(0x2190) + '-' + String.fromCharCode(0x21ff) + String.fromCharCode(0x27f0) + '-' + String.fromCharCode(0x27ff) + String.fromCharCode(0x2900) + '-' + String.fromCharCode(0x297f) + ']');
const EMOJI = /\p{Extended_Pictographic}/u;
const strings = (c: CatalogRole): string[] => Object.values(c).flatMap((v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []));

describe('the seventeen HR specialisation listings', () => {
  it('there are seventeen specialisations and every one maps to its own listing; R03 and R15 wait for the owner', () => {
    expect(KEYS).toHaveLength(17);
    for (const { key, m } of mapped) {
      expect(m, key).toBeTruthy();
      expect(m!.match, key).toBe(key === 'R03' || key === 'R15' ? 'close' : 'same');
    }
    const slugs = mapped.map(({ m }) => m!.slug);
    expect(new Set(slugs).size).toBe(17);
  });

  for (const { key, m } of mapped) {
    const slug = m ? m.slug : '';
    describe(key + ' ' + slug, () => {
      const found = entry(slug);
      const c = found[0];

      it('is in the role catalogue exactly once, as a People & Talent internship', () => {
        expect(found).toHaveLength(1);
        expect([c.departmentId, c.level, c.engagementType]).toEqual(['people', 'Intern', 'Internship']);
      });

      it('has eight seats and eight positions', () => {
        expect(SEATS_PER_SPECIALISATION).toBe(8);
        expect(c.noOfInterns).toBe(8);
        expect(c.openings).toBe(8);
      });

      it('says who mentors and how the work is judged, in what is assessed rather than who', () => {
        expect(c.reportingTo).toBe(HR_INTERN_MENTOR_LINE);
        expect(String(c.reportingTo).length).toBeLessThanOrEqual(200);
        const crit = c.evaluationCriteria || [];
        expect(crit.length).toBeGreaterThanOrEqual(2);
        expect(crit.length).toBeLessThanOrEqual(3);
        expect(crit[0]).toBe(HR_INTERN_REVIEW_LINE);
        for (const line of crit) {
          expect(line.trim().length).toBeGreaterThan(20);
          expect(line).toMatch(/[.]$/);
        }
      });

      it('is unpaid, and its title is not one the engagement rules would read as senior', () => {
        expect(publicCompensation({ slug: c.slug, level: c.level, engagementType: c.engagementType, salary: c.salary })).toBeNull();
        expect(SENIOR_TITLE.test(c.title)).toBe(false);
        expect(c.title).toMatch(/Intern$/);
      });

      it('carries no emoji and no arrow character', () => {
        for (const s of strings(c)) {
          expect(EMOJI.test(s), s).toBe(false);
          expect(ARROWS.test(s), s).toBe(false);
        }
      });

      it('passes every terms check its own text can pass; only the owner decisions remain', () => {
        const role = { ...catalogueDraft(c, '2026-12-25'), id: '11111111-1111-4111-8111-111111111111' };
        const week = internshipWeek(role);
        expect(week.internship).toBe(true);
        // At the specification's week, held only by the week itself, the unrecorded lawful basis and,
        // where the listing carries the shared mentor line, the mentor nobody has been named as yet.
        const spec = checkInternshipTerms(internshipListing(role, week.hoursPerWeek, null), SPEC_HOURS_PER_WEEK);
        const owner = ['Unpaid: record the lawful basis and classification for an unpaid placement before publishing.'];
        if (!mentorNamesSomebody(role.reportingTo)) owner.push('Name the mentor or supervisor. The listing says one will be appointed, not who.');
        const expected = [...owner];
        if (week.hoursPerWeek !== SPEC_HOURS_PER_WEEK) expected.unshift(week.hoursPerWeek + ' hours a week; the requirement is exactly ' + SPEC_HOURS_PER_WEEK + ', training included.');
        expect(spec.holds).toEqual(expected);
        // At the week the listing states, the owner decisions alone; with them recorded, nothing.
        expect(checkInternshipTerms(internshipListing(role, week.hoursPerWeek, null), week.hoursPerWeek || 0).holds).toEqual(owner);
        expect(checkInternshipTerms({ ...internshipListing(role, week.hoursPerWeek, 'Recorded by the owner.'), mentor: 'A named mentor in People and Talent' }, week.hoursPerWeek || 0).compliant).toBe(true);
      });
    });
  }

  it('the shared mentor line names nobody, so it never clears the terms check on its own', () => {
    expect(mentorNamesSomebody(HR_INTERN_MENTOR_LINE)).toBe(false);
    expect(mentorNamesSomebody('  ' + HR_INTERN_MENTOR_LINE.toUpperCase() + ' ')).toBe(false);
    expect(mentorNamesSomebody('')).toBe(false);
    expect(mentorNamesSomebody(null)).toBe(false);
    expect(mentorNamesSomebody('A named mentor in People and Talent')).toBe(true);
  });

  it('the review line is the internship policy\'s own measure', () => {
    const first = ENGAGEMENT_POLICIES.Intern.measuredBy.split(/(?<=[.])\s/)[0];
    expect(HR_INTERN_REVIEW_LINE).toBe(first);
  });

  it('employee relations and performance management say plainly what an intern never handles', () => {
    for (const slug of ['employee-relations-intern', 'performance-management-intern']) {
      const c = entry(slug)[0];
      const text = [c.about, ...c.responsibilities].join(' ');
      expect(text, slug).toMatch(/synthetic/i);
      expect(text, slug).toMatch(/anonymised/i);
      expect(text, slug).toMatch(/authorised/i);
    }
    expect(entry('employee-relations-intern')[0].about).toMatch(/never assigned to an intern/i);
    expect(entry('performance-management-intern')[0].about).toMatch(/authorised reviewer/i);
  });

  it('performance management is its own listing, not talent management again', () => {
    const pm = entry('performance-management-intern')[0];
    const tm = entry('talent-management-intern')[0];
    expect(tm, 'talent-management-intern is in the catalogue').toBeTruthy();
    expect(pm.title).not.toBe(tm.title);
    const shared = (pm.learningOutcomes || []).filter((x) => (tm.learningOutcomes || []).includes(x));
    expect(shared).toEqual([]);
  });
});

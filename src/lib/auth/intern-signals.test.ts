// An applied conversion out of an internship ends it; nothing else that a careless save can produce does.
//
// resolveIsIntern() is the one rule for "is this person an intern?". Arm 2 (2026-12-26) lets an
// APPLIED designation change on /admin/hr/promotions that set a non-intern employment type outrank
// the role the person was hired into. These tests pin the order of every arm, the cheap pre-check
// that decides when the conversion is worth reading, and that every reader that hands the rule a
// hired role also asks for the conversion.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';

// The conversion reader and people-under import the database module; nothing here may open one.
let execute: (q: any) => Promise<any> = async () => [];
vi.mock('@/lib/db', () => ({ db: { execute: (q: any) => execute(q) } }));

import {
  resolveIsIntern, needsConversionSignal, isConversionType, CONVERSION_EMPLOYMENT_TYPES,
} from '@/lib/auth/intern-signals';
import { readConversionFacts, readConversion } from '@/lib/auth/intern-conversion';
import { conversionKeepsEngaged } from '@/lib/workforce/people-under';

const hiredIntern = { seniority: 'Intern', employmentType: 'full_time' };

describe('arm 2: an applied conversion out of the internship', () => {
  it('ends the internship for an intern-level hire whose title no longer names one', () => {
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Lead, Talent Acquisition' })).toBe(true);
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Lead, Talent Acquisition', convertedToEmploymentType: 'Full-time' })).toBe(false);
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Operations Associate', convertedToEmploymentType: 'Part-time' })).toBe(false);
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Operations Associate', convertedToEmploymentType: 'Contract' })).toBe(false);
  });

  it('also ends an apprenticeship', () => {
    expect(resolveIsIntern({ seniority: 'Apprentice', designation: 'Support Engineer', convertedToEmploymentType: 'Full-time' })).toBe(false);
  });

  it('is not a further internship term', () => {
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Operations Associate', convertedToEmploymentType: 'Intern' })).toBe(true);
  });

  it('yields to a title or employment type that still names an internship', () => {
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Senior Recruitment Intern', convertedToEmploymentType: 'Full-time' })).toBe(true);
    expect(resolveIsIntern({ seniority: 'Intern', employmentType: 'Internship', designation: 'Recruiter', convertedToEmploymentType: 'Full-time' })).toBe(true);
  });

  it('never outranks the register calling them an intern', () => {
    expect(resolveIsIntern({
      ...hiredIntern, designation: 'Recruiter', classification: 'intern',
      classificationReviewedAt: '2026-12-01', convertedToEmploymentType: 'Full-time',
    })).toBe(true);
    expect(resolveIsIntern({
      ...hiredIntern, designation: 'Recruiter', classification: 'intern_unpaid',
      classificationReviewedAt: '2026-12-01', convertedToEmploymentType: 'Full-time',
    })).toBe(true);
  });

  it('accepts only the three conversion types, in any case, and nothing invented', () => {
    expect([...CONVERSION_EMPLOYMENT_TYPES].sort()).toEqual(['contract', 'full-time', 'part-time']);
    expect(isConversionType('FULL-TIME')).toBe(true);
    expect(isConversionType(' Part-time ')).toBe(true);
    expect(isConversionType('full_time')).toBe(false);
    expect(isConversionType('Permanent')).toBe(false);
    expect(isConversionType('')).toBe(false);
    expect(isConversionType(null)).toBe(false);
    expect(resolveIsIntern({ ...hiredIntern, designation: 'Recruiter', convertedToEmploymentType: 'Permanent' })).toBe(true);
  });
});

describe('the careless save is still not a graduation', () => {
  it('a reviewed "permanent" does not outrank an intern-level hire', () => {
    // /admin/hr/classification pre-selects the column default, so saving a country stamps this.
    expect(resolveIsIntern({
      ...hiredIntern, designation: 'Recruiter', classification: 'permanent', classificationReviewedAt: '2026-12-20',
    })).toBe(true);
  });

  it('a reviewed classification still settles a record with no hired role', () => {
    expect(resolveIsIntern({ designation: 'Research Intern', classification: 'permanent', classificationReviewedAt: '2026-12-20' })).toBe(false);
    expect(resolveIsIntern({ designation: 'Research Intern', classification: 'permanent' })).toBe(true);
  });

  it('the free text is still the last word for a hand-added record', () => {
    expect(resolveIsIntern({ designation: 'Internal Auditor' })).toBe(false);
    expect(resolveIsIntern({ designation: 'Design Intern' })).toBe(true);
    expect(resolveIsIntern(null)).toBe(false);
  });
});

describe('needsConversionSignal: the read happens only where it can change the answer', () => {
  it('asks for an intern-level hire whose own record no longer names an internship', () => {
    expect(needsConversionSignal({ ...hiredIntern, designation: 'Lead, Talent Acquisition' })).toBe(true);
    expect(needsConversionSignal({ seniority: 'Apprentice', designation: 'Support Engineer' })).toBe(true);
  });

  it('does not ask when the answer cannot move', () => {
    // Not an intern-level hire: the conversion cannot change a "no" and arm 5 already answers.
    expect(needsConversionSignal({ seniority: 'Mid', designation: 'Engineer' })).toBe(false);
    expect(needsConversionSignal({ designation: 'Engineer' })).toBe(false);
    // The register says intern: arm 1 decides first.
    expect(needsConversionSignal({ ...hiredIntern, designation: 'Recruiter', classification: 'intern' })).toBe(false);
    // The title still names an internship: arm 2 cannot fire.
    expect(needsConversionSignal({ ...hiredIntern, designation: 'Recruitment Intern' })).toBe(false);
    expect(needsConversionSignal(null)).toBe(false);
  });

  it('agrees with the rule: whenever it says no, the conversion changes nothing', () => {
    const cases = [
      { seniority: 'Mid', designation: 'Engineer' },
      { seniority: 'Intern', designation: 'Recruitment Intern' },
      { seniority: 'Intern', designation: 'Recruiter', classification: 'intern' },
      { designation: 'Design Intern' },
      { designation: 'Engineer', classification: 'permanent', classificationReviewedAt: '2026-12-01' },
    ];
    for (const c of cases) {
      expect(needsConversionSignal(c)).toBe(false);
      for (const t of ['Full-time', 'Part-time', 'Contract', 'Intern']) {
        expect(resolveIsIntern({ ...c, convertedToEmploymentType: t })).toBe(resolveIsIntern(c));
      }
    }
  });
});

describe('conversionKeepsEngaged: a graduate stays on their lead\'s list', () => {
  const internshipEnded = { reason: 'certificate' as const, endDate: '2026-11-30', source: 'offer' as const };

  it('keeps somebody converted after the internship ended', () => {
    expect(conversionKeepsEngaged({ type: 'Full-time', appliedOn: '2026-12-10' }, internshipEnded)).toBe(true);
    expect(conversionKeepsEngaged({ type: 'Contract', appliedOn: '2026-12-10' }, internshipEnded)).toBe(true);
  });

  it('keeps an open-ended role whose old offer end passes after the conversion', () => {
    expect(conversionKeepsEngaged({ type: 'Full-time', appliedOn: '2026-10-01' },
      { reason: 'end-date', endDate: '2026-11-30', source: 'offer' })).toBe(true);
  });

  it('lets a date HR set by hand after the conversion end the engagement', () => {
    expect(conversionKeepsEngaged({ type: 'Full-time', appliedOn: '2026-10-01' },
      { reason: 'end-date', endDate: '2026-11-30', source: 'override' })).toBe(false);
  });

  it('lets a contract\'s own end date end it', () => {
    expect(conversionKeepsEngaged({ type: 'Contract', appliedOn: '2026-10-01' },
      { reason: 'end-date', endDate: '2026-12-15', source: 'override' })).toBe(false);
  });

  it('keeps nobody for a further internship term, an unknown type or a missing date', () => {
    expect(conversionKeepsEngaged({ type: 'Intern', appliedOn: '2026-12-10' }, internshipEnded)).toBe(false);
    expect(conversionKeepsEngaged({ type: 'Permanent', appliedOn: '2026-12-10' }, internshipEnded)).toBe(false);
    expect(conversionKeepsEngaged({ type: 'Full-time', appliedOn: null }, internshipEnded)).toBe(false);
    expect(conversionKeepsEngaged(null, internshipEnded)).toBe(false);
    expect(conversionKeepsEngaged({ type: 'Full-time', appliedOn: '2026-12-10' }, null)).toBe(false);
  });
});

describe('every reader that hands the rule a hired role also asks for the conversion', () => {
  const READERS = [
    'src/lib/auth/workspace-access.ts',
    'src/lib/auth/intern-guard.ts',
    'src/lib/workforce/desk-role-grant.ts',
    'src/lib/workforce/desk-access.ts',
    'src/lib/workforce/org-desk.ts',
    'src/pages/admin/hr/portals.astro',
    // Who may be named an HR partner (J1), and who may be made accountable for a requirement (N1).
    'src/lib/hr/partner-register.ts',
    'src/lib/needs/requirement-register.ts',
  ];
  for (const rel of READERS) {
    it(rel, () => {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src).toMatch(/seniority/);
      expect(src).toMatch(/needsConversionSignal\(/);
      expect(src).toMatch(/convertedToEmploymentType/);
      expect(src).toMatch(/from '@\/lib\/auth\/intern-conversion'/);
    });
  }

  it('no other module passes a hired role into resolveIsIntern without the conversion', () => {
    // A new reader added later must either ask for the conversion or be listed here on purpose.
    const KNOWN = new Set([...READERS, 'src/lib/workforce/position-access.ts']);
    const out = String(execSync('git grep -l "resolveIsIntern(" -- src', { cwd: process.cwd() }));
    const files = out.split(/\r?\n/).map((s: string) => s.trim()).filter(Boolean)
      .filter((f: string) => !/\.test\.ts$/.test(f) && f !== 'src/lib/auth/intern-signals.ts');
    for (const f of files) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8');
      if (!/seniority/.test(src)) continue;
      expect(KNOWN.has(f), f + ' hands resolveIsIntern a hired role; read the conversion there too').toBe(true);
    }
  });
});

describe('the conversion read', () => {
  beforeEach(() => { execute = async () => []; });

  it('returns the latest applied conversion per record, with its day', async () => {
    let seen = '';
    execute = async (q: any) => {
      seen = JSON.stringify(q);
      return [
        { employee_id: '11111111-1111-4111-8111-111111111111', to_employment_type: 'Full-time', applied_on: '2026-12-10' },
      ];
    };
    const m = await readConversionFacts(['11111111-1111-4111-8111-111111111111', 'not-a-uuid']);
    expect(m && m.get('11111111-1111-4111-8111-111111111111')).toEqual({ type: 'Full-time', appliedOn: '2026-12-10' });
    expect(seen).toMatch(/state = 'applied'/);
    expect(seen).toMatch(/to_employment_type IS NOT NULL/);
  });

  it('answers null, never a conversion, when the read fails', async () => {
    execute = async () => { throw Object.assign(new Error('boom'), { cause: { code: '57014', message: 'canceling statement' } }); };
    expect(await readConversionFacts(['11111111-1111-4111-8111-111111111111'])).toBeNull();
    expect(await readConversion('11111111-1111-4111-8111-111111111111')).toBeNull();
  });

  it('answers null for a database without the register, silently', async () => {
    execute = async () => { throw Object.assign(new Error('x'), { cause: { code: '42P01', message: 'relation "hr_promotions" does not exist' } }); };
    expect(await readConversion('11111111-1111-4111-8111-111111111111')).toBeNull();
  });

  it('asks nothing for nobody', async () => {
    execute = async () => { throw new Error('must not be called'); };
    const m = await readConversionFacts([]);
    expect(m && m.size).toBe(0);
    expect(await readConversion('nope')).toBeNull();
  });
});

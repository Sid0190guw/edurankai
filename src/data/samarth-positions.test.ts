// The SAMARTH consulting positions: what may be published, and what job search will be told.
//
// Pure: no database. The publisher (src/lib/samarth/positions.ts) inserts these rows as they are, so
// a position that passes here is a row the roles table and the admin form both accept, an advert that
// keeps the content rules, and a JobPosting that claims only what the page prints.
import { describe, it, expect } from 'vitest';
import {
  SAMARTH_POSITIONS, SAMARTH_PRACTICES, SAMARTH_DEPARTMENT, SAMARTH_DEPARTMENT_ID, SAMARTH_LOCATION,
  SAMARTH_PAY_POLICY, SAMARTH_SELECTION, HIRING_STANDARD, samarthPayLine, samarthPositionBySlug,
  payRangeProblem, MAX_LAKH,
} from './samarth-positions';
import { SAMARTH_POSITION_CONTENT, type PositionContent } from './samarth-positions-content';
import { ROLE_CATALOG, CATALOG_DEPARTMENTS } from './role-catalog';
import { roleSchema } from '@/lib/validators';
import { violatesWorkModePolicy, isPanIndia } from '@/lib/work-mode';
import { isTraineeRole, publicCompensation } from '@/lib/compensation-text';
import { jobPostingJsonLd, statedRequirements, yearlyPay, jobPlaces, PAN_INDIA_CITIES } from '@/lib/job-posting';

const all = SAMARTH_POSITIONS;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

describe('the list', () => {
  it('has an Associate and a Principal in every practice, and nothing else', () => {
    expect(all.length).toBe(SAMARTH_PRACTICES.length * 2);
    for (const p of SAMARTH_PRACTICES) {
      const mine = all.filter((x) => x.practiceKey === p.key).map((x) => x.grade).sort();
      expect(mine, p.key).toEqual(['associate', 'principal']);
    }
    expect(Object.keys(SAMARTH_POSITION_CONTENT).sort()).toEqual(SAMARTH_PRACTICES.map((p) => p.key).sort());
  });

  it('gives every position its own slug and title', () => {
    expect(new Set(all.map((x) => x.slug)).size).toBe(all.length);
    expect(new Set(all.map((x) => norm(x.title))).size).toBe(all.length);
    for (const x of all) expect(samarthPositionBySlug(x.slug)).toBe(x);
  });

  it('stays out of the role catalogue, whose importer writes to every slug it finds', () => {
    const catalogSlugs = new Set(ROLE_CATALOG.map((r: any) => r.slug));
    const catalogTitles = new Set(ROLE_CATALOG.map((r: any) => norm(String(r.title))));
    for (const x of all) {
      expect(catalogSlugs.has(x.slug), x.slug).toBe(false);
      expect(catalogTitles.has(norm(x.title)), x.title).toBe(false);
    }
    expect(CATALOG_DEPARTMENTS.some((d) => d.id === SAMARTH_DEPARTMENT_ID)).toBe(false);
  });
});

describe('a row the database and the admin form accept', () => {
  it('passes the same schema the admin form saves through', () => {
    for (const x of all) {
      const r = roleSchema.safeParse({
        title: x.title, slug: x.slug, departmentId: x.departmentId, level: x.level, function: x.function,
        engagementType: x.engagementType, location: x.location, duration: x.duration, salary: x.salary,
        about: x.about, responsibilities: x.responsibilities, skills: x.skills, eligibility: x.eligibility,
      });
      expect(r.success, x.slug + ' ' + JSON.stringify(r.success ? '' : r.error.issues)).toBe(true);
    }
  });

  it('uses only labels that exist in every copy of the database', () => {
    for (const x of all) {
      // engagement_type is certain to hold only three labels; role_level holds these two.
      expect(['Full-Time', 'Internship', 'Apprenticeship']).toContain(x.engagementType);
      expect(['Mid', 'Lead']).toContain(x.level);
      expect(isTraineeRole(x as any)).toBe(false);
    }
    expect(SAMARTH_DEPARTMENT.id.length).toBeLessThanOrEqual(50);
    expect(SAMARTH_DEPARTMENT.icon.length).toBeLessThanOrEqual(50);
  });

  it('keeps every additive field inside its column', () => {
    for (const x of all) {
      expect(x.ext.reportingTo.length, x.slug).toBeLessThanOrEqual(200);
      expect(x.function.length, x.slug).toBeLessThanOrEqual(300);
    }
  });
});

describe('the place and the pay', () => {
  it('is in person, Pan India, and never claims remote or hybrid work', () => {
    for (const x of all) {
      expect(x.location).toBe(SAMARTH_LOCATION);
      expect(violatesWorkModePolicy(x.engagementType, x.level, x.location)).toBe(false);
    }
    expect(SAMARTH_LOCATION).toMatch(/^On-site/);
    expect(isPanIndia(SAMARTH_LOCATION)).toBe(true);
    expect(jobPlaces(SAMARTH_LOCATION)).toHaveLength(PAN_INDIA_CITIES.length);
  });

  it('prints the pay line as written, with no figure until one is approved', () => {
    for (const x of all) {
      expect(x.salary).toBe(SAMARTH_PAY_POLICY);
      expect(publicCompensation({ slug: x.slug, level: x.level, engagementType: x.engagementType, salary: x.salary })).toBe(SAMARTH_PAY_POLICY);
    }
    expect(yearlyPay(SAMARTH_PAY_POLICY)).toBeNull();
    expect(SAMARTH_PAY_POLICY.length).toBeLessThanOrEqual(100);
  });

  it('turns an approved range into a yearly salary that fits the column and the form', () => {
    const line = samarthPayLine(30, 45);
    expect(line.length).toBeLessThanOrEqual(100);
    expect(yearlyPay(line)).toEqual({ min: 3_000_000, max: 4_500_000 });
    expect(publicCompensation({ slug: all[0].slug, level: all[0].level, engagementType: all[0].engagementType, salary: line })).toBe(line);
    expect(yearlyPay(samarthPayLine(MAX_LAKH, MAX_LAKH))).not.toBeNull();
  });

  it('refuses a range that is not one', () => {
    expect(payRangeProblem(30, 45)).toBeNull();
    expect(payRangeProblem(45, 30)).toMatch(/lower figure/);
    expect(payRangeProblem(0, 30)).toMatch(/at least 1/);
    expect(payRangeProblem(30, MAX_LAKH + 1)).toMatch(/at most/);
    expect(payRangeProblem(Number.NaN, 30)).toMatch(/numbers/);
  });
});

describe('what job search is told', () => {
  const facts = (x: (typeof all)[number], pay: string | null) => ({
    slug: x.slug, title: x.title, engagementType: x.engagementType, level: x.level, location: x.location, pay,
    hours: 'Full time.', requirements: [...x.eligibility, ...(x.qualifications || [])],
    sections: [{ heading: 'About the role', text: x.about }, { heading: 'What you will do', items: x.responsibilities }],
    postedAt: '2026-12-22', closesAt: null, acceptsApplications: true, industry: 'Management consulting',
  });

  it('asks a Principal for ten years and a bachelor degree, and an Associate for the degree alone', () => {
    for (const x of all) {
      const s = statedRequirements(facts(x, null));
      expect(s.education?.category, x.slug).toBe('bachelor degree');
      expect(s.education?.experienceInstead, x.slug).toBe(false);
      expect(s.experienceMonths, x.slug).toBe(x.grade === 'principal' ? 120 : null);
    }
  });

  it('lists every city, and claims a salary only once one is set', () => {
    const x = all.find((p) => p.grade === 'principal')!;
    const before = jobPostingJsonLd(facts(x, SAMARTH_PAY_POLICY), Date.parse('2026-12-23'))!;
    expect(before.employmentType).toBe('FULL_TIME');
    expect(before.industry).toBe('Management consulting');
    expect(before.jobLocation).toHaveLength(PAN_INDIA_CITIES.length);
    expect(before.baseSalary).toBeUndefined();
    const after = jobPostingJsonLd(facts(x, samarthPayLine(60, 90)), Date.parse('2026-12-23'))!;
    expect((after.baseSalary as any).value).toMatchObject({ minValue: 6_000_000, maxValue: 9_000_000, unitText: 'YEAR' });
  });
});

describe('the content of the adverts', () => {
  // Organisations, products and bodies that must never be named. Word-bounded, so "Metadata" is not
  // "Meta" and "laws" is not "AWS". The languages the adverts may name are Python, R and SQL.
  const NAMES = [
    'Google', 'Microsoft', 'Excel', 'Power BI', 'Tableau', 'AutoCAD', 'MATLAB', 'SAP', 'Oracle', 'Salesforce', 'AWS',
    'Azure', 'OpenAI', 'ChatGPT', 'Anthropic', 'Claude', 'Gemini', 'Copilot', 'Meta', 'Nvidia', 'NVIDIA', 'McKinsey',
    'BCG', 'Bain', 'Deloitte', 'Accenture', 'PwC', 'EY', 'KPMG', 'Infosys', 'TCS', 'Wipro', 'RBI', 'SEBI', 'IRDAI',
    'PFRDA', 'NPCI', 'UPI', 'NITI', 'ISRO', 'DRDO', 'DGCA', 'HAL', 'NASA', 'ESA', 'WHO', 'ISO', 'Basel', 'Visa',
    'Mastercard', 'CIBIL', 'Amazon', 'Coursera', 'Razorpay', 'Vercel', 'Perplexity', 'Shopify', 'GeM', 'Ivy League',
    'IIT', 'IIM', 'NABARD', 'SIDBI', 'FSSAI', 'CDSCO', 'NABH', 'ICMR', 'AICTE', 'UGC', 'NAAC', 'NIRF', 'CBSE',
    'NSDC', 'Aadhaar', 'ONDC', 'IFRS', 'COSO', 'NIST', 'GDPR', 'PMP', 'PRINCE2', 'CFA', 'FRM', 'CISSP', 'CISA', 'CPA',
    'ACCA', 'SHRM', 'TOGAF', 'ITIL', 'COBIT', 'Stata', 'SPSS', 'Jira', 'Snowflake', 'Databricks', 'Qiskit',
  ];
  const BOASTS = /\b(best|leading global|world-class|top-tier|premier|elite|cutting-edge|unparalleled|certified|accredited|guaranteed?|number one|synergy|leverag\w*|holistic|ecosystem|best-in-class|thought leadership|renowned|prestigious|our clients|we have delivered|case studies show|track record)\b/i;
  const DEGREES = /\b(bachelor\w*|master's|masters|mba|phd|doctora\w*|postgraduate|degree\w*)\b/i;
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const ARROWS = /[←-⇿]/;

  const entries: { where: string; text: string }[] = [];
  for (const [key, pair] of Object.entries(SAMARTH_POSITION_CONTENT)) {
    for (const grade of ['associate', 'principal'] as const) {
      const c = pair[grade] as PositionContent;
      for (const [field, v] of Object.entries(c)) {
        const list = Array.isArray(v) ? v : [v];
        list.forEach((text, i) => entries.push({ where: key + '/' + grade + '.' + field + (Array.isArray(v) ? '[' + i + ']' : ''), text: String(text) }));
      }
    }
  }

  it('names no organisation, product or body', () => {
    const hits = entries.flatMap((e) => NAMES.filter((n) => new RegExp('(?<![A-Za-z])' + n.replace(/ /g, '\\s') + '(?![A-Za-z])').test(e.text)).map((n) => e.where + ': ' + n));
    expect(hits).toEqual([]);
  });

  it('makes no boast, and no claim about clients or results', () => {
    expect(entries.filter((e) => BOASTS.test(e.text)).map((e) => e.where + ': ' + e.text)).toEqual([]);
  });

  it('leaves years, degrees and pay to the hiring standard and the pay line', () => {
    expect(entries.filter((e) => /\d/.test(e.text)).map((e) => e.where)).toEqual([]);
    expect(entries.filter((e) => DEGREES.test(e.text)).map((e) => e.where + ': ' + e.text)).toEqual([]);
    // Amounts only: "salary survey data" is a reward consultant's tool, not a pay figure.
    expect(entries.filter((e) => /\b(INR|Rs|rupees?|lakhs?|crores?|LPA)\b|₹|%/i.test(e.text)).map((e) => e.where)).toEqual([]);
  });

  it('uses no emoji, arrow or decorative character', () => {
    expect(entries.filter((e) => EMOJI.test(e.text) || ARROWS.test(e.text) || /[^\x20-\x7E\n]/.test(e.text)).map((e) => e.where)).toEqual([]);
  });

  it('keeps every field within its count and length', () => {
    const LISTS: Record<string, [number, number, number]> = {
      responsibilities: [6, 8, 170], skills: [6, 9, 80], preferredSkills: [3, 5, 120], tools: [3, 6, 80],
      deliverables: [4, 6, 160], evaluationCriteria: [4, 6, 160], specialisations: [3, 5, 60], keywords: [6, 10, 60],
    };
    const bad: string[] = [];
    for (const [key, pair] of Object.entries(SAMARTH_POSITION_CONTENT)) {
      for (const grade of ['associate', 'principal'] as const) {
        const c = pair[grade];
        const w = key + '/' + grade;
        if (c.function.length > 200) bad.push(w + '.function');
        if (c.practiceFit.length > 200) bad.push(w + '.practiceFit');
        if (c.collaboratesWith.length > 200) bad.push(w + '.collaboratesWith');
        if (c.about.length > 850 || c.about.split('\n').length !== 2) bad.push(w + '.about');
        if (c.certifications && !/advantage/i.test(c.certifications)) bad.push(w + '.certifications is not marked as an advantage');
        for (const [f, [lo, hi, max]] of Object.entries(LISTS)) {
          const v = (c as any)[f] as readonly string[];
          if (v.length < lo || v.length > hi) bad.push(w + '.' + f + ' count ' + v.length);
          v.forEach((s, i) => { if (s.length > max) bad.push(w + '.' + f + '[' + i + '] length ' + s.length); });
        }
        for (const k of c.keywords) if (k !== k.toLowerCase()) bad.push(w + '.keywords ' + k);
      }
    }
    expect(bad).toEqual([]);
  });

  it('never repeats a duty, deliverable or measure in another practice', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const [key, pair] of Object.entries(SAMARTH_POSITION_CONTENT)) {
      for (const grade of ['associate', 'principal'] as const) {
        for (const f of ['responsibilities', 'deliverables', 'evaluationCriteria'] as const) {
          for (const s of pair[grade][f]) {
            const n = norm(s);
            const prev = seen.get(n);
            if (prev && !prev.startsWith(key + '/')) clashes.push(prev + ' = ' + key + '/' + grade + '.' + f);
            seen.set(n, key + '/' + grade + '.' + f);
          }
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it('gives every practice its own search phrases', () => {
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    for (const [key, pair] of Object.entries(SAMARTH_POSITION_CONTENT)) {
      for (const k of [...pair.associate.keywords, ...pair.principal.keywords]) {
        const prev = owner.get(k);
        if (prev && prev !== key) clashes.push(k + ': ' + prev + ', ' + key);
        owner.set(k, key);
      }
    }
    expect(clashes).toEqual([]);
  });
});

describe('the fixed terms', () => {
  it('states the owner\'s standard once per grade, on every advert of that grade', () => {
    for (const x of all) expect(x.eligibility[0]).toBe(HIRING_STANDARD[x.grade]);
  });

  it('keeps regulated work with the professionals the law requires', () => {
    for (const x of all) {
      const practice = SAMARTH_PRACTICES.find((p) => p.key === x.practiceKey)!;
      expect(x.ext.integrityNote).toBe(practice.regulated);
    }
  });

  it('charges nothing at any stage of selection', () => {
    expect(SAMARTH_SELECTION.map((s) => s.text).join(' ')).not.toMatch(/\bfee\b|\bpay us\b|\bpayment\b/i);
  });
});

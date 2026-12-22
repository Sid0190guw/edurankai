// src/data/samarth-positions.ts - THE CONSULTING POSITIONS SAMARTH IS HIRING FOR.
//
// The owner's instruction (21 December 2026): publish SAMARTH consulting positions on the careers
// portal in every practice area, open to everybody without an invitation, Pan India, paid at the top
// of the market, with Associates drawn from Ivy League or world top-100 universities and Principal
// Consultants from the senior ranks of the leading global consulting firms.
//
// Two positions per practice, and they are different jobs: the Associate does the analysis inside an
// engagement, the Principal owns the engagement. Nothing here is a placeholder or a duplicate written
// for search engines: every position is one the owner asked to staff, and each advert describes the
// work of its own practice (samarth-positions.test.ts checks that no two adverts share a duty).
//
// Rows reach the roles table through publishSamarthPositions() (src/lib/samarth/positions.ts), which
// inserts a missing slug and never touches an existing row, so an edit or a closure made in
// /admin/roles is never undone by this file. These positions are deliberately NOT in ROLE_CATALOG:
// the /admin/roles importer and its repair buttons write to every catalogue slug they find, and these
// rows belong to the SAMARTH publisher alone.
//
// What this file must never contain: a pay figure (pay is set by the owner at
// /admin/samarth/positions and then lives in roles.salary), the name of any company, university or
// public body other than the "Ivy League" the owner named, or a claim about past clients or results.
import type { CatalogDepartment, CatalogRole } from './role-catalog';
import { locationLabel } from '@/lib/work-mode';
import { SAMARTH_POSITION_CONTENT, type PositionContent } from './samarth-positions-content';

/** Bump when a position is added. The publisher records the version it last completed. */
export const SAMARTH_POSITIONS_VERSION = 1;

export const SAMARTH_DEPARTMENT_ID = 'samarth-consulting';

export const SAMARTH_DEPARTMENT: CatalogDepartment = {
  id: SAMARTH_DEPARTMENT_ID,
  name: 'SAMARTH Consulting',
  icon: 'briefcase',
  description:
    'Consulting positions in SAMARTH, the consulting practice of EduRankAI: strategy, operations, finance, technology, engineering, public policy and sector practices, with base cities across India.',
};

export type Grade = 'associate' | 'principal';

export interface SamarthPractice {
  key: string;
  name: string;
  /** What the practice covers, in one sentence. Printed on /samarth/careers. */
  scope: string;
  /** Work the law reserves to a licensed professional, which this practice never does itself. */
  regulated: string;
}

export const SAMARTH_PRACTICES: readonly SamarthPractice[] = [
  { key: 'strategy', name: 'Strategy and Corporate Development',
    scope: 'Growth strategy, portfolio and capital-allocation choices, market entry, business-model design, the commercial case for mergers and partnerships, and decision support for boards and founders.',
    regulated: 'Securities, legal and tax opinions are given only by the registered professionals the law requires.' },
  { key: 'operations', name: 'Operations and Supply Chain',
    scope: 'Procurement and sourcing, manufacturing and service operations, logistics and distribution networks, inventory, lean process improvement, and operations for retail and consumer goods.',
    regulated: '' },
  { key: 'finance', name: 'Finance, Transactions and Restructuring',
    scope: 'Financial planning and analysis, cost transformation, working capital, commercial and operational due diligence, business plans for lenders and investors, and restructuring plans.',
    regulated: 'Statutory audit, tax filings, statutory valuations, insolvency resolution and investment advice are delivered only by Chartered Accountants, registered valuers, insolvency professionals or registered investment advisers, as the law requires.' },
  { key: 'people', name: 'People and Organisation',
    scope: 'Organisation design, workforce planning, leadership and culture, performance and reward design, change management for large programmes, and the HR operating model.',
    regulated: 'Opinions on labour and employment law are given only by enrolled advocates.' },
  { key: 'marketing', name: 'Marketing, Sales and Pricing',
    scope: 'Customer and market research, pricing, go-to-market design, sales-force effectiveness, brand positioning and customer experience for consumer and business-to-business companies.',
    regulated: '' },
  { key: 'risk', name: 'Risk, Regulation and Compliance',
    scope: 'Enterprise risk, readiness for new regulation, internal-control design, data-protection readiness under Indian law, third-party risk, and governance reporting to boards.',
    regulated: 'Legal opinions are given only by enrolled advocates, and statutory audit only by registered auditors.' },
  { key: 'technology', name: 'Technology Strategy and Digital Transformation',
    scope: 'Technology strategy, architecture reviews, platform modernisation, neutral vendor selection, the digital operating model, and independent assurance of large technology programmes.',
    regulated: '' },
  { key: 'data-ai', name: 'Data, Analytics and Artificial Intelligence',
    scope: 'Data strategy, analytics that answer a stated question, deciding where machine learning is worth using, evaluation of AI systems, AI governance and responsible use of personal data.',
    regulated: '' },
  { key: 'cybersecurity', name: 'Cybersecurity and Digital Trust',
    scope: 'Security strategy, risk assessments, identity and access, incident readiness, secure architecture reviews, and planning the move to post-quantum cryptography.',
    regulated: 'Forensic findings intended for court are prepared with the qualified examiners and advocates the case requires.' },
  { key: 'engineering', name: 'Engineering and Manufacturing',
    scope: 'Product engineering reviews, plant and production-line design review, quality systems, reliability engineering, factory digitisation, and technology transfer from laboratory to production.',
    regulated: 'Statutory design approvals and safety certification are signed only by the licensed or chartered engineers and approved bodies the law requires.' },
  { key: 'energy', name: 'Energy, Climate and Sustainability',
    scope: 'Energy-transition strategy, assessment of renewable and storage projects, decarbonisation pathways, greenhouse-gas accounting, climate risk and sustainability reporting.',
    regulated: 'Assurance of sustainability reports is given only by the registered assurance providers the law requires.' },
  { key: 'infrastructure', name: 'Infrastructure, Transport and Cities',
    scope: 'Project preparation and feasibility, the commercial and technical side of public-private partnerships, transport planning, urban water and drainage, and asset management for public bodies.',
    regulated: 'Structural and statutory engineering sign-off is given only by licensed engineers, and legal structuring only by advocates.' },
  { key: 'healthcare', name: 'Healthcare and Life Sciences',
    scope: 'Hospital and clinic operations, health-system strategy for states and providers, health economics, digital health, and market access for medicines, devices and diagnostics.',
    regulated: 'Clinical judgements are made only by registered medical practitioners, and regulatory submissions are signed by the qualified persons the law requires.' },
  { key: 'agriculture', name: 'Agriculture and Food Systems',
    scope: 'Farm productivity, irrigation and water use, agricultural value chains and markets, food processing and cold chains, farmer producer organisations, and agricultural credit and insurance.',
    regulated: '' },
  { key: 'public-policy', name: 'Public Policy and Economics',
    scope: 'Policy design, programme evaluation, economic and cost-benefit analysis, regulatory impact assessment, public finance, and delivery capacity in central, state and local government.',
    regulated: '' },
  { key: 'financial-services', name: 'Financial Services',
    scope: 'Banking, lending, payments, insurance and capital markets: strategy, operations, credit and risk processes, customer journeys and programmes for regulatory change.',
    regulated: 'Regulated investment, insurance or credit advice to customers is given only by registered intermediaries, and legal opinions only by advocates.' },
  { key: 'education', name: 'Education and Skills',
    scope: 'Strategy and operations for universities, colleges, schools and skilling programmes: academic planning, outcome measurement, employability and the adoption of learning technology.',
    regulated: 'SAMARTH never advises an institution on its position in EduRankAI\'s own rankings, and education engagements are kept apart from the rankings team.' },
  { key: 'aerospace', name: 'Aerospace and Space',
    scope: 'Aerospace and space programmes: industrial strategy, supply-chain development, programme and certification readiness, satellite and launch markets, and technology roadmaps.',
    regulated: 'Airworthiness and space-safety approvals are given only by the authorities and approved organisations the law requires.' },
  { key: 'quantum-deep-tech', name: 'Quantum and Advanced Technology',
    scope: 'Quantum computing, communication and sensing, semiconductors, advanced materials and research commercialisation: technology assessment, roadmaps and the path from laboratory to market.',
    regulated: '' },
];

/**
 * The SAMARTH capability page (/samarth/services/<slug>, src/lib/samarth/catalog.ts) that describes
 * what each practice does for clients. Linked from the job adverts and /samarth/careers; the tests
 * check that every practice has one and that each slug is a real capability page.
 */
export const PRACTICE_SERVICE: Readonly<Record<string, string>> = {
  strategy: 'strategy-consulting', operations: 'operations-consulting', finance: 'financial-advisory',
  people: 'hr-consulting', marketing: 'marketing-consulting', risk: 'risk-and-compliance',
  technology: 'technology-consultancy', 'data-ai': 'data-and-analytics', cybersecurity: 'cybersecurity-architecture',
  engineering: 'manufacturing-transformation', energy: 'sustainability-consulting', infrastructure: 'infrastructure-advisory',
  healthcare: 'healthcare-consulting', agriculture: 'agriculture-consulting', 'public-policy': 'public-policy-consulting',
  'financial-services': 'financial-services-consulting', education: 'education-technology', aerospace: 'aerospace-consulting',
  'quantum-deep-tech': 'applied-research',
};

/* ------------------------------------------------------------------------------ the fixed terms */

/**
 * Every position is held in person from a base city the person chooses; src/lib/job-posting.ts lists
 * the cities. Written through locationLabel() so the "On site" filter on /careers/opportunities finds
 * these positions, and so no permanent role claims remote or hybrid work (src/lib/work-mode.ts).
 */
export const SAMARTH_LOCATION = locationLabel('on-site', 'Pan India: choose your base city');

/**
 * The pay line before the owner has set figures for a grade. The owner's instruction is pay at the
 * top of the market; the figure itself is not invented here. Once a range is saved at
 * /admin/samarth/positions it replaces this line in roles.salary, and job search shows it.
 */
export const SAMARTH_PAY_POLICY = 'Pay at the top of the market for the grade, stated in writing in your offer';

/** The pay line once the owner has approved a yearly range, in lakh rupees. */
export function samarthPayLine(minLakh: number, maxLakh: number): string {
  const f = (n: number) => String(Math.round(n * 100) / 100);
  return 'INR ' + f(minLakh) + ' LPA - ' + f(maxLakh) + ' LPA a year, at the top of the market for the grade';
}

/** The largest yearly figure the admin form accepts, in lakh rupees (10 crore). */
export const MAX_LAKH = 1000;

/** Validate a yearly range in lakh rupees. Returns an error sentence or null. */
export function payRangeProblem(minLakh: number, maxLakh: number): string | null {
  if (!Number.isFinite(minLakh) || !Number.isFinite(maxLakh)) return 'Enter both figures as numbers of lakh rupees a year.';
  if (minLakh < 1 || maxLakh < 1) return 'Each figure must be at least 1 lakh a year.';
  if (maxLakh > MAX_LAKH) return 'Each figure must be at most ' + MAX_LAKH + ' lakh (10 crore) a year.';
  if (minLakh > maxLakh) return 'The lower figure must not be larger than the upper figure.';
  return null;
}

export const GRADE_LABEL: Record<Grade, string> = { associate: 'Associate Consultant', principal: 'Principal Consultant' };

/** The hiring standard the owner set, word for word the same on every advert of a grade. */
export const HIRING_STANDARD: Record<Grade, string> = {
  associate:
    "A bachelor's or master's degree from an Ivy League university, or from a university ranked in the top 100 in the world, overall or for your subject, in a recognised global university ranking.",
  principal:
    '10+ years of consulting experience, including senior roles at a leading global management, strategy or engineering consulting firm, or recognised standing as one of the foremost practitioners in this field.',
};

const STANDARD_LINES: Record<Grade, readonly string[]> = {
  associate: [
    'Recent graduates and people with up to 4 years of work experience are both considered.',
    'Clear written and spoken English, and the ability to explain an analysis to a senior client in plain words.',
    'Willing to work in person from your base city and to travel to client sites across India.',
  ],
  principal: [
    "A bachelor's degree from a university of international standing.",
    'An advanced degree is common in this practice, but it is not required.',
    'A record of leading engagements from start to finish: the scoping, the team, the client relationship and the final recommendation.',
    'Willing to work in person from your base city and to travel to client sites across India.',
  ],
};

export const SAMARTH_REPORTING: Record<Grade, string> = {
  associate: 'The Principal Consultant who leads the engagement, and the head of the practice',
  principal: 'The head of SAMARTH Consulting',
};

/** Shown under "After you apply" on every SAMARTH advert, in this order. Free at every stage. */
export const SAMARTH_SELECTION: readonly { step: string; text: string }[] = [
  { step: 'Application review', text: 'Two consultants read your application, and you hear back within five working days either way.' },
  { step: 'A written case', text: 'A problem from the practice, done in your own time over two days. It takes about three hours.' },
  { step: 'Case interviews', text: 'Two conversations by video with consultants of the practice, each about one problem.' },
  { step: 'Final conversation', text: 'With the head of SAMARTH Consulting, about the work you want to do.' },
  { step: 'Checks', text: 'Your degree and past employment are verified, and two references are taken.' },
  { step: 'Offer', text: 'A written offer that states the grade, the base city and the yearly pay.' },
];

export const SAMARTH_FREE_NOTE =
  'Applying is free at every stage: there is no fee to register, apply, interview or be assessed, and no invitation or referral is needed.';

const instructions = (grade: Grade, practice: SamarthPractice) =>
  grade === 'associate'
    ? 'Make sure the résumé you link to names your degree, your university and the year you graduated, because the hiring standard above is checked first. In your written answers, describe a problem in ' +
      practice.name.toLowerCase() + ' that you would like to work on and how you would begin.'
    : 'In the résumé you link to, list the engagements you have led that you are free to describe, without client-confidential detail. In your written answers, describe the practice you would build in ' +
      practice.name.toLowerCase() + ' over your first two years.';

/* --------------------------------------------------------------------------------- the positions */

export interface SamarthPosition extends CatalogRole {
  practiceKey: string;
  practiceName: string;
  grade: Grade;
  /** The sub-areas of the practice, printed as "Areas of the practice". */
  practiceAreas: string[];
  ext: {
    preferredSkills: string[];
    tools: string[];
    deliverables: string[];
    evaluationCriteria: string[];
    reportingTo: string;
    collaboratesWith: string[];
    applicationInstructions: string;
    integrityNote: string;
  };
}

export const samarthSlug = (grade: Grade, practiceKey: string): string =>
  'samarth-' + (grade === 'associate' ? 'associate' : 'principal') + '-consultant-' + practiceKey;

function build(practice: SamarthPractice, grade: Grade, c: PositionContent): SamarthPosition {
  return {
    slug: samarthSlug(grade, practice.key),
    departmentId: SAMARTH_DEPARTMENT_ID,
    title: GRADE_LABEL[grade] + ', ' + practice.name,
    level: grade === 'associate' ? 'Mid' : 'Lead',
    function: c.function,
    engagementType: 'Full-Time',
    location: SAMARTH_LOCATION,
    duration: 'Permanent',
    salary: SAMARTH_PAY_POLICY,
    about: c.about + '\n' + 'You will report to ' + SAMARTH_REPORTING[grade].charAt(0).toLowerCase() + SAMARTH_REPORTING[grade].slice(1) + '.',
    responsibilities: [...c.responsibilities],
    skills: [...c.skills],
    eligibility: [HIRING_STANDARD[grade], c.practiceFit, ...STANDARD_LINES[grade]],
    isFeatured: false,
    keywords: [...c.keywords],
    qualifications: c.certifications ? [c.certifications] : [],
    perks: [
      'Pay at the top of the market for the grade, stated in writing before you accept.',
      'A base city of your choice from the cities listed on this page.',
    ],
    practiceKey: practice.key,
    practiceName: practice.name,
    grade,
    practiceAreas: [...c.specialisations],
    ext: {
      preferredSkills: [...c.preferredSkills],
      tools: [...c.tools],
      deliverables: [...c.deliverables],
      evaluationCriteria: [...c.evaluationCriteria],
      reportingTo: SAMARTH_REPORTING[grade],
      collaboratesWith: c.collaboratesWith ? [c.collaboratesWith] : [],
      applicationInstructions: instructions(grade, practice),
      integrityNote: practice.regulated,
    },
  };
}

export const SAMARTH_POSITIONS: readonly SamarthPosition[] = SAMARTH_PRACTICES.flatMap((p) => {
  const c = SAMARTH_POSITION_CONTENT[p.key];
  return c ? [build(p, 'associate', c.associate), build(p, 'principal', c.principal)] : [];
});

const BY_SLUG = new Map(SAMARTH_POSITIONS.map((p) => [p.slug, p]));

/** The advert for a SAMARTH position, or null when the slug is not one. */
export const samarthPositionBySlug = (slug: unknown): SamarthPosition | null => BY_SLUG.get(String(slug ?? '')) || null;

export const isSamarthPositionSlug = (slug: unknown): boolean => BY_SLUG.has(String(slug ?? ''));

export const gradeOfSlug = (slug: unknown): Grade | null => samarthPositionBySlug(slug)?.grade || null;

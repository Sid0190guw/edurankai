// "FIND YOUR STARTING POINT": the recommendation engine behind /samarth/start.
//
// It turns who you are, what you need, how big the problem is and (only if you choose to say) your
// budget and urgency into ONE recommended way to start, the reasons for it, and the options for
// later. PURE: no database, no network, nothing stored. The page renders the result server-side.
//
// RULES THAT ARE ENFORCED HERE, NOT LEFT TO COPY (tested in discovery.test.ts):
//   1. Smallest sufficient first. The recommendation is the smallest engagement that properly
//      addresses the need. Bigger options appear only under "later", as expansions.
//   2. Never the most expensive by default. The large enterprise package is recommended only for an
//      organisation-wide assessment by a large enterprise.
//   3. Fixed fees and scoped prices are kept apart. The consultation booking fee is fixed per
//      category and currency; packages have published prices; everything that is BUILT is quoted
//      after the consultation, because its cost depends on scope.
//   4. Every path starts with a registered consultation and a human consultant. This tool is not
//      advice and never says a request is accepted.
//   5. Budget and urgency are optional and only ever narrow the recommendation; they never raise it.

import { assessEligibility, packageByCode, priceLabel, type TurnoverBand, type NeedType, type PackageCode } from '@/lib/samarth/pricing';
import type { ApplicantCategory } from '@/lib/samarth/categories';
import type { SegmentId } from '@/lib/samarth/catalog';
import { segmentById } from '@/lib/samarth/audiences';

export type NeedKind =
  | 'advice' | 'assessment' | 'business' | 'website' | 'app' | 'mvp' | 'automation' | 'ai' | 'data'
  | 'modernise' | 'security' | 'research' | 'infrastructure' | 'industrial' | 'government' | 'venture';

export type Scale = 'one_question' | 'one_deliverable' | 'several_systems' | 'organisation';
export type Budget = 'not_said' | 'small_fixed' | 'one_project' | 'programme';
export type Urgency = 'not_said' | 'weeks' | 'quarter' | 'planning';

export const NEEDS: readonly { value: NeedKind; label: string }[] = [
  { value: 'advice', label: 'Advice or a second opinion on a technology question' },
  { value: 'assessment', label: 'An assessment of our technology and a roadmap' },
  { value: 'business', label: 'Strategy, operations, finance, people, marketing, risk or sustainability' },
  { value: 'website', label: 'A website' },
  { value: 'app', label: 'A web or mobile application, portal or internal tool' },
  { value: 'mvp', label: 'A first product (prototype or MVP) for a new venture' },
  { value: 'automation', label: 'Automating repetitive work' },
  { value: 'ai', label: 'An AI system or AI features' },
  { value: 'data', label: 'Data, dashboards or reporting' },
  { value: 'modernise', label: 'Modernising or moving an old system' },
  { value: 'security', label: 'A security review or security design' },
  { value: 'research', label: 'Research, simulation or scientific software' },
  { value: 'infrastructure', label: 'Computing, a data centre, a facility or energy' },
  { value: 'industrial', label: 'Factory, industrial automation or robotics' },
  { value: 'government', label: 'A government or public-sector project' },
  { value: 'venture', label: 'Building an AI venture with incubation support' },
];

export const SCALES: readonly { value: Scale; label: string }[] = [
  { value: 'one_question', label: 'One question or decision' },
  { value: 'one_deliverable', label: 'One clearly defined piece of work' },
  { value: 'several_systems', label: 'Several connected systems or teams' },
  { value: 'organisation', label: 'The whole organisation' },
];

export const BUDGETS: readonly { value: Budget; label: string }[] = [
  { value: 'not_said', label: 'Prefer not to say' },
  { value: 'small_fixed', label: 'A small, fixed budget' },
  { value: 'one_project', label: 'A budget for one project' },
  { value: 'programme', label: 'A programme budget across several phases' },
];

export const URGENCIES: readonly { value: Urgency; label: string }[] = [
  { value: 'not_said', label: 'Prefer not to say' },
  { value: 'weeks', label: 'Within weeks' },
  { value: 'quarter', label: 'This quarter' },
  { value: 'planning', label: 'Planning ahead' },
];

export const SEGMENT_CHOICES: readonly { value: SegmentId; label: string }[] = [
  { value: 'individuals', label: 'An individual or independent professional' },
  { value: 'startups', label: 'A startup or founder' },
  { value: 'small-businesses', label: 'A small or family-run business' },
  { value: 'growing-companies', label: 'A growing or mid-sized company' },
  { value: 'enterprises', label: 'A large enterprise' },
  { value: 'institutions', label: 'A school, university or research institution' },
  { value: 'nonprofits', label: 'A non-profit, foundation or association' },
  { value: 'government', label: 'A government body or public-sector organisation' },
];

export type PathModel = 'consultation_only' | 'fixed_fee' | 'fixed_scope' | 'phased' | 'procurement' | 'programme' | 'no_fee';

export interface StartingPointInput {
  segment: SegmentId | string;
  need: NeedKind | string;
  scale: Scale | string;
  turnover?: TurnoverBand | string;
  budget?: Budget | string;
  urgency?: Urgency | string;
}

export interface StartingPoint {
  firstStep: { title: string; detail: string };
  path: { title: string; detail: string; model: PathModel };
  /** A published consultancy package, when the path is one. Never a combination. */
  package: { code: PackageCode; label: string; price: string } | null;
  why: string[];
  later: string[];
  topics: string[];
  commercialNote: string;
  registerCategory: ApplicantCategory;
}

const isOneOf = <T extends string>(v: unknown, list: readonly { value: T }[]): v is T => list.some((x) => x.value === v);

const BUILD_NEEDS: readonly NeedKind[] = ['website', 'app', 'mvp', 'automation', 'ai', 'data', 'modernise', 'security', 'industrial'];

const TOPICS_FOR: Readonly<Record<NeedKind, string[]>> = {
  advice: ['technology-consultancy'],
  assessment: ['technology-consultancy'],
  business: ['strategy-consulting', 'operations-consulting', 'financial-advisory', 'marketing-consulting'],
  website: ['websites'],
  app: ['web-and-mobile-applications', 'enterprise-software'],
  mvp: ['mvp-development', 'web-and-mobile-applications'],
  automation: ['business-process-automation'],
  ai: ['ai-engineering', 'intelligent-systems'],
  data: ['data-and-analytics'],
  modernise: ['cloud-and-modernisation'],
  security: ['cybersecurity-architecture'],
  research: ['applied-research', 'research-infrastructure'],
  infrastructure: ['gpu-computing', 'data-centres', 'energy-technology', 'intelligent-infrastructure'],
  industrial: ['industrial-automation', 'manufacturing-transformation', 'robotics'],
  government: ['government-digital-infrastructure'],
  venture: ['mvp-development'],
};

const FIRST_STEP = {
  title: 'Register and book a consultation',
  detail: 'Every path starts here: registration, your details and requirements, the consultation booking fee for your category and currency (shown with any tax and its terms before you pay), then a call with a human consultant.',
};

const COMMERCIAL_NOTE = 'The consultation booking fee is fixed in advance for your applicant category and currency. Published packages have published prices. Anything that is built or delivered is quoted after the consultation, because its cost depends on its scope, and nothing is bought until you accept a quotation.';

function categoryFor(segment: SegmentId, need: NeedKind): ApplicantCategory {
  if (need === 'government') return 'government';
  return segmentById(segment)?.category || 'business';
}

/** The applicant category's package answer for an advice or assessment need. */
function packageFor(category: ApplicantCategory, turnover: TurnoverBand, need: NeedType): { code: PackageCode; label: string; price: string; reasons: string[]; alternatives: PackageCode[] } {
  const r = assessEligibility({ category, turnover, need });
  const p = packageByCode(r.recommended)!;
  return { code: p.code, label: p.label, price: priceLabel(p), reasons: r.reasons, alternatives: r.alternatives };
}

export function recommendStartingPoint(input: StartingPointInput): StartingPoint {
  const segment: SegmentId = isOneOf(input.segment, SEGMENT_CHOICES) ? input.segment : 'small-businesses';
  const need: NeedKind = isOneOf(input.need, NEEDS) ? input.need : 'advice';
  let scale: Scale = isOneOf(input.scale, SCALES) ? input.scale : 'one_question';
  const budget: Budget = isOneOf(input.budget, BUDGETS) ? input.budget : 'not_said';
  const urgency: Urgency = isOneOf(input.urgency, URGENCIES) ? input.urgency : 'not_said';
  const turnover = (['pre_revenue', 'upto_2cr', 'above_2cr', 'upto_usd1b', 'above_usd1b', 'not_disclosed'].includes(String(input.turnover)) ? input.turnover : 'not_disclosed') as TurnoverBand;
  const why: string[] = [];
  const later: string[] = [];
  const category = categoryFor(segment, need);
  const topics = TOPICS_FOR[need];

  // A small fixed budget narrows the scale; it never widens it (rule 5).
  if (budget === 'small_fixed' && (scale === 'several_systems' || scale === 'organisation')) {
    scale = 'one_deliverable';
    why.push('With a small fixed budget, the recommendation starts with one clearly defined piece of work rather than several systems at once.');
  }
  // Only a large enterprise asks an organisation-wide question of the enterprise package (rule 2).
  if (scale === 'organisation' && segment !== 'enterprises' && segment !== 'government' && segment !== 'institutions') {
    why.push('For an organisation of this size, an organisation-wide question is still best started as one defined assessment or project.');
  }

  const result = (path: StartingPoint['path'], pkg: StartingPoint['package']): StartingPoint => {
    if (urgency === 'weeks') later.push('Say at registration that the timing is tight. Timelines are confirmed by a consultant in the quotation; this tool does not promise one.');
    return { firstStep: FIRST_STEP, path, package: pkg, why, later, topics, commercialNote: COMMERCIAL_NOTE, registerCategory: category };
  };

  // Government and public bodies: the procurement route, whatever the need.
  if (segment === 'government' || need === 'government') {
    why.push('Government and public-sector work follows the contracting body\'s procurement, approval and statutory rules, so it is scoped and quoted per project.');
    later.push('Larger programmes are delivered in phases, each with its own approval.');
    const g = packageFor('government', turnover, 'government_project');
    return result({ title: 'A project scoped under your procurement rules', detail: 'After the consultation, the work is assessed against its project level and procurement route, then proposed and quoted. A proposal is never presented as an award.', model: 'procurement' }, { code: g.code, label: g.label, price: g.price });
  }

  // A venture with incubation support: SAMARTH X has no fee.
  if (need === 'venture') {
    why.push('SAMARTH X is a selective programme with no participation or incubation fee for builders of AI and intelligent systems. An expression of interest is an application for consideration, not admission.');
    later.push('If you want paid help regardless of selection, a startup consultancy or an MVP engagement is available separately.');
    return result({ title: 'Apply to SAMARTH X, and consult separately if you want paid help', detail: 'Apply through the SAMARTH X expression of interest. Selection is by review; the best six ventures in a cohort are incubated.', model: 'no_fee' }, null);
  }

  // One question, whatever the subject: the consultation, then at most the focused consultancy.
  if (need === 'advice' || scale === 'one_question') {
    why.push('One question is answered by the consultation itself, or by a focused consultancy if you want a written answer. You may need nothing more.');
    const p = packageFor(category, turnover, 'general');
    later.push('If the answer is that something should be built, it is quoted then as a fixed-scope assignment or in phases.');
    return result({ title: 'A consultation, then a focused answer if you want one', detail: 'Talk it through with a consultant. If you want the answer in writing, the focused general consultancy covers one defined question.', model: 'fixed_fee' }, { code: p.code, label: p.label, price: p.price });
  }

  // An assessment and roadmap: the published package for your category and size.
  if (need === 'assessment') {
    // Institutions and non-profits are not sized by business turnover bands: their assessment is the
    // focused consultancy now, and a full institution assessment is quoted individually.
    if (category === 'university' || category === 'research' || category === 'healthcare' || category === 'nonprofit') {
      const g = packageFor(category, turnover, 'general');
      why.push('An institution or non-profit assessment is scoped to the institution, not to a business turnover band, so a consultant quotes it after the consultation.');
      later.push('A full institution assessment and roadmap is quoted individually once its scope is clear.');
      return result({ title: 'A consultation, then an assessment quoted for your institution', detail: 'Start with the consultation. A focused written answer is available at the published price; a full assessment is quoted to fit the institution.', model: 'fixed_fee' }, { code: g.code, label: g.label, price: g.price });
    }
    const wide = scale === 'organisation' && segment === 'enterprises';
    const p = packageFor(category, turnover, wide ? 'enterprise_wide' : (segment === 'enterprises' || segment === 'growing-companies' ? 'project' : 'assessment'));
    why.push(...p.reasons);
    for (const alt of p.alternatives) { const a = packageByCode(alt); if (a) later.push('If the scope turns out wider: ' + a.label + ' (' + priceLabel(a) + ').'); }
    return result({ title: 'An assessment and roadmap from the published packages', detail: 'After the consultation, the assessment package that fits your category and size, at its published price. Its scope is confirmed by a consultant before you pay.', model: 'fixed_fee' }, { code: p.code, label: p.label, price: p.price });
  }

  // Management consulting: a diagnostic first, quoted on its own (one question went to the
  // consultation above). Never a technology package: those are priced for technology assessments.
  if (need === 'business') {
    why.push('A management question larger than one decision starts with a diagnostic: the problem measured and the options set out, quoted at a fixed price after the consultation.');
    later.push('Help in carrying out the chosen option is quoted in phases, only if you want it, and you can stop after any phase.');
    return result({ title: 'A diagnostic first, quoted after the consultation', detail: 'A bounded piece of work that measures the problem and compares the options, before any larger engagement is proposed.', model: 'fixed_scope' }, null);
  }

  // Research: a scoped proposal, feasibility first.
  if (need === 'research') {
    why.push('Research is scoped as a proposal: the question, method and data first, then a feasibility study before longer work.');
    later.push('Longer research is quoted in phases, with results reported including their uncertainty.');
    return result({ title: 'A feasibility study, quoted after the consultation', detail: 'A bounded study that tests whether the research question can be answered with the data and methods available.', model: 'fixed_scope' }, null);
  }

  // Infrastructure: feasibility before any design or purchase.
  if (need === 'infrastructure') {
    why.push('Infrastructure needs site, power, workload and feasibility work before any figure is meaningful.');
    later.push('Design, procurement and installation follow as separate phases; construction and regulated work go through licensed partners.');
    return result({ title: 'A feasibility or workload study first', detail: 'After the consultation, a study of workloads, site and constraints, quoted on its own, before anything is designed or bought.', model: 'phased' }, null);
  }

  // Everything that is built (rule 3): quoted, never a consultancy package.
  if (BUILD_NEEDS.includes(need)) {
    if (scale === 'one_deliverable') {
      why.push('One clearly defined piece of work is quoted at a fixed price after the consultation, so you know the cost before anything starts.');
      if (need === 'mvp') why.push('For a new product, the first version is the smallest one that tests the idea.');
      later.push('Further features, phases or a support agreement are quoted only if you want them.');
      return result({ title: 'One fixed-scope assignment', detail: 'After the consultation, the work is written up as a defined scope with a fixed price, deliverables and exclusions.', model: 'fixed_scope' }, null);
    }
    if (scale === 'several_systems' || segment !== 'enterprises') {
      why.push('Work that spans several systems or teams is delivered in phases, each quoted and approved separately, so you can stop after any phase with something usable.');
      later.push('Milestone payments can be written into each phase, and a maintenance and support agreement can follow go-live.');
      return result({ title: 'Phased delivery, starting with the most valuable phase', detail: 'Discovery first, then the change that matters most, each phase quoted on its own.', model: 'phased' }, null);
    }
    why.push('Organisation-wide work for a large enterprise is contracted as a programme of phases with milestones, under your procurement and security requirements.');
    later.push('An enterprise-wide assessment package is available if the priorities are not yet clear.');
    return result({ title: 'A phased programme with milestones', detail: 'After the consultation and a discovery phase, the programme is quoted phase by phase with milestone payments.', model: 'programme' }, null);
  }

  return result({ title: 'A consultation', detail: 'A consultant will help you work out the right next step.', model: 'consultation_only' }, null);
}

/** Read the form on /samarth/start. Unknown values fall back to the defaults above. */
export function startingPointFromQuery(get: (k: string) => string | null): StartingPointInput | null {
  const segment = get('who');
  const need = get('need');
  if (!segment || !need) return null;
  return { segment, need, scale: get('scale') || 'one_question', turnover: get('turnover') || 'not_disclosed', budget: get('budget') || 'not_said', urgency: get('urgency') || 'not_said' };
}

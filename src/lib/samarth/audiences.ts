// WHO SAMARTH WORKS WITH: one discovery pathway per kind of client, from an individual to a
// national government. PURE DATA, rendered by /samarth/for and /samarth/for/<segment>.
//
// These are pathways, not packages. Every page says what people of that size usually come with,
// the SMALLEST sensible way to start, how pricing works for them, and what to prepare. Nobody is
// steered towards a bigger engagement than their problem needs, and anyone may ask for anything.
//
// COPY RULES (src/lib/samarth/discovery.test.ts): no emoji or arrows, no company names, no claim of
// a past client, case study, certification or award, no affordability claim, no invented amount.

import type { ApplicantCategory } from '@/lib/samarth/categories';
import type { PackageCode } from '@/lib/samarth/pricing';
import type { SegmentId } from '@/lib/samarth/catalog';

export interface Segment {
  id: SegmentId;
  /** Short name for menus and cards. */
  name: string;
  /** Where the segment's page lives. Government has its own long-standing page. */
  href: string;
  /** Page title, before the site suffix. */
  title: string;
  h1: string;
  /** Meta description, at most 160 characters. */
  description: string;
  lead: string;
  whoFits: string[];
  needs: { title: string; detail: string; topic: string }[];
  /** The smallest sensible ways to begin, smallest first. */
  startingPoints: { title: string; detail: string }[];
  commercial: string[];
  /** Published packages that can apply. Prices come from pricing.ts, never from here. */
  packages: PackageCode[];
  prepare: string[];
  faq: { q: string; a: string }[];
  /** The applicant category the registration form starts on. */
  category: ApplicantCategory;
}

const FEE_LINE = 'Every engagement starts with a consultation booking fee, fixed for your applicant category and currency, and shown with any tax and its terms before you pay.';
const QUOTE_LINE = 'Anything after the consultation is quoted separately, with its own scope, price and terms. You decide whether to go ahead.';

export const SEGMENTS: readonly Segment[] = [
  {
    id: 'individuals', name: 'Individuals and professionals', href: '/samarth/for/individuals',
    title: 'Technology Help for Individuals',
    h1: 'Technical help for individuals and independent professionals',
    description: 'Technical consultation, research help and small builds for individuals, freelancers and independent professionals, in any country.',
    lead: 'You do not need to be an organisation to work with SAMARTH. Individuals bring a technical question, a research problem, a website they need, or an idea they want to test, and talk to a human consultant about it.',
    whoFits: ['Independent professionals and freelancers', 'Researchers and students working on their own projects', 'Aspiring founders before a company exists', 'Specialists who need a second technical opinion'],
    needs: [
      { title: 'A second opinion on a technical decision', detail: 'Which approach, platform or architecture fits, before you spend money on it.', topic: 'technology-consultancy' },
      { title: 'A professional website', detail: 'A clear, fast site for your practice, portfolio or service.', topic: 'websites' },
      { title: 'Testing an idea for a product', detail: 'Whether it is feasible and what a first version would need.', topic: 'mvp-development' },
      { title: 'Research and computing help', detail: 'Modelling, analysis or research software for a project of your own.', topic: 'applied-research' },
      { title: 'A pricing or go-to-market decision', detail: 'What to charge, who to sell to first and how to reach them, for a practice or a venture.', topic: 'marketing-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'One call with a consultant about your question. You may need nothing more.' },
      { title: 'Focused consultancy on one question', detail: 'A written answer to one defined technical question, at the published general-consultancy price.' },
      { title: 'One small, fixed-scope job', detail: 'A website or a prototype, quoted at a fixed price after the consultation.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'Individuals register in their own name; no company details are needed.'],
    packages: ['general'],
    prepare: ['Your question or idea in a few sentences', 'Anything you have already tried', 'Links to any documents, designs or code you want us to see'],
    faq: [
      { q: 'Can I work with SAMARTH as an individual?', a: 'Yes. Choose "Individual" when you register. The consultation works the same way as for an organisation.' },
      { q: 'Is the consultation advice or a sales call?', a: 'It is a working session with a human consultant about your problem. If the answer is that you need nothing further, you will be told so.' },
      { q: 'I want to start a company. Is SAMARTH X for me?', a: 'SAMARTH X is a selective programme with no fee for builders of AI and intelligent systems. You can apply to it separately, or start with a consultation about your idea.' },
    ],
    category: 'individual',
  },
  {
    id: 'startups', name: 'Startups and founders', href: '/samarth/for/startups',
    title: 'Product Development for Startups',
    h1: 'Product, engineering and technical advice for startups',
    description: 'Product discovery, MVP development, architecture and technical advice for founders and startups at pre-seed, seed and growth stage.',
    lead: 'Early-stage companies need the smallest product that proves the idea, built in a way that can grow if it works. SAMARTH helps founders decide what to build first, builds it, and gives technical judgement where the team does not yet have it.',
    whoFits: ['Founders before or just after incorporation', 'Pre-seed and seed-stage startups', 'Growth-stage startups adding AI or scaling their platform', 'Teams without a technical co-founder'],
    needs: [
      { title: 'Deciding what to build first', detail: 'Product discovery and a first-version scope that tests the idea.', topic: 'mvp-development' },
      { title: 'Building the first version', detail: 'An MVP or a web or mobile application you own.', topic: 'web-and-mobile-applications' },
      { title: 'Adding AI to the product', detail: 'Model choice, evaluation and integration that holds up in production.', topic: 'ai-engineering' },
      { title: 'Technical due diligence', detail: 'An independent view of architecture and code before investment or acquisition.', topic: 'technology-transfer' },
      { title: 'A business plan investors can test', detail: 'An integrated financial model and plan, with every assumption visible.', topic: 'financial-advisory' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Talk through the idea and the technical risks with a consultant.' },
      { title: 'Focused or startup consultancy', detail: 'One defined question, or a review of the product, technology and build sequence, at the published price.' },
      { title: 'A fixed-scope prototype or first version', detail: 'Quoted at a fixed price; later phases are quoted only if you continue.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'SAMARTH takes no equity for paid work. Equity is only ever discussed inside SAMARTH X, in writing, and never taken automatically.'],
    packages: ['general', 'startup_general', 'startup_venture'],
    prepare: ['The problem and who has it', 'What potential users have told you', 'Your budget and timeline for a first version'],
    faq: [
      { q: 'We are pre-revenue. Can we still work with SAMARTH?', a: 'Yes. Pre-revenue startups have a published startup consultancy, and a first version can be quoted as one fixed-scope assignment.' },
      { q: 'Do you take equity?', a: 'Not for paid work. SAMARTH X is the only route in which an equity arrangement can exist, and only in a written agreement.' },
      { q: 'Can you work with our own developers?', a: 'Yes. Many engagements are joint, with SAMARTH filling the gaps your team has.' },
    ],
    category: 'startup',
  },
  {
    id: 'small-businesses', name: 'Small businesses', href: '/samarth/for/small-businesses',
    title: 'Technology Help for Small Businesses',
    h1: 'Technology help for small and family-run businesses',
    description: 'Websites, business software, workflow automation, IT advice and modernisation for small businesses, shops, practices and family firms.',
    lead: 'A small business does not need an enterprise transformation programme. It needs the one change that saves the most time or brings in the most customers, done properly and handed over so it keeps working. SAMARTH starts there.',
    whoFits: ['Shops, practices, agencies and service firms', 'Family-owned and owner-managed businesses', 'Small manufacturers and workshops', 'Local businesses that sell online or want to'],
    needs: [
      { title: 'A website that brings enquiries', detail: 'A clear, fast site that works on phones and appears in search.', topic: 'websites' },
      { title: 'Less manual work', detail: 'Automating one repetitive process, such as orders, invoices or reports.', topic: 'business-process-automation' },
      { title: 'Business software that fits', detail: 'A booking system, customer portal or internal tool built for how you work.', topic: 'web-and-mobile-applications' },
      { title: 'Advice on systems and costs', detail: 'Which software to use, what to stop paying for, and what is worth automating.', topic: 'technology-consultancy' },
      { title: 'Moving off an old system', detail: 'Modernising or moving a system that is costly or fragile.', topic: 'cloud-and-modernisation' },
      { title: 'Lower costs and steadier cash', detail: 'Where time, stock and money are lost, and the few changes that recover most of it.', topic: 'operations-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Describe the problem; a consultant tells you what is worth doing first.' },
      { title: 'Focused consultancy', detail: 'One defined question answered in writing, at the published general-consultancy price.' },
      { title: 'One fixed-scope job', detail: 'A website, one automated process or one small tool, quoted at a fixed price.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'A full business and technology assessment is available as a published package if you want one, but you never need it to get help with a single problem.'],
    packages: ['general', 'micro'],
    prepare: ['The one problem you most want solved', 'The software and tools you use today', 'Roughly how much time the problem costs each week'],
    faq: [
      { q: 'Is SAMARTH only for large organisations?', a: 'No. Small businesses are a core part of who SAMARTH works with, and most start with one small, fixed-scope piece of work.' },
      { q: 'Do I have to buy a package?', a: 'No. Packages are optional. Many small businesses only need a consultation and one fixed-scope job.' },
      { q: 'Will I be able to run what you build?', a: 'That is part of every brief. You get access to everything and a guide for your team.' },
    ],
    category: 'business',
  },
  {
    id: 'growing-companies', name: 'Growing and mid-sized companies', href: '/samarth/for/growing-companies',
    title: 'Technology Partner for Growing Companies',
    h1: 'Technology for growing and mid-sized companies',
    description: 'Integrated platforms, automation, data and analytics, cloud modernisation and IT consulting for growing and mid-market companies.',
    lead: 'Growing companies outgrow the tools that got them started. Spreadsheets become systems, teams need one version of the truth, and old software starts to hold the business back. SAMARTH helps decide what to change first and delivers it in phases.',
    whoFits: ['Companies adding teams, sites or product lines', 'Mid-market firms replacing spreadsheets with systems', 'Manufacturers and distributors connecting operations', 'Service firms adding customer portals or automation'],
    needs: [
      { title: 'One system across teams', detail: 'Integrated business applications and workflows instead of disconnected tools.', topic: 'enterprise-software' },
      { title: 'Reports people trust', detail: 'Data platforms and dashboards from the data you already hold.', topic: 'data-and-analytics' },
      { title: 'Automation at scale', detail: 'Removing repetitive work across several processes.', topic: 'business-process-automation' },
      { title: 'Modernising and moving systems', detail: 'Cloud migration and modernisation done in safe steps.', topic: 'cloud-and-modernisation' },
      { title: 'AI where it pays off', detail: 'Finding where AI genuinely helps, and building it properly.', topic: 'ai-engineering' },
      { title: 'An organisation for the next stage', detail: 'Structure, roles, grades and HR processes that keep up with growth.', topic: 'hr-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Set out the priorities and constraints with a consultant.' },
      { title: 'Focused consultancy or a project package', detail: 'One defined question, or consultancy for one defined project at the published price.' },
      { title: 'A first phase', detail: 'The highest-value change delivered first, with later phases quoted separately.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'Larger work is delivered in phases with milestone payments, and a support agreement after go-live if you want one.'],
    packages: ['general', 'medium'],
    prepare: ['Your main systems and who uses them', 'The problems that cost the most time or money', 'Budget and timing for the next twelve months'],
    faq: [
      { q: 'Can we start with one problem rather than a full programme?', a: 'Yes, and that is usually the better start. Phases after the first are quoted only when you are ready.' },
      { q: 'Do you replace our existing software?', a: 'Only where replacing it is clearly better. Integration is often cheaper.' },
    ],
    category: 'business',
  },
  {
    id: 'enterprises', name: 'Large enterprises', href: '/samarth/for/enterprises',
    title: 'Enterprise Technology and AI Engineering',
    h1: 'Engineering and intelligent systems for large enterprises',
    description: 'Enterprise architecture, complex integration, AI and intelligent systems, advanced computing and large-scale implementation for established enterprises.',
    lead: 'Established enterprises need technology partners who can work inside their governance, security and procurement, and who deliver measurable change in bounded phases rather than open-ended programmes.',
    whoFits: ['Large companies and groups in any industry', 'Multinationals working across jurisdictions', 'Manufacturers and industrial groups', 'Enterprises with research and engineering ambitions'],
    needs: [
      { title: 'Enterprise architecture and integration', detail: 'Systems that many teams share, integrated and governed.', topic: 'enterprise-software' },
      { title: 'AI and intelligent systems in production', detail: 'Evaluation-led AI with human oversight of consequential decisions.', topic: 'intelligent-systems' },
      { title: 'Advanced computing', detail: 'GPU capacity, data centres and computing strategy.', topic: 'gpu-computing' },
      { title: 'Manufacturing and industrial transformation', detail: 'Connected, measured, automated operations.', topic: 'manufacturing-transformation' },
      { title: 'Research and technology transfer', detail: 'Turning research into products and acquiring technology safely.', topic: 'technology-transfer' },
      { title: 'Strategy and portfolio decisions', detail: 'Growth, market entry, capital allocation and the commercial case for acquisitions.', topic: 'strategy-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Frame the problem and the constraints with a consultant.' },
      { title: 'A project package', detail: 'Consultancy for one defined project at the published price, before any enterprise-wide work.' },
      { title: 'An enterprise-wide assessment, if the problem is enterprise-wide', detail: 'Only when the question genuinely spans the organisation.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'Implementation is contracted in phases with milestones, under your procurement and security requirements.'],
    packages: ['medium', 'large'],
    prepare: ['The business outcome you need and how it is measured', 'The systems and teams involved', 'Your procurement, security and data-residency requirements'],
    faq: [
      { q: 'Can you work within our vendor and security processes?', a: 'Yes. Procurement, security review and data-protection requirements are recorded at registration and respected in every quotation.' },
      { q: 'Do we have to start with an enterprise-wide engagement?', a: 'No. Most enterprises start with one defined project. The enterprise-wide package exists for questions that are genuinely organisation-wide.' },
    ],
    category: 'enterprise',
  },
  {
    id: 'institutions', name: 'Schools, universities and research institutions', href: '/samarth/for/institutions',
    title: 'Technology for Universities and Institutions',
    h1: 'Systems and research capability for schools, universities and research institutions',
    description: 'Institutional systems, learning platforms, research computing and digital transformation for schools, colleges, universities and laboratories.',
    lead: 'EduRankAI builds learning, assessment and institutional platforms of its own. SAMARTH brings that experience to institutions of every size, from a single school to a multi-campus university or a national laboratory.',
    whoFits: ['Schools and colleges', 'Public and private universities', 'Research institutes and laboratories', 'Hospitals and health services with teaching or research roles'],
    needs: [
      { title: 'Institutional systems', detail: 'Admissions, records, examinations, fees and learning in one coherent set of systems.', topic: 'education-technology' },
      { title: 'Research computing', detail: 'Shared computing, virtual laboratories and research data platforms.', topic: 'research-infrastructure' },
      { title: 'Applied research partnerships', detail: 'Simulation, modelling and research software engineering.', topic: 'applied-research' },
      { title: 'Institutional data and reporting', detail: 'Dashboards and regulatory reporting from data you already hold.', topic: 'data-and-analytics' },
      { title: 'Hospital and health service planning', detail: 'Service planning, patient flow and costing for hospitals and health services.', topic: 'healthcare-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Discuss the institution\'s priorities with a consultant.' },
      { title: 'One system first', detail: 'The system that removes the most manual work, quoted on its own.' },
      { title: 'An institution assessment and roadmap', detail: 'Where several systems need to change together.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'Public institutions can pay against an invoice and contract under their own procurement rules.'],
    packages: ['general', 'custom'],
    prepare: ['How admissions, teaching, examinations and records run today', 'The systems in use and who maintains them', 'Funding cycles and procurement rules'],
    faq: [
      { q: 'Does SAMARTH award degrees or accredit institutions?', a: 'No. EduRankAI is a technology company. Institutions and accredited partners award credentials; SAMARTH builds and advises.' },
      { q: 'We are a small school. Is this for us?', a: 'Yes. A small school usually starts with one system or a consultation, not a transformation programme.' },
    ],
    category: 'university',
  },
  {
    id: 'nonprofits', name: 'Non-profits, foundations and associations', href: '/samarth/for/nonprofits',
    title: 'Technology for Non-profits and Foundations',
    h1: 'Technology for non-profits, foundations and associations',
    description: 'Websites, data, automation and systems for NGOs, foundations, professional associations, federations and development organisations.',
    lead: 'Mission-driven organisations need technology that is simple to run with a small team and a tight budget, and that shows funders and members what the work achieves. SAMARTH scopes work to the size of the problem.',
    whoFits: ['Charities and NGOs', 'Foundations and trusts', 'Professional associations and federations', 'International development organisations'],
    needs: [
      { title: 'A clear website and member pages', detail: 'Information, events and enquiries in one place.', topic: 'websites' },
      { title: 'Programme data and impact reporting', detail: 'Collecting and reporting what programmes achieve.', topic: 'data-and-analytics' },
      { title: 'Less administration', detail: 'Automating membership, grants or volunteer processes.', topic: 'business-process-automation' },
      { title: 'Member or beneficiary portals', detail: 'Applications and portals people can use on a phone.', topic: 'web-and-mobile-applications' },
      { title: 'Programme evaluation', detail: 'Measuring what a programme changes, with methods funders can check.', topic: 'public-policy-consulting' },
    ],
    startingPoints: [
      { title: 'A consultation only', detail: 'Talk through the need with a consultant.' },
      { title: 'Focused consultancy', detail: 'One defined question answered in writing, at the published price.' },
      { title: 'One fixed-scope job', detail: 'A website, a portal or one automated process, quoted at a fixed price.' },
    ],
    commercial: [FEE_LINE, QUOTE_LINE, 'Grant-funded work can be quoted to match the grant\'s phases and reporting.'],
    packages: ['general'],
    prepare: ['Your programmes and who you serve', 'The tools and data you use today', 'Funding constraints and reporting requirements'],
    faq: [
      { q: 'Do you offer special terms for non-profits?', a: 'Quotations are scoped to the size of the problem. Any fee arrangement is stated in the quotation; nothing is assumed in advance.' },
      { q: 'Can you work with our volunteers?', a: 'Yes. Handover and training are written for the people who will actually run the system.' },
    ],
    category: 'nonprofit',
  },
  {
    id: 'government', name: 'Government and public sector', href: '/samarth/government',
    title: 'Government Technology', h1: 'Government and public sector',
    description: 'Digital governance and public digital infrastructure for government bodies at every level, in any country.',
    lead: 'Local, district, state, national and international public bodies, under their procurement and statutory rules.',
    whoFits: [], needs: [], startingPoints: [], commercial: [], packages: ['government'], prepare: [], faq: [],
    category: 'government',
  },
];

/** Segments with a page of their own under /samarth/for. Government keeps /samarth/government. */
export const SEGMENT_PAGES: readonly Segment[] = SEGMENTS.filter((s) => s.href.startsWith('/samarth/for/'));

export function segmentById(id: unknown): Segment | null {
  return SEGMENTS.find((s) => s.id === id) || null;
}

export function segmentBySlug(slug: unknown): Segment | null {
  return SEGMENT_PAGES.find((s) => s.href === '/samarth/for/' + String(slug || '')) || null;
}

/** The pathway an applicant category belongs to, for analytics and the starting-point tool. */
export function segmentForCategory(category: unknown): SegmentId {
  switch (category) {
    case 'individual': return 'individuals';
    case 'startup': return 'startups';
    case 'business': return 'small-businesses';
    case 'enterprise': return 'enterprises';
    case 'university': case 'research': case 'healthcare': return 'institutions';
    case 'nonprofit': return 'nonprofits';
    case 'government': case 'intergovernmental': case 'public_sector': return 'government';
    default: return 'small-businesses';
  }
}

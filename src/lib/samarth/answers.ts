// QUESTIONS CLIENTS ASK BEFORE ENGAGING: rendered on /samarth/questions with FAQPage structured data.
// PURE DATA.
//
// Each answer must stand on its own: someone who reads only that answer, here or quoted in a search
// result, gets a correct and complete reply. The planning guides give general, honest guidance first
// and describe SAMARTH's own approach second; they never promise an outcome, a ranking or a price.
//
// Anything stated about how SAMARTH works must match the software: the consultation workflow in
// catalog.ts (CONSULTATION_PROCESS), the fee rules in fees.ts, the engagement records in
// engagements.ts. COPY RULES as the rest of SAMARTH (src/lib/samarth/discovery.test.ts).

export interface Answer {
  id: string;
  q: string;
  a: string[];
  links: { label: string; href: string }[];
}

export interface AnswerGroup {
  id: string;
  title: string;
  answers: Answer[];
}

export const ANSWER_GROUPS: readonly AnswerGroup[] = [
  {
    id: 'working-with-samarth',
    title: 'Working with SAMARTH',
    answers: [
      {
        id: 'how-consultation-works',
        q: 'How does a SAMARTH consultation work?',
        a: [
          'There are six steps. You register with your country and applicant category, give your organisation and contact details, and describe your project requirements. The consultation booking fee for your category and currency is then shown with any tax, any payment charge and its terms before you pay. Once payment is confirmed, or recorded against an invoice, you choose preferred times in your time zone, and a human SAMARTH consultant is assigned and confirms the call.',
          'The call is a working session about your problem. Any work after it is proposed separately with its own scope, price and terms, and nothing further is bought unless you accept a quotation.',
        ],
        links: [{ label: 'How a consultation works', href: '/samarth/consultation' }, { label: 'Register', href: '/samarth/register' }],
      },
      {
        id: 'why-booking-fee',
        q: 'Why is there a consultation booking fee, and what does it cover?',
        a: [
          'The booking fee pays for a consultant\'s time to read your requirements, prepare and hold the consultation call. Every applicant pays it, including governments and public bodies, so every request gets the same attention.',
          'The fee is set per applicant category and currency and is shown before you pay. It covers the consultation only. It does not include consultancy packages, engineering, government proposals, infrastructure or implementation, each of which is quoted separately.',
        ],
        links: [{ label: 'Consultation fees and terms', href: '/samarth/consultation#fees' }],
      },
      {
        id: 'fee-versus-quotation',
        q: 'How is the booking fee different from a quotation?',
        a: [
          'The booking fee is fixed in advance for your category and currency and buys the consultation. A quotation is written after the consultation for a specific piece of work. It states the scope, deliverables, exclusions, who is responsible for each part, the price, taxes and terms, and it is approved internally before you see it.',
          'Development work is priced by quotation because its cost depends on scope, which cannot be known before the requirements are understood.',
        ],
        links: [{ label: 'Consultancy packages', href: '/samarth/consultancy' }],
      },
      {
        id: 'information-before-estimation',
        q: 'What information is needed before a project can be estimated?',
        a: [
          'A useful estimate needs five things: who will use the result and what they do today; what the result must do, in order of importance; the systems, data and tools it must work with; constraints such as deadlines, budget range, security rules and procurement requirements; and what success looks like in measurable terms.',
          'Bring what you have, even if it is incomplete. Share documents, designs and data samples as links. Gaps are normal, and part of the consultation is identifying them.',
        ],
        links: [{ label: 'Find your starting point', href: '/samarth/start' }],
      },
      {
        id: 'how-projects-are-scoped',
        q: 'How are engineering projects scoped?',
        a: [
          'Scoping starts from the problem, not the technology. The consultant establishes the outcome you need, the smallest version of the work that achieves it, the dependencies and risks, and what can wait for a later phase.',
          'That becomes a written scope with deliverables, exclusions, assumptions and a delivery model: built by SAMARTH engineers, by selected partners, or jointly. Every quotation states which parts, if any, are subcontracted and who is accountable for delivery.',
        ],
        links: [{ label: 'Engineering', href: '/samarth/engineering' }],
      },
      {
        id: 'phases-and-milestones',
        q: 'How do phased delivery and milestone payments work?',
        a: [
          'Larger work is split into phases, such as discovery, a first release and later releases. Each phase is quoted and approved on its own, so you can stop after any phase with something usable.',
          'Within a phase, payment can be tied to milestones: specific, checkable results such as a working feature in your environment, rather than dates alone. Milestones and what proves each one are written into the quotation.',
        ],
        links: [{ label: 'Find your starting point', href: '/samarth/start' }],
      },
      {
        id: 'start-small',
        q: 'Can I start with a small piece of work and expand later?',
        a: [
          'Yes, and it is usually the better way to start. A consultation alone, a focused answer to one question, or one fixed-scope assignment such as a website or one automated process are all complete engagements in their own right.',
          'If the first piece of work goes well and more is needed, the next step is quoted then. Nothing obliges you to continue.',
        ],
        links: [{ label: 'Who SAMARTH works with', href: '/samarth/for' }],
      },
      {
        id: 'outside-india',
        q: 'Can organisations outside India work with SAMARTH?',
        a: [
          'Yes. SAMARTH is based in India and works with people and organisations in every country. Fees can be shown in your currency, consultations are scheduled in your time zone, and regulated work in your country is carried out through partners licensed there.',
        ],
        links: [{ label: 'Working with SAMARTH from any country', href: '/samarth/international' }],
      },
      {
        id: 'who-owns-the-work',
        q: 'Who owns what SAMARTH builds?',
        a: [
          'Ownership and licensing are set out in the quotation and contract for each engagement. Nothing is transferred by default, in either direction. Client systems are documented and handed over so that another team could maintain them.',
        ],
        links: [{ label: 'Capabilities', href: '/samarth/services' }],
      },
      {
        id: 'is-advice-from-ai',
        q: 'Is the advice given by AI?',
        a: [
          'No. AI may help you complete your registration and describe your requirements. It gives no professional advice and makes no commitments. Every consultation, recommendation and commercial decision is made by a human SAMARTH consultant.',
        ],
        links: [{ label: 'How a consultation works', href: '/samarth/consultation' }],
      },
    ],
  },
  {
    id: 'planning-guides',
    title: 'Planning guides',
    answers: [
      {
        id: 'estimate-software-cost',
        q: 'How do you estimate the cost of a software project?',
        a: [
          'Software cost is driven mainly by scope and uncertainty, not by technology. Start by listing what the software must do, in priority order, and separate what is essential for a first release from what can wait. Each integration with another system, each type of user and each regulatory requirement adds work.',
          'An honest estimate is a range that narrows as requirements become clear. Be cautious of a precise figure given before anyone has understood the problem. Two ways to control cost are to build the smallest useful first version, and to pay per phase so that the next phase is estimated with what the first one taught.',
          'Remember the costs after launch: hosting, licences, maintenance, security updates and support. They often matter more over five years than the build itself.',
        ],
        links: [{ label: 'Web and mobile applications', href: '/samarth/services/web-and-mobile-applications' }, { label: 'MVP and product development', href: '/samarth/services/mvp-development' }],
      },
      {
        id: 'choose-software-partner',
        q: 'How do you choose a software development partner?',
        a: [
          'Look for evidence that the partner understands your problem before proposing a solution: good partners ask more questions than they answer in the first meeting. Ask who will actually do the work, how progress is shown (working software at regular intervals is better than status reports), and how the work is handed over.',
          'Check ownership terms for code and data, what happens if you part ways, and whether you could hire another team to maintain the system. Prefer a partner who will start with a small, bounded piece of work so you can judge them on results.',
          'Be wary of fixed promises about timelines or outcomes made before requirements are understood.',
        ],
        links: [{ label: 'Enterprise software', href: '/samarth/services/enterprise-software' }, { label: 'How engineering projects are scoped', href: '/samarth/questions#how-projects-are-scoped' }],
      },
      {
        id: 'plan-institutional-transformation',
        q: 'How do you plan a digital transformation for a university or school?',
        a: [
          'Begin with how the institution actually runs: admissions, teaching, examinations, records, finance and research. Map which systems hold which data and where staff re-enter the same information. The most valuable first step is usually the system that removes the most manual work or the most risk to student records.',
          'Plan in phases that each deliver something staff can use, and involve faculty and administrators early, because adoption, not software, is what most often fails. Settle data ownership, privacy obligations and regulatory reporting before choosing systems.',
          'Keep academic decisions with people: automated assessment should inform an examiner, never replace one.',
        ],
        links: [{ label: 'Education and institutional systems', href: '/samarth/services/education-technology' }, { label: 'For institutions', href: '/samarth/for/institutions' }],
      },
      {
        id: 'intelligent-university-system',
        q: 'What does an intelligent university system need?',
        a: [
          'It needs a reliable foundation before any intelligence: one student record shared by admissions, teaching, examinations and finance; consistent identity for students and staff; and data that can be queried. Without these, AI features produce answers nobody trusts.',
          'On that foundation, useful intelligence includes early warnings for students at risk, timetable and resource planning, assisted marking that a person reviews, and search across course material. Each should be evaluated on the institution\'s own data, with its limits stated and a human accountable for decisions about students.',
        ],
        links: [{ label: 'Education and institutional systems', href: '/samarth/services/education-technology' }, { label: 'Data platforms and analytics', href: '/samarth/services/data-and-analytics' }],
      },
      {
        id: 'plan-government-platform',
        q: 'How do you plan a government technology platform?',
        a: [
          'Start with the service the public receives and the officials who run it, then the legal basis for each piece of data the platform will hold. Establish the procurement route, approvals and funding cycle early, because they shape the timeline more than the technology does.',
          'Design for continuity: open standards, documentation and handover so the platform survives changes of vendor and administration. Deliver in phases with measurable service improvements, and include security, accessibility and data protection from the start rather than at the end.',
          'A proposal, a meeting or an expression of interest is not an awarded project, and should never be described as one.',
        ],
        links: [{ label: 'Government', href: '/samarth/government' }, { label: 'Government digital infrastructure', href: '/samarth/services/government-digital-infrastructure' }],
      },
      {
        id: 'ai-infrastructure',
        q: 'What is involved in building AI infrastructure?',
        a: [
          'Start with the workloads: what will be trained or run, how often, on how much data, and by how many people. That determines whether owning, renting or sharing GPU capacity makes sense. Many organisations need less capacity than they first assume, or need it only at certain times.',
          'Owned capacity brings power, cooling, networking, storage, scheduling and operations with it. Plan the facility, the fair sharing of capacity between users, and how utilisation will be measured, before buying hardware.',
        ],
        links: [{ label: 'GPU computing', href: '/samarth/services/gpu-computing' }, { label: 'Data centres', href: '/samarth/services/data-centres' }],
      },
    ],
  },
  {
    id: 'who-can-help',
    title: 'Who can help',
    answers: [
      {
        id: 'small-business-automation',
        q: 'Who can help a small business automate its operations?',
        a: [
          'A small business can automate with off-the-shelf tools, with an independent developer, or with a technology consultancy that maps the process first. Whoever you choose should start by measuring one process, automate that one first, and hand over something your own staff can run.',
          'SAMARTH works with small businesses this way: a consultation, then usually one fixed-scope assignment to automate a single process, with any further processes quoted separately.',
        ],
        links: [{ label: 'For small businesses', href: '/samarth/for/small-businesses' }, { label: 'Business process automation', href: '/samarth/services/business-process-automation' }],
      },
      {
        id: 'startup-first-product',
        q: 'Where can a startup get help building its first product?',
        a: [
          'Options include a technical co-founder, freelancers, an agency or a product engineering partner. Whichever you choose, insist on a first version that tests one clear assumption, code you own, and architecture that can grow.',
          'SAMARTH helps founders with product discovery, prototypes and minimum viable products as paid engagements without taking equity. Separately, SAMARTH X is a selective programme with no fee for builders of AI and intelligent systems.',
        ],
        links: [{ label: 'For startups', href: '/samarth/for/startups' }, { label: 'MVP and product development', href: '/samarth/services/mvp-development' }, { label: 'SAMARTH X', href: '/samarth/x' }],
      },
      {
        id: 'growing-company-consulting',
        q: 'Who provides technology consulting for growing companies?',
        a: [
          'Growing companies are well served by independent technology consultants who can assess current systems, set priorities and then deliver in phases. Look for advice that is not tied to selling one product.',
          'SAMARTH offers this as a consultation followed, if useful, by focused consultancy or project consultancy at published prices, and phased delivery quoted separately.',
        ],
        links: [{ label: 'For growing companies', href: '/samarth/for/growing-companies' }, { label: 'Technology consultancy', href: '/samarth/services/technology-consultancy' }],
      },
      {
        id: 'institution-transformation-help',
        q: 'Who can help an institution with digital transformation?',
        a: [
          'Institutions benefit from partners who understand academic administration as well as technology, and who will work within procurement rules and data-protection obligations. EduRankAI builds and runs its own learning, assessment and institutional platforms, and SAMARTH brings that experience to schools, colleges, universities and research institutions.',
        ],
        links: [{ label: 'For institutions', href: '/samarth/for/institutions' }, { label: 'Education and institutional systems', href: '/samarth/services/education-technology' }],
      },
      {
        id: 'research-engineering-help',
        q: 'Who can help with advanced research and engineering?',
        a: [
          'Advanced work such as simulation, AI research, scientific software or computing infrastructure needs people who can do the research and the engineering, and who report results honestly, including negative ones. SAMARTH draws on EduRankAI\'s research and engineering teams and works through licensed partners wherever the work is regulated.',
        ],
        links: [{ label: 'Applied research and scientific computing', href: '/samarth/services/applied-research' }, { label: 'Engineering', href: '/samarth/engineering' }],
      },
      {
        id: 'modernise-old-system',
        q: 'Who can help modernise an old system?',
        a: [
          'Modernisation is safest when it is done in steps with the system kept running and a tested way back at each step. Look for a partner who starts with an assessment of what the system does, what depends on it and what it costs, and who will say plainly when replacement is not worth it.',
        ],
        links: [{ label: 'Cloud migration and modernisation', href: '/samarth/services/cloud-and-modernisation' }],
      },
    ],
  },
];

export const ALL_ANSWERS: readonly Answer[] = ANSWER_GROUPS.flatMap((g) => g.answers);

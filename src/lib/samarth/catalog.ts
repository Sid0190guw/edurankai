// SAMARTH service architecture (spec Parts 4, 5, 7, 8, 9, 10 and 15.4). PURE DATA: every public
// SAMARTH page renders from this file, so a service described here is described identically on the
// hub, its sector page, its topic page and in its structured data.
//
// COPY RULES, ENFORCED BY src/lib/samarth/samarth.test.ts:
//   - no emoji, no arrow characters
//   - no named competitor, company, accelerator or vendor
//   - no claim of a licence, certification, accreditation, case study or past client: SAMARTH is a
//     new initiative and none have been verified, so none are stated
//   - regulated work (nuclear, grid, other licensed facilities) is described as delivered THROUGH
//     appropriately licensed and authorised partners, never as SAMARTH's own authority
//   - global: SAMARTH serves organisations in every country. Nothing here limits it to India.

export const SAMARTH = {
  name: 'SAMARTH',
  parent: 'EduRankAI',
  tagline: 'From Research to Reality. From Technology to Transformation.',
  statement:
    'We bring together advanced technologies, research, engineering capabilities and specialised talent to help businesses, governments, manufacturers and institutions conceptualise, develop and implement the intelligent systems and infrastructure of tomorrow.',
  philosophy: 'We identify the opportunity, understand the challenge, mobilise the best expertise and engineer the future.',
  description:
    'SAMARTH is the research, technology consulting, engineering, technology transfer, intelligent infrastructure and venture-building initiative of EduRankAI. It works with governments, public bodies, businesses, manufacturers, universities, research institutions and individuals worldwide.',
  reach: 'Based in India. Open to organisations in every country.',
};

export interface Sector {
  id: 'primary' | 'tertiary' | 'secondary' | 'manufacturing';
  title: string;
  lead: string;
  industries: string[];
  solutions: string[];
}

export const SECTORS: readonly Sector[] = [
  {
    id: 'primary',
    title: 'Natural resources and the primary sector',
    lead: 'Organisations that grow, extract and manage what the land and water provide: farms, fisheries, forests, mines and water utilities.',
    industries: ['Agriculture', 'Food production', 'Fisheries and aquaculture', 'Forestry', 'Mining', 'Oil and gas', 'Water resources'],
    solutions: ['Precision agriculture', 'Remote sensing and earth observation', 'Crop, yield and resource forecasting', 'Supply and provenance traceability', 'Environmental monitoring', 'Field and site automation', 'Water management systems'],
  },
  {
    id: 'tertiary',
    title: 'Services and the tertiary sector',
    lead: 'Organisations whose product is a service: care, learning, money, movement, communication and public administration.',
    industries: ['Healthcare', 'Education', 'Financial services', 'Banking', 'Insurance', 'Logistics', 'Transportation', 'Telecommunications', 'Retail', 'Commerce', 'Hospitality', 'Professional services', 'Government administration'],
    solutions: ['Intelligent service systems', 'AI applications', 'Business process automation', 'Enterprise intelligence', 'Predictive analytics', 'Decision-support systems', 'Digital infrastructure', 'Intelligent customer service', 'Institutional management systems'],
  },
  {
    id: 'secondary',
    title: 'Industry and the secondary sector',
    lead: 'Organisations that build, process and power: construction, energy, chemicals, materials, electronics and heavy industry.',
    industries: ['Industrial engineering', 'Construction', 'Infrastructure', 'Energy', 'Electronics', 'Chemical engineering', 'Materials science', 'Heavy industries', 'Industrial automation', 'Engineering and production'],
    solutions: ['Intelligent industrial systems', 'Process automation', 'Computational engineering', 'Simulation', 'Robotics', 'Predictive maintenance', 'Industrial IoT', 'Advanced materials applications', 'Energy optimisation'],
  },
  {
    id: 'manufacturing',
    title: 'Manufacturing',
    lead: 'A dedicated vertical for turning conventional production into connected, intelligent, technology-driven operations.',
    industries: ['Discrete manufacturing', 'Process manufacturing', 'Batch production', 'Contract manufacturing', 'Component and assembly plants'],
    solutions: ['Intelligent manufacturing', 'Smart factories', 'Robotics', 'Autonomous production', 'Computer vision quality inspection', 'Predictive maintenance', 'Production optimisation', 'Digital twins', 'Supply chain intelligence', 'Industrial IoT', 'Manufacturing execution systems', 'Automated monitoring'],
  },
];

/** The industry list the requirements form offers. */
export const INDUSTRIES: readonly string[] = Array.from(new Set([
  ...SECTORS.flatMap((s) => s.industries),
  'Research and academia', 'Public sector', 'Public safety', 'Agriculture and food', 'Media and creative', 'Other',
]));

// -------------------------------------------------------------------------------------------------
// GOVERNMENT (Part 5), worded for any country
// -------------------------------------------------------------------------------------------------

export const GOVERNMENT_ENGAGEMENTS: readonly string[] = [
  'Local governments and municipal bodies',
  'District, county and regional administrations',
  'State and provincial departments',
  'State and provincial governments',
  'National ministries, departments and agencies',
  'International and intergovernmental bodies',
  'Public-sector undertakings and state-owned enterprises',
  'Public universities',
  'Public hospitals and health services',
  'Public research institutions',
  'Publicly funded organisations',
];

export const GOVERNMENT_DOMAINS: readonly { title: string; items: string[] }[] = [
  { title: 'Digital governance', items: ['E-governance', 'Integrated government platforms', 'Administrative workflow automation', 'Citizen service delivery', 'Digital records', 'Government data integration'] },
  { title: 'Intelligent government systems', items: ['AI-based administrative systems', 'Decision-support systems', 'Intelligent command and control centres', 'Predictive governance analytics', 'Integrated monitoring systems'] },
  { title: 'Digital infrastructure', items: ['Government cloud', 'Data centres', 'Secure networking', 'GPU and AI infrastructure', 'Data integration', 'Disaster recovery', 'Digital public infrastructure'] },
  { title: 'Education and research', items: ['AI-enabled university systems', 'Digital university transformation', 'Virtual laboratories', 'Research computing', 'Institutional management systems'] },
  { title: 'Healthcare', items: ['Hospital information systems', 'Integrated healthcare infrastructure', 'Medical research systems', 'Healthcare analytics'] },
  { title: 'Urban and regional infrastructure', items: ['Smart cities', 'Intelligent transportation', 'Municipal technology', 'Smart energy', 'Public infrastructure monitoring'] },
  { title: 'Industrial and economic development', items: ['Industrial clusters', 'Small-enterprise technology transformation', 'Intelligent manufacturing', 'Regional innovation infrastructure'] },
];

/** Complexity and engagement classifications, NOT price tiers (Part 5.3). */
export const GOVERNMENT_PROJECT_LEVELS: readonly { level: number; title: string; detail: string }[] = [
  { level: 1, title: 'Advisory and assessment', detail: 'Technology audits, feasibility, assessment and transformation roadmaps.' },
  { level: 2, title: 'Individual system development', detail: 'Specific government applications, portals and departmental platforms.' },
  { level: 3, title: 'Departmental transformation', detail: 'Integrated departmental architecture and intelligent systems.' },
  { level: 4, title: 'District, county or regional transformation', detail: 'Region-wide digital administration and connected departmental infrastructure.' },
  { level: 5, title: 'State or provincial transformation', detail: 'State-wide or province-wide digital architecture and integrated government infrastructure.' },
  { level: 6, title: 'National, multi-state and international transformation', detail: 'Large-scale national platforms, multi-state or cross-border integration and public digital infrastructure.' },
];

export const GOVERNMENT_LIFECYCLE: readonly string[] = [
  'Opportunity identification', 'Stakeholder identification', 'Requirement collection', 'Preliminary assessment',
  'Technical feasibility', 'Project architecture', 'Detailed project report, where required', 'Cost estimation',
  'Proposal preparation', 'Procurement and tender compliance', 'Partner selection', 'Contracting and approvals',
  'Engineering and implementation', 'Testing and commissioning', 'Training and handover', 'Maintenance and support',
];

// -------------------------------------------------------------------------------------------------
// ENGINEERING, TECHNOLOGY TRANSFER, INFRASTRUCTURE (Part 7)
// -------------------------------------------------------------------------------------------------

export const ENGINEERING_DOMAINS: readonly { id: string; title: string; items: string[] }[] = [
  { id: 'software', title: 'Software and digital products', items: ['Websites', 'Web applications', 'Mobile applications', 'Enterprise software', 'SaaS platforms', 'ERP and CRM', 'Custom digital ecosystems', 'API infrastructure', 'Data engineering'] },
  { id: 'ai', title: 'Artificial intelligence and intelligent systems', items: ['AI systems', 'Intelligent agents', 'Machine learning', 'Computer vision', 'Predictive analytics', 'Decision intelligence', 'Intelligent automation', 'Enterprise AI applications'] },
  { id: 'computing', title: 'Advanced computing', items: ['GPU computing', 'High-performance computing', 'AI computing clusters', 'Data centres', 'Cloud infrastructure', 'Distributed computing', 'Scientific computing', 'Quantum technology applications'] },
  { id: 'industrial', title: 'Engineering and industrial systems', items: ['Robotics', 'Autonomous systems', 'Industrial automation', 'Embedded systems', 'Electronics', 'Digital twins', 'Industrial IoT', 'Hardware and software integration'] },
  { id: 'energy', title: 'Energy and specialised infrastructure', items: ['Renewable energy infrastructure', 'Power generation', 'Electrical grids', 'Smart energy management', 'Energy storage', 'Advanced power systems', 'Nuclear energy infrastructure', 'Other specialised industrial and engineering facilities'] },
];

export const REGULATED_WORK_NOTICE =
  'For nuclear power and similarly regulated infrastructure, SAMARTH works only through appropriately licensed, qualified and authorised engineering, technology and institutional partners. SAMARTH may facilitate early project discovery, feasibility coordination, technology assessment, stakeholder coordination and project management. It does not hold regulatory authority or nuclear operating licences, and it does not itself design or construct regulated nuclear facilities. All such work must meet the statutory, safety, environmental, procurement and regulatory requirements of the country concerned.';

export const TECHNOLOGY_TRANSFER: readonly string[] = [
  'Technology acquisition', 'Technology licensing', 'Research-to-industry transfer', 'University and laboratory partnerships',
  'Intellectual property arrangements', 'Technology localisation', 'Adapting existing technology', 'Third-party integration',
  'Technical due diligence', 'Research commercialisation',
];

export const INTELLIGENT_INFRASTRUCTURE: readonly string[] = [
  'Smart manufacturing facilities', 'GPU and AI computing infrastructure', 'Data centres', 'Smart campuses', 'Intelligent hospitals',
  'Smart energy systems', 'Industrial infrastructure', 'Connected logistics', 'Research laboratories', 'Institutional computing systems',
];

export const INFRASTRUCTURE_LIFECYCLE: readonly string[] = [
  'Requirement discovery', 'Site assessment', 'Feasibility', 'Technical architecture', 'Technology selection', 'Vendor selection',
  'Cost estimation', 'Procurement planning', 'Engineering', 'Installation', 'Testing', 'Commissioning', 'Training', 'Handover', 'Maintenance',
];

// -------------------------------------------------------------------------------------------------
// DELIVERY AND CLIENT EMPOWERMENT (Parts 8 and 9)
// -------------------------------------------------------------------------------------------------

export const DELIVERY_MODELS: readonly { value: 'internal' | 'partner' | 'joint'; title: string; detail: string }[] = [
  { value: 'internal', title: 'Internal engineering', detail: 'Delivered by SAMARTH research and engineering teams.' },
  { value: 'partner', title: 'Selected external partners', detail: 'SAMARTH identifies and selects the best-qualified companies, engineers, laboratories, manufacturers and technology providers for the work.' },
  { value: 'joint', title: 'Joint execution', detail: 'SAMARTH and selected partners deliver together. SAMARTH may act as principal consultant, technology architect, systems integrator or delivery coordinator, as the contract states.' },
];

export function deliveryModelLabel(v: unknown): string {
  return DELIVERY_MODELS.find((d) => d.value === v)?.title || '';
}

export const ACCOUNTABILITY_NOTICE =
  'Every quotation states who is responsible for each part of the work, which parts are subcontracted and to whom, and who is accountable for delivery. No partner is awarded work automatically.';

export const CLIENT_EMPOWERMENT: readonly string[] = [
  'Technical training', 'Knowledge transfer', 'Documentation', 'Internal team enablement', 'Maintenance procedures',
  'Operational support', 'Capacity building', 'Technology optimisation', 'Long-term support agreements',
];

// -------------------------------------------------------------------------------------------------
// SAMARTH X (Part 10)
// -------------------------------------------------------------------------------------------------

export const SAMARTH_X = {
  lead: 'A selective venture-building and incubation programme for exceptional people and teams building AI systems, intelligent systems, advanced technology products and scalable startups.',
  noFee: 'There is no participation fee and no incubation fee. SAMARTH X is not a paid internship and not a paid accelerator.',
  channels: [
    { title: 'Hiring and recruitment', detail: 'Engineers, researchers, developers and builders who show exceptional ability in EduRankAI recruitment assessments may be invited to propose or build a venture. Recruitment and venture selection remain separate decisions.' },
    { title: 'Events and competitions', detail: 'Outstanding participants in hackathons, AI challenges, intelligent-systems competitions, research events and startup challenges may be nominated into the evaluation pipeline.' },
    { title: 'Expression of interest', detail: 'Anyone may apply as an individual or a team. An expression of interest is an application for consideration, not admission.' },
  ],
  resources: ['Cloud infrastructure', 'GPU resources', 'AI models and APIs', 'Software and development tools', 'Research facilities', 'Technical mentorship', 'Engineering support', 'Product architecture assistance', 'Business guidance', 'Industry access', 'Institutional partnerships', 'Workspace and laboratory access, where available'],
  responsibilities: ['Identify meaningful problems', 'Develop innovative technological solutions', 'Build functioning AI or intelligent systems', 'Develop prototypes', 'Demonstrate technical excellence', 'Develop viable startup models', 'Demonstrate entrepreneurial capability', 'Work towards commercialisation'],
  incubation: 'The best six ventures in each cohort receive formal incubation: technical infrastructure, mentorship, engineering support, commercialisation guidance and industry connections. Intellectual property ownership, resource commitments and any equity arrangement are set out in a written agreement before incubation begins. EduRankAI takes no equity automatically.',
};

// -------------------------------------------------------------------------------------------------
// TOPIC PAGES (Part 15.4): one substantive page per capability, no thin duplicates
// -------------------------------------------------------------------------------------------------

export interface Topic {
  slug: string;
  title: string;
  /** <= 160 characters, used as the meta description. */
  description: string;
  lead: string;
  problems: string[];
  scope: string[];
  approach: { step: string; detail: string }[];
  deliverables: string[];
  boundaries: string[];
  faq: { q: string; a: string }[];
  related: string[];
}

const DISCOVERY_STEP = { step: 'Consultation', detail: 'Every engagement begins with a registered consultation request and a call with a SAMARTH consultant, who confirms what is actually needed.' };
const QUOTE_STEP = { step: 'Proposal and quotation', detail: 'Any work beyond the consultation is proposed separately, with its own scope, price, terms and an internally approved quotation.' };

export const TOPICS: readonly Topic[] = [
  {
    slug: 'technology-consultancy',
    title: 'Technology consultancy',
    description: 'Independent technology consultancy: assessments, architecture, AI and automation opportunities, and roadmaps for organisations in any sector or country.',
    lead: 'Technology decisions are expensive to reverse. SAMARTH consultancy gives an organisation an independent view of where technology can change its operations, what it would take, and in what order to do it.',
    problems: ['A digital programme that has stalled or overrun', 'Uncertainty about where AI genuinely helps and where it does not', 'Disconnected systems that nobody can see across', 'A board or ministry asking for a roadmap that can be defended'],
    scope: ['Business and technology assessment', 'Workflow and process analysis', 'AI and automation opportunity mapping', 'Enterprise and technical architecture', 'Feasibility studies', 'Implementation planning and sequencing'],
    approach: [DISCOVERY_STEP, { step: 'Assessment', detail: 'Interviews, a review of current systems and data, and an analysis of the workflows that matter most.' }, { step: 'Options', detail: 'Alternatives compared on cost, risk, time and the capability the organisation keeps afterwards.' }, { step: 'Roadmap', detail: 'A sequenced plan with dependencies, decision points and measurable outcomes.' }],
    deliverables: ['Assessment report', 'Opportunity register with effort and impact', 'Target architecture', 'Implementation roadmap'],
    boundaries: ['Consultancy fees never include engineering, licences or transfer of intellectual property.', 'Recommendations are made by human consultants, not generated automatically.'],
    faq: [
      { q: 'How does a consultancy engagement start?', a: 'You register, describe your organisation and project, pay the consultation booking fee, and book a call. A SAMARTH consultant is assigned to you. Any package or further work is quoted separately after that call.' },
      { q: 'Can you work with organisations outside India?', a: 'Yes. SAMARTH works with organisations in every country. Fees can be priced in your currency, and the conversion is shown before you pay.' },
    ],
    related: ['ai-engineering', 'intelligent-systems', 'government-digital-infrastructure'],
  },
  {
    slug: 'ai-engineering',
    title: 'AI engineering',
    description: 'Designing, building and integrating AI systems that run in production: models, retrieval, agents, evaluation and the data pipelines underneath them.',
    lead: 'A model that works in a notebook is the beginning of an AI system, not the end. AI engineering is the work of making it reliable, measurable, secure and maintainable inside a real organisation.',
    problems: ['Pilots that never reach production', 'No way to tell whether an AI system is improving or degrading', 'Sensitive data that cannot leave the organisation', 'Integration with systems that were never designed for it'],
    scope: ['Use-case selection and feasibility', 'Model selection, including open-weight models run on your own infrastructure', 'Retrieval and knowledge systems', 'Agents and tool-using systems with human approval points', 'Evaluation, monitoring and drift detection', 'Integration with existing applications and data'],
    approach: [DISCOVERY_STEP, { step: 'Evaluation design', detail: 'Before building, agree how success is measured on your own data.' }, { step: 'Build and integrate', detail: 'Iterative delivery against the agreed evaluation, with security review at each stage.' }, QUOTE_STEP],
    deliverables: ['Working system in your environment', 'Evaluation suite and baseline results', 'Operating and monitoring runbooks', 'Handover training for your team'],
    boundaries: ['Automated outputs that affect people are designed to inform a human decision, not replace it.', 'No model is described as more capable than its evaluation shows.'],
    faq: [
      { q: 'Can the system run without sending our data to an outside AI provider?', a: 'Often yes. Open-weight models can be hosted on infrastructure you control. Whether that suits your use case is assessed during the consultation.' },
      { q: 'Who owns what is built?', a: 'Ownership and licensing are set out in the quotation and contract for each engagement. Nothing is transferred by default.' },
    ],
    related: ['intelligent-systems', 'gpu-computing', 'enterprise-software'],
  },
  {
    slug: 'intelligent-systems',
    title: 'Intelligent systems',
    description: 'Decision-support, prediction, monitoring and automation systems that combine data, models and human judgement for services, industry and government.',
    lead: 'An intelligent system senses, predicts, recommends and sometimes acts. The engineering problem is doing that safely: knowing what the system is confident about, and keeping people in charge of the decisions that matter.',
    problems: ['Decisions made on stale or incomplete information', 'Monitoring that raises too many alarms to act on', 'Forecasts nobody trusts', 'Manual triage that does not scale'],
    scope: ['Decision-support systems', 'Predictive analytics and forecasting', 'Integrated monitoring and alerting', 'Intelligent process automation', 'Command and control dashboards', 'Human-in-the-loop review design'],
    approach: [DISCOVERY_STEP, { step: 'Decision mapping', detail: 'Identify which decisions the system informs, who makes them and what evidence they need.' }, { step: 'Data and model build', detail: 'Assemble the data, build and validate the models, and design the interface people act from.' }, QUOTE_STEP],
    deliverables: ['Deployed decision-support or monitoring system', 'Documented model limits and confidence', 'Escalation and review procedures', 'Training for operators'],
    boundaries: ['Advisory outputs are labelled as advisory; a person decides.', 'Systems are evaluated against held-out data before any claim is made about accuracy.'],
    faq: [
      { q: 'Is an intelligent system the same as automation?', a: 'Not necessarily. Many of the most valuable systems recommend rather than act. The level of automation is a design decision made with you.' },
      { q: 'Do you build for public-sector use?', a: 'Yes, subject to the procurement, data-protection and security rules of the jurisdiction concerned.' },
    ],
    related: ['ai-engineering', 'government-digital-infrastructure', 'intelligent-infrastructure'],
  },
  {
    slug: 'industrial-automation',
    title: 'Industrial automation',
    description: 'Process automation, industrial IoT, control integration, simulation and predictive maintenance for industrial and engineering operations.',
    lead: 'Industrial automation joins the physical process to the information about it. Done well, it raises throughput, lowers risk to people and makes equipment failures predictable instead of sudden.',
    problems: ['Unplanned downtime from equipment failures', 'Manual readings and paper logs', 'Process variation that causes waste', 'Safety exposure in repetitive or hazardous tasks'],
    scope: ['Process automation design', 'Industrial IoT and sensor networks', 'Integration with existing control systems', 'Simulation and computational engineering', 'Predictive maintenance', 'Energy optimisation'],
    approach: [DISCOVERY_STEP, { step: 'Site and process survey', detail: 'Map the process, the equipment, the existing controls and the data already available.' }, { step: 'Pilot', detail: 'Automate or instrument one bounded part of the process and measure the result.' }, QUOTE_STEP],
    deliverables: ['Automation and instrumentation design', 'Pilot results against agreed measures', 'Scale-up plan', 'Operator and maintenance training'],
    boundaries: ['Work on safety-critical controls is carried out with qualified, authorised engineers under the applicable standards of the site.', 'Hardware is procured under a separate, quoted engagement.'],
    faq: [
      { q: 'Can you work with our existing equipment?', a: 'Usually. Retrofitting sensors and integrating with existing controllers is often cheaper than replacement. The survey establishes what is feasible.' },
      { q: 'Who performs the installation?', a: 'SAMARTH engineers, selected partners or both, as the quotation states. Responsibility for each part of the work is written down.' },
    ],
    related: ['manufacturing-transformation', 'robotics', 'energy-technology'],
  },
  {
    slug: 'manufacturing-transformation',
    title: 'Manufacturing transformation',
    description: 'Smart factories, computer-vision quality inspection, digital twins, MES and supply-chain intelligence for conventional manufacturers.',
    lead: 'Most manufacturers do not need a new factory. They need to see their existing one clearly, connect what is disconnected, and automate the steps where people are doing work a machine does better.',
    problems: ['Quality escapes found by customers', 'No live view of production', 'Planning done on spreadsheets', 'Supply disruptions discovered too late'],
    scope: ['Smart factory roadmaps', 'Computer vision quality inspection', 'Manufacturing execution systems', 'Digital twins of lines and plants', 'Production optimisation', 'Supply chain intelligence', 'Robotics and autonomous production', 'Automated monitoring'],
    approach: [DISCOVERY_STEP, { step: 'Plant assessment', detail: 'Observe the line, measure losses and identify the constraint that limits output.' }, { step: 'Connected pilot', detail: 'Instrument and connect one line, then prove the gain before scaling.' }, QUOTE_STEP],
    deliverables: ['Plant assessment with measured losses', 'Transformation roadmap', 'Pilot system and results', 'Training and maintenance procedures'],
    boundaries: ['Gains are reported as measured on your line, not as industry averages.', 'Equipment purchases are quoted separately.'],
    faq: [
      { q: 'We are a small manufacturer. Is this for us?', a: 'Yes. The approach starts with the single biggest loss on one line, so the first step stays small whatever the size of the plant.' },
      { q: 'How long does a pilot take?', a: 'It depends on the line and the data available. The consultation produces a realistic estimate before anything is quoted.' },
    ],
    related: ['industrial-automation', 'robotics', 'intelligent-infrastructure'],
  },
  {
    slug: 'government-digital-infrastructure',
    title: 'Government digital infrastructure',
    description: 'Digital governance, citizen services, government cloud, data integration and decision support for public bodies at every level, in any country.',
    lead: 'Public digital infrastructure has to serve everyone, survive changes of administration and meet procurement and security rules that private systems never face. SAMARTH supports public bodies from a single departmental system to national platforms.',
    problems: ['Citizen services spread across disconnected portals', 'Departmental data that cannot be shared lawfully or technically', 'Legacy systems with no maintainer', 'Projects that must survive procurement and audit'],
    scope: ['E-governance and citizen service platforms', 'Administrative workflow automation', 'Government data integration', 'Government cloud, secure networking and disaster recovery', 'Decision support and integrated monitoring', 'Detailed project reports and procurement support'],
    approach: [DISCOVERY_STEP, { step: 'Assessment and feasibility', detail: 'Stakeholders, current systems, legal constraints and the procurement route are established first.' }, { step: 'Architecture and proposal', detail: 'A project architecture, cost estimate and, where required, a detailed project report.' }, { step: 'Procurement and delivery', detail: 'Delivery follows the contracting body\'s procurement and approval process. A proposal is never presented as an award.' }],
    deliverables: ['Assessment and feasibility report', 'Project architecture', 'Detailed project report where required', 'Delivery, testing, training and handover under contract'],
    boundaries: ['Every engagement complies with the procurement, financial, security and statutory rules that apply to the contracting body.', 'A proposal, meeting or expression of interest is never described as an awarded project.'],
    faq: [
      { q: 'Do government applicants pay the consultation booking fee?', a: 'Yes. Every applicant, including governments and public-sector bodies, registers and pays the booking fee before a formal consultation call. Payment against an invoice is available where your rules require it.' },
      { q: 'Which levels of government do you work with?', a: 'Local, district or county, state or provincial, national and international bodies, in any country.' },
    ],
    related: ['data-centres', 'intelligent-systems', 'research-infrastructure'],
  },
  {
    slug: 'enterprise-software',
    title: 'Enterprise software',
    description: 'Enterprise applications, SaaS platforms, ERP and CRM, integration and data engineering for organisations whose teams share one system.',
    lead: 'Enterprise software is the system several teams depend on at once. It is only finished when the organisation that owns it can run, change and secure it, so SAMARTH builds with that handover in mind from the first week.',
    problems: ['Off-the-shelf tools that fit badly', 'Spreadsheets doing the job of a system', 'Several systems holding conflicting versions of the truth', 'A vendor nobody can replace'],
    scope: ['Enterprise applications and internal platforms', 'SaaS platforms', 'ERP and CRM implementation and integration', 'Workflow and approval systems across teams', 'API infrastructure and system integration', 'Data engineering and integration'],
    approach: [DISCOVERY_STEP, { step: 'Requirements and design', detail: 'Users, workflows, data and integrations are documented and agreed.' }, { step: 'Iterative delivery', detail: 'Working software in short increments, reviewed with your team.' }, QUOTE_STEP],
    deliverables: ['Source code and deployment configuration', 'Technical and user documentation', 'Automated tests', 'Handover and training'],
    boundaries: ['Licensing and ownership of code are set in each contract.', 'Hosting costs are your own unless the quotation states otherwise.'],
    faq: [
      { q: 'Is this the right page for a website or a small app?', a: 'Probably not. See the Websites page or the Web and mobile applications page; enterprise software is for systems that several teams share. Every project, of any size, starts with the same consultation.' },
      { q: 'Will we be locked in?', a: 'Systems are built on open standards where possible, documented, and handed over so another team could maintain them.' },
    ],
    related: ['ai-engineering', 'technology-consultancy', 'intelligent-systems'],
  },
  {
    slug: 'gpu-computing',
    title: 'GPU computing',
    description: 'Planning, building and operating GPU and AI computing capacity: sizing, architecture, networking, scheduling and utilisation.',
    lead: 'GPU capacity is expensive to buy and easy to waste. The right answer depends on the workloads, the data, the power available and how the capacity will be shared.',
    problems: ['Uncertainty between buying, renting or sharing capacity', 'Clusters that sit idle or are always queued', 'Power and cooling limits discovered late', 'Researchers who cannot get access when they need it'],
    scope: ['Workload analysis and capacity sizing', 'Cluster and network architecture', 'Storage and data pipeline design', 'Scheduling and fair-share policies', 'Utilisation monitoring', 'Facility, power and cooling requirements'],
    approach: [DISCOVERY_STEP, { step: 'Workload study', detail: 'Measure or estimate the real workloads before sizing anything.' }, { step: 'Architecture and options', detail: 'Owned, colocated, cloud and hybrid options compared on total cost and risk.' }, QUOTE_STEP],
    deliverables: ['Capacity and workload analysis', 'Reference architecture', 'Procurement specification', 'Operations and scheduling design'],
    boundaries: ['Hardware is procured through a separate quoted engagement or by the client directly.', 'Performance figures are stated as measured or as vendor-specified, and labelled which.'],
    faq: [
      { q: 'Do you sell GPUs?', a: 'No. SAMARTH helps you decide what to acquire and can coordinate procurement and installation through selected partners under a separate engagement.' },
      { q: 'Can a university share one cluster across departments?', a: 'Yes. Scheduling and fair-share policy design is part of the scope.' },
    ],
    related: ['data-centres', 'research-infrastructure', 'ai-engineering'],
  },
  {
    slug: 'data-centres',
    title: 'Data centres',
    description: 'Data centre and cloud infrastructure: requirements, site assessment, architecture, vendor selection, commissioning and handover, through qualified partners.',
    lead: 'A data centre is a power, cooling, connectivity and security project before it is a computing project. SAMARTH coordinates it from requirement discovery to handover.',
    problems: ['Capacity running out with no plan', 'Sovereignty or residency rules for data', 'Disaster recovery that has never been tested', 'Facility projects that overrun'],
    scope: ['Requirement discovery and capacity planning', 'Site assessment and feasibility', 'Technical architecture and technology selection', 'Vendor selection and procurement planning', 'Installation, testing and commissioning coordination', 'Disaster recovery design'],
    approach: [DISCOVERY_STEP, { step: 'Feasibility', detail: 'Site, power, connectivity, permits and budget are tested before design.' }, { step: 'Design and vendors', detail: 'Architecture, specifications and a vendor selection on the record.' }, { step: 'Build and commission', detail: 'Delivered through qualified partners, with SAMARTH coordinating under contract.' }],
    deliverables: ['Feasibility report', 'Architecture and specifications', 'Vendor evaluation', 'Commissioning and handover documentation'],
    boundaries: ['Construction and electrical work are performed by appropriately licensed contractors.', 'Each party\'s responsibility is written into the contract.'],
    faq: [
      { q: 'Do you build data centres yourselves?', a: 'Construction and installation are carried out by licensed, selected partners. SAMARTH can act as consultant, architect or delivery coordinator, as the contract states.' },
      { q: 'Can you help with government cloud?', a: 'Yes, within the security, residency and procurement rules of the jurisdiction concerned.' },
    ],
    related: ['gpu-computing', 'intelligent-infrastructure', 'government-digital-infrastructure'],
  },
  {
    slug: 'research-infrastructure',
    title: 'Research infrastructure',
    description: 'Research computing, virtual laboratories, data platforms and institutional computing for universities, laboratories and research institutions.',
    lead: 'Research infrastructure has to serve many groups with different needs on a fixed budget. The aim is capacity that researchers actually use, with data that survives the end of each grant.',
    problems: ['Each research group running its own fragile servers', 'Data with no long-term home', 'Long queues for shared computing', 'Laboratories that cannot be accessed remotely'],
    scope: ['Research computing and HPC', 'Virtual laboratories', 'Research data platforms and retention', 'Institutional computing systems', 'Identity and access for research collaboration', 'Instrument and laboratory integration'],
    approach: [DISCOVERY_STEP, { step: 'Needs survey', detail: 'Survey groups, workloads, data volumes and collaboration patterns.' }, { step: 'Shared design', detail: 'A shared platform with clear allocation and governance.' }, QUOTE_STEP],
    deliverables: ['Needs survey', 'Platform architecture', 'Governance and allocation model', 'Training for research staff'],
    boundaries: ['Funding applications remain the institution\'s own; SAMARTH can provide technical input.', 'Hardware procurement is a separate engagement.'],
    faq: [
      { q: 'Can you work with a public university?', a: 'Yes. Public institutions register and follow the same consultation process, with their procurement requirements recorded.' },
      { q: 'Do you provide the computing capacity?', a: 'SAMARTH designs and coordinates. Capacity is acquired by the institution or through a separate quoted engagement.' },
    ],
    related: ['gpu-computing', 'data-centres', 'technology-transfer'],
  },
  {
    slug: 'technology-transfer',
    title: 'Technology transfer',
    description: 'Technology acquisition, licensing, research commercialisation, localisation and technical due diligence between laboratories, universities and industry.',
    lead: 'A technology that works in a laboratory, or in another country, does not automatically work in your organisation. Technology transfer is the technical, legal and organisational work of making it yours.',
    problems: ['A promising technology with unclear ownership', 'Research results that never reach a product', 'Imported technology that does not fit local conditions', 'Acquisitions made without technical due diligence'],
    scope: ['Technology scouting and acquisition', 'Licensing support', 'Research-to-industry transfer', 'University and laboratory partnerships', 'Technology localisation and adaptation', 'Technical due diligence'],
    approach: [DISCOVERY_STEP, { step: 'Assessment', detail: 'Maturity, ownership, dependencies and the effort to adapt are assessed.' }, { step: 'Structure', detail: 'The transfer route, the parties and the arrangements for intellectual property are proposed.' }, QUOTE_STEP],
    deliverables: ['Technology assessment', 'Due diligence report', 'Transfer and adaptation plan', 'Integration support under contract'],
    boundaries: ['Legal agreements are drafted and reviewed by qualified lawyers.', 'No intellectual property moves without a written agreement between its owners.'],
    faq: [
      { q: 'Can SAMARTH license technology to us?', a: 'Where SAMARTH or EduRankAI owns a technology, terms are set in a written agreement. For third-party technology, SAMARTH facilitates between you and the owner.' },
      { q: 'Do you work across borders?', a: 'Yes, subject to the export-control and regulatory rules of every country involved.' },
    ],
    related: ['research-infrastructure', 'technology-consultancy', 'enterprise-software'],
  },
  {
    slug: 'robotics',
    title: 'Robotics',
    description: 'Robotics and autonomous systems for manufacturing, logistics, inspection and research: feasibility, integration, safety and handover.',
    lead: 'Robots succeed where the task is well defined and the environment is controlled, and struggle elsewhere. The first question is always whether the task is ready for a robot.',
    problems: ['Repetitive tasks with high staff turnover', 'Hazardous inspection work', 'Inconsistent handling causing damage', 'A robot cell that was bought and never productive'],
    scope: ['Task and feasibility analysis', 'Robot and end-effector selection', 'Vision and sensing integration', 'Cell design and safety assessment', 'Integration with production systems', 'Autonomous inspection and logistics'],
    approach: [DISCOVERY_STEP, { step: 'Feasibility', detail: 'Cycle time, variability, safety and return on investment assessed for the specific task.' }, { step: 'Proof of concept', detail: 'Demonstrate the task on representative parts before committing to a cell.' }, QUOTE_STEP],
    deliverables: ['Feasibility study', 'Cell design and safety assessment', 'Integrated system', 'Operator and maintenance training'],
    boundaries: ['Safety assessments follow the standards that apply where the cell is installed.', 'Robots and equipment are procured under a separate quoted engagement.'],
    faq: [
      { q: 'Do we need to replace our line?', a: 'Rarely. Most projects integrate a robot into an existing line.' },
      { q: 'Who maintains the system?', a: 'Your team, after training, with a support agreement if you want one.' },
    ],
    related: ['manufacturing-transformation', 'industrial-automation', 'intelligent-infrastructure'],
  },
  {
    slug: 'intelligent-infrastructure',
    title: 'Intelligent infrastructure',
    description: 'Smart campuses, intelligent hospitals, connected logistics, smart energy and industrial facilities: from requirement discovery to maintenance.',
    lead: 'Intelligent infrastructure is a building, campus or network that measures itself and can be managed from that information. It is planned across the whole lifecycle, not just the build.',
    problems: ['Facilities that cannot report their own condition', 'Energy use that nobody can explain', 'Separate building systems that do not talk to each other', 'Assets maintained by calendar instead of condition'],
    scope: ['Smart campuses and intelligent hospitals', 'Smart manufacturing and industrial facilities', 'Connected logistics', 'Smart energy systems', 'Research laboratories and institutional computing', 'Lifecycle planning from discovery to maintenance'],
    approach: [DISCOVERY_STEP, { step: 'Discovery and site assessment', detail: 'Requirements, site conditions and existing systems are recorded first.' }, { step: 'Architecture and vendors', detail: 'Technology selection, vendor selection, cost estimation and procurement planning.' }, { step: 'Delivery and handover', detail: 'Engineering, installation, testing, commissioning, training and handover, then maintenance.' }],
    deliverables: ['Requirements and site assessment', 'Technical architecture', 'Procurement plan', 'Commissioning, training and handover records'],
    boundaries: ['Construction and electrical work are done by licensed contractors.', 'Each party\'s responsibility is set out in the contract.'],
    faq: [
      { q: 'What does the lifecycle cover?', a: 'Requirement discovery, site assessment, feasibility, architecture, technology and vendor selection, cost estimation, procurement planning, engineering, installation, testing, commissioning, training, handover and maintenance.' },
      { q: 'Can you take over an existing facility?', a: 'Yes. Many projects start by instrumenting and connecting what is already there.' },
    ],
    related: ['data-centres', 'energy-technology', 'manufacturing-transformation'],
  },
  {
    slug: 'energy-technology',
    title: 'Energy technology',
    description: 'Renewable energy, storage, smart energy management, grids and advanced power systems, with regulated work delivered through licensed partners.',
    lead: 'Energy projects combine engineering, regulation and finance. SAMARTH helps organisations assess, plan and coordinate them, and works through appropriately licensed partners wherever the work is regulated.',
    problems: ['Rising energy costs with no visibility of where they come from', 'Renewable generation that cannot be used when it is produced', 'Grid connection and approval uncertainty', 'Large regulated projects that need a credible early-stage partner'],
    scope: ['Energy audits and smart energy management', 'Renewable generation and storage feasibility', 'Grid integration studies', 'Advanced power systems', 'Early-stage discovery for regulated facilities', 'Stakeholder and project coordination'],
    approach: [DISCOVERY_STEP, { step: 'Assessment', detail: 'Demand, generation potential, storage options, grid constraints and regulatory route are assessed.' }, { step: 'Partners', detail: 'Licensed and authorised partners are identified for any regulated scope.' }, QUOTE_STEP],
    deliverables: ['Energy assessment', 'Feasibility study', 'Regulatory pathway summary prepared with qualified partners', 'Coordinated project plan'],
    boundaries: [REGULATED_WORK_NOTICE],
    faq: [
      { q: 'Can SAMARTH build a nuclear power plant?', a: 'No. SAMARTH can support early-stage discovery, feasibility coordination, technology assessment, stakeholder coordination and project management through licensed, authorised partners. It does not hold nuclear licences or authority to design or construct regulated nuclear facilities.' },
      { q: 'Do you work on smaller energy projects?', a: 'Yes, from a single building\'s energy management upward.' },
    ],
    related: ['intelligent-infrastructure', 'industrial-automation', 'data-centres'],
  },
  {
    slug: 'websites',
    title: 'Websites',
    description: 'Business and institutional websites: structure, content, design, accessibility, search-ready pages and a handover you can run yourself.',
    lead: 'A website is often the first thing a customer, a student or a funder sees. It has to say clearly what you do, load quickly on a phone, be found in search, and be easy for your own team to keep up to date.',
    problems: ['An old site nobody on the team can edit', 'Pages that load slowly on a phone', 'Enquiries that never arrive because the form is broken or buried', 'A site that does not appear when people search for what you do'],
    scope: ['Site structure and page plan', 'Copy and content guidance for each page', 'Design and accessible, mobile-first build', 'Search-ready pages: titles, descriptions, structured data and a sitemap', 'Contact, enquiry and booking forms', 'Hosting set-up and handover to your team'],
    approach: [DISCOVERY_STEP, { step: 'Page plan', detail: 'Agree who the site is for, which pages it needs and what each page must make the visitor do.' }, { step: 'Build and review', detail: 'Pages built and reviewed with you in short rounds, then checked on phones and for accessibility.' }, QUOTE_STEP],
    deliverables: ['A live website on your own domain', 'Editing guide for your team', 'Accessibility and speed check results', 'Access to every account and file'],
    boundaries: ['Domain names and hosting are registered in your name and paid by you unless the quotation says otherwise.', 'No promise of a search ranking: search engines decide that.'],
    faq: [
      { q: 'Can a small business or an individual ask for a simple site?', a: 'Yes. A site of a few pages is quoted as one fixed-scope assignment after the consultation.' },
      { q: 'Will we be able to update it ourselves?', a: 'That is part of the brief. The handover includes an editing guide and access to everything.' },
    ],
    related: ['web-and-mobile-applications', 'business-process-automation', 'technology-consultancy'],
  },
  {
    slug: 'web-and-mobile-applications',
    title: 'Web and mobile applications',
    description: 'Custom web applications, customer portals and mobile apps, from a first version to a maintained product, with source code you own.',
    lead: 'When a spreadsheet, a form tool or an off-the-shelf product no longer fits how you work, a custom application can. The aim is the smallest application that does the job well, built so it can grow.',
    problems: ['Customers or staff juggling several tools for one task', 'An off-the-shelf product that forces the wrong process', 'An app idea with no clear first version', 'An existing app that is slow, insecure or impossible to change'],
    scope: ['Customer and partner portals', 'Internal tools and dashboards', 'Mobile applications', 'Booking, ordering and payment flows', 'APIs and integrations with the systems you already use', 'Maintenance and support after launch'],
    approach: [DISCOVERY_STEP, { step: 'First-version scope', detail: 'Define the smallest version that is genuinely useful, and what can wait.' }, { step: 'Build in increments', detail: 'Working software every few weeks, reviewed with your team and tested on real devices.' }, QUOTE_STEP],
    deliverables: ['Working application in your environment', 'Source code and deployment configuration', 'Automated tests and documentation', 'Handover and, if you want it, a support agreement'],
    boundaries: ['App-store accounts and hosting are held in your name.', 'Ownership and licensing of the code are set in each contract.'],
    faq: [
      { q: 'How is an application priced?', a: 'After the consultation, a defined first version is quoted at a fixed price, and later phases are quoted separately. You can stop after any phase.' },
      { q: 'Can you take over an app someone else built?', a: 'Often, after a short technical review of the code and hosting. The review is quoted on its own.' },
    ],
    related: ['mvp-development', 'enterprise-software', 'cloud-and-modernisation'],
  },
  {
    slug: 'mvp-development',
    title: 'MVP and product development',
    description: 'Product discovery, prototypes and minimum viable products for founders and startups, built to test the idea and to grow if it works.',
    lead: 'A first product should answer one question: will people use it? Building more than that before you know is how money and months disappear. SAMARTH helps founders decide what to build first, then builds it properly.',
    problems: ['An idea with too many features for a first version', 'A prototype that cannot become a real product', 'Technical choices made before the problem is understood', 'No technical co-founder to judge what is feasible'],
    scope: ['Product discovery and problem definition', 'Clickable prototypes for user testing', 'Minimum viable product build', 'Architecture that can scale if the product works', 'Analytics to see how the product is used', 'Technical due diligence for investors'],
    approach: [DISCOVERY_STEP, { step: 'Discovery', detail: 'Who the user is, what they do today, and the one thing the first version must prove.' }, { step: 'Prototype, then build', detail: 'Test the idea cheaply first; build the first version once it holds up.' }, QUOTE_STEP],
    deliverables: ['Product brief and first-version scope', 'Prototype or working first version', 'Source code and architecture notes you own', 'A plan for the next phase'],
    boundaries: ['SAMARTH does not take equity for paid work. Any equity arrangement exists only through SAMARTH X, in writing.', 'Product and market decisions stay with the founders.'],
    faq: [
      { q: 'We have no technical co-founder. Can you still help?', a: 'Yes. Many founders start with a focused consultation to test feasibility before committing to a build.' },
      { q: 'Is this the same as SAMARTH X?', a: 'No. MVP development is a paid engagement. SAMARTH X is a separate, selective programme with no fee.' },
    ],
    related: ['web-and-mobile-applications', 'ai-engineering', 'technology-consultancy'],
  },
  {
    slug: 'business-process-automation',
    title: 'Business process automation',
    description: 'Automating repetitive work: approvals, document handling, data entry, reporting and handovers between teams, for organisations of any size.',
    lead: 'Most organisations lose hours every week to copying data between systems, chasing approvals and building the same report again. Automation removes that work while keeping a person in charge of the decisions.',
    problems: ['Staff re-typing the same data into several systems', 'Approvals that stall in inboxes', 'Monthly reports assembled by hand', 'Errors from manual handovers between teams'],
    scope: ['Process mapping and automation opportunities', 'Workflow and approval systems', 'Document intake and processing', 'Integrations between existing tools', 'Automated reporting', 'AI-assisted steps with human review where judgement is needed'],
    approach: [DISCOVERY_STEP, { step: 'Map the process', detail: 'Follow one process end to end and measure where the time goes.' }, { step: 'Automate one process first', detail: 'Prove the saving on one process before automating the next.' }, QUOTE_STEP],
    deliverables: ['Process map with measured time and errors', 'Working automation for the agreed process', 'Runbook for when something fails', 'Training for the people who use it'],
    boundaries: ['Steps that affect people, money or compliance keep a human approval.', 'Savings are reported as measured in your organisation, not estimated from averages.'],
    faq: [
      { q: 'We are a small team. Is automation worth it for us?', a: 'Often it matters most for small teams. The consultation identifies whether one process is worth automating, and if it is not, says so.' },
      { q: 'Do we have to replace our current software?', a: 'Usually not. Most automation connects the tools you already use.' },
    ],
    related: ['ai-engineering', 'enterprise-software', 'data-and-analytics'],
  },
  {
    slug: 'cloud-and-modernisation',
    title: 'Cloud migration and modernisation',
    description: 'Moving systems to the cloud or a better-run server, and modernising legacy software so it is secure, maintainable and sensible to run.',
    lead: 'Old systems keep organisations running long after anyone remembers how they work. Modernisation is done in steps, with the system kept running throughout, so the risk stays small and every step pays for itself.',
    problems: ['A legacy system only one person understands', 'Hosting costs that keep rising', 'Outages with no clear cause', 'Software that cannot be patched or upgraded'],
    scope: ['Assessment of current systems and hosting', 'Cloud, hybrid or on-premise options compared', 'Step-by-step migration plans', 'Refactoring and replacement of legacy components', 'Backups, monitoring and disaster recovery', 'Cost reviews after migration'],
    approach: [DISCOVERY_STEP, { step: 'Assessment', detail: 'Inventory of systems, dependencies, data and costs, with the risks of each.' }, { step: 'Migrate in steps', detail: 'Move or modernise one part at a time, with a tested way back at each step.' }, QUOTE_STEP],
    deliverables: ['Current-state assessment', 'Migration or modernisation plan', 'Migrated or modernised systems', 'Operating documentation and recovery tests'],
    boundaries: ['Cloud and licence costs are your own unless the quotation says otherwise.', 'Data residency rules of your jurisdiction are followed.'],
    faq: [
      { q: 'Is moving to the cloud always cheaper?', a: 'No. Sometimes it is not, and the assessment says so plainly with the numbers.' },
      { q: 'Can our system stay online during the move?', a: 'That is the default goal. Where a short pause is unavoidable, it is planned and agreed in advance.' },
    ],
    related: ['enterprise-software', 'cybersecurity-architecture', 'data-centres'],
  },
  {
    slug: 'data-and-analytics',
    title: 'Data platforms and analytics',
    description: 'Data pipelines, warehouses, dashboards and forecasting that let a business, institution or department see what is happening and act on it.',
    lead: 'Most organisations already hold the data they need, spread across systems that do not talk to each other. A data platform brings it together once, so reports stop being built by hand and decisions rest on numbers people trust.',
    problems: ['Different teams reporting different numbers', 'Reports assembled by hand every month', 'Data that exists but cannot be queried', 'Forecasts nobody believes'],
    scope: ['Data audit and source mapping', 'Pipelines and data integration', 'Data warehouse or lakehouse design', 'Dashboards and self-service reporting', 'Forecasting and predictive analytics', 'Data quality, access control and governance'],
    approach: [DISCOVERY_STEP, { step: 'Decisions first', detail: 'Start from the decisions people need to make, then find the data they need.' }, { step: 'One trusted report', detail: 'Deliver one report everyone agrees on before widening the platform.' }, QUOTE_STEP],
    deliverables: ['Source map and data model', 'Working pipelines and dashboards', 'Data quality checks', 'Documentation and training'],
    boundaries: ['Personal data is processed under the data-protection law that applies to you.', 'Forecast accuracy is reported as tested on held-out data.'],
    faq: [
      { q: 'Do we need a large data team for this?', a: 'No. Many platforms are run by one analyst once they are built and documented.' },
      { q: 'Which tools do you use?', a: 'Whatever fits your skills, budget and data. Open, widely supported tools are preferred, so you are not tied to one vendor.' },
    ],
    related: ['intelligent-systems', 'business-process-automation', 'ai-engineering'],
  },
  {
    slug: 'cybersecurity-architecture',
    title: 'Security architecture and review',
    description: 'Security design and review for applications and infrastructure: access control, data protection, threat modelling and remediation plans.',
    lead: 'Security problems cost least to fix in the design and most after an incident. SAMARTH reviews how systems are built and run, and turns findings into a prioritised plan your team can carry out.',
    problems: ['Unclear who can access which data', 'Shared accounts and passwords', 'No record of who changed what', 'A security questionnaire from a customer that nobody can answer'],
    scope: ['Architecture and access-control review', 'Threat modelling of applications and data flows', 'Authentication and multi-factor design', 'Audit logging and monitoring design', 'Data protection and retention design', 'Prioritised remediation plans'],
    approach: [DISCOVERY_STEP, { step: 'Review', detail: 'Architecture, configuration and access are reviewed against the risks that matter to you.' }, { step: 'Remediation plan', detail: 'Findings ranked by risk and effort, with fixes your team can make or we can make under contract.' }, QUOTE_STEP],
    deliverables: ['Review report with ranked findings', 'Threat model', 'Remediation plan', 'Re-review of fixed items'],
    boundaries: ['Formal certification audits and penetration tests that must be signed by an accredited body are arranged through qualified partners.', 'Testing is done only on systems you own or are authorised to test, in writing.'],
    faq: [
      { q: 'Are you a certification body?', a: 'No. SAMARTH reviews and designs. Where a certificate from an accredited auditor is required, it is arranged through a qualified partner.' },
      { q: 'Can you help us answer a customer\'s security questionnaire?', a: 'Yes, by establishing what is actually in place and what needs to change before the answers are written.' },
    ],
    related: ['cloud-and-modernisation', 'enterprise-software', 'government-digital-infrastructure'],
  },
  {
    slug: 'education-technology',
    title: 'Education and institutional systems',
    description: 'Systems for schools, colleges and universities: learning platforms, admissions, examinations, records, research management and campus operations.',
    lead: 'EduRankAI builds and runs its own learning, assessment and institutional platforms. SAMARTH brings that experience to schools, colleges and universities that need systems which fit how teaching, administration and research actually run.',
    problems: ['Admissions, fees, records and examinations in separate systems', 'Learning platforms nobody uses', 'Research administration done on paper and email', 'Reports to regulators assembled by hand'],
    scope: ['Learning management and course delivery', 'Admissions, enrolment and student records', 'Examination and assessment systems with human review', 'Research administration and management systems', 'Institutional ERP and integration', 'Digital campus and identity systems'],
    approach: [DISCOVERY_STEP, { step: 'Institution assessment', detail: 'Map how teaching, administration and research run today, and which systems hold what.' }, { step: 'Phased roadmap', detail: 'Start with the system that removes the most manual work, then integrate the rest in phases.' }, QUOTE_STEP],
    deliverables: ['Assessment and roadmap', 'Configured or built systems', 'Data migration from existing records', 'Training for staff and faculty'],
    boundaries: ['Academic decisions, grades and credentials remain the institution\'s own. Automated assessment is advisory and a person decides.', 'Student data is handled under the law that applies to the institution.'],
    faq: [
      { q: 'We are a single school, not a university. Can you help?', a: 'Yes. Scope follows the size of the institution, and a school often starts with one system.' },
      { q: 'Does EduRankAI award degrees through this?', a: 'No. EduRankAI is a technology company. Credentials are awarded by institutions and accredited partners, never by SAMARTH.' },
    ],
    related: ['research-infrastructure', 'data-and-analytics', 'ai-engineering'],
  },
  {
    slug: 'applied-research',
    title: 'Applied research and scientific computing',
    description: 'Research consultancy, simulation, modelling and scientific software for laboratories, universities and companies turning research into products.',
    lead: 'Applied research sits between a promising result and a working product. SAMARTH helps research teams and companies frame the question, build the models and software, and decide what the evidence actually supports.',
    problems: ['A research result that has never been tested outside the lab', 'Simulation code nobody can maintain', 'Computing that limits what questions can be asked', 'A company that needs research capacity it does not have'],
    scope: ['Research problem framing and feasibility', 'Simulation and computational modelling', 'Scientific and research software engineering', 'Machine learning for research data', 'Reproducible pipelines and documentation', 'Research-to-product assessment'],
    approach: [DISCOVERY_STEP, { step: 'Research plan', detail: 'The question, the method, the data and what result would change a decision.' }, { step: 'Build and test', detail: 'Models and software developed against agreed tests, with results reported including their uncertainty.' }, QUOTE_STEP],
    deliverables: ['Research plan', 'Models, code and data pipelines', 'Results with stated uncertainty', 'Documentation for reproduction'],
    boundaries: ['Results are reported as found, including negative results.', 'Authorship and intellectual property are agreed in writing before work starts.'],
    faq: [
      { q: 'Can you work alongside our own researchers?', a: 'Yes. Most engagements are joint, with your team owning the research direction.' },
      { q: 'Do you take on physical laboratory work?', a: 'Laboratory work is carried out through qualified partner laboratories where needed, as the contract states.' },
    ],
    related: ['research-infrastructure', 'technology-transfer', 'gpu-computing'],
  },
];

export function topicBySlug(slug: unknown): Topic | null {
  return TOPICS.find((t) => t.slug === slug) || null;
}

/** How a consultation actually proceeds. Describes what the software does, not a policy. */
export const CONSULTATION_PROCESS: readonly { step: string; detail: string }[] = [
  { step: 'Registration', detail: 'Tell us who you are, your country and your applicant category. You receive a reference and a private link to continue.' },
  { step: 'Applicant details', detail: 'Your organisation and contact details. Government and public-sector applicants also give department details, an authorised representative and any procurement requirements.' },
  { step: 'Project requirements', detail: 'What you want to build, improve, transform or achieve, and what you already have. Questions adapt to your kind of project.' },
  { step: 'Booking fee', detail: 'The consultation booking fee for your category and currency is shown with any tax, any payment charge and its terms before you commit. Pay online or against an invoice.' },
  { step: 'Call booking', detail: 'Once the payment is confirmed by the payment provider or recorded against your invoice, you give your preferred times and time zone.' },
  { step: 'Consultant assignment', detail: 'A human SAMARTH consultant is assigned and confirms the call. All professional advice comes from people, not software.' },
];

export const AI_ASSISTANCE_NOTICE =
  'AI may help you complete your registration and describe your requirements. It is not a consultant: it gives no professional advice, makes no commitments on SAMARTH\'s behalf, and every consultation, recommendation and commercial decision is made by a human SAMARTH consultant.';

// -------------------------------------------------------------------------------------------------
// WHO EACH CAPABILITY IS FOR, AND HOW IT IS BOUGHT (universal market reach)
// -------------------------------------------------------------------------------------------------
//
// SAMARTH serves people and organisations of every size. Each capability states who it suits, what
// to prepare, how an engagement can be structured, how it is priced and who does the work, so a
// small business or an individual can see a way in without reading enterprise language. Pricing
// statements describe the MODEL only: the consultation booking fee is configured per category and
// currency (fees.ts), packages carry their published prices (pricing.ts), and everything else is
// quoted. No amount is stated here.

export type SegmentId = 'individuals' | 'startups' | 'small-businesses' | 'growing-companies' | 'enterprises' | 'institutions' | 'nonprofits' | 'government';
export type TopicGroup = 'advice' | 'build' | 'ai' | 'industry' | 'infrastructure' | 'public';
export type EngagementId = 'consultation' | 'focused' | 'fixed_scope' | 'phased' | 'milestones' | 'support' | 'package' | 'contract';

export const TOPIC_GROUPS: readonly { id: TopicGroup; title: string; lead: string }[] = [
  { id: 'build', title: 'Software, cloud and security', lead: 'Websites, applications, first products, enterprise systems, cloud and security.' },
  { id: 'ai', title: 'AI, data and automation', lead: 'AI systems, automation of repetitive work, data platforms and decision support.' },
  { id: 'advice', title: 'Consulting and strategy', lead: 'Independent advice, assessments, roadmaps and technology transfer.' },
  { id: 'industry', title: 'Industry and manufacturing', lead: 'Automation, robotics and transformation for plants and industrial operations.' },
  { id: 'infrastructure', title: 'Infrastructure, computing and energy', lead: 'GPU computing, data centres, intelligent facilities and energy technology.' },
  { id: 'public', title: 'Government, education and research', lead: 'Public digital infrastructure, institutional systems and research capability.' },
];

/** How an engagement can be structured. Each is something the engagement records support today. */
export const ENGAGEMENT_OPTIONS: readonly { id: EngagementId; title: string; detail: string }[] = [
  { id: 'consultation', title: 'A consultation only', detail: 'Register, pay the booking fee shown for your category and currency, and talk to a human consultant. Nothing more is bought unless you choose it.' },
  { id: 'focused', title: 'Focused consultancy', detail: 'One defined question answered in writing, at the published general-consultancy price.' },
  { id: 'fixed_scope', title: 'Fixed-scope assignment', detail: 'One clearly defined deliverable, quoted at a fixed price after the consultation.' },
  { id: 'phased', title: 'Phased delivery', detail: 'Discovery first, then each phase quoted and approved separately. You can stop after any phase.' },
  { id: 'milestones', title: 'Milestone payments', detail: 'Payment tied to agreed, checkable milestones written into the quotation.' },
  { id: 'support', title: 'Maintenance and support', detail: 'A recurring agreement for maintenance, operations or advice after delivery.' },
  { id: 'package', title: 'Consultancy package', detail: 'An assessment and roadmap from the published package table, chosen to fit your category and size.' },
  { id: 'contract', title: 'Institutional or government contract', detail: 'Delivered under your procurement, approval and contracting rules, with payment against invoice where required.' },
];

export interface TopicProfile {
  group: TopicGroup;
  /** Who it usually suits. Never a restriction: anyone may ask about anything. */
  audiences: SegmentId[];
  /** What to have ready before the consultation. Documents are shared as links, never uploaded. */
  prepare: string[];
  engagement: EngagementId[];
  /** How it is priced, as a model. Never an amount. */
  commercial: string;
  /** Who does the work. Roles, not named people or claimed credentials. */
  team: string;
}

const PRICED_AFTER_CONSULTATION = 'The consultation booking fee is fixed for your applicant category and currency and shown before you pay. Any work after the call is quoted separately';

export const TOPIC_PROFILES: Readonly<Record<string, TopicProfile>> = {
  'technology-consultancy': { group: 'advice', audiences: ['individuals', 'startups', 'small-businesses', 'growing-companies', 'enterprises', 'institutions', 'nonprofits', 'government'], prepare: ['The question or decision in a few sentences', 'What you use today and roughly what it costs', 'Any deadline, budget or rule you must work within'], engagement: ['consultation', 'focused', 'package'], commercial: PRICED_AFTER_CONSULTATION + '. A focused consultancy or a published package follows only if you choose it, at its published price.', team: 'SAMARTH consultants with software, AI and engineering backgrounds.' },
  'ai-engineering': { group: 'ai', audiences: ['startups', 'small-businesses', 'growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['The task you want AI to help with', 'A few examples of the data or documents involved, as links', 'Who checks the result today and how'], engagement: ['consultation', 'fixed_scope', 'phased', 'milestones', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. A defined pilot is usually a fixed-scope assignment; a production rollout is quoted in phases with milestone payments.', team: 'AI and software engineers from EduRankAI research and engineering.' },
  'intelligent-systems': { group: 'ai', audiences: ['growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['The decisions the system should inform', 'Where the relevant data is held', 'Who acts on the output and how quickly'], engagement: ['consultation', 'phased', 'milestones', 'support'], commercial: PRICED_AFTER_CONSULTATION + ', usually in phases: decision mapping, a first model, then rollout.', team: 'AI, data and software engineers, with domain specialists where the decisions need them.' },
  'industrial-automation': { group: 'industry', audiences: ['small-businesses', 'growing-companies', 'enterprises'], prepare: ['A description of the process and the equipment', 'Where downtime, waste or safety exposure occurs', 'Site photos or drawings, shared as links'], engagement: ['consultation', 'fixed_scope', 'phased', 'milestones'], commercial: PRICED_AFTER_CONSULTATION + '. The site survey and the pilot are quoted on their own; hardware is quoted separately.', team: 'SAMARTH engineers, with qualified site partners for installation and safety-critical work.' },
  'manufacturing-transformation': { group: 'industry', audiences: ['small-businesses', 'growing-companies', 'enterprises'], prepare: ['What the plant makes and its main lines', 'The losses you already know about', 'Any production data you collect, even on paper'], engagement: ['consultation', 'package', 'phased', 'milestones'], commercial: PRICED_AFTER_CONSULTATION + '. A plant assessment can be a published package; pilots and rollouts are quoted per phase.', team: 'SAMARTH engineers with manufacturing, automation and computer-vision experience, and selected partners for equipment.' },
  'government-digital-infrastructure': { group: 'public', audiences: ['government'], prepare: ['The department, the level of government and the authorised representative', 'The procurement route and any approvals already in place', 'The services or systems concerned'], engagement: ['consultation', 'contract', 'phased'], commercial: 'Government applicants pay the same consultation booking fee, against an invoice where their rules require it. Projects are quoted individually under the contracting body\'s procurement rules.', team: 'SAMARTH consultants and engineers, with partners selected on the record for any part of the work.' },
  'enterprise-software': { group: 'build', audiences: ['growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['The teams and workflows the system must serve', 'The systems it must connect to', 'Your security and hosting requirements'], engagement: ['consultation', 'phased', 'milestones', 'support'], commercial: PRICED_AFTER_CONSULTATION + ', in phases with milestone payments, and a support agreement after go-live if you want one.', team: 'Software engineers, architects and testers from EduRankAI engineering.' },
  'gpu-computing': { group: 'infrastructure', audiences: ['startups', 'enterprises', 'institutions', 'government'], prepare: ['The workloads you expect to run', 'Data volumes and where the data lives', 'Power, space and budget constraints'], engagement: ['consultation', 'fixed_scope', 'phased'], commercial: PRICED_AFTER_CONSULTATION + '. A workload study is a fixed-scope assignment; hardware is bought by you or under a separate quotation.', team: 'Engineers who build and run AI computing for EduRankAI research.' },
  'data-centres': { group: 'infrastructure', audiences: ['enterprises', 'institutions', 'government'], prepare: ['Required capacity and growth', 'Candidate sites and their power and connectivity', 'Security and data-residency rules'], engagement: ['consultation', 'phased', 'milestones', 'contract'], commercial: PRICED_AFTER_CONSULTATION + ', starting with feasibility; construction is quoted by licensed contractors.', team: 'SAMARTH architects and coordinators, with licensed construction and electrical partners.' },
  'research-infrastructure': { group: 'public', audiences: ['institutions', 'government', 'nonprofits'], prepare: ['The research groups and their workloads', 'Data volumes and how long data must be kept', 'Funding constraints and timelines'], engagement: ['consultation', 'fixed_scope', 'phased', 'contract'], commercial: PRICED_AFTER_CONSULTATION + '. A needs survey is a fixed-scope assignment; capacity is acquired by the institution.', team: 'Engineers who run research computing, with institutional partners where needed.' },
  'technology-transfer': { group: 'advice', audiences: ['startups', 'growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['What the technology is and who owns it', 'Where it has been tested so far', 'What you want to do with it'], engagement: ['consultation', 'fixed_scope', 'phased'], commercial: PRICED_AFTER_CONSULTATION + '. Due diligence is usually a fixed-scope assignment; legal work is done by qualified lawyers.', team: 'SAMARTH consultants with research and engineering backgrounds, and qualified lawyers for agreements.' },
  robotics: { group: 'industry', audiences: ['small-businesses', 'growing-companies', 'enterprises', 'institutions'], prepare: ['The task and how it is done today', 'Cycle times, part variety and volumes', 'Photos or video of the task, shared as links'], engagement: ['consultation', 'fixed_scope', 'phased', 'milestones'], commercial: PRICED_AFTER_CONSULTATION + '. Feasibility and proof of concept come before any cell is bought.', team: 'Robotics and vision engineers, with integration partners for equipment.' },
  'intelligent-infrastructure': { group: 'infrastructure', audiences: ['enterprises', 'institutions', 'government'], prepare: ['The site or campus and its current systems', 'What you want to measure or control', 'Budget and timeline'], engagement: ['consultation', 'phased', 'milestones', 'contract', 'support'], commercial: PRICED_AFTER_CONSULTATION + ', across the lifecycle in phases; construction work is quoted by licensed contractors.', team: 'SAMARTH architects and engineers, with licensed contractors for construction and electrical work.' },
  'energy-technology': { group: 'infrastructure', audiences: ['small-businesses', 'enterprises', 'institutions', 'government'], prepare: ['Energy bills or consumption data', 'Sites and roof or land available', 'Any regulatory approvals already held'], engagement: ['consultation', 'fixed_scope', 'phased'], commercial: PRICED_AFTER_CONSULTATION + '. An energy assessment is a fixed-scope assignment; regulated work goes through licensed partners.', team: 'SAMARTH engineers, with licensed and authorised partners for any regulated scope.' },
  websites: { group: 'build', audiences: ['individuals', 'startups', 'small-businesses', 'nonprofits', 'institutions'], prepare: ['Who the site is for and what visitors should do', 'Your logo, photos and existing text, shared as links', 'Your domain name, if you already have one'], engagement: ['consultation', 'fixed_scope', 'support'], commercial: PRICED_AFTER_CONSULTATION + ', usually as one fixed-scope assignment. Hosting and the domain are paid by you.', team: 'Web designers and engineers from EduRankAI engineering.' },
  'web-and-mobile-applications': { group: 'build', audiences: ['startups', 'small-businesses', 'growing-companies', 'enterprises', 'institutions', 'nonprofits'], prepare: ['Who will use it and what they do today', 'The tools it must connect to', 'Examples of screens or apps you like, as links'], engagement: ['consultation', 'fixed_scope', 'phased', 'milestones', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. A first version is a fixed-scope assignment; later phases are quoted one at a time.', team: 'Software engineers and designers from EduRankAI engineering.' },
  'mvp-development': { group: 'build', audiences: ['individuals', 'startups'], prepare: ['The problem and who has it', 'What you have learned from potential users', 'Your budget and timeline for a first version'], engagement: ['consultation', 'focused', 'fixed_scope', 'phased'], commercial: PRICED_AFTER_CONSULTATION + '. Discovery or a prototype can be a fixed-scope assignment before any full build is quoted.', team: 'Product engineers and designers from EduRankAI engineering.' },
  'business-process-automation': { group: 'ai', audiences: ['small-businesses', 'growing-companies', 'enterprises', 'institutions', 'nonprofits', 'government'], prepare: ['One process you want automated, step by step', 'The tools used in that process', 'How long it takes and how often it goes wrong'], engagement: ['consultation', 'fixed_scope', 'phased', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. Automating one process is usually a fixed-scope assignment; more processes follow as separate phases.', team: 'Software and automation engineers from EduRankAI engineering.' },
  'cloud-and-modernisation': { group: 'build', audiences: ['small-businesses', 'growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['A list of your systems and where they run', 'Current hosting and licence costs', 'Known outages or limits'], engagement: ['consultation', 'fixed_scope', 'phased', 'milestones', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. The assessment is a fixed-scope assignment; migration is quoted step by step.', team: 'Infrastructure and software engineers from EduRankAI engineering.' },
  'data-and-analytics': { group: 'ai', audiences: ['small-businesses', 'growing-companies', 'enterprises', 'institutions', 'nonprofits', 'government'], prepare: ['The decisions or reports that matter most', 'Where the data lives today', 'Who will use the dashboards'], engagement: ['consultation', 'fixed_scope', 'phased', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. A first trusted report is a fixed-scope assignment; the platform grows in phases.', team: 'Data engineers and analysts from EduRankAI engineering.' },
  'cybersecurity-architecture': { group: 'build', audiences: ['startups', 'small-businesses', 'growing-companies', 'enterprises', 'institutions', 'government'], prepare: ['Your systems and who uses them', 'Any security requirement from a customer or regulator', 'Incidents you know about'], engagement: ['consultation', 'fixed_scope', 'support'], commercial: PRICED_AFTER_CONSULTATION + '. A review is a fixed-scope assignment; fixes are quoted separately if you want us to make them.', team: 'Security-minded software and infrastructure engineers, with accredited partners for formal audits.' },
  'education-technology': { group: 'public', audiences: ['institutions', 'government', 'nonprofits'], prepare: ['How admissions, teaching, examinations and records run today', 'The systems already in use', 'Regulatory reporting you must produce'], engagement: ['consultation', 'package', 'phased', 'milestones', 'support', 'contract'], commercial: PRICED_AFTER_CONSULTATION + '. An institution assessment can be a published package; systems are delivered in phases, under contract where your rules require it.', team: 'Engineers who build EduRankAI\'s own learning and assessment platforms.' },
  'applied-research': { group: 'public', audiences: ['individuals', 'startups', 'growing-companies', 'enterprises', 'institutions'], prepare: ['The research question and what decision it informs', 'Existing data, code or papers, shared as links', 'Constraints on time, data and publication'], engagement: ['consultation', 'fixed_scope', 'phased'], commercial: PRICED_AFTER_CONSULTATION + '. A feasibility study is a fixed-scope assignment; longer research is quoted in phases.', team: 'Researchers and research software engineers from EduRankAI research.' },
};

export function topicProfile(slug: unknown): TopicProfile | null {
  return TOPIC_PROFILES[String(slug || '')] || null;
}

export function topicsInGroup(group: TopicGroup): Topic[] {
  return TOPICS.filter((t) => TOPIC_PROFILES[t.slug]?.group === group);
}

export function engagementOption(id: EngagementId): { id: EngagementId; title: string; detail: string } | undefined {
  return ENGAGEMENT_OPTIONS.find((e) => e.id === id);
}

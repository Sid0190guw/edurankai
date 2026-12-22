// THE SEARCH ARCHITECTURE: every search intent SAMARTH answers, mapped to ONE primary page.
//
// Used by /admin/samarth/discovery (the map, its health checks, and the segment each landing page
// belongs to), by docs/samarth/seo/SEARCH_ARCHITECTURE.md, and by the tests that stop two pages from
// competing for the same intent (keyword cannibalisation).
//
// WHAT THIS IS NOT. It holds no search volume, difficulty or ranking figures, because none have been
// measured: the example queries are the phrasings people use for each intent, collected from the
// programme brief and the questions clients ask. Real demand and position data come from Search
// Console once it is connected, and are imported on /admin/samarth/discovery. Nothing here may be
// presented as measured.

import type { SegmentId } from '@/lib/samarth/catalog';

export type Intent = 'informational' | 'commercial' | 'transactional' | 'navigational';

export interface Cluster {
  id: string;
  name: string;
  intent: Intent;
  segment: SegmentId | 'all';
  /** The ONE page that should rank for this intent. */
  primary: string;
  /** Pages that support it and link to the primary. */
  supporting: string[];
  /** How people phrase it. Qualitative; never a volume. */
  queries: string[];
}

export const NOT_MEASURED = 'Not measured. Import Search Console data on this page to see real impressions, clicks and positions.';

export const CLUSTERS: readonly Cluster[] = [
  // Brand and navigation
  { id: 'brand', name: 'SAMARTH by EduRankAI', intent: 'navigational', segment: 'all', primary: '/samarth', supporting: ['/about', '/ecosystem'], queries: ['samarth edurankai', 'samarth technology consulting', 'edurankai consulting'] },
  { id: 'book-consultation', name: 'Booking a technology consultation', intent: 'transactional', segment: 'all', primary: '/samarth/consultation', supporting: ['/samarth/register', '/samarth/questions'], queries: ['book a technology consultation', 'technology consultation fee', 'talk to a technology consultant'] },
  { id: 'starting-point', name: 'Choosing where to start', intent: 'commercial', segment: 'all', primary: '/samarth/start', supporting: ['/samarth/for', '/samarth/consultancy'], queries: ['which technology service do I need', 'where to start with digital transformation', 'smallest way to start a software project'] },
  { id: 'consultancy-pricing', name: 'Consultancy packages and pricing', intent: 'commercial', segment: 'all', primary: '/samarth/consultancy', supporting: ['/samarth/consultation'], queries: ['technology consultancy packages', 'technology consulting price', 'it consulting rates'] },
  // Client segments
  { id: 'individuals', name: 'Technical help for individuals', intent: 'commercial', segment: 'individuals', primary: '/samarth/for/individuals', supporting: ['/samarth/services/technology-consultancy'], queries: ['technical consulting for individuals', 'hire a technology consultant as an individual', 'freelancer technical help'] },
  { id: 'startups', name: 'Technology for startups', intent: 'commercial', segment: 'startups', primary: '/samarth/for/startups', supporting: ['/samarth/services/mvp-development', '/samarth/x'], queries: ['software development for startups', 'technology consulting for entrepreneurs', 'startup technical partner'] },
  { id: 'small-business', name: 'Technology for small businesses', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/for/small-businesses', supporting: ['/samarth/services/websites', '/samarth/services/business-process-automation'], queries: ['small business technology consulting', 'it consulting for small business', 'custom software for local businesses', 'affordable technology consulting'] },
  { id: 'growing', name: 'Technology for growing companies', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/for/growing-companies', supporting: ['/samarth/services/enterprise-software', '/samarth/services/data-and-analytics'], queries: ['it consulting for growing companies', 'digital transformation for medium-sized companies', 'enterprise software for growing businesses'] },
  { id: 'enterprise', name: 'Enterprise technology and AI', intent: 'commercial', segment: 'enterprises', primary: '/samarth/for/enterprises', supporting: ['/samarth/services/intelligent-systems', '/samarth/services/enterprise-software'], queries: ['enterprise technology consulting', 'enterprise ai implementation partner', 'corporate digital transformation consulting'] },
  { id: 'institutions', name: 'Technology for universities and institutions', intent: 'commercial', segment: 'institutions', primary: '/samarth/for/institutions', supporting: ['/samarth/services/education-technology', '/samarth/services/research-infrastructure'], queries: ['university digital transformation', 'higher education technology consulting', 'school management system development'] },
  { id: 'nonprofits', name: 'Technology for non-profits', intent: 'commercial', segment: 'nonprofits', primary: '/samarth/for/nonprofits', supporting: ['/samarth/services/data-and-analytics'], queries: ['technology help for ngos', 'nonprofit software development', 'impact reporting system for foundations'] },
  { id: 'government', name: 'Government technology', intent: 'commercial', segment: 'government', primary: '/samarth/government', supporting: ['/samarth/services/government-digital-infrastructure'], queries: ['government digital transformation consulting', 'public sector technology consulting', 'digital governance consulting'] },
  // Management consulting: the practice as a whole, then one page per practice.
  { id: 'management-consulting', name: 'Management consulting', intent: 'commercial', segment: 'all', primary: '/samarth/management-consulting', supporting: ['/samarth/services', '/samarth/consultation'], queries: ['management consulting', 'management consulting firm', 'management consulting services', 'business consulting services', 'business consultant for my company', 'consulting firm in india'] },
  { id: 'strategy', name: 'Strategy consulting', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/strategy-consulting', supporting: ['/samarth/management-consulting'], queries: ['strategy consulting', 'corporate strategy consultant', 'market entry strategy consulting', 'growth strategy for my business'] },
  { id: 'operations', name: 'Operations and supply chain consulting', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/operations-consulting', supporting: ['/samarth/management-consulting'], queries: ['operations consulting', 'supply chain consulting', 'procurement consulting', 'lean process improvement consultant'] },
  { id: 'financial-advisory', name: 'Financial advisory and transactions', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/financial-advisory', supporting: ['/samarth/management-consulting'], queries: ['financial advisory services for companies', 'business plan and financial model', 'turnaround consulting', 'working capital improvement'] },
  { id: 'hr', name: 'HR and organisation consulting', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/hr-consulting', supporting: ['/samarth/management-consulting'], queries: ['hr consulting', 'organisation design consulting', 'grading and pay structure design', 'change management consulting'] },
  { id: 'marketing', name: 'Marketing, sales and pricing consulting', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/services/marketing-consulting', supporting: ['/samarth/management-consulting'], queries: ['marketing consulting', 'pricing strategy consulting', 'sales strategy consultant', 'go-to-market strategy'] },
  { id: 'risk', name: 'Risk and compliance consulting', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/risk-and-compliance', supporting: ['/samarth/management-consulting'], queries: ['risk and compliance consulting', 'enterprise risk management framework', 'internal controls consulting', 'data protection compliance programme'] },
  { id: 'sustainability', name: 'Sustainability and climate consulting', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/sustainability-consulting', supporting: ['/samarth/management-consulting', '/samarth/services/energy-technology'], queries: ['sustainability consulting', 'esg consulting', 'carbon emissions baseline', 'decarbonisation plan'] },
  { id: 'healthcare', name: 'Healthcare consulting', intent: 'commercial', segment: 'institutions', primary: '/samarth/services/healthcare-consulting', supporting: ['/samarth/management-consulting'], queries: ['healthcare consulting', 'hospital management consulting', 'health economics consulting', 'pharma market access consulting'] },
  { id: 'financial-services', name: 'Financial services consulting', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/financial-services-consulting', supporting: ['/samarth/management-consulting'], queries: ['banking consulting', 'insurance consulting', 'lending process redesign', 'fintech operating model'] },
  { id: 'agriculture', name: 'Agriculture and food consulting', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/services/agriculture-consulting', supporting: ['/samarth/management-consulting'], queries: ['agriculture consulting', 'agribusiness consulting', 'farmer producer organisation support', 'food processing feasibility study'] },
  { id: 'infrastructure', name: 'Infrastructure and transport advisory', intent: 'commercial', segment: 'government', primary: '/samarth/services/infrastructure-advisory', supporting: ['/samarth/management-consulting', '/samarth/government'], queries: ['infrastructure advisory', 'feasibility study for an infrastructure project', 'transport planning consultant', 'project management consultancy'] },
  { id: 'public-policy', name: 'Public policy and economic consulting', intent: 'commercial', segment: 'government', primary: '/samarth/services/public-policy-consulting', supporting: ['/samarth/management-consulting', '/samarth/government'], queries: ['public policy consulting', 'programme evaluation', 'economic impact study', 'cost benefit analysis consultant'] },
  { id: 'aerospace', name: 'Aerospace and space consulting', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/aerospace-consulting', supporting: ['/samarth/management-consulting'], queries: ['aerospace consulting', 'space industry consulting', 'aerospace supplier qualification', 'satellite data applications'] },
  // Services
  { id: 'websites', name: 'Website development', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/services/websites', supporting: ['/samarth/for/small-businesses'], queries: ['website development for small companies', 'business website design and development', 'institution website development'] },
  { id: 'apps', name: 'Web and mobile application development', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/web-and-mobile-applications', supporting: ['/samarth/services/enterprise-software'], queries: ['custom web application development', 'mobile app development company', 'customer portal development'] },
  { id: 'mvp', name: 'MVP and product development', intent: 'commercial', segment: 'startups', primary: '/samarth/services/mvp-development', supporting: ['/samarth/for/startups'], queries: ['mvp development', 'startup product development', 'prototype development for startups'] },
  { id: 'automation', name: 'Business process automation', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/services/business-process-automation', supporting: ['/samarth/for/small-businesses'], queries: ['business process automation consulting', 'workflow automation for small business', 'automate business operations'] },
  { id: 'cloud', name: 'Cloud migration and modernisation', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/cloud-and-modernisation', supporting: ['/samarth/questions'], queries: ['cloud migration for smes', 'legacy system modernisation', 'technology modernisation for established firms'] },
  { id: 'data', name: 'Data platforms and analytics', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/data-and-analytics', supporting: ['/samarth/services/intelligent-systems'], queries: ['data analytics consulting', 'enterprise data platform development', 'business dashboard development'] },
  { id: 'security', name: 'Security architecture', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/cybersecurity-architecture', supporting: ['/samarth/services/cloud-and-modernisation'], queries: ['cybersecurity architecture consulting', 'application security review', 'security design review for software'] },
  { id: 'enterprise-software', name: 'Enterprise software and integration', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/enterprise-software', supporting: ['/samarth/for/enterprises'], queries: ['enterprise software development', 'erp implementation and integration', 'system integration services'] },
  { id: 'ai-engineering', name: 'AI engineering and implementation', intent: 'commercial', segment: 'all', primary: '/samarth/services/ai-engineering', supporting: ['/samarth/services/intelligent-systems'], queries: ['ai consulting', 'generative ai implementation', 'ai implementation for small businesses', 'machine learning engineering services'] },
  { id: 'intelligent-systems', name: 'Intelligent systems and decision support', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/intelligent-systems', supporting: ['/samarth/services/ai-engineering'], queries: ['intelligent platform development', 'decision support system development', 'intelligent automation consulting'] },
  { id: 'consultancy', name: 'Technology consultancy', intent: 'commercial', segment: 'all', primary: '/samarth/services/technology-consultancy', supporting: ['/samarth/consultancy'], queries: ['technology consulting', 'it strategy consulting', 'technology roadmap consulting'] },
  { id: 'education', name: 'Education and institutional systems', intent: 'commercial', segment: 'institutions', primary: '/samarth/services/education-technology', supporting: ['/samarth/for/institutions'], queries: ['university management system', 'learning management system development', 'institutional erp development'] },
  { id: 'research', name: 'Applied research and scientific computing', intent: 'commercial', segment: 'institutions', primary: '/samarth/services/applied-research', supporting: ['/samarth/services/research-infrastructure'], queries: ['research and development support', 'scientific software development', 'simulation and modelling services'] },
  { id: 'research-infra', name: 'Research infrastructure', intent: 'commercial', segment: 'institutions', primary: '/samarth/services/research-infrastructure', supporting: ['/samarth/services/gpu-computing'], queries: ['research computing infrastructure', 'virtual laboratory platform', 'university hpc planning'] },
  { id: 'gpu', name: 'GPU and AI computing', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/gpu-computing', supporting: ['/samarth/services/data-centres'], queries: ['gpu infrastructure consulting', 'ai infrastructure development', 'high performance computing consulting'] },
  { id: 'data-centres', name: 'Data centre architecture', intent: 'commercial', segment: 'enterprises', primary: '/samarth/services/data-centres', supporting: ['/samarth/services/intelligent-infrastructure'], queries: ['data centre architecture consulting', 'data center feasibility study', 'government cloud planning'] },
  { id: 'manufacturing', name: 'Manufacturing and industrial transformation', intent: 'commercial', segment: 'small-businesses', primary: '/samarth/services/manufacturing-transformation', supporting: ['/samarth/industry', '/samarth/services/industrial-automation'], queries: ['manufacturing digital transformation', 'smart factory consulting', 'computer vision quality inspection'] },
  { id: 'industrial-automation', name: 'Industrial automation', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/industrial-automation', supporting: ['/samarth/services/robotics'], queries: ['industrial automation consulting', 'predictive maintenance system', 'industrial iot implementation'] },
  { id: 'robotics', name: 'Robotics', intent: 'commercial', segment: 'growing-companies', primary: '/samarth/services/robotics', supporting: ['/samarth/services/industrial-automation'], queries: ['robotics integration services', 'robot cell feasibility study'] },
  { id: 'energy', name: 'Energy technology', intent: 'commercial', segment: 'all', primary: '/samarth/services/energy-technology', supporting: ['/samarth/engineering'], queries: ['energy management system consulting', 'renewable energy feasibility study'] },
  { id: 'tech-transfer', name: 'Technology transfer', intent: 'commercial', segment: 'institutions', primary: '/samarth/services/technology-transfer', supporting: ['/samarth/services/applied-research'], queries: ['technology transfer consulting', 'research commercialisation support', 'technical due diligence'] },
  { id: 'industries', name: 'Industries served', intent: 'informational', segment: 'all', primary: '/samarth/industries', supporting: ['/samarth/industry'], queries: ['technology consulting for logistics companies', 'software development for healthcare providers', 'ai for retail businesses'] },
  { id: 'international', name: 'International engagements', intent: 'commercial', segment: 'all', primary: '/samarth/international', supporting: ['/samarth/consultation'], queries: ['offshore technology consulting india', 'international software development partner', 'technology consultancy for overseas clients'] },
  // Answers and guides
  { id: 'how-it-works', name: 'How engagements work', intent: 'informational', segment: 'all', primary: '/samarth/questions', supporting: ['/samarth/consultation'], queries: ['how does a consulting engagement work', 'what information is needed for a project estimate', 'how are milestone payments structured'] },
  { id: 'cost-guides', name: 'Planning and cost guides', intent: 'informational', segment: 'all', primary: '/samarth/insights', supporting: ['/samarth/questions'], queries: ['how to estimate software development cost', 'how to choose a software development partner', 'how to plan a government technology platform'] },
  // Programmes
  { id: 'venture', name: 'Venture building', intent: 'commercial', segment: 'startups', primary: '/samarth/x', supporting: ['/samarth/x/apply', '/samarth/for/startups'], queries: ['ai startup incubation programme', 'venture building programme', 'research to product venture'] },
  { id: 'careers', name: 'Consulting positions at SAMARTH', intent: 'navigational', segment: 'all', primary: '/samarth/careers', supporting: [], queries: ['consulting jobs in india', 'management consultant jobs', 'associate consultant jobs', 'principal consultant jobs', 'samarth careers', 'strategy consulting careers india'] },
  { id: 'partners', name: 'Technology partner registration', intent: 'transactional', segment: 'all', primary: '/samarth/partners', supporting: [], queries: ['become a technology partner', 'engineering partner registration'] },
  { id: 'events', name: 'Hackathons and AI challenges', intent: 'informational', segment: 'all', primary: '/samarth/events', supporting: ['/samarth/x'], queries: ['ai hackathon', 'intelligent systems challenge'] },
];

export interface MapIssue { kind: 'unknown_url' | 'duplicate_query' | 'no_queries' | 'self_support'; cluster: string; detail: string }

/**
 * Health of the map against the routes that exist. A query in two clusters with DIFFERENT primary
 * pages is cannibalisation: two pages competing for the same search.
 */
export function checkSearchMap(known: ReadonlySet<string>, clusters: readonly Cluster[] = CLUSTERS): MapIssue[] {
  const issues: MapIssue[] = [];
  const seen = new Map<string, string>();
  for (const c of clusters) {
    if (!known.has(c.primary)) issues.push({ kind: 'unknown_url', cluster: c.id, detail: c.primary + ' is not a public page.' });
    for (const s of c.supporting) {
      if (!known.has(s)) issues.push({ kind: 'unknown_url', cluster: c.id, detail: s + ' is not a public page.' });
      if (s === c.primary) issues.push({ kind: 'self_support', cluster: c.id, detail: c.primary + ' supports itself.' });
    }
    if (!c.queries.length) issues.push({ kind: 'no_queries', cluster: c.id, detail: 'No example queries.' });
    for (const q of c.queries) {
      const k = q.toLowerCase().trim();
      const prev = seen.get(k);
      if (prev && prev !== c.primary) issues.push({ kind: 'duplicate_query', cluster: c.id, detail: '"' + q + '" also maps to ' + prev + '.' });
      seen.set(k, c.primary);
    }
  }
  return issues;
}

/** The cluster whose PRIMARY page this is, if any. */
export function clusterForPath(path: string): Cluster | null {
  const p = path.replace(/\/+$/, '') || '/';
  return CLUSTERS.find((c) => c.primary === p) || null;
}

/** The client segment a landing page belongs to, for segment-level reporting. */
export function segmentForPath(path: string): SegmentId | 'all' {
  const p = path.replace(/\/+$/, '') || '/';
  const m = /^\/samarth\/for\/([a-z-]+)$/.exec(p);
  if (m) return m[1] as SegmentId;
  const primary = clusterForPath(p);
  if (primary) return primary.segment;
  const supporting = CLUSTERS.find((c) => c.supporting.includes(p));
  return supporting ? supporting.segment : 'all';
}

/** Which cluster a search query belongs to, by its words. Used to roll imported queries up. */
export function clusterForQuery(query: string): Cluster | null {
  const words = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  if (!words.length) return null;
  let best: Cluster | null = null;
  let bestScore = 0;
  for (const c of CLUSTERS) {
    for (const q of c.queries) {
      const qw = new Set(q.split(/[^a-z0-9]+/).filter((w) => w.length > 2));
      let hit = 0;
      for (const w of words) if (qw.has(w)) hit++;
      const score = hit / Math.max(qw.size, 1);
      if (hit >= 2 && score > bestScore) { best = c; bestScore = score; }
    }
  }
  return best;
}

/** Brand or not, for the brand / non-brand split. */
export function isBrandQuery(query: string): boolean {
  return /\b(samarth|edu\s*rank|edurankai|aquintutor)\b/i.test(String(query || ''));
}

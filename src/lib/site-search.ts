// Site search: the static part. /search combines this with two database lookups (open roles and
// published HEI institutions), each of which may fail on its own without taking the page down.
//
// The registry lists the pages a visitor is likely to be looking for, in the words of the pages
// themselves. Every href here must be a real page (site-search.test.ts checks each one against
// src/pages), and nothing is listed that a signed-out visitor cannot open.

import { TOPICS } from './samarth/catalog';
import { publishedAnnouncements, categoryLabel } from './public-announcements';

export type ResultKind = 'page' | 'record' | 'service' | 'role' | 'institution';

export interface SearchResult {
  kind: ResultKind;
  title: string;
  href: string;
  text: string;
  /** Section or type, printed above the title. */
  meta: string;
}

export interface SitePage { title: string; href: string; text: string; section: string; keywords?: string }

export const SITE_PAGES: readonly SitePage[] = [
  { section: 'EduRankAI', title: 'Home', href: '/', text: 'Working towards artificial superintelligence: the research programme, SAMARTH consulting, careers and HEI.', keywords: 'edurankai home artificial superintelligence asi research consulting consultancy careers jobs education' },
  { section: 'Research', title: 'Research', href: '/research', text: 'How intelligent systems learn, reason and generalise; the ANANTA and EVS programmes.', keywords: 'artificial superintelligence asi reasoning learning generalisation publications' },
  { section: 'Research', title: 'ANANTA, the model programme', href: '/research/ananta', text: 'The first ANANTA model is planned for release by September 2027.', keywords: 'model llm language model reasoning release 2027' },
  { section: 'Research', title: 'EVS, the experimental programme', href: '/research/evs', text: 'Architectures, learning methods, optimisation and evaluation.', keywords: 'experiments experimental model' },
  { section: 'Research', title: 'Announcements', href: '/announcements', text: 'Official records with permanent identifiers, versions and SHA-256 hashes.', keywords: 'news records publications press' },
  { section: 'EduRankAI', title: 'About EduRankAI', href: '/about', text: 'A research, consulting and education organisation based in India, working towards artificial superintelligence as a long-term objective.', keywords: 'company organisation mission principles founder' },
  { section: 'EduRankAI', title: 'Careers and open roles', href: '/careers', text: 'Research, engineering and operations roles at every level.', keywords: 'jobs hiring internship apply vacancies work' },
  { section: 'EduRankAI', title: 'Events', href: '/events', text: 'Talks, workshops and events.' },
  { section: 'EduRankAI', title: 'Contact', href: '/contact', text: 'How to reach EduRankAI.', keywords: 'email phone address support help' },
  { section: 'EduRankAI', title: 'Questions', href: '/faq', text: 'Answers to common questions.', keywords: 'faq help' },
  { section: 'EduRankAI', title: 'Ecosystem', href: '/ecosystem', text: 'Every product and division on the EduRankAI platform.', keywords: 'products ventures' },
  { section: 'EduRankAI', title: 'Team', href: '/team', text: 'The people of EduRankAI.' },
  { section: 'EduRankAI', title: 'Developers', href: '/developers', text: 'Building on EduRankAI.', keywords: 'api' },
  { section: 'EduRankAI', title: 'Verify a credential or document', href: '/verify', text: 'Check a certificate, letter or identity issued through EduRankAI.', keywords: 'certificate verification letter' },
  { section: 'HEI', title: 'Holistic Education Index', href: '/hei', text: 'Educational intelligence for students. A working directory of institutions; first rankings in July 2027.', keywords: 'university college institution ranking rankings directory' },
  { section: 'HEI', title: 'HEI methodology', href: '/hei/v1', text: 'What HEI measures and how.', keywords: 'methodology weights dimensions' },
  { section: 'HEI', title: 'Register an institution', href: '/hei/register', text: 'For higher education institutions taking part in HEI.' },
  { section: 'SAMARTH', title: 'SAMARTH', href: '/samarth', text: 'Consulting, research and engineering for individuals, companies, institutions and governments.', keywords: 'consulting consultancy advisory' },
  { section: 'SAMARTH', title: 'Request a consultation', href: '/samarth/register', text: 'Every SAMARTH engagement begins with a consultation with a specialist.', keywords: 'book consultation start engagement fee' },
  { section: 'SAMARTH', title: 'How a consultation works', href: '/samarth/consultation', text: 'The consultation, its fee, and what happens after it.' },
  { section: 'SAMARTH', title: 'Services', href: '/samarth/services', text: 'Every SAMARTH capability.', keywords: 'capabilities services catalogue' },
  { section: 'SAMARTH', title: 'Management consulting', href: '/samarth/management-consulting', text: 'Strategy, operations, finance, HR, marketing, risk and sustainability consulting, and sector practices.', keywords: 'management consulting consultancy business consultant strategy advisory' },
  { section: 'SAMARTH', title: 'Industries', href: '/samarth/industries', text: 'Sectors SAMARTH works in.', keywords: 'sectors primary secondary tertiary' },
  { section: 'SAMARTH', title: 'Government', href: '/samarth/government', text: 'Engagements with governments and public bodies.', keywords: 'public sector ministry state' },
  { section: 'SAMARTH', title: 'Engineering', href: '/samarth/engineering', text: 'Engineering and technology implementation.' },
  { section: 'SAMARTH', title: 'Working internationally', href: '/samarth/international', text: 'SAMARTH engagements outside India.', keywords: 'global international currency' },
  { section: 'SAMARTH', title: 'SAMARTH questions', href: '/samarth/questions', text: 'Answers about SAMARTH engagements and fees.' },
  { section: 'SAMARTH', title: 'Consulting jobs at SAMARTH', href: '/samarth/careers', text: 'Associate and Principal Consultant positions in every practice, Pan India, open to everybody.', keywords: 'careers jobs hiring consultant associate principal positions vacancies' },
  { section: 'SAMARTH X', title: 'SAMARTH X, venture building', href: '/samarth/x', text: 'For founders: teams, resources and planned founder sustenance stipends.', keywords: 'startup founder venture incubator stipend' },
  { section: 'SAMARTH X', title: 'Apply to SAMARTH X', href: '/samarth/x/apply', text: 'Apply as a founder.' },
  { section: 'AquinTutor', title: 'AquinTutor', href: '/aquintutor', text: 'The learning platform. It is not open yet.', keywords: 'courses learning tutor assessments' },
  { section: 'Policies', title: 'Policies', href: '/policy', text: 'EduRankAI policies.', keywords: 'policy rules' },
  { section: 'Policies', title: 'Privacy', href: '/p/privacy', text: 'How EduRankAI handles personal data.', keywords: 'data protection personal information' },
  { section: 'Policies', title: 'Terms', href: '/p/terms', text: 'Terms of use.' },
  { section: 'Policies', title: 'Accessibility', href: '/accessibility', text: 'Accessibility of EduRankAI\'s sites.' },
  { section: 'Policies', title: 'Recruitment policy', href: '/policy/recruitment', text: 'How recruitment works at EduRankAI.' },
  { section: 'Policies', title: 'Image credits', href: '/image-credits', text: 'Every photograph used on the site and its source.' },
];

/** Lower-case words of at least two characters, at most eight of them. */
export function queryTokens(q: string): string[] {
  return String(q || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
}

/** 0 when any token is missing; otherwise higher for title matches and whole words. */
export function scoreText(tokens: readonly string[], title: string, body: string): number {
  if (tokens.length === 0) return 0;
  const t = title.toLowerCase();
  const b = body.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    const inTitle = t.includes(tok);
    const inBody = b.includes(tok);
    if (!inTitle && !inBody) return 0;
    score += inTitle ? 3 : 1;
    if (new RegExp('\\b' + tok + '\\b').test(t)) score += 1;
  }
  return score;
}

/** Pages, official records and SAMARTH services matching the query, best first. */
export function searchStatic(q: string, now: Date = new Date()): SearchResult[] {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return [];
  const scored: { r: SearchResult; s: number }[] = [];
  for (const p of SITE_PAGES) {
    const s = scoreText(tokens, p.title, p.text + ' ' + p.section + ' ' + (p.keywords || ''));
    if (s > 0) scored.push({ s: s + 0.5, r: { kind: 'page', title: p.title, href: p.href, text: p.text, meta: p.section } });
  }
  for (const a of publishedAnnouncements(now)) {
    const body = a.dek + ' ' + a.kicker + ' ' + a.id + ' ' + a.sections.map((x) => x.heading + ' ' + x.paragraphs.join(' ')).join(' ');
    const s = scoreText(tokens, a.title, body);
    if (s > 0) scored.push({ s, r: { kind: 'record', title: a.title, href: '/announcements/' + a.slug, text: a.dek, meta: categoryLabel(a.category) + ', ' + a.id } });
  }
  for (const t of TOPICS) {
    const s = scoreText(tokens, t.title, t.description + ' ' + t.scope.join(' ') + ' ' + t.problems.join(' '));
    if (s > 0) scored.push({ s, r: { kind: 'service', title: t.title, href: '/samarth/services/' + t.slug, text: t.description, meta: 'SAMARTH service' } });
  }
  return scored.sort((x, y) => y.s - x.s).map((x) => x.r);
}

/** Escapes LIKE wildcards so a query is matched literally. */
export function likePattern(q: string): string {
  return '%' + String(q || '').trim().slice(0, 80).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

// PUBLIC announcements: EduRankAI's dated, permanent public record of what it has decided,
// published or begun. Rendered at /announcements and /announcements/<slug>.
//
// NOT src/lib/announcements.ts. That module is the INTERNAL notice board (company, department,
// project and location notices for people with a workspace, with read receipts and expiry). Nothing
// here touches its tables, and nothing there is public.
//
// WHY THIS REPLACES PUBLIC ROADMAPS. A roadmap on a public page reads as a list of intentions with
// percentages beside them. An announcement is a dated statement with its own permanent URL: it says
// what was decided, what it means, and what it does not mean. Internal milestones and completion
// figures stay in the admin and research environments.
//
// EDITORIAL RULES (enforced by public-announcements.test.ts):
//  - Every entry has a permanent slug. A slug is never changed or reused once published; a mistake
//    is fixed with a dated entry in `corrections`, which the page prints.
//  - An entry dated in the future is SCHEDULED: no listing or page shows it until that date.
//  - Every entry names the photograph that illustrates it (src/data/editorial-images.ts) and links
//    only to pages that exist.
//  - Nothing here states a number, a capability or a date that has not been decided. Confidential
//    technical detail (architectures, model sizes, training data, results) is never published here.
//
// Drafting, review and approval: an entry reaches the site only when the change that adds it is
// reviewed and merged, so its whole history (who wrote it, who approved it, every correction) is
// the repository's history.

import type { EditorialImageKey } from '@/data/editorial-images';

export const ANNOUNCEMENT_CATEGORIES = [
  { id: 'institutional', label: 'Institutional announcement', plural: 'Institutional announcements' },
  { id: 'research', label: 'Research announcement', plural: 'Research announcements' },
  { id: 'scientific', label: 'Scientific development', plural: 'Scientific developments' },
  { id: 'publication', label: 'Research publication', plural: 'Research publications' },
  { id: 'news', label: 'News', plural: 'News' },
  { id: 'engineering', label: 'Engineering development', plural: 'Engineering developments' },
  { id: 'partnership', label: 'Partnership', plural: 'Partnerships' },
  { id: 'event', label: 'Event', plural: 'Events' },
  { id: 'appointment', label: 'Appointment', plural: 'Appointments' },
  { id: 'commercial', label: 'Commercial development', plural: 'Commercial developments' },
] as const;

export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number]['id'];

export interface AnnouncementSection {
  heading: string;
  paragraphs: string[];
  list?: string[];
}

export interface PublicAnnouncement {
  slug: string;
  category: AnnouncementCategory;
  /** The programme or subject, printed above the title. */
  kicker: string;
  title: string;
  /** One or two sentences: the whole announcement for someone who reads nothing else. */
  dek: string;
  /** Publication date, YYYY-MM-DD. A future date schedules the entry. */
  published: string;
  updated?: string;
  image: EditorialImageKey;
  facts: { label: string; value: string }[];
  sections: AnnouncementSection[];
  related: { label: string; href: string; note: string }[];
  corrections: { date: string; note: string }[];
}

export const PUBLIC_ANNOUNCEMENTS: readonly PublicAnnouncement[] = [
  {
    slug: 'hei-inaugural-rankings-july-2027',
    category: 'institutional',
    kicker: 'Holistic Education Index',
    title: 'The first EduRankAI rankings of higher education institutions will be published in July 2027',
    dek: 'The Holistic Education Index (HEI) will publish its first rankings of higher education institutions in July 2027. Until then, the institutions shown on HEI pages form a working directory, not a ranking.',
    published: '2026-12-13',
    image: 'hei-chandigarh',
    facts: [
      { label: 'First publication', value: 'July 2027' },
      { label: 'Covers', value: 'Higher education institutions' },
      { label: 'Methodology', value: 'Published on the HEI pages; under academic advisory review' },
      { label: 'Before July 2027', value: 'A working directory of institutions, not a ranking' },
      { label: 'Payment', value: 'HEI takes no payment from any institution it assesses' },
    ],
    sections: [
      {
        heading: 'Why institutions need to be understood',
        paragraphs: [
          'A student chooses a university once and lives with the consequences for decades. Governments fund institutions on the strength of what is known about them, employers read their degrees as signals, and families plan years ahead around them.',
          'Much of what is published about higher education measures what an institution is able to present: its reputation among other institutions, its citation counts, its wealth. Far less describes what the institution does for the people who study there. The Holistic Education Index exists to describe institutions by that second measure.',
        ],
      },
      {
        heading: 'A multidimensional assessment',
        paragraphs: [
          'HEI does not reduce an institution to a single input. Its methodology assesses four connected areas:',
        ],
        list: [
          'Holistic development: what the institution does every day for the physical, intellectual, emotional and social development of its students, as daily practice rather than occasional programmes.',
          'Research and innovation: what students do with that development, including original work, application and invention.',
          'Excellence: what graduates become, measured against what their starting conditions would have predicted, so that an institution which transforms possibility is recognised ahead of one that only admits students who were already advantaged.',
          'Student wellbeing: treated as a duty shared by society, government and the institution, and measured in aggregate, never as data about a named individual.',
        ],
      },
      {
        heading: 'The research behind it',
        paragraphs: [
          'The weighting of these areas, their sub-measures and the evidence each one draws on are set out in the methodology published on the HEI pages. The methodology is under academic advisory review.',
          'HEI takes no payment from any institution it assesses, any government whose programmes it evaluates, or any organisation with an interest in the result. No institution can pay for its position.',
        ],
      },
      {
        heading: 'What July 2027 is',
        paragraphs: [
          'July 2027 is the first time HEI will publish rankings. It is the inaugural edition of the index, and the first point at which the order of institutions on an HEI page will carry meaning.',
          'Until then, institution profiles and lists on the HEI pages are a working directory used to build and test the assessment. Their order is not a ranking and should not be cited as one.',
        ],
      },
      {
        heading: 'How institutions take part',
        paragraphs: [
          'Higher education institutions can register on the HEI portal, claim their profile and submit evidence. Evidence an institution submits is reviewed before it is used.',
        ],
      },
    ],
    related: [
      { label: 'The Holistic Education Index', href: '/hei', note: 'The index, its directory and its published findings.' },
      { label: 'Methodology and rationale', href: '/ecosystem/hei', note: 'What HEI measures, and why existing rankings leave it out.' },
      { label: 'Register an institution', href: '/hei/register', note: 'For higher education institutions taking part.' },
    ],
    corrections: [],
  },
  {
    slug: 'ananta-first-model-september-2027',
    category: 'research',
    kicker: 'ANANTA',
    title: 'The first ANANTA model is planned for release by September 2027',
    dek: 'ANANTA is EduRankAI\'s foundation model research programme. Its first model is planned for release by September 2027. EVS, the existing experimental model programme, continues to develop the capabilities that contribute to it.',
    published: '2026-12-13',
    image: 'blackboard',
    facts: [
      { label: 'First model', value: 'Planned for release by September 2027' },
      { label: 'Experimental programme', value: 'EVS, in progress now' },
      { label: 'Research questions', value: 'Published on the research page' },
      { label: 'Not covered here', value: 'Architecture, size, training data and evaluation results' },
    ],
    sections: [
      {
        heading: 'The question behind ANANTA',
        paragraphs: [
          'A child at a blackboard learns arithmetic from a handful of worked examples and a teacher who explains why they work. The most capable language models learn from very large volumes of text. The distance between those two ways of learning is the question EduRankAI\'s research is organised around.',
          'The research programme has published the questions it is working on:',
        ],
        list: [
          'Can a model learn a subject from one well-written textbook, rather than from vast quantities of text?',
          'What does an architecture look like when reasoning is its primary operation, rather than a side effect?',
          'How can a system update its understanding of the world from a few examples, as people do?',
          'What is the smallest model that can reason well across domains?',
          'How should a model be evaluated when the goal is reasoning, rather than passing benchmarks?',
        ],
      },
      {
        heading: 'Why education is where it is tested',
        paragraphs: [
          'Learning is where intelligence is most visible and most testable. To explain a concept to one particular learner, at that learner\'s pace and starting from what they already know, a model has to represent the subject, the learner and the gap between them. That is why EduRankAI develops and evaluates its models in education first.',
        ],
      },
      {
        heading: 'EVS and ANANTA',
        paragraphs: [
          'EVS is EduRankAI\'s existing experimental model development programme. Its capabilities are being enhanced progressively, and that work contributes to ANANTA.',
          'The first ANANTA model is one release within the programme. It is not the completion of EduRankAI\'s research architecture, which continues to be developed after it.',
        ],
      },
      {
        heading: 'What this announcement does not cover',
        paragraphs: [
          'This announcement does not describe ANANTA\'s architecture, size, training data or evaluation results. That information is confidential research and is not published here.',
        ],
      },
    ],
    related: [
      { label: 'The research programme', href: '/research', note: 'The thesis, the architectural principles and the open questions.' },
      { label: 'Research careers', href: '/careers', note: 'Open research and engineering roles.' },
    ],
    corrections: [],
  },
];

/** Today as YYYY-MM-DD in India, where publication dates are set. */
export function todayInIndia(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Published entries, newest first. A future-dated entry is scheduled and stays hidden. */
export function publishedAnnouncements(now: Date = new Date()): PublicAnnouncement[] {
  const today = todayInIndia(now);
  return PUBLIC_ANNOUNCEMENTS.filter((a) => a.published <= today)
    .slice()
    .sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0));
}

export function announcementBySlug(slug: unknown, now: Date = new Date()): PublicAnnouncement | null {
  const s = String(slug || '');
  return publishedAnnouncements(now).find((a) => a.slug === s) || null;
}

export function categoryLabel(id: string): string {
  return ANNOUNCEMENT_CATEGORIES.find((c) => c.id === id)?.label || 'Announcement';
}

export function isAnnouncementCategory(id: unknown): id is AnnouncementCategory {
  return ANNOUNCEMENT_CATEGORIES.some((c) => c.id === id);
}

/** Categories with at least one published entry, so a filter never leads to an empty page. */
export function categoriesInUse(now: Date = new Date()): { id: AnnouncementCategory; plural: string; count: number }[] {
  const list = publishedAnnouncements(now);
  return ANNOUNCEMENT_CATEGORIES.map((c) => ({ id: c.id as AnnouncementCategory, plural: c.plural as string, count: list.filter((a) => a.category === c.id).length }))
    .filter((c) => c.count > 0);
}

export function otherAnnouncements(a: PublicAnnouncement, n = 3, now: Date = new Date()): PublicAnnouncement[] {
  return publishedAnnouncements(now).filter((x) => x.slug !== a.slug).slice(0, n);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "12 December 2026". */
export function formatAnnouncementDate(iso: string): string {
  const [y, m, d] = iso.split('-').map((x) => Number(x));
  return d + ' ' + MONTHS[m - 1] + ' ' + y;
}

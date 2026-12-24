// PUBLIC announcements: EduRankAI's dated, permanent public record of what it has decided,
// published or begun. Rendered at /announcements and /announcements/<slug>.
//
// NOT src/lib/announcements.ts. That module is the INTERNAL notice board (company, department,
// project and location notices for people with a workspace, with read receipts and expiry). Nothing
// here touches its tables, and nothing there is public.
//
// WHY THIS REPLACES PUBLIC ROADMAPS. A roadmap on a public page reads as a list of intentions with
// percentages beside them. An announcement is a dated statement with its own permanent URL: it says
// what was decided, what it means, and what it does not mean.
//
// AN OFFICIAL RECORD, NOT A WEB PAGE. Every announcement has:
//  - a permanent identifier (ERA-PUB-yyyy-nnn), never changed or reused, and a slug that is never
//    reused. A slug changes only when the words in it may no longer be published; the old address
//    then redirects to the new one, and is kept as its SHA-256 only (formerSlugSha256), so the
//    retired words are not republished in the source either;
//  - numbered versions. The text of every released version is preserved: the current text lives in
//    the entry, every earlier text in public-announcements-archive.ts, and each version's SHA-256
//    is recorded below. public-announcements.test.ts recomputes every hash, so a released text that
//    is edited without a new version fails the build. A correction is a new version with a note.
//    The one exception is a version whose text may no longer be published at all (`unpublished`):
//    its text and note are removed, and its number, date and SHA-256 stay listed, so a copy someone
//    kept can still be checked against the hash;
//  - a canonical plain-text record (canonicalRecord) served at /announcements/<slug>/record-v<n>.txt,
//    whose SHA-256 anyone can check against the hash printed on the page. The hash shows the text is
//    the one released; it says nothing about whether a claim in it is right.
//  - a withdrawal state. A withdrawn record is never deleted: it stays at its address with a notice.
//
// EDITORIAL RULES (enforced by public-announcements.test.ts):
//  - An entry dated in the future is SCHEDULED: no listing or page shows it until that date.
//  - Every entry links only to pages that exist, and every photograph comes from the register in
//    src/data/editorial-images.ts.
//  - Nothing here states a number, a capability or a date that has not been decided. Confidential
//    technical detail (architectures, model sizes, training data, results) is never published here.
//
// Drafting, review and approval: an entry reaches the site only when the change that adds it is
// reviewed and merged, so its whole history (who wrote it, who approved it, every revision) is
// the repository's history as well as the version list below.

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

/** The permanent address prefix written into every record. It is part of the hashed text, so it
 *  never changes, even if the site's preferred host does: the apex domain redirects to the site. */
export const RECORD_BASE = 'https://edurankai.in';

export interface AnnouncementSection {
  heading: string;
  paragraphs: string[];
  list?: string[];
}

/** The text that is versioned and hashed. */
export interface AnnouncementContent {
  title: string;
  dek: string;
  facts: { label: string; value: string }[];
  sections: AnnouncementSection[];
}

export interface PublicationVersion {
  version: number;
  /** YYYY-MM-DD the version was released. */
  date: string;
  /** What changed. Version 1 says "Original publication." */
  note: string;
  /** SHA-256 (hex) of canonicalRecord() for this version. */
  sha256: string;
  /** YYYY-MM-DD from which this version's text is no longer published. Its text and note are not
   *  kept anywhere in the site; the number, date and hash stay listed. Never the current version. */
  unpublished?: string;
}

/** The cover a publication is shown with. 'photo' uses the entry's register photograph. */
export type CoverKind = 'model' | 'evs' | 'hei' | 'document';

export interface PublicAnnouncement extends AnnouncementContent {
  /** Permanent identifier, ERA-PUB-yyyy-nnn. */
  id: string;
  slug: string;
  category: AnnouncementCategory;
  /** The programme or subject, printed above the title. */
  kicker: string;
  /** Who issues the record. */
  issuedBy: string;
  /** First publication date, YYYY-MM-DD. A future date schedules the entry. */
  published: string;
  cover: CoverKind;
  /** A register photograph, where the cover uses one. */
  image?: EditorialImageKey;
  related: { label: string; href: string; note: string }[];
  /** Every released version, oldest first; the last is the current text above. */
  versions: PublicationVersion[];
  /** Set only if the record is withdrawn. It then stays at its address with this notice. */
  withdrawn?: { date: string; reason: string };
  /** SHA-256 of each slug the record was published under before this one. A request for one of
   *  them is redirected here (publication-records.ts, announcementByFormerSlug). */
  formerSlugSha256?: string[];
}

export const PUBLIC_ANNOUNCEMENTS: readonly PublicAnnouncement[] = [
  {
    id: 'ERA-PUB-2026-001',
    slug: 'hei-inaugural-rankings-july-2027',
    category: 'institutional',
    kicker: 'Holistic Education Index',
    issuedBy: 'EduRankAI',
    title: 'The first EduRankAI rankings of higher education institutions will be published in July 2027',
    dek: 'The Holistic Education Index (HEI) will publish its first rankings of higher education institutions in July 2027. Until then, the institutions shown on HEI pages form a working directory, not a ranking.',
    published: '2026-12-13',
    cover: 'hei',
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
    versions: [
      { version: 1, date: '2026-12-13', note: 'Original publication.', sha256: '9c1d93b7546c2ad2741773d97cecbb0d4157d9d13f245d94aa96988a628705dc' },
    ],
  },
  {
    id: 'ERA-PUB-2026-002',
    slug: 'first-ai-model-september-2027',
    // The programme is not named on the site (owner, 2026-12-24). Version 4 removed the name, the
    // record moved to this address, and the texts of versions 1 to 3, which named it, are no longer
    // published; their hashes stay below.
    formerSlugSha256: ['fdb5aaee9dd38c25b283f06633c3ef80852c1d3e8b7b23c4b8dd4c5b49115317'],
    category: 'research',
    kicker: 'AI model programme',
    issuedBy: 'EduRankAI',
    title: 'EduRankAI\'s first AI model is planned for release by September 2027',
    dek: 'EduRankAI\'s AI model research programme plans to release its first model by September 2027. EVS, the existing experimental model programme, continues to develop the capabilities that contribute to it.',
    published: '2026-12-13',
    cover: 'model',
    facts: [
      { label: 'First model', value: 'Planned for release by September 2027' },
      { label: 'Experimental programme', value: 'EVS, in progress now' },
      { label: 'Research questions', value: 'Published on the AI model programme page' },
      { label: 'Not covered here', value: 'Architecture, size, training data and evaluation results' },
    ],
    sections: [
      {
        heading: 'The questions behind the programme',
        paragraphs: [
          'The programme studies how a model can learn, reason and generalise more like a careful human learner: from fewer, better-structured examples, with reasoning as its primary operation, and with knowledge it can revise as it learns more. It has published the questions it is working on:',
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
        heading: 'Where it is evaluated',
        paragraphs: [
          'The programme\'s models are evaluated on reasoning across domains, including mathematics, the sciences, language and education. Education is one of those domains rather than the whole of the programme: explaining a concept to a particular learner, from what that learner already knows, is a demanding test of whether a model represents a subject or only reproduces text about it.',
        ],
      },
      {
        heading: 'EVS and the AI model programme',
        paragraphs: [
          'EVS is EduRankAI\'s existing experimental model development programme. Its capabilities are being enhanced progressively, and that work contributes to the AI model programme.',
          'The first model is one release within the programme. It is not the completion of EduRankAI\'s research architecture, which continues to be developed after it.',
        ],
      },
      {
        heading: 'What this announcement does not cover',
        paragraphs: [
          'This announcement does not describe the model\'s architecture, size, training data or evaluation results. That information is confidential research and is not published here. Results will be published with the evaluation that produced them.',
        ],
      },
    ],
    related: [
      { label: 'The AI model programme', href: '/research/models', note: 'Purpose, research questions, evaluation and governance.' },
      { label: 'EVS, the experimental programme', href: '/research/evs', note: 'Where architectures and learning methods are tested first.' },
      { label: 'Research careers', href: '/careers', note: 'Open research and engineering roles.' },
    ],
    versions: [
      { version: 1, date: '2026-12-13', note: 'Original publication.', sha256: '820d431034384681821e5290bb92238aa9633c29866ed4564f5cc1748fa51b98', unpublished: '2026-12-24' },
      { version: 2, date: '2026-12-13', note: '', sha256: '36e8d438fb7dcccf823ade8154f73109dbe5aaf7ec1d1db43d673a28618032ef', unpublished: '2026-12-24' },
      { version: 3, date: '2026-12-22', note: '', sha256: 'cea7dbfc4891fe6c761022f8ee1a7ce4ccc1944c2c38f07c8fbc53c501063c2e', unpublished: '2026-12-24' },
      { version: 4, date: '2026-12-24', note: 'The programme is no longer named in this record, and the record has a new address. The texts of versions 1 to 3 are no longer published; their SHA-256 values remain listed with the record. The facts announced are unchanged.', sha256: 'b0fcd42d5b6abb82c139c583c66a18c4300929484b0e4b330636c3b05f1d38a4' },
    ],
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
    .sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : a.id < b.id ? 1 : -1));
}

export function announcementBySlug(slug: unknown, now: Date = new Date()): PublicAnnouncement | null {
  const s = String(slug || '');
  return publishedAnnouncements(now).find((a) => a.slug === s) || null;
}

/** A published record by its permanent identifier, whatever its current address. */
export function announcementById(id: string, now: Date = new Date()): PublicAnnouncement | null {
  return publishedAnnouncements(now).find((a) => a.id === id) || null;
}

/** Whether a version's text is still published (served, readable and downloadable). */
export function isTextPublished(v: PublicationVersion): boolean {
  return !v.unpublished;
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

export function currentVersion(a: PublicAnnouncement): PublicationVersion {
  return a.versions[a.versions.length - 1];
}

/** The date of the latest version, for "updated" metadata. */
export function lastUpdated(a: PublicAnnouncement): string {
  return currentVersion(a).date;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "12 December 2026". */
export function formatAnnouncementDate(iso: string): string {
  const [y, m, d] = iso.split('-').map((x) => Number(x));
  return d + ' ' + MONTHS[m - 1] + ' ' + y;
}

/**
 * The canonical plain-text record of one version: what is hashed, and what is served at
 * /announcements/<slug>/record-v<n>.txt. Deterministic: LF line endings, one trailing newline.
 * Changing this function changes every hash, so it is frozen; extend records by adding versions.
 */
export function canonicalRecord(a: PublicAnnouncement, v: PublicationVersion, content: AnnouncementContent): string {
  const out: string[] = [
    'EduRankAI official record',
    'Identifier: ' + a.id,
    'Version: ' + v.version,
    'Version date: ' + v.date,
    'First published: ' + a.published,
    'Category: ' + categoryLabel(a.category),
    'Issued by: ' + a.issuedBy,
    'Permanent address: ' + RECORD_BASE + '/announcements/' + a.slug,
  ];
  if (v.version > 1) out.push('Change note: ' + v.note);
  out.push('', content.title, '', content.dek, '', 'Key facts');
  for (const f of content.facts) out.push('- ' + f.label + ': ' + f.value);
  for (const s of content.sections) {
    out.push('', s.heading);
    for (const p of s.paragraphs) out.push('', p);
    if (s.list && s.list.length) { out.push(''); for (const li of s.list) out.push('- ' + li); }
  }
  return out.join('\n') + '\n';
}

/** The current text of an entry, in the shape that is versioned. */
export function currentContent(a: PublicAnnouncement): AnnouncementContent {
  return { title: a.title, dek: a.dek, facts: a.facts, sections: a.sections };
}

/** "EduRankAI (2026). Title (ERA-PUB-2026-002, version 2). https://..." */
export function citationText(a: PublicAnnouncement): string {
  const v = currentVersion(a);
  return 'EduRankAI (' + a.published.slice(0, 4) + '). ' + a.title + ' (' + a.id + ', version ' + v.version + ', ' + formatAnnouncementDate(v.date) + '). ' + RECORD_BASE + '/announcements/' + a.slug;
}

export function citationBibtex(a: PublicAnnouncement): string {
  const v = currentVersion(a);
  const key = 'edurankai' + a.id.replace(/[^0-9]/g, '');
  const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'][Number(a.published.slice(5, 7)) - 1];
  return [
    '@misc{' + key + ',',
    '  author = {{EduRankAI}},',
    '  title = {' + a.title + '},',
    '  year = {' + a.published.slice(0, 4) + '},',
    '  month = ' + month + ',',
    '  howpublished = {Official record ' + a.id + ', version ' + v.version + '},',
    '  url = {' + RECORD_BASE + '/announcements/' + a.slug + '}',
    '}',
  ].join('\n');
}

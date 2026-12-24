// Joins the live announcements with the archive of superseded versions, for the record routes:
// /announcements/<slug>/v/<n> (an archived version), /announcements/<slug>/record-v<n>.txt (the
// canonical text that the published SHA-256 is computed over), record.json and cite.bib.
// Server-only: it hashes former addresses with node:crypto.

import { createHash } from 'node:crypto';
import {
  canonicalRecord, currentContent, currentVersion, citationBibtex, citationText, categoryLabel, RECORD_BASE,
  publishedAnnouncements, isTextPublished,
  type AnnouncementContent, type PublicAnnouncement, type PublicationVersion,
} from './public-announcements';
import { archivedContent } from './public-announcements-archive';

/** The text a given version was released with, or null if there is no such version or its text is
 *  no longer published. */
export function versionContent(a: PublicAnnouncement, n: number): AnnouncementContent | null {
  const v = a.versions.find((x) => x.version === n);
  if (!v || !isTextPublished(v)) return null;
  if (v.version === currentVersion(a).version) return currentContent(a);
  return archivedContent(a.slug, n);
}

/** The record that used to be published at this slug, if any. Former slugs are stored only as their
 *  SHA-256, so the words in them are not republished; the routes answer with a permanent redirect. */
export function announcementByFormerSlug(slug: unknown, now: Date = new Date()): PublicAnnouncement | null {
  const s = String(slug || '');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) || s.length > 120) return null;
  const h = createHash('sha256').update(s, 'utf8').digest('hex');
  return publishedAnnouncements(now).find((a) => (a.formerSlugSha256 || []).includes(h)) || null;
}

export function versionRecord(a: PublicAnnouncement, n: number): { version: PublicationVersion; text: string } | null {
  const v = a.versions.find((x) => x.version === n);
  const c = v ? versionContent(a, n) : null;
  if (!v || !c) return null;
  return { version: v, text: canonicalRecord(a, v, c) };
}

/** Machine-readable metadata for one record, with every version and its hash. */
export function recordJson(a: PublicAnnouncement): Record<string, unknown> {
  const cur = currentVersion(a);
  return {
    identifier: a.id,
    url: RECORD_BASE + '/announcements/' + a.slug,
    title: a.title,
    abstract: a.dek,
    category: categoryLabel(a.category),
    issuedBy: a.issuedBy,
    firstPublished: a.published,
    currentVersion: cur.version,
    status: a.withdrawn ? 'withdrawn' : 'current',
    withdrawn: a.withdrawn || null,
    versions: a.versions.map((v) => (isTextPublished(v) ? {
      version: v.version,
      date: v.date,
      note: v.note,
      sha256: v.sha256,
      text: RECORD_BASE + '/announcements/' + a.slug + '/record-v' + v.version + '.txt',
      page: RECORD_BASE + '/announcements/' + a.slug + (v.version === cur.version ? '' : '/v/' + v.version),
    } : {
      // The text and note are no longer published; the hash still lets a kept copy be checked.
      version: v.version,
      date: v.date,
      sha256: v.sha256,
      textPublished: false,
      unpublishedSince: v.unpublished,
      text: null,
      page: null,
    })),
    citation: { text: citationText(a), bibtex: citationBibtex(a) },
    integrity: 'Each version\'s sha256 is computed over the UTF-8 bytes of its record text. It shows that a text is the one released; it is not evidence that any statement in it is correct.',
  };
}

/** The caption printed under a record's cover, saying what the figure is. Covers are computed
 *  figures (src/components/figures/RecordCover.astro), so the caption says how, and what the figure
 *  is not. Empty for the document cover, which is the record itself. */
export function coverCaption(a: PublicAnnouncement): string {
  switch (a.cover) {
    case 'model':
      return 'Cover: the first 26 partial sums of the series 1 - 1/3 + 1/5 - ..., described by Madhava of Sangamagrama, computed for this page. The sums close in on π/4 without reaching it.';
    case 'evs':
      return 'Cover: two optimisers on the same loss surface, computed for this page. Textbook behaviour, shown to illustrate the questions; not a result from EVS.';
    case 'hei':
      return 'Cover: the four areas the HEI methodology assesses, around the student. A diagram of the method, not data.';
    default:
      return '';
  }
}

/** Social preview images (1200x630), rendered from each record page's own cover, identifier, title
 *  and version line, and committed under public/images/records/. They print the version, so a new
 *  version of a record needs its image rendered again. A record without one falls back to the site
 *  default image. ERA-PUB-2026-002 has none since version 4: its old image printed the retired title. */
const OG_IMAGES: Record<string, string> = {
  'ERA-PUB-2026-001': '/images/records/ERA-PUB-2026-001.jpg',
};

export function recordOgImage(a: PublicAnnouncement): string | null {
  return OG_IMAGES[a.id] || null;
}

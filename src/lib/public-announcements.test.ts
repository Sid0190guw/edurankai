// The editorial rules for public announcements and the photograph library, as tests. Each rule here
// is one a person would otherwise have to remember when adding an announcement or a photograph.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import {
  PUBLIC_ANNOUNCEMENTS, ANNOUNCEMENT_CATEGORIES, publishedAnnouncements, announcementBySlug,
  categoriesInUse, otherAnnouncements, formatAnnouncementDate, todayInIndia, isAnnouncementCategory,
  type PublicAnnouncement,
} from './public-announcements';
import { EDITORIAL_IMAGES, ALL_EDITORIAL_IMAGES, IMAGE_WIDTHS, imageSrc } from '@/data/editorial-images';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (d: string) => ISO_DATE.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;

// Every string a reader sees in one announcement.
function textOf(a: PublicAnnouncement): string[] {
  return [
    a.kicker, a.title, a.dek,
    ...a.facts.flatMap((f) => [f.label, f.value]),
    ...a.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.list || [])]),
    ...a.related.flatMap((r) => [r.label, r.note]),
    ...a.corrections.map((c) => c.note),
  ];
}

// The page file that serves an internal path, if any. Covers plain pages, index pages and a
// dynamic segment at the end of the path.
function pageExists(href: string): boolean {
  const path = href.split('#')[0].split('?')[0].replace(/\/+$/, '');
  if (path === '') return existsSync('src/pages/index.astro');
  const base = 'src/pages' + path;
  if (existsSync(base + '.astro') || existsSync(base + '/index.astro') || existsSync(base + '.ts')) return true;
  const parent = base.slice(0, base.lastIndexOf('/'));
  return existsSync(parent + '/[slug].astro') || existsSync(parent + '/[id].astro');
}

// Arrow characters (U+2190 to U+21FF) are not used in copy; an inline SVG is.
const ARROWS = new RegExp('[' + String.fromCharCode(0x2190) + '-' + String.fromCharCode(0x21ff) + ']');
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/u;
// Words that turn a dated statement into a promotion, a roadmap or a claim nobody can check.
const OVERCLAIM = /guarantee|world'?s first|revolutionar|game[- ]chang|cutting[- ]edge|superintelligen|\bASI\b|\bAGI\b|roadmap|\b\d+\s*%|per ?cent\b/i;
// Real companies are never named in public copy. The ones most likely to be reached for when
// writing about consulting, rankings or models.
const COMPANY = /\b(McKinsey|Deloitte|IBM|Accenture|Google|Microsoft|OpenAI|Anthropic|Meta|Amazon|Coursera|Udemy|edX|Infosys|TCS|Wipro|QS|Times Higher Education|NIRF)\b/;

describe('public announcements', () => {
  it('have unique, permanent-looking slugs', () => {
    const slugs = PUBLIC_ANNOUNCEMENTS.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) {
      expect(s, s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(s.length, s).toBeLessThanOrEqual(80);
    }
  });

  it('use one of the published categories', () => {
    expect(ANNOUNCEMENT_CATEGORIES.length).toBe(10);
    for (const a of PUBLIC_ANNOUNCEMENTS) expect(isAnnouncementCategory(a.category), a.slug).toBe(true);
    expect(isAnnouncementCategory('roadmap')).toBe(false);
  });

  it('carry real dates, and nothing is updated or corrected before it was published', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(isRealDate(a.published), a.slug).toBe(true);
      if (a.updated) {
        expect(isRealDate(a.updated), a.slug).toBe(true);
        expect(a.updated >= a.published, a.slug).toBe(true);
      }
      for (const c of a.corrections) {
        expect(isRealDate(c.date), a.slug).toBe(true);
        expect(c.date >= a.published, a.slug).toBe(true);
        expect(c.note.trim().length, a.slug).toBeGreaterThan(0);
      }
    }
  });

  it('are illustrated by a photograph that exists, at every width, with a share preview', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(EDITORIAL_IMAGES[a.image], a.slug).toBeTruthy();
      for (const w of IMAGE_WIDTHS) expect(existsSync('public' + imageSrc(a.image, w)), a.slug + ' ' + w).toBe(true);
      expect(existsSync('public/images/editorial/og/' + a.image + '.jpg'), a.slug + ' share preview').toBe(true);
    }
  });

  it('have a title, a summary, facts and a body', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(a.title.length, a.slug).toBeGreaterThan(20);
      expect(a.dek.length, a.slug).toBeGreaterThan(60);
      expect(a.facts.length, a.slug).toBeGreaterThan(0);
      expect(a.sections.length, a.slug).toBeGreaterThan(0);
      for (const s of a.sections) expect(s.paragraphs.length, a.slug + ': ' + s.heading).toBeGreaterThan(0);
    }
  });

  it('link only to pages on this site that exist', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(a.related.length, a.slug).toBeGreaterThan(0);
      for (const r of a.related) {
        expect(r.href.startsWith('/') && !r.href.startsWith('//'), a.slug + ' ' + r.href).toBe(true);
        expect(pageExists(r.href), a.slug + ' ' + r.href).toBe(true);
      }
    }
  });

  it('contain no emoji, no promotional or roadmap language, and no company names', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      for (const t of textOf(a)) {
        expect(t, a.slug).not.toMatch(EMOJI);
        expect(t, a.slug).not.toMatch(OVERCLAIM);
        expect(t, a.slug).not.toMatch(COMPANY);
        expect(t, a.slug).not.toMatch(ARROWS);
      }
    }
  });

  it('describe the July 2027 HEI rankings and the September 2027 ANANTA model without overstating either', () => {
    const hei = PUBLIC_ANNOUNCEMENTS.find((a) => a.slug === 'hei-inaugural-rankings-july-2027');
    const ananta = PUBLIC_ANNOUNCEMENTS.find((a) => a.slug === 'ananta-first-model-september-2027');
    expect(hei && ananta).toBeTruthy();
    const heiText = textOf(hei!).join(' ');
    expect(heiText).toMatch(/July 2027/);
    // Until then the list is a directory, and must say so.
    expect(heiText).toMatch(/working directory, not a ranking/);
    const anantaText = textOf(ananta!).join(' ');
    expect(anantaText).toMatch(/September 2027/);
    expect(anantaText).toMatch(/EVS/);
    // The first release is not the completion of the wider research architecture.
    expect(anantaText).toMatch(/not the completion/);
    // Confidential technical detail is named as withheld, never given.
    expect(anantaText).not.toMatch(/\b\d+(\.\d+)?\s*(B|M|billion|million)\s*(param|token)/i);
  });
});

describe('scheduling', () => {
  it('a future-dated announcement is on no list and has no page until its day', () => {
    const first = PUBLIC_ANNOUNCEMENTS.map((a) => a.published).sort()[0];
    const dayBefore = new Date(new Date(first + 'T00:00:00+05:30').getTime() - 60_000);
    expect(publishedAnnouncements(dayBefore)).toEqual([]);
    for (const a of PUBLIC_ANNOUNCEMENTS) expect(announcementBySlug(a.slug, dayBefore), a.slug).toBeNull();
    expect(categoriesInUse(dayBefore)).toEqual([]);
  });

  it('publication follows the date in India, not the server clock', () => {
    // 20:00 UTC on 1 March is already 2 March in India.
    expect(todayInIndia(new Date('2027-03-01T20:00:00Z'))).toBe('2027-03-02');
    expect(todayInIndia(new Date('2027-03-01T18:00:00Z'))).toBe('2027-03-01');
  });

  it('lists the newest first and never repeats the one being read', () => {
    const later = new Date('2030-01-01T00:00:00Z');
    const all = publishedAnnouncements(later);
    expect(all.length).toBe(PUBLIC_ANNOUNCEMENTS.length);
    for (let i = 1; i < all.length; i++) expect(all[i - 1].published >= all[i].published).toBe(true);
    for (const a of all) expect(otherAnnouncements(a, 3, later).some((o) => o.slug === a.slug), a.slug).toBe(false);
  });

  it('an unknown or malformed slug finds nothing', () => {
    for (const s of ['', 'nope', '../etc/passwd', null, undefined, 42]) expect(announcementBySlug(s as any)).toBeNull();
  });

  it('dates read as a person writes them', () => {
    expect(formatAnnouncementDate('2027-07-01')).toBe('1 July 2027');
  });
});

describe('the photograph library', () => {
  it('every photograph is stored at every width', () => {
    for (const img of ALL_EDITORIAL_IMAGES) {
      for (const w of IMAGE_WIDTHS) expect(existsSync('public' + imageSrc(img.key, w)), img.key + ' ' + w).toBe(true);
    }
  });

  it('every photograph has its alt text, caption and full credit', () => {
    for (const img of ALL_EDITORIAL_IMAGES) {
      expect(img.alt.length, img.key).toBeGreaterThan(20);
      expect(img.caption.length, img.key).toBeGreaterThan(10);
      expect(img.ratio, img.key).toBeGreaterThan(0.5);
      expect(img.tone, img.key).toMatch(/^#[0-9a-f]{6}$/i);
      const c = img.credit;
      for (const v of [c.author, c.license, c.licenseUrl, c.source, c.changes]) expect(v.trim().length, img.key).toBeGreaterThan(0);
      expect(c.licenseUrl, img.key).toMatch(/^https:\/\/creativecommons\.org\//);
      expect(c.source, img.key).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    }
  });

  it('no caption presents a photograph as EduRankAI, or names a company', () => {
    for (const img of ALL_EDITORIAL_IMAGES) {
      expect(img.caption + ' ' + img.alt, img.key).not.toMatch(/EduRankAI|our (lab|office|campus|team|building)/i);
      expect(img.caption + ' ' + img.alt, img.key).not.toMatch(COMPANY);
    }
  });

  it('every photograph a page names is in the library', () => {
    const files = ['src/pages/index.astro', 'src/pages/samarth/index.astro', 'src/pages/hei.astro'];
    for (const f of files) {
      if (!existsSync(f)) continue;
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/image="([a-z0-9-]+)"/g)) expect(EDITORIAL_IMAGES[m[1] as keyof typeof EDITORIAL_IMAGES], f + ' ' + m[1]).toBeTruthy();
    }
  });
});

describe('the HEI pages agree with the July 2027 announcement', () => {
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  const hei = read('src/pages/hei.astro');
  const eco = read('src/pages/ecosystem/hei.astro');

  it('the directory is alphabetical, with no position, no score and no other ranking beside it', () => {
    expect(hei).toMatch(/orderBy\(asc\(heiInstitutions\.name\)\)/);
    expect(hei).not.toMatch(/truthRank|truthScore|Truth Score|nirfRank|qsRank|theRank/);
    expect(hei).not.toMatch(/updated daily|refreshed daily|Top universities/i);
    expect(hei).toMatch(/not a ranking/);
  });

  it('the directory is browsed by letter or searched, never cut at a fixed length', () => {
    // A single list cut at 50 names showed only institutions beginning with "A".
    expect(hei).not.toMatch(/orderBy\(asc\(heiInstitutions\.name\)\)\.limit\(50\)/);
    expect(hei).toMatch(/searchParams\.get\('letter'\)/);
    expect(hei).toMatch(/searchParams\.get\('q'\)/);
    // A truncated letter says so, rather than presenting part of the list as all of it.
    expect(hei).toMatch(/Showing the first/);
  });

  it('no other ranking is named on the methodology page', () => {
    expect(eco).not.toMatch(/>QS<|Times Higher|ARWU|U-Multirank|\bNIRF\b/);
  });

  it('the methodology page carries no phases and no "no dates" promise', () => {
    expect(eco).not.toMatch(/The roadmap|Phase 2|Phase 3|not publishing target launch dates/);
    expect(eco).toMatch(/July 2027/);
  });
});

describe('the homepage', () => {
  const src = existsSync('src/pages/index.astro') ? readFileSync('src/pages/index.astro', 'utf8') : '';

  it('links to a named announcement only through the publication check', () => {
    // A literal href to /announcements/<slug> would be a 404 while that announcement is scheduled.
    expect(src).not.toMatch(/href="\/announcements\/[a-z0-9-]+"/);
  });

  it('prints no invented figure for open roles', () => {
    expect(src).not.toMatch(/liveRoleCount\s*=\s*\d+/);
  });

  it('carries no roadmap, percentage or superintelligence claim', () => {
    const copy = src.replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '');
    expect(copy).not.toMatch(/roadmap|superintelligen|\bASI\b|\b\d+\s*%/i);
    expect(copy).not.toMatch(COMPANY);
  });
});

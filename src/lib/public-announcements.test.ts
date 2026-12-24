// The editorial and integrity rules for EduRankAI's official records, and for the photograph
// library, as tests. Each rule here is one a person would otherwise have to remember when adding or
// revising a record.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import {
  PUBLIC_ANNOUNCEMENTS, ANNOUNCEMENT_CATEGORIES, publishedAnnouncements, announcementBySlug,
  categoriesInUse, otherAnnouncements, formatAnnouncementDate, todayInIndia, isAnnouncementCategory,
  canonicalRecord, currentVersion, citationText, citationBibtex, RECORD_BASE, announcementById, isTextPublished,
  type PublicAnnouncement, type AnnouncementContent,
} from './public-announcements';
import { ARCHIVED_VERSIONS } from './public-announcements-archive';
import { versionContent, versionRecord, recordJson, recordOgImage, coverCaption, announcementByFormerSlug } from './publication-records';
import { EDITORIAL_IMAGES, ALL_EDITORIAL_IMAGES, IMAGE_WIDTHS, imageSrc } from '@/data/editorial-images';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (d: string) => ISO_DATE.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

// Every string a reader sees in one version of a record.
function contentText(c: AnnouncementContent): string[] {
  return [c.title, c.dek, ...c.facts.flatMap((f) => [f.label, f.value]), ...c.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.list || [])])];
}
function textOf(a: PublicAnnouncement): string[] {
  return [a.kicker, ...contentText(a), ...a.related.flatMap((r) => [r.label, r.note]), ...a.versions.map((v) => v.note), ...(a.withdrawn ? [a.withdrawn.reason] : [])];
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
// A record announces decisions; the long-term objective is stated on the research pages, not here.
const OVERCLAIM = /guarantee|world'?s first|revolutionar|game[- ]chang|cutting[- ]edge|superintelligen|\bASI\b|\bAGI\b|roadmap|\b\d+\s*%|per ?cent\b/i;
// Real companies are never named in public copy. The ones most likely to be reached for when
// writing about consulting, rankings or models.
const COMPANY = /\b(McKinsey|Deloitte|IBM|Accenture|Google|Microsoft|OpenAI|Anthropic|Meta|Amazon|Coursera|Udemy|edX|Infosys|TCS|Wipro|QS|Times Higher Education|NIRF)\b/;
// A claim that superintelligence, or general intelligence, exists or has been reached.
const ACHIEVED = /(achiev|reach|attain|built|deliver|launch|releas)\w*\s+(artificial\s+)?(superintelligen|general intelligence|\bASI\b|\bAGI\b)|(superintelligen\w*|\bASI\b|\bAGI\b)\s+(is|are|has been|have been)\s+(here|achieved|available|built|live|real)|first\s+(ASI|AGI|superintelligen)/i;

describe('official records', () => {
  it('have unique, permanent-looking slugs and identifiers', () => {
    const slugs = PUBLIC_ANNOUNCEMENTS.map((a) => a.slug);
    const ids = PUBLIC_ANNOUNCEMENTS.map((a) => a.id);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(a.slug, a.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.slug.length, a.slug).toBeLessThanOrEqual(80);
      expect(a.id, a.slug).toMatch(/^ERA-PUB-\d{4}-\d{3}$/);
      // The year in the identifier is the year of first publication.
      expect(a.id.slice(8, 12), a.slug).toBe(a.published.slice(0, 4));
      expect(a.issuedBy.trim().length, a.slug).toBeGreaterThan(0);
    }
  });

  it('use one of the published categories', () => {
    expect(ANNOUNCEMENT_CATEGORIES.length).toBe(10);
    for (const a of PUBLIC_ANNOUNCEMENTS) expect(isAnnouncementCategory(a.category), a.slug).toBe(true);
    expect(isAnnouncementCategory('roadmap')).toBe(false);
  });

  it('number their versions from 1 without gaps, dated on or after publication and never backwards', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(isRealDate(a.published), a.slug).toBe(true);
      expect(a.versions.length, a.slug).toBeGreaterThan(0);
      a.versions.forEach((v, i) => {
        expect(v.version, a.slug).toBe(i + 1);
        expect(isRealDate(v.date), a.slug + ' v' + v.version).toBe(true);
        expect(v.date >= a.published, a.slug + ' v' + v.version).toBe(true);
        if (i > 0) expect(v.date >= a.versions[i - 1].date, a.slug + ' v' + v.version).toBe(true);
        // A version whose text is no longer published keeps no note beyond the first one's marker.
        if (!v.unpublished || v.version === 1) expect(v.note.trim().length, a.slug + ' v' + v.version).toBeGreaterThan(0);
        expect(v.sha256, a.slug + ' v' + v.version).toMatch(/^[0-9a-f]{64}$/);
        if (v.unpublished) {
          expect(isRealDate(v.unpublished), a.slug + ' v' + v.version).toBe(true);
          expect(v.unpublished >= v.date, a.slug + ' v' + v.version).toBe(true);
        }
      });
      expect(a.versions[0].note).toBe('Original publication.');
      // The current text is always published; a withdrawn text is replaced by a new version first.
      expect(currentVersion(a).unpublished, a.slug).toBeUndefined();
      for (const v of a.versions.filter((x) => x.unpublished)) expect(currentVersion(a).date >= v.unpublished!, a.slug).toBe(true);
      if (a.withdrawn) {
        expect(isRealDate(a.withdrawn.date), a.slug).toBe(true);
        expect(a.withdrawn.date >= a.published, a.slug).toBe(true);
        expect(a.withdrawn.reason.trim().length, a.slug).toBeGreaterThan(10);
      }
    }
  });

  it('keep the text of every released version, and every published SHA-256 matches its text', () => {
    // A released text edited without a new version fails here: its hash no longer matches. A text that
    // is no longer published is not kept at all, so only its published hash remains.
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      for (const v of a.versions) {
        if (v.unpublished) {
          expect(versionContent(a, v.version), a.slug + ' v' + v.version + ' text is not served').toBeNull();
          expect(versionRecord(a, v.version), a.slug + ' v' + v.version).toBeNull();
          expect(ARCHIVED_VERSIONS[a.slug]?.[v.version], a.slug + ' v' + v.version + ' text is not kept').toBeUndefined();
          continue;
        }
        const c = versionContent(a, v.version);
        expect(c, a.slug + ' v' + v.version + ' text is kept').toBeTruthy();
        expect(sha256(canonicalRecord(a, v, c!)), a.slug + ' v' + v.version).toBe(v.sha256);
      }
    }
  });

  it('archive only versions that were released and superseded', () => {
    for (const [slug, versions] of Object.entries(ARCHIVED_VERSIONS)) {
      const a = PUBLIC_ANNOUNCEMENTS.find((x) => x.slug === slug);
      expect(a, slug).toBeTruthy();
      for (const n of Object.keys(versions).map(Number)) {
        expect(a!.versions.some((v) => v.version === n), slug + ' v' + n).toBe(true);
        expect(n, slug + ' the current version lives in the entry, not the archive').toBeLessThan(currentVersion(a!).version);
      }
    }
  });

  it('serve each record text exactly as hashed: LF line endings and one trailing newline', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      for (const v of a.versions.filter(isTextPublished)) {
        const r = versionRecord(a, v.version)!;
        expect(r.text.startsWith('EduRankAI official record\nIdentifier: ' + a.id + '\n'), a.slug).toBe(true);
        expect(r.text).not.toMatch(/\r/);
        expect(r.text.endsWith('\n') && !r.text.endsWith('\n\n'), a.slug).toBe(true);
        expect(r.text).toContain('Permanent address: ' + RECORD_BASE + '/announcements/' + a.slug);
      }
      expect(versionRecord(a, 0)).toBeNull();
      expect(versionRecord(a, a.versions.length + 1)).toBeNull();
    }
  });

  it('publish machine-readable metadata and a citation naming the identifier and version', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      const j: any = recordJson(a);
      expect(j.identifier).toBe(a.id);
      expect(j.versions.length).toBe(a.versions.length);
      for (const v of j.versions) {
        expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
        const src = a.versions.find((x) => x.version === v.version)!;
        if (src.unpublished) {
          // Listed with its hash, but with no text, no page and no note.
          expect(v.text).toBeNull();
          expect(v.page).toBeNull();
          expect(v.note).toBeUndefined();
          expect(v.textPublished).toBe(false);
        } else {
          expect(v.text).toBe(RECORD_BASE + '/announcements/' + a.slug + '/record-v' + v.version + '.txt');
        }
      }
      const cur = currentVersion(a);
      expect(citationText(a)).toContain(a.id + ', version ' + cur.version);
      expect(citationBibtex(a)).toMatch(/^@misc\{edurankai\d+,/);
      expect(citationBibtex(a)).toContain('url = {' + RECORD_BASE + '/announcements/' + a.slug + '}');
    }
  });

  it('are shown with a cover the site draws, and any share preview or photograph exists', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      expect(['model', 'evs', 'hei', 'document']).toContain(a.cover);
      if (a.cover !== 'document') expect(coverCaption(a).length, a.slug).toBeGreaterThan(20);
      const og = recordOgImage(a);
      if (og) expect(existsSync('public' + og), a.slug + ' share preview ' + og).toBe(true);
      if (a.image) {
        expect(EDITORIAL_IMAGES[a.image], a.slug).toBeTruthy();
        for (const w of IMAGE_WIDTHS) expect(existsSync('public' + imageSrc(a.image, w)), a.slug + ' ' + w).toBe(true);
      }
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

  it('contain no emoji, no promotional or roadmap language, and no company names, in any version', () => {
    for (const a of PUBLIC_ANNOUNCEMENTS) {
      const texts = [...textOf(a), ...a.versions.filter(isTextPublished).flatMap((v) => contentText(versionContent(a, v.version)!))];
      for (const t of texts) {
        expect(t, a.slug).not.toMatch(EMOJI);
        expect(t, a.slug).not.toMatch(OVERCLAIM);
        expect(t, a.slug).not.toMatch(COMPANY);
        expect(t, a.slug).not.toMatch(ARROWS);
      }
    }
  });

  it('describe the July 2027 HEI rankings and the September 2027 first AI model without overstating either', () => {
    const hei = PUBLIC_ANNOUNCEMENTS.find((a) => a.id === 'ERA-PUB-2026-001');
    const model = PUBLIC_ANNOUNCEMENTS.find((a) => a.id === 'ERA-PUB-2026-002');
    expect(hei && model).toBeTruthy();
    const heiText = textOf(hei!).join(' ');
    expect(heiText).toMatch(/July 2027/);
    // Until then the list is a directory, and must say so.
    expect(heiText).toMatch(/working directory, not a ranking/);
    const modelText = textOf(model!).join(' ');
    expect(modelText).toMatch(/September 2027/);
    expect(modelText).toMatch(/EVS/);
    // The first release is not the completion of the wider research architecture.
    expect(modelText).toMatch(/not the completion/);
    // Confidential technical detail is named as withheld, never given.
    expect(modelText).not.toMatch(/\b\d+(\.\d+)?\s*(B|M|billion|million)\s*(param|token)/i);
  });

  it('the current model text does not describe children or present education as the whole programme', () => {
    const model = PUBLIC_ANNOUNCEMENTS.find((a) => a.id === 'ERA-PUB-2026-002')!;
    const now = contentText(model).join(' ');
    expect(now).not.toMatch(/child|blackboard/i);
    expect(now).toMatch(/Education is one of those domains/);
  });
});

describe('a record whose address changed', () => {
  // The old slug is not written here either: it is rebuilt from bytes, and only its hash is stored.
  const oldSlug = Buffer.from('YW5hbnRhLWZpcnN0LW1vZGVsLXNlcHRlbWJlci0yMDI3', 'base64').toString('utf8');

  it('is found from its former slug, which is stored only as a hash', () => {
    const a = announcementByFormerSlug(oldSlug);
    expect(a?.id).toBe('ERA-PUB-2026-002');
    expect(a?.slug).toBe('first-ai-model-september-2027');
    for (const r of PUBLIC_ANNOUNCEMENTS) for (const h of r.formerSlugSha256 || []) expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(announcementBySlug(oldSlug)).toBeNull();
    for (const s of ['', 'first-ai-model-september-2027', '../x', null, 'A-B']) expect(announcementByFormerSlug(s as any)).toBeNull();
  });

  it('is redirected to from the former slug by every record route', () => {
    for (const f of ['src/pages/announcements/[slug].astro', 'src/pages/announcements/[slug]/[file].ts', 'src/pages/announcements/[slug]/v/[n].astro']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).toMatch(/announcementByFormerSlug\(/);
      expect(src, f).toMatch(/301/);
    }
  });

  it('answers 410 for a version whose text is no longer published, and links to no such text', () => {
    const files = readFileSync('src/pages/announcements/[slug]/[file].ts', 'utf8');
    expect(files).toMatch(/status: 410/);
    const v = readFileSync('src/pages/announcements/[slug]/v/[n].astro', 'utf8');
    expect(v).toMatch(/Astro\.response\.status = 410/);
    const page = readFileSync('src/pages/announcements/[slug].astro', 'utf8');
    expect(page).toMatch(/\{!x\.unpublished && <a href=\{recordTxt\(x\.version\)\}/);
    expect(page).toMatch(/a\.versions\.filter\(\(x\) => !x\.unpublished\)/);
    const a = announcementById('ERA-PUB-2026-002')!;
    expect(a.versions.filter((x) => x.unpublished).map((x) => x.version)).toEqual([1, 2, 3]);
  });
});

describe('scheduling', () => {
  it('a future-dated record is on no list and has no page until its day', () => {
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

describe('the record routes', () => {
  const route = readFileSync('src/pages/announcements/[slug]/[file].ts', 'utf8');
  it('serve the text that was hashed, and nothing for an unknown file', () => {
    expect(route).toContain('versionRecord(a, Number(m[1]))');
    expect(route).toMatch(/record-v\(\[1-9\]\[0-9\]\{0,3\}\)\\\.txt/);
    expect(route).toContain("text/plain; charset=utf-8");
    expect(route).toContain('NOT_FOUND()');
  });
  it('the record page prints every version with its hash, and the verification commands use the download name', () => {
    const page = readFileSync('src/pages/announcements/[slug].astro', 'utf8');
    expect(page).toContain('versionsNewestFirst.map');
    expect(page).toContain('x.sha256');
    expect(page).toContain("a.id + '-v' + v.version + '.txt'");
    expect(route).toContain("a.id + '-v' + r.version.version + '.txt\"'");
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

describe('the core pages state the long-term objective without claiming it', () => {
  const pages = ['src/pages/index.astro', 'src/pages/research.astro', 'src/pages/research/models.astro', 'src/pages/research/evs.astro', 'src/pages/about.astro'];
  const copyOf = (f: string) => readFileSync(f, 'utf8').replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '');

  it('never says superintelligence or general intelligence has been reached', () => {
    for (const f of pages) expect(copyOf(f), f).not.toMatch(ACHIEVED);
  });

  it('wherever superintelligence is named, it is named as an aim or an objective', () => {
    // Owner, 2026-12-24: no "no such system exists today" disclaimer. The aim is stated as one
    // ("working towards", "objective"), which is what keeps it from reading as reached.
    for (const f of pages) {
      const copy = copyOf(f);
      if (!/superintelligen/i.test(copy)) continue;
      expect(copy, f).toMatch(/objective|working towards/i);
    }
    expect(copyOf('src/pages/index.astro')).toMatch(/Working towards artificial superintelligence/);
  });

  it('state no published result, and no model size, that does not exist', () => {
    for (const f of pages) {
      const copy = copyOf(f);
      expect(copy, f).not.toMatch(/\b\d+(\.\d+)?\s*(B|M|billion|million|trillion)\s*(param|token)/i);
      expect(copy, f).not.toMatch(/state[- ]of[- ]the[- ]art|outperform|beats? (every|all|the best)/i);
      expect(copy, f).not.toMatch(COMPANY);
      expect(copy, f).not.toMatch(EMOJI);
      expect(copy, f).not.toMatch(ARROWS);
    }
  });

  it('the homepage links to a named record only through the publication check', () => {
    // A literal href to /announcements/<slug> would be a 404 while that record is scheduled.
    expect(readFileSync('src/pages/index.astro', 'utf8')).not.toMatch(/href="\/announcements\/[a-z0-9-]+"/);
  });

  it('the homepage prints no invented figure for open roles', () => {
    expect(readFileSync('src/pages/index.astro', 'utf8')).not.toMatch(/liveRoleCount\s*=\s*\d+/);
  });

  it('the achieved-claim check catches the sentences it exists for', () => {
    for (const bad of ['We have achieved artificial superintelligence.', 'Superintelligence is here.', 'the first ASI model', 'EduRankAI built AGI']) expect(bad).toMatch(ACHIEVED);
    for (const ok of ['pursue artificial superintelligence as a long-term scientific objective', 'No such system exists today.']) expect(ok).not.toMatch(ACHIEVED);
  });
});

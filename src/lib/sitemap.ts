// src/lib/sitemap.ts — THE PAGES SEARCH ENGINES ARE ASKED TO READ, IN THREE FILES.
//
//   /sitemap.xml            an index naming the three below. This is the address in robots.txt and the
//                           one submitted in Search Console, so it never changes.
//   /sitemap-pages.xml      the institution's own pages, SAMARTH, HEI, products and announcements
//   /sitemap-jobs.xml       every job that accepts applications today, and nothing else
//   /sitemap-learning.xml   published courses, paths, schools and instructors
//
// Split so that Search Console reports indexing for the jobs on their own, which is the question that
// gets asked. THREE RULES, each of them broken by the single file this replaces:
//
//   1. `lastmod` is the day the page really changed, or it is absent. The old file wrote today's date
//      on every fixed page on every request, and a crawler that catches a site doing that ignores
//      the dates it gives for everything else.
//   2. A job is listed only while it accepts applications. The old file listed every row marked open,
//      including ones whose closing date had passed, whose pages say "closed" and are not indexed.
//   3. A file that could not be read completely is never stored, so a crawler that meets a database
//      hiccup asks again instead of being told for fifteen minutes that there are no jobs.
//
// The XML helpers are pure and tested. The reads take the database as an argument for the same reason.
import { sql } from 'drizzle-orm';
import { SITE } from '@/lib/site';
import { samarthPublicPages } from '@/lib/samarth/public-pages';
import { publishedAnnouncements, lastUpdated } from '@/lib/public-announcements';

export interface SitemapEntry { path: string; lastmod?: Date | string | null }

export const SITEMAP_FILES = ['/sitemap-pages.xml', '/sitemap-jobs.xml', '/sitemap-learning.xml'] as const;

/**
 * The day every job page was rebuilt: its place, requirements, pay and description are stated
 * differently in the page and in its structured data. A job changed on that day at the latest, so
 * that is the earliest honest date to give for one.
 */
export const JOB_PAGES_REBUILT = '2026-12-22';

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A date as a sitemap writes it, or an empty string when there is no true date to give. */
export function sitemapDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  return Number.isFinite(x.getTime()) ? x.toISOString().slice(0, 10) : '';
}

export function laterOf(a: Date | string | null | undefined, b: Date | string | null | undefined): string {
  const x = sitemapDate(a), y = sitemapDate(b);
  return x > y ? x : y;
}

const loc = (path: string) => xmlEscape(encodeURI(SITE.url + (path === '/' ? '/' : path.replace(/\/+$/, ''))));
const dated = (d: SitemapEntry['lastmod']) => { const v = sitemapDate(d); return v ? '<lastmod>' + v + '</lastmod>' : ''; };

/** One address, once, whichever list it came from. */
export function urlsetXml(entries: readonly SitemapEntry[]): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const e of entries) {
    const l = loc(e.path);
    if (seen.has(l)) continue;
    seen.add(l);
    rows.push('  <url><loc>' + l + '</loc>' + dated(e.lastmod) + '</url>');
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + (rows.length ? '\n' : '') + '</urlset>\n';
}

export function sitemapIndexXml(files: readonly SitemapEntry[]): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + files.map((f) => '  <sitemap><loc>' + loc(f.path) + '</loc>' + dated(f.lastmod) + '</sitemap>').join('\n') + '\n</sitemapindex>\n';
}

/** An incomplete file ships, because a short sitemap is better than an error, but it is never stored. */
export function xmlResponse(xml: string, complete = true): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': complete ? 'public, max-age=900' : 'no-store',
    },
  });
}

/* ------------------------------------------------------------------------------ what is listed */

/** Fixed pages. No dates: nobody has recorded when each last changed, and a guess is worse than none. */
export const FIXED_PAGES: readonly string[] = [
  '/', '/about', '/contact', '/faq', '/ecosystem', '/events', '/accessibility', '/image-credits',
  '/research', '/research/models', '/research/evs', '/announcements',
  '/hei', '/hei/v1',
  '/careers', '/careers/departments', '/careers/opportunities', '/careers/campus-ambassador',
  '/policy/hiring', '/policy/recruitment', '/policy/work-culture', '/policy/working-hours', '/policy/candidate-transparency',
  '/p/privacy', '/p/terms', '/p/hiring-philosophy',
  '/aquintutor', '/aquintutor/schools', '/aquintutor/courses', '/aquintutor/paths', '/aquintutor/instructors',
  '/labs', '/academy', '/developers', '/verify',
  // /products/meet is not listed: it is a short noindex page saying Meet is an internal staff tool.
  '/products/visvambhara', '/products/akasha-q',
  // The programme charter. Its 28 dense research documents are reachable from the two Part pages.
  '/akasha-q', '/akasha-q/charter/master-system-architecture', '/akasha-q/charter/demonstration-and-credibility', '/akasha-q/demo',
];

export function fixedEntries(): SitemapEntry[] {
  return [
    ...FIXED_PAGES.map((path) => ({ path })),
    // Every public SAMARTH page from the one list shared with the search map and IndexNow.
    ...samarthPublicPages().map((p) => ({ path: p.path })),
    // The date of the current version. Scheduled entries are absent until their day, as they are on the site.
    ...publishedAnnouncements().map((a) => ({ path: '/announcements/' + a.slug, lastmod: lastUpdated(a) })),
  ];
}

/* ------------------------------------------------------------------------------------ the reads */

type Db = { execute: (q: any) => Promise<any> };
export interface SitemapRead { entries: SitemapEntry[]; complete: boolean }

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

async function read(db: Db, what: string, query: any, map: (row: any) => SitemapEntry): Promise<SitemapRead> {
  try {
    return { entries: rowsOf(await db.execute(query)).map(map), complete: true };
  } catch (e: any) {
    console.error('[sitemap] ' + what + ' could not be read:', e?.cause?.message || e?.message);
    return { entries: [], complete: false };
  }
}

/**
 * Addresses under /careers that a page of its own answers (src/pages/careers). A role whose slug is
 * one of these can never be reached at /careers/<slug>: the page is served instead, with no job markup,
 * so the address is left out of the jobs file (the page itself is listed among the fixed pages where it
 * belongs there). sitemap.test.ts keeps this list in step with the folder.
 */
export const CAREERS_PAGE_ROUTES: readonly string[] = [
  'campus-ambassador', 'department', 'departments', 'division', 'fee-waiver', 'hr-support', 'membership', 'opportunities',
];

/**
 * Jobs that accept applications now. The published-status column is read through to_jsonb because it
 * is an added column: asked for by name it fails the whole read on a database that does not have it,
 * and a sitemap with no jobs in it still looks valid.
 */
export async function jobEntries(db: Db): Promise<SitemapRead> {
  const jobs = await read(db, 'open jobs', sql`
    SELECT r.slug, r.updated_at FROM roles r
     WHERE r.is_open = TRUE
       AND COALESCE(to_jsonb(r)->>'job_status', 'PUBLISHED') = 'PUBLISHED'
       AND (r.application_deadline IS NULL OR r.application_deadline > NOW())
     ORDER BY r.updated_at DESC LIMIT 45000`,
    (x) => ({ path: '/careers/' + String(x.slug), lastmod: laterOf(x.updated_at, JOB_PAGES_REBUILT) }));
  return { ...jobs, entries: jobs.entries.filter((e) => !CAREERS_PAGE_ROUTES.includes(e.path.slice('/careers/'.length))) };
}

/** Teams and research divisions that have something open, dated by their newest job. */
export async function teamEntries(db: Db): Promise<SitemapRead> {
  const teams = await read(db, 'teams', sql`
    SELECT d.id, MAX(r.updated_at) AS changed FROM departments d JOIN roles r ON r.department_id = d.id
     WHERE d.is_visible = TRUE AND r.is_open = TRUE
       AND COALESCE(to_jsonb(r)->>'job_status', 'PUBLISHED') = 'PUBLISHED'
       AND (r.application_deadline IS NULL OR r.application_deadline > NOW())
     GROUP BY d.id ORDER BY d.id`,
    (x) => ({ path: '/careers/department/' + String(x.id), lastmod: x.changed }));
  // The divisions table arrives with a hand-run file. Where it is absent there are no division pages.
  let divisions: SitemapEntry[] = [];
  try {
    divisions = rowsOf(await db.execute(sql`SELECT slug FROM divisions WHERE is_visible = TRUE ORDER BY sort_order ASC`))
      .map((x) => ({ path: '/careers/division/' + String(x.slug) }));
  } catch { /* no divisions table: nothing to list */ }
  return { entries: [...teams.entries, ...divisions], complete: teams.complete };
}

/** Published SAMARTH articles, and their listing page only when there is something on it. */
export async function insightEntries(db: Db): Promise<SitemapEntry[]> {
  try {
    const rows = rowsOf(await db.execute(sql`SELECT slug, updated_at FROM samarth_articles WHERE status = 'published' ORDER BY published_at DESC LIMIT 500`));
    if (!rows.length) return [];
    return [{ path: '/samarth/insights', lastmod: rows.reduce((d, x) => laterOf(d, x.updated_at), '') },
      ...rows.map((x) => ({ path: '/samarth/insights/' + String(x.slug), lastmod: x.updated_at }))];
  } catch { return []; }
}

export async function learningEntries(db: Db): Promise<SitemapRead> {
  const parts = await Promise.all([
    read(db, 'courses', sql`SELECT slug, updated_at FROM training_courses WHERE is_published = true AND access_type IN ('public', 'both') ORDER BY updated_at DESC LIMIT 2000`,
      (x) => ({ path: '/aquintutor/courses/' + String(x.slug), lastmod: x.updated_at })),
    read(db, 'learning paths', sql`SELECT slug, updated_at FROM training_paths WHERE is_published = true ORDER BY updated_at DESC LIMIT 500`,
      (x) => ({ path: '/aquintutor/paths/' + String(x.slug), lastmod: x.updated_at })),
    read(db, 'schools', sql`SELECT slug, updated_at FROM schools WHERE is_published = true ORDER BY display_order ASC`,
      (x) => ({ path: '/aquintutor/schools/' + String(x.slug), lastmod: x.updated_at })),
    read(db, 'instructors', sql`SELECT slug, updated_at FROM training_instructors ORDER BY updated_at DESC LIMIT 500`,
      (x) => ({ path: '/aquintutor/instructors/' + String(x.slug), lastmod: x.updated_at })),
  ]);
  return { entries: parts.flatMap((p) => p.entries), complete: parts.every((p) => p.complete) };
}

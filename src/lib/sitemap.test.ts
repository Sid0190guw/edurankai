import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { liveRoleClause } from './xscale/public-role';
import {
  CAREERS_PAGE_ROUTES, FIXED_PAGES, JOB_PAGES_REBUILT, SITEMAP_FILES, fixedEntries, jobEntries, laterOf, learningEntries,
  sitemapDate, sitemapIndexXml, teamEntries, urlsetXml, xmlResponse,
} from './sitemap';

const HOST = 'https://www.edurankai.in';
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
/** A stand-in database: hands back one answer per query, in order, or throws it when it is an Error. */
const answering = (...answers: unknown[]) => ({
  execute: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; },
});
afterEach(() => vi.restoreAllMocks());

describe('the files', () => {
  it('has an index that names the three files on the address the site is served on', () => {
    expect(locs(sitemapIndexXml(SITEMAP_FILES.map((path) => ({ path }))))).toEqual([
      HOST + '/sitemap-pages.xml', HOST + '/sitemap-jobs.xml', HOST + '/sitemap-learning.xml',
    ]);
    for (const f of SITEMAP_FILES) expect(existsSync('src/pages' + f + '.ts'), f).toBe(true);
  });

  it('lists an address once and writes characters that are safe in XML', () => {
    const xml = urlsetXml([{ path: '/careers/a&b' }, { path: '/careers/a&b' }, { path: '/about/' }, { path: '/' }]);
    expect(locs(xml)).toEqual([HOST + '/careers/a&amp;b', HOST + '/about', HOST + '/']);
  });

  it('gives a date only when there is a true one', () => {
    expect(urlsetXml([{ path: '/about' }])).not.toContain('lastmod');
    expect(urlsetXml([{ path: '/x', lastmod: '2026-11-02T04:00:00Z' }])).toContain('<lastmod>2026-11-02</lastmod>');
    expect(sitemapDate('not a date')).toBe('');
    expect(laterOf('2026-10-01', '2026-11-01')).toBe('2026-11-01');
    expect(laterOf(null, '2026-11-01')).toBe('2026-11-01');
  });
});

describe('the fixed pages', () => {
  it('all exist', () => {
    const dynamic = (p: string) => /^\/p\/|^\/akasha-q\/charter\//.test(p);
    for (const p of FIXED_PAGES.filter((x) => !dynamic(x))) {
      const base = 'src/pages' + (p === '/' ? '/index' : p);
      expect(existsSync(base + '.astro') || existsSync(base + '/index.astro'), p).toBe(true);
    }
  });

  it('are all allowed by robots.txt: asking for a page and forbidding it is an error in Search Console', () => {
    const blocked = readFileSync('public/robots.txt', 'utf8').split('\n')
      .filter((l) => /^Disallow:/i.test(l)).map((l) => l.split(':')[1].trim()).filter(Boolean);
    expect(blocked.length).toBeGreaterThan(10);
    for (const e of fixedEntries()) {
      expect(blocked.filter((b) => e.path === b || e.path.startsWith(b.endsWith('/') ? b : b + '/')), e.path).toEqual([]);
    }
  });
});

describe('the jobs', () => {
  it('dates each job by its last change, and never earlier than the day the pages were rebuilt', async () => {
    const r = await jobEntries(answering([{ slug: 'old', updated_at: '2026-08-01T00:00:00Z' }, { slug: 'new', updated_at: '2027-01-05T00:00:00Z' }]));
    expect(r).toEqual({ complete: true, entries: [{ path: '/careers/old', lastmod: JOB_PAGES_REBUILT }, { path: '/careers/new', lastmod: '2027-01-05' }] });
  });

  it('leaves out a role whose address a page of its own answers', async () => {
    const r = await jobEntries(answering([{ slug: 'campus-ambassador', updated_at: '2027-01-05T00:00:00Z' }, { slug: 'data-analyst', updated_at: '2027-01-05T00:00:00Z' }]));
    expect(r.entries.map((e) => e.path)).toEqual(['/careers/data-analyst']);
  });

  it('knows every page of its own under /careers', () => {
    const routes = readdirSync('src/pages/careers').filter((n) => n !== '[slug].astro').map((n) => n.replace(/\.astro$/, '')).sort();
    expect([...CAREERS_PAGE_ROUTES].sort()).toEqual(routes);
  });

  it('asks only for jobs that accept applications now, by the one public rule', async () => {
    // The statement the read really sends, rendered: the shared rule (src/lib/xscale/public-role.ts)
    // with the status read through the row, so a database without the column still answers.
    const sent: any[] = [];
    await jobEntries({ execute: async (q: any) => { sent.push(q); return []; } });
    await teamEntries({ execute: async (q: any) => { sent.push(q); return []; } });
    const dialect = new PgDialect();
    const [jobs, teams] = sent.slice(0, 2).map((q) => dialect.sqlToQuery(q).sql.replace(/\s+/g, ' '));
    const rule = dialect.sqlToQuery(sql`${liveRoleClause('r', 'row')}`).sql.replace(/\s+/g, ' ');
    for (const text of [jobs, teams]) {
      expect(text).toContain(rule);
      expect(text).toContain('r.is_open = TRUE');
      expect(text).toContain("BTRIM(to_jsonb(r)->>'job_status',");
      expect(text).toContain('r.application_deadline IS NULL OR r.application_deadline > NOW()');
      expect(text).not.toMatch(/r\.job_status/);
    }
  });

  it('is never stored when the database did not answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await jobEntries(answering(new Error('connection terminated')));
    expect(r).toEqual({ entries: [], complete: false });
    expect(log).toHaveBeenCalled();
    expect(xmlResponse(urlsetXml(r.entries), r.complete).headers.get('Cache-Control')).toBe('no-store');
    expect(xmlResponse(urlsetXml([]), true).headers.get('Cache-Control')).toBe('public, max-age=900');
  });
});

describe('teams and learning', () => {
  it('lists teams even where the divisions table does not exist', async () => {
    const r = await teamEntries(answering([{ id: 'research', changed: '2026-12-01T00:00:00Z' }], new Error('relation "divisions" does not exist')));
    expect(r).toEqual({ complete: true, entries: [{ path: '/careers/department/research', lastmod: '2026-12-01T00:00:00Z' }] });
  });

  it('says it is incomplete when one of its four lists failed, and still ships the rest', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await learningEntries(answering([{ slug: 'c1', updated_at: null }], new Error('no'), [], [{ slug: 'i1', updated_at: null }]));
    expect(r.complete).toBe(false);
    expect(r.entries.map((e) => e.path)).toEqual(['/aquintutor/courses/c1', '/aquintutor/instructors/i1']);
  });
});

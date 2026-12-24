import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { SITE_PAGES, searchStatic, queryTokens, scoreText, likePattern } from './site-search';

// The page file that serves an internal path: a plain page, an index page, or a dynamic segment.
function pageExists(href: string): boolean {
  const path = href.split('#')[0].split('?')[0].replace(/\/+$/, '');
  if (path === '') return existsSync('src/pages/index.astro');
  const base = 'src/pages' + path;
  if (existsSync(base + '.astro') || existsSync(base + '/index.astro') || existsSync(base + '.ts')) return true;
  const parent = base.slice(0, base.lastIndexOf('/'));
  return existsSync(parent + '/[slug].astro');
}

describe('site search', () => {
  it('lists only pages that exist, each once', () => {
    const hrefs = SITE_PAGES.map((p) => p.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const p of SITE_PAGES) expect(pageExists(p.href), p.href).toBe(true);
  });

  it('lists no signed-in or admin surface', () => {
    for (const p of SITE_PAGES) expect(p.href, p.href).not.toMatch(/^\/(admin|portal|apply|founder|mail)\b/);
  });

  it('splits a query into words and ignores punctuation and single letters', () => {
    expect(queryTokens('  Reasoning, model! a ')).toEqual(['reasoning', 'model']);
    expect(queryTokens('')).toEqual([]);
    expect(queryTokens('e')).toEqual([]);
    expect(queryTokens('Économie')).toEqual(['economie']);
  });

  it('requires every word, and ranks a title match above a body match', () => {
    expect(scoreText(['evs', 'zebra'], 'EVS', 'programme')).toBe(0);
    expect(scoreText(['evs'], 'EVS', '')).toBeGreaterThan(scoreText(['evs'], 'Research', 'about EVS'));
  });

  it('finds the programme pages, the records and the SAMARTH services', () => {
    const models = searchStatic('ai model programme');
    expect(models[0].href).toBe('/research/models');
    expect(searchStatic('first model').some((r) => r.href === '/announcements/first-ai-model-september-2027')).toBe(true);
    expect(searchStatic('jobs').some((r) => r.href === '/careers')).toBe(true);
    expect(searchStatic('consultancy').some((r) => r.kind === 'service')).toBe(true);
    expect(searchStatic('')).toEqual([]);
  });

  it('matches database text literally, never as a wildcard', () => {
    expect(likePattern('50%_off')).toBe('%50\\%\\_off%');
    expect(likePattern('a\\b')).toBe('%a\\\\b%');
  });

  it('the page reads the database in guarded reads and is not indexed', () => {
    const page = readFileSync('src/pages/search.astro', 'utf8');
    expect(page).toContain('noindex={true}');
    expect((page.match(/catch \(err: any\)/g) || []).length).toBe(2);
    expect(page).toContain('Array.isArray(r) ? r : (r?.rows || [])');
    expect(page).not.toMatch(/Astro\.locals\.(user|session)/);
  });
});

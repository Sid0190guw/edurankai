// ONE ADDRESS, EVERYWHERE A SEARCH ENGINE LOOKS.
//
// The bare domain answers every request with a redirect to the www one. Until 2026-12-21 every
// canonical tag, all 1,394 sitemap entries, robots.txt, llms.txt and the structured data named the
// bare domain, so each page said "the original is over there", and over there was a redirect back.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SITE } from './site';

const read = (p: string) => readFileSync(p, 'utf8');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : [p];
});

describe('the site address', () => {
  it('is the host that answers, with no redirect and no trailing slash', () => {
    expect(SITE.url).toBe('https://www.edurankai.in');
  });

  it('is the same in the build settings, robots.txt and llms.txt', () => {
    expect(read('astro.config.mjs')).toContain("site: '" + SITE.url + "'");
    expect(read('public/robots.txt')).toContain('Sitemap: ' + SITE.url + '/sitemap.xml');
    expect(read('public/llms.txt')).not.toMatch(/https:\/\/edurankai\.in/);
  });

  it('is never replaced by the redirecting address in structured data on a page', () => {
    const offenders = files('src/pages').filter((p) => p.endsWith('.astro')).flatMap((p) => read(p).split('\n')
      .map((line, i) => ({ p: p + ':' + (i + 1), line }))
      .filter((x) => /\b(?:url|sameAs|logo|image|item|mainEntityOfPage|contentUrl)['"]?\s*:\s*(?:\[\s*)?(?:['"`]https:\/\/edurankai\.in|RECORD_BASE)/.test(x.line)));
    expect(offenders.map((o) => o.p + ' ' + o.line.trim().slice(0, 120))).toEqual([]);
  });

  it('is what the page frames build canonical tags from', () => {
    for (const layout of ['src/layouts/BaseLayout.astro', 'src/layouts/AquintutorLayout.astro']) {
      expect(read(layout)).toContain('new URL(canonicalPath, SITE.url)');
    }
  });
});

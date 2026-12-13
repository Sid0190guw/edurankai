// HEI as a division with its own public identity: its own header and footer on every HEI page, one
// copy of the v1.0 framework that agrees with the official record, and no figure, ranking or
// comparison shown before there is data behind it.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HEI_AREAS, HEI_FORMULA, HEI_FIRST_RANKINGS, HEI_RECORD_SLUG } from './hei-framework';
import { PUBLIC_ANNOUNCEMENTS } from './public-announcements';

const read = (f: string) => readFileSync(f, 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : f.endsWith('.astro') ? [f] : []; });

const shell = read('src/components/hei/HeiShell.astro');
const home = read('src/pages/hei.astro');
const framework = read('src/pages/hei/v1.astro');
const about = read('src/pages/ecosystem/hei.astro');
const pages = ['src/pages/hei.astro', 'src/pages/ecosystem/hei.astro', ...walk('src/pages/hei')];

describe('HEI has its own header and footer', () => {
  it('the shell turns the EduRankAI header and footer off and draws its own', () => {
    expect(shell).toMatch(/showNav=\{false\}/);
    expect(shell).toMatch(/showFooter=\{false\}/);
    expect(shell).toMatch(/<DivisionHeader\s/);
    expect(shell).toMatch(/<DivisionFooter\s/);
  });

  it('every HEI page, the institution portal included, is drawn in that shell', () => {
    expect(pages.length).toBeGreaterThanOrEqual(11);
    for (const f of pages) {
      const s = read(f);
      expect(s, f).toContain("import HeiShell from '@/components/hei/HeiShell.astro'");
      expect(s, f).not.toMatch(/BaseLayout/);
    }
  });

  it('pages behind an institution token are kept out of search', () => {
    for (const f of pages.filter((p) => p.includes('portal'))) expect(read(f), f).toMatch(/<HeiShell noindex/);
  });

  it('no arrow glyphs or check-mark characters stand in for icons', () => {
    for (const f of pages) expect(read(f), f).not.toMatch(/&rarr;|&larr;|→|←|↔|✓|✗|◑/);
  });
});

describe('one copy of the v1.0 framework, agreeing with the official record', () => {
  const record = PUBLIC_ANNOUNCEMENTS.find((a) => a.slug === HEI_RECORD_SLUG);
  const list = record?.sections.flatMap((s) => s.list || []) || [];

  it('the record exists and still announces the first rankings for the same month', () => {
    expect(record).toBeTruthy();
    expect(record?.facts.find((f) => f.label === 'First publication')?.value).toBe(HEI_FIRST_RANKINGS);
  });

  it('each area is named and described in the words of the record', () => {
    expect(HEI_AREAS.length).toBe(4);
    for (const a of HEI_AREAS) {
      const line = list.find((l) => l.startsWith(a.name + ':'));
      expect(line, a.name).toBeTruthy();
      // The record's sentence and the area text agree once the record's framing words are set aside.
      const words = (t: string) => t.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 3);
      const recordWords = new Set(words(line || ''));
      const missing = words(a.text).filter((w) => !recordWords.has(w));
      expect(missing, a.name).toEqual([]);
    }
  });

  it('the weights make 100 and the formula is built from them', () => {
    expect(HEI_AREAS.reduce((s, a) => s + a.weight, 0)).toBe(100);
    expect(HEI_FORMULA).toBe('HEI = 0.30 HDI + 0.20 R&I + 0.30 Excellence + 0.20 Wellbeing');
  });

  it('the HEI page, the framework page and the About page all take the areas from that one copy', () => {
    expect(home).toMatch(/from '@\/lib\/hei-framework'/);
    expect(framework).toMatch(/HEI_FORMULA/);
    expect(about).toMatch(/HEI_AREAS/);
    expect(about).toMatch(/HEI_FORMULA/);
  });

  it('the About page no longer prints the five v0.4 dimensions or their formula', () => {
    expect(about).not.toMatch(/heiDimensions|heiSubmetrics|Adaptability|0\.15/);
  });
});

describe('nothing is shown that the data does not support', () => {
  it('no unsourced national statistic on any HEI page or in the seed', () => {
    for (const f of [...pages, 'scripts/setup-hei-v1.mjs']) expect(read(f), f).not.toMatch(/14,488|14488/);
  });

  it('no pilot-cohort average, and no other ranking named', () => {
    for (const f of [...pages, 'scripts/setup-hei-v1.mjs']) {
      const s = read(f);
      expect(s, f).not.toMatch(/pilot cohort/i);
      expect(s, f).not.toMatch(/NIRF institutions/);
    }
  });

  it('the old "Truth Report" name is gone', () => {
    for (const f of pages) expect(read(f), f).not.toMatch(/Truth Report/);
  });

  it('the HEI page says plainly that the directory is not a ranking, and when rankings begin', () => {
    expect(home).toMatch(/not a ranking/);
    expect(home).toMatch(/July 2027/);
  });

  it('a failed read on the HEI pages marks the render degraded instead of showing an empty list', () => {
    for (const s of [home, framework, read('src/pages/hei/story/[slug].astro')]) expect(s).toMatch(/x-era-degraded/);
  });

  it('every methodology read on the framework page is guarded', () => {
    const reads = framework.match(/await read\('/g) || [];
    expect(reads.length).toBe(5);
    expect(framework).not.toMatch(/= await db\.select/);
    expect(framework).not.toMatch(/Record<string/);
  });
});

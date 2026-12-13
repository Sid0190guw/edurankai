// SAMARTH and SAMARTH X as divisions with their own public identity: their own header and footer,
// no side panel, a light page, and copy that keeps what exists apart from what is planned.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SECTORS, TOPICS, INDUSTRIES } from './catalog';

const read = (f: string) => readFileSync(f, 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : f.endsWith('.astro') ? [f] : []; });

const shell = read('src/components/samarth/SamarthShell.astro');
const hub = read('src/pages/samarth/index.astro');
const x = read('src/pages/samarth/x/index.astro');
const header = read('src/components/division/DivisionHeader.astro');

describe('SAMARTH has its own header and footer', () => {
  it('the shell turns the EduRankAI header and footer off and draws its own', () => {
    expect(shell).toMatch(/showNav=\{false\}/);
    expect(shell).toMatch(/showFooter=\{false\}/);
    expect(shell).toMatch(/<DivisionHeader /);
    expect(shell).toMatch(/<DivisionFooter /);
  });

  it('there is no side panel any more', () => {
    expect(shell).not.toMatch(/sam-side|<aside/);
  });

  it('every destination the old side panel held is still one click away', () => {
    const old = ['/samarth', '/samarth/for', '/samarth/services', '/samarth/industries', '/samarth/industry', '/samarth/government',
      '/samarth/engineering', '/samarth/start', '/samarth/consultation', '/samarth/consultancy', '/samarth/international',
      '/samarth/questions', '/samarth/partners', '/samarth/insights', '/samarth/events', '/samarth/x', '/samarth/register', '/samarth/r'];
    for (const href of old) expect(shell, href).toContain("href: '" + href + "'");
  });

  it('SAMARTH X is told apart by its path, with its own name in the header', () => {
    expect(shell).toMatch(/\^\\\/samarth\\\/x/);
    expect(shell).toMatch(/brand: 'SAMARTH X'/);
  });

  it('the header has Explore and Menu, both usable without a script', () => {
    expect(header).toMatch(/<details class="dh-dd" data-dd>[\s\S]*Explore[\s\S]*<details class="dh-dd" data-dd>[\s\S]*Menu/);
    expect(header).toMatch(/Skip the menu/);
  });
});

describe('the SAMARTH pages are light and say only what is true', () => {
  const pages = [...walk('src/pages/samarth'), ...walk('src/components/samarth'), ...walk('src/components/division')];

  it('no outlined lettering and no near-black page background', () => {
    for (const f of pages) {
      const s = read(f);
      expect(s, f).not.toMatch(/-webkit-text-stroke/);
      expect(s, f).not.toMatch(/background:\s*#0b0a09/);
    }
  });

  it('no wording that treats the people who apply as suspect', () => {
    for (const f of pages) expect(read(f), f).not.toMatch(/\blegitimate\b/i);
  });

  it('the hub uses no photograph', () => {
    expect(hub).not.toMatch(/<Photo |EDITORIAL_IMAGES|image="/);
    expect(hub).toMatch(/From complex questions to real outcomes\./);
  });

  it('the capacity target is stated as an objective, never as a figure reached', () => {
    for (const f of pages) {
      const s = read(f);
      for (const m of s.matchAll(/10,000[^.]*\./g)) {
        const around = s.slice(Math.max(0, m.index! - 200), m.index! + 300);
        expect(around, f).toMatch(/objective/i);
        expect(around, f).toMatch(/not a figure it has reached|not yet|objective, not/i);
      }
    }
  });
});

describe('SAMARTH X keeps available apart from planned', () => {
  it('founder sustenance is described as planned, with no amount', () => {
    expect(x).toMatch(/founder sustenance stipend/i);
    expect(x).toMatch(/not available yet/i);
    expect(x).toMatch(/no amount/i);
    const stipendBlock = x.slice(x.indexOf('Monthly founder sustenance stipend'), x.indexOf('Monthly founder sustenance stipend') + 500);
    expect(stipendBlock).not.toMatch(/(INR|USD|CHF|EUR|Rs\.?|₹|\$)\s?\d/);
    expect(stipendBlock).not.toMatch(/\d[\d,]*\s*(per month|a month|\/month)/i);
  });

  it('the support section has all three states, in words', () => {
    expect(x).toMatch(/Available now/);
    expect(x).toMatch(/Allocated venture by venture/);
    expect(x).toMatch(/Planned, not yet available/);
  });

  it('the page has the three parts of the layout study', () => {
    for (const id of ['teams', 'build', 'scale', 'support', 'selection']) expect(x, id).toMatch(new RegExp('id="' + id + '"'));
    expect(x).toMatch(/Build what does not yet exist\./);
  });
});

describe('sectors cover the whole economy', () => {
  it('primary, secondary and tertiary sectors and the manufacturing vertical are all in the catalogue', () => {
    expect(SECTORS.map((s) => s.id).sort()).toEqual(['manufacturing', 'primary', 'secondary', 'tertiary']);
    for (const s of SECTORS) {
      expect(s.industries.length, s.id).toBeGreaterThanOrEqual(5);
      expect(s.solutions.length, s.id).toBeGreaterThanOrEqual(5);
    }
  });

  it('the requirements form offers every sector industry', () => {
    for (const s of SECTORS) for (const i of s.industries) expect(INDUSTRIES).toContain(i);
  });

  it('the capability graph has something to draw', () => {
    expect(TOPICS.some((t) => t.related.length > 0)).toBe(true);
  });
});

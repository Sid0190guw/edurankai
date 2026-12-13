// Sitewide audit rules: titles that do not repeat the brand, wording that does not sound defensive,
// a legacy orange that passes contrast, an accessibility statement that claims only what was
// checked, and no page presenting a design study as a working quantum-secure system.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(f, 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : f.endsWith('.astro') ? [f] : []; });
const pages = walk('src/pages');

// The text of the first <Layout ...> opening tag, braces and quotes respected.
function openingTag(src: string, name: string): string | null {
  const i = src.indexOf('<' + name);
  if (i < 0) return null;
  let depth = 0; let q = '';
  for (let k = i + name.length + 1; k < src.length; k++) {
    const c = src[k];
    if (q) { if (c === '\\') { k++; continue; } if (c === q) q = ''; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return src.slice(i, k);
  }
  return null;
}

describe('page titles do not repeat the brand the layout adds', () => {
  const RULES: Array<[string, RegExp]> = [
    ['BaseLayout', /(?:-|·|—|\||–|&mdash;|&middot;)\s*EduRank ?AI\s*['"`]/],
    ['AdminLayout', /(?:-|·|—|\||–|&mdash;|&middot;)\s*EduRank ?AI\s*['"`]/],
    ['AquintutorLayout', /(?:-|·|—|\||–|&mdash;|&middot;)\s*AquinTutor\s*['"`]/],
  ];
  it('no title passed to a layout ends with that layout\'s own suffix', () => {
    const bad: string[] = [];
    for (const f of pages) {
      const src = read(f);
      for (const [layout, re] of RULES) {
        const tag = openingTag(src, layout);
        if (!tag) continue;
        const m = tag.match(/\btitle=("[^"]*"|\{[\s\S]*?\}(?=\s+\w+=|\s*$))/);
        if (m && re.test(m[1])) bad.push(f + ': ' + m[1]);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('public copy does not sound defensive or gatekeeping', () => {
  const PHRASES = [/serious candidate/i, /serious intent/i, /serious engineers/i, /serious, well-formed/i, /genuine hardship/i,
    /genuine financial hardship/i, /For serious, ongoing/i, /genuinely open in that team/i, /legitimate (?:company|organisation|organization|business)/i];
  const PUBLIC = pages.filter((f) => !/[\\/](admin|portal|api)[\\/]/.test(f));
  it('none of the phrases the audit removed has come back', () => {
    const hits: string[] = [];
    for (const f of PUBLIC) { const s = read(f); for (const p of PHRASES) if (p.test(s)) hits.push(f + ': ' + p); }
    expect(hits).toEqual([]);
  });
});

// WCAG relative luminance and contrast ratio.
const lum = (hex: string) => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('the older pages\' orange passes WCAG AA', () => {
  const cfg = read('tailwind.config.mjs');
  const burn = (cfg.match(/burn:\s*\{[\s\S]*?DEFAULT:\s*'(#[0-9A-Fa-f]{6})'/) || [])[1] || '';
  it('as text on white, cream and cream-2, and behind a white button label', () => {
    expect(burn).toMatch(/^#[0-9A-Fa-f]{6}$/);
    for (const bg of ['#FFFFFF', '#FAF8F5', '#F3EFE8']) expect(contrast(burn, bg), bg).toBeGreaterThanOrEqual(4.5);
  });
  it('the editorial signal colour for text passes too', () => {
    expect(contrast('#b23c08', '#f7f6f2')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the accessibility statement claims only what was checked', () => {
  const s = read('src/pages/accessibility.astro');
  it('names the standard and a partial status, and lists known gaps', () => {
    expect(s).toMatch(/WCAG 2\.2, level AA/);
    expect(s).toMatch(/Partially conformant/);
    expect(s).toMatch(/Known gaps/);
  });
  it('drops the unverified claims it used to make', () => {
    expect(s).not.toMatch(/Color contrast tuned|touch targets sized to at least|on every page\./);
  });
});

describe('no page presents a design study as a working quantum-secure system', () => {
  it('Akasha-Q says every rung is a design study', () => {
    const s = read('src/pages/products/akasha-q.astro');
    expect(s).toMatch(/is a programme to build a <strong>quantum-secure communications platform<\/strong>/);
    expect(s).toMatch(/design-study stage/);
    expect(s).not.toMatch(/make the chain durable for decades|channel mitigates it\./);
  });
  it('no page calls the EduRankAI platform itself quantum-safe or post-quantum', () => {
    const hits = pages.filter((f) => /(?:EduRankAI|platform|AquinTutor)[^.<]{0,40}\b(?:is|are)\s+(?:quantum[- ](?:safe|resistant|proof)|post-quantum)/i.test(read(f)));
    expect(hits).toEqual([]);
  });
});

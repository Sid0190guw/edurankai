// The admin console takes its colours from the tokens at the top of src/styles/admin.css, so a page
// is readable in the dark theme, the light theme and every accent without knowing which is on.
//
// Two things are checked here.
//
// 1. Every text token is readable on every surface it can sit on, in both themes and with every
//    accent: 4.5:1, the WCAG AA figure for body text. White text on every solid fill likewise.
//    Before the tokens, 259 of 280 admin pages had text below that in one theme or the other,
//    because each page carried its own colours, written for a black or a white background.
//
// 2. Literal colours do not creep back into the pages. scripts/admin-tokens.mts moved about 17,800
//    of them onto tokens; what is left (the sign-in page, which is its own document, email
//    templates and printed documents, which need literal colours, and a few the script could not
//    classify) is recorded per file in admin-colours.baseline.json. A file may go down, never up,
//    and a new file starts at zero. A line carrying the comment "colour-data" is not counted: it
//    marks colours that are data (a chart series, a colour picker's swatches), not theme.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CSS = readFileSync('src/styles/admin.css', 'utf8');

type RGBA = [number, number, number, number];
type Tokens = Record<string, string>;

/** The declarations in the first rule whose selector is exactly `selector`. */
function block(selector: string): Tokens {
  // The selector, then only spaces before its brace: the accent rules are aligned in columns.
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp('(^|\\n)' + escaped + '\\s*\\{').exec(CSS);
  if (!m) throw new Error('admin.css has no rule ' + selector);
  const at = m.index;
  const body = CSS.slice(CSS.indexOf('{', at) + 1, CSS.indexOf('}', at));
  const out: Tokens = {};
  for (const m of body.matchAll(/(--o-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

function parse(value: string, tokens: Tokens, depth = 0): RGBA {
  const v = value.trim();
  const ref = v.match(/^var\((--o-[a-z0-9-]+)\)$/);
  if (ref) {
    if (depth > 8 || !tokens[ref[1]]) throw new Error('unresolvable ' + v);
    return parse(tokens[ref[1]], tokens, depth + 1);
  }
  if (v === 'transparent') return [0, 0, 0, 0];
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgb = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error('not a colour: ' + v);
}

/** A translucent colour painted over an opaque one. */
const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as RGBA;
const lum = (c: RGBA) => {
  const [r, g, b] = c.slice(0, 3).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: RGBA, b: RGBA) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const DARK = block('html[data-surface="admin"]');
const LIGHT = { ...DARK, ...block('html[data-surface="admin"][data-theme="light"]') };
const ACCENTS = [...CSS.matchAll(/html\[data-surface="admin"\]\[data-accent="([a-z]+)"\]/g)].map((m) => m[1]);
const theme = (base: Tokens, accent: string | null, light: boolean): Tokens => {
  if (!accent) return base;
  const a = block('html[data-surface="admin"][data-accent="' + accent + '"]');
  const l = light ? block('html[data-surface="admin"][data-theme="light"][data-accent="' + accent + '"]') : {};
  return { ...base, ...a, ...l };
};

const SURFACES = ['--o-bg0', '--o-bg1', '--o-bg2', '--o-bg3', '--o-field'];
const TEXT = ['--o-hi', '--o-soft', '--o-mid', '--o-low', '--o-accent', '--o-good', '--o-warn', '--o-bad', '--o-info', '--o-note'];
const MEANING = ['good', 'warn', 'bad', 'info', 'note'];
const FILLS = ['--o-brand', '--o-brand-bright', '--o-good-fill', '--o-warn-fill', '--o-bad-fill', '--o-info-fill', '--o-note-fill', '--o-off'];

function failures(t: Tokens): string[] {
  const bad: string[] = [];
  const check = (what: string, fg: RGBA, bg: RGBA) => { const c = contrast(fg, bg); if (c < 4.5) bad.push(what + ' ' + c.toFixed(2)); };
  for (const s of SURFACES) {
    const bg = parse(t[s], t);
    for (const x of TEXT) check(x + ' on ' + s, over(parse(t[x], t), bg), bg);
    // A panel is a tint over whatever is under it; text sits on the result.
    const panel = over(parse(t['--o-panel'], t), bg);
    for (const x of TEXT) check(x + ' on panel over ' + s, over(parse(t[x], t), panel), panel);
  }
  // A status chip: the meaning's text on its own tint, over a card.
  const card = parse(t['--o-bg2'], t);
  for (const m of MEANING) {
    const chip = over(parse(t['--o-' + m + '-soft'], t), card);
    check('--o-' + m + ' on --o-' + m + '-soft', parse(t['--o-' + m], t), chip);
  }
  const chip = over(parse(t['--o-brand-soft'], t), card);
  check('--o-accent on --o-brand-soft', parse(t['--o-accent'], t), chip);
  for (const f of FILLS) check('--o-on on ' + f, parse(t['--o-on'], t), parse(t[f], t));
  return bad;
}

describe('admin console tokens', () => {
  it('defines a light value for every surface and text token the dark theme defines', () => {
    const light = block('html[data-surface="admin"][data-theme="light"]');
    for (const k of SURFACES.concat(TEXT)) expect(light[k], k).toBeTruthy();
  });

  it('keeps every text token readable on every surface, dark and light', () => {
    expect(failures(DARK), 'dark').toEqual([]);
    expect(failures(LIGHT), 'light').toEqual([]);
  });

  it('keeps every accent readable in both themes', () => {
    expect(ACCENTS.length).toBeGreaterThan(0);
    for (const a of ACCENTS) {
      expect(failures(theme(DARK, a, false)), a + ' dark').toEqual([]);
      expect(failures(theme(LIGHT, a, true)), a + ' light').toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------

const DIRS = ['src/pages/admin', 'src/components/admin', 'src/components/mailgov'];
/** Components outside those folders that only the console renders. */
const CONSOLE_FILES = ['src/components/samarth/AdminFrame.astro', 'src/components/samarth/SegmentBar.astro', 'src/components/samarth/StageColumns.astro'];
/** A colour literal: hex (not an in-page link such as href="#add"), rgb(a) or hsl(a). */
const LITERAL = /(?<!href=["'])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;

function literalColours(src: string): number {
  let n = 0;
  for (const line of src.split('\n')) {
    if (line.includes('colour-data')) continue;
    n += (line.match(LITERAL) || []).length;
  }
  return n;
}

function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(astro|ts)$/.test(f) && !/\.test\.ts$/.test(f)) out.push(p.split('\\').join('/'));
  }
  return out;
}

describe('admin pages use the tokens', () => {
  const baseline: Record<string, number> = JSON.parse(readFileSync('src/lib/admin-colours.baseline.json', 'utf8'));

  it('adds no literal colour to any admin page', () => {
    const grown: string[] = [];
    for (const d of [...DIRS, null]) {
      for (const f of d ? files(d) : CONSOLE_FILES) {
        const n = literalColours(readFileSync(f, 'utf8'));
        const allowed = baseline[f] || 0;
        if (n > allowed) grown.push(f + ': ' + n + ' literal colours, ' + allowed + ' allowed. Use a token from src/styles/admin.css, or run npx tsx scripts/admin-tokens.mts --write');
      }
    }
    expect(grown).toEqual([]);
  });

  it('counts colours, not in-page links', () => {
    expect(literalColours('<a href="#add">Add</a>')).toBe(0);
    expect(literalColours('<p style="color:#fca5a5">x</p>')).toBe(1);
    expect(literalColours('const c = "#123456"; // colour-data')).toBe(0);
    expect(literalColours('background: rgba(0, 0, 0, 0.5)')).toBe(1);
  });
});

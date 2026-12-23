/* Moves hard-coded colours in the admin pages onto the shared tokens in src/styles/admin.css.

   Why this exists. The console grew as a few hundred pages, each carrying its own colours inline:
   about 12,500 inline uses, 3,200 more in page style blocks, around 250 different greys. Most were
   written for a black background, some for a white one, so whichever theme an admin chose, part of
   the console was unreadable (measured: low-contrast text on 259 of 280 pages in both themes).
   Overriding that from a stylesheet needed hundreds of attribute selectors and stopped working as
   soon as a script touched an element's style. With tokens in the pages, both themes work.

   What it does, per colour:
     - finds the CSS property it belongs to, so it knows whether it is text, a surface or a line;
     - classifies it by lightness, chroma and hue (OKLCH);
     - looks at the element's own background, so text on a solid button stays readable;
     - replaces it with a token.

   What it leaves alone: emails and printed documents (they need literal colours), full-screen
   overlays, anything in a file or selector listed below, and any line carrying the comment
   "colour-data", which marks colours that are data rather than theme.

     npx tsx scripts/admin-tokens.mts            report what would change
     npx tsx scripts/admin-tokens.mts --map      also print every colour and the token it maps to
     npx tsx scripts/admin-tokens.mts --left     also print what was left literal, and where
     npx tsx scripts/admin-tokens.mts --write    change the files

   src/lib/admin-colours.test.ts keeps new pages on the tokens. */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';

const ROOT = process.cwd();
const DIRS = ['src/pages/admin', 'src/components/admin', 'src/components/mailgov'];

/** Files that are not console screens, or that another shell colours. */
const SKIP_FILES = new Set([
  'src/pages/admin/login.astro', // its own document, with no admin shell
]);

/** Rules that style a printed document or an email preview: paper stays paper in both themes. */
const DOCUMENT_SELECTORS = /(^|[\s,>])\.(paper|doc|pv-doc|letter|sheet-a4|certificate|cert-sheet|idc)\b|#promoLetter/;

type Family = 'brand' | 'good' | 'warn' | 'bad' | 'info' | 'note';
type Role = 'text' | 'bg' | 'line';
type Polarity = 'dark' | 'light';
interface Colour { L: number; C: number; H: number; a: number }
/** What an element's own style says about the colours in it.
    solid: it has a saturated background, so its text sits on that. "some" means only in one branch
    of a condition. inverse: a black button on a white page or the other way round. */
interface Context { solid: 'no' | 'some' | 'yes'; inverse: boolean; hasText: boolean; field: boolean; constantText: boolean; polarity: Polarity }

// ------------------------------------------------------------------ colour

const COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])|rgba?\([^()$]*\)/g;

function parse(raw: string): Colour | null {
  let r: number, g: number, b: number, a = 1;
  if (raw[0] === '#') {
    let h = raw.slice(1);
    if (h.length < 6) h = [...h].map((x) => x + x).join('');
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else {
    const n = raw.replace(/rgba?\(|\)/g, '').split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
    if (n.length < 3 || n.some(Number.isNaN)) return null;
    [r, g, b] = n; if (n.length > 3) a = n[3];
  }
  const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const D = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, D), H: ((Math.atan2(D, A) * 180) / Math.PI + 360) % 360, a };
}

/** Greys, including the warm and cool ones. Very dark and very light tints need less chroma to read
    as a colour than mid tones do. */
function neutral(c: Colour, role: Role): boolean {
  if (role === 'text') return c.C < 0.042;
  if (c.L < 0.36) return c.C < (c.H > 40 && c.H < 110 ? 0.024 : 0.034);
  if (c.L > 0.93) return c.C < 0.0122;
  return c.C < 0.034;
}

function family(c: Colour): Family {
  const { L, H, C } = c;
  if (H >= 352 || H < 33) return 'bad';
  if (H < 45.5 || (H < 50 && C > 0.17) || (H < 52 && L > 0.7 && C > 0.1)) return 'brand';
  if (H < 110) return 'warn';
  if (H < 190) return 'good';
  if (H < 285) return 'info';
  return 'note';
}
const textOf = (f: Family) => (f === 'brand' ? 'var(--o-accent)' : `var(--o-${f})`);
const fillOf = (f: Family) => (f === 'brand' ? 'var(--o-brand)' : `var(--o-${f}-fill)`);

// ------------------------------------------------------------------ one colour -> one token

function tokenFor(raw: string, role: Role, ctx: Context): string | null {
  const c = parse(raw);
  if (!c || c.a === 0) return null;
  const grey = neutral(c, role);

  if (role === 'text') {
    if (ctx.solid === 'yes') return 'var(--o-on)';
    if (ctx.solid === 'some' && (ctx.constantText || (grey && (c.L > 0.93 || c.L < 0.32)))) return 'var(--o-on)';
    if (ctx.inverse) return 'var(--o-bg0)';
    if (!grey) return textOf(family(c));
    if (c.a < 1) return `var(--o-${c.a >= 0.85 ? 'hi' : c.a >= 0.66 ? 'soft' : c.a >= 0.5 ? 'mid' : 'low'})`;
    if (c.L > 0.93 || c.L < 0.32) return 'var(--o-hi)';
    if (c.L > 0.8 || c.L < 0.45) return 'var(--o-soft)';
    if (ctx.polarity === 'light') return c.L < 0.62 ? 'var(--o-mid)' : 'var(--o-low)';
    return c.L >= 0.6 ? 'var(--o-mid)' : 'var(--o-low)';
  }

  if (role === 'line') {
    if (!grey) {
      const solidLine = c.a > 0.9 && c.C > 0.1 && c.L > 0.4 && c.L < 0.9;
      return solidLine ? (family(c) === 'brand' ? 'var(--o-brand)' : textOf(family(c))) : `var(--o-${family(c)}-line)`;
    }
    if (c.a < 1) return c.a <= 0.085 ? 'var(--o-hair)' : c.a <= 0.16 ? 'var(--o-stroke)' : 'var(--o-stroke-hi)';
    if (ctx.polarity === 'light') return c.L > 0.945 ? 'var(--o-hair)' : c.L > 0.86 ? 'var(--o-stroke)' : c.L < 0.35 ? 'var(--o-hi)' : 'var(--o-stroke-hi)';
    return c.L < 0.205 ? 'var(--o-hair)' : c.L < 0.265 ? 'var(--o-stroke)' : c.L > 0.93 ? 'var(--o-hi)' : 'var(--o-stroke-hi)';
  }

  // surfaces
  if (c.a < 0.999) {
    if (grey) {
      if (c.L < 0.2 && c.a >= 0.4) return null; // an overlay behind a dialog
      if (c.L > 0.9 && c.a > 0.4) return 'var(--o-bg2)';
      return 'var(--o-panel)';
    }
    return c.a <= 0.45 ? `var(--o-${family(c)}-soft)` : fillOf(family(c));
  }
  if (grey) {
    if (ctx.inverse) return 'var(--o-hi)';
    if (ctx.solid === 'some' && ctx.constantText) return 'var(--o-off)'; // the "off" side of a switch whose text stays white
    if (ctx.field || c.L < 0.158) return 'var(--o-field)';
    if (c.L < 0.199) return 'var(--o-bg2)';
    if (c.L < 0.45) return 'var(--o-bg3)';
    if (c.L > 0.992) return 'var(--o-bg2)';
    if (c.L > 0.955) return 'var(--o-field)';
    if (c.L > 0.85) return 'var(--o-bg3)';
    return ctx.hasText ? 'var(--o-bg3)' : 'var(--o-low)';
  }
  if (c.L < 0.36 && c.C < 0.09) return `var(--o-${family(c)}-soft)`;
  if (c.L > 0.93 && c.C < 0.06) return `var(--o-${family(c)}-soft)`;
  return ctx.hasText ? fillOf(family(c)) : family(c) === 'brand' ? 'var(--o-brand)' : textOf(family(c));
}

// ------------------------------------------------------------------ context of a declaration block

const PROPS = 'color|background|background-color|background-image|border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|text-decoration(?:-color)?|accent-color|caret-color|column-rule|scrollbar-color';
const DECL = new RegExp(`(?<![\\w-])(${PROPS})\\s*:\\s*`, 'g');
const roleOf = (prop: string): Role | 'shadow' => {
  if (/shadow/.test(prop)) return 'shadow';
  if (prop.startsWith('background')) return 'bg';
  if (/^(border|outline|column-rule)/.test(prop)) return 'line';
  return 'text';
};

/** The value of a declaration, up to the end of it. Stops at a quote or brace because a style built
    from pieces continues in another string. */
function valueAt(text: string, from: number): string {
  let depth = 0, i = from;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') { if (!depth) break; depth--; }
    else if (!depth && (ch === ';' || ch === '\n')) break;
    if ('"\'`{}<>'.includes(ch)) break;
  }
  return text.slice(from, i);
}

const isSolid = (c: Colour) => c.a > 0.45 && !neutral(c, 'bg') && !(c.L < 0.36 && c.C < 0.09) && !(c.L > 0.93 && c.C < 0.06);

/** `css` is the style as one piece of text. Where a value is decided by a condition, `inner` gives
    the colours it can take. `buttonish` and `field` come from the tag or the selector. */
function contextOf(css: string, polarity: Polarity, hint: { buttonish?: boolean; field?: boolean; text?: boolean } = {}, inner: (id: number) => string[] = () => []): Context {
  let solid: Context['solid'] = 'no', light = false, dark = false, textL: number | null = null, hasText = !!hint.text, constantText = false;
  DECL.lastIndex = 0;
  for (let m; (m = DECL.exec(css)); ) {
    const value = valueAt(css, DECL.lastIndex);
    const ids = [...value.matchAll(/\u0001(\d+)\u0002/g)].map((x) => +x[1]);
    if (m[1].startsWith('background')) {
      const own = value.match(COLOUR)?.[0];
      const options = own ? [own] : ids.flatMap(inner);
      const cs = options.map(parse).filter((c): c is Colour => !!c);
      if (cs.length) {
        const n = cs.filter(isSolid).length;
        solid = n === 0 ? 'no' : n === cs.length ? 'yes' : 'some';
        light = cs.every((c) => c.a > 0.45 && neutral(c, 'bg') && c.L > 0.97);
        dark = cs.every((c) => c.a > 0.45 && neutral(c, 'bg') && c.L < 0.24);
      }
    }
    if (m[1] === 'color') {
      hasText = true;
      const own = value.match(COLOUR)?.[0]; const c = own ? parse(own) : null;
      if (c) { constantText = true; if (neutral(c, 'text')) textL = c.L; }
    }
  }
  if (/(?<![\w-])padding\s*:/.test(css) && !/(?<![\w-])height\s*:\s*[1-9]px/.test(css)) hasText = true;
  const buttonish = hint.buttonish || /cursor\s*:\s*pointer|text-decoration\s*:\s*none/.test(css);
  const inverse = solid === 'no' && !hint.field && !!buttonish && textL !== null && ((polarity === 'dark' && light && textL < 0.36) || (polarity === 'light' && dark && textL > 0.85));
  return { solid, inverse, hasText, field: !!hint.field, constantText, polarity };
}

/** A page drawn on white needs its greys read the other way round from one drawn on black. */
function polarityOf(source: string): Polarity {
  let dark = 0, light = 0;
  for (const m of source.matchAll(/(?<![\w-])background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})\b/g)) {
    const c = parse(m[1]); if (!c || !neutral(c, 'bg')) continue;
    if (c.L < 0.3) dark++; else if (c.L > 0.93) light++;
  }
  return light > dark ? 'light' : 'dark';
}

// ------------------------------------------------------------------ text -> edits

interface Edit { from: number; to: number; text: string }
interface Note { where: string; line: number; raw: string; why: string }
const tally = new Map<string, number>();
const left: Note[] = [];
let current = '';
const TRACE = process.argv.find((a) => a.startsWith('--trace='))?.slice(8);
const count = (role: string, raw: string, to: string) => { if (TRACE && new RegExp(TRACE, 'i').test(`${role} ${raw} ${to}`)) console.log(`TRACE ${current} ${role} ${raw} -> ${to}`); const k = `${role}\t${raw.toLowerCase().replace(/\s+/g, '')}\t${to}`; tally.set(k, (tally.get(k) ?? 0) + 1); };

/** A gradient on a surface becomes the flat surface it was decorating. Rings, stripes and anything
    with computed stops keep their shape and only change colour. */
function flattenable(value: string): boolean {
  return /^(linear|radial)-gradient\(/.test(value.trim()) && value.trim().endsWith(')') && !/(conic|repeating)/.test(value) && !/\d%[^,)]*,[^)]*transparent/.test(value);
}

function convertValue(prop: string, value: string, ctx: Context, whole = true): string {
  const role = roleOf(prop);
  if (role === 'shadow') {
    if (prop === 'text-shadow') return 'none';
    const c = value.match(COLOUR)?.map(parse).find(Boolean);
    if (!c) return value;
    if (whole && !neutral(c, 'bg') && !/\bvar\(/.test(value)) { count('shadow', value, 'none'); return 'none'; }
    return value;
  }
  if (whole && role === 'bg' && flattenable(value)) {
    const cols = (value.match(COLOUR) ?? []);
    if (cols.length >= 2) {
      const token = tokenFor(cols[0]!, 'bg', ctx);
      if (token) { count('gradient', value, token); return token; }
    }
  }
  const out = value.replace(COLOUR, (raw) => { const t = tokenFor(raw, role, ctx); if (!t) return raw; count(role, raw, t); return t; });
  // The brand orange is a fill. As text it clears 4.5:1 on the light surfaces only; the text form of
  // the brand is the accent, which is tuned for each theme.
  return prop === 'color' ? out.replace(BRAND_AS_TEXT, () => { count('text', 'var(--o-brand)', 'var(--o-accent)'); return 'var(--o-accent)'; }) : out;
}
const BRAND_AS_TEXT = /var\(--o-brand(?:-bright)?(?:\s*,(?:[^()]|\([^()]*\))*)?\)/g;

/** Type: one interface face and one mono face. Mono was used for every small label; labels now use
    the interface face and mono is kept for codes and figures. Nothing below 11px. */
function convertType(block: string): string {
  const upper = /text-transform\s*:\s*uppercase/.test(block);
  return block
    .replace(/font-family\s*:\s*([^;"`{}]*?)(?=;|"|`|$|')/g, (whole, v: string) => {
      const s = v.replace(/\\?'/g, '').trim().toLowerCase();
      // A value written with escaped quotes inside a JS string (font-family:\'Inter\') is left alone:
      // cutting it at the quote would leave the string unbalanced.
      if (!s || /\\/.test(v) || s.startsWith('var(') || s === 'inherit') return whole;
      if (/mono|consolas|menlo/.test(s)) return upper ? 'font-family:inherit' : 'font-family:var(--o-font-mono)';
      if (/fraunces|garamond|instrument serif|georgia|grotesk|syne/.test(s)) return 'font-family:var(--o-font-display)';
      return 'font-family:inherit';
    })
    .replace(/font-size\s*:\s*([0-9.]+)px/g, (whole, n: string) => (parseFloat(n) < 11 ? 'font-size:11px' : whole))
    .replace(/font-size\s*:\s*(0?\.[0-9]+)rem/g, (whole, n: string) => (parseFloat(n) < 0.6875 ? 'font-size:0.6875rem' : whole))
    .replace(/letter-spacing\s*:\s*(0?\.[0-9]+)em/g, (whole, n: string) => (parseFloat(n) > 0.05 ? 'letter-spacing:0.04em' : whole));
}

const hexAlpha = (hh: string) => `${Math.round((parseInt(hh, 16) / 255) * 100)}%`;

/** `${tone}22` and `' + tone + '22;'` put an alpha pair after a hex value. A token cannot take one,
    so the same tint is written as a mix. */
function convertAlphaSuffix(text: string): string {
  const inCss = (before: string) => new RegExp(`(?<![\\w-])(?:${PROPS})\\s*:[^;]*$`).test(before.slice(-160));
  let out = text.replace(/\$\{((?:[^{}]|\{[^{}]*\})+)\}([0-9a-fA-F]{2})(?=[;,)\s"'`%]|$)/g, (whole, expr: string, hh: string, at: number) =>
    (inCss(text.slice(0, at)) ? `color-mix(in srgb, \${${expr}} ${hexAlpha(hh)}, transparent)` : whole));
  const src = out;
  out = src.replace(/(['"])(\s*\+\s*)((?:[^'"`;+]|\[[^\]]*\]|\([^()]*\))+?)(\s*\+\s*)\1([0-9a-fA-F]{2})(?=[;,)\s'"])/g, (whole, q: string, p1: string, expr: string, p2: string, hh: string, at: number) =>
    (inCss(src.slice(0, at)) ? `color-mix(in srgb, ${q}${p1}${expr}${p2}${q} ${hexAlpha(hh)}, transparent)` : whole));
  return out;
}

/** A style built in code is a handful of string pieces joined by + or chosen by a condition:
      'background:' + (on ? '#10b981' : '#15151a') + ';color:#fff'
    Each piece needs the property that governs it and the background that goes with it, and the two
    sides of a condition must not be read as one style. A piece knows its group (the brackets it is
    in) and its run (the pieces it is joined to). */
interface Piece { from: number; to: number; group: number; run: number }
interface Parts { pieces: Piece[]; parents: Map<number, { group: number; run: number; at: number; end: number }> }

function partsOf(text: string, start: 'js' | "'" | '"' | '`'): Parts {
  const pieces: Piece[] = [];
  const parents: Parts['parents'] = new Map();
  let i = 0, groups = 0, runs = 0, group = 0, run = 0;
  const piece = (from: number, to: number) => { if (to > from) pieces.push({ from, to, group, run }); };
  const enter = () => { parents.set(++groups, { group, run, at: i, end: text.length }); const saved: [number, number] = [group, run]; group = groups; run = ++runs; return saved; };
  const quoted = (q: string) => { const from = i; while (i < text.length && text[i] !== q) { if (text[i] === '\\') i++; i++; } piece(from, Math.min(i, text.length)); i++; };
  const template = () => {
    let from = i;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === '`') { piece(from, i); i++; return; }
      if (text[i] === '$' && text[i + 1] === '{') { piece(from, i); i += 2; const saved = enter(); const id = group; code('}'); parents.get(id)!.end = i; [group, run] = saved; i++; from = i; continue; }
      i++;
    }
    piece(from, text.length);
  };
  const code = (end: string) => {
    while (i < text.length) {
      const ch = text[i];
      if (ch === "'" || ch === '"') { i++; quoted(ch); continue; }
      if (ch === '`') { i++; template(); continue; }
      if (ch === '(' || ch === '[' || ch === '{') { i++; const saved = enter(); const id = group; code(ch === '(' ? ')' : ch === '[' ? ']' : '}'); parents.get(id)!.end = i; [group, run] = saved; i++; continue; }
      if (ch === end) return;
      if (ch === '?' || ch === ':' || ch === ',' || ch === '|' || ch === '&') run = ++runs;
      i++;
    }
  };
  if (start === 'js') code('');
  else { if (start === '`') template(); else quoted(start); code(''); }
  return { pieces, parents };
}

function convertBlock(block: string, polarity: Polarity, hint: { buttonish?: boolean; field?: boolean; text?: boolean } = {}, start: 'js' | "'" | '"' | '`' | 'plain' = 'plain'): string {
  const { pieces, parents }: Parts = start === 'plain' ? { pieces: [{ from: 0, to: block.length, group: 0, run: 0 }], parents: new Map() } : partsOf(block, start);
  const text = (p: Piece) => block.slice(p.from, p.to);
  const within = (group: number, id: number): boolean => { for (let g: number | undefined = group; g; g = parents.get(g)?.group) if (g === id) return true; return false; };
  /** Colours a bracketed value can take: the first colour of each piece inside it. */
  const inner = (id: number) => pieces.filter((p) => within(p.group, id)).map((p) => text(p).trim().match(new RegExp(`^(?:[a-z-]+\\s*:\\s*)?(${COLOUR.source})`))?.[1]).filter((x): x is string => !!x);
  /** One level of the style as text, with a marker where a bracketed value goes. */
  const level = (group: number, run: number, before = Infinity) => [
    ...pieces.filter((p) => p.group === group && p.run === run && p.from < before).map((p) => ({ at: p.from, t: text(p) })),
    ...[...parents].filter(([, g]) => g.group === group && g.run === run && g.at < before).map(([id, g]) => ({ at: g.at, t: `\u0001${id}\u0002` })),
  ].sort((a, b) => a.at - b.at).map((x) => x.t).join('');

  /** True for a value that gets an alpha pair after it, `${tone}22`: it is a tone, not a surface. */
  const tinted = (group: number): boolean => { for (let g: number | undefined = group; g; g = parents.get(g)?.group) if (/^[})]\s*(?:\+\s*['"`])?[0-9a-fA-F]{2}(?=[;,)\s"'`%]|$)/.test(block.slice(parents.get(g)!.end))) return true; return false; };

  let out = block;
  for (const p of [...pieces].sort((a, b) => b.from - a.from)) {
    const own = text(p);
    if (!own.match(COLOUR) && !/font-family|font-size|letter-spacing/.test(own)) continue;
    // the chain from this piece outwards
    let css = level(p.group, p.run), lead = level(p.group, p.run, p.from), g = p.group;
    const whole = [css];
    while (g) { const up = parents.get(g)!; lead = level(up.group, up.run, up.at) + lead; whole.push(level(up.group, up.run)); g = up.group; }
    const withBg = whole.find((t) => /(?<![\w-])background(?:-color|-image)?\s*:/.test(t)) ?? css;
    const ctx = contextOf(withBg, polarity, hint, inner);
    if (withBg !== css) ctx.hasText ||= contextOf(css, polarity, hint, inner).hasText;
    // `lead` gives the property for a piece that starts in the middle of a declaration
    const joined = lead.replace(/\u0001\d+\u0002/g, '') + own; const shift = joined.length - own.length;
    let done = '', pos = 0; const starts: Array<{ prop: string; from: number; to: number }> = [];
    DECL.lastIndex = 0;
    for (let m; (m = DECL.exec(joined)); ) { const v = valueAt(joined, DECL.lastIndex); starts.push({ prop: m[1], from: DECL.lastIndex, to: DECL.lastIndex + v.length }); }
    for (const d of starts) {
      const from = Math.max(d.from - shift, 0), to = d.to - shift;
      if (to <= 0 || to <= from) continue;
      const value = own.slice(from, to);
      if (!value.match(COLOUR)) continue;
      done += own.slice(pos, from) + (tinted(p.group) ? convertValue('color', value, { ...ctx, solid: 'no', inverse: false }, false) : convertValue(d.prop, value, ctx, d.from - shift >= 0)); pos = to;
    }
    done += own.slice(pos);
    out = out.slice(0, p.from) + done + out.slice(p.to);
  }
  return convertType(convertAlphaSuffix(out));
}

/** The matching close of a `style={` expression. */
function closeBrace(text: string, open: number): number {
  let depth = 0, quote = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote && quote !== '`') { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (quote === '`') { if (ch === '\\') { i++; continue; } if (ch === '`') { quote = ''; continue; } }
    else if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Tailwind colour utilities, for the few pages written with them. */
const TW_TEXT: Array<[RegExp, string]> = [
  [/\btext-white(?:\/(?:90|85))?(?![\w/-])/g, 'text-o-hi'], [/\btext-white\/(?:80|75|70)\b/g, 'text-o-soft'],
  [/\btext-white\/(?:65|60|55|50|45)\b/g, 'text-o-mid'], [/\btext-white\/(?:40|35|30|25|20)\b/g, 'text-o-low'],
  [/\btext-burn(?![\w/-])/g, 'text-o-accent'], [/\btext-sky(?:-[34]00)?(?![\w/-])/g, 'text-o-info'],
  [/\btext-red-[234]00(?:\/\d+)?\b/g, 'text-o-bad'], [/\btext-amber-[1-4]00(?:\/\d+)?\b/g, 'text-o-warn'],
  [/\btext-rose-[789]00\b/g, 'text-o-bad'], [/\btext-neutral-900\b/g, 'text-o-hi'], [/\btext-neutral-700\b/g, 'text-o-soft'], [/\btext-neutral-[56]00\b/g, 'text-o-mid'],
];
const TW_REST: Array<[RegExp, string]> = [
  [/\bborder-white\/(?:5|8|\[0\.0[0-9]+\])(?!\d)/g, 'border-o-hair'], [/\bborder-white\/(?:10|12|15)\b/g, 'border-o-stroke'], [/\bborder-white\/(?:20|25|30)\b/g, 'border-o-strong'],
  [/\bbg-white\/(?:3|4|5|8|10|15|\[0\.0[0-9]+\])(?!\d)/g, 'bg-o-panel'], [/\bbg-white\/30\b/g, 'bg-o-strong'], [/\bbg-black\/(?:20|30)\b/g, 'bg-o-panel'],
  [/\bbg-ink(?![\w/-])/g, 'bg-o-card'], [/\bbg-ink\/80\b/g, 'bg-o-raised'], [/\bbg-\[#1c2128\]/g, 'bg-o-raised'],
  [/\bbg-burn\/(?:20|30)\b/g, 'bg-o-brand-soft'], [/\bbg-burn\/(?:80|90)\b/g, 'bg-o-brand-bright'], [/\bbg-burn(?![\w/-])/g, 'bg-o-brand'],
  [/\bborder-burn(?:\/30)?(?![\w/-])/g, 'border-o-brand'], [/\b(border)-burn-dim\/\d+\b/g, 'border-o-brand-line'], [/\bbg-burn-pale\/\d+\b/g, 'bg-o-brand-soft'],
  [/\bbg-sky-bg\/\d+\b/g, 'bg-o-info-soft'], [/\bborder-sky(?:-border\/\d+)?(?![\w/-])/g, 'border-o-info-line'],
  [/\bbg-red-(?:400|500)\/\d+\b/g, 'bg-o-bad-soft'], [/\bborder-red-(?:400|500)\/\d+\b/g, 'border-o-bad-line'], [/\bbg-red-400(?![\w/-])/g, 'bg-o-bad'],
  [/\bbg-amber-(?:400|500)\/\d+\b/g, 'bg-o-warn-soft'], [/\bborder-amber-(?:400|500)\/\d+\b/g, 'border-o-warn-line'],
  [/\bbg-emerald-400\/\d+\b/g, 'bg-o-good-soft'], [/\bborder-emerald-400\/\d+\b/g, 'border-o-good-line'],
  [/\bbg-rose-50\b/g, 'bg-o-bad-soft'], [/\bborder-rose-300\b/g, 'border-o-bad-line'], [/\bbg-neutral-50\b/g, 'bg-o-field'], [/\bborder-neutral-[23]00\b/g, 'border-o-stroke'],
  [/\baccent-(?:burn|\[#FF4F00\]|red-500)(?![\w/-])/g, 'accent-o-brand'],
];
function convertClasses(value: string): string {
  const solid = /(?:^|\s)bg-(?:burn|leaf|sky|plum|red-[567]00|emerald-[567]00)(?:\/[89]0)?(?=\s|$)/.test(value);
  let out = value;
  if (!solid) for (const [re, to] of TW_TEXT) out = out.replace(re, to);
  for (const [re, to] of TW_REST) out = out.replace(re, to);
  return out;
}

const hintFor = (tag: string) => ({ field: ['input', 'select', 'textarea'].includes(tag), buttonish: tag === 'button' || tag === 'a' || tag === 'summary' });

/** Whether the element whose opening tag is still open at `at` shows text of its own: words or an
    expression before it closes. A bar or a dot shows none, a button or a pill does, and that decides
    whether a saturated background is a fill that text sits on or a mark of the colour itself. The
    text colour of such an element often comes from a class rule elsewhere, which is why the element
    is asked and not only its style. */
function ownText(source: string, at: number, tag: string): boolean {
  let depth = 0, quote = '', i = at;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === '>' && depth <= 0) break;
  }
  if (source[i - 1] === '/' || !tag) return false;
  const close = source.indexOf('</' + tag, i);
  const body = source.slice(i + 1, close < 0 ? i + 1 : Math.min(close, i + 3000));
  return /\S/.test(body.replace(/<[^<>]*>/g, ''));
}

/** A solid fill now carries the text on it: when the style gives no text colour of its own, the
    one from the class rule (written for the old page background) would sit on the fill. */
const FILLED = /(?<![\w-])background(?:-color)?\s*:\s*var\(--o-(?:(?:good|warn|bad|info|note)-fill|brand|brand-bright)\)/;
const HAS_COLOUR = /(?<![\w-])color\s*:/;
const FILL_VALUE = /^var\(--o-(?:(?:good|warn|bad|info|note)-fill|brand|brand-bright)\)$/;
function onFill(style: string, kind: 'plain' | 'js'): string {
  if (!FILLED.test(style) || HAS_COLOUR.test(style)) return style;
  if (kind === 'plain') return style.replace(/\s*;?\s*$/, ';') + 'color:var(--o-on)';
  const t = style.trim();
  const q = t[0];
  if ((q === '`' || q === "'" || q === '"') && t.endsWith(q) && t.indexOf(q, 1) === t.length - 1) {
    const at = style.lastIndexOf(q);
    const inner = style.slice(0, at);
    return inner + (/;\s*$/.test(inner) ? '' : ';') + 'color:var(--o-on)' + style.slice(at);
  }
  return style;
}

/** A colour kept in a constant and used for several things (text in one place, a button in another)
    can only map to one token, and it maps to the text one. Where a background reads such a constant,
    the colour is written in place first, so the background gets a surface token of its own. */
function inlineColourConstants(source: string, fm: number): string {
  const consts = new Map<string, string>();
  for (const m of source.slice(0, fm).matchAll(/^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])(#[0-9a-fA-F]{3,8}|rgba?\([^()]*\))\2\s*;?\s*$/gm)) consts.set(m[1], m[3]);
  if (!consts.size) return source;
  let body = source.slice(fm);
  for (const [name, value] of consts) {
    body = body.replace(new RegExp('(?<![\\w-])(background(?:-color)?\\s*:\\s*)\\$\\{' + name + '\\}', 'g'), (_w, lead: string) => lead + value);
    body = body.replace(new RegExp('([\'"])([^\'"\\n]*?background(?:-color)?:\\s*)\\1\\s*\\+\\s*' + name + '\\b(?!\\s*[\\[.(])(\\s*\\+\\s*\\1)?', 'g'),
      (_w, q: string, lead: string, more?: string) => q + lead + value + (more ? '' : q));
  }
  return source.slice(0, fm) + body;
}

export function convert(original: string, file: string): string {
  current = file;
  const fm = original.startsWith('---') ? original.indexOf('\n---', 3) + 4 : 0;
  const source = inlineColourConstants(original, fm);
  const polarity = polarityOf(source);
  const scripts = [...source.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/g)].map((m) => [m.index!, m.index! + m[0].length]);
  const inside = (i: number) => scripts.some(([a, b]) => i > a && i < b);
  const lineOf = (i: number) => source.slice(0, i).split('\n').length;
  const lineText = (i: number) => source.slice(source.lastIndexOf('\n', i - 1) + 1, (source.indexOf('\n', i) + 1 || source.length + 1) - 1);
  const isData = (i: number) => /colour-data/.test(lineText(i));
  const edits: Edit[] = [];
  const taken: Array<[number, number]> = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  const put = (from: number, to: number, text: string) => { taken.push([from, to]); if (source.slice(from, to) !== text) edits.push({ from, to, text }); };

  // 1. page style blocks
  for (const m of source.matchAll(/<style(?=[\s>])[^>]*>([\s\S]*?)<\/style>/g)) {
    const at = m.index! + m[0].indexOf('>') + 1;
    if (m.index! < fm || inside(m.index!) || /['"`]\s*$/.test(source.slice(Math.max(0, m.index! - 2), m.index!))) { taken.push([m.index!, m.index! + m[0].length]); continue; }
    let root; try { root = postcss.parse(m[1]); } catch { taken.push([m.index!, m.index! + m[0].length]); left.push({ where: file, line: lineOf(m.index!), raw: '<style>', why: 'could not be parsed' }); continue; }
    root.walkRules((rule) => {
      for (let p: any = rule.parent; p; p = p.parent) if (p.type === 'atrule' && p.name === 'media' && /print/.test(p.params)) return;
      if (DOCUMENT_SELECTORS.test(rule.selector) || /colour-data/.test(String(rule.raws.before))) return;
      const text = rule.nodes.filter((n) => n.type === 'decl').map((n: any) => `${n.prop}:${n.value}`).join(';');
      const ctx = contextOf(text, polarity, {
        field: /(?:^|[\s,>])(?:input|select|textarea)\b|\.[\w-]*(?:inp|input|field|select|drop|textarea|code-?box)\b/i.test(rule.selector) && !/label/i.test(rule.selector),
        buttonish: /btn|button|pill|tab|chip|primary|active|\.on\b|cta|ghost|solid/i.test(rule.selector),
      });
      const upper = /text-transform:\s*uppercase/.test(text);
      rule.each((n: any) => {
        if (n.type !== 'decl') return;
        if (n.prop.startsWith('--')) {
          const role: Role = /bg|surface|paper|card|panel|ground/.test(n.prop) ? 'bg' : /border|line|rule|stroke/.test(n.prop) ? 'line' : 'text';
          n.value = n.value.replace(COLOUR, (raw: string) => { const t = tokenFor(raw, role, { ...ctx, solid: 'no', inverse: false }); if (!t) return raw; count(`--${role}`, raw, t); return t; });
          // A page that set a console token to a colour of its own (`--o-hi:#fff`) now sets it to the
          // token itself: a cycle, which leaves every use of it invalid. The theme already sets it.
          if (n.prop.startsWith('--o-') && n.value.trim() === `var(${n.prop})`) n.remove();
          return;
        }
        if (new RegExp(`^(?:${PROPS})$`).test(n.prop)) n.value = convertValue(n.prop, n.value, ctx);
        else if (/^(font-family|font-size|letter-spacing)$/.test(n.prop)) {
          const t = convertType((upper ? 'text-transform:uppercase;' : '') + `${n.prop}:${n.value}`).replace(/^text-transform:uppercase;/, '');
          n.value = t.slice(t.indexOf(':') + 1).trim();
        }
      });
      // A rule that lays down a solid fill and leaves the text colour to another rule (`.btn` sets
      // white text, `.btn-go` the orange) would let that other rule's text, written for the page
      // background, sit on the fill. The fill rule says what goes on it.
      const decls = rule.nodes.filter((n: any) => n.type === 'decl') as any[];
      // A button modifier that only changes the fill (`.btn.ok { background:#16a34a }`) carries the
      // base rule's text, so its colour is a fill, not the text form of the same meaning.
      if (/btn|button|primary|danger|cta/i.test(rule.selector) && !decls.some((n) => n.prop === 'color'))
        for (const n of decls) if (/^background(-color)?$/.test(n.prop))
          n.value = String(n.value).trim().replace(/^var\(--o-(good|warn|bad|info|note)\)$/, 'var(--o-$1-fill)').replace(/^var\(--o-accent\)$/, 'var(--o-brand)');
      const fill =decls.find((n) => /^background(-color)?$/.test(n.prop) && FILL_VALUE.test(String(n.value).trim()));
      if (fill && !decls.some((n) => n.prop === 'color')) rule.append({ prop: 'color', value: 'var(--o-on)' });
    });
    put(at, at + m[1].length, root.toString());
    taken.push([m.index!, m.index! + m[0].length]);
  }

  // 2. style attributes, in markup and in HTML built by scripts
  for (const m of source.matchAll(/(?<![\w-])style=(\\?["'])/g)) {
    const from = m.index! + m[0].length; const q = m[1];
    const to = source.indexOf(q, from); if (to < 0 || !free(m.index!, to)) continue;
    if (m.index! < fm) { left.push({ where: file, line: lineOf(m.index!), raw: 'style', why: 'HTML built in the page script: an email or document?' }); taken.push([from, to]); continue; }
    if (isData(from)) { taken.push([from, to]); continue; }
    const tag = source.slice(Math.max(0, from - 900), from).match(/<(\w+)\b[^<>]*$/)?.[1]?.toLowerCase() ?? '';
    const block = source.slice(from, to);
    // HTML put together in a script: the attribute is made of pieces of the string around it
    const start = /\$\{/.test(block) ? '`' : /'\s*\+/.test(block) ? "'" : /"\s*\+/.test(block) ? '"' : 'plain';
    const text = ownText(source, to + 1, tag);
    let next = convertBlock(block, polarity, { ...hintFor(tag), text }, start);
    if (tag === 'img' && /background(-color)?\s*:\s*#fff/i.test(block)) next = next.replace(/background(-color)?:var\(--o-bg2\)/, 'background:#fff');
    if (text && start === 'plain') next = onFill(next, 'plain');
    put(from, to, next);
  }
  for (const m of source.matchAll(/(?<![\w-])style=\{/g)) {
    const open = m.index! + m[0].length - 1; const to = closeBrace(source, open); if (to < 0 || !free(open, to)) continue;
    if (isData(open)) { taken.push([open, to]); continue; }
    const tag = source.slice(Math.max(0, open - 900), open).match(/<(\w+)\b[^<>]*$/)?.[1]?.toLowerCase() ?? '';
    const text = ownText(source, to + 1, tag);
    let next = convertBlock(source.slice(open + 1, to), polarity, { ...hintFor(tag), text }, 'js');
    if (text) next = onFill(next, 'js');
    put(open + 1, to, next);
  }

  // 3. class attributes
  for (const m of source.matchAll(/(?<![\w-])class=("([^"]*)"|\{)/g)) {
    if (m.index! < fm) continue;
    if (m[1] === '{') { const open = m.index! + m[0].length - 1; const to = closeBrace(source, open); if (to < 0 || !free(open, to)) continue; put(open + 1, to, convertClasses(source.slice(open + 1, to))); }
    else { const from = m.index! + 7; if (free(from, from + m[2].length)) put(from, from + m[2].length, convertClasses(m[2])); }
  }

  // 4. CSS kept in strings: shared style constants, cssText, concatenated pieces
  for (const m of source.matchAll(/(['"`])((?:(?!\1)[^\n\\]|\\.)*?)\1/g)) {
    const from = m.index! + 1, to = from + m[2].length;
    DECL.lastIndex = 0;
    if (!DECL.test(m[2]) || !(m[2].match(COLOUR) || /font-family|font-size|letter-spacing/.test(m[2])) || !free(from, to) || isData(from)) continue;
    if (/<\w+[^>]*style=/.test(m[2])) { left.push({ where: file, line: lineOf(from), raw: 'html string', why: 'HTML in a string' }); continue; }
    const name = source.slice(Math.max(0, from - 60), from - 1).match(/(\w+)\s*(?:=|:)\s*$/)?.[1] ?? '';
    put(from, to, convertBlock(m[2], polarity, { field: /inp|input|field|select/i.test(name) && !/label/i.test(name), buttonish: /btn|button|pill|tab|chip/i.test(name) }, m[1] === '`' && /\$\{/.test(m[2]) ? '`' : 'plain'));
  }

  // 5. loose colours: tone maps, functions that return a tone, element.style assignments, SVG
  for (const m of source.matchAll(/(['"`])(#[0-9a-fA-F]{3,8}|rgba?\([^()$]*\)|\d+px solid (?:#[0-9a-fA-F]{3,8}|rgba?\([^()$]*\)))\1/g)) {
    const from = m.index! + 1, to = from + m[2].length;
    if (!free(from, to) || isData(from)) continue;
    const before = source.slice(Math.max(0, from - 120), from - 1);
    const l = lineText(from);
    if (/(href|value|content|data-[\w-]+|id)=$/.test(before) || /(querySelector(All)?|closest|matches|getElementById)\($/.test(before) || /\bsql`|fillStyle|strokeStyle/.test(l)) { left.push({ where: file, line: lineOf(from), raw: m[2], why: 'not a style' }); continue; }
    // Earlier literals in the same statement (`a ? 'rgba(1,2,3,0.3)' : b ? ...`) carry commas and
    // parentheses that hid the name being assigned, so every literal after the first was read as
    // text: a 6% amber wash became solid amber. Blank out quoted strings and bracketed groups first.
    const plain = before.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, "''").replace(/\([^()]*\)/g, '()');
    const prop = plain.match(/style\.(\w+)\s*=[^=;]*$/)?.[1]
      ?? plain.match(/(?:^|[\s{,(])(bg|background|border|borderColor|color|colour|fg|stroke|fill|tone|accent)\s*[:=]\s*[^,;{}]*$/)?.[1]
      ?? plain.match(/(?:const|let|var)\s+(\w+)\s*=[^;]*$/)?.[1]
      ?? plain.match(/(?:^|[\s{,(])(\w+)\s*:\s*[^,;{}]*$/)?.[1] ?? '';
    // A name says what the colour is for: a wash or a card is a surface, an edge is a line.
    const role: Role = /^(bg|background)|wash|tint|surface|card|panel|ground|shade|fill(?!.*text)/i.test(prop) && !/^fill$/.test(prop) ? 'bg'
      : /border|line|rule|stroke|edge|outline|ring/i.test(prop) ? 'line' : 'text';
    const raw = m[2].match(COLOUR)?.[0]; if (!raw) continue;
    // A colour this translucent is never text: it is a tint, whatever the name says.
    const pc = parse(raw);
    const effective: Role = role === 'text' && pc && pc.a <= 0.45 ? 'bg' : role;
    const t = tokenFor(raw, effective, { solid: 'no', inverse: false, hasText: true, field: false, constantText: false, polarity });
    if (!t) { left.push({ where: file, line: lineOf(from), raw, why: 'no token' }); continue; }
    count(`loose ${role}`, raw, t);
    put(from, to, m[2].replace(raw, t));
  }

  let out = source;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  // what is still literal, for the report
  for (const m of out.matchAll(COLOUR)) {
    const i = m.index!; const ls = out.lastIndexOf('\n', i - 1) + 1; const l = out.slice(ls, (out.indexOf('\n', i) + 1 || out.length + 1) - 1);
    if (/colour-data/.test(l) || /&#\d+;?$/.test(out.slice(i - 1, i + m[0].length + 1))) continue;
    left.push({ where: file, line: out.slice(0, i).split('\n').length, raw: m[0], why: l.trim().slice(Math.max(0, i - ls - 70), i - ls + 60) });
  }
  return out;
}

/** Components outside the console folders that only the console renders. */
const EXTRA_FILES = ['src/components/samarth/AdminFrame.astro'];

function files(): string[] {
  const list: string[] = EXTRA_FILES.map((f) => join(ROOT, f));
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.astro')) list.push(p); } };
  for (const d of DIRS) walk(join(ROOT, d));
  return list.map((p) => relative(ROOT, p).replace(/\\/g, '/')).filter((p) => !SKIP_FILES.has(p));
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/admin-tokens.mts')) {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  let changed = 0;
  for (const f of files().filter((x) => !only || x.includes(only))) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    const out = convert(src, f);
    if (out !== src) { changed++; if (process.argv.includes('--write')) writeFileSync(join(ROOT, f), out); }
  }
  if (process.argv.includes('--map')) for (const [k, n] of [...tally].sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(5)}  ${k.split('\t').join('  ')}`);
  if (process.argv.includes('--left')) for (const n of left) console.log(`${n.where}:${n.line}  ${n.raw}  ${n.why}`);
  console.log(`${changed} files ${process.argv.includes('--write') ? 'changed' : 'would change'}; ${[...tally.values()].reduce((a, b) => a + b, 0)} colours converted; ${left.length} left to read`);
}

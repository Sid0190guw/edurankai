// The route register: every route file under src/pages, with the frame it is drawn in, who can reach
// it, whether search engines may index it, whether the CDN may keep it, and whether it has been
// rebuilt in the editorial system yet.
//
//   npx tsx scripts/route-register.mts            writes docs/route-register.md
//   npx tsx scripts/route-register.mts --check    exits 1 if the file is out of date
//
// Everything here is read from source. "Reach" is a heuristic over the file's own text (an auth
// check, a redirect to sign-in, or a path under /admin, /portal or /api) and says so in the doc; it is
// not a permissions audit. The live gate is the middleware and the page itself.
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isPublicCacheable } from '../src/lib/edge-cache';

const ROOT = 'src/pages';
const OUT = 'docs/route-register.md';

const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => {
  const f = join(d, n);
  if (statSync(f).isDirectory()) return walk(f);
  if (/\.test\.[tj]s$/.test(n)) return [];
  return /\.(astro|ts|js|mjs|md)$/.test(n) ? [f] : [];
});

function routeOf(file: string): string {
  let r = relative(ROOT, file).split(sep).join('/');
  r = r.replace(/\.(astro|ts|js|mjs|md)$/, '');
  r = r.replace(/(^|\/)index$/, '');
  return '/' + r;
}

// The frame a page is drawn in, from its imports. Order matters: a division shell wraps BaseLayout.
const FRAMES: Array<[RegExp, string]> = [
  [/components\/samarth\/SamarthShell\.astro/, 'SAMARTH shell'],
  [/components\/hei\/HeiShell\.astro/, 'HEI shell'],
  [/components\/samarth\/AdminFrame\.astro/, 'SAMARTH admin frame'],
  [/layouts\/AquinAdminLayout\.astro/, 'AquinTutor admin layout'],
  [/layouts\/AdminLayout\.astro/, 'Admin layout'],
  [/layouts\/HeiAdminLayout\.astro/, 'HEI admin layout'],
  [/layouts\/AquintutorLayout\.astro/, 'AquinTutor layout'],
  [/layouts\/ApplyLayout\.astro/, 'Apply layout'],
  [/layouts\/BaseLayout\.astro/, 'Base layout'],
];
const frameOf = (file: string, src: string) => {
  if (!file.endsWith('.astro')) return 'endpoint';
  for (const [re, name] of FRAMES) if (re.test(src)) return name;
  return /<html/i.test(src) ? 'own document' : 'other';
};

function familyOf(route: string): string {
  if (route.startsWith('/api/') || route === '/api') return 'API';
  if (/^\/(admin|aquintutor\/admin|samarth\/admin|founder\/admin)(\/|$)/.test(route)) return 'Admin';
  if (/^\/(portal|hei\/portal)(\/|$)/.test(route)) return 'Portal';
  if (/^\/aquintutor(\/|$)/.test(route)) return 'AquinTutor';
  if (/^\/samarth(\/|$)/.test(route)) return 'SAMARTH';
  if (/^\/(hei|ecosystem\/hei)(\/|$)/.test(route)) return 'HEI';
  if (/^\/(careers|apply|offer|policy)(\/|$)/.test(route)) return 'Careers';
  return 'Public';
}

const SIGNED_IN = /locals\.(user|session|admin|employee|account)\b|requireAuth|requireAdmin|requireUser|getSessionUser|redirect\([^)]*\/(login|signin|sign-in|portal\/login|admin\/login)/;
const reachOf = (route: string, family: string, src: string) => {
  if (family === 'Admin') return 'admin';
  if (family === 'Portal') return 'signed in';
  if (family === 'API') return SIGNED_IN.test(src) ? 'API, signed in' : 'API';
  return SIGNED_IN.test(src) ? 'public, personalised' : 'public';
};

const EDITORIAL = /styles\/editorial\.css|components\/division\/Division|SamarthShell|HeiShell|class="ed[ "]|class=\{'ed[ ']/;
const designOf = (file: string, src: string, frame: string) => {
  if (!file.endsWith('.astro')) return '';
  return EDITORIAL.test(src) || frame === 'SAMARTH shell' || frame === 'HEI shell' ? 'editorial' : 'legacy';
};

// A dynamic segment is tested with a stand-in value, so /careers/[slug] answers as /careers/sample.
const sampleOf = (route: string) => route.replace(/\[\.\.\.[^\]]+\]/g, 'a/b').replace(/\[[^\]]+\]/g, 'sample');

interface Row { route: string; file: string; family: string; frame: string; reach: string; design: string; index: string; cache: string }
const rows: Row[] = walk(ROOT).map((file) => {
  const src = readFileSync(file, 'utf8');
  const route = routeOf(file);
  const family = familyOf(route);
  const frame = frameOf(file, src);
  const page = file.endsWith('.astro') || file.endsWith('.md');
  return {
    route,
    file: file.split(sep).join('/'),
    family,
    frame,
    reach: reachOf(route, family, src),
    design: designOf(file, src, frame),
    index: !page ? '' : (/noindex/.test(src) || family === 'Admin' || family === 'Portal') ? 'no' : 'yes',
    cache: isPublicCacheable(sampleOf(route)) ? 'edge' : 'dynamic',
  };
});

const pages = rows.filter((r) => r.frame !== 'endpoint');
const endpoints = rows.filter((r) => r.frame === 'endpoint');
const FAMILIES = ['Public', 'Careers', 'HEI', 'SAMARTH', 'AquinTutor', 'Portal', 'Admin', 'API'];
const count = (list: Row[], f: (r: Row) => boolean) => list.filter(f).length;

const lines: string[] = [];
lines.push('# Route register');
lines.push('');
lines.push('Generated from source by `npx tsx scripts/route-register.mts`. Do not edit by hand; run the script.');
lines.push('');
lines.push('- **Frame**: the layout or division shell the page is drawn in, read from its imports.');
lines.push('- **Design**: `editorial` if the page is built in the editorial system (`src/styles/editorial.css`, a division shell or the division header); `legacy` if it still uses the older styling.');
lines.push('- **Reach**: a heuristic over the file\'s own text (an auth check or a redirect to sign-in, or a path under /admin, /portal or /api). It is not a permissions audit; the middleware and the page are the real gate.');
lines.push('- **Index**: `no` if the page asks not to be indexed, or sits behind sign-in.');
lines.push('- **Cache**: `edge` if `isPublicCacheable()` in `src/lib/edge-cache.ts` lets the CDN keep it; dynamic segments are tested with a stand-in value.');
lines.push('');
lines.push('## Summary');
lines.push('');
lines.push('| Family | Pages | Editorial | Legacy | Indexable | Edge-cached | Endpoints |');
lines.push('|---|---:|---:|---:|---:|---:|---:|');
for (const fam of FAMILIES) {
  const p = pages.filter((r) => r.family === fam);
  lines.push('| ' + fam + ' | ' + p.length + ' | ' + count(p, (r) => r.design === 'editorial') + ' | ' + count(p, (r) => r.design === 'legacy') + ' | '
    + count(p, (r) => r.index === 'yes') + ' | ' + count(p, (r) => r.cache === 'edge') + ' | ' + count(endpoints, (r) => r.family === fam) + ' |');
}
lines.push('| **All** | **' + pages.length + '** | **' + count(pages, (r) => r.design === 'editorial') + '** | **' + count(pages, (r) => r.design === 'legacy') + '** | **'
  + count(pages, (r) => r.index === 'yes') + '** | **' + count(pages, (r) => r.cache === 'edge') + '** | **' + endpoints.length + '** |');
lines.push('');
for (const fam of FAMILIES) {
  const p = pages.filter((r) => r.family === fam);
  if (!p.length) continue;
  lines.push('## ' + fam + ' pages (' + p.length + ')');
  lines.push('');
  lines.push('| Route | Frame | Design | Reach | Index | Cache |');
  lines.push('|---|---|---|---|---|---|');
  for (const r of p) lines.push('| `' + r.route + '` | ' + r.frame + ' | ' + r.design + ' | ' + r.reach + ' | ' + r.index + ' | ' + r.cache + ' |');
  lines.push('');
}
lines.push('## Endpoints (' + endpoints.length + ')');
lines.push('');
lines.push('Grouped by their first two path segments.');
lines.push('');
lines.push('| Prefix | Endpoints |');
lines.push('|---|---:|');
const groups = new Map<string, number>();
for (const r of endpoints) { const k = '/' + r.route.split('/').filter(Boolean).slice(0, 2).join('/'); groups.set(k, (groups.get(k) || 0) + 1); }
for (const [k, n] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) lines.push('| `' + k + '` | ' + n + ' |');
lines.push('');

const text = lines.join('\n');
if (process.argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== text) { console.error(OUT + ' is out of date: run npx tsx scripts/route-register.mts'); process.exit(1); }
  console.log(OUT + ' is current');
} else {
  writeFileSync(OUT, text);
  console.log('wrote ' + OUT + ': ' + pages.length + ' pages, ' + endpoints.length + ' endpoints');
}

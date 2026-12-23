// The homepage leads with EduRankAI's direction (owner, 2026-12-22: "we are working towards artificial
// superintelligence", the first line of the hero says so, "foundation model" is outdated, and nothing
// that is not operational or live, AquinTutor first among them, is listed). What it must say, how it
// must say it (an objective, never an achievement), and what it must not list. The research copy rules
// (the objective sentence, no achieved-ASI phrasing, record links) are in public-announcements.test.ts;
// this file covers the rest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SITE, NAV_PRIMARY, NAV_GROUPS } from '@/lib/site';
import { SITE_PAGES } from '@/lib/site-search';

const raw = readFileSync('src/pages/index.astro', 'utf8');
const template = raw.replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '');
const firstScreen = template.slice(0, template.indexOf('id="hmSam"'));

// Surfaces that are not open. A link to one of them, on the homepage or in the shared menus, would
// present it as something a visitor can use today.
const NOT_OPEN = ['/aquintutor', '/labs', '/verify', '/bootcamp', '/academy'];
const linksTo = (src: string, href: string) => new RegExp('["\'`]' + href.replace(/\//g, '\\/') + '(?:[/?#"\'`]|$)').test(src);

describe('the homepage', () => {
  it('opens with the direction, stated as the objective it is', () => {
    expect(firstScreen.length).toBeGreaterThan(500);
    expect(firstScreen).toMatch(/<h1[^>]*>Working towards artificial superintelligence\.<\/h1>/);
    expect(firstScreen).toMatch(/A long-term objective/);
    expect(firstScreen).toMatch(/No such system exists today\./);
    // The opening is EduRankAI's direction, not one programme's release.
    expect(firstScreen).not.toMatch(/\bANANTA\b|\bEVS\b/);
    expect(firstScreen).toMatch(/SAMARTH, our consulting practice/);
    for (const href of ['/samarth/register', '/careers', '/samarth', '/hei', '/samarth/careers']) expect(firstScreen).toContain('href="' + href + '"');
  });

  it('lists nothing that is not open and working', () => {
    // The header comment may name what was taken off; the code and the copy may not.
    const code = raw.replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/AquinTutor/i);
    for (const href of NOT_OPEN) expect(linksTo(code, href), href).toBe(false);
    expect(code).not.toMatch(/labs-catalog|LABS\./);
  });

  it('links every kind of consulting SAMARTH does, from the catalogue', () => {
    expect(raw).toMatch(/topicsInGroup\(g\.id\)/);
    expect(template).toContain("href={'/samarth/services/' + t.slug}");
    expect(template).toContain('href="/samarth/management-consulting"');
    expect(raw).toMatch(/g\.id === 'management' \? '\/samarth\/management-consulting'/);
  });

  it('counts open positions exactly as /careers does, and says so when it cannot', () => {
    expect(raw).toMatch(/openRoles: \(\) => openPostingCount\(\)/);
    expect(readFileSync('src/pages/careers.astro', 'utf8')).toMatch(/openPostingCount/);
    expect(raw).toMatch(/await readTogether\('homepage'/);
    expect(raw).toMatch(/Astro\.response\.headers\.set\('x-era-degraded', '1'\)/);
    expect(raw).toMatch(/could not be loaded just now/);
    // -1 is "could not count"; it must never print as a number.
    expect(raw).toMatch(/read\.openRoles\.value >= 0/);
  });

  it('states the hiring terms the job adverts state', () => {
    expect(template).toMatch(/Ivy League university or a university ranked in the world's top 100/);
    expect(template).toMatch(/at least ten years of consulting experience/);
    expect(template).toMatch(/\{SAMARTH_PAY_POLICY\}/);
    expect(template).toMatch(/Unpaid, with one exception: the LLM Engineering Internship\./);
    expect(template).toMatch(/no invitation or referral is needed/);
  });

  it('draws its figures from real structure, with no photograph and no dark tile', () => {
    expect(raw).toMatch(/<CapabilityGraph /);
    expect(raw).toMatch(/<PracticeWheel /);
    expect(raw).toMatch(/<HeiFramework /);
    expect(raw).not.toMatch(/RecordCover|ed-band-night|<img /);
    expect(readFileSync('src/components/figures/PracticeWheel.astro', 'utf8')).toMatch(/SAMARTH_PRACTICES\.map/);
  });

  it('names no company and uses no emoji or arrow character, frontmatter included', () => {
    expect(raw).not.toMatch(/\b(McKinsey|Deloitte|IBM|Accenture|Google|Microsoft|OpenAI|Anthropic|Meta|Amazon|Coursera|Udemy|edX|Infosys|TCS|Wipro|Bain|BCG|Boston Consulting|KPMG|PwC|EY|QS|NIRF)\b/);
    expect(raw).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/u);
    expect(raw).not.toMatch(new RegExp('[' + String.fromCharCode(0x2190) + '-' + String.fromCharCode(0x21ff) + ']'));
  });
});

describe('the identity every page shares', () => {
  it('leads with the direction, as an objective, and names only what is open', () => {
    expect(SITE.tagline).toBe('Working towards artificial superintelligence');
    expect(SITE.description).toMatch(/^EduRankAI is a research, consulting and education organisation based in India, working towards artificial superintelligence as a long-term objective\./);
    expect(SITE.description).toMatch(/SAMARTH, its consulting practice/);
    expect(SITE.description).not.toMatch(/AquinTutor|university|degrees|foundation(al)? model/i);
  });

  it('keeps the menus to what is open: no learning platform, labs or bootcamp', () => {
    const menu = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)).concat(NAV_PRIMARY.map((n) => n.href));
    for (const href of NOT_OPEN) expect(menu.filter((m) => m === href || m.startsWith(href + '/')), href).toEqual([]);
    const footer = readFileSync('src/components/Footer.astro', 'utf8');
    for (const href of NOT_OPEN) expect(linksTo(footer, href), 'footer ' + href).toBe(false);
    const manifest = readFileSync('public/manifest.webmanifest', 'utf8');
    for (const href of NOT_OPEN) expect(linksTo(manifest, href), 'manifest ' + href).toBe(false);
  });

  it('offers nothing closed in site search, the help chat or the ecosystem open buttons', () => {
    // The search Browse list and the help chat are one click from every page, the homepage included.
    const searchable = SITE_PAGES.map((p) => p.href);
    for (const href of NOT_OPEN.concat(['/developers'])) {
      expect(searchable.filter((h) => h === href || h.startsWith(href + '/')), 'search ' + href).toEqual([]);
    }
    const chat = readFileSync('public/era-help-chat.js', 'utf8');
    for (const href of NOT_OPEN.concat(['/credentials'])) expect(linksTo(chat, href), 'help chat ' + href).toBe(false);
    const eco = readFileSync('src/pages/ecosystem/[slug].astro', 'utf8');
    const map = eco.slice(eco.indexOf('const LIVE_ROUTE'), eco.indexOf('};', eco.indexOf('const LIVE_ROUTE')));
    expect(map).not.toMatch(/aquintutor|foundational-models/);
  });

  it('puts the places a visitor uses in the header, and ANANTA under Research', () => {
    expect(NAV_PRIMARY.map((n) => n.label)).toEqual(['SAMARTH', 'HEI', 'Careers', 'Research', 'Announcements', 'About']);
    expect(NAV_PRIMARY.find((n) => n.label === 'Careers')?.href).toBe('/careers');
    expect(NAV_GROUPS.find((g) => g.title === 'Research')?.items.some((i) => i.href === '/research/ananta')).toBe(true);
  });

  it('no longer calls the research a foundation model programme anywhere a visitor reads it', () => {
    const files = ['src/pages/index.astro', 'src/pages/about.astro', 'src/pages/faq.astro', 'src/pages/research.astro', 'src/pages/research/ananta.astro', 'src/pages/research/evs.astro', 'src/lib/site.ts', 'src/lib/site-search.ts', 'src/pages/policy/work-culture.astro', 'src/pages/careers/campus-ambassador.astro', 'public/llms.txt', 'public/manifest.webmanifest'];
    for (const f of files) {
      // Comments may record the decision; the words a visitor reads may not use the term.
      const copy = readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
      expect(copy, f).not.toMatch(/foundation(al)?( AI)? models?\b|A new foundation for intelligence/i);
      // "A model programme" reads as the idiom for an exemplary one; the programme is an AI model programme.
      expect(copy, f).not.toMatch(/(?<!AI |experimental )model (research )?programme/i);
      expect(copy, f).not.toMatch(/frontier AI lab|the Lab Stays Sharp/i);
    }
    // The ANANTA page opens light: the editorial system has no dark hero.
    expect(readFileSync('src/pages/research/ananta.astro', 'utf8')).not.toMatch(/ed-band-night|tone="night"/);
  });

  it('no longer carries the research-first slogan in the footer, division header, about page, search or manifest', () => {
    const old = /understand intelligence well enough to build it|Research into intelligence|Research into foundational intelligence/;
    for (const f of ['src/components/Footer.astro', 'src/components/division/DivisionHeader.astro', 'src/pages/about.astro', 'src/lib/site-search.ts', 'public/manifest.webmanifest', 'public/llms.txt']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(old);
    }
    expect(readFileSync('src/pages/about.astro', 'utf8')).toMatch(/\{SITE\.description\}/);
  });

  it('opens llms.txt with the direction and the objective caveat, and keeps SAMARTH as the first section', () => {
    const llms = readFileSync('public/llms.txt', 'utf8');
    const headings = llms.split('\n').filter((l) => l.startsWith('## '));
    expect(headings[0]).toMatch(/^## SAMARTH/);
    expect(llms).toMatch(/^> EduRankAI is a research, consulting and education organisation based in India, working towards artificial superintelligence as a long-term scientific objective\. No such system exists today, and EduRankAI does not claim one\./m);
    expect(llms).not.toMatch(/AquinTutor/);
  });
});

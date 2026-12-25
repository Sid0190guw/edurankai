// The homepage leads with EduRankAI's direction (owner, 2026-12-22: "we are working towards artificial
// superintelligence", the first line of the hero says so, "foundation model" is outdated, and nothing
// that is not operational or live is listed). Owner, 2026-12-24: the homepage does not mention SAMARTH
// or the learning platform at all, carries no "no such system exists" disclaimer and no list of things
// to do, and the AI model programme is not named (src/lib/retired-names.test.ts guards the name across
// the repository). Owner, 2026-12-24, later: the three panels go, because research and careers each
// have their own section and the open-positions count appeared twice; HEI is not on the homepage.
// The research copy rules (no achieved-ASI phrasing, record links) are in
// public-announcements.test.ts; this file covers the rest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SITE, NAV_PRIMARY, NAV_GROUPS, navPrimaryFor, navGroupsFor } from '@/lib/site';
import { SITE_PAGES } from '@/lib/site-search';

const raw = readFileSync('src/pages/index.astro', 'utf8');
const template = raw.replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '');
// Comments may record what was taken off and why; the code and the copy may not carry it.
const code = raw.replace(/^\s*\/\/.*$/gm, '');
const firstScreen = template.slice(0, template.indexOf('id="hmRes"'));

// Surfaces that are not open. A link to one of them, on the homepage or in the shared menus, would
// present it as something a visitor can use today.
const NOT_OPEN = ['/aquintutor', '/labs', '/verify', '/bootcamp', '/academy'];
const linksTo = (src: string, href: string) => new RegExp('["\'`]' + href.replace(/\//g, '\\/') + '(?:[/?#"\'`]|$)').test(src);

describe('the homepage', () => {
  it('opens with the direction, as an aim, with no disclaimer and nothing reached', () => {
    expect(firstScreen.length).toBeGreaterThan(500);
    expect(firstScreen).toMatch(/<h1[^>]*>Working towards artificial superintelligence\.<\/h1>/);
    // Owner, 2026-12-24: the "no such system" words go, on this page and everywhere a visitor reads.
    expect(code).not.toMatch(/no such system|exists today|does not claim|none is claimed|not an achievement/i);
    expect(code).not.toMatch(/A long-term objective\./);
    // The opening is EduRankAI's direction, not one programme.
    expect(firstScreen).not.toMatch(/\bEVS\b/);
    for (const href of ['/research', '/careers']) expect(firstScreen).toContain('href="' + href + '"');
  });

  it('says each thing once: no panels repeating the sections, and one open-positions count', () => {
    expect(code).not.toMatch(/hm-panels|ed-panels|ed-panel\b|countFigure|hm-count/);
    expect(template.match(/\{jobsHeading\}/g) || []).toHaveLength(1);
    expect(template.match(/class="ed-label">Research</g) || []).toHaveLength(1);
    expect(template.match(/class="ed-label">Careers</g) || []).toHaveLength(1);
  });

  it('does not carry HEI, which stays in the header', () => {
    expect(code).not.toMatch(/\bHEI\b|heiInstitutions|HeiFramework|href="\/hei/);
    expect(navPrimaryFor('/').map((n) => n.href)).toContain('/hei');
  });

  it('does not mention SAMARTH or the learning platform at all, in copy or code', () => {
    expect(code).not.toMatch(/samarth|AquinTutor/i);
    expect(code).not.toMatch(/consult/i);
    for (const href of NOT_OPEN) expect(linksTo(code, href), href).toBe(false);
    expect(code).not.toMatch(/labs-catalog|LABS\./);
  });

  it('has no list of things to do', () => {
    expect(code).not.toMatch(/What you can do|ACTIONS|Start here/);
  });

  it('has no announcements list and no line explaining its figures, and no page copy calls the records permanent', () => {
    // Owner, 2026-12-24: the announcements section goes entirely, words like "permanent" go, and the
    // sentence under the three panels goes. The announcements stay one click away, in the header.
    // The hashed record text (canonicalRecord) keeps its "Permanent address:" line: it is frozen.
    expect(code).not.toMatch(/publishedAnnouncements|hmNews|hm-news|Dated, permanent/);
    expect(code).not.toMatch(/computed, not illustrated|ed-figcap/);
    // The homepage figure's caption describes the figure, not how the page was made.
    expect(readFileSync('src/components/figures/LearningField.astro', 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '')).not.toMatch(/pre-computed|as you read/);
    expect(navPrimaryFor('/').map((n) => n.href)).toContain('/announcements');
    const read = ['src/pages/index.astro', 'src/lib/site.ts', 'src/lib/site-search.ts', 'src/pages/404.astro', 'src/pages/announcements/index.astro',
      'src/pages/announcements/[slug].astro', 'src/pages/announcements/[slug]/v/[n].astro', 'src/pages/research.astro', 'src/pages/research/models.astro',
      'src/pages/research/evs.astro', 'src/pages/about.astro', 'public/llms.txt'];
    for (const f of read) {
      const copy = readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
      expect(copy, f).not.toMatch(/permanent|cannot change without|do not change silently|every one kept|earlier version kept|every earlier version stays readable|preserved exactly/i);
    }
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

  it('states the terms every applicant gets', () => {
    expect(template).toMatch(/Unpaid, with one exception: the LLM Engineering Internship\./);
    expect(template).toMatch(/no invitation or referral is needed/);
    expect(template).toMatch(/A person reads every application\./);
  });

  it('links the dated model announcement through the publication check', () => {
    expect(raw).toMatch(/announcementById\('ERA-PUB-2026-002'\)/);
    expect(template).toMatch(/First AI model, planned for release by September 2027\./);
    expect(raw).not.toMatch(/ERA-PUB-2026-001|First HEI rankings/);
  });

  it('draws its figures from real structure, with no photograph and no dark tile', () => {
    expect(raw).toMatch(/<LearningField /);
    expect(raw).not.toMatch(/RecordCover|ed-band-night|<img /);
  });

  it('names no company and uses no emoji or arrow character, frontmatter included', () => {
    expect(raw).not.toMatch(/\b(McKinsey|Deloitte|IBM|Accenture|Google|Microsoft|OpenAI|Anthropic|Meta|Amazon|Coursera|Udemy|edX|Infosys|TCS|Wipro|Bain|BCG|Boston Consulting|KPMG|PwC|EY|QS|NIRF)\b/);
    expect(raw).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/u);
    expect(raw).not.toMatch(new RegExp('[' + String.fromCharCode(0x2190) + '-' + String.fromCharCode(0x21ff) + ']'));
  });

  it('the shared header, menu and footer leave SAMARTH out on the homepage only', () => {
    const onHome = navPrimaryFor('/').map((i) => i.href).concat(navGroupsFor('/').flatMap((g) => g.items.map((i) => i.href)));
    expect(onHome.filter((h) => h === '/samarth' || h.startsWith('/samarth/'))).toEqual([]);
    expect(onHome).toContain('/research');
    expect(onHome).toContain('/careers');
    expect(navGroupsFor('/').flatMap((g) => g.items.map((i) => i.label)).join(' ')).not.toMatch(/samarth/i);
    // Every other page keeps the full menus.
    expect(navPrimaryFor('/careers')).toEqual(NAV_PRIMARY);
    expect(navGroupsFor('/research')).toEqual(NAV_GROUPS);
    const nav = readFileSync('src/components/Nav.astro', 'utf8');
    const footer = readFileSync('src/components/Footer.astro', 'utf8');
    expect(nav).toMatch(/navPrimaryFor\(path\)/);
    expect(nav).toMatch(/navGroupsFor\(path\)/);
    expect(nav).not.toMatch(/\{NAV_PRIMARY\.map|\{NAV_GROUPS\.map/);
    expect(footer).toMatch(/navGroupsFor\(Astro\.url\.pathname\)/);
    expect(footer).not.toMatch(/\{NAV_GROUPS\.map/);
    expect(footer).toMatch(/home \? 'Artificial intelligence research, based in India\.'/);
  });
});

describe('the identity every page shares', () => {
  it('leads with the direction, and names only the research and HEI', () => {
    expect(SITE.tagline).toBe('Working towards artificial superintelligence');
    expect(SITE.description).toMatch(/^EduRankAI is an artificial intelligence research organisation based in India, working towards artificial superintelligence\./);
    // It is in the structured data of every page, the homepage included, so it does not name SAMARTH.
    expect(SITE.description).not.toMatch(/samarth|consult|AquinTutor|university|degrees|foundation(al)? model|no such system/i);
    expect(SITE.description).toMatch(/HEI/);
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

  it('puts the places a visitor uses in the header, and the AI model programme under Research', () => {
    expect(NAV_PRIMARY.map((n) => n.label)).toEqual(['SAMARTH', 'HEI', 'Careers', 'Research', 'Announcements', 'About']);
    expect(navPrimaryFor('/').map((n) => n.label)).toEqual(['HEI', 'Careers', 'Research', 'Announcements', 'About']);
    expect(NAV_PRIMARY.find((n) => n.label === 'Careers')?.href).toBe('/careers');
    expect(NAV_GROUPS.find((g) => g.title === 'Research')?.items.some((i) => i.href === '/research/models' && i.label === 'AI model programme')).toBe(true);
  });

  it('no longer calls the research a foundation model programme anywhere a visitor reads it', () => {
    const files = ['src/pages/index.astro', 'src/pages/about.astro', 'src/pages/faq.astro', 'src/pages/research.astro', 'src/pages/research/models.astro', 'src/pages/research/evs.astro', 'src/lib/site.ts', 'src/lib/site-search.ts', 'src/pages/policy/work-culture.astro', 'src/pages/careers/campus-ambassador.astro', 'public/llms.txt', 'public/manifest.webmanifest'];
    for (const f of files) {
      // Comments may record the decision; the words a visitor reads may not use the term.
      const copy = readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
      expect(copy, f).not.toMatch(/foundation(al)?( AI)? models?\b|A new foundation for intelligence/i);
      // "A model programme" reads as the idiom for an exemplary one; the programme is an AI model programme.
      expect(copy, f).not.toMatch(/(?<!AI |experimental )model (research )?programme/i);
      expect(copy, f).not.toMatch(/frontier AI lab|the Lab Stays Sharp/i);
    }
    // The AI model programme page opens light: the editorial system has no dark hero.
    expect(readFileSync('src/pages/research/models.astro', 'utf8')).not.toMatch(/ed-band-night|tone="night"/);
  });

  it('no longer carries the research-first slogan in the footer, division header, about page, search or manifest', () => {
    const old = /understand intelligence well enough to build it|Research into intelligence|Research into foundational intelligence/;
    for (const f of ['src/components/Footer.astro', 'src/components/division/DivisionHeader.astro', 'src/pages/about.astro', 'src/lib/site-search.ts', 'public/manifest.webmanifest', 'public/llms.txt']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(old);
    }
    expect(readFileSync('src/pages/about.astro', 'utf8')).toMatch(/\{SITE\.description\}/);
  });

  it('opens llms.txt with the direction as an objective, with no disclaimer, and keeps SAMARTH as the first section', () => {
    const llms = readFileSync('public/llms.txt', 'utf8');
    const headings = llms.split('\n').filter((l) => l.startsWith('## '));
    expect(headings[0]).toMatch(/^## SAMARTH/);
    expect(llms).toMatch(/^> EduRankAI is a research, consulting and education organisation based in India, working towards artificial superintelligence as a long-term scientific objective\. Its research programme/m);
    expect(llms).not.toMatch(/no such system|does not claim one/i);
    expect(llms).not.toMatch(/AquinTutor/);
  });

  it('carries no "no such system" disclaimer on any page a visitor reads', () => {
    for (const f of ['src/pages/index.astro', 'src/pages/about.astro', 'src/pages/faq.astro', 'src/pages/research.astro', 'src/pages/research/models.astro', 'src/pages/research/evs.astro', 'src/components/Footer.astro', 'src/lib/site.ts', 'src/lib/site-search.ts', 'public/llms.txt']) {
      const copy = readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
      expect(copy, f).not.toMatch(/no such system|none is claimed|does not claim one|an objective, not an achievement/i);
    }
  });
});

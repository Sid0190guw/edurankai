// The homepage says what EduRankAI does (owner, 2026-12-21: "the homepage is still vague, mentioning
// the ANANTA model and all"). What it must keep saying, where, and what it must not lead with.
// The research copy rules (the objective sentence, no achieved-ASI phrasing, record links) are in
// public-announcements.test.ts; this file covers the rest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SITE, NAV_PRIMARY, NAV_GROUPS } from '@/lib/site';

const raw = readFileSync('src/pages/index.astro', 'utf8');
const template = raw.replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '');
const firstScreen = template.slice(0, template.indexOf('id="hmSam"'));

describe('the homepage', () => {
  it('opens with what EduRankAI does, not with a research programme', () => {
    expect(firstScreen.length).toBeGreaterThan(500);
    expect(firstScreen).not.toMatch(/\bANANTA\b|\bEVS\b|superintelligen/i);
    expect(firstScreen).toMatch(/<h1[^>]*>Consulting, education and research\.<\/h1>/);
    expect(firstScreen).toMatch(/SAMARTH, our consulting practice/);
    for (const href of ['/samarth/register', '/careers', '/samarth', '/hei', '/samarth/careers']) expect(firstScreen).toContain('href="' + href + '"');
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
  it('describes EduRankAI concretely', () => {
    expect(SITE.tagline).toBe('Consulting, education and research');
    expect(SITE.description).toMatch(/^EduRankAI is a consulting, education and research organisation based in India\./);
    expect(SITE.description).toMatch(/SAMARTH, its consulting practice/);
    expect(SITE.description).not.toMatch(/superintelligen|university|degrees/i);
  });

  it('puts the places a visitor uses in the header, and ANANTA under Research', () => {
    expect(NAV_PRIMARY.map((n) => n.label)).toEqual(['SAMARTH', 'HEI', 'Careers', 'Research', 'Announcements', 'About']);
    expect(NAV_PRIMARY.find((n) => n.label === 'Careers')?.href).toBe('/careers');
    expect(NAV_GROUPS.find((g) => g.title === 'Research')?.items.some((i) => i.href === '/research/ananta')).toBe(true);
  });

  it('no longer carries the research-first slogan in the footer, division header, about page, search or manifest', () => {
    const old = /understand intelligence well enough to build it|Research into intelligence|Research into foundational intelligence/;
    for (const f of ['src/components/Footer.astro', 'src/components/division/DivisionHeader.astro', 'src/pages/about.astro', 'src/lib/site-search.ts', 'public/manifest.webmanifest', 'public/llms.txt']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(old);
    }
    expect(readFileSync('src/pages/about.astro', 'utf8')).toMatch(/\{SITE\.description\}/);
  });

  it('puts SAMARTH first in llms.txt', () => {
    const llms = readFileSync('public/llms.txt', 'utf8');
    const headings = llms.split('\n').filter((l) => l.startsWith('## '));
    expect(headings[0]).toMatch(/^## SAMARTH/);
    expect(llms).toMatch(/^> EduRankAI is a consulting, education and research organisation based in India\./m);
    expect(llms).toMatch(/No such system exists today, and EduRankAI does not claim one\./);
  });
});

// SAMARTH management consulting: one page per practice SAMARTH hires for, one page for the practice
// as a whole, and the links that make them findable. The copy rules here are the ones every SAMARTH
// text follows, plus the names of consulting firms, which a consulting page is the likeliest to drop.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as catalog from '@/lib/samarth/catalog';
import { SEGMENT_PAGES } from '@/lib/samarth/audiences';
import { CLUSTERS, checkSearchMap } from '@/lib/samarth/search-map';
import { knownSearchMapPaths, samarthPublicPages } from '@/lib/samarth/public-pages';
import { recommendStartingPoint, NEEDS } from '@/lib/samarth/starting-point';
import { isPublicCacheable } from '@/lib/edge-cache';
import { SAMARTH_PRACTICES, PRACTICE_SERVICE, HIRING_STANDARD } from '@/data/samarth-positions';

const textOf = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(textOf).join(' ') : v && typeof v === 'object' ? Object.values(v).map(textOf).join(' ') : '');
const mgmt = catalog.MANAGEMENT_TOPIC_SLUGS.map((s) => catalog.topicBySlug(s)!);
const page = readFileSync('src/pages/samarth/management-consulting.astro', 'utf8');
const copy = textOf([mgmt, catalog.MANAGEMENT_TOPIC_SLUGS.map((s) => catalog.topicProfile(s)), SEGMENT_PAGES.map((s) => s.needs)]) + ' ' + page;

describe('the management consulting pages', () => {
  it('exist, form their own group, and nothing else is in it', () => {
    expect(mgmt.every(Boolean)).toBe(true);
    expect(catalog.topicsInGroup('management').map((t) => t.slug).sort()).toEqual([...catalog.MANAGEMENT_TOPIC_SLUGS].sort());
    expect(catalog.TOPIC_GROUPS[0].id).toBe('management');
    expect(catalog.FUNCTIONAL_PRACTICE_SLUGS.length).toBe(7);
    for (const s of catalog.FUNCTIONAL_PRACTICE_SLUGS) expect(catalog.MANAGEMENT_TOPIC_SLUGS).toContain(s);
  });

  it('each has the substance of a real page, not a keyword stub', () => {
    for (const t of mgmt) {
      expect(t.description.length, t.slug).toBeLessThanOrEqual(160);
      expect(t.lead.length, t.slug).toBeGreaterThan(150);
      expect(t.problems.length, t.slug).toBeGreaterThanOrEqual(4);
      expect(t.scope.length, t.slug).toBeGreaterThanOrEqual(6);
      expect(t.approach.length, t.slug).toBeGreaterThanOrEqual(4);
      expect(t.deliverables.length, t.slug).toBeGreaterThanOrEqual(4);
      expect(t.boundaries.length, t.slug).toBeGreaterThanOrEqual(2);
      expect(t.faq.length, t.slug).toBeGreaterThanOrEqual(2);
      for (const r of t.related) {
        expect(r, t.slug).not.toBe(t.slug);
        expect(catalog.topicBySlug(r), t.slug + ' related ' + r).not.toBeNull();
      }
      const p = catalog.topicProfile(t.slug)!;
      expect(p.group).toBe('management');
      expect(p.prepare.length, t.slug).toBeGreaterThanOrEqual(3);
    }
  });

  it('no two pages share a scope line, a problem or a description', () => {
    const seen = new Map<string, string>();
    for (const t of catalog.TOPICS) {
      for (const line of [t.description, ...t.scope, ...t.problems]) {
        const k = line.toLowerCase();
        expect(seen.get(k), t.slug + ': ' + line).toBeUndefined();
        seen.set(k, t.slug);
      }
    }
  });

  it('says what stays with registered professionals on every page where the law reserves work', () => {
    const reserved = /lawyer|auditor|registered|licensed|accredited|qualified|competent authorit|approved organisation|assurance provider|actuar/i;
    for (const t of mgmt) {
      if (t.slug === 'marketing-consulting' || t.slug === 'public-policy-consulting') continue;
      expect(t.boundaries.join(' '), t.slug).toMatch(reserved);
    }
    expect(page).toMatch(/What stays with licensed professionals/);
  });
});

describe('copy rules', () => {
  it('names no company, consulting firm or platform', () => {
    const names = [/McKinsey/, /Boston Consulting/, /\bBCG\b/, /\bBain\b/, /Deloitte/, /\bPwC\b/, /Pricewaterhouse/, /KPMG/, /Ernst/, /\bEY\b/, /Accenture/, /Big Four/i, /Kearney/, /Roland Berger/, /Oliver Wyman/, /Capgemini/, /Infosys/, /Wipro/, /\bTCS\b/, /Cognizant/, /\bIBM\b/, /Google/, /Microsoft/, /Amazon/, /Oracle/, /Salesforce/, /\bSAP\b/];
    for (const n of names) expect(copy, String(n)).not.toMatch(n);
  });
  it('claims no rank, guarantee, past client or affordability, and states no amount', () => {
    expect(copy).not.toMatch(/\b(we are|SAMARTH is|SAMARTH offers) (the )?(best|leading|top|number one|certified|accredited|licensed)\b/i);
    expect(copy).not.toMatch(/\bguarantee|\baffordable\b|\bcheapest\b|\bour clients include\b|\bwe have delivered\b|\bcase stud/i);
    expect(copy).not.toMatch(/₹|\bINR\b|\bRs\.?\s?\d|\bUSD\b|\$\s?\d|\blakh|\bcrore/i);
  });
  it('has no emoji or arrow characters', () => {
    expect(copy).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(copy).not.toMatch(/[←-⇿]/);
  });
});

describe('the practice page', () => {
  it('states the consultant standard the job adverts state', () => {
    expect(HIRING_STANDARD.associate).toMatch(/Ivy League/);
    expect(HIRING_STANDARD.associate).toMatch(/top 100/);
    expect(HIRING_STANDARD.principal).toMatch(/^10\+ years of consulting experience, including senior roles at a leading global management, strategy or engineering consulting firm, or recognised standing/);
    expect(page).toMatch(/Ivy League university or from a university ranked in the world's top 100/);
    expect(page).toMatch(/at least ten years of consulting experience, including senior roles at a leading global management, strategy or engineering consulting firm, or recognised standing/);
    expect(page).toMatch(/href="\/samarth\/careers"/);
  });
  it('is public, in the sitemap, cached at the edge and on the search map', () => {
    expect(samarthPublicPages().map((p) => p.path)).toContain('/samarth/management-consulting');
    expect(isPublicCacheable('/samarth/management-consulting')).toBe(true);
    expect(CLUSTERS.find((c) => c.id === 'management-consulting')?.primary).toBe('/samarth/management-consulting');
    expect(page).toMatch(/<SamarthShell/);
    expect(page).not.toMatch(/await db|from '@\/lib\/db'/);
  });
});

describe('findability', () => {
  it('gives every practice page its own search intent, with no query shared with another page', () => {
    for (const s of catalog.MANAGEMENT_TOPIC_SLUGS) {
      expect(CLUSTERS.filter((c) => c.primary === '/samarth/services/' + s).length, s).toBe(1);
    }
    expect(checkSearchMap(knownSearchMapPaths())).toEqual([]);
  });
  it('links every hiring practice to the page that says what it does for clients', () => {
    for (const p of SAMARTH_PRACTICES) {
      const slug = PRACTICE_SERVICE[p.key];
      expect(slug, p.key).toBeTruthy();
      expect(catalog.topicBySlug(slug), p.key + ' ' + slug).not.toBeNull();
    }
    expect(Object.keys(PRACTICE_SERVICE).sort()).toEqual(SAMARTH_PRACTICES.map((p) => p.key).sort());
    for (const s of catalog.MANAGEMENT_TOPIC_SLUGS) expect(Object.values(PRACTICE_SERVICE), s).toContain(s);
  });
  it('offers management consulting on every client pathway', () => {
    for (const s of SEGMENT_PAGES) {
      expect(s.needs.some((n) => catalog.MANAGEMENT_TOPIC_SLUGS.includes(n.topic)), s.id).toBe(true);
    }
  });
  it('lets the starting-point tool recommend it, smallest first', () => {
    expect(NEEDS.some((n) => n.value === 'business')).toBe(true);
    const one = recommendStartingPoint({ segment: 'small-businesses', need: 'business', scale: 'one_question' });
    expect(one.package?.code).toBe('general');
    const more = recommendStartingPoint({ segment: 'growing-companies', need: 'business', scale: 'several_systems' });
    expect(more.path.model).toBe('fixed_scope');
    expect(more.package).toBeNull();
    expect(more.topics).toContain('strategy-consulting');
    expect(recommendStartingPoint({ segment: 'government', need: 'business', scale: 'organisation' }).path.model).toBe('procurement');
  });
  it('describes SAMARTH as a management and technology consultancy', () => {
    expect(catalog.SAMARTH.description).toMatch(/management consulting, technology consulting/);
    const llms = readFileSync('public/llms.txt', 'utf8');
    for (const s of catalog.MANAGEMENT_TOPIC_SLUGS) expect(llms, s).toContain('/samarth/services/' + s + ')');
    expect(llms).toContain('/samarth/management-consulting)');
  });
});

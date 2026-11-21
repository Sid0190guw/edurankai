import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));

import * as catalog from '@/lib/samarth/catalog';
import { SEGMENTS, SEGMENT_PAGES, segmentForCategory } from '@/lib/samarth/audiences';
import { INDUSTRY_GUIDES } from '@/lib/samarth/industries';
import { ANSWER_GROUPS, ALL_ANSWERS } from '@/lib/samarth/answers';
import { INSIGHT_DRAFTS } from '@/lib/samarth/insight-drafts';
import { recommendStartingPoint, NEEDS, SCALES, BUDGETS, SEGMENT_CHOICES } from '@/lib/samarth/starting-point';
import { assessEligibility, packageByCode, TURNOVER_BANDS, NEED_TYPES } from '@/lib/samarth/pricing';
import { APPLICANT_CATEGORIES } from '@/lib/samarth/categories';
import { CLUSTERS, checkSearchMap, segmentForPath, clusterForQuery, isBrandQuery } from '@/lib/samarth/search-map';
import { knownSearchMapPaths, samarthPublicPages } from '@/lib/samarth/public-pages';
import { classifyReferrer, discoverySourceValue, discoveryLabel } from '@/lib/samarth/referrers';
import { parseSearchCsv, rollupSearch, landingReport, conversionReport, geoSummary, geoProblems } from '@/lib/samarth/discovery';
import { articleProblems, publishProblems, reviewProblems, parseSources, slugify } from '@/lib/samarth/insights';
import { indexNowBody, INDEXNOW_KEY } from '@/lib/samarth/indexnow';
import { SAMARTH_TABLES, SAMARTH_DDL } from '@/lib/samarth/schema';

const textOf = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(textOf).join(' ') : v && typeof v === 'object' ? Object.values(v).map(textOf).join(' ') : '');

describe('copy rules on every new SAMARTH text', () => {
  const copy = textOf([catalog.TOPICS, catalog.TOPIC_PROFILES, catalog.ENGAGEMENT_OPTIONS, catalog.TOPIC_GROUPS, SEGMENTS, INDUSTRY_GUIDES, ANSWER_GROUPS, INSIGHT_DRAFTS, NEEDS, SCALES, BUDGETS, SEGMENT_CHOICES]);
  it('has no emoji or arrow characters', () => {
    expect(copy).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(copy).not.toMatch(/[←-⇿]/);
  });
  it('names no company, platform or competitor', () => {
    for (const name of ['Google', 'Microsoft', 'Amazon', 'AWS', 'Azure', 'OpenAI', 'ChatGPT', 'Anthropic', 'Claude', 'Perplexity', 'Gemini', 'Copilot', 'Meta', 'Razorpay', 'Vercel', 'Nvidia', 'NVIDIA', 'Accenture', 'Deloitte', 'Infosys', 'TCS', 'McKinsey', 'Shopify', 'Salesforce', 'SAP ', 'Oracle']) {
      expect(copy.includes(name), name).toBe(false);
    }
  });
  it('claims no client, case study, certification or affordability', () => {
    expect(copy).not.toMatch(/\bour clients include\b|\bwe have delivered\b|\bcase studies show\b/i);
    expect(copy).not.toMatch(/\b(we are|SAMARTH is) (certified|accredited|licensed|the leading|the best)\b/i);
    expect(copy).not.toMatch(/\baffordable\b|\bcheapest\b|\blowest price\b|\bguaranteed? (ranking|results?)\b/i);
  });
  it('states no amount except through the published package table', () => {
    for (const s of SEGMENTS) expect(textOf(s.commercial), s.id).not.toMatch(/(Rs|INR|₹|USD|\$)\s?\d/);
    expect(textOf(catalog.TOPIC_PROFILES)).not.toMatch(/(Rs|INR|₹|USD|\$)\s?\d/);
  });
});

describe('capabilities for every size of client', () => {
  it('profiles every capability, with valid segments and engagement options', () => {
    const segIds = new Set(SEGMENTS.map((s) => s.id));
    const engIds = new Set(catalog.ENGAGEMENT_OPTIONS.map((e) => e.id));
    for (const t of catalog.TOPICS) {
      const p = catalog.topicProfile(t.slug);
      expect(p, t.slug).not.toBeNull();
      expect(p!.audiences.length, t.slug).toBeGreaterThan(0);
      for (const a of p!.audiences) expect(segIds.has(a), t.slug + ' ' + a).toBe(true);
      for (const e of p!.engagement) expect(engIds.has(e), t.slug + ' ' + e).toBe(true);
      expect(p!.prepare.length, t.slug).toBeGreaterThanOrEqual(3);
      expect(t.description.length, t.slug).toBeLessThanOrEqual(160);
    }
  });
  it('covers small clients, not only large ones', () => {
    for (const slug of ['websites', 'web-and-mobile-applications', 'mvp-development', 'business-process-automation']) {
      expect(catalog.topicBySlug(slug), slug).not.toBeNull();
      const aud = catalog.topicProfile(slug)!.audiences;
      expect(aud.some((a) => a === 'small-businesses' || a === 'individuals' || a === 'startups'), slug).toBe(true);
    }
  });
  it('gives every pathway page substance and real links', () => {
    expect(SEGMENT_PAGES.length).toBe(7);
    for (const s of SEGMENT_PAGES) {
      expect(s.description.length, s.id).toBeLessThanOrEqual(160);
      expect(s.needs.length, s.id).toBeGreaterThanOrEqual(4);
      expect(s.startingPoints.length, s.id).toBeGreaterThanOrEqual(3);
      expect(s.faq.length, s.id).toBeGreaterThanOrEqual(2);
      for (const n of s.needs) expect(catalog.topicBySlug(n.topic), s.id + ' ' + n.topic).not.toBeNull();
      for (const c of s.packages) expect(packageByCode(c), s.id + ' ' + c).not.toBeNull();
      expect(APPLICANT_CATEGORIES.some((c) => c.value === s.category)).toBe(true);
    }
    expect(segmentForCategory('individual')).toBe('individuals');
    expect(segmentForCategory('public_sector')).toBe('government');
  });
  it('links every industry to real capabilities', () => {
    expect(INDUSTRY_GUIDES.length).toBe(17);
    for (const g of INDUSTRY_GUIDES) for (const t of g.topics) expect(catalog.topicBySlug(t), g.id + ' ' + t).not.toBeNull();
  });
  it('answers link only to pages that exist', () => {
    const known = knownSearchMapPaths();
    for (const a of ALL_ANSWERS) for (const l of a.links) expect(known.has(l.href.split('#')[0]), a.id + ' ' + l.href).toBe(true);
  });
});

describe('every public page in the list has a route', () => {
  it('maps each path to a page file', () => {
    for (const p of samarthPublicPages()) {
      const file = /^\/samarth\/services\/[a-z0-9-]+$/.test(p.path) ? 'src/pages/samarth/services/[slug].astro'
        : /^\/samarth\/for\/[a-z-]+$/.test(p.path) ? 'src/pages/samarth/for/[segment].astro'
        : existsSync('src/pages' + p.path + '.astro') ? 'src/pages' + p.path + '.astro' : 'src/pages' + p.path + '/index.astro';
      expect(existsSync(file), p.path).toBe(true);
    }
  });
});

describe('search architecture', () => {
  it('is healthy: every page exists and no phrasing points at two pages', () => {
    expect(checkSearchMap(knownSearchMapPaths())).toEqual([]);
  });
  it('gives every client pathway its own primary page', () => {
    for (const s of SEGMENT_PAGES) expect(CLUSTERS.some((c) => c.primary === s.href), s.id).toBe(true);
  });
  it('detects cannibalisation', () => {
    const bad = [
      { id: 'a', name: 'A', intent: 'commercial' as const, segment: 'all' as const, primary: '/samarth', supporting: [], queries: ['same words here'] },
      { id: 'b', name: 'B', intent: 'commercial' as const, segment: 'all' as const, primary: '/samarth/for', supporting: [], queries: ['Same words here'] },
    ];
    expect(checkSearchMap(new Set(['/samarth', '/samarth/for']), bad).map((i) => i.kind)).toContain('duplicate_query');
  });
  it('assigns landing pages and queries to segments', () => {
    expect(segmentForPath('/samarth/for/startups')).toBe('startups');
    expect(segmentForPath('/samarth/services/websites')).toBe('small-businesses');
    expect(clusterForQuery('website development for small companies')?.id).toBe('websites');
    expect(isBrandQuery('samarth consulting')).toBe(true);
    expect(isBrandQuery('mvp development')).toBe(false);
  });
});

describe('starting point: smallest sufficient, never the most expensive by default', () => {
  const all = () => {
    const out: { seg: string; need: string; scale: string; budget: string; turnover: string; r: ReturnType<typeof recommendStartingPoint> }[] = [];
    for (const s of SEGMENT_CHOICES) for (const n of NEEDS) for (const sc of SCALES) for (const b of BUDGETS) for (const t of ['not_disclosed', 'upto_2cr', 'upto_usd1b']) {
      out.push({ seg: s.value, need: n.value, scale: sc.value, budget: b.value, turnover: t, r: recommendStartingPoint({ segment: s.value, need: n.value, scale: sc.value, budget: b.value, turnover: t }) });
    }
    return out;
  };
  const results = all();
  it('always starts with a registered consultation with a person', () => {
    for (const x of results) expect(x.r.firstStep.title).toMatch(/consultation/i);
  });
  it('recommends the large enterprise package only for an organisation-wide enterprise assessment', () => {
    for (const x of results) {
      if (x.r.package?.code === 'large') {
        expect([x.seg, x.need, x.scale]).toEqual(['enterprises', 'assessment', 'organisation']);
        expect(x.budget).not.toBe('small_fixed');
      }
    }
  });
  it('never sells something to be built as a consultancy package', () => {
    for (const x of results) {
      if (['website', 'app', 'mvp', 'automation', 'ai', 'data', 'modernise', 'security', 'industrial'].includes(x.need) && x.scale !== 'one_question' && x.seg !== 'government') {
        expect(x.r.package, x.seg + ' ' + x.need).toBeNull();
        expect(['fixed_scope', 'phased', 'programme']).toContain(x.r.path.model);
      }
    }
  });
  it('sends government to the procurement route and ventures to SAMARTH X with no fee', () => {
    expect(recommendStartingPoint({ segment: 'government', need: 'website', scale: 'one_deliverable' }).path.model).toBe('procurement');
    const v = recommendStartingPoint({ segment: 'startups', need: 'venture', scale: 'one_deliverable' });
    expect(v.path.model).toBe('no_fee');
    expect(v.package).toBeNull();
  });
  it('lets a small budget narrow the recommendation and never widen it', () => {
    const small = recommendStartingPoint({ segment: 'small-businesses', need: 'app', scale: 'organisation', budget: 'small_fixed' });
    expect(small.path.model).toBe('fixed_scope');
  });
  it('gives a single question the focused consultation', () => {
    const r = recommendStartingPoint({ segment: 'individuals', need: 'advice', scale: 'one_question' });
    expect(r.package?.code).toBe('general');
    expect(r.registerCategory).toBe('individual');
  });
});

describe('package suggestions pick the smallest sufficient package', () => {
  const r = (category: string, turnover: string, need: string) => assessEligibility({ category, turnover, need });
  it('treats a person asking in their own name as a person, not a startup', () => {
    expect(r('individual', 'not_disclosed', 'general').recommended).toBe('general');
    expect(r('individual', 'not_disclosed', 'assessment').recommended).toBe('general');
    expect(r('individual', 'not_disclosed', 'venture').recommended).toBe('startup_venture');
  });
  it('gives a startup with one question the focused consultation', () => {
    expect(r('startup', 'pre_revenue', 'general').recommended).toBe('general');
  });
  it('keeps enterprises on the per-project package unless the need is organisation-wide', () => {
    expect(r('enterprise', 'upto_usd1b', 'assessment').recommended).toBe('medium');
    expect(r('enterprise', 'not_disclosed', 'project').recommended).toBe('medium');
    expect(r('enterprise', 'upto_usd1b', 'enterprise_wide').recommended).toBe('large');
  });
  it('recommends the large package only for an organisation-wide need', () => {
    for (const c of APPLICANT_CATEGORIES) for (const b of TURNOVER_BANDS) for (const n of NEED_TYPES) {
      const res = r(c.value, b.value, n.value);
      if (res.recommended === 'large') expect(n.value, c.value + '/' + b.value).toBe('enterprise_wide');
    }
  });
  it('gives a startup at any stage the startup-specific package for venture work', () => {
    for (const b of ['pre_revenue', 'upto_2cr', 'above_2cr', 'not_disclosed']) expect(r('startup', b, 'venture').recommended, b).toBe('startup_venture');
  });
});

describe('where visits come from', () => {
  it('separates AI answer engines from search engines', () => {
    expect(classifyReferrer('https://chatgpt.com/').channel).toBe('ai');
    expect(classifyReferrer('https://www.perplexity.ai/search?q=x').channel).toBe('ai');
    expect(classifyReferrer('https://gemini.google.com/app').channel).toBe('ai');
    expect(classifyReferrer('https://www.google.co.in/').channel).toBe('search');
    expect(classifyReferrer('https://www.bing.com/').channel).toBe('search');
    expect(classifyReferrer('utm:chatgpt.com').channel).toBe('ai');
    expect(classifyReferrer('https://www.linkedin.com/feed').channel).toBe('social');
    expect(classifyReferrer('https://www.edurankai.in/about').channel).toBe('internal');
    expect(classifyReferrer('').channel).toBe('direct');
    expect(classifyReferrer('https://some-blog.example/post').channel).toBe('referral');
  });
  it('records only a known discovery answer', () => {
    expect(discoverySourceValue('ai')).toBe('web:ai');
    expect(discoverySourceValue('<script>')).toBe('web');
    expect(discoveryLabel('web:search')).toMatch(/search engine/);
  });
  it('builds the landing report by channel and segment', () => {
    const rep = landingReport([
      { page: '/samarth/for/startups', referrer: 'https://www.google.com/', device: 'mobile', country: 'India', n: 3 },
      { page: '/samarth/for/startups/', referrer: 'https://chatgpt.com/', device: 'desktop', country: 'Kenya', n: 2 },
      { page: '/samarth', referrer: '', device: 'mobile', country: 'India', n: 1 },
    ], 28);
    expect(rep.total).toBe(6);
    expect(rep.byChannel.find((c) => c.key === 'ai')?.n).toBe(2);
    const st = rep.segmentChannels.find((s) => s.segment === 'startups')!;
    expect([st.total, st.search, st.ai]).toEqual([5, 3, 2]);
  });
  it('builds conversions by segment and by stated source', () => {
    const rep = conversionReport([
      { category: 'startup', source: 'web:ai', registered: 4, paid: 2, booked: 1, assigned: 1, completed: 0 },
      { category: 'individual', source: 'web', registered: 1, paid: 0, booked: 0, assigned: 0, completed: 0 },
    ], 28);
    expect(rep.totals.registered).toBe(5);
    expect(rep.bySegment.find((s) => s.segment === 'startups')?.paid).toBe(2);
    expect(rep.bySource.find((s) => s.source === 'web:ai')?.registered).toBe(4);
  });
});

describe('imported search data', () => {
  it('reads a Search Console query export', () => {
    const csv = 'Top queries,Clicks,Impressions,CTR,Position\nsamarth edurankai,10,40,25%,1.2\n"website development for small companies",1,300,0.33%,18.5\nmvp development,0,90,0%,32';
    const p = parseSearchCsv(csv);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.kind).toBe('queries');
    expect(p.rows[1]).toEqual({ key: 'website development for small companies', clicks: 1, impressions: 300, ctr: 0.0033, position: 18.5 });
    const roll = rollupSearch('queries', p.rows);
    expect(roll.brand.clicks).toBe(10);
    expect(roll.nonBrand.impressions).toBe(390);
    expect(roll.opportunities.map((o) => o.key)).toContain('website development for small companies');
  });
  it('reads a pages export and refuses one without the needed columns', () => {
    const p = parseSearchCsv('Top pages;Clicks;Impressions\nhttps://edurankai.in/samarth/for/startups;3;100');
    expect(p.ok && p.kind).toBe('pages');
    if (p.ok) expect(rollupSearch('pages', p.rows).bySegment[0].segment).toBe('startups');
    expect(parseSearchCsv('a,b\n1,2').ok).toBe(false);
  });
});

describe('AI visibility checks', () => {
  it('requires the question, platform and outcome', () => {
    expect(geoProblems({ checkedOn: '2026-11-21', platform: '', query: 'x', segment: '', accuracy: 'bogus', cited: true, citedUrl: '', othersNamed: '', notes: '' }).length).toBeGreaterThanOrEqual(3);
  });
  it('summarises a sample without claiming more', () => {
    const s = geoSummary([
      { id: '1', checkedOn: '2026-11-01', platform: 'P1', query: 'q', segment: 'startups', mentioned: true, cited: true, citedUrl: 'https://edurankai.in/samarth/for/startups', accuracy: 'accurate', othersNamed: '', notes: '', recordedName: 'x' },
      { id: '2', checkedOn: '2026-11-01', platform: 'P2', query: 'q', segment: 'startups', mentioned: false, cited: false, citedUrl: '', accuracy: 'not_mentioned', othersNamed: '', notes: '', recordedName: 'x' },
    ]);
    expect(s.checks).toBe(2);
    expect(s.mentionedShare).toBe(0.5);
    expect(s.citedPages[0].key).toBe('/samarth/for/startups');
  });
});

describe('editorial rules', () => {
  it('cannot publish without a recorded review', () => {
    const base = { status: 'reviewed' as const, reviewedAt: null, reviewerName: '', body: 'x'.repeat(800), summary: 's', title: 'A title here' };
    expect(publishProblems(base).join(' ')).toMatch(/no recorded review/);
    expect(publishProblems({ ...base, status: 'draft' }).join(' ')).toMatch(/Only a reviewed article/);
    expect(publishProblems({ ...base, reviewedAt: '2026-11-21T00:00:00Z', reviewerName: 'A Reviewer' })).toEqual([]);
  });
  it('requires all three review confirmations', () => {
    expect(reviewProblems({ reviewerName: 'A', reviewerRole: '', factsChecked: true, sourcesChecked: true, noUnsupportedClaims: false, note: '' }).length).toBeGreaterThan(0);
    expect(reviewProblems({ reviewerName: 'A Reviewer', reviewerRole: '', factsChecked: true, sourcesChecked: true, noUnsupportedClaims: true, note: '' })).toEqual([]);
  });
  it('validates slugs and sources', () => {
    expect(slugify('How to Estimate: Cost!')).toBe('how-to-estimate-cost');
    expect(parseSources('A report | https://example.org/r\nhttps://example.org/x')).toEqual([{ label: 'A report', url: 'https://example.org/r' }, { label: 'https://example.org/x', url: 'https://example.org/x' }]);
    const ok = { slug: 'a-guide', title: 'A useful guide title', summary: '', body: '', kind: 'guide', audience: '', searchIntent: '', relatedTopics: [], sources: [], authorName: '', authorRole: '' };
    expect(articleProblems(ok)).toEqual([]);
    expect(articleProblems({ ...ok, slug: 'Bad Slug' }).length).toBeGreaterThan(0);
  });
  it('ships starter drafts that are substantial and link real capabilities', () => {
    expect(INSIGHT_DRAFTS.length).toBeGreaterThanOrEqual(5);
    for (const d of INSIGHT_DRAFTS) {
      expect(d.body.length, d.slug).toBeGreaterThan(1200);
      expect(d.summary.length, d.slug).toBeLessThanOrEqual(300);
      for (const t of d.relatedTopics) expect(catalog.topicBySlug(t), d.slug + ' ' + t).not.toBeNull();
    }
  });
});

describe('IndexNow and schema', () => {
  it('builds a same-host submission with the key file location', () => {
    const b = indexNowBody('https://edurankai.in/', ['/samarth', '/samarth/for', 'https://elsewhere.example/x', '/samarth']);
    expect(b.host).toBe('edurankai.in');
    expect(b.keyLocation).toBe('https://edurankai.in/' + INDEXNOW_KEY + '.txt');
    expect(b.urlList).toEqual(['https://edurankai.in/samarth', 'https://edurankai.in/samarth/for']);
    expect(existsSync('public/' + INDEXNOW_KEY + '.txt')).toBe(true);
  });
  it('creates the three discovery tables with the rest of SAMARTH', () => {
    for (const t of ['samarth_articles', 'samarth_geo_checks', 'samarth_search_imports']) {
      expect(SAMARTH_TABLES as readonly string[]).toContain(t);
      expect(SAMARTH_DDL).toContain('CREATE TABLE IF NOT EXISTS ' + t);
    }
  });
});

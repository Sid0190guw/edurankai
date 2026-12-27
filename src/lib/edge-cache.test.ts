import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { isPublicCacheable, ANON_EDGE_CACHE_CONTROL } from '@/lib/edge-cache';
import { setSignedInHint, readSignedInHint, clearSignedInHint, clearSessionCookie, SIGNED_IN_HINT_COOKIE } from '@/lib/auth/cookie';
import { geoFromHeaders } from '@/lib/request-geo';

describe('the CDN can store public pages', () => {
  const mw = readFileSync('src/middleware.ts', 'utf8');
  it('never sends Vary: Cookie, which the CDN refuses to store', () => {
    expect(mw).not.toMatch(/headers\.set\(\s*['"]Vary['"]\s*,\s*['"][^'"]*Cookie/i);
    expect(mw).toContain('ANON_EDGE_CACHE_CONTROL');
    expect(ANON_EDGE_CACHE_CONTROL).toMatch(/s-maxage=\d+/);
    expect(ANON_EDGE_CACHE_CONTROL).not.toMatch(/private|no-store|no-cache/);
  });
  it('caches the public pages', () => {
    for (const p of ['/', '/about', '/careers', '/samarth', '/samarth/questions', '/samarth/services/data-engineering', '/samarth/for/startups', '/policy/privacy', '/ecosystem/sancharan', '/careers/llm-engineering-intern', '/products/meet', '/announcements', '/announcements/hei-inaugural-rankings-july-2027', '/image-credits',
      '/research/models', '/research/evs', '/announcements/first-ai-model-september-2027/record-v4.txt',
      '/announcements/first-ai-model-september-2027/record.json', '/announcements/first-ai-model-september-2027/cite.bib',
      '/announcements/first-ai-model-september-2027/v/1', '/hei', '/hei/v1', '/hei/story/a-published-story', '/ecosystem/hei']) {
      expect(isPublicCacheable(p), p).toBe(true);
    }
  });
  it('never caches a page that renders differently for a signed-in visitor', () => {
    // With no Vary on the cookie, a cached page is what EVERY visitor gets, signed in or not.
    for (const p of ['/resume', '/products/akasha-q', '/products/visvambhara', '/careers/fee-waiver', '/careers/hr-support', '/careers/campus-ambassador', '/careers/membership']) {
      expect(isPublicCacheable(p), p).toBe(false);
    }
  });
  it('never caches private, gated or form pages', () => {
    for (const p of ['', '/portal', '/admin', '/apply', '/products/visvambhara/access', '/samarth/register', '/samarth/start', '/samarth/insights', '/verify/ABC123', '/api/track',
      '/announcements/x/record-v0.txt', '/announcements/x/record.txt', '/announcements/x/v/0', '/announcements/x/v/1/extra', '/search',
      '/hei/register', '/hei/login', '/hei/claim', '/hei/portal', '/hei/portal/token', '/hei/story/x/edit']) {
      expect(isPublicCacheable(p), p).toBe(false);
    }
  });
  it('a cached page that answers 503 marks it degraded, so the middleware keeps it out of the CDN', () => {
    // The middleware overwrites Cache-Control on every cacheable path; only x-era-degraded stops it.
    const story = readFileSync('src/pages/hei/story/[slug].astro', 'utf8');
    expect(story).toMatch(/status: 503, headers: \{[^}]*'x-era-degraded': '1'/);
  });
  it('every cached page reads no signed-in user to decide what to show', () => {
    // Every file named here must exist: a path that no longer matches a page used to be skipped
    // silently, which is how /careers (src/pages/careers.astro) went unchecked.
    const pages: Record<string, string> = {
      '/': 'src/pages/index.astro', '/about': 'src/pages/about.astro', '/careers': 'src/pages/careers.astro',
      '/careers/x': 'src/pages/careers/[slug].astro', '/careers/opportunities': 'src/pages/careers/opportunities.astro',
      '/careers/departments': 'src/pages/careers/departments.astro',
      '/samarth': 'src/pages/samarth/index.astro',
      '/announcements': 'src/pages/announcements/index.astro', '/announcements/x': 'src/pages/announcements/[slug].astro',
      '/announcements/x/v/2': 'src/pages/announcements/[slug]/v/[n].astro', '/announcements/x/record.json': 'src/pages/announcements/[slug]/[file].ts',
      '/research/models': 'src/pages/research/models.astro', '/research/evs': 'src/pages/research/evs.astro',
      '/image-credits': 'src/pages/image-credits.astro',
      '/hei': 'src/pages/hei.astro', '/hei/v1': 'src/pages/hei/v1.astro', '/hei/story/x': 'src/pages/hei/story/[slug].astro',
      '/ecosystem/hei': 'src/pages/ecosystem/hei.astro',
    };
    for (const [path, file] of Object.entries(pages)) {
      const src = readFileSync(file, 'utf8');
      expect(isPublicCacheable(path), path).toBe(true);
      expect(src, file).not.toMatch(/Astro\.locals\.(user|session)/);
    }
  });
});

function fakeCookies() {
  const jar = new Map<string, { value: string; opts: any }>();
  return {
    jar,
    set(name: string, value: string, opts: any) { jar.set(name, { value, opts }); },
    get(name: string) { const c = jar.get(name); return c && c.value !== '' ? { value: c.value } : undefined; },
  } as any;
}

describe('the signed-in hint', () => {
  it('is readable by the page, carries no identity, and expires with the session', () => {
    const c = fakeCookies();
    const exp = new Date(Date.now() + 86400000);
    setSignedInHint(c, 's', exp);
    const set = c.jar.get(SIGNED_IN_HINT_COOKIE);
    expect(set.value).toBe('s');
    expect(set.opts.httpOnly).toBe(false);
    expect(set.opts.expires).toBe(exp);
    expect(readSignedInHint(c)).toBe('s');
  });
  it('is cleared on sign-out with the session', () => {
    const c = fakeCookies();
    setSignedInHint(c, 'a', new Date(Date.now() + 1000));
    clearSessionCookie(c);
    expect(readSignedInHint(c)).toBeNull();
    expect(c.jar.get(SIGNED_IN_HINT_COOKIE).opts.maxAge).toBe(0);
  });
  it('ignores any value it did not write', () => {
    const c = fakeCookies();
    c.set(SIGNED_IN_HINT_COOKIE, 'admin', {});
    expect(readSignedInHint(c)).toBeNull();
    clearSignedInHint(c);
    expect(readSignedInHint(c)).toBeNull();
  });
  it('the header swaps the sign-in links from it', () => {
    const nav = readFileSync('src/components/Nav.astro', 'utf8');
    const foot = readFileSync('src/components/Footer.astro', 'utf8');
    expect(nav).toContain('era_in=(a|s)');
    expect((nav.match(/data-era-signin/g) || []).length).toBeGreaterThanOrEqual(3);
    expect(foot).toContain('data-era-signin');
    expect(foot).toContain('data-era-signup');
  });
  it('a signed-out page view does not call the notifications endpoint', () => {
    const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
    const guard = layout.indexOf('era_in=(a|s)');
    const poll = layout.indexOf("fetch('/api/portal/notifications-recent'");
    expect(guard).toBeGreaterThan(0);
    expect(poll).toBeGreaterThan(guard);
  });
});

describe('visitor location comes from the edge, not an outside lookup', () => {
  it('reads country, region, city and coordinates from the request headers', () => {
    const g = geoFromHeaders(new Headers({
      'x-vercel-ip-country': 'IN', 'x-vercel-ip-country-region': 'KA', 'x-vercel-ip-city': 'Bengaluru%20Urban',
      'x-vercel-ip-latitude': '12.97', 'x-vercel-ip-longitude': '77.59',
    }));
    expect(g).toEqual({ country: 'India', region: 'KA', city: 'Bengaluru Urban', lat: 12.97, lon: 77.59 });
  });
  it('gives nulls when the headers are absent or malformed', () => {
    expect(geoFromHeaders(new Headers())).toEqual({ country: null, region: null, city: null, lat: null, lon: null });
    const g = geoFromHeaders(new Headers({ 'x-vercel-ip-country': 'India', 'x-vercel-ip-latitude': '999', 'x-vercel-ip-city': '%E0%A4' }));
    expect(g.country).toBeNull();
    expect(g.lat).toBeNull();
    expect(g.city).toBe('%E0%A4');
  });
  it('the tracking endpoint sends nothing to an outside service', () => {
    const src = readFileSync('src/pages/api/track.ts', 'utf8');
    expect(src).not.toMatch(/fetch\(/);
    expect(src).toContain('geoFromHeaders(request.headers)');
  });
});

// EVERY PUBLIC, INDEXABLE SAMARTH PAGE, in one list. Read by the sitemap, by the search-map health
// check on /admin/samarth/discovery, by IndexNow submissions and by the tests, so a page added here
// is added everywhere and a page that is not here is not claimed anywhere. PURE.
//
// Private pages (/samarth/r/*, partner and SAMARTH X status pages) are never listed: they are
// noindex and disallowed in robots.txt. /samarth/start is listed bare; with answers in its address
// it is noindex. /samarth/insights and its articles are added by the sitemap only when an article
// has been published, so an empty listing page is never submitted.

import { TOPICS } from '@/lib/samarth/catalog';
import { SEGMENT_PAGES } from '@/lib/samarth/audiences';

export interface PublicPage { path: string; changefreq: 'daily' | 'weekly' | 'monthly'; priority: string }

export const SAMARTH_STATIC_PAGES: readonly PublicPage[] = [
  { path: '/samarth', changefreq: 'weekly', priority: '0.9' },
  { path: '/samarth/for', changefreq: 'monthly', priority: '0.85' },
  { path: '/samarth/start', changefreq: 'monthly', priority: '0.8' },
  { path: '/samarth/consultation', changefreq: 'weekly', priority: '0.85' },
  { path: '/samarth/services', changefreq: 'monthly', priority: '0.8' },
  { path: '/samarth/management-consulting', changefreq: 'monthly', priority: '0.85' },
  { path: '/samarth/industries', changefreq: 'monthly', priority: '0.75' },
  { path: '/samarth/industry', changefreq: 'monthly', priority: '0.75' },
  { path: '/samarth/government', changefreq: 'monthly', priority: '0.8' },
  { path: '/samarth/engineering', changefreq: 'monthly', priority: '0.75' },
  { path: '/samarth/consultancy', changefreq: 'monthly', priority: '0.8' },
  { path: '/samarth/questions', changefreq: 'monthly', priority: '0.8' },
  { path: '/samarth/international', changefreq: 'monthly', priority: '0.7' },
  { path: '/samarth/partners', changefreq: 'monthly', priority: '0.6' },
  { path: '/samarth/careers', changefreq: 'weekly', priority: '0.7' },
  { path: '/samarth/x', changefreq: 'monthly', priority: '0.75' },
  { path: '/samarth/x/apply', changefreq: 'monthly', priority: '0.5' },
  { path: '/samarth/events', changefreq: 'weekly', priority: '0.6' },
  { path: '/samarth/register', changefreq: 'monthly', priority: '0.7' },
];

export function samarthPublicPages(): PublicPage[] {
  return [
    ...SAMARTH_STATIC_PAGES,
    ...SEGMENT_PAGES.map((s) => ({ path: s.href, changefreq: 'monthly' as const, priority: '0.8' })),
    ...TOPICS.map((t) => ({ path: '/samarth/services/' + t.slug, changefreq: 'monthly' as const, priority: '0.75' })),
  ];
}

/** Every path the search map may point at: SAMARTH pages, the insights listing, and site pages it links. */
export function knownSearchMapPaths(): Set<string> {
  return new Set([...samarthPublicPages().map((p) => p.path), '/samarth/insights', '/about', '/ecosystem', '/contact', '/faq']);
}

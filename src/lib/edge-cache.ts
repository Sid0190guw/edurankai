// Which public pages the CDN may cache for SIGNED-OUT visitors, and how.
//
// THE CDN CACHE KEY DOES NOT INCLUDE COOKIES. It is method + URL + host + deployment, and the only
// way to make it look at a request header is `Vary`. This file used to rely on `Vary: Cookie` to keep
// signed-out and signed-in visitors apart, and since the CDN change of 2026-09-30 a response whose
// `Vary` names `Cookie` is no longer stored at all (x-vercel-cache: MISS, reason
// vary_key_denied:cookie). So from that day every public page was rendered by the function and read
// the database on every single request, crawlers included, which is what the invocation, duration,
// 5xx and timeout spikes in Observability were.
//
// Without `Vary: Cookie` the CDN hands the SAME cached bytes to everybody who asks for the URL,
// signed in or not. That is only correct for a page whose HTML does not depend on who is asking.
// So the rule for this list is strict: a page belongs here only if it renders identically for every
// visitor. A page that reads Astro.locals.user to change what it shows (a prefilled form, an access
// state, a "go to my portal" button) must NOT be here, or a signed-in visitor gets the signed-out
// page from the cache. The shared header and footer are the one exception, and they are handled on
// the client from the `era_in` hint cookie (src/lib/auth/cookie.ts, src/components/Nav.astro).
//
// Signed-in responses can never be stored: they carry a Set-Cookie (the sliding session refresh)
// and no s-maxage, and the CDN refuses both. So a personal page cannot leak into this cache.

export const ANON_EDGE_CACHE_CONTROL = 'public, max-age=0, s-maxage=300, stale-while-revalidate=900';

const PUBLIC_CACHEABLE_EXACT = new Set([
  '/', '/careers', '/about', '/research', '/team', '/ecosystem',
  '/developers', '/faq', '/accessibility', '/policy', '/hei', '/events',
  // Added with the Fluid Active CPU pass. Same test as every entry above it: the page is public,
  // it is the same bytes for every visitor, and it is not a form. /labs and /academy are catalogue
  // indexes, /verify is the credential-check LANDING (the per-certificate /verify/<cert> page is
  // one person's record and is deliberately NOT here), /products/meet is a short information page.
  '/labs', '/academy', '/verify', '/products/meet',
  // SAMARTH content pages: no database read, no form, the same bytes for everyone. The form pages
  // (/samarth/register, /samarth/partners, /samarth/x/apply) and every private page stay dynamic.
  '/samarth', '/samarth/industry', '/samarth/government', '/samarth/engineering', '/samarth/consultancy', '/samarth/services', '/samarth/x',
  '/samarth/management-consulting',
  // Search-discovery pages (static catalogues). /samarth/start is NOT here: it renders a result from
  // its query string. /samarth/insights reads the database and stays dynamic.
  '/samarth/for', '/samarth/industries', '/samarth/questions', '/samarth/international',
  // Public announcements and the photograph credits. Both are rendered from static modules
  // (src/lib/public-announcements.ts, src/data/editorial-images.ts): no database read, no form.
  '/announcements', '/image-credits',
  '/research/models', '/research/evs',
  // The HEI framework page: methodology tables, the same for everyone. A failed read marks the render
  // degraded, which the middleware never lets the CDN keep.
  '/hei/v1',
]);

// Pages that match a pattern below but render differently for a signed-in visitor. /resume was in
// the exact list and prefills from the applicant's profile; the product pages show the visitor's
// own access state; the careers pages are forms or a "go to my portal" button.
const PERSONAL = new Set([
  '/resume',
  '/products/akasha-q', '/products/visvambhara',
  '/careers/fee-waiver', '/careers/hr-support', '/careers/campus-ambassador', '/careers/membership',
]);

export function isPublicCacheable(path: string): boolean {
  if (!path) return false;
  if (PERSONAL.has(path)) return false;
  if (PUBLIC_CACHEABLE_EXACT.has(path)) return true;
  if (path.startsWith('/policy/')) return true;
  // Public venture/product detail pages — content is the same for everyone.
  if (/^\/ecosystem\/[^/]+$/.test(path)) return true;
  // Public role-detail pages (job descriptions).
  if (/^\/careers\/[^/]+$/.test(path)) return true;
  // Top-level product pages. One segment only: /products/visvambhara/access is the gated door and
  // must never be served from a cache.
  if (/^\/products\/[^/]+$/.test(path)) return true;
  // SAMARTH capability pages, rendered from a static catalogue.
  if (/^\/samarth\/services\/[a-z0-9-]+$/.test(path)) return true;
  // SAMARTH client pathways, rendered from a static list.
  if (/^\/samarth\/for\/[a-z-]+$/.test(path)) return true;
  // One published HEI story. The page reads no visitor; a failed read is a 503 or a degraded render.
  if (/^\/hei\/story\/[A-Za-z0-9_-]+$/.test(path)) return true;
  // One announcement, rendered from the static list in src/lib/public-announcements.ts.
  if (/^\/announcements\/[a-z0-9-]+$/.test(path)) return true;
  // The machine-readable forms of a record and its archived versions: static, identical for everyone.
  if (/^\/announcements\/[a-z0-9-]+\/(?:record-v[1-9][0-9]{0,3}\.txt|record\.json|cite\.bib|v\/[1-9][0-9]{0,3})$/.test(path)) return true;
  return false;
}

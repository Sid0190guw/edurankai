# SAMARTH and EduRankAI search visibility audit, November 2026

## Method

**Evidence gathered on 11 November 2026:**
- **Live crawl of the public sitemap.** 1,366 URLs: every non-job URL (75), plus 40 job postings sampled evenly from 1,291.
- **What the crawl recorded for each page:**
  - HTTP status and redirect chain
  - title and meta description
  - robots directives
  - canonical
  - H1 count and heading order
  - JSON-LD, parsed
  - visible word count
  - images
  - internal links
- **Probes:**
  - apex vs `www`
  - `http` vs `https`
  - trailing slash
  - query string
  - unknown page
  - private SAMARTH pages
- **Lighthouse 12, mobile emulation, run locally** against `/`, `/samarth`, `/samarth/consultation` and one capability page. The public PageSpeed API refused to run (anonymous quota exhausted).
- **Public DNS and registry (RDAP) lookups** for the domain.

**What this audit does not contain:**
- **No real-user Core Web Vitals.** There is no field data in the public dataset for this origin, so all performance figures here are lab figures.
- **No Search Console data.** It was not connected.
- **No backlink data.** No backlink index was available, and no figure was invented.

## Findings

Severity: High = blocks indexing or causes wrong signals sitewide; Medium = weakens ranking or click-through; Low = polish.

| # | Finding | Severity | Business impact | Correction | Status |
|---|---|---|---|---|---|
| 1 | Every sitemap URL (apex `edurankai.in`) answers 308 and redirects to `www`. Canonicals and structured data also point at the apex. | High | Search engines get mixed signals about which host is canonical. Every crawl spends a redirect. | Make `edurankai.in` the primary domain in Vercel (Settings, Domains), so `www` redirects to the apex and sitemap URLs answer 200 directly. Changing the code's site URL instead would affect passkey sign-in. | Owner action, not done in code |
| 2 | SAMARTH titles too long: `/samarth` (76 characters), `/samarth/engineering` (85), `/samarth/industry` (73), `/samarth/government` (70). | Medium | Truncated in results, so lower click-through. | Shortened to about 52 characters plus the site suffix. | Fixed |
| 3 | Six SAMARTH descriptions longer than 160 characters (up to 189). | Medium | Truncated snippets. | Rewritten to 160 or fewer; a test enforces it on catalogue copy. | Fixed |
| 4 | SAMARTH positioning skewed towards large clients. All 14 capability pages were enterprise, industrial or government; nothing was aimed at individuals, startups or small businesses, and there were no pages for websites, MVPs or automation. | High | Invisible to most of the market; small clients see nothing for them. | 9 new capability pages, 7 client pathway pages, an industries hub, a questions page, an international page and a starting-point tool. | Fixed |
| 5 | Every public page requests `/api/portal/notifications-recent` for anonymous visitors, which returns 401 and logs a console error. | Medium | A wasted serverless invocation per page view (counts against the CPU quota) and a failed Lighthouse best-practices audit. | Render that poll only when a user is signed in. It sits in `src/layouts/BaseLayout.astro`, which needs approval to edit. | Needs approval |
| 6 | Colour contrast: brand orange on paper is 3.1:1 for small text; white on orange buttons is 3.3:1; breadcrumbs are 4.47:1. | Medium | Fails WCAG AA; harder to read; accessibility score 93 to 96. | SAMARTH uses `#c43e00` for text and button fills (5.2:1) and `#736b60` for muted text (4.96:1). The site-wide header has the same issue in `Nav.astro`, outside SAMARTH. | Fixed on SAMARTH; site header open |
| 7 | Hero sections on SAMARTH pages had no side margin on phones: the `.sam-hero` padding shorthand cancelled the `.sam-wrap` gutter. | Medium | Text touched the screen edge on every SAMARTH page on a phone. | Padding split into top and bottom only. | Fixed |
| 8 | Trailing-slash variants (for example `/samarth/`) answer 200 with a canonical to the slashless URL. | Low | Duplicate URL variants, consolidated only by the canonical. | `vercel.json` now 308-redirects `/samarth/...` with a trailing slash to the slashless URL. | Fixed for SAMARTH |
| 9 | `/policy` is in the sitemap, but its canonical points to `/p/hiring-philosophy`. | Low | The sitemap lists a URL that declares itself a duplicate. | Removed from the sitemap. | Fixed |
| 10 | Titles repeat the brand on careers and Akasha-Q pages ("... - EduRankAI Careers - EduRankAI"), 80 to 127 characters. | Medium | Truncated titles on 1,292 job pages. | The careers template should stop appending the brand itself. | Open (outside SAMARTH) |
| 11 | `/hei` has no canonical and no structured data. AquinTutor school, path and instructor pages have no page-level structured data. | Low | Weaker entity signals for those products. | `/hei` uses its own layout; add a canonical there. | Open (outside SAMARTH) |
| 12 | All 115 pages share one Open Graph image. | Low | Weaker social previews. | Section-specific images. | Open |
| 13 | The public analytics script asked every visitor for GPS location two seconds after landing. | Medium | A permission prompt on a marketing page drives visitors away and asks for precise location without a stated purpose. | Now asked only inside `/portal` and `/admin`. | Fixed |
| 14 | Visits from AI assistants that strip the referrer counted as direct. | Low | AI-referred traffic under-counted. | `utm_source` is recorded when there is no referrer. | Fixed |
| 15 | Mobile lab performance: score 93 to 94, LCP 2.3 to 2.4 s, TBT 0 ms, CLS 0 to 0.016, FCP 2.3 s. The suggested fix is to preconnect to the font host. | Low | Already within "good" lab thresholds. | Add a preconnect in `BaseLayout` (needs approval). | Needs approval |
| 16 | SEO category 100 on all four audited pages. No noindex in the sitemap, no JSON-LD parse errors, correct 404s with noindex, private SAMARTH pages noindex. | n/a | Healthy. | n/a | Verified |
| 17 | DMARC is `p=none`; no DKIM selector found at common names; SPF covers the mail host. | Medium (trust) | The domain can be spoofed in phishing, for example fake offer letters. | Test that the site's own mail passes DMARC, then move to `p=quarantine` in DNS. | Owner action |

## What was not changed, and why

- **Protected files.** `src/layouts/` holds the notification poll, the font preconnect, and an `@id` on the Organization schema. Editing it needs explicit approval.
- **The canonical host.** It is a Vercel domain setting (finding 1). Changing the code instead would break passkey sign-in, which depends on the configured site URL.

# SAMARTH search, AI-search and market-reach programme: implementation report

**Built:** November 2026.
**Spec:** "SAMARTH Global SEO, GEO, AEO, Entity Authority and Organic Discovery Dominance" and "Universal Market Reach, All-Size Client Acquisition".
**Audit:** `SEO_AUDIT_2026-11.md`.

## What was built

### Pages that reach every size of client

| URL | Purpose |
|---|---|
| `/samarth/for` | Who SAMARTH works with: one card per pathway |
| `/samarth/for/individuals`, `startups`, `small-businesses`, `growing-companies`, `enterprises`, `institutions`, `nonprofits` | Each pathway page covers who it is for, common needs (linked to capabilities), the smallest way to start, how pricing works, published packages that can apply, what to prepare, and FAQ |
| `/samarth/start` | Starting-point recommender (see below) |
| `/samarth/industries` | 17 industries: typical work, capability links, regulated-work notes |
| `/samarth/questions` | 22 standalone answers (working with SAMARTH, planning guides, who can help), with FAQPage data |
| `/samarth/international` | Currency, payment, time zones, remote delivery, contracts, regulated work and data, for clients outside India |
| `/samarth/insights`, `/samarth/insights/<slug>` | Published articles only, each showing its reviewer |

New capability pages:
- `websites`
- `web-and-mobile-applications`
- `mvp-development`
- `business-process-automation`
- `cloud-and-modernisation`
- `data-and-analytics`
- `cybersecurity-architecture`
- `education-technology`
- `applied-research`

All 23 capability pages now also show who the capability suits, what to prepare, ways to engage, how it is priced (the model, never an amount) and who does the work. Enterprise software was narrowed so it no longer competes with the new websites and applications pages.

### Recommendation governance

- **`src/lib/samarth/starting-point.ts`:**
  - Every path starts with a consultation with a human consultant.
  - A single question gets the focused consultancy.
  - Anything to be built is a fixed-scope assignment, phased delivery, or a programme, quoted after the consultation; it is never a consultancy package.
  - Government goes through procurement.
  - Ventures go to SAMARTH X, which has no fee.
  - A small budget narrows the recommendation and never widens it.
  - The large package is recommended only for an organisation-wide enterprise assessment.
- **`pricing.ts` (`assessEligibility`), now smallest-sufficient:**
  - An individual is no longer routed to startup packages.
  - A startup with one question gets the focused consultancy.
  - A startup at any stage gets the startup-specific package for venture work.
  - Enterprises get the per-project package unless the need is organisation-wide.

### Search architecture

- **`src/lib/samarth/search-map.ts`:** 40 search intents, each with one primary page, its supporting pages, intent type and segment.
  - `checkSearchMap()` reports unknown pages, and any phrasing mapped to two different pages (keyword cannibalisation). A test keeps it at zero issues.
  - Example phrasings are qualitative: no search volume, difficulty or ranking was invented.
- **`src/lib/samarth/public-pages.ts`:** the one list of public SAMARTH pages. The sitemap, the map check and IndexNow all read it, and a test checks that every page has a route.

### Entity and structured data

- **Organization:** SAMARTH, with `parentOrganization` EduRankAI and worldwide area served.
- **Per page type:**
  - BreadcrumbList on every page
  - Service with `audience` on capability pages
  - WebPage with `audience` on pathway pages
  - CollectionPage and ItemList on the indexes
  - FAQPage on the questions, capability and pathway pages
  - Article plus WebPage with `reviewedBy` and `lastReviewed` on insights
- All structured data mirrors visible text. There are no ratings, reviews, awards, certifications or clients anywhere.

### Measurement

- **`/admin/samarth/discovery`:**
  - **Landings:** the first page of each session that began on SAMARTH, from the existing `analytics_pageviews`. Split by channel (search engines, AI answer engines, social, other sites, direct, email), by client segment, page, source host, country and device, over 7, 28 or 90 days.
  - **Consultation conversions:** registered, fee paid, booked and held, by segment and by the applicant's own answer to "How did you find SAMARTH?" (a new optional question at registration; nothing tracks applicants across visits).
  - **Search-engine data:** a Search Console or webmaster export is pasted as CSV and kept as a dated snapshot. It is split into brand and non-brand, by segment and by intent, with "seen often, clicked rarely" opportunities.
  - **Search map health:** the architecture check described above.
  - **IndexNow:** a re-crawl submission. Key file `public/c6b290b86c081c7d02636141eda1202e.txt`.
- **`/admin/samarth/geo`:** the AI visibility register.
  - **Method:** a fixed question bank (the planning and "who can help" questions), re-asked monthly. Each check records platform, date, exact question, mentioned or not, cited page, accuracy, and other organisations named.
  - **Summary:** share mentioned and cited, pages cited, and weak segments. It is labelled a sample, not complete coverage.
- **`/admin/samarth/insights`:** the editorial desk.
  - **Lifecycle:** draft, in review, reviewed, published.
  - **Review:** records the reviewer's name and role, plus three confirmations: facts checked, sources checked, and no unsupported claims or competitor names.
  - **Re-review:** any edit clears the review.
  - **Starter drafts:** five AI-assisted drafts load as unpublished drafts.

### Technical

- Sitemap generated from the shared page list. Published insights are added from the database; `/policy` was removed.
- Edge caching for the new static pages.
- Trailing-slash redirects for `/samarth`.
- `llms.txt` rewritten for all client sizes.
- WCAG AA contrast on SAMARTH. The phone gutter is fixed.
- The analytics script records `utm_source` when there is no referrer, and asks for GPS location only inside `/portal` and `/admin`.

### Database

Three tables were added to the SAMARTH schema: `samarth_articles`, `samarth_geo_checks` and `samarth_search_imports`.
- They're created by **Set up SAMARTH now** on any SAMARTH admin page, or by **Create module tables** on `/admin/setup`. `db/samarth-schema.sql` does the same by hand.
- They're listed in `/api/health`.
- When only these three are missing, the setup banner says so; consultation requests, fees and payments are unaffected.

## Test results

- **vitest:** 219 files / 5,351 tests pass, including 39 new ones in `src/lib/samarth/discovery.test.ts`.
- **Other gates:** wiring audit, mail lint and typecheck ratchet (0) pass. The shim passes 80 of 81; `vod.test.ts` also fails on `main`.
- **`astro build`:** passes.
- **Built server, run without a database:**
  - All 23 capability pages, the 7 pathway pages, and the index, start, industries, questions, international and insights pages answer 200.
  - Unknown pathway and article slugs answer 404.
  - `/samarth/start` with answers in its address is noindex, and so is `/samarth/insights` while empty.
  - The sitemap carries 47 SAMARTH URLs.
  - Admin pages redirect to sign-in.

## Indexing readiness and Search Console

1. In Vercel, make `edurankai.in` the primary domain (audit finding 1).
2. Search Console: a domain verification TXT record already exists in DNS. Add the domain property, submit `https://edurankai.in/sitemap.xml`, then each month paste the Performance export on `/admin/samarth/discovery`.
3. Webmaster tools for the second search engine: add the site, submit the same sitemap, then use **Submit SAMARTH pages** (IndexNow) on the discovery page after each content release.

## Remaining dependencies (owner)

- **Setup:** press **Set up SAMARTH now** once, to create the three new tables.
- **Insights:** review and publish the starter insights. Publish case studies only when they are real and the client permits it.
- **Approvals for `BaseLayout`:**
  - render the notification poll only for signed-in users
  - preconnect to the font host
  - add an Organization `@id`
- **Outside SAMARTH:** fix the careers-title brand repetition and the `/hei` canonical.

## Future optimisation priorities

1. After 28 days of Search Console data: rewrite titles and descriptions for the "seen often, clicked rarely" list.
2. Expand the pathways and industries that show impressions with weak landings.
3. Publish one reviewed guide per month for the clusters with the most non-brand impressions.
4. Run the AI-visibility question bank monthly. Fix the source pages behind any inaccurate answers.
5. Add translated pages, with hreflang, only when a market shows demand and real translations exist.

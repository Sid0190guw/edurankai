# SAMARTH redesign and expansion plan

**Plan date:** 12 December 2026
**Depends on:** [Preservation-first audit](AUDIT_2026-12-12.md)
**Status:** Architecture plan; no product code or production content changed in this phase.

## 1. Design objective

Expand SAMARTH as EduRankAI’s intelligent-systems research, consulting, engineering, development, technology-transfer and infrastructure institution. Keep “From research to reality.” as the institutional anchor. Visitors should be able to start from their industry, their problem, a capability or a named service, then understand the work, people, constraints, engagement and next step.

The service catalogue grows beneath the current six capability groups. It does not replace them with generic consulting divisions. Every current public URL, industry, customer category, published price, private workflow, event, Insights article and SAMARTH X policy remains in the traceability matrix in the audit.

## 2. Existing design work to preserve

The Git history contains useful, distinct layers:

- Commit 45385977 rebuilt the public hub around “From research to reality” and “From technology to transformation,” with an individual-to-national-programme scale, an audience entry section, sector panels, consultation-to-handover flow, capability cards, delivery-model explanation, SAMARTH X and a closing consultation action.
- Commit eebe3b7b established the dedicated vertical navigation, mobile menu, grouped links, monochrome SVG line icons, active-route state, visible breadcrumbs and structured data. Keep the ability to reach all current sections without adding a second confusing global header.
- Earlier hub versions in a6db8560 and d81d5814 made the engagement path, global remit, industry/government/engineering distinction, all capabilities, partner delivery and no-fee SAMARTH X visible together.
- The current uncommitted design direction changes the side panel from dark to light and starts a bespoke, long-form technology-consultancy page with contextual sections and a generated industrial digital-twin image. Preserve that work and extend its useful page structure across qualified services. It is not in production as of this audit.

The expanded design should retain the warm paper/ink palette, clear typographic hierarchy, visible breadcrumbs and accessible line icon language. The new image should be optimized for delivery and treated as a locally available asset until its production status is verified.

## 3. External reference review

These are information-architecture and content references, not sources of SAMARTH claims or client evidence.

| Reference | Observed pattern | Application to SAMARTH |
|---|---|---|
| [McKinsey industries](https://www.mckinsey.com/industries) | A dedicated industry index spans sectors from agriculture and semiconductors to public sector and travel, and each entry explains the problems and functions it serves. The site separately presents capabilities, solutions and case studies. | Keep industry navigation distinct from the six capability families. Expand the primary-sector and specialist-industry coverage. Publish case evidence only when SAMARTH has verified, permitted material. |
| [IBM Consulting industries](https://www.ibm.com/consulting/industries) | Industry pages connect domain understanding with AI, data, cloud, cybersecurity and engineering; strategy is presented through implementation and operational improvement. The page combines service explanation, research/trend content and case evidence. | Show how a single service combines multiple capabilities, and link the research, engineering and operational parts of the lifecycle. Do not claim IBM-scale experience, partners or outcomes for SAMARTH. |
| [Arup Digital](https://www.arup.com/en-us/services/digital/) | Digital work is explicitly connected to multidisciplinary engineering and the full project lifecycle. The page connects services with applied tools, projects and named experts. | Represent digital and physical systems together, connect service pages to project stages, and show accountable professional roles/resources when verified. |
| [IBM Research topics](https://research.ibm.com/topics) | A searchable, alphabetized research topic index includes AI, hardware, physical sciences, quantum, security, materials and scientific topics. | Add first-class research, hardware and scientific-computing taxonomy and searchable topic facets. Do not treat a research topic as a purchasable service unless it has a defined engagement and deliverable. |
| [Fraunhofer technology transfer](https://www.fraunhofer.de/en/research/range-of-services/technology-transfer.html) | Research transfer is explained through practical routes such as collaborative projects, public-private partnerships, IP, spin-offs, training and researcher matching. A central request pathway routes a described challenge to relevant expertise. | Keep technology transfer as a lifecycle, offer a clear requirement-submission route, record readiness and evidence, and connect applicants with qualified internal or partner expertise. Do not borrow Fraunhofer’s scale or institutional claims. |
| [Arup management consulting](https://www.arup.com/en-us/services/management-consulting/) | Advisory services are presented alongside project/programme management, asset operations, research, resilience and technical disciplines. | Preserve strategy/consulting while making its dependency on engineering and delivery explicit. Avoid splitting the institution into disconnected departments. |

## 4. Public information architecture

### Stable navigation spine

Keep the current top-level SAMARTH routes and six capability families. At desktop widths, use a keyboard-operable capability mega menu with the six original groups, their service families and a direct “view all capabilities” destination. At mobile widths, present the same links in a compact disclosure menu. Keep the existing vertical SAMARTH navigation or its accessible equivalent for section orientation, with no duplicate unlabeled menu.

Add three consistent discovery starting points:

1. **By capability:** six existing groups → capabilities → specialisations → qualified services.
2. **By industry:** primary/secondary/tertiary sector → industry → sub-industry → relevant problems and canonical services.
3. **By problem or requirement:** plain-language search and filters, then a contextual result card with customer type, industry, delivery scope and availability.

The existing /samarth/start recommendation tool remains a guided entry, not a substitute for search. Existing routes such as /samarth/industry, /samarth/industries, /samarth/services, /samarth/for, /samarth/consultation, /samarth/consultancy, /samarth/engineering, /samarth/government, /samarth/events, /samarth/insights, /samarth/partners and /samarth/x remain linked and canonical.

### Catalogue browsing

Search should accept problem descriptions, service names, technologies, industries and customer types. Filters refine results by sector, industry, capability family, research/advisory/build/implementation/support type, relevant hardware/software, delivery model, geography/regulatory constraints and publication status. Public visitors see published records only; internal users may see candidate and review states.

Search results link to canonical service pages and show why each result matches. A service related to several industries remains one page and appears through contextual links on those industry pages. Do not generate URLs for every filter combination or keyword variation.

## 5. Service, industry and evidence data model

Use stable, versioned IDs for sectors, industries, capabilities, specialisations and services. Model cross-links as many-to-many relations:

- sector → industry → sub-industry;
- six preserved capability groups → capabilities → specialisations → services;
- services ↔ customer problems, intelligent-systems patterns, research areas, industries, implementation needs and professional expertise;
- services ↔ delivery models, partner/resource requirements, commercial models and regulatory constraints;
- search intents ↔ one primary canonical page plus supporting pages;
- evidence ↔ source, geography, observed date, method, confidence and reviewer.

Service records carry draft, candidate, evidence-reviewed, technically-reviewed, commercially-approved, publish-ready, published and retired states. Never infer published state from the presence of a slug.

The catalogue should become manageable through a new SAMARTH admin desk. Store the service definition and editorial metadata separately from the public page rendering. Keep the initial 23 source records and route IDs through an explicit additive import before changing the TypeScript catalog source of truth. The migration must be reversible and leave all existing application/payment tables and records intact.

### Service page publication gate

Every page marked publish-ready must include:

- institutional positioning and a specific customer problem;
- the intelligent-systems application and, where applicable, software, hardware, automation, sensing, control, computing or physical infrastructure;
- research, consulting, engineering/development and implementation scope;
- method, deliverables, acceptance criteria, technical prerequisites and operational support;
- applicable industries, customer types and required professional expertise;
- internal/partner/joint delivery model and actual resource requirements;
- approved price or quotation path, separate from the booking fee and packages;
- regulatory/licensing limitations, procurement considerations and geography;
- concise FAQ, contextual links to related services, consultation registration and a requirement-submission action;
- relevant, truthful, properly licensed imagery with accessible alt text, source/provenance and responsive optimized formats.

Pages with shared intent or insufficient unique substance remain records and cross-links, not thin indexable pages.

## 6. Visual system and page patterns

### Home and institutional pages

Retain the existing institution name, tagline, global remit, audience access and entry points. The hub should explain the complete loop: research → discovery/advice → design → engineering/development → implementation/technology transfer → operation/support. It should connect AI and software to robotics, embedded/industrial systems, advanced computing, science, energy and physical infrastructure. Use a small number of contextual images, diagrams and field-specific illustrations with descriptive alternatives, not stock decoration on every card.

### Capability, industry and service pages

Build repeatable page templates around one primary reader question at a time. An industry page describes industry-specific operating problems and links to shared services; a service page describes its scoped offer and shows all applicable industries. A multi-sector service does not receive copy-pasted duplicate pages.

Use a consistent sequence: context/problem, what the system changes, scope and lifecycle, expertise and delivery model, deliverables, technical/regulatory boundary, commercial path, FAQs, related services and consultation. Put price information at the relevant decision point and label the booking fee, package fee and later engagement quotation separately.

### Images and motion

Create a small, reviewed asset set for the home page, six capability groups and priority services. Avoid representing fictitious projects, staff, laboratories, client logos, deployments or outcomes. Prefer real SAMARTH assets once available; otherwise use clearly illustrative systems imagery that does not imply a past client engagement. Produce responsive AVIF/WebP/JPEG fallbacks, explicit dimensions, sensible lazy-loading and CDN cache headers. Respect reduced-motion settings; motion never carries essential content.

## 7. SAMARTH administration expansion

Preserve the existing vertical admin frame, session checks, two SAMARTH permission sections, separate export privilege, audit log and record timelines. Add navigation groups with role-aware visibility and route/action permissions.

| New desk | Scope |
|---|---|
| Catalogue | Services, relationships, page previews, versions, owners, review states, redirects and publication. |
| Industries | Sector/industry/sub-industry graph, local terminology, relevant problems and cross-linked services. |
| Intelligent systems | Applications, system patterns, software/hardware/physical components, research links and requirements. |
| Commercial | Existing package read-only history, proposed service fees, approval workflow and separate booking/package/engagement labels. |
| CRM and requirements | Organisations, customer categories, multiple contacts, submissions, consent, source and request linkage; preserve existing application references. |
| Consultants and resources | Skills, actual availability, internal engineering capacity, external qualification evidence, assignment conflicts and required delivery model. |
| Partners | Retain existing registration and due diligence; add engagement-specific proposals, consortiums, qualification expiry and audited performance. |
| Engagement and delivery | Retain quotes and acceptance; add contract references, stages, milestones, risk, dependencies, acceptance evidence, commissioning, handover and support. |
| Payments and communications | Reuse existing provider, invoices, receipts, refund and audit flows; add delivery notices and communication history without duplicating finance. |
| Research and publication | Preserve Insights; add research/project metadata, source provenance, review, correction and publication types as separate states. |
| Search and commercial intelligence | Query intent/source records, evidence date, authorized search imports, search-map ownership, page quality and GEO checks. |

Service selection, fees, client history and publish state must not be editable by a role that lacks the matching capability. AI-generated proposals remain suggestions requiring human approval.

## 8. Organic discovery and the 1,000-service target

Grow from the existing 23 canonical pages toward 1,000 distinct specialised service records. Maintain the six capability groups as the public spine. Do not use industry × technology × customer combinations as a service generator. Every service record needs a distinct problem, scope, outputs or professional/technical requirements.

The existing 40 intent clusters are qualitative. Extend them only with research records that identify the exact phrase/problem, intent, target geography, evidence source, evidence date, and whether the evidence is measured or reported by a customer/practitioner. Use available authorized Search Console/webmaster CSV imports, authorized keyword tools, real consultation language, public procurement/RFP material, technical standards and expert review. Keep measured clicks/impressions/positions distinct from unmeasured query examples. Never report a rank, volume, competitor count or demand estimate that was not observed.

Prioritize the first publication cohort by:

1. preservation of existing 23 offers and route equity;
2. verified high-value customer requirements across individuals, startups, small businesses, institutions, enterprise and government;
3. missing primary-sector, applied research, industrial, infrastructure and public-service coverage;
4. available qualified delivery resources and compliant partner routes;
5. clear scope and distinct commercial intent;
6. editorial and technical evidence sufficient for a useful canonical page.

Only the reviewed records become public pages. Catalogue search may expose all approved service records even when the service does not yet justify a separate indexed URL.

## 9. Delivery sequence and acceptance gates

| Phase | Work | Gate |
|---|---|---|
| 0. Baseline alignment | Start from the deployed remote main commit, preserve the active branch and uncommitted SAMARTH design, compare production source and database readiness. | No user edits lost; clear branch/worktree and release baseline. |
| 1. Commercial/data proof | Authorized read-only review of current fees, packages, active applications, partner and payment records; backup and retention review. | Existing data and approved rates are snapshotted and reconciled. |
| 2. Taxonomy implementation | Add versioned taxonomy/service records with additive migration and explicit imports for existing 23 services. | Record counts and route IDs match; no existing page or service disappears. |
| 3. Discovery and admin | Build catalogue/industry management, search, filters, content workflow, resource mapping and service cross-linking. | Permission checks, audit trail and state changes work on preview with sample data. |
| 4. Content research | Research and review service candidates, search intents and sector coverage; add pages only when the publication gate is met. | No generated duplicates, unsupported claims or fabricated demand metrics. |
| 5. Public redesign | Implement accessible navigation, search, pages, visual assets, structured data and canonical alignment. | All existing routes remain live; new pages meet page requirements; sitemap and internal links agree. |
| 6. Operations completion | Add the missing calendar/resource/delivery/partner quotation/contract workflow components in dependency order. | Existing payment, invitation, event, Insights, partner and X workflows pass regression checks. |
| 7. Release | Validate production-readiness on preview, provide a reversible release and rollback plan, then deploy after the release gate. | Auth, accessibility, performance, route, SEO, workflow, database and payment evidence is recorded. |

## 10. URL, pricing and release rules

- Keep all current SAMARTH routes and 23 service slugs. Use permanent redirects for any approved change and update canonical, sitemap, breadcrumbs and internal links together.
- Resolve the non-www/www mismatch at the hosting/canonical layer only after checking passkey and sign-in host requirements.
- Keep currently published consultancy prices, package eligibility, applicant categories, fee snapshots, commercial agreements and client choices unchanged.
- Do not invent or seed a consultation booking fee. Confirm approved fee rows from the authorized production admin before presenting them.
- New service fees remain proposed until reviewed and approved. A booking fee never pays for a later package or project.
- SAMARTH X and partner registration remain free where currently published.
- Keep production deployment behind an explicit release check after review of the completed implementation and rollback plan.

## 11. Research references

The official pages consulted for the benchmark were:

- McKinsey, [Industries](https://www.mckinsey.com/industries) and [Client Capabilities Network](https://www.mckinsey.com/locations/mckinsey-client-capabilities-network/our-work).
- IBM, [Industry Consulting Services](https://www.ibm.com/consulting/industries) and [IBM Research topics](https://research.ibm.com/topics).
- Arup, [Digital](https://www.arup.com/en-us/services/digital/) and [Management Consulting](https://www.arup.com/en-us/services/management-consulting/).
- Fraunhofer, [Technology transfer](https://www.fraunhofer.de/en/research/range-of-services/technology-transfer.html).

Review date: 12 December 2026. Benchmarking informs navigation and content patterns only; it is not independent verification of SAMARTH’s capability, customers, credentials or market demand.

# EduRankAI product and engineering readiness audit

**Review date:** 2026-12-04  
**Scope:** repository-wide static inventory, product and architecture notes already in the repo, plus a focused code audit of the public HEI ranking and score publication flow.  
**Database / deployment:** not accessed. No `.env*` file was opened. No production build or browser session was run. Findings about live records and visual runtime behavior remain unverified.

## Executive read

This repository has substantial product breadth and working foundations, but breadth currently outruns demonstrated readiness. The root homepage positions EduRankAI as a frontier AI research lab while the repository also contains a ranking product, a large LMS, workforce software, and an email platform. The repo inventory found 1,330 files under `src/pages`, 1,197 under `src/lib`, and 289 `*.test.ts` / `*.spec.ts` files. Those are repository file counts, not verified production features.

The highest-risk product surface is HEI: it publicly described a ranking as live while also saying methodology peer review was still in progress; accepted partial dimension data could be renormalized into a composite score; the displayed rank was manually assigned; and the institution names were not links despite the copy promising evidence files. That flow is now gated and computes a public rank only from complete, evidenced scores. The release remains off until an operator deliberately enables it after review.

The larger open issue is methodological: the current score is an editorially entered 0–100 value per dimension. The repo shows weights and narrative descriptions, but not a complete public indicator formula, normalization method, source register, uncertainty treatment, coverage policy, or immutable scoring audit trail. The code changes below prevent a partial score from masquerading as a complete one; they do not establish that the current scoring model is academically valid or independently triangulated.

## Benchmark frame

### Higher education rankings

| Reference | What its current public methodology demonstrates | Implication for HEI |
|---|---|---|
| India's NIRF 2025 | Defines five parameter groups and their sub-parameters; publishes weights and separate category/domain frameworks. Its model combines institutional inputs, research, outcomes, inclusion and perception. | Publish the cohort and institution type, edition/year, indicator definitions, data provenance, missing-data rules, and comparable category views. A single worldwide “top university” table is not enough. |
| Times Higher Education 2027 | Publishes 17 indicators across five pillars, explains standardization and weighting, identifies the survey window and data years, states eligibility thresholds, and uses rank bands where score differences are not statistically significant. | HEI needs a reproducible scoring note, source dates, eligibility rules and a principled way to communicate uncertainty/ties. “Updated daily” is a poor description for scores grounded in annual or multi-year institutional evidence. |
| QS World University Rankings | Separates lenses, indicators and metrics; publishes weights and indicator descriptions, and states that weights are reviewed annually. | Explain why each dimension represents institutional quality and publish the underlying indicator breakdown rather than only an aggregate score. |
| IREG Observatory criteria / Berlin Principles | Calls for explicit purpose and audience, institution-type and mission scope, indicator definitions and data origins, aggregation methods, published individual indicator scores, correction channels, and documented quality assurance. | Treat transparency, response and quality assurance as product capabilities and release gates, not only marketing statements. |

Sources: [NIRF parameters](https://www.nirfindia.org/Home/parameter), [NIRF 2025 report](https://www.nirfindia.org/nirfpdfcdn/2025/pdf/Report/IR2025_Report.pdf), [THE World University Rankings 2027 methodology](https://www.timeshighereducation.com/world-university-rankings/methodology), [QS methodology](https://www.topuniversities.com/world-university-rankings/methodology), [IREG ranking criteria](https://www.ireg-observatory.org/en/initiatives/how-to-apply), [Berlin Principles](https://www.ihep.org/publication/berlin-principles-on-ranking-of-higher-education-institutions/).

### Learning platform

The AquinTutor LMS spine is broader than a lesson catalogue: repo documentation describes assignments and submissions, grading, sections and rosters, announcements/discussions, transcripts, xAPI, SCORM, and CSV import/export. The gap against a mature institutional LMS is less about adding more pages and more about verified interoperability, usability and operations. 1EdTech's current standard portfolio includes LTI, OneRoster, Edu-API, QTI, Caliper Analytics, CASE and digital credentials. The inspected LMS interop module documents xAPI, SCORM and CSV; LTI 1.3 / LTI Advantage and the wider standards set are not documented as implemented. Google Classroom's official API similarly treats courses, rosters, coursework, submissions, grade history, rubrics and announcements as connected workflows.

Sources: [1EdTech standards](https://standards.1edtech.org/), [LTI](https://www.1edtech.org/standards/lti), [Google Classroom API model](https://developers.google.com/workspace/classroom/guides/key-concepts/api-structure), [Classroom grades and rubrics](https://developers.google.com/workspace/classroom/guides/key-concepts/grades).

### Cross-cutting quality bars

- **Accessibility:** target WCAG 2.2 AA, combining automated checks with keyboard, screen-reader, zoom, mobile and cognitive-accessibility review. WCAG 2.2 adds, among other criteria, focus visibility and dragging alternatives. The implementation status document says responsive and accessibility behavior has not been verified for the cited portal surfaces.
- **Application security:** use OWASP ASVS 5.0 as a verification catalog for authentication, access control, input handling, data protection, logging and API security. This repo has existing access-control and security audit work, but the current pass did not re-audit every route.
- **Educational AI:** keep learners and teachers in control; expose evidence and uncertainty; avoid turning automated judgments into high-stakes decisions without human review. UNESCO's guidance centers human agency, inclusion, equity and language/cultural diversity.

Sources: [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/), [OWASP ASVS 5.0](https://asvs.owasp.org/), [UNESCO guidance on generative AI in education and research](https://unesdoc.unesco.org/ark:/48223/pf0000386693).

## HEI findings

### Fixed in this pass

1. **The public score release had no enforced release gate.** Copy said the public ranking would wait for peer review, but rows were rendered whenever `is_published` was true. `/hei` and `/i/:slug` now keep scores and ranks hidden unless runtime configuration sets `HEI_PUBLIC_RANKING_RELEASED=true`. The default is off.
2. **Partial coverage could produce a full-looking score.** The old formula divided by the weights present, so a single scored dimension could produce a score out of 100. `src/lib/hei-scoring.ts` now requires every published dimension, valid 0–100 scores, at least one HTTPS evidence URL per dimension, and weights totalling 100%. It uses fixed weights and never renormalizes missing dimensions.
3. **The public rank was manually editable and not recalculated by score saves.** Public ordering now derives from eligible composite scores; legacy `truth_rank` and `truth_score` fields do not determine the rank shown publicly.
4. **The ranking table promised evidence-file links but had no institution link.** Each row now links to `/i/:slug`, where a released complete score shows its dimension weights, scores and evidence references.
5. **“Updated daily” and the suicide statistic were presented without adequate context.** The stale cadence claim is removed. The NCRB 2024 figure now links to the official report and says explicitly that a national student-category total neither identifies institutions nor establishes causes.
6. **Score entry could write early dimensions before rejecting a later invalid field.** The manual scoring form validates all dimensions first and commits them in one transaction. It requires a score and HTTPS evidence URL for every published dimension.
7. **The three score writers now use one pure scoring rule.** Manual scores, accepted institutional submissions and bulk compute use the same complete-coverage calculation. Submission score writes are grouped in a transaction.

### Open before a credible public ranking

| Priority | Gap | Evidence / why it matters |
|---|---|---|
| P1 | **v0.4 and v1.0 are parallel, not versioned score histories.** The public ranking and score table use seven `hei_dimensions` (v0.4), while `/hei/v1` describes a separate four-metric framework. A score row has no methodology-version identifier or immutable release snapshot. | A published score cannot be reproduced after weights or dimensions change. Decide whether v1.0 replaces v0.4 or remains a separate product, then version every score and release. |
| P1 | **One URL is not evidence triangulation.** The new guard requires at least one HTTPS source reference, but does not verify source authority, date, independence, evidence content, or that two source pipelines support a claim. | The page's v1.0 language says two evidence pipelines are required for some institution claims; the current v0.4 score model cannot prove that. Add structured source records, review state, source dates, archival hashes, and independent validation before release. |
| P1 | **Indicator-level formulas are missing.** Admins can assign a score directly to a dimension; visible submetrics are labels, not an executable scoring rubric. | Publish indicator definitions, units, directionality, transformations, data windows, missing-data handling, outlier handling, aggregation, tie policy and sensitivity analysis. |
| P1 | **No visible uncertainty or cohort eligibility.** The table sorts all eligible published institutions into a single precise order and shows the first 50. | Define eligible institution types and comparable cohorts. Consider score bands or uncertainty intervals when differences are not meaningful; publish an unranked “insufficient evidence” state. |
| P1 | **Funding, conflicts and oversight are not documented on the ranking surface.** “Nobody pays to look better” is stronger than the public disclosures found in the reviewed page. | Publish the ranking organization's funding model, conflict policy, advisory/review body, correction SLA and version history. This is part of IREG's quality and transparency expectations. |
| P2 | **External benchmark ranks lack edition metadata.** NIRF, QS and THE ranks appear as bare numbers on `/hei` and `/i/:slug`. | Attach source edition/year and link to the official result; otherwise values can be mistaken for current values. |
| P2 | **Evidence and appeals are not yet a complete public audit trail.** The profile exposes dimension-level evidence URLs and published findings, but not data timestamps, reviewer identity/role, decision trail or correction history. | Add a public, privacy-safe release ledger and a private append-only editorial audit record. Do not expose internal reviewer notes. |
| P2 | **Ranking filters and exports are absent.** The public surface is a single top-50 table. | Add filters for country, institution type, subject/mission and cohort, plus a downloadable data snapshot with methodology and release version. |

The NCRB report records 14,488 people in the student category in its 2024 professional-status table and notes that figures are based on State/UT data. This national count must not be interpreted as an institution-level outcome or a causal measure. Source: [NCRB ADSI 2024, Chapter 2](https://www.ncrb.mha.gov.in/uploads/files/8ADSI-2024Chapter-2Suicides-ExcludingFarmerCauses.pdf).

## Other verified incomplete areas

### AquinTutor

The existing discovery record says Phase 1 is incomplete: consumer mapping for 91 AquinTutor API routes; data-table ownership/orphan review; AI/model/prompt/RAG review; learner/faculty/institution journeys; learner-state model; shared laboratory harness; assessment/examination review; privacy/security review; and low-bandwidth/accessibility review. That report measured 236 page files, 91 API routes, 24 related libraries and 61 virtual-lab pages at the time of its survey. It recorded **0 E2E-VERIFIED requirements**. This is the clearest evidence that code presence currently exceeds proof of end-to-end readiness.

The LMS implementation guide describes substantial gradebook and assignment logic, but the public readiness audit should next follow a learner and instructor from enrolment through submission, feedback, released grade, transcript and record export. Then run interoperability and accessibility checks on those journeys.

### Platform and data contracts

`docs/KNOWN_GAPS.md` remains the authoritative list for several cross-product issues. It identifies, among others:

- `meet_rooms` schedule fields with no writer and an integer/UUID mismatch for `host_user_id`;
- consent/identity columns with no complete schema/write path, including `users.consent_given_at` and `users.consent_ip`;
- dead role branches for `intern`, `employee` and `campus_ambassador` because the role enum has no such values;
- pending department backfill before making department mandatory on employee creation;
- no approval-chain model, task reply threading or per-person leave entitlement model. (The project relation listed there at the time has since been built: `src/lib/projects.ts` and `employee_tasks.project_id`.)

These should be resolved from the actual writers and deployable schema, without guessing from a schema file or querying production data. Consent evidence is a compliance-critical P1 and needs a schema change plus migration/verification before it is described as stored.

### Documentation, accessibility and operating proof

- The root README was a placeholder and is now a project orientation with safe local-development guidance.
- `docs/CURRENT_IMPLEMENTATION_STATUS.md` says runtime, responsive and accessibility behavior is unverified for the portal work it lists. The current product audit did not run a browser or screen reader.
- The AquinTutor discovery ledger has no E2E-verified requirements. Add journey-level tests for the most consequential student, instructor, assessment, submission and identity workflows.
- The August 2026 codebase audit is useful historical evidence, but its page/API/test counts predate this review and should not be used as current inventory without rerunning its survey.
- Many product surfaces need explicit release states and owners. Route existence, a successful admin toast, a spec, and a production-verified feature are different maturity levels.

## Delivery plan

### First 30 days — release trust and baseline

1. Keep the HEI release flag off until an independent reviewer signs off the v0.4/v1.0 decision, indicator formulas, score coverage policy, source quality, conflict/funding disclosure and corrections process.
2. Add immutable scoring-version and evidence-source records, with server-side validation and a correction/audit lifecycle. Make one source pipeline and two-source triangulation an explicit rule where the methodology requires it.
3. Inventory high-risk cross-product data writes and close the consent/identity schema gaps via reviewed, additive migrations.
4. Complete AquinTutor's API consumer/data ownership maps and learner/instructor journeys; mark each feature as built, verified or still planned.

### Days 31–60 — interoperability and access

1. Implement and certify the standards that match the target segment: LTI 1.3 / Advantage first for institution tool launch, then roster/grade and assessment exchange (OneRoster or Edu-API, QTI, CASE, Caliper as applicable).
2. Build category-aware ranking search, institution comparisons and versioned exports, including “insufficient evidence” states.
3. Resolve schema/runtime mismatches and add high-risk API ownership tests for authorization, tenant boundaries, malformed inputs and replay/idempotency.

### Days 61–90 — real-world proof

1. Run WCAG 2.2 AA keyboard, screen-reader, zoom, mobile and content checks on top learner/institution/admin journeys.
2. Measure Core Web Vitals and route p95 on deployed, representative accounts and networks; test low-bandwidth behavior and offline recovery.
3. Establish external academic, student and institution review cycles; publish methodology change logs, source timestamps, known limitations and correction outcomes.

## Verification record for this pass

- Static source review only; no database or deployment access.
- Added pure HEI score calculation and evidence URL handling with dedicated unit cases.
- Public HEI scores and rank are now off by default and derived from complete, source-linked dimension data when deliberately released.
- A targeted Vitest run and Astro type check should be reported separately; no site-wide visual or production-data behavior is claimed here.

# Recruitment checklist

The recruitment specification, one line per requirement, with its state and the test or page that
proves it. Resume from the first line that is not **done**. Update this file in the pull request that
changes a line.

States: **done** (built and proven by the named test or live check), **exists** (already in the live
system before this series, evidence named), **next** (the next pull request), **later** (needs a stored
table or wiring first), **owner** (waits on a decision only the owner can make).

Planned order: **B** pure engines and read-only surfaces over live data; **C** stored state (seat
events, waitlist, acknowledgements, pay sources) with hand-run SQL and wiring into offers, careers pages,
JobPosting markup, the jobs feed and the sitemap; **D** the adaptive application and dual resumes.

## Process

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| P1 | Complete pending authorised work first | done | #59, #60, #61 merged; #1 closed with its useful part integrated |
| P2 | Audit code, data, live flows, vision and roadmap | exists | Audits held privately; public summary `docs/audit-2026-12-04-market-readiness.md` |
| P3 | Preserve stronger features, agreements and applicant history | rule | Every change is additive; no applicant row is rewritten |
| P4 | Short persistent checklist, resumed after interruptions | done | This file |

## Scope and workforce

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| S1 | Own hiring across EduRankAI, AquinTutor, Sancharan, Sambandh and Vrittih | exists | One `roles` table; product pages match roles by department (`src/lib/role-products.ts`, `product-domains.ts`) |
| S2 | GIRIVON and Everything.support | owner | Neither name exists in the code. Their departments and descriptions need the owner; nothing is invented |
| S3 | Future products | exists | Product to department mapping is data (`product-domains.ts`) |
| S4 | Marketplace employers isolated, each configuring headcount, eligibility, pay, hours, workflow | owner | The marketplace (Vrittih) runs outside this repository and reads `/api/jobs-feed`; employer isolation belongs there |
| S5 | Preserve memberships, verification, discounts and examination pathways | rule | Not touched by this series |
| S6 | HRMS central oversight with scoped product access | later | Section gates exist; product scoping of HR screens is C |
| S7 | Map every department, subdomain and role with owners, collaborators, outcomes, skills, tools, licences, assessment, training, supervisor, access, progression | B | Coverage report over `roles` and the catalogue: which of these fields each role lacks |
| S8 | Report coverage gaps; avoid duplicate roles | B | Same report, with near-duplicate titles inside a department |

## Internships and publication

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| I1 | One listing per required internship specialisation, 8 seats each | B | Seat ledger engine; the listing's seat count is its approved headcount |
| I2 | 17 HR specialisations mean 136 seats | B | Templates R01 to R17 exist as proposals (`/admin/hr/operating-model`); 17 x 8 = 136 shown as blocked until confirmed |
| I3 | Publish only openings with work, supervision, budget and compliance confirmed; show blockers for the rest | B, C | Publication gate engine (B); the four confirmations stored and enforced at publish (C) |
| I4 | Never invent openings | rule | Nothing is published by code; an authorised person confirms each listing |
| I5 | 3 to 6 months | B | Terms checker over each internship's stated duration |
| I6 | Exactly 40 hours a week including training | owner | Conflicts with the current internship week in `src/lib/engagement-policy.ts`: six days of six hours (36 hours), set on 2026-12-04, which replaced the earlier 40. The checker reports the gap per listing (B); nothing is held or changed until the owner chooses |
| I7 | Unpaid only where lawful and appropriately classified | owner | The fixed rule is that every internship is unpaid except `llm-engineering-intern`. The checker holds an unpaid listing until its lawful basis is recorded; the pay rule itself is not changed |
| I8 | No experience requirement | B | Terms checker flags stated experience on an internship |
| I9 | No application fees or deposits | exists | `src/lib/application-fee.ts` returns zero for every level |
| I10 | No guaranteed employment | B | Terms checker flags a promise of employment in the listing text |
| I11 | Mentorship, learning goals, reviews, completion records, withdrawal, grievances | B | Terms checker lists which are missing; withdrawal and appeals exist |
| I12 | Hold incompatible terms for compliant revision | B, C | Checker result is a hold with reasons (B); the hold stops publication (C) |

## Experience and seniority

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| X1 | Assistant prefers 18 months, no minimum | B | Experience engine: preference, never a gate |
| X2 | Associate and above need 24 verified relevant months plus approved criteria | B | Experience engine: verified months only |
| X3 | Structured levels, not title keywords | B | Level read from `roles.level`; titles never parsed for seniority in the engine |
| X4 | Count paid or unpaid internships, projects, research, freelance, business and other evidenced work | B | Every kind counted when evidenced |
| X5 | Merge overlapping dates; show hours separately | B | Interval merge by month; hours never converted into months |
| X6 | Route uncertainty to review | B | Unverified or undated items go to a reviewer list |
| X7 | Direct entry; preserve required licences | B | Direct entry allowed when approved criteria are met; a required licence is never waived |

## Vacancy lifecycle

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| V1 | Show total, joined, reserved and available seats | B, C | Ledger engine (B); counts on admin and careers pages from live offers and joiners (C) |
| V2 | Keep recruiting until approved headcount joins or an authorised admin closes with a logged reason | B, C | Lifecycle engine refuses any other close (B); closure log (C) |
| V3 | Time, volume, shortlists and offers never close hiring | B | Lifecycle engine test |
| V4 | Offers reserve seats transactionally; expired or withdrawn release; no overbooking | C | Row lock on the role while an offer is created |
| V5 | Waitlist when fully reserved | B, C | Engine (B); stored waitlist (C) |
| V6 | Pause, resume, resize, cohorts, replacement, manual reopening | B, C | Lifecycle engine (B); admin controls (C) |
| V7 | Reopen automatically only for an active approved shortfall | B | Lifecycle engine test |
| V8 | Preserve manual closures and compliance holds | B | Auto-reopen never overrides either |
| V9 | 8 seats with 3 joined leaves 5 to fill | B | Ledger engine test |
| V10 | Sync status, dates and counts across web, apps, dashboards, APIs, job feeds, JobPosting markup and sitemaps | C | One distribution decision read by every surface |
| V11 | Remove closed opportunities from active distribution | exists, C | Sitemap and JobPosting already drop closed roles; the feed and careers pages follow the same decision (C) |
| V12 | Never fake freshness | exists | `src/lib/job-posting.ts` dates come from the record, not the clock |

## Compensation and accountability

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| C1 | Before Apply: responsibilities, schedule, acceptance criteria, approved pay range for paid roles | B, C | Disclosure checker (B); shown on the careers page (C) |
| C2 | Multiple current sources with links, dates, currency, period, confidence, review date | B, C | Source rules in `src/lib/hrms/pay.ts`; stored sources (C). Figures are researched and entered by a person, never generated |
| C3 | Flag stale bands; hold unsupported figures | B | Band checker: under three sources is refused, over a year is stale |
| C4 | Separate fixed, variable (including zero), commission, benefits, target and attainable maximum | B | Package structure engine |
| C5 | Show unpaid status prominently | exists | `publicCompensation()` in `src/lib/compensation-text.ts` |
| C6 | Task weights, evidence, deadlines, reviewer, partial credit, quality and payout rules defined in advance | B | Incentive plan engine refuses a plan missing any of them |
| C7 | Zero qualifying delivery may mean zero variable incentive | B | Engine test |
| C8 | Protect earned wages and statutory rights; never erase earned pay | B | Fixed and time pay are never reduced by the incentive engine |
| C9 | Independent contracts: milestone fees, acceptance, revisions, settlement disclosed | B | Contract disclosure checker |
| C10 | Record blockers, approved time, controllable work, review, appeal and corrections | later | Uses the accountability engines in `src/lib/hrms/accountability.ts` once stored |
| C11 | Existing warnings integrated with human review | exists | Warnings and conduct register at `/admin/hr/warnings` and `/admin/hr/flags` |
| C12 | No penalties for external delays or off-slot responses | B | Incentive engine excludes both |

## Adaptive application

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| F0 | Versioned forms for every engagement: common + engagement + department + role + seniority + conditional | D | Form composer engine |
| F0a | Accessible mobile drafts; reuse confirmed answers; manual entry | exists, D | Drafts exist (`src/lib/apply/draft.ts`); reuse in D |
| F1 | Parse PDF, DOCX, text and scans; flag unreadable parts | D | In the browser, so no file is uploaded or stored |
| F1a | Treat files as untrusted; store confirmed facts only; purge originals; keep raw files out of logs and backups | D | Nothing leaves the device but the facts the candidate confirms |
| F2 | Resume A from extracted facts with corrections tracked | D | |
| F2a | Resume B from capability answers, independently | D | |
| F2b | Candidate previews both; recruiters toggle, compare, see versions and verified evidence separately | D | |
| F2c | Never invent or silently verify claims | rule | Verification is a separate, named action |
| F3 | Match competencies against evidence; missing keywords trigger targeted questions | B | Matching engine |
| F3a | Role scenarios, rubrics and follow-ups (procurement: quotes, suppliers, failed delivery) | B | Scenario bank per function |
| F3b | Alternative vacancies explained, opt-in, original application preserved | D | |
| F4 | Portfolio access without passwords; read-only, redaction or private demonstration | B | Portfolio request engine refuses a credential request |
| F4a | Items returned with reason, deadline, reminder and history; human rejection only after a correction chance; technical failures never auto-reject | B, C | |
| F5 | Joining date, timezone, weekly slots, breaks, commitments in the candidate's words; totals validated | B | Availability validator |
| F5a | Separate unticked, versioned, timestamped acknowledgements: schedule, duties, compensation, possible zero incentive, evidence, data use | B, C | Acknowledgement engine (B); stored (C) |

## Operations and delivery

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| O1 | Tracking, corrections, withdrawal, interviews and offers through onboarding | exists | Application stages, interviews, offer letters, onboarding pages |
| O2 | Searchable pipelines, comparison, question banks, approvals, seat controls, analytics, audits, appeals | exists, C | Seat controls are C; the rest exist |
| O3 | Human review for adverse decisions; job-relevant evidence only | rule | No engine in this series rejects anybody |
| O4 | Schedules connected to tasks, response windows, handovers, review, reporting and payroll | later | |
| O5 | Reusable schemas, scoped APIs and webhooks, tenant isolation, least privilege, retention, reversible migrations | C | Each new table ships with a reverse script |
| O6 | Dry-run bulk updates | C | Every bulk seat or status change previews first |
| O7 | Tests: boundaries, concurrent offers, closure and reopening, pay, parsing and deletion, dual profiles, resubmission, permissions, integrations, mobile | B, C, D | Listed in TEST_EVIDENCE.md as they land |
| O8 | Deploy only where authorised; verify live; report counts, published versus blocked, tests, migrations, links, blockers | rule | Each pull request reports these |

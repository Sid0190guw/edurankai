# Recruitment checklist

The recruitment specification, one line per requirement, with its state and the test or page that
proves it. Resume from the first line that is not **done**. Update this file in the pull request that
changes a line.

States: **done** (built and proven by the named test or live check; "done (B)" means the rule and its
read-only screen, with storage or wiring still to come where C is also named), **exists** (already in
the live system before this series, evidence named), **next** (the next pull request), **later** (needs
a stored table or wiring first), **owner** (waits on a decision only the owner can make).

Resume at **C2b-3** (C1, the desk and its stored confirmations and events, C2a, seats taken under a lock and the stored waitlist, C2b-1, one public rule for what is on offer, and C2b-2, a vacancy whose every seat has joined filled on its own behind a switch, with its preview, are done). Planned order: **B** pure engines and read-only surfaces over live data; **C** stored state (seat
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
| S2 | GIRIVON and Everything.support | owner | Neither name exists in the code. `/admin/recruitment/coverage` lists both as products with no department; their departments and descriptions need the owner, and nothing is invented |
| S3 | Future products | exists | Product to department mapping is data (`product-domains.ts`) |
| S4 | Marketplace employers isolated, each configuring headcount, eligibility, pay, hours, workflow | owner | The marketplace (Vrittih) runs outside this repository and reads `/api/jobs-feed`; employer isolation belongs there |
| S5 | Preserve memberships, verification, discounts and examination pathways | rule | Not touched by this series |
| S6 | HRMS central oversight with scoped product access | later | Section gates exist; product scoping of HR screens is C |
| S7 | Map every department, subdomain and role with owners, collaborators, outcomes, skills, tools, licences, assessment, training, supervisor, access, progression | done (B) | `/admin/recruitment/coverage`: per field, the roles lacking it. Licences, training, access and progression have no column on the register and are reported as register gaps, not role gaps (`coverage.ts`, tests in `recruitment.test.ts`) |
| S8 | Report coverage gaps; avoid duplicate roles | done (B) | Same page: roles with gaps, most first, and roles in one department and level whose titles describe the same work. Merging or retiring is the role owner's decision on `/admin/roles/[id]` |

## Internships and publication

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| I1 | One listing per required internship specialisation, 8 seats each | done (C), owner | `/admin/recruitment/specialisations` shows each of the 17 listings as it stands and the exact steps Apply would take (`specialisation-plan.ts`, pure, tested). Apply needs roles.edit, the approver's name, a reason and a ticked confirmation, and refuses if the plan changed since it was read. It creates a missing listing as a draft from the role catalogue (`role-catalog-insert.ts`, the import's own insert), fills an empty mentor line and review criteria, sets 8 seats through the desk's resize, shows 8 positions and publishes, resumes or reopens through the desk, each change in the vacancy history and the audit log (`specialisation-post.ts`). Held and archived listings are left for a person. Nothing is posted until the owner presses Apply |
| I2 | 17 HR specialisations mean 136 seats | done (C) | The plan on `/admin/recruitment/seats` and `/admin/recruitment/specialisations`: 17 lines, 136 seats, counted live. Every specialisation maps to one listing: R13 `employee-relations-intern` and R14 `performance-management-intern` are new catalogue listings. R03 (technical recruitment) and R15 (total rewards) stay close matches, not posted from the page, until the owner confirms them. Titles R13 to R17 are unticked for Apply until a person checks them against authorised role records. The catalogue import on `/admin/roles` inserts any of the 17 as a draft with no seats, never published. Each catalogue entry carries 8 seats, 8 positions, a mentor line and how the work is judged (`src/data/hr-internship-listings.test.ts`) |
| I3 | Publish only openings with work, supervision, budget and compliance confirmed; show blockers for the rest | done (C1), owner | `publicationGate()` per role on `/admin/recruitment/seats` and on each role's desk `/admin/recruitment/seats/[id]`, where a person records each confirmation with a note (`recruit_confirmations`). A requisition approved by two different people also confirms work and budget. Whether a blocked vacancy is refused is the site switch `recruitmentPublicationGate`, off until the owner turns it on; off, the blockers go into the event. Tests: `desk.test.ts` |
| I4 | Never invent openings | rule | Nothing is published by code; an authorised person confirms each listing |
| I5 | 3 to 6 months | done (B) | Terms check per internship on `/admin/recruitment/seats`; the catalogue holds one listing outside the window (8 months) |
| I6 | Exactly 40 hours a week including training | owner | Conflicts with the current internship week in `src/lib/engagement-policy.ts`: six days of six hours (36 hours), set on 2026-12-04, which replaced the earlier 40. `/admin/recruitment/seats` checks every internship at 40 by default and at 36 with one click, and names the conflict; nothing is held or changed until the owner chooses |
| I7 | Unpaid only where lawful and appropriately classified | owner, done (C1) | The fixed rule is that every internship is unpaid except `llm-engineering-intern`. The terms check holds every unpaid listing until a lawful basis is recorded; it is recorded on the role's desk and read by the terms check. Whether a basis holds is the owner's judgement, never the code's. The pay rule is not changed |
| I8 | No experience requirement | done (B) | Terms check flags stated experience (`statedExperienceMonths()`) |
| I9 | No application fees or deposits | exists | `src/lib/application-fee.ts` returns zero for every level |
| I10 | No guaranteed employment | done (B) | Terms check flags a promise of a job, placement or pre-placement offer in the listing text |
| I11 | Mentorship, learning goals, reviews, completion records, withdrawal, grievances | done (B) | Terms check names a missing mentor (`reporting_to`), learning goals (`learning_outcomes`) and reviews (`evaluation_criteria`). Completion certificates come from `/admin/hr/completions`; withdrawal `/portal/applications`, grievances `/careers/hr-support`, appeals `/portal/appeals`, each tested to exist |
| I12 | Hold incompatible terms for compliant revision | done (C1) | The check returns a hold with reasons and it blocks the publication gate (B). The desk puts a vacancy on compliance hold (job status HELD: hidden, not listed, no applications), and releasing it sends an open vacancy back to draft for review (C1) |

## Experience and seniority

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| X1 | Assistant prefers 18 months, no minimum | done (B) | `eligibilityFor()`; the Relevant experience tool on `/admin/recruitment/tools` |
| X2 | Associate and above need 24 verified relevant months plus approved criteria | done (B) | Same engine: verified months only; approved criteria are a separate yes or no |
| X3 | Structured levels, not title keywords | done (B) | `LEVEL_FROM_ROLE` reads `roles.level`; titles are never parsed for seniority |
| X4 | Count paid or unpaid internships, projects, research, freelance, business and other evidenced work | done (B) | Every kind counted when evidenced and relevant |
| X5 | Merge overlapping dates; show hours separately | done (B) | Distinct months, so overlaps count once; hours shown per item, never converted into months |
| X6 | Route uncertainty to review | done (B) | Unverified, undated or undecided items return outcome review with each reason |
| X7 | Direct entry; preserve required licences | done (B) | Direct entry noted when criteria are met; a missing required licence is never waived |

## Vacancy lifecycle

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| V1 | Show total, joined, reserved and available seats | done (B, C2a), C | `/admin/recruitment/seats`, counted from offer letters and the HR register (B); on both offer pages above the letter, from the same engine (C2a, `offer-seat-panel.ts`); on careers pages (C2b-3) |
| V2 | Keep recruiting until approved headcount joins or an authorised admin closes with a logged reason | done (C1) | `applyAction()` refuses a close without an authorised actor and a reason; the desk writes the close and its event in one transaction (`applyVacancyChange()`), and the role editor now asks a reason for PAUSED, CLOSED and ARCHIVED |
| V3 | Time, volume, shortlists and offers never close hiring | done (B), owner | Lifecycle test. Conflicts with today's careers gate, which closes a role at the instant its closing date passes (`effectiveJobStatus()` and `liveRoleClause()`, one rule since C2b-1); the seats page lists every role where the two disagree. Which rule the site follows is the owner's call |
| V4 | Offers reserve seats transactionally; expired or withdrawn release; no overbooking | done (C2a), owner | A reservation is the offer letter itself: sent and not expired, or signed and not yet joined. With the site switch `recruitmentSeatGate` on, an offer that takes a seat is written in one transaction under `SELECT ... FOR UPDATE` on its role, which counts every other holder and refuses when no approved seat is free (`writeUnderSeatLock()` in `src/lib/recruitment/seat-guard.ts`). That covers both offer pages (the admin console and the HR desk) and every way a letter comes to hold a seat: a new letter, a draft sent, an expired letter given a new date, a withdrawn or declined letter sent again (now cleared on the row and kept on its record), and a signed letter reissued to somebody who joined and left early. An offer extended before its letter is refused the same way, and reserves nothing. With the gate on, a count that cannot be made is a refusal: an HR register or requisitions table that fails to read for any reason but its absence refuses the offer rather than counting it short. The switch itself is read strictly: when it cannot be read, the gate is enforced and the refusal says so (`featureSwitchState()` in `src/lib/feature-flags.ts`). An expired, withdrawn or declined letter, and an early leaver, release the seat in the count; the candidate's page refuses to sign or decline such a letter on the server (`signRefusal()` and `declineRefusal()` in `src/lib/offer-clock.ts`), and every reader decides how a letter ended by one rule (`src/lib/offer-end-state.ts`). A person recorded on the HR register with no offer letter is outside the gate: they are counted as a joiner, but nothing stops the record. Off, the default, offers are issued as before and the result says when one went beyond the seats, and why. Whether to switch it on is the owner's call. Tests: `seat-guard.test.ts` (three concurrent offers for one seat: one letter; the driver's savepoint rules), `offer-actions-seats.test.ts`, `offer-seat-flow.test.ts` (the handler and the engine together), `offer-sign-refusal.test.ts` |
| V5 | Waitlist when fully reserved | done (B, C2a), C | `canReserve()` and the distribution decision return the waitlist (B). Stored in `recruit_waitlist` (C2a): a candidate is put on it from either offer page only when every seat is held on an exact count and their application is open (not closed, withdrawn or hired), told on their application thread when they have a portal account to read it (otherwise, or when the note fails, the page says so), and their place closes as offered when a letter takes a seat for them, a revived one included. Both vacancy desks show the order, counting open applications only; a place whose application has since closed is shown apart, to be taken off with a reason. The HR desk shows and removes only the places it handles (at the offer stage and not the viewer's own) and counts the rest. The order is shown, never enforced. Apply on the careers pages taking the waitlist is C2b. Tests: `waitlist.test.ts`, `offer-actions-seats.test.ts`, `desk-post.test.ts`, `offer-seat-flow.test.ts` |
| V6 | Pause, resume, resize, cohorts, replacement, manual reopening | done (C1, C2b-2), owner | The desk runs every action through `applyAction()` and records it in `recruit_vacancy_events` with who, when, from, to and why. Seats from an approved requisition are changed on the requisition. Filled on its own (C2b-2, `src/lib/recruitment/auto-status.ts`): once a day `/api/cron/vacancy-lifecycle` marks a live vacancy filled when every approved seat has a joiner, at most 20 a run, oldest posting first. Each is read again on its own and the switch asked again just before its write, which is the desk's own writer (`applyVacancyChange()`, guarded on the status and the open box exactly as stored) with its line in the history (`auto-filled`, by Vacancy lifecycle) in the same transaction, then an audit row with no user (`recruitment.vacancy.auto-filled`). A vacancy whose closing date has passed, that is overbooked, that has a joiner who finished (completed, concluded, alumni: no cohort boundary is stored, so they may be an earlier intake), or whose seats could not be counted completely is left for a person. Behind the site switch `recruitmentAutoStatus`, off by default and read strictly; turning it on is the owner's call. Replacement after an early leaver is the automatic reopen (V7), which stays dormant. Tests: `auto-status.test.ts`, `desk-post.test.ts`; the whole run on an in-memory Postgres (TEST_EVIDENCE.md) |
| V7 | Reopen automatically only for an active approved shortfall | done (B), dormant | `autoStatus()` test. Nothing reopens on its own in production: `autoStatus()` reopens a filled vacancy only for an approved requisition linked to it (`hiring_requisitions.opened_role_id`), nothing writes that link yet, and the daily run never reopens (C2b-2). The seats page says so; a person reopens a vacancy on its desk |
| V8 | Preserve manual closures and compliance holds | done (B) | `autoStatus()` never moves a closed, paused, draft or held vacancy |
| V9 | 8 seats with 3 joined leaves 5 to fill | done (B) | `seatCounts()` test and the same case through `assessVacancy()` |
| V10 | Sync status, dates and counts across web, apps, dashboards, APIs, job feeds, JobPosting markup and sitemaps | done (C2b-1), C | One rule decides whether a posting is on offer: `is_open` true, the status PUBLISHED or unmarked, and the closing time not yet come. It is written once in SQL (`liveRoleClause()`, `publicRoleClause()`) and once in JS (`effectiveJobStatus()`, through `roleIsLive()`), in `src/lib/xscale/public-role.ts`, with the stored status read the same way on both sides (trimmed, upper-cased, empty read as unmarked, ON_HOLD read as HELD). Every public surface asks it: the careers listings and counts, the department, division and venture counts, the job page and its related roles, /apply (the step-2 list, the precheck and step 6), forms linked to a posting (the form page and its submission), site search, the jobs feed, the posting API, both sitemaps, IndexNow and the referral list. Admin screens keep their wider views on purpose. Seat counts on careers pages are C2b-3. Tests: `public-role.test.ts`, `careers-public-api.test.ts`, `roles-ext-status.test.ts`, `taxonomy.test.ts`, `product-domains.test.ts`, `sitemap.test.ts`, `submit.test.ts`; the SQL and the JS compared row by row on an in-memory Postgres (TEST_EVIDENCE.md) |
| V11 | Remove closed opportunities from active distribution | done (C2b-1) | A posting that is closed, paused, filled or held, whose "Open for applications" box is unticked, or whose closing time has passed leaves the listings, search, the jobs feed (so the mirror board takes it down), the sitemaps and IndexNow's list of open jobs, and its own page says it is closed and takes no application. A draft, a posting awaiting approval, an archived one and one on hold have no public page: the job page sends people to the notice and the posting API answers 404. IndexNow no longer sends the addresses of postings awaiting approval or on hold |
| V12 | Never fake freshness | exists | `src/lib/job-posting.ts` dates come from the record, not the clock |

## Compensation and accountability

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| C1 | Before Apply: responsibilities, schedule, acceptance criteria, approved pay range for paid roles | done (B), C | `disclosureBeforeApply()` per role on `/admin/recruitment/seats`, its gaps counted as publication blockers (B); shown on the careers page (C). No role stores how its work is judged, and no paid role stores an approved range yet |
| C2 | Multiple current sources with links, dates, currency, period, confidence, review date | done (B), C | The pay package tool needs at least three sources, each with a link, the date it was observed, currency, period, value and the researcher's confidence, plus a review date for the band; low confidence holds it. Stored sources (C). Figures are researched and entered by a person, never generated |
| C3 | Flag stale bands; hold unsupported figures | done (B) | Pay package tool: under three sources is refused, a source over a year old is stale, a mixed currency or period is refused |
| C4 | Separate fixed, variable (including zero), commission, benefits, target and attainable maximum | done (B) | `PayPackage` and the pay package tool; variable that can be zero says so |
| C5 | Show unpaid status prominently | exists | `publicCompensation()` in `src/lib/compensation-text.ts` |
| C6 | Task weights, evidence, deadlines, reviewer, partial credit, quality and payout rules defined in advance | done (B) | `planProblems()` refuses a plan missing any of them, or written after its period started |
| C7 | Zero qualifying delivery may mean zero variable incentive | done (B) | `incentivePayout()` test |
| C8 | Protect earned wages and statutory rights; never erase earned pay | done (B) | The incentive engine touches variable pay only; fixed and time pay are outside it |
| C9 | Independent contracts: milestone fees, acceptance, revisions, settlement disclosed | done (B) | `contractProblems()` and the contract tool |
| C10 | Record blockers, approved time, controllable work, review, appeal and corrections | later | Uses the accountability engines in `src/lib/hrms/accountability.ts` once stored |
| C11 | Existing warnings integrated with human review | exists | Warnings and conduct register at `/admin/hr/warnings` and `/admin/hr/flags` |
| C12 | No penalties for external delays or off-slot responses | done (B) | External delay moves the deadline; an off-slot response never reduces a payout (test) |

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
| F3 | Match competencies against evidence; missing keywords trigger targeted questions | done (B) | `matchCompetencies()` and the skills tool: each gap gets a follow-up question |
| F3a | Role scenarios, rubrics and follow-ups (procurement: quotes, suppliers, failed delivery) | done (B) | `scenariosFor()`: the procurement set, and four equivalent lenses built from any role's responsibilities, each with a four-anchor rubric |
| F3b | Alternative vacancies explained, opt-in, original application preserved | D | |
| F4 | Portfolio access without passwords; read-only, redaction or private demonstration | done (B) | `requestProblems()` refuses a request for a password or login |
| F4a | Items returned with reason, deadline, reminder and history; human rejection only after a correction chance; technical failures never auto-reject | done (B), C | `portfolioStatus()` and its tool (B); stored history and reminders (C) |
| F5 | Joining date, timezone, weekly slots, breaks, commitments in the candidate's words; totals validated | done (B) | `checkAvailability()` and the availability tool |
| F5a | Separate unticked, versioned, timestamped acknowledgements: schedule, duties, compensation, possible zero incentive, evidence, data use | done (B), C | `checkAcknowledgements()` refuses blanket consent, outdated versions and ticks before the form was shown (B); stored (C) |

## Operations and delivery

| ID | Requirement | State | Evidence or plan |
|---|---|---|---|
| O1 | Tracking, corrections, withdrawal, interviews and offers through onboarding | exists | Application stages, interviews, offer letters, onboarding pages |
| O2 | Searchable pipelines, comparison, question banks, approvals, seat controls, analytics, audits, appeals | exists, C | Seat controls: the vacancy desk (C1), the seat gate on offers and the waitlist (C2a), and the vacancy lifecycle's automatic filled with its always-on preview (C2b-2). Turning any site switch on or off now writes an audit row with who, the value before and after (`src/lib/feature-flag-change.ts`, C2b-2). The rest exist |
| O3 | Human review for adverse decisions; job-relevant evidence only | rule | No engine judges a candidate. The hiring clock (O9) closes an application only for time, only after the owner switches it on, tells the candidate it is not an assessment, and leaves a reply that a person reads |
| O4 | Schedules connected to tasks, response windows, handovers, review, reporting and payroll | later | |
| O5 | Reusable schemas, scoped APIs and webhooks, tenant isolation, least privilege, retention, reversible migrations | done for every table so far, C | Each new table ships with a reverse script: `db/recruitment-rollback.sql` (C1), `db/recruitment-waitlist-rollback.sql` (C2a) and `db/hiring-deadlines-rollback.sql` (the hiring clock, added in C2a). Each is off until its `confirm` is set |
| O6 | Dry-run bulk updates | done (C2b-2), C | The one bulk status change, the vacancy lifecycle, previews first and always: `/admin/recruitment/seats` shows what the daily run would fill and what it leaves for a person (two tiles, the filter `?show=auto` and each role's sentence) from the same `decideAutoStatus()` over the same reads the run makes, whether the switch is on or off, and `/api/cron/vacancy-lifecycle?dry=1` reports the same counts without writing or recording a run. Any later bulk seat or status change previews first the same way |
| O7 | Tests: boundaries, concurrent offers, closure and reopening, pay, parsing and deletion, dual profiles, resubmission, permissions, integrations, mobile | B, C, D | B: boundaries, closure and reopening, pay, permissions of the lifecycle. C2a: concurrent offers against a fake database whose `FOR UPDATE` waits as Postgres's does and whose transactions keep the driver's rules (a failed statement rolls the whole transaction back unless it ran in a savepoint), and the offer handler end to end over the same fake. C2b-2: every decision of the automatic filled, and the daily run against a fake database (the exact write and its guard, a changed decision on the re-read, a stale write, the per-run limit, the switch turned off or unreadable mid-run), then the whole run on an in-memory Postgres. Listed in TEST_EVIDENCE.md as they land |
| O8 | Deploy only where authorised; verify live; report counts, published versus blocked, tests, migrations, links, blockers | rule | Each pull request reports these |
| O9 | Hiring completed within 15 working days up to mid level and at most 28 up to C level, by position order and priority, or closed automatically (owner, 2026-12-26) | done, owner | `src/lib/recruitment/hiring-deadlines.test.ts` and `hiring-deadline-rule.test.ts`; `/admin/recruitment/deadlines`. Closes an application, never a vacancy, so V3 is unchanged. Off until the owner switches it on |

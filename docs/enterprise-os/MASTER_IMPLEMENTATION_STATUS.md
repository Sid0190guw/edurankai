# Master implementation status

States: **Done** (verified live or by a named test), **Partial** (some parts verified, the rest listed
in REMAINING_WORK.md), **Not started**, **Owner** (waits on a decision only the owner can make).

Last updated: 2027-01-02.

| Phase | Scope | State | Evidence |
|---|---|---|---|
| 0 | Finish earlier authorised work | Done | Pull requests #58, #59, #60 and #61 merged; #1 closed after its useful part was integrated in #59. One local SAMARTH rewrite is held because it conflicts with live content and owner rules (Owner). |
| 1 | Audit of the existing system | Partial | Seven audits, kept outside the repository because they name open defects. Public summary: `docs/audit-2026-12-04-market-readiness.md`. |
| 2 | Universal role and capability framework | Partial | `src/lib/hrms/catalogue.ts`: 22 proposed role templates with skills, duties and request-only features, and an access diff in which a duty never grants access. Shown at `/admin/hr/operating-model`. Not yet stored in the database. Enforcement stays with `src/lib/auth/permissions.ts` and `registry.ts`. |
| 3 | Organisational hierarchy and authority | Partial | Existing organisation graph with effective dates (`src/lib/org-graph.ts`). Operations coordinators (`ops_coordinator`, `org.assign`) record department heads and reporting lines from `/portal/organization/assign` through the console's writer, with refusals in `src/lib/workforce/org-desk-rule.ts`. Tests: `org-desk-rule.test.ts`, `org-desk.test.ts`. Authority types are not yet modelled. |
| 4 | People and Culture workspaces | Partial | The HR desk in the portal (`/portal/hr`): register, working record, today's attendance and what is coming due, banded at 90/60/30/15/7/1 days, with leave decided on `/portal/approvals`. Opened by `employee.manage`; the new `hr_staff` role holds it without the admin console. The HR lead (`hr_lead`, `hr_desk.grant`) gives and takes back the desk at `/portal/hr/access`. An applied conversion on `/admin/hr/promotions` ends an internship (`src/lib/auth/intern-signals.ts`). Tests: `src/lib/workforce/hr-desk.test.ts`, `desk-access-rule.test.ts`, `desk-access.test.ts`, `src/lib/auth/intern-signals.test.ts`. The role templates R01 to R17 are still proposals; titles R13 to R17 need an authorised record before use. |
| 5 | Supervisory workspaces | Partial | Engagement portals and people-under scoping (`src/lib/workforce/`). |
| 6 | Consent-based availability | Partial | A candidate's availability in their own words, totals validated, and separate unticked versioned acknowledgements (`src/lib/recruitment/availability.ts`, `acknowledgements.ts`; tools at `/admin/recruitment/tools`). Not yet stored. |
| 7 | Task fields and independent timestamps | Partial | `src/lib/hrms/time.ts` separates waiting from in-shift response and merges overlaps. Not yet wired to task records. |
| 8 | Partial completion; claimed, verified and accepted | Not started | |
| 9 | External dependencies are never individual negligence | Partial | `classifyFailure()` treats an external cause as a genuine blocker. Advisory, not stored. |
| 10 | Interview centre | Partial | Existing interview pages. Slot, panel and reviewer-capacity engines at `/admin/hr/operating-tools`. |
| 11 | Seniority framework | Partial | Evidence-weighted seniority engine, and relevant-experience counting by structured level: Assistant prefers 18 months, Associate and above need 24 verified (`src/lib/recruitment/experience.ts`). |
| 12 | Compensation | Partial | Benchmark, time-pay and ledger arithmetic, pay packages in their parts, incentive plans fixed in advance and contracts, as checks only (`src/lib/hrms/pay.ts`, `src/lib/recruitment/compensation.ts`). No live payroll change without professional validation. |
| 13 | Accountability | Partial | Preparation check, failure classification and an escalation window that triggers a review, never a sanction. Advisory, not stored. |
| 14 | Reputation and contribution | Not started | No public ranking and no opaque score, by rule. |
| 15 | Provider-independent HR intelligence | Partial | Existing `src/lib/hr-intelligence`. Not reviewed in this series. |
| 16 | Universal integration | Not started | |
| 17 | Interface redesign | Not started | |
| 18 | Security, audit and approvals | Partial | #59 added write checks to 21 admin pages and hardened the backup route. Turning any site switch on or off at `/admin/feature-flags` writes an audit row with who, the value before and after (Recruitment C2b-2, `src/lib/feature-flag-change.ts`). |
| 19 | Database completeness | Partial | `/admin/setup` creates module tables (#58). The owner presses **Create module tables**; until then some tables are absent in production. |
| 20 | Forty end-to-end acceptance tests | Not started | |
| 21 | Tracker documents | Done | This folder. |

## Directive XX: Meet, Calendar, Forms

Traced requirement by requirement in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first
audit 2026-12-26). Built so far: the owner's hiring deadline rule (XX-H, #81), closing nothing until the
owner switches it on; and calls of two to five people that hold up (XX-1), with a relay as an optional
connector the owner can configure (XX-2). A forwarding server for larger calls (XX-2) and transcription
(XX-3) wait on owner decisions that involve spending (AD-4).

## Directive XXI: workforce demand, intake, HR-controlled onboarding, deployment

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first audit 2026-12-27): of 54
sections, 44 partly built and 10 not started; none is finished. Parts exist across requisitions,
applications and their sources, the HR desk, onboarding completion, transfers and the organisation
desk. Slice 1, intake integrity, is done: two requests for one form at the same moment store one
application (`src/lib/one-form.ts`). The second is answered with it when it reads the form before the
first has spent it, and on step 6 and the paid path when it reads it after. A linked form holds one
lock per person (`src/pages/api/forms/submit.ts`). Two forms for two roles at the same moment, a linked
form sent while a form on /apply is being turned into an application, two copies of one form written by
two presses, and a failed look for an existing application can still leave two; they are in
[REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits"), and the proof is in
[TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("One form, one application").
Order: [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md).

## Directive XXII: credentials, leadership recommendations, decision log, founder governance

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first audit 2026-12-27): of 48
sections, 36 partly built and 12 not started; none is finished. Parts exist across certificates and
their verification pages, HR letters, completion certificates, the governance ledger and the founder
console. The first slices are the decision registry (AD-6), then the integrity of issued documents.
The registry's spine (B1) is built (#92). It holds the 42 categories and the 18-state lifecycle as
rules, a writer that only appends, one hash chain with a check from its first row, and triggers that
refuse UPDATE, DELETE and TRUNCATE. Its tables need **Create module tables** on `/admin/setup`, or
`db/decision-registry.sql`; the proof is in [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("The decision
registry's spine"). B2 (#93) records the six decisions the AI boundary reserves for a
person (hiring, rejection, termination, promotion, compensation, discipline) in it, with the
recommendation cited by id, overrides with their reason and review date, and whether each was carried
out; nothing writes `ai_human_decisions` any more. Nothing calls those guards yet and the registry is
switched off, so no section moves: B3 brings the first live writes and the switch's catalogue row. The
proof is in [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("The six decisions in the registry").
Order: [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md).

## Directive XXIII: employee journey, people care, organisational needs

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first audit 2026-12-27, from the
repository only): of 55 sections, 43 partly built, 10 not started and 2 tested but not yet deployed; none is
finished. Parts exist across
the person event log (`hr_events`), the onboarding journey, leave, the helpdesk, the skill matrix,
development plans, separation and settlement. The HR partner register (J1, #94) records each person's primary,
secondary and escalation HR partner, by department, team or person, as information only. The requirement registry
(N1, #95) is the one register of organisational requirements: 22 categories, about a person, a
position, a team, a project, a department or the whole organisation, routed from the organisation graph, through
fourteen states to a recorded outcome, and seen only by the people named on it. Requisitions, procurement requests,
helpdesk tickets and development plans keep their own registers and link to it. Both need **Create module tables**
on `/admin/setup`; the proof is in [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("The HR partner register", "The
requirement registry"). Two access defects found by the audit are held in the owner's
private audit register and are fixed, with the owner's approval, before the slices that depend on them
(L2 and E4). After N1 the three lists follow their own dependencies. Order: [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md), "Directive XXIII".

## Directive XXIV: documents into execution, onboarding forms, the workforce desk, notifications

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first audit 2027-01-01, from the
repository only). Of 49 sections, 32 are partly built and 17 not started; none is finished.

What exists is in pieces:

- the forms platform;
- the onboarding journey and packs;
- the organisation structure's writers;
- the task engine, with its time rules (#101 to #104);
- Web Push and the portal notices;
- the company's own mail server, with its credentials encrypted;
- inbound polling and routing;
- two reading tools that run in the browser.

What is missing: nothing reads an organisational document into proposals; tasks send no notice of any kind; and
nothing gathers the people without a lead or a task into a list someone works from.

Copies of mail to a personal address (#105) and the question at sign-in (#106) meet XXIV-38 the way it asks when
delivery is all that is needed: a verified address, and no mailbox permission.

Order: [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md), "Directives XXIV and XXV".

## Directive XXV: professional discovery, team readiness, workspaces people can finish their work in

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (first audit 2027-01-01, from the
repository only). Of 47 sections, 37 are partly built and 10 not started; none is finished.

- **Profiles** are kept in several places: the person's own profile, the applicant profile, the skill matrix with its
  sources, the self-view of the intelligence record, and the capability twin. None records interests, aspirations or
  the person's own understanding of their role.
- **Recruitment** is kept apart from placement. The receiving leader has no assessment, acceptance or induction of
  their own.
- **Navigation:** the console has a command palette that respects permissions; the portal does not.
- **HR work:** the HR desk and the HR Workbench together cover part of what the directive lists.

Order: the same section of the build plan.

## The personal mailbox specification

Traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md). Of 7 sections:

- 4 are partly built;
- 2 are deployed and not yet verified in use: the limits and costs (PM-6), and every official notice in both
  places (PM-3, since #108);
- 1, the sending connection, is not started. It is owner decision 4 in the build plan, and AD-10 explains why.

Built so far:

- copies of each person's mail, sent to a personal address they prove with a code (#105);
- a question at sign-in, with a way to say "none" (#106);
- each person's EduRankAI notices, sent to the same address: whole for routine work, and for everything else only
  that a notice is waiting, with a link that needs sign-in (MAIL2, #108).

All three are behind switches that ship off. #105 and #106 were checked live while signed out; #108 is checked the
same way once it is deployed.

Next: Recruitment C3, then FORM1.

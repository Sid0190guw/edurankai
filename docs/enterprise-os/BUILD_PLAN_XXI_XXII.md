# Build plan for Directives XXI and XXII

The order the two directives are built in, one pull request per slice. Each slice is finished,
reviewed, merged and checked on the live site before the next starts. Where each requirement stands is
in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); the texts are
[21_APPLICANT_INTAKE_HR_ONBOARDING.md](21_APPLICANT_INTAKE_HR_ONBOARDING.md) and
[22_CREDENTIALS_LEADERSHIP_DECISION_INTELLIGENCE.md](22_CREDENTIALS_LEADERSHIP_DECISION_INTELLIGENCE.md).

Drafted 2026-12-27 from the repository only. The two directives are large: together forty-nine
pull-request-sized slices (29 for XXI, 20 for XXII), many of which wait on an owner decision listed below. The two lists are
interleaved by dependency, not run one after the other: intake integrity (XXI slice 1) first, because
it is a known fault in what exists; then XXII's decision registry (B1, B2), because requisition
approvals, onboarding approval, assignments and credentials all record into it; then the two lists in
their own orders.

Rules every slice keeps: no new behaviour that people see without a switch that ships off; no table
created on a request (AD-2); no change to who can see or do what without the owner's approval (AD-1);
no building on `tal_*` or `tos_*` until the owner picks one; automated scoring and recommendations
advise and a person decides; no document uploads beyond the profile photo (links instead).

## Directive XXI: build order

Each slice is one pull request, testable without a database: pure rules under vitest, SQL run on the
local in-memory Postgres (PGlite) as Recruitment C2b did, page templates through `astro check` and the
safe local render. Any slice that changes what people see ships behind a new switch in
`src/lib/feature-flags.ts`, off, with an always-on preview where it decides anything. New tables come as
an additive `db/*.sql` with a reverse script and a row in `src/lib/bootstrap-modules.ts`, never DDL on a
request. Nothing is built on `tal_*` or `tos_*`.

1. **Intake integrity (XXI-9, XXI-12).** One stored application per form submission under concurrent
   requests (recorded in REMAINING_WORK.md, "Known limits"); the re-application fix in
   `materialiseFromIntent()` and `payment-effects.ts` is merged (#87). Extends `/api/forms/submit`,
   `src/lib/fee-waiver.ts`, `src/lib/payment-effects.ts`, `src/lib/reapply-eligibility.ts`. Tested with
   the driver-faithful fake database (the `seat-guard.test.ts` pattern) and on PGlite.
2. **Requisition data model (XXI-2, XXI-4, XXI-12).** Additive columns on `hiring_requisitions`
   (department id, team, position, project, qualifications, experience, deliverables, duration,
   relevance period, reporting authority, priority, evidence links, origin), an append-only
   `hiring_requisition_events` table, and the requisition-to-position and requisition-to-vacancy links,
   written when a vacancy is created from an approved requisition. A pure field rule
   (`src/lib/recruitment/requisition-rule.ts`) pre-fills from `org_teams`, `org_positions` and the
   requester. Extends `src/lib/hr-requisition.ts`, `src/lib/org-structure.ts`. Tests: the rule, the SQL on
   PGlite, a reverse-script check.
3. **Raise and approve (XXI-1, XXI-6).** "Request people" in the lead portal for people with others
   under them, and approval through the existing `recruitment` chain of `src/lib/workflow.ts` with HR,
   finance and leadership rungs and the revise, clarify and conditional outcomes stored as events.
   Extends `src/lib/workflow.ts`, `src/lib/workforce/people-under.ts`, `/portal/lead`, `/portal/approvals`.
   Owner approval needed (who raises, who signs). Tests: routing and refusals as pure tests, the
   workflow over the fake database.
4. **Requisition to vacancy and publication rules (XXI-4, XXI-7).** Create or link a vacancy from an
   approved requisition, its headcount becoming the seats `vacancy-register.ts` already reads; scheduled
   publication and expiry; internal-only visibility; a material change to pay, engagement or duties sends
   the posting back for renewed approval. Extends `src/lib/recruitment/desk-post.ts`, `desk.ts`,
   `src/lib/xscale/public-role.ts`. Off switch with a preview on `/admin/recruitment/seats`. Tests: the
   lifecycle planner, the public rule compared row by row on PGlite.
5. **Distribution records (XXI-8).** A publication record per vacancy and channel (channel, external
   posting id, status, who, when) and assisted exports (AICTE fields from `src/lib/role-aicte.ts`, CSV for
   agencies and placement cells); no channel reported as published without the person entering its
   external id. Extends `src/lib/job-posting.ts`, `/api/jobs-feed`. Tests: export shape, the record rules.
6. **Internal first (XXI-3, XXI-35, XXI-36).** An advisory check on each requisition: people who could be
   promoted, moved or temporarily assigned, each with its reasons from `src/lib/match.ts`, never a score;
   internal openings and a way for employees to register interest. Extends `src/lib/match.ts`,
   `src/lib/horizon/role-compare.ts`, `src/lib/hr-lifecycle.ts`. Off switch. Tests: pure, with synthetic
   people and requirements.
7. **Provenance and source counting (XXI-13).** Source on form-linked and staff-created applications,
   source counts taken from submitted applications, and import provenance (external id, campaign,
   posting id, import date, importer). The storage for provenance waits on the stack decision; the
   first two parts do not. Extends `src/lib/application-sources.ts`, `/api/forms/submit`. Tests: pure and
   PGlite.
8. **Staff bulk intake (XXI-10).** One shared create-application function extracted from
   `/admin/applications/new`, then CSV and XLSX read in the browser, a preview with per-row validation,
   duplicate detection by `reapply-eligibility.ts` and `proposedLinks()`, and a reconciliation list.
   Off switch. Tests: parser and validator fixtures, duplicate cases, the create function on PGlite.
9. **Resume extraction (XXI-11).** Recruitment D's in-browser parsing on the engines behind
   `/portal/tools/extract` and `/portal/tools/ocr`; every extracted fact marked certain or uncertain and
   confirmed by the candidate or HR; nothing uploaded. Off switch. Tests: synthetic resume text fixtures,
   "never invents a qualification" cases.
10. **Identity linking (XXI-12, XXI-14).** An HR screen over `proposedLinks()`, `linkIdentity()` and
    `unlinkIdentity()` in `src/lib/person-spine.ts`, and a candidate path that proves an address before a
    staff-created or imported application joins their account. Owner approval needed. Tests: the
    no-auto-link rule, the address proof, the reversal.
11. **HR queues and allocation (XXI-15, XXI-16, XXI-17).** Recruitment queues (new, imported,
    unassigned, assigned, screening, shortlist, interview, offer, documents, pre-onboarding) as views over
    `applications` and its stages; assignment of a handler on `assigned_reviewer_id` with an audit row; a
    pure recommendation by department, workload and priority; an alert for an unassigned application;
    each step an owned, dated item. Extends `/admin/applications`, `src/lib/hiring/`,
    `src/lib/recruitment/hiring-deadlines.ts`, `src/lib/employee-tasks.ts`. Owner approval needed for the
    portal desk. Tests: queue filters, the recommender, refusals.
12. **Pipelines (XXI-18).** Per-role stage templates on `src/lib/application-stages.ts`, or adoption of
    a chosen stack. Blocked on the stack decision.
13. **Interviews (XXI-19).** After XX-8, XX-10 and XX-13: interviewer suggestions with reasons, slots from
    the availability and booking engines, a Meet room, a calendar entry and reminders per round.
    Extends `src/lib/interview-feedback.ts`, `src/lib/calendar-hub.ts`, `src/lib/meet-schema.ts`.
14. **Candidate communication (XXI-20).** Every candidate email through XX-17's outbound record with its
    delivery result, shown in the application thread. Extends `src/lib/email.ts` callers,
    `application_messages`.
15. **Offers against requisitions (XXI-21).** An offer outside the approved requisition's band,
    engagement or headcount is refused, behind a switch like `recruitmentSeatGate`. Extends
    `src/lib/hr/offer-actions.ts`, `src/lib/recruitment/seat-guard.ts`. Tests: the offer handler over the
    fake database (`offer-seat-flow.test.ts` pattern).
16. **Onboarding by position and the pool (XXI-22 to XXI-25).** Position as a second key on journey
    templates and packs; one approval record (assigned HR, checklist, verifier, policy versions,
    signatures, dates); a pure classifier for the seven pool states. Extends
    `src/lib/onboarding-journey.ts`, `src/lib/onboarding-packs.ts`, `src/lib/hire-completion.ts`,
    `src/lib/workforce/hr-desk.ts`. Off switch; owner approval for the portal timing. Tests: pure.
17. **Availability engine (XXI-38 = XX-8).** Capacity from schedule, tasks, meetings, leave and existing
    allocations, never from presence. Extends `src/lib/calendar-hub.ts`, `src/lib/hrms/capacity.ts`.
    Tests: pure, with overlapping commitments.
18. **Assignment proposals (XXI-30 checks, XXI-34, XXI-37).** An `org_assignment_proposals` table with
    the fifteen states and effective dates, closing into `org_employee_assignments` through
    `assignEmployee()` in one transaction; a pure validation chain for steps 1 to 12 (authority,
    eligibility, seat, competencies, clearance, existing assignments, capacity from slice 17, reporting
    line, budget, approvals) and allocations that never exceed one person's time. Extends
    `src/lib/org-structure.ts`, `src/lib/org-graph.ts`. Owner approval needed. Tests: each refusal pure,
    the transaction on PGlite.
19. **Acceptance and acknowledgement (XXI-32, XXI-33).** The receiving leader accepts, asks, proposes
    another date or position, or declines with a written reason, with a deadline and escalation through
    `src/lib/workflow.ts`; the person sees and acknowledges the assignment and consents to material
    changes. Pages in `/portal/lead` and the person's portal. Off switch. Tests: state transitions, the
    reason requirement.
20. **Assignment Desk, without dragging (XXI-25, XXI-27, XXI-28, XXI-29).** Server-paged baskets built
    from `org_teams`, `org_positions` and `departments`, personnel cards on the existing field allow-lists,
    and buttons and forms that create slice 18 proposals; the views listed in XXI-27 over the same reads.
    Off switch. Tests: view models pure, `astro check`, the allow-list test.
21. **Drag-and-drop and bulk (XXI-26, XXI-30, XXI-31).** The drag gesture submits the same proposal as the
    form; multi-select and cohorts with a preview of capacity, reporting lines, permissions and budget,
    each person validated alone. Off switch. Tests: a browser check on synthetic data, the bulk preview.
22. **Activation (XXI-39, XXI-41).** After onboarding, approvals and acceptance, one idempotent run that
    records each step (reporting line through `setReportingLine()`, position features, groups, calendar,
    notices) like `hire-completion.ts`, and tells the receiving leader the person is ready; a
    task-request when no task exists. Owner approval needed. Tests: idempotence and partial failure
    leaving no access.
23. **Team workspace (XXI-40).** One page per team over what slices 18 to 22 record and the existing
    tasks, calendar and groups. Extends `/portal/team`, `/portal/lead`.
24. **Transfers and handover (XXI-43, XXI-44).** A transfer proposed from the desk becomes
    `requestTransfer()`; a handover list of open tasks, pending approvals, groups and grants for transfer,
    suspension and exit. Extends `src/lib/hr-lifecycle.ts`, `src/lib/hr-separation.ts`.
25. **Accountability, planning, governance, metrics (XXI-42, XXI-45, XXI-46, XXI-47).** One
    metric-definition module (time to screen, interview, offer, onboard, assign, accept, first task;
    source effectiveness; responsiveness), aggregate and suppressed below `MIN_GROUP`, with delays
    attributed to the step's owner as advice; one governance page linking the existing ones. Extends
    `src/lib/hrms/hiring-analytics.ts`, `src/lib/analytics-domains.ts`. Tests: definitions pure.
26. **Approval configuration (XXI-48).** A register of who may do each listed act, by scope, date and
    amount, on the existing roles, graph edges and delegation. Owner approval needed for each entry.
27. **Privacy (XXI-49).** Applicant notice versions, a retention schedule with a dry-run purge preview,
    correction requests. Owner decision on periods.
28. **APIs and events (XXI-50).** Scoped keys on `src/lib/api-keys.ts`, endpoints and activation events,
    OpenAPI on `/developers`. Owner approval needed.
29. **Scale and end-to-end (XXI-51, XXI-52).** Virtualised boards, asynchronous imports on
    `src/lib/job-queue.ts`, load and multi-account runs on the local in-memory database with synthetic
    data.

XXI-0 and XXI-53 are kept by every slice.

## Directive XXI: owner decisions needed

1. Which recruitment stack carries configurable pipelines, provenance and imported applicants: `tal_*`, `tos_*`, or neither, extending `applications`.
2. Who may raise a workforce requirement and who signs each approval stage (HR, finance, leadership, legal), and whether requisitions move onto the workflow engine's `recruitment` chain.
3. Whether the employee portal should open only once HR marks onboarding complete, rather than when the employee record is created at hire.
4. Whether one person may hold more than one active application at a time, which the current rule forbids.
5. Whether resumes, CSV or XLSX files and email attachments may ever be uploaded, or must stay parsed in the browser under the links-not-uploads rule.
6. Which outside channels to publish to and receive from (AICTE, job boards, agencies, placement cells), through which official API or agreement and at what cost, and whether their names may appear in user-facing copy, which the project rule forbids today.
7. Whether the portal HR desk may see and work the applicant pool, which it cannot today.
8. Who may propose, accept and activate team assignments, and whether an accepted assignment may change reporting lines and open permissions without a further step.
9. Whether a transfer must also be approved by the head of the receiving department.
10. Which legal entities, businesses and security-clearance levels exist, since none is modelled.
11. What counts as recruitment cost and where it is recorded.
12. Retention periods and the deletion procedure for applicant records.
13. Whether to fund a separate test environment with its own database for multi-account end-to-end and load tests.
14. Whether interview recordings and transcripts are wanted, which waits on the storage and speech-to-text choice in AD-4.

## Directive XXII: build order

### The decision registry's spine

`hgov_decision_log` (`src/lib/horizon/governance/ledger.ts`, `src/lib/horizon/governance/schema.ts`) becomes the spine of
the Universal Decision Registry. The other pieces feed it by pointer and are never copied into it. It is the right base for five reasons:

- It is the only piece whose subject is generic (`subject_kind`, `subject_id`, `subject_scheme`) and tagged with an
  organisation (`organisation_id`). That lets it hold product, strategic, policy and configuration decisions for every business,
  not only decisions about employees or applicants.
- It refuses a decider who is not a real, active user, and it requires a written reason.
- It was designed append-only, with no update path.
- It already links to the recommendation log (`recommendation_ref`) and to the engine version registry (`engine_version`, `hgov_engine_version`).
- `/admin/governance/audit` already reads it. That page is the "who, when, why, which version, what human action followed"
  answer the directive asks for.

Two things to respect. `ledger.ts` belongs to the multi-agent HORIZON build, so it is extended with new exports only and the
contracts of existing functions do not change. Its `agreed_with_system` column is `NOT NULL`, and it has to accept a null for decisions
that no recommendation preceded. That takes one additive `ALTER`, which the owner runs.

How each existing piece maps onto it:

- **`audit_log`** (`src/lib/audit.ts`) stays the Action Log of XXII-25 and the sink for permission grants. It is never the spine:
  it has about 454 callers of every level of importance, no rationale, no authority and no lifecycle, and XXII-25 forbids loading one
  table with every event. Its rows carry the same correlation id as the decision they belong to.
- **`workflow_instances` / `workflow_steps`** (`src/lib/workflow.ts`) supply the approval chain. When an instance settles, it
  writes one spine row that names the instance:
  - The required chain is the route resolved and fixed when the instance started.
  - The actual chain is the steps with their `acted_via`: `routed` (the named approver), `delegate` (someone standing in through an
    active `temporary_delegate` edge from `src/lib/delegation.ts`) or `capability` (standing authority from the permissions layer). That field
    answers "under which authority".
  - The steps are read by id, never copied.

  The workflow tables cannot be the spine: they cover routed approvals only, a decision taken by one person has no instance, and the
  note on a step is optional.
- **`hiring_decisions`** (`src/lib/hiring-decision.ts`) stays the domain record for hiring: it keeps the snapshot of the report the
  decider saw, the feedback to the candidate and the stage move. `recordFinalDecision()` also writes a spine row with
  `record_ref = hiring_decisions:<id>`, and its supersede chain becomes the spine's `superseded` transition. Its
  `application_id NOT NULL` makes it specific to hiring.
- **`ai_recommendations`** (`src/lib/ai-boundary.ts`) becomes the Recommendation Log of XXII-25, and spine rows point to it through
  `recommendation_ref`.
- **`ai_human_decisions`** is retired as a store: nothing writes to it, its subject columns are fixed, and it allows only six
  kinds of decision. The table is kept, with nothing written to it. Its rule that an override needs a reason moves into the spine's rules, and
  `withHumanAuthority()` and `requireHumanDecision()` write spine rows instead. This also removes the two functions that are both
  exported as `recordHumanDecision`.

### Slices, in dependency order

Each slice is one pull request, testable without a database. Any slice that changes what people see ships behind an off switch on
`/admin/feature-flags`, where every change of a switch is already audited.

1. **B1. The decision registry spine.** Covers XXII-21, 23, 24, 25 and part of 29.
   - Adds:
     - Additive columns on `hgov_decision_log`: `decision_key` (one decision across its rows), `category`, `title`, `state`,
       `correlation_id`, `record_ref`, `workflow_instance_id`, `acted_via`, `override_of`, `evidence_refs`, `policy_version`,
       `effective_at`, `review_due_at`, previous, proposed and final state references, `content_hash` and `prev_hash`.
     - A pure `src/lib/decisions/registry-rule.ts`: the categories of XXII-22 as data, the lifecycle of XXII-24 as a transition
       map in the same shape as `canTransition()`, which fields each category requires, and the reason rule for consequential
       decisions and overrides.
     - A new writer `recordDecisionEvent()`, exported from `ledger.ts`, that appends rows and never updates them.
     - A trigger that refuses updates and deletes, in the `mailapi_audit_guard` pattern.
     - Chain hashing through `contentHash()` and `chainHash()` in `src/lib/mailgov/audit-chain.ts`.
     - A setup module plus `db/decision-registry.sql` and its rollback script.
   - Extends: `ledger.ts`, the governance schema, `src/lib/bootstrap-modules.ts`.
   - Off switch: nothing writes until `decisions.registry` is switched on.
   - Tests: the pure rules (every transition and refusal; chain verification against a tampered row); the writer against a
     database fake that records every statement (as `offer-actions.test.ts` does); a check that the SQL file and the DDL agree
     (`schema-sync.test.ts` pattern).
2. **B2. One writer for human decisions.** Covers XXII-20, 25 and 28.
   - Adds: `ai-boundary.ts` guards write spine rows, and `ai_recommendations` is referenced by id.
   - Extends: `src/lib/ai-boundary.ts`.
   - Tests: pure tests plus database-fake tests, including one that no code path writes `ai_human_decisions` any more.
3. **B3. Automatic capture, first wave.** Covers XXII-26, 22 and 39, and parts of 28 and 45.
   - Adds: hooks at existing commit points, each writing a spine row by pointer and putting the same correlation id into the
     audit row:
     - `workflow.ts` settle: the required and actual chain and the review duration;
     - `recordFinalDecision()`;
     - permission grants in `src/lib/auth/registry.ts`;
     - `src/lib/feature-flag-change.ts`;
     - completion issue and hold;
     - HR document issue and revoke;
     - certificate issue, correction and revoke;
     - applied promotions.

     A failed spine write is returned and tracked, as `logAudit()` failures are, except where the existing path already fails closed.
     Idempotency comes from a unique decision key, state and source.
   - Off switch: the B1 switch.
   - Tests: one database-fake test per hook; the shared correlation id; a retry writes nothing new.
4. **B4. Credential register integrity.** Covers XXII-9, part of 7, 29, 44 and 45.
   - Adds:
     - On `hr_issued_documents` and `universal_certificates`: `content_hash` (over canonical fields plus the stored HTML),
       `template_version`, `issuing_entity`, the issuer as an authority reference, and the recipient's person id from
       `src/lib/person-spine.ts`.
     - Corrections become new records: a superseding row in `hr_issued_documents`, and a `certificate_correction` decision row
       with before and after values for certificates.
     - An idempotency key on issuance.
     - A pure `src/lib/credentials/verify-core.ts` that builds the minimum-facts view (type, number, holder, date, period, issuer,
       status, amended on) for `/verify/document/[serial]` and `/credentials/[number]`. The full document stays in the holder's own workspace.
     - Signing the hash with the existing Ed25519 code once the owner decides who holds the key.
   - Off switch, and owner approval for what the public page shows.
   - Tests: canonicalisation and tamper detection, render tests of the minimum view, idempotent issuance against the database fake.
5. **B5. Document types and delegated issuing authority.** Covers XXII-1, 2 and 8.
   - Adds:
     - A pure `src/lib/credentials/document-types.ts`: every type in XXII-1, each with its register, whether it is mandatory or
       discretionary, its default route, confidentiality class and template. Types added by administrators are stored as data.
     - Separate permission keys to recommend, prepare, review, approve, sign and issue (`src/lib/auth/permissions.ts`).
     - A `credential` domain in `workflow.ts`: the reporting manager, then an approval owner scoped to the document type, with
       `escalateAfterHours` for time limits.
     - A signatory always bound to the signing user; `document.sign` stays non-delegable.
   - Off switch: the existing desks keep working as they do until it is on.
   - Owner approval needed (an access change).
   - Tests: the catalogue, the workflow domain (`workflow-start.test.ts` pattern), the permission matrix.
6. **B6. Decision search and reconstruction.** Covers XXII-35, the questions of 21, and the start of 34.
   - Adds: `/admin/governance/decisions`, searching by decision key, person, category, dates and record reference, with a
     timeline that joins spine rows, `workflow_steps`, `audit_log` (by correlation id) and the hiring report snapshot. Reads tied to a
     purpose go through `authorizeGovernedRead()`, so every read is logged.
   - Gate: `horizon.governance.view`. Who holds it is an owner decision.
   - Off switch.
   - Tests: the pure timeline builder, and the order of the page gates.
7. **B7. The issuance desk and personal records.** Covers XXII-3 and 10.
   - Adds:
     - A documents view on the `/portal/hr` desk: requests (instances of the `credential` workflow, so no new request table),
       drafts, pending items, issued, revoked, and delivery failures taken from `hr.letter.email_failed` rows.
     - Bulk issuing, with each item still approved on its own.
     - `/portal/employee/records`, listing the person's own register entries and their verification links, read-only for a closed
       record (the former-employee view).
   - Off switch. Owner approval for who sees the desk.
   - Tests: the desk rules and the gate on owning a record (`completion-self.test.ts` pattern).
8. **B8. Completion categories and truthful participation.** Covers XXII-4 and part of 6.
   - Adds: the seven outcomes in `completion-rules.ts`; a participation or service letter when the requirements were not met;
     decision rows for each outcome. Automatic issuing applies only to "successfully completed", and only if the owner keeps it.
   - Tests: pure tests.
9. **B9. LOR drawn from verified evidence.** Covers XXII-5 and part of 44.
   - Adds:
     - A pure draft writer that takes evidence rows (`whyDoesTheSystemBelieve()` in `src/lib/evidence-graph.ts`, reviews rated 4 or more,
       accepted deliverables) and produces sentences that each cite a row, with no praise that lacks evidence.
     - The recommender edits and approves the final text.
     - The LOR types; the LOR is registered as an LOR type in `hr_issued_documents`, with a confidential flag. For a confidential
       LOR the verification page shows only that it exists, and the letter goes straight to the institution's address.
     - `/admin/hr/recommendation` moves onto the register.
   - Off switch. Owner decision on LOR visibility.
   - Tests: every sentence traces to a row; the delivery rules.
10. **B10. Template versions and entity branding.** Covers XXII-7.
    - Adds: a version stamp on every renderer in `brand-doc.ts` and `hr-documents.ts`; branding per entity, using data the owner
      provides; a QR encoder built in-house; PDFs still through print; other languages later.
    - Tests: snapshot renders.
11. **B11. Readiness for each position.** Covers XXII-13 and the inputs of 12.
    - Adds: readiness requirements on `org_positions` (the `competencies` column) and in the role catalogue, and a pure gap
      engine over `coverageFor()` and the evidence graph. It produces no totals and no scores.
    - Off switch.
    - Tests: pure tests.
12. **B12. Leadership recommendations in shadow mode.** Covers XXII-11, 14, 15, 16, 20 and part of 6.
    - Adds:
      - An engine that writes `ai_recommendations` rows (the seven explanation fields, protected attributes refused, "insufficient
        evidence" stored as an outcome, version registered in `hgov_engine_version`).
      - Shadow mode: rows are stored and shown to nobody until the owner turns it on. Once it is on, they appear on
        `/admin/hr/promotions` as suggestions for a person to decide on.
      - Acting on a suggestion means a person calling the existing `requestPromotion()`. The engine never calls it.
      - Approval rungs by position level on the `promotion` route.
      - Defer and request-evidence as recorded step decisions.
    - The guard against automated decisions applies to the directive's wording:
      - "automatically identify" (XXII-6) means a list for a person;
      - "generate a formal recommendation" (XXII-14) means an advisory record;
      - "automatic routing" (XXII-15) means sending it for review;
      - "integrate with promotion eligibility and compensation" (XXII-39) means evidence a person reads.

      None of them approves, appoints or changes pay.
    - Owner approval needed (who sees it).
    - Tests: the pure engine, a test that protected attributes are refused, the shadow switch.
13. **B13. Supervised trials.** Covers XXII-17.
    - Adds to `hr_additional_roles`: a trial kind, the supervisor, authority limits, review deadline, pay note and a maximum length.
      Approval goes through the workflow, and no access is granted automatically.
    - Owner decision on pay and length.
    - Tests: pure tests.
14. **B14. Carrying out a promotion.** Covers XXII-18.
    - Adds, after approval:
      - a proposed reporting-line change through the existing organisation desk writer;
      - an access difference from `accessDiff()` (`src/lib/hrms/catalogue.ts`), each change approved on its own;
      - the promotion letter in the register;
      - a decision row with the effective date.
    - Owner approval needed.
    - Tests: database fake.
15. **B15. The founder governance centre.** Covers XXII-30, 31, 32 and 33.
    - Adds:
      - `/founder/console/decisions`, reading the spine: sections by category and impact, overdue items (from `due_at`), overrides,
        and outcomes under review;
      - daily, weekly and monthly digests through push and mail;
      - founder-only threshold settings;
      - one founder gate, `isFounder()`.
    - Off switch.
    - Tests: the pure grouping logic and the gate.
16. **B16. Authority profiles, decision quality and conflict signals.** Covers XXII-34, 37, 38, 39 and 40.
    - Adds: read models over the spine and `workflow_steps`. They are advisory only and go to an independent person for review, with a
      chance for the person concerned to explain. No sanction follows from them.
    - Owner approval for who sees them.
    - Tests: pure tests.
17. **B17. Outcomes, the decision graph and links to communications.** Covers XXII-41, 36, 27 and 25 (the outcome registry).
    - Adds: outcome transitions on spine rows; a graph built from the links between rows; evidence references to communications,
      opened only through the `src/lib/legal-hold.ts` rules when they are private.
    - Tests: pure tests.
18. **B18. Succession.** Covers XXII-19.
    - Adds: after B11 and B12, visible only to the founder and approval owners.
    - Owner approval needed.
19. **B19. APIs and scale.** Covers XXII-43 and 45.
    - Adds: `/api/v1/credentials/verify` (minimum facts) and `/api/v1/decisions` (scoped API keys); events on `src/lib/events.ts`;
      spine writes through an outbox in the pattern of `src/lib/horizon/events.ts`; retention through `hgov_retention_policy`.
    - Tests: the route guards (`security-audit.test.ts` scanner) and the outbox against the database fake.
20. **B20. End-to-end runs.** Covers XXII-46 and 47.
    - Adds: the mandatory scenarios run on a local in-memory Postgres with synthetic accounts, and the trackers updated.
    - A separate test database for runs with several accounts is an owner decision.

## Directive XXII: owner decisions needed

1. Confirm that `hgov_decision_log` becomes the decision registry's spine and that `ai_human_decisions` is retired as a store.
   Then run the additive schema through **Create module tables** or the SQL editor.
2. Approve the separate permission keys for recommending, preparing, reviewing, approving, signing and issuing each type of
   document, and decide who holds each. This is an access change.
3. Decide whether the public verification pages show only the minimum facts or the whole issued document.
4. Decide whether the completion engine may keep issuing completion certificates with no person approving each one, and which
   authorised signatory those certificates name.
5. Decide who holds the signing key used for employment documents before any of them is signed.
6. Decide whether a lead's LOR is issued directly or after an HR review, and whether any LOR text may ever be public.
7. Name the businesses and legal entities that issue documents, with each one's branding.
8. Set which decision categories and thresholds call for founder notification, founder approval or a digest.
9. Decide who may see leadership recommendations, readiness gaps and succession lists. This is an access change.
10. Decide when leadership recommendations leave shadow mode.
11. Set the pay and maximum length of supervised leadership trials, in line with the rule that internships are unpaid.
12. Decide whether a promotion may propose access changes, each one approved on its own.
13. Decide who holds `horizon.governance.view` for the decision search screen.
14. Decide retention periods for decision records and the credential registers.
15. Approve a separate test database for end-to-end runs with several accounts. This involves spending.

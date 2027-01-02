# Build plan for Directives XXI to XXV

The order the directives are built in, one pull request per slice. Directive XXIII, added later
the same day, has its own section after XXII's. Directives XXIV and XXV, with the personal mailbox
specification sent with them, have theirs at the end. Each slice is finished,
reviewed, merged and checked on the live site before the next starts. Where each requirement stands is
in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); the texts of XXI and XXII are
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

1. **Intake integrity (XXI-9, XXI-12). Done.** One stored application per form submission under
   concurrent requests: `src/lib/one-form.ts` with `materialiseFromIntent()`, `applyPaidEffects()` and
   step 6, and one lock per person in `/api/forms/submit`. Tested with the fake database in
   `src/lib/live-application-guard.test.ts` and on an in-memory Postgres (TEST_EVIDENCE.md, "One form,
   one application"). The cases it leaves are in REMAINING_WORK.md ("Known limits").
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
   - Off switch: nothing writes until `decisionsRegistry` is switched on.
   - Tests: the pure rules (every transition and refusal; chain verification against a tampered row); the writer against a
     database fake that records every statement (as `offer-actions.test.ts` does); a check that the SQL file and the DDL agree
     (`schema-sync.test.ts` pattern).
   - **Built (#92).** Where it differs from the lines above:
     - The switch is named `decisionsRegistry`, as every key in the catalogue is written. Its row in
       `src/lib/feature-flags.ts` is added by the first slice that calls the writer (B2 or B3), because a row there is a promise
       that something asks for it. Until then the writer refuses every call, and nothing calls it.
     - Each row's own hash is `decisionContentHash()` in `registry-rule.ts`, over a fixed list of the row's fields, because
       `contentHash()` in `audit-chain.ts` is shaped for mail events. `chainHash()` and `verifyChain()` are reused as they are.
     - Triggers refuse TRUNCATE as well as UPDATE and DELETE. The one exception is retention, which may write `anonymised`
       over `subject_id` and nothing else, inside a transaction that set `hgov.anonymise`.
     - Also added: `verifyDecisionRegistry()` (every link from the genesis, every row's hash recomputed), `decisionHistory()`
       and `decisionRegistryInstalled()`.
     - Older readers (`decisionsFor()`, `agreementRate()`, `auditAnswer()`) tell registry rows apart, so nothing they show changes.
     - No screen. B3 brings the first writes and B15 the founder's view of the chain.
2. **B2. One writer for human decisions.** Covers XXII-20, 25 and 28.
   - Adds: `ai-boundary.ts` guards write spine rows, and `ai_recommendations` is referenced by id.
   - Extends: `src/lib/ai-boundary.ts`.
   - Tests: pure tests plus database-fake tests, including one that no code path writes `ai_human_decisions` any more.
   - **Built (#93).** Where it differs from the lines above:
     - The six decisions the boundary reserves for a person each have a registry category: hiring
       `applicant_selection`, rejection `applicant_rejection`, termination `offboarding`, promotion `promotion`,
       compensation `compensation_approval`, discipline `warning_issuance`.
     - `recordConsequentialDecision()` replaces the boundary's `recordHumanDecision()`, which nothing called. A decision
       taken there is two rows, `proposed` and then how it was settled, under one correlation id, because a registry
       decision starts as proposed; both are checked against the rules before the first is written. One already open
       (a routed request) is settled with one row. The agreement with the recommendation is on the settling row only, so
       `agreementRate()` counts each decision once.
     - `withHumanAuthority()` appends `implemented`, or `implementation_failed` with the database's reason, after the
       change it guards, and `requireHumanDecision()` refuses a decision already carried out. Neither was in the plan.
     - One subject per decision: the application for hiring and rejection, the employee record for the other four. The
       person's other ids are not written on the row, and a record pointer that names the person is refused, because
       retention anonymises only the subject.
     - `decisionsFor()` and `overrides()` read the registry and `ai_human_decisions` together, and now throw when either
       cannot be read. `registryDecisionsAbout()` is new in `ledger.ts`; the ledger's own `recordHumanDecision()` is
       unchanged.
     - The `decisionsRegistry` row in `src/lib/feature-flags.ts` moves to B3: nothing calls the guards yet, so the switch
       would turn nothing on.
     - `src/lib/hr-intelligence/signals.ts` still counts only `ai_human_decisions`. Reading the registry there is an
       owner decision, because `ADMISSIBLE_SOURCES` in `src/lib/hr-intelligence/types.ts` says a new source is policy,
       not code.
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
     - applied promotions;
     - HR partner assignment changes (XXIII J1, for XXIII-47): naming, ending and withdrawing a partner, under the
       correlation id J1 already writes on its audit line.

     A failed spine write is returned and tracked, as `logAudit()` failures are, except where the existing path already fails closed.
     Idempotency comes from a unique decision key, state and source.
   - Off switch: the B1 switch, whose row in `src/lib/feature-flags.ts` this slice adds, being the first with a live caller.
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
16. Decide whether HR intelligence (`src/lib/hr-intelligence/signals.ts`) may count the decisions on the six recorded in the
    registry, as it counts those in `ai_human_decisions`. Its admissible sources are a policy list, and since B2 nothing
    new reaches `ai_human_decisions`.

## Directive XXIII: build order

Added 2026-12-27, from the repository only. Text:
[23_EMPLOYEE_JOURNEY_AND_ORGANISATIONAL_NEEDS.md](23_EMPLOYEE_JOURNEY_AND_ORGANISATIONAL_NEEDS.md); where each section
stands is in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) ("Directive XXIII"). Twenty-seven slices, under
the same rules as above. Most of what XXIII asks for extends modules that exist (`hr_events`, the onboarding journey,
leave, the helpdesk, the skill matrix, separation and settlement), and the slices say which. Two foundations come
first:

- **J1, the HR partner register**, because people care, leave routing, follow-ups and the exit case manager all
  name a person's HR partner, and nothing records one today.
- **N1, the requirement registry**, after XXII's B1 and B2, because every requirement and its outcome is recorded
  into the decision registry.

The combined order: XXI slice 1, then XXII B1 and B2, then J1, then N1, and from there the three lists by their own
dependencies. Where a slice needs another directive's slice, it says so.

### People: journey, HR partner and care

1. **J1. HR partner register (XXIII-6, 7, part of 8).**
   - An `hr_partner_assignments` table: primary, secondary and escalation partner by scope, each assignment shared or
     dedicated and effective-dated.
   - The scopes are department, team or one person; entity and business once XXI owner decision 10 names them; domain
     once a slice records domains. Department and team resolve from the organisation graph, so a department's partner
     covers its teams unless a team has its own. The graph has no entity, business or domain unit today; its
     `approval_domain` scope is a routing key, not a unit.
   - The HR desk assigns, and the person sees their partner on their portal. A list shows who has none, and HR sees each
     partner's workload: the people, open HR tickets and onboarding steps they hold.
   - The helpdesk and the onboarding journey already route a person's HR tickets and onboarding steps by a per-person
     approval-owner edge (`helpdesk.hr`, `onboarding`), and nothing writes those edges today. Writing one would make the
     partner the assignee of that person's HR tickets and the owner of their onboarding steps, able to open and work
     both. That is an access change, so the register writes no edge until owner decision 1.
   - If that decision lets it write them, a change of partner also moves the person's open HR tickets and unfinished
     onboarding steps: a routed ticket keeps its assignee, and `reresolveOwners()` fills only unowned items. A manager's
     HR referral (`requestHrSupport()`) is routed by its requester, so it is routed to the person's partner instead of
     the manager's.
   - Until then the register is information only and changes nothing a person can open.
   - **Built (#94).** Where it differs from the lines above:
     - The scopes are a department, a team or one person. A team resolves from `org_teams` and the person's open
       primary posting in `org_employee_assignments`, up through its parent teams (at most eight); the department is
       the record's own, or the nearest team's when the record has none. Each role is looked for on its own, so a team
       with its own primary partner can still take its escalation from the department.
     - Dates are days, both ends inclusive. Naming a partner from a day replaces whoever holds that scope and role from
       that day on: a row that started earlier ends the day before, and one that had not started is withdrawn. One
       person holds one role for a scope. A partial unique index allows one open-ended row per scope and role, so two
       people naming one at the same moment cannot both succeed.
     - An assignment is ended on a last day or, when entered in error, withdrawn. Both need a written reason, and
       nothing is deleted. Each change writes one audit line (`hr_partner.assign`, `hr_partner.end`,
       `hr_partner.withdraw`) with a correlation id.
     - Who may be named: an open employee record, not an internship, whose switched-on sign-in holds the HR desk. A
       partner who stops qualifying is passed over, so the people they covered fall to the next partner up, and the
       register lists them under "Needs replacing". Anybody the HR desk admits may name, end or withdraw; each write
       runs that gate itself.
     - No switch: the table is the gate. Until the owner presses **Create module tables** (the `hr-partner-register`
       module) or pastes `db/hr-partner-register.sql`, the register page says it is not set up and the portal shows no
       card.
     - Shown on `/portal/hr/partners` (a new HR desk tab), on each record at `/portal/hr/people/[id]`, as the
       `hr_partner.card` widget on `/portal/employee`, and as a line on the five track portals.
     - Workload is counts only: the people each partner is the one found for, by role; HR tickets assigned to them and
       not resolved; onboarding steps they own that are not done. Nothing counts hires.
     - Not built: recording the changes in the decision registry (XXIII-47) moves to B3's hooks, because B3 adds the
       registry's switch and its capture pattern; and no routing edge is written (owner decision 1).
2. **J2. The missing events, then journey stages (XXIII-1).** First, emit the nine event types `src/lib/hr-events.ts`
   defines and nothing writes (applied, interview completed, offer accepted, joined, promoted, transferred, leave
   approved, review completed, exited), each after the write that owns it, and emit `GoalCreated` where a goal is
   created (today it fires only when a mobility review concludes). Then a stage register beside `hr_events` with
   effective dates, and the new event types. J3, J7, R2 and N2 read `hr_events`, so they come after this.
3. **J3. My Journey (XXIII-2).** `/portal/employee/journey`, self-view only, a timeline over `hr_events` and the
   owning tables, the reporting line and the HR partner. No ranking or forecast. Behind a switch, off.
4. **J4. Onboarding by position, with introductions (XXIII-3, 4).** The onboarding packs are already chosen by
   engagement; this adds the position as a key (with XXI slice 16).
   - Introductions to the business, the structure and the HR partner, owned by the HR partner. A team introduction in
     the intern and apprentice packs, which lack one; the contractor and consultant packs keep their point of contact.
   - Introduction meetings and follow-ups are proposed from the items at intervals HR sets.
   - A person sends each: the item's owner, or HR when the item has none. Today every step the onboarding owner holds
     has none, because nothing writes the `onboarding` edge; J1 writes it once owner decision 1 allows.
5. **J5. Readiness kinds and causes (XXIII-5).**
   - The nine readiness kinds are recorded on each journey step, because the journey's seven step categories only group
     the checklist and do not separate them.
   - Three are read from the records that already hold them: identity verification from the onboarding status
     (`verified`, set by `setOnboardingStatus()` in `src/lib/hire-completion.ts`), employment activation from the
     employee record created at hire (`completeHire()`), and team assignment from the person's posting in the
     organisation graph.
   - Each outstanding item already names its owner (`/admin/hr/onboarding/journey`, `/portal/employee/onboarding`).
     This adds a recorded cause (HR, manager, resources, system) on each late or blocked item, never counted against
     the joiner.
6. **J6. People care requests (XXIII-9, part of 8).**
   - New request kinds on the helpdesk (assistance, workload, mentorship, training, conflict resolution, transfer,
     career guidance, accommodation, suggestion, exit assistance). Each carries its HR owner, its recorded outcome and
     a response deadline (helpdesk tickets have none today).
   - A grievance, or a request the person marks confidential, is a record of its own, not an `hr` ticket. It has its
     own table and is routed to the HR partner's escalation, never to a person named in the request. Every opening of
     it is checked for purpose and logged.
   - This is needed because any holder of `helpdesk.manage` can open every helpdesk ticket, and ticket reads are not
     logged. Who may read it is owner decision 2.
   - No sensitive detail required.
7. **J7. HR follow-ups (XXIII-10, part of 8).**
   - Follow-up suggestions go to the HR partner from the records that own each moment: the HR desk due list,
     reporting-line changes in the organisation graph, contract end dates and open helpdesk requests. They come from
     `hr_events` too, once J2 emits joined, promoted, transferred and exited.
   - Each says which record prompted it, has an owner and a deadline, and is closed by a person with its outcome
     recorded.
   - Nothing reads sentiment, camera, presence or activity.

### Leave

8. **L1. Leave policies (XXIII-11).** Leave types and allowances are stored and set per classification and contract,
   and per entity once XXI owner decision 10 names the entities, instead of constants in `src/lib/hr-leave.ts`.
   Statutory entitlements are a floor. Adds emergency, examination and research leave.
9. **L2. Routing and states (XXIII-12, 13).** Before this slice, an access defect found by the audit, held in the owner's
   private audit register, is fixed with the owner's approval.
   - An emergency request kind, which needs no notice.
   - The HR partner as a notified participant (after J1), with a fallback when they are away.
   - Rerouting when the lead is on leave and has named no stand-in; nothing reads the approver's own leave today.
   - Leave on `/portal/approvals` and in `decideLeave()` admits whoever the pending leave step is routed to: the routed
     approver, an escalated or rerouted approver, or their stand-in. `decideStep()` already does this through
     `mayAct()`. Today both admit only `leave.approve` holders and the reporting manager on the employee record, and
     `/portal/approvals` leaves leave workflow steps out.
   - A request that cannot be routed is announced to every `leave.approve` holder, in place of the fixed list of
     accounts it goes to today.
   - Each step is written with a due time (`due_at`), but every step of a request gets the same one, counted from
     filing (48 hours for leave), and moving to the next step does not reset it. This slice gives each step its own
     deadline from when it becomes current, shows it to the person and the approver, and gives an escalated step one
     too. A step is escalated once its deadline passes (`stepsAwaitingEscalation()` has no caller yet).
   - A required reason on every rejection, and the approver's rationale kept when `settleLeaveFromWorkflow()` settles
     the leave row.
   - The missing states: draft, acknowledged, clarification, partial approval, emergency pending regularisation and
     corrected. The policy that applied is recorded on each request once L1 stores policies.
10. **L3. Continuity and attendance (XXIII-14, 15).** Extends manager intelligence's `capacity.leave_against_deadlines`
    signal and its `rec.arrange_cover` recommendation rather than starting a new list.
    - It names the tasks, meetings, approvals and handover a leave touches, with suggested cover.
    - It is worked out when leave is requested or approved, not only when the lead opens `/portal/manager/[employeeId]`.
    - It is advisory: leave is never refused for lack of cover.
    - Before any attendance warning, the full list is checked, the credit ledger included. The ledger counts a day off
      as authorised only when an approved request covers it, and it feeds the 'Unauthorised leave' completion check.
    - No attendance rule suspends access today. `pauseProfile()` and `pauseFor()` in `src/lib/attendance-lapse.ts`
      record and read a pause, but nothing calls either. Whatever first enforces a pause (Directive XVIII's suspension)
      leaves leave, HR help and appeals open.

### Organisational needs

11. **N1. The requirement registry (XXIII-16, 17, 19, 20, 21, 47).** After B1 and B2: one `org_requirements` table for
    every category.
    - The registers that exist (requisitions, procurement requests, asset requests, helpdesk tickets, development
      plans) link to it, so one need is never recorded twice.
    - The affected unit is a unit in the organisation graph, never free text. The graph holds positions, teams,
      projects, departments and the whole organisation, but no business, legal entity, domain or subdomain. Entities
      and businesses are added once XXI owner decision 10 names them. This slice adds domains and subdomains, or names
      the slice that does, before a requirement can name them.
    - Its origin, the registry's fields and the fourteen states.
    - An accountable owner and next review date on every active requirement.
    - The outcome is written when it happens, and a requirement closes only with a recorded outcome. The field meant
      for this on requisitions, `opened_role_id`, is never written today.
    - Routing by category, through the workflow engine where a domain exists and from the organisation graph
      everywhere:
      - Resource requirements reuse the `procurement` domain and the `helpdesk` domain, which carries asset requests
        only.
      - Assistance requirements reuse the helpdesk desks, which route outside the workflow engine. `resolveDeskRoute()`
        in `src/lib/helpdesk.ts` assigns the ticket to the desk's approval owner and does not walk the reporting line.
      - Workforce requirements need a route of their own. Requisitions use fixed stages recorded outside the workflow
        engine, and the `recruitment` domain carries only referral rewards.
    - Every decision is recorded into the decision registry.
    - **Built (this pull request).** Where it differs from the lines above:
      - Three tables (`src/lib/needs/requirement-schema.ts`): `org_requirements`; `org_requirement_events`, one
        numbered row per change with who made it, in which capacity, what changed and why, never updated or
        deleted; and `org_requirement_links`. The rules are pure (`src/lib/needs/requirement-rule.ts`), the route is
        `src/lib/needs/requirement-route.ts`, and the reads and writes are `src/lib/needs/requirement-register.ts`.
      - The 22 categories of XXIII-16, each with the kinds of authority it goes to, in order, and whether it is an
        individual need (a person's development) or an organisational requirement; the raise form groups them so.
      - The ten levels of XXIII-17 are named and six can be used: one person, a position, a team, a project, a
        department and the whole organisation, each checked against its own record when it is raised.
        Domains, subdomains, businesses and legal entities are refused with a sentence that says why: nothing in
        the repository says what they are, and a unit that is only a word cannot be routed or counted. N5, whose
        view needs them, adds domains and subdomains once owner decision 10 names them.
      - What a person can raise one about is what they can already see: any department; a team they are placed
        in, a position they hold or one in a team they are placed in, or a team or a position in a department they
        head, as `/portal/organization` shows them; a project the projects module lets them open; themself, and
        among other people the form offers the ones who report to them directly. The store also accepts anybody
        else the organisation graph makes them responsible for (`isResponsibleFor()`: a direct responsibility
        edge, that is a functional manager, project manager, team lead, reviewer or executive sponsor; anywhere
        further down their line; in a department they head; or through one hop of a delegation in force), so the
        form offers a part of what the store accepts, never more. The HR desk can raise one about anybody with an
        open record and any team or position. Who reports to them and which departments they head are two reads,
        each said to be missing on its own when it fails, and a way of raising it that one of them decides is then
        refused as not checked, never as not held.
      - Origins: an employee, HR (the HR desk), the reporting lead (about one person who reports to them
        directly), a manager (somebody with reports) and a senior authority (a department head), each offered only
        to somebody who holds it. A recommendation engine is reserved for N2's detectors.
      - The fourteen states and the moves between them. Nothing goes back to detected or proposed and nothing is
        deleted, so a requirement leaves the active list only rejected with its reason or closed with its outcome.
        The work starts only from approved: a reopened requirement is reviewed again or closed, so a rejection is
        never overridden, nor an approval skipped, by reopening it.
        Every active requirement has a person accountable and a next review date, by urgency when none is given
        (3, 7, 14 or 30 days), and the table refuses a row without them or a closed row without its outcome.
        Closing as fulfilled needs an outcome review first. Approving, rejecting, deferring and reopening need a
        reason; deferring needs the day to look again.
      - Routing, from the organisation graph when it is raised: the unit's authority (a person's reporting
        manager; the department head for a department, a team or a position; a project's manager), the senior
        authority above it or the owner of `requirements.executive`, the HR, IT and finance desks exactly as a
        support ticket of that kind is routed (`resolveDeskRoute()`), the owner of the `procurement` domain, and the
        owners of `requirements.learning`, `requirements.recognition`, `requirements.security` and
        `requirements.compliance`. A kind with nobody behind it stays on the route with the reason. The first person
        on the route who can be made accountable is: an open record with a switched-on sign-in, not an internship
        and not the person it is about. Anybody earlier on the route is passed over, and the requirement says so.
        When nobody on it can be, the raiser is accountable, with the reason, and nobody can decide it until the
        people it goes to are recorded and its route is found again; an intern's raise is then refused. A
        requirement whose route names nobody but its raiser or the person it is about says so on its page: it waits
        until the people it goes to are recorded. Until owner decision 9 records the five `requirements.*` owners,
        that is every learning, recognition, security, compliance or executive requirement with no other authority
        on its route. Every read of the graph runs inside `graphReadsChecked()` (added to `src/lib/org-graph.ts`; nothing
        changes for its other callers), so a read that failed is not stored as "nobody is recorded": nothing is
        saved, and the person is told to try again. Finding the route again reads the department the unit sits in
        now. A requirement is routed to people, not through workflow instances: the people named decide, in its
        history and the decision registry. A purchase or a hire that carries one out goes through its own chain
        and is linked to it.
      - Links: a hiring requisition, a purchase request, a support ticket (an asset request is a support ticket of
        that category) or a development plan, by kind and id. A record holds one requirement at a time, kept by a
        partial unique index; unlinking keeps the row, marked removed, with its reason.
      - Who sees it: the people named on it, and nobody else (AD-8). The condition is in the query of every read
        of a requirement's row: the list, its page, and the read before a write and the locked read inside one
        (`namedOnSql()`). Its row is never read for anybody else, who is told what they would be told if it did not
        exist, before its version or its state is compared, and nothing about anybody on it is looked up for them.
        A record linked to another requirement is named to them by its number only when they are named on that
        one too, and nothing else of it is read.
      - Who decides it: only the people its route named approve, reject or defer it. Holding it is not enough: the
        person accountable can hand it to anybody they can see, so a decision by whoever holds it would let them
        choose who approves it. The person accountable makes every other move, alone moves its next review by
        itself (any move can set the next review with it) and unlinks a record; the people on its route link
        records and find the route again; the person carrying it out starts it, reports progress and fulfils it;
        the person who raised it can withdraw it until it is under review and change it while it is proposed, and
        never approves their own. Its details change only before it is approved: after that what was approved
        stands, and a change goes back to the people who decide it through a deferral or a reopening. Nobody
        decides a requirement about themself, and an internship decides none. Each refusal says who does take
        that step.
      - It can be handed on in any state, by the person accountable, or by the people on its route when the person
        accountable can no longer act; anybody named on it can find the route again once the person accountable can
        no longer act. Whether they can still act is read fresh, and a read that fails refuses a takeover or a
        reroute that depends on it, never allows one on a guess. Every write runs the employee gate and these
        checks itself, against the row read again under a lock and held to the version the checks were made on.
      - Who it can be handed or assigned to: the people this person can already see in the organisation graph
        (themself, their reporting line up, everybody under them, the departments they head) and the people named
        on it; the HR desk, anybody. Only an open record with a switched-on sign-in. For a handover the list leaves
        out internships, read for the whole list the way the handover reads one person, and counts, naming nobody,
        the people whose internship could not be checked; never the person it is about. The list and the check are
        one SQL condition, so they cannot disagree. When part of it could not be read (whether they hold the HR
        desk, their reporting line, or whether the organisation chart holds anybody), the list says so and a write
        is refused as unknown, never as not allowed. Anybody the list leaves out is refused with one sentence,
        whatever the reason, so the answer does not tell whether they have left, cannot sign in or are on an
        internship.
      - The tables are private to the application: the last statement of their schema switches row security on
        and takes every privilege on them, and on the sequence that numbers the requirements, away from the two API
        roles (`anon`, `authenticated`) where they exist, as `db/december-2026-missing-tables.sql` does for its
        tables. Row security is not forced, so the site,
        which connects as the tables' owner, reads and writes them as before. The setup button sends a module
        with such a block as one all-or-nothing batch.
      - The decision registry: each approval, rejection and deferral is recorded after it is saved, as a proposal
        and how it was settled under one correlation id, and the registry's answer is kept in the history, without
        a database reason, which goes to the server log only. The registry is switched off until B3, so each
        history says it was not recorded there, and why.
      - No switch: the tables are the gate. Until the owner presses **Create module tables** (the
        `requirement-registry` module) or pastes `db/requirement-registry.sql`, the pages say the registry is not
        set up. Shown at `/portal/employee/requirements` and `/portal/employee/requirements/[id]`, and in the
        employee drawer.
      - Not built: notifications; the outcome link on requisitions (`opened_role_id`), which XXI slices 2 and 4
        write; the founder's view of every requirement (N5). The owners of the five `requirements.*` domains are
        owner decision 9.
12. **N2. Signals and priority (XXIII-18, 49, 50).** After J2, because most of the `hr_events` types it reads are not
    written yet.
    - Explainable detectors on `hr_events`, `contractsDueForRenewal()`, the vacancy register and the existing signal
      modules propose requirements, each with its evidence.
    - They never act on a threshold alone. Rules come first, and models only later.
    - They reuse `src/lib/horizon/signal-contract.ts` (admission, duplicate key, cooldown), with a subject kind for an
      organisational unit; `SUBJECT_KINDS` allows only an employee or an applicant today.
    - A daily reconciliation of its own, not `/api/cron/horizon-signals`, which would start raising signals about
      people.
    - Configurable priority in which legal, safety and welfare are never ranked below money.
13. **N3. Structure facts (XXIII-22).** Span, workload and approval delay per unit for the needs engine, with no fixed
    span rule.
    - Approval delay builds on `pendingStepCountsByApprover()` in `src/lib/workflow.ts`, which has no caller yet and
      leaves leave out.
    - Workload builds on the manager-intelligence load comparison and the mentor counts in `cohortOverview()`.
14. **N4. Position proposals (XXIII-23, 24, 25).** After N1.
    - A position is proposed from the lead and manager workspaces. It is recorded in N1's registry as a requirement of
      the `position` category, with its justification and alternatives.
    - On approval, the position is created in the organisation graph, with the fields `createPosition()` cannot set
      today (responsibilities, authority, competency requirements, compensation, relevance), and XXI's requisition
      starts.
    - On a leadership requirement, internal candidates come first (after XXII B11 and B12), and an internal appointment
      reuses `assignEmployee()`. When nobody is ready, a development requirement is recorded in N1's registry
      (training, mentorship, a supervised trial, an examination or external recruitment).
    - Never an automatic promotion.
    - Positions can also be created directly on `/admin/org/structure`; owner decision 4 says whether that stays.
15. **N5. Founder needs centre and executive recommendations (XXIII-46, 48).** After N1 and XXII B15.
    - Reuses the panel builders in `src/lib/analytics-domains.ts`, so the needs centre and the executive roll-up cannot
      disagree.
    - Adds the choice of view the section asks for (enterprise, business, department, domain, subdomain, team), over the
      units N1 records.
    - Adds domains and subdomains as units of the organisation once owner decision 10 names them, so that the view
      has them and a requirement can name one; N1 refuses them until then.
    - Executive recommendations cover expansion, leadership positions, redistribution, HR capacity, training,
      recognition, resources, restructuring, succession, process, employee experience and financial sustainability.
    - Each carries its evidence, alternatives, expected benefit, estimated cost, risks and uncertainty, is kept as an
      advisory record, and is carried out only by a person.
    - They need a store of their own: `storeRecommendation()` in `src/lib/ai-boundary.ts` takes only the six decisions
      about one person.

### Development

16. **D1. Competency states (XXIII-26).** The evidence states (demonstrated, assessed, certified) are recorded in the
    evidence graph (`capability_claims`) through its existing writers. The skill matrix stays the level of record, with
    the evidence level shown beside it and never as a second level. A self claim is never shown as verified. Adds a
    reassessment date, an under-development state and a screen where a manager or trainer records an assessment.
17. **D2. Skill gaps (XXIII-27).** A record of each person's planned responsibilities, since none exists, and gaps
    against the position and those responsibilities. The cause is asked of the lead, by extending `classifyFailure()`
    with a training option, never inferred.
18. **D3. Development plans (XXIII-28).** Plans the person sees and agrees, with mentor, duration, assessment and review
    date, over `hri_development_plans`. It also covers the manager's development actions (`mti_development_actions`),
    which no employee page shows either, and adds forms to move a plan item and to close a plan. No paid course is ever
    a condition.
19. **D4. Learning desk and effectiveness (XXIII-29, 30).** Extends the learning desk on
    `/admin/hr/performance/learning` for HR and trainers over D1 to D3, rather than adding a new page. Effectiveness is
    measured from assessed competency before and after the training, never from hours or completion alone. The skill
    matrix keeps one row per person and skill and overwrites the level in place, so D4 records the level before the
    training for the comparison.

### Recognition

20. **R1. Recognition recommendations (XXIII-31, 32, 33).**
    - Extends manager intelligence (`strengthSignals()`, `rec.record_strength`) and the completion engine's LOR prompt
      rather than building a second engine.
    - A scheduled pass, so suggestions do not wait for somebody to open `/portal/manager/[employeeId]`.
    - Suggestions from verified records are explainable (their inputs, method and confidence, as `strengthSignals()`
      gives today). They go to the reporting authority and are decided by a person; nothing is issued automatically.
    - Reuses the `promotion` domain, and the `bonus` domain only if owner decision 6 allows it. Either way,
      `requestBonus()` refuses an unpaid intern, which it does not check today. Adds routing only for the other kinds.
    - Each review step gets its own deadline, counted from when it becomes current. Today every step's `due_at` is
      written at filing, and a step added by `escalateStep()` gets none.
    - Adds a deferral decision, which `decideStep()` does not accept today (it takes approved or rejected).
    - Adds one list of unresolved and overdue recommendations that a person can escalate (`escalateStep()`, which no
      promotion or bonus page offers today). The list is built on `stepsAwaitingEscalation()` and keeps a
      recommendation after it has been escalated. It also holds the LORs the completion engine asked for that nobody
      wrote, because that prompt is a push sent once and not a workflow step.
21. **R2. Milestones (XXIII-34).** After J2 emits `EmployeeJoined` and `EmployeePromoted`. Milestones come from
    `hr_events`, with the person's own public or private choice, extending `feed_celebration_optin` rather than adding a
    second preference. Nothing is public until the person chooses it, as with the feed today.

### Exit

22. **E1. Exit case and categories (XXIII-35, 36).**
    - One list of exit categories, reconciling `SEP_KINDS` in `src/lib/hr-separation.ts` with `exit_type` on
      `/admin/hr/employees/[id]`. It adds only mutual separation, because retirement exists and transfers have their own
      workflow.
    - An exit case manager (the HR partner by default).
    - The person's own exit page, with its timeline.
    - No departure is read as a reputation event.
23. **E2. Voluntary feedback and communication (XXIII-37, 38).**
    - Feedback the person gives or declines, read only by whom they choose, with that choice enforced and every read
      logged. This covers the answers already stored in `hr_exit_interview_responses` as well as new ones.
    - Removes the 'no-exit-interview' blocker in `exitReadiness()`, so a declined interview cannot stop an exit
      closing, and brings `/policy/recruitment` in line with what is built.
    - Farewell and appreciation drafts that a named person edits and sends.
    - The fixed `DEFAULT_CERTIFICATE_NOTE` is replaced. `issueCompletionCertificate()` sends it with every certificate
      it issues (the daily engine and `/admin/hr/completions`). It becomes plain facts when the engine issues the
      certificate, and the issuer's own words when a person does.
    - The copy of the same wording that `/admin/certificates` pre-fills (`DEFAULT_NOTE`) goes too.
    - Nothing is sent as if a person had written it. Today that note closes with the engine signatory's name
      (`ENGINE_SIGNATORY`), whoever issued the certificate. Which signatory the certificate itself names is XXII owner
      decision 4.
24. **E3. Retention and handover (XXIII-39, 40).**
    - A retention proposal only when asked for, built on `initiateMobilityReview()` and the `transfer` workflow.
      Settlement and documents never wait on a retention proposal, or on the answer to one.
    - A way to withdraw an exit on `/admin/hr/separation` when the person stays; only the employee record has 'Cancel
      exit' today.
    - A handover list of tasks, approvals, records and access, built from the existing per-person reads
      (`listMyTasks()`, `pendingForApprover()`, `employeeAssets()`), with XXI slice 24. Each item has a receiving
      person.
    - The same list runs on every path that closes a record: the separation console, 'Mark as relieved' on
      `/admin/hr/employees/[id]`, and the record close on `/admin/hr/completions` (`closeConcludedRecord()`).
25. **E4. Settlement status and alumni (XXIII-41, 42).** Before this slice, an access defect found by the audit, held in
    the owner's private audit register, is fixed with the owner's approval.
    - Settlement status and deadline on the exit page.
    - Documents are never held back, whatever the handover or feedback state. Owner decision 8 settles the
      asset-clearance hold in `finaliseSettlement()`, and which of the two handoff paths remains.
    - A restricted page for former staff (documents, verification, settlement record, correction requests, HR contact,
      optional alumni). Every operational role ends when the record closes, and the login is kept with that restricted
      scope. That means changing 'Mark as relieved', which deactivates the login today.
    - The alumni promises on `/policy/recruitment` and `/policy/work-culture` are brought in line with what is built.

### Analytics and accountability

26. **A1. Journey measures and learning from departures (XXIII-43, 44).** Extends `src/lib/analytics-domains.ts`, which
    already counts part of the list with basis lines, `MIN_GROUP` suppression and an executive roll-up built from the
    same panel builders.
    - Recurring issues from consented exit feedback are proposed as improvement requirements (N1). The source is
      `hr_exit_interview_responses`, after E2, since today's answers are typed in by HR.
    - They are counted across departures, suppressed below `MIN_GROUP`, and never quote one person's answers.
    - A motive is never inferred.
27. **A2. People care accountability (XXIII-45).** Outcomes per authority from the records above, never counting a
    person's leave or resignation against anyone.

### Rows kept by every slice

- XXIII-51 (APIs) joins XXI slice 28 and XXII B19.
- XXIII-52 (privacy) is kept by every slice.
- XXIII-53 (end-to-end runs) joins XXI slice 29 and XXII B20.
- XXIII-47 (traceability): every XXIII slice records into the decision registry once XXII B1 and B2 exist, not only N1.
- XXIII-0 and XXIII-54: every slice updates the trackers, and nothing is claimed as done without a live check.

## Directive XXIII: owner decisions needed

1. **HR partner access.** Whether an HR partner assignment ever changes what that HR person can open. This includes
   whether the register may write the `helpdesk.hr` and `onboarding` routing edges, which would make the partner the
   assignee of the person's HR tickets and the owner of their onboarding steps. Until then an assignment is information
   only. This is an access change.
2. **Confidential requests.** Who may read confidential people-care requests and grievances, and who reads one when the
   HR partner is named in it. This is an access change.
3. **Leave policy.** For each entity and classification: the leave types, allowances and notice, and the statutory floor
   for each jurisdiction.
4. **New positions.** Who approves a new position, and above which cost it needs finance or the founder. Also whether
   positions may still be created directly on `/admin/org/structure` without that approval.
5. **Exit feedback.** Who reads exit feedback, and how long it is kept.
6. **Recognition.** Who approves each kind of recognition, and whether recognition may propose a bonus through the
   existing `bonus` workflow. Never for an unpaid intern: the bonus request does not check for an intern today, so R1
   adds that check whatever the answer.
7. **Test database.** The separate test database for end-to-end runs (item 15 of XXII above).
8. **Settlement handoff.** Whether a settlement handoff keeps waiting on asset clearance (`finaliseSettlement()` holds it
   today), against XXIII's rule that nothing is held back as leverage. Also which of the two handoff paths remains: the
   settlement page and the separation console's 'Record handoff' check different things.
9. **Requirement routes.** Who answers for learning, recognition, security, compliance and executive requirements:
   one approval-owner edge each in the organisation graph, scoped `requirements.learning`, `requirements.recognition`,
   `requirements.security`, `requirements.compliance` and `requirements.executive`, as each desk's owner is recorded.
   Until one is, that kind of authority says nobody is recorded for it, and the requirement is accountable to the
   first person its route did find. Whoever is named sees the requirements routed to them, and nothing else. The SQL
   is in REMAINING_WORK.md ("Waiting on the owner").
10. **Domains and subdomains.** What the organisation's domains and subdomains are, with the businesses and legal
    entities of XXI owner decision 10. Until they are named, a requirement cannot be about one (N1), an HR partner
    cannot be assigned to one (J1), and N5 has no domain view.

## Directives XXIV and XXV: build order

Added 2027-01-01, from the repository only. Texts:
[24_DOCUMENT_DRIVEN_ORGANISATIONAL_EXECUTION.md](24_DOCUMENT_DRIVEN_ORGANISATIONAL_EXECUTION.md),
[25_PROFESSIONAL_DISCOVERY_AND_FUNCTIONAL_READINESS.md](25_PROFESSIONAL_DISCOVERY_AND_FUNCTIONAL_READINESS.md) and the
personal mailbox specification the owner sent with them,
[PERSONAL_MAILBOX_SPECIFICATION.md](PERSONAL_MAILBOX_SPECIFICATION.md). Where each section stands is in
[REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md). Twenty-one slices of their own, under the same rules as
above and three more:

- **A document is read, not kept (AD-9).**
  - It is parsed in the browser of the person who opens it, by parsers the site serves itself.
  - What is kept is its text, a hash, its name, its version and who gave it, never the file, unless owner decision 1
    below says otherwise.
  - Nothing read from a document acts by itself. Each item becomes a proposal that a person edits and confirms.
  - A confirmed item is carried out by the writer that already owns it, which checks authority as it does for
    anything typed.
- **Models are governed.** Headings, lists and tables are read without a model. A language model is used only where
  owner decision 2 allows, through the gateway (`src/lib/llm/gateway.ts`) and its usage log.
- **A notice sent is not a notice read.** Four things are recorded separately, and none stands in for another:
  - a portal notice;
  - a push;
  - a mail accepted by the server;
  - a task accepted by a person.

Much of XXIV and XXV asks again for work that XXI already plans: the assignment desk, proposals, acceptance,
activation and transfers. They also ask again for XXII's and XXIII's registries, founder centres and needs engine.
That work stays in its slices, and the list at the end of this section says where. The slices here are named by
subject, not by letter, because XXIII already uses A, D, E, J, L, N and R.

### Mail and notices

1. **MAIL2. Official notices at the personal address (PM-3, XXIV-38).**
   - The copies engine (`src/lib/mail-copies.ts`) also picks up each new row in `notifications`, which both
     `notifyUser()` and `sendPushToUser()` write. It does this for a person whose copies are on, once per row, through
     the same queue, daily number and per-person cap.
   - Notices that announce mail are skipped, because the mail itself is copied.
   - Confidential kinds (counselling, wellness, conduct, legal matters) carry only that something is waiting, and a
     link that needs sign-in. Which kinds go whole and which only as a notice is data with a test, and a kind on
     neither list goes only as a notice.
   - It has its own switch, which ships off. The owner's copies page shows these sends with the copies.
   - Tests: the kind rule pure, and the queue on PGlite.
   - **Built (#108).** Where it differs from the lines above:
     - The notices have their own module, `src/lib/mail-notices.ts`, with the rules in `src/lib/mail-notices-rule.ts`
       and the record in `src/lib/mail-notices-schema.ts` (`mail_personal_notices`, one row per notice, unique on it).
       The copies run (`sendDueCopies()`) sends them under its lease, after the mail waiting then.
     - The numbers are shared, with two more limits. Notices may use at most half of the owner's daily number, so
       mail always keeps room. At most 30 notices go to one person in a day, within the 60 of all kinds. A notice
       older than 48 hours when its turn comes is not sent.
     - Which kinds go whole is two lists in the rule file.
       - Kinds and pages that never go whole win over everything. Among them are health and counselling, conduct,
         appeals, safety, leave, pay and money, approvals and decisions about people, messages, help and identity
         papers.
       - Then the kinds and pages of routine work, which go whole.
       - Any other kind goes only as a notice.
     - Never sent, and never recorded: a notice that announces mail, a post in a discussion channel, the activity
       roll-up and learning nudges. A notice that leads to a mailbox is recorded as skipped.
     - The switch is `mailPersonalNotices` (off), and it works only with the copies switch on.
       - The first run that finds it on records from when notices go.
       - The first run that finds it off forgets that moment, and gives up on what was waiting.
       - So nothing from while it was off is sent later.
     - The owner's page shows the notices' own counts, what a day of them would cost, and their own record. The record
       does not show the kind of notice or whether it went whole: that would say who was sent a notice about their
       health or their pay. The person's page says what is sent, and lists their own last ten with the form of each.
     - It needs Create module tables (the `mail-personal-notices` module, which also adds
       `mail_personal_copy_settings.notices_from`).
2. **TASK1. Task notices and acknowledgement (XXIV-31 to XXIV-34).**
   - Each material change to a task notifies the people it concerns, through `sendPushToUser()`: given, reassigned,
     retimed, due date changed, sent back, approved, more time decided. The task types go into the notification
     catalogue.
   - A task can be marked confidential. A confidential task's notice says only that a task was given.
   - The assignee is asked to acknowledge within a set time, and may answer with the responses XXIV-34 lists.
   - Delivery, acknowledgement and acceptance are kept apart.
   - A portal preferences page, on the `notification_preferences` table, which only the console's preferences page
     uses today.
   - A `pushsubscriptionchange` handler in `public/sw.js`.
   - Tests: the change-to-notice rule pure, and the acknowledgement on PGlite.
3. **TASK2. Task reminders (XXIV-35).**
   - On the hourly scheduled workflow, like the applicants' task reminders (`/api/hiring/task-reminders`).
   - For tasks not acknowledged, starting, due, overdue, waiting for review or approval, or with more time asked.
   - Each reminder goes once per task and kind, only within the person's working hours from the roster.
   - Tests: the schedule rule pure.
4. **MAIL1. The site's own mail, queued and watched (XXIV-36, 37 and 40, and PM-5's alert).**
   - A send that still fails after its request goes into the job queue (`src/lib/job-queue.ts`), with a dedupe key per
     message, and is retried with the queue's backoff.
   - Failures are counted on the mail health page. Past a threshold, the owner is told.
   - Each use of the mail server's secret is noted in the operations log, never its value, with a reminder to rotate it.
   - A share of the account's daily limit is kept for copies and notices.

### Forms and onboarding

5. **FORM1. Onboarding on the forms platform (XXIV-8, 9, 11, 12 and 13, and XXV-2's questions).**
   - An onboarding kind of form on the existing builder (AD-5), made from a template or an earlier onboarding form.
   - A personal link for each joiner, tied to their account and expiring, sent as a portal notice and by mail.
   - Answers are kept as they are typed, so a joiner can stop and come back.
   - A submission opens an HR review of what is missing, inconsistent or possibly a duplicate. HR asks for corrections
     field by field, and the rest of the answers are kept.
   - Each verification becomes a journey item with its owner.
   - Answers are written into the onboarding record through the writers that own it (`src/lib/hr-onboarding.ts`,
     `src/lib/profile.ts`).
   - Documents stay links, and finishing onboarding stays with `setOnboardingStatus()`.
   - Behind a switch.
   - Tests: the link rule and the review rule pure, the flow on PGlite, and the pages through the container render.
6. **FORM2. Protected sections and versions (XXIV-9).**
   - Sections that policy requires, which HR cannot remove.
   - Versions by position and department. Each submission keeps the version it answered (XX-29).

### Documents

7. **DOC1. A document read in the browser (XXIV-1, 2, 7 and 41, with Recruitment D and XXI slice 9).**
   - Today the tools pages load pdf.js and tesseract.js from public content networks. DOC1 has the site serve them
     itself, and adds DOCX and XLSX readers.
   - Reading happens on the person's device. What is sent goes into a document record: the text, a hash, the name, the
     size, the version, and who gave it from which position.
   - Formula cells are read as text, and links are listed, never followed. Nothing in a document is executed.
   - The same reader serves Recruitment D's resume reading.
   - Tests: each reader on fixtures made for the purpose, never real documents.
8. **DOC2. Proposals from a document (XXIV-3 to 6, 41 and 46), after DOC1.**
   - A suggested kind of document, which the person can change.
   - Proposals for units, positions, people, responsibilities and tasks. Each gives its place in the text, whether it
     was stated or inferred, a confidence, and what is missing.
   - The document is read without a model first. A model is used only where owner decision 2 allows, through the
     gateway.
   - A preview to edit, merge, split, reorder and confirm.
   - Each confirmed item is carried out one at a time, with an idempotency key, by the writer that owns it. Its outcome
     is recorded against the document, and in the decision registry through XXII B3.
   - The reader never fills in a deadline, pay, a person, a permission or a sum.
9. **DOC3. An onboarding form from a document (XXIV-10), after FORM1 and DOC2.** A draft onboarding form made from
   what a document asks for, opened in the builder for HR to correct and publish.
10. **DOC4. Teams and positions from documents (XXIV-14 to 17 and 19), after XXI slices 18 and 19 and XXIII N4.**
    - A proposed team, with its positions, responsibilities and reporting lines, from the builder or from a document.
    - It is decided through the same proposal record as any other.
    - Every person a document names is shown with the candidates for that name, and is never matched alone.
11. **TASK3. Tasks from documents (XXIV-20 to 24), after DOC2.**
    - The missing task fields, as additive columns: purpose, acceptance criteria, deliverable, start date,
      dependencies, competency, resources, and the source document and place.
    - An extracted task's time is a suggestion, which the assigner confirms.
    - The preview shows the checks XXIV-23 lists. Only the authority check refuses.
    - Calendar entries go through the calendar hub, reviewers are added as collaborators, and notices go through TASK1.

### The workforce desk

12. **DESK1. Attention baskets (XXIV-26, 27 and 28, and XXV-19).**
    - On the HR desk and the organisation desk, one basket each for people with:
      - no HR partner;
      - no reporting lead;
      - no team;
      - no position;
      - onboarding finished but no placement;
      - no active task;
      - a return from leave.
    - Each basket is built from the records that answer it, paged on the server, and scoped as the directory is
      (`resolveOrgViewerScope()`).
    - Each row carries the action that resolves it, on the page that owns that action.
    - Read-only.
    - Tests: each basket's query on PGlite, and the scope.
13. **DESK2. Asking for work (XXIV-28, and the task request XXI slice 22 names).**
    - A person with working time and no active task asks for work from their portal.
    - The request goes to their reporting lead. Without a lead, it goes to their HR partner and department head.
    - It has a deadline and an escalation.
    - It closes only with a task given or a recorded reason.
    - Behind a switch.

### Teams

14. **TEAM1. The receiving leader's assessment and decision (XXV-5, 6, 9, 10, 13, 14 and 15), inside XXI slice 19.**
    - The fifteen assessment methods are a choice on the acceptance record. Accepting on what is already known is one
      of them.
    - A quick conversation, now or at a time both are free, in a Meet room: 5, 10, 15 or 30 minutes, or a chosen
      length.
    - Compatibility is stated by the leader, factor by factor, with its evidence. It is never a score, and never read
      from protected attributes.
    - The twelve outcomes, each with a reason, and feedback the person sees where suitable.
    - Conditional acceptance, with its conditions, reviewer and final date.
    - A declined assignment goes back to the proposer and HR, and never touches employment.
    - Waits on owner decision 5.
15. **TEAM2. Assessments on the forms platform (XXV-7, 8 and 31), after XXIII D1.**
    - An assessment kind of form, with evaluator fields, and scoring where suitable.
    - Made from a template, from typed questions or from a document DOC1 read.
    - Suggests questions only for what the evidence has not settled.
16. **TEAM3. Team induction and the first responsibility (XXV-16 and 17).**
    - A team's induction template on the journey engine, started by the acceptance.
    - A first task proposed, with acceptance criteria and an evaluator.
    - DESK1's "no active task" basket catches anyone accepted without one.

### Profiles

17. **PROF1. Interests, aspirations and understanding of the role (XXV-1, 2, 3 and 35).**
    - Fields on the person's own profile, labelled as self-declared.
    - Seen by their reporting line and HR, within the scope each already has.
    - The questions about the role are asked in the onboarding form (FORM1), and again on a change of position.
    - Facts from verified events are added with their date and evidence level.
18. **PROF2. Discovery by verified skill (XXV-4).**
    - Directory filters by verified skill level and by the PROF1 fields, within the same scope.
    - Searching by meaning waits until owner decision 2 allows a model.

### Working surfaces

19. **UX1. A command palette in the portal (XXV-25 and 26).**
    - The console's palette (`public/cmdk.js`), in the portal.
    - It offers actions as well as pages, each only when the person may take it.
    - It is loaded from `src/layouts/`, so owner decision 6 comes first.
20. **UX2. Next actions, the HR inbox and communication from records (XXV-24, 27 to 30, 32 and 34, and XXIV-39).**
    - One next-action rule for each kind of record.
    - The HR action inbox, in list and detail, for the assigned HR partner.
    - A shared drawer for short actions.
    - A conversation started from a record is linked to it, and readable only by the people the record already allows.
21. **UX3. No dead ends (XXV-22, 23, 41 and 45).**
    - An inventory of every workspace page and its actions, checked by a test.
    - An automated accessibility check in the gates.
    - Each deficiency found is fixed in its own pull request.

### Rows carried by other slices

- XXIV-18, 19, 25, 29 and 30, and XXV-11, 18, 20 and 21: XXI slices 13 and 17 to 24.
- XXIV-41 and XXV-38: XXII slice B3, once it records from every source.
- XXIV-42 and XXV-39: XXII slice B15 and XXIII slice N5, with DESK1's baskets as their first panels.
- XXIV-43 and XXV-36: XXIII slice N2, with the conditions of both sections among its detectors.
- XXV-37: XXI slice 25 and XXIII slice A2, advisory only.
- XXV-12: AD-4 and XXI owner decision 14.
- XXIV-44 and XXV-43: XXI slice 28 and XXII slice B19.
- XXIV-47 and XXV-44: XXI slice 29 and XXII slice B20, on the test database of XXIII owner decision 7.
- XXV-40 to 42: kept by every slice.
- XXIV-0, XXIV-48, XXV-0 and XXV-46: every slice updates the trackers, and nothing is claimed as done without a live
  check.

### The combined order from here

XXIV-48 names ten priorities. This order takes them first, as far as their dependencies allow:

1. MAIL2. It finishes the owner's request of 2026-12-31: mail and notices at the personal address. Done (#108).
2. Recruitment C3, stored acknowledgements and pay sources. It was next before these directives arrived.
3. FORM1: priority 1, the onboarding forms.
4. DOC1, with Recruitment D's reading: priority 2, document processing.
5. DESK1: priorities 4 and 5, people with no lead or no task.
6. TASK1: priority 7, push for tasks.
7. DESK2: priority 5.
8. XXI slices 17 to 21, with TEAM1 inside slice 19: priority 3, the assignment desk.
9. DOC2, TASK3, DOC3 and DOC4: priorities 2 and 6, teams and tasks from documents.
10. TASK2 and MAIL1: priority 8, mail.
11. XXII B3 and B15, and XXIII N2 and N5: priorities 9 and 10, traceability and founder oversight.
12. PROF1, PROF2, TEAM2, TEAM3, and UX1 to UX3.

The XXI, XXII and XXIII slices not named here keep their places, and are taken by dependency.

## Directives XXIV and XXV: owner decisions needed

1. **Documents: uploaded, or read in the browser.**
   - XXIV asks for documents to be uploaded, with their original files and versions kept (XXIV-1, XXIV-2).
   - The standing rule is that documents are links, and only a small photo is uploaded.
   - This extends XXI's decision 5 from resumes and spreadsheets to every organisational document.
   - Until it is answered, DOC1 reads a document in the person's browser and keeps what it read, never the file (AD-9).
2. **Document text and outside models.**
   - Whether the text of a document may be sent to an outside model provider, to read it (DOC2) or to search profiles
     by meaning (PROF2), and which kinds of document never may.
   - The gateway can use the platform's own model or an outside provider, and is off by default.
   - One path already sends whole documents out. Questions made from a document for interviews send the PDF or image
     itself to the outside provider, outside the gateway and its usage log (XXIV-46).
   - Until it is answered, documents are read without a model.
3. **Onboarding and the personal address.**
   - PM-1 asks that onboarding cannot be finished until a personal mailbox is verified.
   - Since #106, everyone with a mailbox is asked at sign-in and can say they have none. Nothing waits on the answer.
   - The decision: whether finishing onboarding should wait for a confirmed address or a recorded "none".
4. **The sending connection.**
   - PM-2 and PM-4 ask for each person's personal account to be connected with permission to send only, keeping the
     @edurankai.in sender.
   - It is not built, because each way of building it breaks another rule of the same texts:
     - Sending as the @edurankai.in address through a personal account needs a password for the company's mail server
       entered into that account. XXIV-37 keeps that password on the server.
     - Without that password, mail sent through the personal account leaves from the personal address. PM-4 forbids
       that.
     - The provider classes the send permission as sensitive. An application asking for it must be verified by the
       provider before it can be offered beyond a small test group, with a published privacy policy and a review.
     - Mail sent through a person's own account counts against that account's limits. PM-4 says those must not carry
       organisational mail.
   - XXIV-38 says that where delivery is all that is needed, the way is a verified address and no mailbox permission.
     That is what is built (AD-10).
   - Recommendation: leave it unbuilt, unless the owner still wants it after reading the points above.
5. **Declining a proposed person.**
   - Who may decline a person proposed to their team, and with what review.
   - What happens to the person next. XXV-5 says employment is never affected.
   - This extends XXI's decision 8.
6. **The portal palette.** UX1 puts the command palette in the portal. The palette is loaded from `src/layouts/`, which
   is not changed without the owner's approval.

These directives also wait on decisions listed earlier:

| Decision | Listed as | Waited on by |
|---|---|---|
| Recordings and transcripts | XXI decision 14, and AD-4 | XXV-12 |
| The test database | XXIII decision 7 | XXIV-47 and XXV-44 |
| Domains and subdomains | XXIII decision 10 | XXIV-25 |
| Who approves a new position | XXIII decision 4 | XXIV-16 |
| Whether the portal HR desk may work the applicant pool | XXI decision 7 | XXV-30 |
| When the portal opens | XXI decision 3 | XXIV-13 |

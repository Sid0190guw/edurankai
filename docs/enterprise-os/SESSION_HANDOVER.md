# Session handover

Last updated: 2027-01-02.

## Where things stand

- Merged and live: #58 (setup button creates module tables), #59 (admin write checks, backup route,
  project analytics, mail segments), #60 (one HEI score engine; public ranking held behind a release
  flag), #61 (SAMARTH capability filters).
- Merged: #62 (HRMS engines in `src/lib/hrms/`, `/admin/hr/operating-model`, `/admin/hr/operating-tools`,
  these trackers).
- This pull request, Recruitment B: the recruitment rules in `src/lib/recruitment/`; every role's seats,
  closures, distribution and publication blockers at `/admin/recruitment/seats`; role coverage, products
  and duplicates at `/admin/recruitment/coverage`; the rule checks for one candidate at
  `/admin/recruitment/tools`. All three read; nothing writes. The two tools pages share
  `src/components/admin/ToolBench.astro`.

- HR desk (this pull request): HR staff get the HR system inside their own portal, without the admin
  console. `/portal/hr` with People, Today and Coming due; the `hr_staff` role (`employee.manage` and
  `leave.approve` only); a door on `/portal/employee` and a nav entry. Merged as #64.
- Recruitment C1 (this pull request): one desk per vacancy at `/admin/recruitment/seats/[id]`. Records the
  confirmations the publication gate reads, and publishes, pauses, resumes, closes, reopens, holds,
  resizes and adds cohorts, each change committed with its event (`src/lib/recruitment/desk.ts`,
  `store.ts`). The gate refuses only when the site switch `recruitmentPublicationGate` is on.

- Position access (this pull request): onboarding marked complete opens the HR workbench for people
  hired into People & Talent, with no role assigned by hand (`src/lib/workforce/position-access.ts`,
  `src/lib/hrms/hr-workbench.ts`, `/portal/employee/workbench`). The HR desk can mark a checked joiner
  complete. The role editor shows what a position opens. **Create module tables** now adds the `hr_staff`
  label.

- Leads and access from the portal (#80): an applied conversion on the promotions
  register ends an internship everywhere access is decided (`src/lib/auth/intern-conversion.ts`); the
  `hr_lead` role gives and takes back the HR desk at `/portal/hr/access`
  (`src/lib/workforce/desk-access.ts`); the `ops_coordinator` role records department heads and reporting
  lines at `/portal/organization/assign` (`src/lib/workforce/org-desk.ts`). Both roles reach nobody until
  the owner presses **Create module tables** and gives them on `/admin/users`. An independent security
  review found six issues before merge; all are fixed and listed in [TEST_EVIDENCE.md](TEST_EVIDENCE.md)
  ("Leads and access from the portal"). Merged as #80 on 2026-12-26.
- Hiring clock (this pull request, Directive XX's hiring rule): every open application has a decision
  deadline in working days, by position level and posting priority, at `/admin/recruitment/deadlines`
  and on each application's page. A daily run (`/api/cron/hiring-deadlines`) closes overdue applications
  only after the owner switches it on, telling each candidate it was for time and not merit. Directive
  XX's text and its first traceability are in this folder. Merged as #81 on 2026-12-26.
- Meetings for two to five people (#82, Directive XX-1 and XX-2): `public/meet-mesh.js`
  version 2 and the room page `/portal/meet/<code>`. One side of each pair offers; a page-load id and a
  generation number keep a reload or a rebuilt connection from being fed the old one's messages; a blip
  gets a grace period, a failure an ICE restart, then a fresh connection with back-off; tracks are
  swapped without renegotiating, so screen share, blur and a camera turned on later reach everyone. The
  room page joins without devices, keeps video elements across redraws, plays sound through its own
  elements, shows call state on each tile, and wires the device pickers. A relay is an optional connector
  (`src/lib/meet-ice.ts`, `/api/portal/meet/ice`). `scripts/meet-browser-check.mjs` runs it all in
  headless Chrome; it needs no database. Merged as #82 on 2026-12-26.
- Recruitment C2a (merged as #83 on 2026-12-27): an offer takes a seat, and a seat is never taken twice
  (`src/lib/recruitment/seat-guard.ts`). With the site switch `recruitmentSeatGate` on, an offer that
  takes a seat is written in one transaction under a row lock on its role and refused when no approved
  seat is free; off, offers are issued as before and the result says when one went beyond the seats.
  The stored waitlist (`src/lib/recruitment/waitlist.ts`, `recruit_waitlist`): a candidate is put on it
  from either offer page when every seat is held, told on their thread, and their place closes as
  offered when they are issued a letter; both vacancy desks show the order and take people off with a
  reason. Both offer pages show the role's seats (`src/components/recruitment/OfferSeatPanel.astro`).
  Reverse scripts for the waitlist and for the hiring clock's tables. A review before merge found 26
  issues (25 confirmed); all 25 are fixed and listed in [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Offers
  take seats, and the waitlist"). Among them: a letter sent again after a withdrawal or decline now
  clears it and is counted as a new offer; the reads under the lock run in savepoints, so a missing HR
  table no longer rolls back the letter; the candidate's page refuses a late signature on the server;
  the HR desk sees only the waitlist places it handles.
  Three further checks of those fixes found 30 more (the lock and handler, the waitlist and desks,
  signing); all 30 are fixed, among them one rule for how a letter ended (`src/lib/offer-end-state.ts`),
  the switch read strictly (an unread switch enforces the gate), guarded withdrawals, corrections and
  declines, and the candidate's page counting the expiry day to its end in India time. Three narrower
  limits are left and recorded in [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits").
- The C2b survey (careers pages, syndication, the apply flow, automatic status, cost) ran on
  2026-12-26 and its design brief was written on 2026-12-27; both are kept outside the repository, with
  the directive's audits. The brief splits C2b into three pull requests: C2b-1 (one public rule), C2b-2
  (automatic filled behind a switch, dry run first) and C2b-3 (seats on careers pages and the waitlist
  at Apply). One finding of the survey, that the careers page's "Positions" read
  `role_aicte.no_of_interns` rather than the approved seats, was acted on in C2b-3.
- Recruitment C2b-1 (merged as #84 on 2026-12-27): one public rule decides whether a posting is on
  offer, written once in SQL and once in JS in `src/lib/xscale/public-role.ts`, and every public surface
  asks it (the listings and counts, the job page, /apply, forms linked to a posting, site search, the
  jobs feed, the posting API, the sitemaps, IndexNow, the referral list). The stored status is read the
  same way on both sides. The posting API now answers 404 for a posting with no public page and drops
  pay claims from unpaid trainee postings. The SQL and the JS were compared row by row on an in-memory
  Postgres; see [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("One public rule for what is on offer"). The live
  counts after the deploy matched those before it.
- Recruitment C2b-2 (merged as #85 on 2026-12-27): a vacancy whose every approved seat has a joiner is marked
  filled on its own (`src/lib/recruitment/auto-status.ts`), once a day by `/api/cron/vacancy-lifecycle`
  (04:20 UTC), at most 20 a run, only once the owner switches `recruitmentAutoStatus` on; it is off. One
  decision per vacancy, the same on the seats page, both desks and the run. A full vacancy whose closing
  date has passed, that is overbooked or that has a joiner who finished is left for a person, and
  nothing is filled while the seats cannot be counted completely. Each fill is read again first and
  written by the desk's own writer with its history line, then audited. Nothing reopens on its own. The
  preview is always on: two tiles, the filter `?show=auto` and each role's sentence on
  `/admin/recruitment/seats`, and `?dry=1` on the run. Turning any site switch on or off now writes an
  audit row (`src/lib/feature-flag-change.ts`). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Filled on its
  own"). The live counts after the deploy matched those before it.
- Recruitment C2b-3 (this pull request): seat numbers on the careers pages and a waitlist place at
  Apply, both behind the switch `recruitmentPublicSeats`, off until the owner turns it on
  (`src/lib/recruitment/public-seats.ts`, `apply-waitlist.ts`). The job page's Seats fact and a line on
  each opportunities card show the total and the available only, with the time they were counted, and
  only when every part of the count was read; a count that could not be made says so and the page is
  not kept by the edge. Nothing is shown for a role not on offer, with no seats recorded or with a
  joiner who finished; a seat that has joined reads as one an offer holds, so nothing changes on a
  joining day. A list is counted in one statement pair. Positions
  (`no_of_interns`) is no longer shown. At step 6 the seats are counted again on the server, and when
  every seat is held the application is stored as usual and given a place with the source `apply`; the
  candidate is told on their thread only when the place was written, and on the confirmation page only
  of a place Apply made on an open application. The waitlist table gains a nullable actor and the
  `source` column (`db/recruitment-waitlist-schema.sql` and the setup module); until it has them the job
  page promises no place. The seats page previews it all with the switch on or off (`?show=public`),
  saying what Apply does by the switch and the table's shape, and the desks now say a role whose every
  seat has joined takes the waitlist (with a joiner who finished, applications, as Apply does then).
  Their advice for a passed closing date names only what a screen offers: no screen sets that date.
  Five reviews of the change found faults that were fixed before merging (listed in
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md), "Review"), and one older one, recorded in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits") and taken next. See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Seats on the careers pages").
- The re-application fix (this pull request): a person who applies again after a withdrawn or rejected
  application, once the cooling period has passed, now gets a new application. The two places that make
  an application from a finished form (`materialiseFromIntent()` in `src/lib/fee-waiver.ts`, which every
  /apply application takes today, and the paid path in `src/lib/payment-effects.ts`) took the oldest
  application for the role whatever its status, so such a person was shown the closed one and what they
  sent was dropped. Both now ask one rule, `existingApplicationFor()` in
  `src/lib/reapply-eligibility.ts`: a live application takes the form, as the database's index has it,
  and a closed one takes it only when it was made after the form was written, so a form left in the
  portal from before it cannot skip the cooling period. Step 6 (`checkReapply()`) now reads every
  application for the role, a live one first and then the one closed last, and a status changed from
  the list of applications now moves the time the cooling period counts from, on the rows whose status
  it changes. No switch, no table and no permission changes. The owner's four read-only queries for
  anybody already affected are in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Waiting on the owner"). The checks found an older fault,
  recorded there ("Known limits") and taken next: two requests for one form at the same moment store a
  second copy without a role, or on the paid path without the index a second live application. See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Applying again after a closed application"). Merged as #87
  and checked live.
- Claim links only for an account made with them (this pull request): the manual application page made
  a set-your-password link for any account that already had the typed address, and the claim page set
  that account's password. Found while tracing Directive XXI; fixed in `src/lib/auth/claim-link.ts` and
  the two pages, which also make no account for an address on a staff record. The owner's read-only query for any link already made is in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Waiting on the owner"). See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Claim links only for an account made with them"). Merged
  as #88 and checked live.
- Directives XXI and XXII saved and traced: the two texts, a row per section in
  [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md), the order in
  [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md) and the proposed decision registry (AD-6). The
  defects noticed while tracing are in the owner's private folder. Merged as #89.
- One form, one application, XXI slice 1: two requests that turn one form into an
  application at the same moment (a double press of step 6, or the browser and the payment provider
  confirming one payment) stored a second copy without a role, or on the paid path without the index
  two live applications. Every request for one form now writes the same application number (the
  form's own, or one made from the form's id where somebody else's application holds it), worked out
  before it looks for an existing application, so the database lets one insert through and the request
  it refuses takes the application the other made (`src/lib/one-form.ts`). Step 6 keeps the number of a
  form it reuses, so a rewrite of the form while another request is turning it into an application does
  not give the two requests two numbers. A failed check of the role or the account no longer drops it
  from the application. One payment confirmed twice is no longer flagged as a second fee where either
  run has the provider's payment id or the order already names the application, unless the refused run
  cannot read the order or the application, and a second press of step 6 that finds the form already
  used is shown the application. Two linked forms for one person now take one lock, so they cannot pass
  the one-active check together. No switch, no table, no permission. What
  is left, and one older fault the review found, are in [REMAINING_WORK.md](REMAINING_WORK.md) ("Known
  limits"). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("One form, one application"). Merged as #90
  and checked live.
- Directive XXIII saved and traced: the text, a row per section in
  [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (43 partly built, 12 not started), 27 slices
  and 8 owner decisions in [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md), and AD-7 (an HR partner
  assignment is information, not access). Two access defects found while tracing are in the owner's
  private audit register and wait for the owner's approval. Merged as #91 and checked live.
- The decision registry's spine, XXII slice B1: `hgov_decision_log` becomes one
  append-only record of every decision, a row per event under one decision key. The rules are pure, in
  `src/lib/decisions/registry-rule.ts`: 18 states and their moves, the 42 categories and what each needs,
  the authority a row claims and when automation may not settle a decision, and the reason and override
  rules. The writer, `recordDecisionEvent()` in `src/lib/horizon/governance/ledger.ts`, reads the chain's
  tail inside its insert, and three unique indexes turn a race into a retry against the row that won.
  Triggers refuse UPDATE, DELETE and TRUNCATE, except retention writing `anonymised` over the subject.
  `verifyDecisionRegistry()` checks every link and every row's hash from the first row. It is switched
  off (`decisionsRegistry`), the switch is not in the catalogue, and nothing calls the writer: B2 or B3
  adds both. The owner presses **Create module tables** (the `decision-registry` module), or pastes
  `db/decision-registry.sql`; the undo is `db/decision-registry-rollback.sql`. What it leaves is in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits"). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md)
  ("The decision registry's spine"). Merged as #92 and checked live; the registry itself is not live
  until the owner runs its schema.
- The six decisions in the registry, XXII slice B2: the AI boundary's guards for
  hiring, rejection, termination, promotion, compensation and discipline (`src/lib/ai-boundary.ts`) record
  each decision in the registry through `recordDecisionEvent()`, as two rows under one correlation id
  (proposed, then how it was settled), with the recommendation cited by id and a departure from it held to
  the override rule. `withHumanAuthority()` records whether the change it guards was carried out, and
  `requireHumanDecision()` refuses a decision already carried out. `decisionsFor()` and `overrides()` read
  the registry beside `ai_human_decisions`, which nothing writes any more, and the HORIZON report shows
  both. Nothing calls the guards yet; the switch's catalogue row comes with B3. HR intelligence still
  counts only the older table, which is the owner's decision 16. What it leaves is in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits"). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md)
  ("The six decisions in the registry"). Merged as #93 and checked live; nothing calls it there yet.
- The HR partner register, XXIII slice J1: `hr_partner_assignments`
  (`src/lib/hr/partner-schema.ts`), its pure rules (`src/lib/hr/partner-rule.ts`) and its store
  (`src/lib/hr/partner-register.ts`). The HR desk names a primary, a secondary and an escalation HR partner
  for a department, a team or one person on `/portal/hr/partners`, ends or withdraws one with a reason, and
  sees who has none and what each partner holds. A person's partner is found most specific first (them,
  their team and its parents, their department), role by role, passing over a partner who can no longer
  act as one. The person sees theirs on `/portal/employee` and the track portals; HR on each record.
  Information only (AD-7): it writes no routing edge until XXIII owner decision 1. No switch: until the
  owner presses **Create module tables** (the `hr-partner-register` module) or pastes
  `db/hr-partner-register.sql`, the page says it is not set up and the portal shows no card. What it leaves
  is in [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits"). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md)
  ("The HR partner register"). Merged as #94 and checked live; the register is not live until the owner runs its
  schema.
- The requirement registry, XXIII slice N1: `org_requirements`, `org_requirement_events` and
  `org_requirement_links` (`src/lib/needs/requirement-schema.ts`), its pure rules (`src/lib/needs/requirement-rule.ts`),
  its route (`src/lib/needs/requirement-route.ts`) and its store (`src/lib/needs/requirement-register.ts`). Anybody
  with an open employee record raises a requirement of one of the 22 categories on
  `/portal/employee/requirements`, about a person, a position, a team, a project, a department or the whole
  organisation. It is routed from the organisation graph to the kinds of authority its category names, has a
  person accountable and a next review date while it is active, moves through the fourteen states with every
  change in its history, and closes only with a recorded outcome. The work starts only from approved, and only
  the people its route names decide it; its details stand once it is approved. Decisions go to the decision
  registry, which is switched off until B3. Seen only by the people named on it (AD-8), with that condition in
  the query of every read of its row, and handed or assigned only to somebody the person can already see in the
  organisation graph (for a handover, never an internship). Its graph reads run inside `graphReadsChecked()`, a
  new, additive export of `src/lib/org-graph.ts`, so a failed read saves nothing instead of storing "nobody is
  recorded". Its tables have row security on, and neither they nor the sequence that numbers them give the API
  roles any privilege. No switch: until the owner presses **Create module tables** (the `requirement-registry`
  module) or pastes `db/requirement-registry.sql`, the page says it is not set up. Two reviews before the
  merge. The first found 22 defects and 21 are fixed here; the sentence carried in the page address (`?msg=`)
  is left as on the other portal pages. The second, of the change with those fixes, found 29 distinct defects
  (35 findings) and 27 are fixed here; it left the same `?msg=` sentence and the link check (a link checks
  that the record exists, not that the person linking may see it). Both are in
  [REMAINING_WORK.md](REMAINING_WORK.md) ("Known limits"). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("The
  requirement registry"). Merged as #95 and checked live; the registry is not live until the owner runs its
  schema.
- Inbound mail (#96, merged and deployed). The scheduled IMAP poll had failed on every run since 2026-12-25, with
  "an inbound message could not be stored", so no mail reached anybody's inbox in the product. The poll holds
  its place until a message is stored, so one message that cannot be stored stops every message after it.
  Two causes are closed. (1) The address lookup refused every message whenever the mail-platform tables were
  only partly there. The setup button creates them in two modules, so one of the two succeeding without the
  other was enough. It now uses the company-address mapping, as it always did, when no receiving mail domain
  is verified, because configured routing cannot match anything then. (2) A NUL character or an over-long
  header made the insert fail. Every field is now cleaned to what its column accepts, and a message still
  refused for its data is stored as its plain text, with a sentence saying so. Any other failure still stops
  the poll where it is. The poll now logs the database's own reason and reports its SQLSTATE, which the
  scheduled run prints. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Inbound mail no longer stops on one
  message"). The first scheduled run after the deploy still failed, and its log named the database's code,
  42702, an ambiguous column, which neither of those two causes raises: the next bullet.
- Inbound mail, the lookup Postgres refused (#99, merged and deployed). The lookup that finds an arriving message's
  recipients through the mail platform's tables selected a bare `id` from three joined tables that each have
  one. Postgres refuses that statement before it reads a row, so once those tables existed every arriving
  message failed at its first address, on both doors, and the poll held its place on the first one. It is not
  a schema error, so #96's fallback to the company-address mapping never ran. Every column the lookup selects
  now names its table. Run against a real Postgres (PGlite) with the repository's own mail DDL: 42702 on the
  code as merged, and with the fix the company mapping, a configured mailbox, an alias, an alias target and an
  address row each reach the right people, and the message is stored once and threaded. See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Inbound mail: the lookup Postgres refused"). Whether the live poll now
  moves on is read from the next scheduled run.
- HR letters on the HR desk (#97, merged and checked live; the owner's report of 2026-12-30). People who work in HR from
  the portal could not extend an offer, or issue a completion certificate, a letter of recommendation or a
  warning, and the HR leads, whose records are internships, could not open the desk at all.
  (1) The HR desk opens on an internship record when the account is the HR lead (`hr_lead`, which only the
  owner sets, by hand), in the desk gate and the workspace door alike; `hr_staff` on an internship is still
  refused. (2) The desk extends an offer from the interview stage, confirmed with a tick, through the console's
  own handler; the letter follows at the offer stage as before. (3) A Letters tab: letters of recommendation, to
  whom it may concern and completion letters (`/portal/hr/letters/write`, sent through `/api/portal/hr/letter-send`),
  warnings and their appeals (`/portal/hr/warnings`), and experience, relieving and no-objection letters
  (`/portal/hr/documents`), each on the console's own library. On the desk every one is about a person picked
  from the register, never the viewer's own record, never emailed to the viewer's own address. The framed
  completion certificate stays on the completion review. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("HR letters
  on the HR desk").
- Sign-ins switched off for absence (#98, merged and checked live; the owner's report of 2026-12-30). Each morning, after the
  attendance sweep and from the same assessment, `src/lib/hr/absence-switch.ts` warns a person by email at two
  working days in a row with nothing recorded, and at three, after that warning, switches their sign-in off and
  ends their sessions. It emails them and their reporting manager, and notifies the manager and the HR leads in
  the portal. The employee record is not touched. Somebody above them in the reporting line, their department
  head, the HR lead or the owner switches it back on, with a reason, from `/portal/manager/sign-ins`. It covers
  interns, apprentices and scheduled weeks; core hours, officers and the owner's account are left out. It ships
  off: the owner presses Create module tables, reads the preview on `/admin/hr/attendance/absence-switch` and
  turns it on there, and no day before that counts. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Sign-ins switched
  off after three unrecorded working days").
- A log of the mail that passes through the site (#100, merged and checked live; the owner's report of 2026-12-30). The owner
  gets `/admin/mail/log` (`settings.edit`): mail sent from the site's mailboxes, mail received, the site's own sends
  from the send log, and arrivals that reached nobody. Times, addresses, subjects and outcomes only, never what a
  message says; each view is audited before anything is read; mail to or from the counselling address is left out
  of every list. Both inbound doors now record a message for an address nobody holds in `mail_inbound_unrouted`
  (180 days), which exists once the owner presses Create module tables. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md)
  ("A log of the mail that passes through the site"). The four scheduled polls after it all succeeded.
- The time allowed for each task (#101, checked live; the owner's report of 2026-12-30, directive I.4, II.4 and
  III.5). Every task can carry the working time it is expected to take, apart from its due date: a duration from
  days down to microseconds, at most 365 days, or No set time with a reason. The board's Assign a task and a
  project's assign form ask for it whenever it can be recorded. The task's page shows it, who set it and when, and
  every setting, and lets the person who assigned the task or the department lead change it, with a reason, while
  the work is still to be done. Each setting is written with its record in one statement
  (`employee_task_duration_changes`). Nothing compares it with the time taken. It needs Create module tables (the
  `task-durations` module). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("The time allowed for each task").
- Asking for more time (#102, checked live; the owner's report of 2026-12-30, directive I.6.2, I.9.2, I.11.4 and
  II.5). The person doing a task asks for a longer time allowed, a later due date or both, with a reason, while the
  work is still to be done; one request is open per task, and the asker can withdraw it. The person who assigned
  the task or the department lead approves it, which sets what it asked for in the same statement that closes it
  and writes the record of the time allowed, or declines it with a reason. The reason and the note are read only
  by the asker and the deciders. The board lists what waits on its viewer. It needs Create module tables (the
  `task-time-requests` module). See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Asking for more time").
- The time worked on a task (#103, checked live; the owner's report of 2026-12-30, directive I.3, I.4, I.5, I.6,
  I.8, I.12 and I.14). The people doing a task record the time they spend on it, each for themselves: a timer
  started and stopped on the task's page, whose two ends are the database's clock, or a span entered by hand in
  India time and marked as such. One timer runs per person, and nothing a person records may overlap anything
  else they recorded. A mistake is voided with a reason and stays in the record, struck through. The page shows
  the time recorded and the time allowed less it; the entries and the time per person are read only by the
  person who recorded them and the people who govern the task. The board shows a running timer with its own
  Stop, and each card the time recorded. It needs Create module tables (the `task-work-time` module). See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Time worked on a task").
- A suggested time from finished work (#104, checked live; the owner's report of 2026-12-30, directive I.11.1,
  I.11.2, III.5.3 and III.5.4). Whoever sets a task's time allowed is shown how long finished work in the same
  department took: the median of the time recorded on at least 5 approved or completed tasks from the last
  year that they can see, with the range most of them fell in (method `finished-work-v1`). When nothing is set
  yet the form starts with it; a first time outside the range needs a reason, kept with the setting and shown
  to everybody who can see the task. On the board and a project's form it comes from "Suggest a time", which
  writes nothing; a refused form comes back with everything typed. Every setting made with a suggestion
  records it. It needs Create module tables (the `task-estimates` module). See
  [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("A suggested time from finished work").
- Copies of EduRankAI mail in personal mailboxes (#105, checked live; the owner, 2026-12-31, and directive XXIV
  sections 36 to 40). Each person turns copies on for themselves at `/portal/employee/mail/copies` with a code
  sent to the personal address they give; every message that reaches their inbox from then is sent there as
  well, through the company mail server under the EduRankAI name, as a whole copy or, if they choose, a notice.
  Counselling mail is announced, never copied. Failed sends are kept and tried again, never marked sent. The
  owner's page is `/admin/mail/copies` (the daily number, mail from outside as notices, who has copies on with
  addresses mostly hidden, every copy). It needs Create module tables (the `mail-personal-copies` module) and
  the switch **Mail: copies to personal addresses**. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Copies of
  EduRankAI mail in personal mailboxes").
- Asked for a personal address at sign-in (#106, checked live; the owner's specification of 2026-12-31). While
  the switch **Mail: ask for a personal address at sign-in** is on, with copies on, a sign-in of anyone whose
  mailbox is open to them goes first to their copies page, until they confirm a personal address, have a code on
  its way, or say they have none ("I have no personal email address", recorded in
  `mail_personal_destinations.none_declared_at`). Every sign-in that opens a session for someone who may have a
  mailbox asks; the workspace, the HR desk and the console's home ask once a day for whoever stays signed in. The
  check is bounded at 2.5 seconds and never stops a sign-in. It needs Create module tables pressed again (the
  column) and the switch. See [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Asked for a personal address at sign-in").
- Directives XXIV and XXV and the personal mailbox specification, saved and traced (#107, checked live).
  - The texts are in this folder with requirement ids: XXIV-0 to XXIV-48, XXV-0 to XXV-46 and PM-1 to PM-7.
  - They are traced section by section in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md):
    - XXIV: 32 sections partly built and 17 not started;
    - XXV: 37 partly built and 10 not started;
    - the specification: 5 partly built, 1 deployed and not yet verified in use, and 1 not started.
  - [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md) ("Directives XXIV and XXV") has their order and six owner
    decisions. The order is twenty-one slices of their own, with XXIV-48's ten priorities first.
  - Two architectural decisions are proposed: AD-9 (a document is read, not kept) and AD-10 (personal mailbox
    delivery uses a proven address).
  - Nothing in the product changed.
- Each person's EduRankAI notices at their personal address (MAIL2, #108; the owner's request of 2026-12-31, PM-3
  and XXIV-38). While the switch **Mail: notices to personal addresses** is on, with copies on, each notice in a
  person's bell goes to the personal address their copies go to, in the same runs and within the same daily
  number (at most half of it, and 30 a person a day).
  - Routine work goes whole, with a link. Everything else says only that a notice is waiting, with a link that
    needs sign-in and nothing about what it is; that is always so for health, conduct, leave, pay and the like,
    and for everyone who chose notices only.
  - A notice that announces mail, a channel post, the activity roll-up and a learning nudge are never sent.
  - The owner's page shows the notices' counts, cost and record, never what kind anyone was sent. The person's
    page lists their own last ten.
  - It needs Create module tables pressed again (the `mail-personal-notices` module) and the switch. See
    [TEST_EVIDENCE.md](TEST_EVIDENCE.md) ("Notices at the personal address").
- The owner's report of 2026-12-30 comes before the plan's next slice, one pull request each:
  - inbound mail (#96, and the lookup it left refusing every message, #99);
  - the HR letters (offer, completion certificate, recommendation, warning) on the HR desk, for the HR
    leads too (#97);
  - switching off a sign-in after three working days of unexplained absence, with reactivation by the
    person's lead or above (#98);
  - a log of the mail people send from the company's addresses (#100);
  - the task-wise durations: the time allowed for each task (D1, #101), asking for more time (D2, #102), the
    time worked and the time left (D3, #103), and a suggested time from finished work (D4, #104).
  Then came the owner's request of 2026-12-31, mail in personal mailboxes: copies (#105) and asking for a personal
  address at sign-in (#106). Then Directives XXIV and XXV and the specification were saved and traced (#107), and
  the first slice of their order sent each person's notices to the same address (MAIL2, #108). Next is the rest of
  the combined order in [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md) ("Directives XXIV and XXV").

## How to resume

0. Read [MASTER_SPECIFICATION.md](MASTER_SPECIFICATION.md) first; it gives the reading order.
1. Read [RECRUITMENT_CHECKLIST.md](RECRUITMENT_CHECKLIST.md) and [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md).
   Five directives are saved in this folder, with the personal mailbox specification, and traced section by
   section in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md):
   - XXI: applicant intake, HR-controlled onboarding, organisational deployment;
   - XXII: credentials, leadership recommendations, the decision log, founder governance;
   - XXIII: employee journey, people care, organisational needs;
   - XXIV: documents into execution, onboarding forms, the workforce desk, task notices;
   - XXV: professional discovery, team readiness, workspaces people can finish their work in.

   Done so far:
   - XXI slice 1 (intake integrity).
   - The decision registry's spine (B1, #92).
   - B2, the six decisions in the registry (#93; AD-6: the owner confirms the decision and runs its schema).
   - XXIII's HR partner register (J1, #94) and requirement registry (N1, #95) are built (AD-7, AD-8; the owner
     runs their schemas).
   - The owner's report of 2026-12-30 and request of 2026-12-31 (above, under "Where things stand").
   - MAIL2, the first slice of the combined order for XXIV and XXV (#108).

   Next in the combined order in the build plan ("Directives XXIV and XXV", "The combined order from here"):
   Recruitment C3 (stored acknowledgements, pay sources), then FORM1. Recruitment D (the adaptive application)
   comes with DOC1.
2. Read [REMAINING_WORK.md](REMAINING_WORK.md) for the order after that.
3. Before building on a table, read its writer and its `db/` file; a table only `ensureOnce()` creates
   may not exist in production.

## Things that are easy to get wrong here

- No engine in this series decides anything about a person. Classifiers advise a human reviewer.
- Never invent an opening, a pay figure, a market source or an applicant.
- Every internship is unpaid except `llm-engineering-intern`, decided by `publicCompensation()`.
- Documents are links, not uploads; parsing happens in the browser.
- The owner sent the personal-mail request, Directives XXIV and XXV and the specification on the evening of
  2026-12-31, India time. The code comments of #105 and #106 call it 2027-01-01; the trackers say 2026-12-31.
  Take times from GitHub or the site's `Date` header, not from the clock of the machine the work is done on,
  which has run hours behind.

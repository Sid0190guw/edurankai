# Remaining work

In the order it will be done. Each item names what proves it finished.

0. **HR desk in the portal.** Done in this pull request: `/portal/hr` and its four pages, the `hr_staff`
   role, the workspace door and the nav entry. Next on the desk, each with its own write check and audit
   row: attendance corrections on behalf of a person, onboarding and document steps, and record changes
   routed as requests. Money (withdrawal approval) and payroll stay off the desk until the owner decides.

   **Position access (this pull request).** Onboarding marked complete now opens a position's features
   without anybody assigning them, starting with People & Talent: the HR workbench at
   `/portal/employee/workbench`, a door on the workspace, the nav and the track portals, Mark onboarding
   complete on the HR desk (from Checked only), and the permission preview on the role editor. Next:
   (a) the HR desk itself for HR hires who are not interns, granted at onboarding completion as a
   recorded, per-person act with a revoke when the record closes, and record checks on the approvals
   pages; (b) letting the role's creator configure what the position opens (the directive's section 8
   asks for configuration, and this pull request builds only the preview); (c) bundles for the other
   departments.

   **Leads and access from the portal (this pull request).** An applied conversion on the promotions
   register now ends an internship everywhere access is decided. The HR lead gives and takes back the HR
   desk at `/portal/hr/access` for People & Talent and the Founder's & Executive Office. Operations
   coordinators record department heads and reporting lines at `/portal/organization/assign`. Next:
   `/portal/team` still opens only for the `department_head` role; whether a head recorded in the graph
   should open it too is the owner's decision.

1. **Recruitment B: engines and read-only surfaces.** Done in this pull request: `src/lib/recruitment/`,
   `/admin/recruitment/seats`, `/admin/recruitment/coverage` and `/admin/recruitment/tools`.
2. **Recruitment C: stored state and wiring.** C1 done in this pull request: the desk at
   `/admin/recruitment/seats/[id]`, stored confirmations and vacancy events, the publication-gate switch,
   reasons on the role editor's stopping statuses. C2a done in this pull request: offers take seats under
   a row lock behind the switch `recruitmentSeatGate`, the stored waitlist on both offer pages and both
   vacancy desks, the seats on both offer pages, and reverse scripts (proof: the concurrency test in
   `src/lib/recruitment/seat-guard.test.ts`). C2b-1 done in this pull request: one public rule for what
   is on offer (`src/lib/xscale/public-role.ts`), asked by the careers listings and counts, the job page,
   /apply, forms linked to a posting, site search, the jobs feed, the posting API, the sitemaps and
   IndexNow (proof: the SQL and the JS compared row by row on an in-memory Postgres, and the live feed,
   careers and sitemap counts compared after the deploy). C2b-2 done in this pull request: a vacancy
   whose every approved seat has a joiner is marked filled once a day by `/api/cron/vacancy-lifecycle`,
   behind the switch `recruitmentAutoStatus` (off), with the preview always on at
   `/admin/recruitment/seats?show=auto` and `?dry=1` on the run, and every site switch change audited
   (proof: `src/lib/recruitment/auto-status.test.ts` and the whole run on an in-memory Postgres). C2b-3
   done in this pull request: seat numbers (the total and the available, nothing else) on the job page
   and the opportunities list, and a waitlist place at Apply when every seat is held, both behind the
   switch `recruitmentPublicSeats` (off), with the preview always on at
   `/admin/recruitment/seats?show=public`; the job page no longer shows Positions as a second seat
   number (proof: `src/lib/recruitment/public-seats.test.ts`, `apply-waitlist.test.ts`, and the list's
   statements compared with the desks' on an in-memory Postgres). The re-application fix done in this
   pull request: a person who applies again after a withdrawn or rejected application, once the cooling
   period has passed, now gets a new application, on /apply and on the paid path alike. A live
   application for the role still takes the form, as the database's own index has it, and so does a
   closed one made after the form was written, so a form left in the portal from before it cannot skip
   the cooling period (`existingApplicationFor()` in `src/lib/reapply-eligibility.ts`). Step 6 now reads
   every application for the role, a live one first and then the one closed last, as the linked forms
   do, and a status changed from the list of applications now moves the time the cooling period counts
   from, on the rows whose status it changes. Proof: `src/lib/live-application-guard.test.ts`, and the
   same paths on an in-memory Postgres with the real index. One form, one application (XXI slice 1),
   done (#90): two requests for one form at the same moment store one application. The
   second is answered with it when it reads the form before the first has spent it, and on step 6 and
   the paid path when it reads it after; what is left is in "Known limits" (proof:
   `src/lib/live-application-guard.test.ts` and the same races on an in-memory Postgres, with and without
   the index, in TEST_EVIDENCE.md). Next: C3, acknowledgements and pay sources.
3. **Recruitment D: adaptive application.** Form composer, in-browser parsing, Resume A and Resume B,
   recruiter comparison, alternative vacancies. Proof: tests and a live application run on a phone.
4. **HRMS vertical slice.** Store the catalogue, grants and access requests; My Day, Assign work,
   Review and Handover for R11 and R08, with server-side checks and audit. Proof: live screens and
   permission tests.
5. **Open audit items** held in the private register, fixed one pull request at a time.
6. **Directive XX, in its order (XX-39).** The hiring clock (XX-H) is built. Next, the parts that need no
   new spending: interviews, approval deadlines and hiring deadlines on the personal calendar with week,
   month and agenda views (XX-7); the availability engine over the calendar's sources (XX-8); one slot
   booking engine with reservation under a lock (XX-10), then interview scheduling on it (XX-13 to XX-15);
   form versioning (XX-29). Calls of two to five people are done (#82). A forwarding server
   for larger calls (XX-2) and transcription (XX-3) wait on the owner.
   [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) has each line and its proof.
7. **Directives XXI and XXII, in the order of [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md).** Intake
   integrity (XXI slice 1) is done (#90). Directive XXIII is traced and planned in the same file. The
   decision registry's spine (B1, AD-6) is done (#92) and switched off. B2, which records the six
   decisions the AI boundary reserves for a person in it, is done (#93); nothing calls those guards yet.
   XXIII's HR partner register (J1) is done (#94), and the requirement registry (N1) is done (#95);
   both need Create module tables. Next the three lists in their own orders. Items 2 to 4 and 6
   above fall inside them and are taken where the plan puts them. Each slice's owner decisions are listed
   at the end of its part of the plan.
8. **Mail in personal mailboxes (the owner, 2026-12-31), before items 2 to 4 and 7.**
   - Built: copies of each person's EduRankAI mail in their personal mailbox, sent to an address they confirm with a
     code (#105, checked live; `src/lib/mail-copies.ts`, `/portal/employee/mail/copies`, `/admin/mail/copies`).
     Behind the switch `mailPersonalCopies` (off).
   - Built: asking every person for a personal address at sign-in, and once a day while they stay signed in, with a
     way to say they have none (#106, checked live; `src/lib/mail-address-ask.ts`). This is the requirement the
     owner's specification of 2026-12-31 sets. Behind the switch `mailPersonalAddressAsk` (off).
   - Done: Directives XXIV and XXV and the specification, saved in this folder and traced (#107, checked live). Their
     order is in [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md) ("Directives XXIV and XXV").
   - Built in this pull request: MAIL2, each person's EduRankAI notices sent to the same personal address (#108;
     `src/lib/mail-notices.ts`, on the same two pages). Whole only for routine work; everything else says only that a
     notice is waiting, with a link that needs sign-in. Behind the switch `mailPersonalNotices` (off), which works
     only with copies on. It needs Create module tables pressed again.
   - Next, one pull request each: Recruitment C3, then FORM1.
   - Waiting on the owner (below):
     - how fast mail from outside reaches EduRankAI;
     - the sending connection the specification describes, a personal mailbox connected with permission to send
       only.
   - Proof for each: tests, and the live page.

## Waiting on the owner

- The six decisions of Directives XXIV and XXV. Each is set out at the end of their part of
  [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md).
  1. Whether documents are uploaded, or read in the browser.
  2. Whether document text may be sent to an outside model.
  3. Whether finishing onboarding waits for a personal address or a "none".
  4. The sending connection. Recommended: not built, for the four reasons given there and in AD-10.
  5. Who may decline a person proposed to their team.
  6. The portal command palette, which needs a change to `src/layouts/`.
- Whether unpaid internships are lawful and correctly classified in each place they are offered (the
  pay rule itself is unchanged).
- The internship week: the specification's exactly 40 hours including training, or the current 36
  hours (six days of six hours, set on 2026-12-04).
- A closing date that passes: today the careers gate closes the role at that instant (on every public
  surface alike since C2b-1); the specification says time never closes hiring.
  `/admin/recruitment/seats` lists the roles where the two disagree.
- How many postings the one public rule (C2b-1) moves. Counts only, no names; run in the Supabase SQL
  editor: `SELECT COALESCE(to_jsonb(r)->>'job_status','(null)') AS js, is_open, COUNT(*) FROM roles r
  GROUP BY 1,2 ORDER BY 1,2;` A row whose status is not PUBLISHED or empty but whose `is_open` is true
  has now left the jobs feed, site search, the step-2 list and form links (every careers list had
  already dropped it). A PUBLISHED row with `is_open` false now shows as closed on its own page and
  takes no application. Re-open such a posting with the status control on `/admin/roles/[id]`, which
  sets both.
- The seat count for each listing. Only `roles.openings` is read as seats (or an approved requisition,
  once one is linked to a role); `no_of_interns` is not an approval.
- What GIRIVON and Everything.support are, and which departments hire for them.
- Which of the two talent table families to build on.
- The held SAMARTH rewrite.
- Super-admin scope, payroll dual control, and where the signing key is kept.
- Pressing **Create module tables** at `/admin/setup` (it now also creates the recruitment desk's two
  tables), or running `db/recruitment-schema.sql`.
- For the decision registry (B1): pressing **Create module tables** again, which now also brings
  `hgov_decision_log` up to the registry (the `decision-registry` module), or pasting
  `db/decision-registry.sql` into the Supabase SQL editor. It adds 25 empty columns, seven indexes and
  the triggers that refuse UPDATE, DELETE and TRUNCATE, and lets `agreed_with_system` be empty; no
  existing row changes. Nothing is written to the registry until B3 adds its switch. To check it
  afterwards, counts only: `SELECT COUNT(*) FILTER (WHERE decision_key IS NULL) AS older,
  COUNT(*) FILTER (WHERE decision_key IS NOT NULL) AS registry FROM hgov_decision_log;` and
  `SELECT tgname FROM pg_trigger WHERE tgrelid = 'hgov_decision_log'::regclass AND NOT tgisinternal;`
  (two rows, `hgov_decision_log_no_change` and `hgov_decision_log_no_truncate`). The undo is
  `db/decision-registry-rollback.sql`, which does nothing until its `confirm` line is changed and refuses
  once any decision is recorded.
- For the HR partner register (J1): pressing **Create module tables** (the `hr-partner-register` module),
  or pasting `db/hr-partner-register.sql` into the Supabase SQL editor. It creates one empty table,
  `hr_partner_assignments`, and three indexes; no existing table changes. To check it afterwards, counts
  only: `SELECT status, COUNT(*) FROM hr_partner_assignments GROUP BY status;` The undo is
  `db/hr-partner-register-rollback.sql`, which does nothing until its `confirm` line is changed.
- For the requirement registry (N1): pressing **Create module tables** (the `requirement-registry` module), or
  pasting `db/requirement-registry.sql` into the Supabase SQL editor. It creates three empty tables,
  `org_requirements`, `org_requirement_events` and `org_requirement_links`, and their indexes, then switches row
  security on for those three and takes every privilege on them away from the `anon` and `authenticated` roles;
  no existing table changes. Either way it is all or nothing: if a table is missing when the last statement runs,
  it stops with a sentence naming it and nothing is kept. To check it afterwards, counts only:
  `SELECT status, COUNT(*) FROM org_requirements GROUP BY status;`
  The undo is `db/requirement-registry-rollback.sql`, which does nothing until its `confirm` line is changed.
- For the absence switch (the owner's report of 2026-12-30): pressing **Create module tables** (the
  `hr-absence-switch` module), or pasting `db/hr-absence-switch.sql` into the Supabase SQL editor. It creates three
  empty tables, `hr_absence_switch_settings`, `hr_absence_switch_offs` and `hr_absence_switch_warnings`, and their
  indexes. Then it switches row security on for those three and takes every privilege on them away from the `anon`
  and `authenticated` roles. No existing table changes. Then, at `/admin/hr/attendance/absence-switch`, press
  Preview and read who the morning run would warn or switch off and why. Anybody whose attendance is marked in
  batches rather than every day would show up there. Then turn the rule on, with the day it counts from. To check
  it afterwards, counts only: `SELECT COUNT(*) FILTER (WHERE restored_at IS NULL) AS off_now, COUNT(*) AS ever
  FROM hr_absence_switch_offs;` The undo is `db/hr-absence-switch-rollback.sql`, which does nothing until its
  `confirm` line is changed. Switch every sign-in that is still off back on before running it.
- For the mail log (the owner's report of 2026-12-30): pressing **Create module tables** (the
  `mail-inbound-unrouted` module), or pasting `db/mail-inbound-unrouted.sql` into the Supabase SQL editor. It
  creates one empty table, `mail_inbound_unrouted`, and its two indexes, then switches row security on for it and
  takes every privilege on it away from the `anon` and `authenticated` roles. No existing table changes. Until then
  `/admin/mail/log` says "Reached nobody" is not set up. To check it afterwards, counts only:
  `SELECT door, COUNT(*) FROM mail_inbound_unrouted GROUP BY door;` The undo is
  `db/mail-inbound-unrouted-rollback.sql`, which does nothing until its `confirm` line is changed.
- For the time allowed for each task (the owner's report of 2026-12-30): pressing **Create module tables** (the
  `task-durations` module), or pasting `db/task-durations.sql` into the Supabase SQL editor. It adds four empty
  columns to `employee_tasks` (`allocated_us`, `duration_exception`, `duration_set_by_user_id`, `duration_set_at`)
  and creates one empty table, `employee_task_duration_changes`, with one index. Then it switches row security on
  for that table and takes every privilege on it away from the `anon` and `authenticated` roles. No existing value
  changes. Until then the forms create tasks without a time allowed and say so. Afterwards every existing task
  shows "Not set" until the person who assigned it, or the department lead, sets it on the task's page. To check
  it afterwards, counts only: `SELECT COUNT(*) FILTER (WHERE allocated_us IS NOT NULL) AS with_time, COUNT(*)
  FILTER (WHERE duration_exception IS NOT NULL) AS no_set_time, COUNT(*) AS tasks FROM employee_tasks;` The undo is
  `db/task-durations-rollback.sql`, which does nothing until its `confirm` line is changed; it removes every time
  allowed and its record, and no task.
- For asking for more time on a task (the owner's report of 2026-12-30): pressing **Create module tables** (the
  `task-time-requests` module, which runs after `task-durations`), or pasting `db/task-time-requests.sql` into the
  Supabase SQL editor after `db/task-durations.sql`. It creates one empty table, `employee_task_time_requests`, with
  two indexes, one of which lets a task have only one open request. Then it switches row security on for that
  table and takes every privilege on it away from the `anon` and `authenticated` roles. No existing table changes.
  Until then nobody can ask for more time: a task's page says it is not switched on yet, or, while the time
  allowed is not set up either, says that instead. To check it afterwards, counts only:
  `SELECT outcome, COUNT(*) FROM employee_task_time_requests GROUP BY outcome;` The undo is
  `db/task-time-requests-rollback.sql`, which does nothing until its `confirm` line is changed; it removes every
  request, and keeps what approvals already set on the tasks and in the record of the time allowed.
- For the time worked on a task (the owner's report of 2026-12-30): pressing **Create module tables** (the
  `task-work-time` module, which runs after `task-durations`), or pasting `db/task-work-time.sql` into the
  Supabase SQL editor after `db/task-durations.sql`. It creates one empty table, `employee_task_time_entries`, with
  three indexes, one of which lets a person have only one timer running. Then it switches row security on for
  that table and takes every privilege on it away from the `anon` and `authenticated` roles. No existing table
  changes. Until then nobody can record time worked: a task's page says it is not switched on yet. To check it
  afterwards, counts only: `SELECT source, COUNT(*) FILTER (WHERE voided_at IS NULL) AS counting, COUNT(*) AS
  entries FROM employee_task_time_entries GROUP BY source;` The undo is `db/task-work-time-rollback.sql`, which
  does nothing until its `confirm` line is changed; it removes every entry of time worked, and no task.
- For the suggested time from finished work (the owner's report of 2026-12-30): pressing **Create module
  tables** (the `task-estimates` module, which runs after `task-durations` and `task-work-time`), or pasting
  `db/task-estimates.sql` into the Supabase SQL editor after `db/task-durations.sql` and `db/task-work-time.sql`.
  It adds seven empty columns to `employee_task_duration_changes`, the record of every setting of a time
  allowed. No table is created and no existing value changes. Until then every time allowed is set exactly as
  before, with no suggestion shown and none recorded. To check it afterwards, counts only: `SELECT
  suggestion_method, COUNT(*) AS settings, COUNT(override_reason) AS with_reason FROM
  employee_task_duration_changes GROUP BY suggestion_method;` The undo is `db/task-estimates-rollback.sql`, which
  does nothing until its `confirm` line is changed; it removes the suggestion recorded with each setting and every
  reason given for leaving one, and keeps every time allowed and its record.
- For copies of EduRankAI mail in personal mailboxes (the owner, 2026-12-31): pressing **Create module tables**
  (the `mail-personal-copies` module), or pasting `db/mail-personal-copies.sql` into the Supabase SQL editor. It
  creates three empty tables, `mail_personal_destinations`, `mail_personal_copies` and
  `mail_personal_copy_settings`, and four indexes, then switches row security on for those three and takes every
  privilege on them away from the `anon` and `authenticated` roles. No existing table changes. Then turning on
  **Mail: copies to personal addresses** on `/admin/feature-flags`. Until both, nothing is copied, the mailboxes do
  not offer the page, and `/admin/mail/copies` says which of the two is missing. To check it afterwards, counts
  only: `SELECT status, COUNT(*) FROM mail_personal_copies GROUP BY status;` and `SELECT COUNT(*) FILTER (WHERE
  enabled) AS copies_on, COUNT(*) AS people FROM mail_personal_destinations;` The undo is
  `db/mail-personal-copies-rollback.sql`, which does nothing until its `confirm` line is changed; it removes every
  personal address given for copies and the record of every copy, and no message.
- For asking each person for a personal address at sign-in (the owner's specification of 2026-12-31): pressing
  **Create module tables** again if it was pressed before this change, or pasting `db/mail-personal-copies.sql`
  again. It adds one empty column, `none_declared_at`, to `mail_personal_destinations`, which records "I have no
  personal email address"; nothing else changes, and a second press changes nothing. Then turning on **Mail: ask
  for a personal address at sign-in** on `/admin/feature-flags`, after **Mail: copies to personal addresses**.
  Until all three, nobody is asked, and `/admin/mail/copies` says which is missing. To check it afterwards, counts
  only: `SELECT COUNT(*) FILTER (WHERE address IS NOT NULL AND verified_at IS NOT NULL) AS confirmed,
  COUNT(*) FILTER (WHERE none_declared_at IS NOT NULL AND address IS NULL) AS said_none FROM
  mail_personal_destinations;` To stop asking, turn the switch off; the undo for the column is the same rollback
  file as the tables'.
- How fast mail from outside reaches EduRankAI, and so the personal mailboxes. Mail written in a mailbox here is
  copied within seconds of being sent. Mail from outside is read from the company mailbox by the scheduled check, which the
  repository's scheduled workflow asks for but which has run one to four hours apart, and when somebody opens
  their mailbox (at most once every three minutes for everyone). Free: a free external scheduler calling
  `/api/mail/imap-poll` with the `CRON_SECRET` every few minutes; or leaving it as it is. Paid: the hosting plan
  with minute schedules (about 20 US dollars a month); or the mail provider forwarding each address to its
  person directly, outside the site, which the site would then not see.
- Whether the absence switch should also cover senior staff, leads and officers (left out: their engagements work
  core hours or have no attendance component).
- Who answers for learning, recognition, security, compliance and executive requirements (XXIII owner decision
  9). Nothing in the application records an approval owner, so each is one line pasted into the Supabase SQL
  editor:
  `INSERT INTO org_relationships (type, subject_employee_id, scope_type, scope_id, note) SELECT 'approval_owner',
  e.id, 'approval_domain', 'requirements.learning', 'Answers for learning requirements' FROM hr_employees e WHERE
  e.id = 'PASTE-THE-EMPLOYEE-ID'::uuid AND e.is_active = TRUE;` The id is the last part of the person's record
  address on the HR desk (`/portal/hr/people/<id>`). Change `requirements.learning` to `requirements.recognition`,
  `requirements.security`, `requirements.compliance` or `requirements.executive` for the others. To see who is
  recorded, names only: `SELECT r.scope_id, e.full_name FROM org_relationships r JOIN hr_employees e ON e.id =
  r.subject_employee_id WHERE r.type = 'approval_owner' AND r.scope_id LIKE 'requirements.%' AND r.status =
  'active' AND r.effective_to IS NULL ORDER BY 1;` A requirement raised before an owner is recorded keeps its
  route until somebody on it presses Find the route again. Only the people a route names decide a requirement,
  so one of these kinds whose route names nobody else waits, and its page says so, until its owner is recorded.
- What the organisation's domains and subdomains are (XXIII owner decision 10), with its businesses and legal
  entities (XXI owner decision 10).
- Confirming AD-8 (a requirement is seen only by the people named on it).
- Confirming AD-7 (an HR partner assignment is information, not access) and XXIII owner decision 1
  (whether it ever routes a person's HR tickets and onboarding steps to their partner).
- Confirming AD-6 (the registry is built on `hgov_decision_log`). B1 and B2 are built on it and change
  nothing anybody sees; choosing otherwise is the rollback above while the registry is still empty.
- Whether HR intelligence may count the decisions on the six that the registry now holds (XXII owner
  decision 16). `src/lib/hr-intelligence/signals.ts` reads only `ai_human_decisions`, which nothing writes
  since B2, and its list of admissible sources (`ADMISSIBLE_SOURCES` in `src/lib/hr-intelligence/types.ts`)
  is policy, so it is not changed without the owner.
- Whether to switch on the publication gate (`recruitmentPublicationGate` at `/admin/feature-flags`).
  On, every role without recorded confirmations can no longer be published, resumed or reopened.
- Whether to switch on the seat gate (`recruitmentSeatGate` at `/admin/feature-flags`). On, an offer is
  refused when every approved seat of its role is held, when the role has no approved seats recorded,
  or when the vacancy is not open (paused, closed, filled, held or a draft). Most roles have no approved
  seats yet, so record them first (the vacancy desk's Change the approved seats, or an approved
  requisition). Pressing **Create module tables** also creates the waitlist (`recruitment-waitlist`).
  Four things to know before switching it on:
  - On, an offer is also refused while the seats cannot be counted exactly: when the HR register or the
    approved requisitions fail to read for any reason other than the table not existing (a timeout, a
    dropped connection). The page says which part failed. Off, nothing is refused for this.
  - The hiring clock can close an application that is on a waitlist. Its place is then shown on the
    vacancy desk as still marked waiting but not counted, for a person to take off with a reason; the
    clock does not close it.
  - A change to a role's seats on the vacancy desk is planned from the counts read when it was posted,
    not under the offers' lock. An offer issued at that moment is still counted correctly, but the role
    can end with more holders than seats. The seats pages then say "More people hold seats than there
    are seats", for a person to resolve.
  - Every reader of a letter now applies one rule (`src/lib/offer-end-state.ts`): the stored status
    decides first, and the withdrawal, decline and signature dates decide only under a status that
    names no ending. One consequence for old rows: a letter corrected before this change that still
    carries a withdrawal date under the status `sent` now reads as withdrawn everywhere, where the
    candidate's page used to show it as open. Sending it again from the offer page clears the date
    and keeps the old one in the letter's revival history.
- Whether an HR desk member who is themselves a candidate for a role should also be kept off that
  role's other offers and waitlist places. Today the desk refuses only their own application; they can
  still act on other candidates for the same role. Changing that is an access change for the owner.
- Pressing **Create module tables** (it now also adds the `hr_staff` role label), then choosing who gets
  the HR staff role. Moving somebody from `hr` to `hr_staff` removes their admin console.
- Confirming that People & Talent is the department with id `people` on the live database. This matters
  for every HR hire, not only hand-added records: a record's own department decides first whenever it is
  a readable department id, and a hire copies its listing's department onto the record
  (`src/lib/hr/sync.ts`). If the live id is something else, every HR hire is refused the HR workbench
  on the record page, the workbench itself, the track portal and the onboarding notification, until
  `isHrDepartment()` in `src/lib/workforce/position-access.ts` names the live id. The hired listing
  decides only for a record whose department is blank or not a readable id.
- Whether HR interns should ever use the HR desk. Today the desk refuses an internship record, the same
  way the admin console does.
- Pressing **Create module tables** again: it adds the `hr_lead` and `ops_coordinator` labels and the
  grant register's new columns (and creates the register itself if `hr-desk-grants` has still not run).
- Recording each graduate's move on `/admin/hr/promotions` (the employment type they now hold, and a
  title without "intern"), approving it and letting it apply. Until then they are still interns to every
  gate.
- Giving `hr_lead` and `ops_coordinator` on `/admin/users` to the people who are to hold them.
- Whether a department head recorded in the graph should also open `/portal/team`, which today asks the
  `department_head` role.
- The hiring clock: press **Create module tables** (it creates the clock's four tables), confirm or change
  the windows on `/admin/recruitment/deadlines` (15 and 28 are the owner's; Senior 20, Lead 24 and every
  High and Urgent figure are proposals), set a priority on any posting that is not Normal, then switch it
  on. Until then it closes nothing and shows what it would close. Whether HR may set priorities or grant
  extra days is an access change for the owner to decide.
- Whether to switch on filled on its own (`recruitmentAutoStatus` at `/admin/feature-flags`). First read
  the preview on `/admin/recruitment/seats`: the tile "Every seat joined: would be filled on its own" is
  what the daily runs (04:20 UTC) would fill once it is on, at most 20 a run, and each one leaves the
  careers pages, the jobs feed and the sitemap. The tile "Every seat joined, left for a person" is what
  they leave alone (closing date passed, overbooked, or a joiner who finished). The filter
  `?show=auto` lists both, each with its reason. The run needs the vacancy history table (`recruit_vacancy_events`, created by
  **Create module tables**); without it the run writes nothing and says the history is not set up.
- Whether to switch on seat numbers on the careers pages and the waitlist at Apply
  (`recruitmentPublicSeats` at `/admin/feature-flags`, one switch for both). First press **Create module
  tables** (the `recruitment-waitlist` row now also brings the waitlist to its second shape: the actor
  may be empty and a `source` column is added), or paste `db/recruitment-waitlist-schema.sql` into the
  SQL editor and check that its last row says true three times. Until then Apply adds no place and tells
  nobody, and the job page promises none. The seats page shows whether it has worked: with the switch
  off, its tile reads "Every seat held: Apply would add no place until the waitlist is up to date
  (switched off)" before (or "... until the waitlist is set up" where the table does not exist yet),
  and "Every seat held: Apply would add a waitlist place (switched off)" after.
  Then read the rest of the preview on `/admin/recruitment/seats`: the tile "Would show seats on the
  careers pages", the filter `?show=public`, and each role's "Careers pages" line say what each job
  page would show. Many roles carry a seat number
  nobody reviewed (the catalogue's default is one); once on, such a role shows "One seat", and while
  that seat is held every new application to it is also given a waitlist place. After switching it on,
  open a job page and check that it does not say "Could not be counted just now".
- Whether roles with one or two seats should show seat numbers at all. The careers pages never tell a
  joined seat from a reserved one, but on a one-seat role the line still changes when its offer is made
  or ends, when its holder leaves early, and when a joiner finishes (the numbers are then taken off), so
  anyone who knows who was hired can read those moments from it. Today every role with seats recorded
  shows them once the switch is on.
- Whether the hiring clock should skip an application that has a waiting place. Today it can close one
  (the vacancy desk then shows the place apart, for a person to take off), and Apply now makes such
  places.
- Whether an application with a waiting place should count as the candidate's one active application
  (`src/lib/reapply-eligibility.ts`). Today it does, so a candidate on a waitlist cannot apply for
  another role until that application is decided or withdrawn.
- Whether applications made another way should also be given a place when every seat is held: from a
  form linked to a posting, by staff on `/admin/applications/new`, or through the pay page's waiver, a
  coupon or a staff approval. Today only step 6 of /apply adds one.
- Whether a claim link was ever made for an account that already existed, before the fix that stopped
  them. One read-only query, run on its own in the Supabase SQL editor:
  `SELECT t.created_at::date AS link_made, t.used_at::date AS link_used, u.email AS account, u.role::text AS account_role,
    u.created_at::date AS account_made, c.email AS made_by FROM invite_tokens t JOIN users u ON u.id = t.user_id
    LEFT JOIN users c ON c.id = t.created_by_user_id
    WHERE u.created_at < t.created_at - interval '10 minutes' OR u.role::text <> 'applicant'
    ORDER BY t.created_at DESC;`
  No rows means none was. A row with `link_used` set is a link that was spent, and its account's
  password may have been set through it (a deactivated account, or a failure after the link was spent,
  spends it without setting one): ask the person named in `account` whether they set it, and if not,
  reset that account's password, end its sessions and look at its audit trail from that day. A row with
  no `link_used` can no longer be used. The query cannot see an account another screen made less than
  ten minutes before the link, which stays an applicant account.
- Whether anybody was sent back to a closed application before the re-application fix. Four read-only
  queries, each run on its own in the Supabase SQL editor. The first finds those who applied again
  through /apply, whose step 6 records each application it makes:
  `SELECT a.application_number, a.status::text AS status, a.created_at::date AS first_applied,
    l.created_at::date AS applied_again FROM applicant_locations l JOIN applications a ON a.id = l.application_id
    WHERE l.step = 'application-created' AND a.status::text IN ('withdrawn', 'rejected')
    AND l.created_at > a.created_at + interval '1 day' ORDER BY l.created_at DESC;`
  Each row is an application that is withdrawn or rejected and that /apply recorded as made again more
  than a day after it was first made: its candidate applied again and was shown the old application.
  What they sent the second time was not kept, so they need to apply again (or staff add it on
  `/admin/applications/new`). If the editor says `applicant_locations` does not exist, no trail was
  kept and this cannot be told from the database. The second finds those who paid a fee for a new
  application and had the payment attached to a closed one; the paid path records no step, it marks
  the payment instead:
  `SELECT a.application_number, a.status::text AS status, COALESCE(a.updated_at, a.created_at)::date AS closed_or_changed,
    p.created_at::date AS paid_again, p.order_id FROM payments p JOIN applications a ON a.id = p.duplicate_of_application
    WHERE a.status::text IN ('withdrawn', 'rejected') AND COALESCE(a.updated_at, a.created_at) < p.created_at
    ORDER BY p.created_at DESC;`
  Each row is a fee marked as a second fee for an application that had already closed, by its last
  change, when the order was made. It is a list to look through by hand, not a verdict: a form left from
  before that application and paid later lands here too, and was rightly attached; and until this pull
  request a status changed from the list of applications did not move the time of change. It also
  misses some: an application touched after the payment (a message, a note, Trash) is not listed.
  Removing the last condition lists those as well, together with second fees paid while the
  application was still live and closed later. Each fee that was a new application needs that
  application made and the fee pointed at it, or refunded. If the editor says
  `duplicate_of_application` does not exist, no fee was ever marked this way. The third and fourth find
  a fee-waiver request approved, or a coupon redeemed, into an application that had already closed:
  `SELECT a.application_number, a.status::text AS status, COALESCE(a.updated_at, a.created_at)::date AS closed_or_changed,
    w.reviewed_at::date AS waived_again FROM application_fee_waivers w JOIN applications a ON a.id = w.application_id
    WHERE w.status = 'approved' AND a.status::text IN ('withdrawn', 'rejected')
    AND COALESCE(a.updated_at, a.created_at) < w.reviewed_at ORDER BY w.reviewed_at DESC;`
  `SELECT a.application_number, a.status::text AS status, COALESCE(a.updated_at, a.created_at)::date AS closed_or_changed,
    r.redeemed_at::date AS redeemed FROM fee_waiver_coupon_redemptions r JOIN applications a ON a.id = r.application_id
    WHERE a.status::text IN ('withdrawn', 'rejected') AND COALESCE(a.updated_at, a.created_at) < r.redeemed_at
    ORDER BY r.redeemed_at DESC;`
  Each row is read the same way as the second query, with the same two gaps; if the editor says the
  table does not exist, no waiver was ever requested, or no coupon ever redeemed. An approval from the
  list of forms awaiting a fee and the pay page's free path left only the newest waiver reason on the
  closed application (`fee_waiver_reason`), with no time, so no query can tell those apart from a
  waiver given when the application was made; an offline payment confirmed by staff left no mark on the
  application at all.
- Whether a double press of step 6, or one payment confirmed twice, left a copy of an application
  before the one-form fix (XXI slice 1). Such a copy has no role and was made within moments of the
  person's other application. One read-only query, run on its own in the Supabase SQL editor:
  `SELECT c.application_number AS copy, c.created_at AS copy_made, c.fee_paid AS copy_paid,
    o.application_number AS other, o.status::text AS other_status, o.created_at AS other_made
    FROM applications c JOIN applications o ON o.id <> c.id
    AND ((c.applicant_user_id IS NOT NULL AND o.applicant_user_id = c.applicant_user_id) OR LOWER(o.email) = LOWER(c.email))
    AND o.created_at BETWEEN c.created_at - interval '2 minutes' AND c.created_at + interval '2 minutes'
    WHERE c.role_id IS NULL ORDER BY c.created_at DESC;`
  No rows means none was. Each row is a list to look through by hand, not a verdict: an application
  with no role beside another application of the same person made within two minutes of it. Where it is
  a copy, `other` is the application and the copy holds the same details. A paid copy is the one its
  payment names (the `payments` row whose `reference_id` is the copy's id): point that payment at the
  other application before the copy goes to Trash. A second live application for one role, which the
  paid path could leave where the database has no one-live index, is listed on
  `/admin/applications/dedup`, which can also turn that index on.
- Whether a screen should set the closing date the careers pages read (`roles.application_deadline`).
  No screen writes it today: the role editor's "Valid through" writes another column
  (`roles.valid_through`), so a passed date can only be changed in the database. The desks now say so
  (C2b-3). This sits with the owner's call on whether time closes hiring at all (checklist V3).
- A selective forwarding server for calls above five people, and a transcription engine: each costs money
  to run, so each waits on the owner (Directive XX, AD-4).
- Optional: a relay for participants on networks that block direct calls (many offices, some campus and
  hotel Wi-Fi). Without one they appear in the room but get no picture or sound, and their tile says
  "No connection". To add one, run a relay server of your own or use a hosted one, then set on Vercel
  (Production): `MEET_TURN_URLS` (for example `turn:relay.example.org:3478 turns:relay.example.org:5349`)
  and `MEET_TURN_SECRET` (the relay's shared secret), or `MEET_TURN_USERNAME` and `MEET_TURN_CREDENTIAL`
  if the provider issues fixed ones. Redeploy after setting them.

## Known limits, recorded and not yet fixed

From copies to personal addresses (2027-01-01).

- A copy goes when its run goes: after the scheduled check of the company mailbox, when a mailbox opens, and after
  a message is sent from one. Mail from outside is copied only once it has reached the EduRankAI mailbox, which is
  as late as the scheduled check (see "How fast mail from outside reaches EduRankAI" above). A message that reaches
  a mailbox any other way (a scheduled message, or one the site sends itself) waits for the next run, as does
  whatever a run had no time left for.
- Copies share the company mail account's limit of about 500 messages a day with everything else the site sends.
  The owner's daily number keeps them inside it (200 by default); one person receives at most 60 in a day, and
  the rest wait for the next.
- Attachments are not sent: a copy says there are some and links to the message. A message's sensitivity
  marking is not read, because inbound mail keeps no headers; only the counselling address is treated as
  confidential.
- A reply from the personal mailbox goes from the personal address, and is not kept in EduRankAI. The page's
  steps for sending as the EduRankAI address use the personal mail service's own outgoing server, which only works
  while the company domain's mail policy does not ask receivers to reject such mail (it is set to report only).
- An automatic reply from a personal mailbox that ignores the automatic-mail markings goes to the writer.
- The first copies may land in a personal mailbox's spam folder; the page says to mark them as not spam.
- Every send opens its own connection to the mail server, so a run of 40 is slower than it needs to be.
- A run cut off between the mail server accepting a copy and the copy being marked sent sends it again, under
  the same message id, after 10 minutes; most mailboxes show it once.
- Anyone who may open a mailbox can ask for a run (`/api/mail/copies/flush`); it sends what is due for everyone,
  one run at a time, and answers with counts only. There is no limit on how often it is asked, as for the other
  mail endpoints.

From asking for a personal address at sign-in (2027-01-01).

- The question is asked, never enforced: "Go on for now" is there whenever no address can be given, and any page
  can still be opened by its address. A person who says they have no personal email address is believed.
- A person who stays signed in is asked at most once a day in each browser, and only on their workspace, the HR
  desk and the console's home; a page reached any other way does not ask. A check that fails or takes longer than
  2.5 seconds lets them go on, and in that browser is not tried again that day.
- The passkey and authenticator-code sign-ins go on to the portal or the console after the question, not to the
  page the person was sent to sign in from: those routes are never told it.
- The sign-ins and sign-ups for learners, institutions and applicants do not ask: those accounts have no mailbox.

From the suggested time (2026-12-31).

- A suggestion knows only how long finished work in the same department took. Nothing records how
  big a task is, what it depends on, who is free to do it, or a standard for work of its kind, so none
  of them is part of it (directive I.11.1 names all four). The forms say it does not know how big the
  task is.
- There is no versioned register of approved duration standards (directive I.11.6). Each suggestion
  records the method that made it (`finished-work-v1`), so a later method can sit beside it, and the
  record keeps what was suggested beside what was set, from which how good the suggestions are could
  be worked out; nothing works that out yet.
- A suggestion needs at least 5 approved or completed tasks with time recorded on them, from the last
  365 days, and reads the 500 most recent. A department with fewer gets none, and the form says how
  many there are. A task finished with no time recorded on it does not count.
- It is worked out from the tasks the person setting the time can see, so two people may be shown
  different suggestions for the same task, and somebody who sees little finished work gets none.
- The board and a project's form show a suggestion only after Suggest a time, because who the work is
  for is not known until the form is sent.
- Only a first time allowed outside the range needs a reason for leaving it. A change needs its own
  reason, which is its justification, and the approval of a request for more time records no
  suggestion. The person doing the work cannot propose a different time before it is fixed; once the
  work is given out, they can ask for more time (D2).
- Nothing compares anybody with anybody, flags a time outside the range, or follows from one
  (directive I.11.3): the reason is recorded and shown, nothing more.

From the time worked on a task (2026-12-31).

- A timer runs until its owner stops it. Nothing stops a timer left running, and nothing tells anybody
  about one; the task's page and the board show it with a Stop, and its time counts once it stops,
  however long that was.
- Only the person who recorded an entry can void it. Whoever governs the task sees every entry and
  cannot void one, or record time on it.
- Time entered by hand is in India time only, on one day: work that ran past midnight is two entries.
- The clock is the database's, a wall clock. Should it ever be set back past a running timer's start,
  the stop records nothing for that timer rather than a negative length.
- The time worked is read only where the time allowed is set up: with the entries table but without
  the time allowed's columns, a task's page says recording time worked is not switched on yet.
- Nothing compares the time recorded between people or tasks, and nothing follows from more recorded
  than allowed (directive I.11.3). The daily time logs are a different record, and are neither read
  nor changed.
- A task's page lists its 100 newest entries; the figures count every entry.

From asking for more time (2026-12-31).

- Nobody is told a request is waiting except on the board, which lists what waits on its viewer: the task
  engine sends no notifications, by mail or otherwise. The person who asked learns the outcome on the
  task's page.
- The board's cards do not show that a request is open; the task's page does.
- Only a task with a time allowed can be asked for a longer one, and only one with a due date for a later
  date. A task with neither has nothing to extend: the person who assigned it sets the time allowed.
- A request open when the work is handed in or closed can be declined or withdrawn, not approved. Nothing
  closes it on its own.
- A request is decided by the person who assigned the task or the department lead. If neither is there
  (an inactive account, no lead), the request is refused and the page says to ask HR; nobody else can
  decide it.
- Nothing reports requests that waited long without an answer (directive II, manager intelligence).
- A task's page lists its 50 newest requests; the activity trail keeps every one.

From the time allowed for each task (2026-12-31).

- The time allowed is recorded, more time can be asked for (D2), the people doing a task record the time
  they worked, which its page takes from the time allowed (D3), and whoever sets it is shown a time
  suggested from finished work (D4). Nothing follows from any of it for anybody (directive I.11.3).
- Tasks made before the columns exist, or while a form said a time allowed is not switched on, have none:
  their page says "Not set yet" until the person who assigned the task or the department lead sets it,
  which needs no reason the first time. Nothing asks them to.
- On a task somebody gave themselves, they set its time allowed themselves; the page says so.
- A task sent back for more work or reopened is to be done again, so its time allowed can be changed
  again, with a reason. Every setting stays in the record.
- Tasks written by other parts of the system get no time allowed. Today there are none: the workload
  module's insert has no caller.
- A task's page lists its 50 newest settings; the activity trail keeps every one.

From the mail log (2026-12-30).

- Only mail that passes through the site is listed. Mail sent from a mail program or the mail provider's own
  webmail, and mail the provider delivers to a mailbox of its own without the site reading it, never reaches the
  site, so the log cannot show it. An address the provider keeps for itself is the usual reason a message to a
  company address never arrives here; the provider's own routing for that address decides it.
- "Reached nobody" starts recording once its table exists. Nothing before that is recorded, and a row is kept for
  180 days, removed when the next such arrival is recorded.
- The confidential rule leaves out the one address counselling requests go to (`WELLNESS_COUNSELLOR_EMAIL`).
  Another intake that should be private is left out only once it is marked as one that may not forward what was
  written (`src/lib/intake-routing.ts`).
- The site's own sends are paged by time alone, because a send-log line may have no id. Two lines written in the
  same microsecond on either side of a page break would show one of them on neither page.
- A search reads every line in the days asked for; no index serves it. Narrow it by day on a large log.
- Campaign sends and mail sent through the mail API keep their own records and are not in this log.

From the absence switch (2026-12-30).

- A person whose sign-in is off is refused at the sign-in screen the same way as a wrong password: the screen
  never says whether an account exists or is switched off. They learn why from the email, or from their lead.
- A sign-in switched back on here comes back on if the employee record is still open, even if somebody also
  deactivated the account on `/admin/users` while it was off for absence. That person's switch-off then shows
  "the sign-in came back on". Deactivate on the employee record instead, which keeps it off.
- The attendance sweep's flags are separate. A person whose sign-in is off can still be flagged at five, seven and
  nine working days, as before.
- A sign-in left off for 30 days counts as a closed account for face sign-in retention
  (`src/lib/auth/face-erasure.ts`): the nightly face retention run deletes the enrolment, and the person enrols
  again after their sign-in is back on. Whether a sign-in switched off for absence should be kept out of that
  rule is the owner's decision; it is unchanged.
- Days are counted as the attendance sweep counts them, ending yesterday in UTC. The morning run is at 04:10 UTC
  (09:40 in India), when the two calendars agree; a preview run after 18:30 UTC counts one day earlier.
- People on core hours (senior staff and leads, the HR leads included) and officers are left out, because
  `src/lib/engagement-policy.ts` gives their engagements no attendance component. Covering them is the owner's
  decision.
- The run reads at most the people the attendance sweep assesses in one run (2,000). Past that, the preview and
  the run's report say how far it got.

From the HR letters on the HR desk (2026-12-30).

- A letter written on `/portal/hr/letters/write` is composed in the browser, as on the console, and the endpoint
  sends the markup it is given. It checks the letter type, the person (read again by id; never the sender's own)
  and the address (never the sender's own), and the email uses the register's name, but it does not check the
  words inside the letter. The audit line names the sender, the desk and the record.
- "Your own record" is told by the record, its linked sign-in and its three address columns. A person with a
  second account under an address on none of them, linked to no record, is not recognised as the same person.
  The offer desk has the same limit.
- The HR lead opens the HR desk on an internship record (the owner's decision). Everywhere else an internship is
  refused as before: the admin console, the team-lead screens and the mailbox rule do not change.
- At the interview stage the desk only extends the offer. Putting a candidate on a role's waitlist, or writing a
  letter, waits for the offer stage; the seats panel there only informs.
- When the warnings or HR documents tables are missing, the page says to press Create module tables on
  `/admin/setup`, which HR desk accounts cannot open: the owner presses it.

From the inbound mail fix (2026-12-30).

- When a receiving mail domain IS verified in `mp_domains` and the other mail-platform tables are only partly
  there, an arriving message is still refused, and on the IMAP door that stops the poll: configured routing may
  send an address somewhere the company-address mapping would not, so it is not guessed. The scheduled run then
  prints the diagnostic with no database code (the refusal is the lookup's own), and the server log says the
  mail-platform schema is only partly installed. Pressing **Create module tables** on `/admin/setup` creates the
  missing ones.
- Only the inbound path (the recipient lookup and the delivery, in the lookup fix after #96) and the mail log's
  reads and recorder have been run against a real Postgres. The other mail statements are still checked against stand-in databases, which accept a
  statement Postgres would refuse, so a defect of that kind elsewhere in the mail code shows only when it runs.
- The poll takes 100 messages a run and the scheduled runs come every few hours, so mail held since the poll
  stopped arrives over several runs. "Check now" on `/admin/mail/settings` runs one at once.
- A message stored as its plain text keeps no HTML in the product; the original is in the company mailbox the
  poll reads, which nothing in the product shows.

From the requirement registry (N1). None of them affects anything live until the owner creates its tables.

- Nobody is told when a requirement is routed to them, assigned to them or comes due for review: they see it on
  `/portal/employee/requirements`, where the ones past their review date are counted first.
- A requirement whose route found nobody is seen only by the person who raised it and the person it is about,
  until the owners are recorded and somebody on it presses Find the route again. The founder's view of every
  requirement is N5.
- When the person accountable can no longer act, anybody named on it can find the route again, and the people
  its route names can hand it on; if the graph still names nobody, it stays with the person accountable until
  somebody is recorded, and nobody else sees it until N5.
- Only the people its route named decide a requirement. One whose route names nobody but its raiser or the
  person it is about cannot be approved by anybody until the people it goes to are recorded and its route is
  found again; its page says so. Handing it to somebody does not give them the decision. Until owner decision 9,
  that is every learning, recognition, security, compliance or executive requirement with no other authority on
  its route.
- A requirement about the person who raised it, whose route found nobody else, has them accountable, and
  nobody can decide it (nobody decides one about themself) until its route is found again and names somebody.
- Once a requirement is approved, its details are not changed: a change goes back through a deferral or a
  reopening to the people who decide it. A typing slip found after the approval is corrected in a note.
- Among people, the raise form offers the raiser and the people who report to them directly (the HR desk:
  everybody). The store also accepts anybody else the graph makes them responsible for (a direct responsibility
  edge, further down their line, in a department they head, or one hop of a delegation), but the form does not
  list them: such a requirement is raised about their team or department, or by their own reporting lead.
- The route is found when the requirement is raised and when somebody finds it again; a change in the
  organisation graph does not move it by itself.
- A decision is sent to the decision registry as taken by the person themself, not through a workflow
  instance, because a requirement is routed to people; the registry's routed form needs an instance id.
- The sentence shown after a change travels in the page address (`?msg=`), as on 21 other portal pages (the
  ones that read `searchParams.get('msg')`; 70 pages across the site), so a link can make the page show a
  sentence it did not write. It changes nothing saved, and the page shows it as text, never as markup.
- Linking checks that the record exists, not that the person linking it may open it or that it holds the same
  need. A record holds one requirement at a time, so a record linked to the wrong one cannot be linked to the
  right one until the person accountable for the first unlinks it. The requirement holding it is named by its
  number only to somebody named on that one too.
- The list finds the requirements routed to a person by a JSON match on each row's route, with no index on it.
  Past some thousands of requirements that wants an index on the route, or a table of route rows.
- The raise form and the people lists match the departments a person heads with a cast on the column
  (`department_id::text IN (...)`), which keeps an index on a column that is not text from being used. The
  teams, positions and projects tables are small, so it costs nothing now; on a large one the cast moves to
  the values.
- A linked record is shown by its kind and id only, because the people named may not be allowed to read it, and
  its own page does not show the requirement yet. Messages, meetings, forms and tasks cannot be linked.
- Domains, subdomains, businesses and legal entities cannot be named (XXIII owner decision 10).
- Professional difficulty goes to the HR desk's owner, not to the person's HR partner or a confidential channel
  (XXIII owner decisions 1 and 2).
- The estimates are what the raiser typed; no budget or headcount is checked against them.
- Decisions are not in the decision registry until B3 switches it on; each requirement's history says so.
- The page shows the latest 200 history rows and 100 links, and the list 500 requirements, and each says when
  there are more.

From the HR partner register (J1). None of them affects anything live until the owner creates its table.

- Nobody is told when they are named, replaced or passed over. The register shows it; telling the
  partner and the person comes with the slices that read the register (J4, J6, J7).
- A partner who stops qualifying (record closed, sign-in off, desk taken back) is passed over at once, so
  the people they covered fall to the next partner up or to none, until HR names another. They are listed
  under "Needs replacing"; nothing names a replacement by itself.
- A team's partner applies through a person's open primary posting only; a secondary posting is not read.
- The coverage list counts open records up to 5,000 by name, and the page says so past that.
- An assignment is matched to a department however its id is cased, but the department's name on a
  person's card is joined exactly, as elsewhere on the HR desk; a record whose department id differs only
  in case shows "For your department" without the name.
- The register does not know when a partner is away: the secondary partner is shown, not used in their
  place. That comes with the people-care slices.
- Changes are in the action log with a correlation id, not yet in the decision registry (B3's hooks).

From the six decisions in the registry (B2). None of them affects anything live, since nothing calls the
guards and the registry is switched off.

- A second failed attempt in a row to carry a decision out cannot be recorded in the registry, because a
  failure cannot follow a failure there. `withHumanAuthority()` writes it to the action log
  (`ai.human_decision.action_failed`) and returns both reasons; a caller of `recordDecisionOutcome()` must
  do the same.
- A hiring or rejection decision is recorded on the application, the other four on the employee record.
  `decisionsFor()` finds a decision by the one subject it names, so a hiring decision is not found by the
  employee id the person has afterwards. There is no person record to join the two (see the boundary's
  `SubjectRef`).
- HR intelligence counts only the older table, which nothing writes now; see the owner's list above.
- `requireHumanDecision()` checks the decision's kind, person and state, not who is asking: the screen that
  carries a decision out checks the permission, as before.
- A decision is listed by how it was settled last. One deferred against a recommendation and later
  approved with it is not counted as an override.
- What was decided, the reason and the note are prose, kept as written. Retention anonymises the subject,
  not names written into that prose.

From the decision registry's spine (B1). None of them affects anything live, since nothing writes yet.

- The categories are set in code. A decision outside them is recorded as `other` with its own label on
  the row; there is no screen to add a category.
- An override must name what it overrides, say why and give a review date. Evidence and the expected
  consequences are optional on it.
- A row retention has anonymised still links into the chain, but its own hash can no longer be
  recomputed, because the subject was part of what was hashed. The check counts such rows rather than
  calling them tampered, so a field changed on one of them would not be noticed.
- The check reads the first 20,000 chained rows, 1,000 at a time, and says when it stopped short. It proves the chain
  from the first row ever written, but a chain emptied by somebody who first switched the triggers off
  reads as an empty, intact chain. Only a copy of the chain's head kept outside the database
  (`registryAnchor()`) shows that, and nothing keeps one yet (B15).
- Any database session may set `hgov.anonymise`. The trigger stops a mistaken UPDATE, DELETE or TRUNCATE,
  not code that sets the flag on purpose, and not the database owner, who can switch triggers off. The
  hash chain is what records that.
- Two writers racing for the chain's tail retry up to five times and then report that the registry was
  busy, recording nothing. On a single connection eight opened at once all landed; it has not been
  measured under real concurrent load.
- Pre-existing, found while building B1 and not changed here: `/admin/governance` counts refused
  accesses from `hgov_access_log`, a table that no longer exists (the access log is `hzn_access_log`, with
  `succeeded` rather than `allowed`), so the page always says "The access log could not be read."

From the checks on the seat gate and the waitlist (C2a). None of them is made worse by that change.

- Two "Save as draft" presses for the same application at the same moment, with no letter yet, can
  write two letters. Only a letter that takes a seat is written under the lock that checks for an
  existing one. The offer pages read the newest letter, so the older draft is left unused.
- Four pages read "the" letter of an application with no order, so with two letters they may show the
  older one: `/admin/applications/[id]`, both reads on `/admin/offer/blank`, and
  `/portal/applications/[id]`. The offer pages, the seat count and the HR desk read the newest.
- The public letter check at `/offer/verify/[token]` compares the expiry as an instant at midnight UTC,
  so it calls a letter closed from 05:30 India time on its last day. The candidate's page, signing and
  the seat count treat the whole India day as open.
- The publication gate reads its switch the old way: if the switch cannot be read, the gate counts as
  off for that request. The seat gate reads its switch strictly and treats an unread switch as on.
- A correction saved in the same instant as a signature can still be overwritten by it. A page opened
  before a correction can no longer sign (the form carries the letter's version), but the signing write
  itself checks only that the letter is still unsigned.

From the one public rule (C2b-1). Neither is made worse by that change.

- The vacancy desk's own status word (`statusFromRole()` in `src/lib/recruitment/seats.ts`) reads a
  status nobody defined as open when `is_open` is true; the public rule reads it as closed. Only the
  admin seats pages use that word, and nothing writes such a status.
- Step 2 of /apply lists only postings on offer, but a hand-built request naming another posting is
  accepted there and refused at step 6 (the binding check), after the person has filled in the steps
  between.
- On a job page, if the posting's extra columns and then its status alone both fail to read in the
  same request, that render decides from `is_open` alone: a held or draft posting with its box ticked
  is shown as an ordinary page instead of the "no longer here" notice, and the edge may keep that copy
  for up to twenty minutes. One failed read no longer does this (the status is read again on its own).

From filled on its own (C2b-2). None is reachable until the owner switches it on.

- The write is guarded on the vacancy's status and its open box, not on its seats. Each vacancy is read
  again, with its offers, joiners and requisitions, just before its write, so the window is the moment
  between that read and the write: a joiner or seat change recorded inside it is not seen, and the
  history line says what was counted.
- The switch is asked again before each write but not inside the write itself, so a switch turned off
  in that same moment can let one more vacancy be filled. The run stops at the next one.
- No cohort boundary is stored. A vacancy counting a joiner who finished (completed, concluded,
  alumni) is never filled on its own; it is left for a person, and the seats page lists it.
- The vacancy desk's and the specialisations page's own writes guard on the trimmed status, so on a
  vacancy whose stored status is empty or has a space around it, their action is refused as changed by
  somebody else. The daily run guards on the status exactly as stored, so it is not affected. Nothing in
  the editors writes such a status.
- Reading the switch also checks that its table exists, once per server instance (as every site switch
  already does).

From seat numbers on the careers pages and the waitlist at Apply (C2b-3). None is reachable until the
owner switches it on.

- The careers pages are kept by the edge for five minutes and may be served for fifteen more while a
  new copy is made, so the numbers on them can be that old; each says when it was counted. What Apply
  does is decided again on the server when the application is submitted. A page can therefore promise
  a place that Apply does not write: it was kept from before the switch was turned off or a seat came
  back, or the switch could not be read when the application was submitted (the careers pages then
  answer the deployment's setting, Apply adds nothing). The candidate is told of a place only when one
  was written, so the confirmation page then says nothing of one.
- The decision at Apply and the place it writes are not taken under the offers' lock. An offer issued
  or ended in the same moment can make that count one out: an application can be given a place for a
  seat that had just come back, or none for the seat that had just gone. The order on a waitlist is
  shown, never enforced, and a person decides who is offered a seat.
- A role any of whose joiners has finished shows no seat numbers and takes no place at Apply, because
  no cohort boundary is stored (the same reason C2b-2 leaves such a vacancy for a person).
- Pre-existing, not changed here: three sentences outside this change send a person to the role editor
  to change a passed closing date (`src/lib/recruitment/specialisation-plan.ts`, two, and
  `src/lib/recruitment/specialisation-post.ts`, one), but the role editor does not write the date the
  careers pages read (see the owner question above). No single desk action marks an open vacancy
  filled: pausing it and then resuming it does, which the desks say only for a vacancy past its
  closing date (this pull request, whose advice for a passed date names only what a screen offers).
- Pre-existing, not changed here: when the HR register cannot be read, the desks count the offers
  alone, as they always have, so their "Apply takes" line can say the waitlist for a role whose joiners
  could not be seen. Apply and the careers pages call such a count unknown and give no place.
- Pre-existing, not changed here: when offers and joiners cannot be read at all, the seats page says
  so in a banner, but each card's own lines are still worded from counts of zero: nobody joined, every
  seat still to fill, and for a passed closing date the advice for seats still to fill. A fix would
  pass the read's completeness into `distribution()` and the desks' cards.
- Pre-existing, not changed here: five checks decide that a table is missing by the words of the error
  as well as its code (`isMissingRelation` in `src/lib/recruitment/vacancy-register.ts`, `missingTable`
  in `src/lib/recruitment/store.ts`, `src/lib/recruitment/hiring-deadlines.ts` and
  `src/lib/feature-flags.ts`, and the readiness check in `src/lib/day-one.ts`). On a write, Postgres
  names the table in a missing column's error too (`column "x" of relation "y" does not exist`), so such
  a failure would be told as "not set up" rather than as a failure; nothing is written either way. The
  waitlist and the seat numbers decide by the code first (this pull request).

From the claim-link fix. Not made worse by it; they were there before it.

- The claim link is shown to the member of staff who made it, and claiming it marks the address as
  checked, though nothing proved the person holds that mailbox. The fix keeps such a link to a new
  applicant account and keeps addresses on a staff record out of it; sending the link to the address
  instead of showing it would close the rest.
- "Forgot password" asks for a date of birth on file, which the manual application form leaves
  optional, so a person whose account already existed and who has none on file can get in only
  through HR.

From one form, one application (XXI slice 1). The fault it fixes is gone: two requests that make an
application from one form at the same moment (a double press of step 6, or the browser and the payment
provider confirming one payment together) now write the same application number and store one
application, with or without the index `applications_one_live_per_user_role`. Step 6, which rewrites a
form it reuses with what the person sent again, keeps the number the form carries, so a request already
turning that form into an application and a request that reads it after the rewrite write the same
number as well; step 6 used to write the number it had just worked out over it. What is left, including
the cases where a look for an existing application fails and where two presses write two copies of the
form:

- Two forms for two DIFFERENT roles turned into applications at the same moment, on /apply or the paid
  path, can both pass the one-active-application check, which spans roles, and the person holds two
  active applications. Two linked forms cannot: `/api/forms/submit` takes one lock per person. Nothing
  else takes that lock, so a linked form sent while a form on /apply or the paid path is being turned
  into an application is not held back by it: for two roles both can pass the one-active check, and for
  one role both pass their checks and, where `applications_one_live_per_user_role` is missing, two live
  applications for that role are stored. /apply and the paid path make an application in several
  statements with no transaction around them, and holding a lock there would keep a second connection
  for the whole of the work, mail and alerts included.
- Two presses of step 6 can each write a copy of the form, when both read that there was none before
  either wrote one, or when the second press looks after the first has spent and deleted its copy:
  nothing makes an unsent form unique per person and role. Two copies are two forms.
  A copy step 6 reuses keeps the number it was first written with, and a copy it inserts carries the
  number worked out at that press. So the two copies carry one number only when both presses inserted
  their copy and no application with a higher `EDU-<year>-` number was stored between them; then, where
  that number is free, they write it and one application is stored. They carry two numbers when the
  first press reused an older form of the person's (the second press then looks after that form was
  spent and inserts its own copy), or when such an application was stored between the presses; and
  where somebody else's application took the one number, each copy takes a number of its own. Then,
  when both copies' own checks ran before either was stored, both are stored, unless the one-live
  index refuses the second, which it cannot for a form with no role (a general application, or one whose
  posting's role was deleted). When one copy's checks ran after the other was stored, it is taken into
  that application if the form has a role, and shown the error message if it has none. An index alone
  would not close this. Step 6 writes its form by looking for one and then inserting, so a second press
  would be shown the database's refusal; it passes over a form that has a paid payment, which an index
  cannot see, so a person whose paid form waits for recovery could never write another; the index would
  treat every form with no role as different; and copies already stored stop the index being made.
  Closing it needs a change to step 6 as well as the table change the owner runs.
- When the database refuses an insert and the look for the other request's application then fails,
  nothing more is inserted and the form is kept. On the paid path that is the recovery the stuck-payment
  alert already covers, so a person may be told to recover an application the other run did make.
- A failed read of the person's active application, or of their application for the role, before the
  insert is read as none, as before this change. A request whose read failed, and which reached the form
  after the other request had stored its application under the form's number, finds that number taken,
  takes the one made from the form's id and, without the one-live index or for a form with no role (a
  general application, or one whose role is gone), stores a second application.
- When the person's active application has no role, the one-active check first looks for this form's
  own application, and a look that fails refuses the form, as the check did before this change. On the
  paid path the payment is then pointed at that application, and admins are told the person paid for
  another role while it is active and asked to review the fee for a refund or a credit, even when it is
  the application the other run made for the same payment. On /apply, step 6 looks once more (below),
  and the other callers get no application back.
- An application with no role is named by one of the form's numbers together with the form's role title.
  The person's form for another posting with the same title carries the same number from step 6 when no
  application with a higher `EDU-<year>-` number (one numbered by step 6 or by staff entry) was stored
  between the two forms first being written (step 6 keeps a reused form's number, so walking a form
  again later does not change it); linked-form numbers and numbers made from a form's id do not raise
  step 6's count (it reads only the 50 newest applications, so enough of them in a row can lower it).
  When that posting's role is deleted, before its application is stored or after (deleting a role clears
  it from its applications), this form is taken to have become that application. Where this form is
  turned into an application without the paid path (step 6, the fee page, an approved request, a coupon
  or an approved waiver), the form is spent into it and its waiver or its coupon is recorded against
  that application, with no flag. An international payment that staff confirm spends the form the same
  way, but the payment is recorded against no application: the request is left paid, naming the deleted
  form, and staff are told the application was created. On the paid path the payment is attached to it
  and flagged for a person as a second fee. The one-active rule refuses this form while that application
  is active (submitted to offer) in any case, and then what is lost is the kept form. But where the
  check of whether the form's number is taken fails, the insert under the shared number is refused by
  that application, and the look takes it if it is hired, and if it is closed when it was made after
  this form was last written, as it is unless step 6 rewrote this form after it was made: a form the
  one-active rule would let through is spent into the other posting's application, and no application is
  made for its own.
- When the check of the role fails and the role is in fact gone, the role is kept and the database
  refuses it. The full and the reduced insert both carry the role, so the application is stored by the
  bare insert, and its typed details are kept only in the stored submission. Before this change a failed
  check dropped the role, and the full insert stored everything; a check now drops the role only when it
  finds the role missing, which keeps the role on every application whose check merely failed.
- One request can store nothing where the code before this change stored the application: its full
  insert fails for a reason other than uniqueness (bad data, or a kept role that is gone) while the
  form's number is free, somebody else's application takes that number before the reduced insert, or,
  where the reduced insert also fails for such a reason, before the bare insert (which now takes the
  same number, where it took a fresh one before), and the look behind that refusal finds nothing. The
  form is kept, and on the paid path the stuck-payment alert asks for its recovery; the next attempt, or
  the sweep, stores it.
- One order confirmed twice where neither run has the provider's payment id to compare (an order paid
  from wallet credit, beside the stuck-payment sweep) is told apart from a second payment only by the
  order's own record, which names the application once the run that made it has attached the payment.
  A run that finds the application before then flags the order as a second fee, and so does a run that
  cannot read the order's record or the application's payment id, whatever paid the order, the
  provider's payment id included. A person looks at each flag; no money moves on one.
- A second press of step 6 that finds the form already used is shown the application the first press
  made; one whose own checks run after the first press stored it is told it has applied already, as
  before. It is shown the error message, although the first press made the application, when a look
  fails, or when the two presses wrote two copies of the form that carry two numbers (above: the first
  press reused an older form, a higher number was stored between the presses, or somebody else's
  application took the number) and the form has no role: a general application, a posting whose role
  was already gone when step 6 read it, or one whose role was deleted while the form was being sent.
- A second 'Mark paid' on /admin/intl-payments (a repeated submit, or two members of staff) that reads
  the request after the first has spent its form finds no form. The page reports that no application
  was created and that the person has paid with nothing in the queue, and the applicant is told only
  that the payment was recorded, although the first request made the application. Every caller of
  `materialiseFromIntent()` but step 6 gets no application back for a form already spent; step 6 and the
  paid path look for the one the first request made.

Found by its review, and there before it:

- An international payment that staff confirm, for a person who already has a live application for the
  role, is taken into that application but does not mark it paid: `takeExisting()` in
  `src/lib/fee-waiver.ts` records only a waiver, as the guard before it did.
- A second order paid for a form after the first order has made it an application is left pointing at
  the form, which no longer exists. Nothing flags it for a refund or a credit, the stuck-payment page
  does not list it (the page lists forms), and the sweep finds it on every pass and does nothing. The
  first order's payment no longer names the form either, so which application the second payment
  belongs to cannot be read from the payments alone. It needs the form's id kept on the application or
  on the payment.

From the re-application fix. Not made worse by it; it was there before it.

- The cooling period before applying again to a role is counted from the closed application's last
  change, not from when it closed (`checkReapply()`, and `decidePriorApplication()` for linked forms):
  a message sent on a closed application, or any later edit, starts it again. Applications have no
  column for when they closed. Which application a finished form belongs to does not use that time: a
  closed application takes a form only when it was made after the form was written (before this fix
  every closed one did). So in one contrived case a cooling period is skipped: a closed application
  made before a form, reopened by staff while the form waits for its fee, and closed again; the form
  then becomes a new application although the application closed again after it was written.
- Where step 6 lets a form through that it should have refused, the form now becomes a new
  application inside the cooling period, which a person can see and decide on; before this fix it went
  into the closed application. Two ways: step 6's own read of the person's applications fails (it then
  allows, as before), or an application was closed from the list of applications before this fix, which
  left its time of change where it was, so its cooling period may have already passed.
- Pre-existing, found in this fix's review and not changed here: a status set to "Task sent" from the
  list of applications does not record when the task was sent (`task_sent_at`, which only the single
  application page writes), so the task reminders (`src/pages/api/hiring/task-reminders.ts`) never run
  for those applications.
- Pre-existing, found in this fix's review and not changed here: approving a fee-waiver request whose
  form is already spent (`src/pages/admin/fee-waivers.astro`, lines 52 and 53) marks the person's newest
  application of any role and any status as fee-waived and links the request to it.

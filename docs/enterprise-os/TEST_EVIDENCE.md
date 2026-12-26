# Test evidence

Each pull request in the series, the checks run on it, and what they showed. "Pre-existing" names a
failure that is also on `main` and is not caused by the change.

## Recruitment B: rules and read-only screens

| Check | Result |
|---|---|
| `src/lib/recruitment/recruitment.test.ts` | 44 tests pass. 8 seats with 3 joined leave 5 to fill; an expired, withdrawn or declined offer releases its seat; the next candidate goes to the waitlist when every seat is held; no close without an authorised person and a reason; time, volume, shortlists and offers never close; automatic reopening only for an approved shortfall, never over a closure, pause or hold; resizing below the seats held is refused; overlapping months counted once, hours kept separate; Assistant prefers 18 months, Associate needs 24 verified; licences never waived; internship terms (3 to 6 months, the week, no experience, fee, deposit or promise of a job, mentor, goals, reviews, lawful basis); the 17 x 8 = 136 seat plan; pay packages, incentive plans to the paisa, contracts; availability totals; acknowledgements refuse blanket consent; portfolio requests refuse passwords and never auto-reject; coverage and duplicates; every candidate route named exists. |
| `src/lib/recruitment/workbench.test.ts` | 7 tests pass. The same rules typed into each tool's form; a pay source without a stated confidence is refused. |
| `src/lib/recruitment/vacancy-register.test.ts` | 21 tests pass. Rows read as the screens read them; joined, not yet joined, left early and finished; a direct hire with no offer letter; requisitions count only with two different approvers; the closing-date disagreement; internship terms at 40 and at the policy week; before-Apply disclosure for unpaid and paid roles; every mapped HR listing is an internship in the People department of the repository catalogue, with a 3 to 6 month duration. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 298 files, 6,397 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: the three new pages and their links resolve, and every page is reachable. |
| Mail checks | Clean. |
| Build | Complete. |
| Orphan gate | Passes: `vacancy-register.ts`, `coverage.ts`, `seats.ts` and `internship-terms.ts` are read by the seats and coverage pages, the rest by the tools page. |
| Repository catalogue, through the same engines (not the live register) | 649 roles, 592 resolve to the internship week, every one stated at 36 hours, so all 592 fail a 40-hour check and pass a 36-hour one. 591 are unpaid and wait for a recorded lawful basis. None names a mentor or how the work is reviewed, because the catalogue carries neither; one lasts 8 months. Two groups of roles (4 roles) describe the same work at the same level. The live counts are on `/admin/recruitment/seats` and `/admin/recruitment/coverage`. |

## HRMS catalogue, tools and trackers

| Check | Result |
|---|---|
| `src/lib/hrms/hrms.test.ts` | 33 tests pass. Every worked figure in the books: 21m 20s and 3m 20s; 80 minutes with no missed deadline; 385 minutes, 4 slots, 3 outstanding; 50 + 55 = 105 person-minutes; capacity 8, 2 uncovered, 60 minutes, 6 with one absent, 4 in pairs; 12 + 21 + 3 + 4 = 40 hours; seniority 2.85; quartiles 450 / 500 / 550, compa-ratio 1.05, 380 needs review; INR 960.00 exactly; second T7 award refused, INR 1,410.00; review on the fourth failure only inside an approved window; funnel 50%, 75%, 6%, split 40 / 30 / 18 / 3 / 3 / 6; cohorts -20 points; waits mean 4, median 2. |
| `src/lib/hrms/workbench.test.ts` | 15 tests pass. The same figures typed into each tool's form, and typing mistakes returned as sentences. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 295 files, 6,325 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: every link and form action resolves, every page is reachable. |
| Mail checks | Clean. |
| Build | Complete. |
| Orphan gate | Passes: every new module is used by a page. |

## HR desk in the portal

| Check | Result |
|---|---|
| `src/lib/workforce/hr-desk.test.ts` | 32 tests pass. Alert bands at 90/60/30/15/7/1 days and past dates first; the register filter clamps and never widens; `hr_staff` holds exactly `employee.manage` and `leave.approve` and no console, money, payroll or applicant key, and decides leave under its own `hr_staff` label but no withdrawal; `/admin` sends `hr_staff` to `/portal` while every other role keeps its destination; the workspace door and nav entry follow the desk's own gate; the gate refuses an internship, a closed, ambiguous or unreadable record; every statement the readers send names no sensitive column or table; a failed read is reported, never shown as empty. |
| Readers against a real Postgres | Run once in an in-memory PGlite (not committed): register with search, escaped wildcard, code search, department and keyset cursor; one record with the manager resolved by account; today's counts, absences and nothing-recorded list; month attendance; leave lines without the reason; last working days; joiners; and the two column fallbacks. All passed. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 299 files, 6,428 tests pass (before the one test added with the decision label, which passes on its own). |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |

## Recruitment C1: the desk for one vacancy

| Check | Result |
|---|---|
| `src/lib/recruitment/desk.test.ts` | 23 tests pass. A reason is required wherever the lifecycle logs one; seats are whole numbers and a cohort start is a date; a blocked draft is published with its blockers written into the event when the gate is off, and refused when it is on; with every confirmation and the lawful basis recorded it passes; pause, hold and release (an open vacancy goes back to draft); seats set on the role change, seats from a requisition do not, and never to zero; a resize that reopens a filled vacancy meets the gate; an archived role and an unauthorised person are refused; recorded confirmations outrank none, another role's are ignored, the newest is in force; the change and its event are one transaction guarded by what the page read, a stale page writes nothing, and a missing history table refuses the change. |
| The desk SQL against a real Postgres | Run once in an in-memory PGlite (not committed): `db/recruitment-schema.sql` applied twice with its postcondition true; one role, its holders and requisitions read by id; a confirmation recorded, read and withdrawn once only; events appended; a change committed with its event, then refused as stale on resubmission; a NULL job status matched; a seat change guarded; without the history table nothing changed; `readOneVacancy()` counted a recorded confirmation. All 6 passed. |
| Astro check of the changed pages | No errors in `/admin/recruitment/seats`, `/admin/recruitment/seats/[id]` or `/admin/roles/[id]` (79 errors elsewhere, all in files this change does not touch). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 300 files, 6,452 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | The desk signed in on the live site: that needs an admin session, and the two tables exist only after the owner runs `db/recruitment-schema.sql` or presses Create module tables. |

## Position access: the HR workbench opened by onboarding

| Check | Result |
|---|---|
| `src/lib/workforce/position-access.test.ts` | People & Talent recognised by its catalogue id, trimmed and case-blind, never by a uuid; only `complete` opens. The record's own department decides first; a record with no readable department (empty, or a uuid) is HR by the listing it was hired through or the hired role's department; somebody hired into HR and moved to another department is refused. The decision table: signed-out to sign-in; a closed record refused whatever the account holds; a failed or ambiguous lookup refused in its own words; HR staff by capability get every tool, their own specialisation first; an internship never gets the staff view; an HR hire waits, with the reason, until onboarding is complete, then gets their specialisation; a failed role read is "could not confirm" only when the record's department could not answer. Every combination of record, capability, department and onboarding state: a door that shows leads to an open or a waiting page, never a refusal. The role editor preview: publishing gives applicants nothing; an HR internship sees its specialisation and the workbench; the admin console refusal is promised only when the console would really recognise the internship; a role that reads as an internship but would be treated as an employee gets a warning instead of a promise. |
| `src/lib/hrms/hr-workbench.test.ts` | 27 calculators, unique keys, both benches; exactly R01 to R17, each starting only with calculators that exist; every duty card filled from the seed; every listing slug finds its specialisation through the one reviewed map; no emoji anywhere a person reads; the tool list starts with the specialisation, adds the rest on request, never renders empty, and always includes the tool just submitted. |
| `src/lib/workforce/hr-workbench-gate.test.ts` | The hired-role read is one row, by the record id, through the application; a missing column reads as none and a failed read as failed. The gate reads nothing for a signed-out visitor, HR staff with no record or a closed record. `featuresOpenedBy` says nothing rather than guess when a read fails and the department cannot answer, and names a specialisation only alongside the workbench it opens. The workspace card and the nav entry follow the composer; `validateRegistry()` reports no clash. |
| `src/lib/hire-completion-onboarding.test.ts` | The guards are in the write: from-state, open record (`is_active IS DISTINCT FROM false`) and not-your-own (`user_id IS DISTINCT FROM` the actor); "not your own" with no actor writes nothing. A refused write is read once more to say why (moved on, closed, your own, missing), tells and audits nobody, and asks nobody to reload. The result says whether the person was told (told, no linked account, or the notification failed) and whether the audit row was written. On complete the person is told their workbench is open and linked straight to it; a failed read promises nothing. |
| The new statements against a real Postgres | Run in an in-memory PGlite (not committed): the hired-role read and `featuresOpenedBy`; the desk record with its department id; the guarded onboarding write (written for an open Checked record of somebody else; refused when closed, when the actor's own record even with the actor's id in upper case, when moved on, when missing; a NULL `is_active` counts as open; a record with no account is completed and reports nobody told). The joining-details statement, read out of `onboarding.astro` itself: sending the same details again, or changing only the branch or emergency contact, keeps Checked; changing any bank, PAN, government ID, ID document or NOC value, or filling one in for the first time, sends Checked back to Submitted; Complete stays; Pending moves to Submitted; somebody else's record returns no row. `ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_staff'` sent the way the setup button sends it, twice, then used by a row. All passed. |
| `src/lib/hr/onboarding-recheck.test.ts` | The rule a self-service save adds to its own UPDATE: only a Checked record moves, to Submitted, and only when a written value differs from the stored one; nothing written leaves the state alone; a column outside the ten joining-detail columns (or anything that is not a plain name) is refused before it reaches the SQL; the before-state is read by a subquery on the same id. |
| A Checked record whose details change after the check, against a real Postgres | Run in an in-memory PGlite (not committed), through `saveBank` and `saveTax` themselves: a new account number, a cleared one or a first PAN sends Checked back to Submitted, says so on the page, and adds `onboarding: verified to submitted` to the audit row (never the number); the same values again (even with stray spaces) keep Checked; Complete, Submitted and Pending are never moved; a missing record writes nothing. The `/admin/profile` statement with untyped parameters and its own-record match behaves the same. The subquery in RETURNING reads the row as it was before the write. All passed. |
| Bootstrap list | `bootstrap-modules.test.ts`, `bootstrap-modules-visitor.test.ts` and `ddl-transaction.test.ts` pass with `hr-staff-role` on the list and its statement named. |
| Anonymous requests on a local build with no database | `/portal/employee/workbench`, `/portal/employee/onboarding` (GET and POST) and `/portal/hr/people/[id]` (GET and POST; an upper-case id comes back lower-cased in `next`) redirect to sign-in; `/admin/roles/[id]` and `/admin/hr/reconciliation` to the admin sign-in. |
| Astro check | 79 errors, all in files this change does not touch or pre-existing (the five in `portal/employee.astro` around line 2251 were there before). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 305 files, 6,540 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in HR intern or desk user on the live site: that needs a real record with onboarding complete. The live People & Talent department id (assumed `people`). |

## HR internship specialisations: the seventeen listings

| Check | Result |
|---|---|
| `src/data/hr-internship-listings.test.ts` | 107 tests pass. All 17 specialisations map to their own listing; R03 and R15 stay close matches until the owner confirms them. Each listing is once in the role catalogue as a People & Talent internship with 8 seats and 8 positions, the shared mentor line, two or three lines on how the work is judged (the first is the internship policy's own measure), unpaid, no title the engagement rules read as senior, no emoji or arrow. At 40 hours each is held only by the week and the owner's decisions: the unrecorded lawful basis, and the mentor nobody has been named as yet (the shared line says one will be appointed, which does not clear the terms check). With both recorded, compliant. Employee relations and performance management say that practice is on synthetic and anonymised cases and real ones stay with an authorised person. |
| `src/lib/recruitment/specialisation-plan.test.ts` | 32 tests pass. A missing listing is created as a draft, given 8 seats and published; never when another role has its title or the catalogue has no entry; unmapped and close matches left alone with the reason. Draft, paused and closed listings are published, resumed or reopened. A listing on compliance hold is left alone entirely, mentor line and criteria included. A listing people have already joined is not resized (8 would leave fewer than 8 for a new intake; a new intake is a new cohort on its desk) and never marked filled from here; a filled listing is never reopened from here. Seats from a requisition are never changed here, and a requisition for other than 8 is not published from here. Fewer seats than are held is refused in the desk's words. The gate on and blocked refuses (a promised but unnamed mentor included), on and passed publishes, off publishes with the blockers named. The fingerprint ignores the typed words. |
| `src/lib/recruitment/specialisation-post.test.ts` | 12 tests pass. Apply creates the draft (draft mode, no seats), sets the seats and publishes through `applyVacancyChange` with the approver, the reason and the page named in the event, and audits each step. On a line that creates its listing, the mentor line, the criteria and the positions are reported from the row as read back, not from the plan's sentence: a create whose AICTE write failed reports the positions as failed and publishes nothing; a row that cannot be read back is reported as unconfirmed. A step not attempted because an earlier one did not go as planned is "not attempted" and counts as a problem, never "nothing to do"; a failed create leaves every later step not attempted. Joiners who arrived after the plan stop the seat change. A write that changed no row is not reported as done; without the permission nothing reaches the vacancy; a listing published meanwhile is not published again; lines past the time budget are not started. |
| `src/lib/role-catalog-insert.test.ts` | 13 tests pass. The narrow writers fill the mentor line and criteria only where empty and set only `no_of_interns`, each in one statement that reports found and changed; a 201-character mentor line is refused, not cut; a missing column (42703) is reported with the script that adds it, never thrown. The import inserts every one of the 17 HR specialisation listings as a draft with no seats, and every other role as before; the draft insert marks DRAFT in the same transaction and is not created if it cannot; one optional part failing never skips the others. |
| `src/lib/recruitment/recruitment.test.ts` | 44 tests pass: 15 published with 120 seats and R03 and R15 blocked until confirmed; once confirmed, 17 with 136; with R13 unmapped as well, 1 missing, 2 blocked, 14 published. |
| Against a real Postgres | Run in an in-memory PGlite (not committed), with `db/recruitment-schema.sql` and the `roles` columns of `db/xscale-schema.sql` taken from the files: the import insert, the draft insert, and the import mode for an HR specialisation listing (a draft, not public, no seats, 8 positions); the three narrow writers; then the plan over all 17 and Apply. Starting from 15 listings in mixed states and 2 missing: R13 and R14 created and published with 8 seats; seats 2 and none set to 8 where nobody had joined; a paused listing resumed and a closed one reopened; the held listing (R12) and the close matches (R03, R15) left alone; campus recruitment, with 2 joined on 3 seats, refused in the plan and never touched by Apply. Every seat or publication change has its vacancy event with the approver or reason and the page; one audit entry per change; a second plan has nothing left to do. With the gate on, the new listing stayed a draft. With the vacancy history missing, Apply is blocked before any write. All passed. |
| Astro check | 79 errors, all in files this change does not touch (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 304 files, 6,616 tests. Run while another branch's build ran, ten repository-scanning files timed out; run again on their own, all ten pass (97 tests). Every other test passes. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: the new page is linked from `/admin/recruitment/seats`. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | The page signed in on the live site, and Apply against the production register: that needs an admin session and the owner pressing Apply after the deploy. Nothing is posted at deploy time. |

## HR desk paperwork: onboarding, completions and work in one place

| Check | Result |
|---|---|
| `src/lib/workforce/completion-queue.test.ts` | Each engagement's completion state (held by HR, held by the lead, waiting on the lead, not asked, approved, certificate issued) in words; the queue lists what ends within 30 days or has passed its end, and anything held, with what needs a person first and the issued last; an approval past its end date with no certificate says a criterion is not met; the review link is lower-cased. |
| `src/lib/workforce/hr-desk.test.ts` | 33 tests pass, including the onboarding queue read: open records only, Checked before Submitted, the total and the Checked count from the same statement, capped at 50, no forbidden column (pay, bank, identity, leave reasons, wellness) in its SQL, and a failed read reported as failed. |
| The onboarding queue against a real Postgres | Run in an in-memory PGlite (not committed): Checked first, then Submitted; closed records and other stages left out; total 3, checked 2. Passed. |
| Anonymous requests on a local build with no database | `/portal/hr/work`, `/portal/hr` and `/portal/hr/people/[id]` (an upper-case id comes back lower-cased in `next`) redirect to sign-in. |
| Astro check | 79 errors, all in files this change does not touch (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 310 files, 6,715 tests pass. After rebasing on the admin menu change, the desk, completion and menu tests (78) and the menu reachability check (9) pass again. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: `/portal/hr/work` is linked from the desk's tabs and its home. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in desk user on the live site with real engagements: that needs an HR staff account and records whose internships are ending. |

## Search answers only what the searcher's own sidebar lists

Approved by the owner on 2026-12-25 as a tightening of effective access.

| Check | Result |
|---|---|
| `src/lib/admin-search-scope.test.ts` | 17 tests pass. `/api/search`: a signed-out caller gets 401 and an account without the console (an applicant) 403, with nothing sent; a door check that cannot answer is 503, never an empty list; super_admin gets pages and all four kinds of record, never cached; each kind of record only for a holder of its section; no page the sidebar would hide; an unreadable permission set searches no records and says so; a failing source marks the answer partial; a typed % is escaped; a one-character query sends nothing. `/api/admin/search`: super_admin searches all fifteen sources; an applications holder only applications and unpaid intents; a reviewer never employees, users, payments or the research desk; marketing no person at all; an unreadable permission set searches nothing and says partial; the door still refuses first. |
| `src/lib/admin-nav-groups.test.ts` with the above | 52 tests pass. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 314 files, 6,817 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in applicant and a restricted console role on the live site: those need such accounts. An anonymous request is checked live after deploy. |

## Onboarding moved from the person's record

| Check | Result |
|---|---|
| `src/lib/hr/onboarding-flash.test.ts` | 13 tests pass: the sentence after each write (Complete with and without the HR workbench, Checked, an unsettled state, no linked account, a failed notification, a missing audit row, a refusal passed through); and on the record page, the gate declared before the POST handler, the write refused without `employee.manage`, sitting behind the page's own write gate, passing `from`, `requireOpen` and `notSelf`, and no control once complete, on a closed record or on your own record. The reconciliation list words the same write the same way. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 314 files, 6,813 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | Moving a real joiner on the live site: that needs the owner or an HR account and a record that is Submitted. |

## Nobody decides their own completion

Approved by the owner on 2026-12-25 as a tightening of effective access.

| Check | Result |
|---|---|
| `src/lib/workforce/completion-queue.test.ts` | Who may review a completion: the lead or the people desk on somebody else's; nobody else; never your own, whatever the case of the id; a viewer whose own record cannot be confirmed reads but does not decide. |
| `src/lib/workforce/completion-self.test.ts` | Ownership of a record: own by account, own by address on an unlinked record (lower-cased), somebody else's, no such record, a failed read is unknown and logged, missing ids are unknown without a query, parameters cast and never columns. The admin completions page refuses before reading the engagement and before every per-person action, behind its write permission. The review page works out access before its POST handler, writes only when it may decide, offers the form only then, and treats a closed record of the viewer's own as unknown. 27 tests across both files. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 315 files, 6,834 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | An HR account opening its own completion on the live site: that needs an HR account with an engagement of its own. |

## Job postings on the HR desk

Adds `roles.edit` to `hr_staff`, by the owner's decision of 2026-12-25.

| Check | Result |
|---|---|
| `src/lib/recruitment/desk-post.test.ts` | 13 tests pass: the shared handler refuses every action without `roles.edit` and writes nothing, and refuses an unread vacancy; the view model offers no change without it; a desk posting is never open whatever the form posts, an internship's pay line is written unpaid, and the admin form's refusals hold; each of the three portal pages asks `requireHrDesk()` and then `roles.edit` before any read or write; the new-posting page marks the row DRAFT and never PUBLISHED; the admin and portal desks run the same handler; `hr_staff` holds `roles.edit` and still no offers, console or applicant data; no `/api` route asks for `roles.edit`. |
| `src/lib/workforce/hr-desk.test.ts`, `src/lib/recruitment/desk.test.ts` | Pass with the role's new key (69 tests across the three files). |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 316 files, 6,843 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: the postings pages are linked from the desk tabs, its home and the Work page. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in `hr_staff` account publishing a real posting on the live site: that needs such an account. Anonymous requests are checked live after deploy. |

## The HR desk role given at onboarding

Approved by the owner on 2026-12-26 as a broadening of effective access, with the person's own portal pages kept open to the new role.

| Check | Result |
|---|---|
| `src/lib/workforce/desk-role-rule.test.ts` | The rule asks, in order: is the record open, is it in People & Talent, is it an internship, is there an account, is the actor the account, what role does the account hold, is it active, is there a grant already. Any question that cannot be answered is `unknown` and grants nothing. Every outcome has its own sentence; the recheck ends a grant only on a definite verdict. |
| `src/lib/workforce/desk-role-grant.test.ts` | The grant is one statement that changes the role only from `applicant`, only on an active account, only with no open grant, and records the grant in the same statement; it is audited as `user.role_change`. A read that fails or times out grants nothing. A missing table or a missing `hr_staff` label reads as not installed, not as an error. A grant that another request took first reads as raced. A recheck after a close, a transfer out of People & Talent or a change to an internship ends the grant and returns the role to `applicant` only when no other open record carries the desk. The daily sweep checks every open grant. The table definition matches `db/hr-desk-grants.sql`. |
| `src/lib/auth/portal-person.test.ts` | `applicant` and `hr_staff` are the portal-person roles and neither opens the console. The person's own pages, the apply steps and the APIs behind them admit both. Interview scheduling, course announcements and the face check stay closed to `hr_staff`. Every statement that closes an employee record is followed by a desk recheck, and the daily cron runs the sweep. |
| `src/lib/hr/onboarding-flash.test.ts` | The completion message says what happened to the role, including when it could not be worked out. |
| The four files above | 71 tests pass. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 320 files, 6,918 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A real onboarding completed on the live site giving the role: that needs the owner to press Create module tables first (modules `hr-staff-role` and `hr-desk-grants`) and a People & Talent record at the Checked stage. Anonymous requests are checked live after deploy. |

## Offer letters on the HR desk

Adds `offers.edit` to `hr_staff`, by the owner's decision of 2026-12-26, for candidates at the offer stage only.

| Check | Result |
|---|---|
| `src/lib/hr/offer-desk-rule.test.ts` | The offer stage is `applications.status = offer` and nothing else. A case is the viewer's own by the account on the application or the letter, or by their address on either, in any case; an actor who cannot be told counts as the owner. The desk opens somebody else's offer-stage application and refuses a missing one, the viewer's own at any stage, and every other stage including hired. It takes writing, emailing and withdrawing a letter and never extending an offer; it writes a letter only to the candidate's own address (the letter's once one exists) and emails it only to the address on the letter. |
| `src/lib/hr/offer-actions.test.ts` | The shared handler, against a fake database that records every statement. Without `offers.edit` nothing is written, sent or recorded. Missing fields and a sent letter saved as a draft are refused before any write. A new draft is written as a draft with no account and is recorded with its id. Issuing makes an `applicant` account, moves the tracker, notifies, emails and is recorded, and the temporary password never reaches the audit row. On the desk the account is made the same way and its password is never shown. A withdrawal is recorded with its reason and tells the candidate; the console's sentence is unchanged and the desk's names no console page. A withdrawn letter is not emailed. An audit row that could not be written is reported beside the result. |
| `src/lib/hr/offer-desk.test.ts` | Every desk refusal (no `offers.edit`, before or past the offer stage, own by account or address, extending, another address for the letter or the email) returns before the handler runs; an allowed POST runs it marked as the desk. The list shows each application once with its newest letter, marks the viewer's own, says when it is capped, and reports a failed read as unknown. Reading a letter from the desk needs `offers.edit`, an open desk, the offer stage and not one's own, and fails closed. The pages ask the desk, then `offers.edit`, then the desk rules, before any read or write; the desk form posts exactly the console form's fields and offers no extension; the letter page asks the console's section first and the desk only after it, and signs for the owner alone; no `/api` route asks for `offers.edit`. |
| `src/lib/offer-send-guards.test.ts`, `src/lib/hr/offer-letter-doc.test.ts` | Pinned against the handler's new home. |
| `src/lib/workforce/hr-desk.test.ts`, `src/lib/recruitment/desk-post.test.ts` | Pass with the role's new key; `hr_staff` still holds no `offers.view`, no applicant pool and no console. |
| The new and moved offer tests | 67 tests pass across the four offer files. |
| Admin page markup | Byte-identical to before the move; only its frontmatter changed. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 323 files, 6,974 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: the offer pages are linked from the desk tabs, its home and the Work page. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in `hr_staff` account issuing a real letter on the live site: that needs such an account and a candidate at the offer stage. Anonymous requests are checked live after deploy. |

## Face sign-in waits for the camera's first picture; public codes from the CSPRNG

No change to access. The face step on the four sign-in pages stops hanging on "Checking...", and three public lookup codes are drawn with `randomInt` instead of `Math.random`, in the same formats.

| Check | Result |
|---|---|
| `src/lib/auth/face-first-picture.test.ts` | Runs each sign-in page's `videoReady()` (portal, admin, HEI, AquinTutor) against a stand-in video element: it resolves at once when a picture is there, waits through `loadeddata` for the first one and then drops its listeners, and gives up at its time limit instead of waiting for ever. The button is offered only after the wait, the camera is turned off when no picture comes, every look is preceded by a fresh check, and the added script has no angle brackets (it sits inside a JSX conditional). |
| `src/lib/public-codes-csprng.test.ts` | `newCode()`, `generateSerial()` and `randomSlug()` draw with `randomInt` from `node:crypto` and never `Math.random`. `newCode()` keeps `XXXX-XXXX-XXXX` and reaches all 32 characters of its alphabet; the serial keeps `ERA-<KIND>-<YEAR>-<6>` and the slug its 10 characters. |
| `src/lib/auth/second-step-copy.test.ts`, `src/lib/credential.test.ts` | Pass unchanged. |
| Built output | The four sign-in pages in `dist/server` carry the wait. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 325 files, 7,005 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A face sign-in on a real camera on the live site: that needs an account with a face on file and a device camera. The camera wait is proven against a stand-in element and the vendored library's own load rule (`readyState` 3, or a `load` event a video never fires). |

## Every face page waits for the camera's first picture

No change to access. Follows the sign-in fix: the ID card, the ID check, clock-in, clock-out, the interview preflight and the five enrolment pages wait for the camera's first picture before their first look, and the three proctoring loops skip a tick until the video is readable.

| Check | Result |
|---|---|
| `src/lib/auth/face-first-picture-pages.test.ts` | Each page's `videoReady()` resolves at once with a picture, waits for the first one and drops its listeners, and gives up at its limit. Every page waits after the camera is attached and before its first look, and says so when no picture comes; the enrolment pages switch the camera off then. A clock-out run that is cancelled or restarted while it waits says nothing and leaves the newer camera alone; identity set-up holds its start button while the camera warms up; removing face sign-in checks for a picture first. The ID card and clock-out failure sentences read the error's message as well as its name, so their specific sentences show. Clock-in's shared `videoReady()` behaves like the inline copies and runs before its reading. The interview, test and proctor loops guard on `readyState` 3. |
| `src/lib/auth/face-first-picture.test.ts`, `src/lib/auth/second-step-copy.test.ts`, `src/lib/attendance-capture.test.ts` | Pass unchanged. |
| Built output | The 13 inline copies are in `dist/server` (4 sign-in pages and 9 others); clock-in's comes from its bundled module. |
| Astro check | 79 errors, none in the files this change touches (unchanged). |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 326 files, 7,057 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A real camera on the live site: each page needs a signed-in account (and for some, a face on file or an interview session) and a device camera. |

## Leads and access from the portal

Three changes the owner asked for on 2026-12-26. All three change effective access, so the pull request waits for the owner's approval before it is merged. An independent security review of the branch found six issues, all fixed and covered below: a coordinator choosing the head of their own department (their own approver), reaching people through their own reports or re-lining the part of the organisation under or above them, a loop closed by two changes at the same moment, a desk the owner removed by hand given back after its grant row closed, a claim that the page hid who holds the console (corrected: it can be worked out, and the owner is told), and a line checked by one of its two fields only.

| Check | Result |
|---|---|
| `src/lib/auth/intern-signals.test.ts` | 28 tests pass. An applied conversion to Full-time, Part-time or Contract ends the internship only when the record's own title and type no longer say intern; the register calling somebody an intern still wins; a reviewed "permanent" does not outrank an intern-level hire; a failed conversion read leaves the person an intern. The conversion read takes the latest applied change per record and answers null on a missing table or column. Converted people stay on their new lead's lists after the internship term ends. Every module that hands the rule a hired role also asks for the conversion, the two new desks included (the test fails on a new one that does not). |
| `src/lib/workforce/desk-access-rule.test.ts`, `src/lib/workforce/desk-access.test.ts` | 40 tests pass. The HR lead's give and take-back decisions in order, with every unanswered read refusing; the give is one statement that moves only `applicant` to `hr_staff`, records the lead's grant with its reason and audits it, asking the record, department and account again inside the write; nothing is read for a reader without `hr_desk.grant`; refusals outside the two departments, for an internship, for the lead's own account and over another role; a take-back only of a register grant while the account reads `hr_staff`; a desk the owner moved off by hand is not given again, while its grant row is open and after it has closed (the register's `/admin/users` mark); the page runs the gate before any read or change, posts exactly two actions with a reason each and shows no address; no `/api` route asks for `hr_desk.grant`. |
| `src/lib/workforce/org-desk-rule.test.ts`, `src/lib/workforce/org-desk.test.ts` | 69 tests pass. `ops_coordinator` holds exactly `org.assign`, which only it and `super_admin` hold, with no console. Every refusal in order: the coordinator's own line, a headship they hold, a line that runs to them by either field, the line of anybody under them at any depth (by record or by sign-in) or above them, making themselves a head or a manager, a new manager who sits under them, and the head of a department they work in (a clear included); any change for, onto or off a console account, by the graph or the older field, including a line whose two fields disagree; an internship as a head or a manager (an internship may be given a manager, a converted graduate may be one); no sign-in or a switched-off one; a loop, and a loop check that did not answer; no reason; any read that failed, where the coordinator stands included. Allowed changes reach the console's writer with the department or person, the manager or head, the coordinator and the note `Operations desk (/portal/organization/assign): ` plus the reason, and nothing on the desk writes a record itself. After a new line is written the loop check runs again: a loop found then puts the line back as it was (by the graph's manager, the older field's sign-in, or empty), clears it when that cannot be written, and says exactly what stands; a check that does not answer keeps the change; a clear is never checked. The reach read follows both kinds of line down and up from every record of the coordinator, falls back to the graph alone without the older column, and is unread, never empty, on failure. The lists mark who cannot be chosen and why (under or above the reader, the reader's department, a line locked by either field), read conversions once for the whole list, fall back without the graph or the older field, and say a failed read. No refusal or note uses the word console, and the rule says in its own header what the page still lets a reader work out. The page runs the gate before any read or change, reads where the reader stands before the lists, closes both forms when that read fails, posts exactly `head` and `line` with a reason each, shows no address, offers no choice the change would refuse, and is linked from `/portal/organization` and the drawer only for `org.assign`; no `/api` route asks for it. |
| `desk-role-grant`, `desk-role-rule`, `portal-person`, `bootstrap-modules`, `navigation-groups`, `hr-desk`, `people-under` tests | 119 tests pass with the new roles, the register's new columns and the shared form-origin check; a grant that ends to find the role already off `hr_staff` is marked `/admin/users` (judged on the role before the statement moved anything), the mark is read back as taken back by hand, says so in the audit row, and a register without `revoke_surface` ends grants the old way. |
| Mutation check | Each new refusal (under you, above you, a manager under you, your own department), the check after the write, both fields of a line, both list flags, and each part of the by-hand mark (the reader, the lead rule, the onboarding rule, the writer) was removed one at a time: every removal fails at least one test, and the files were restored byte for byte. |
| In-memory Postgres (PGlite: no server, no credentials; a scratch test, not committed) | 8 checks pass over a synthetic organisation: the reach read (both fields, a person with two records, an ended line not counted, a loop already in the data, the department); every new refusal; an allowed line through the real writer; a change that lands just after the first loop check, found by the check after the write and put back through the real writer, leaving one open edge and two audit rows; a line whose fields disagree, and the list flags; the HR desk register's mark, set only where the role was already off `hr_staff`, and a register without the column. |
| Built server, run offline (no database settings, from an empty directory) | Anonymous GET of `/portal/organization/assign`, `/portal/hr/access` and `/portal/organization`, and an anonymous POST to `/portal/organization/assign` with and without a cross-site header, each answer 302 to `/portal/login` with the page as `next`. |
| Astro check | 79 errors in the same 13 files as before, none in the files this change touches. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 331 files, 7,199 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A signed-in HR lead giving the desk, or a signed-in Operations coordinator recording a line, on the live site: nobody holds either role until the owner presses Create module tables and gives them on `/admin/users`. A graduate's gates opening needs their conversion applied on `/admin/hr/promotions`. Anonymous requests are checked live after deploy. |

## Hiring decision deadlines (Directive XX, XX-H)

No change to access: the page opens on `applications.view`, the gate of every other recruitment page, and every change on it needs `settings.edit`, which only the owner holds. The clock ships switched off.

| Check | Result |
|---|---|
| `src/lib/recruitment/hiring-deadline-rule.test.ts` | 30 tests pass. Level bands and the policy table (15 up to mid level, 28 for C level at Normal; a higher priority never waits longer); working days skip weekends and holidays, and a calendar with no working day in reach gives no deadline rather than a wrong one; the clock counts from the later of the submission and the owner's day; the closing decision in order (unknown, not open, reopened, untimed, not due, switched off, close), with the deadline day itself not yet due; candidate text escaped and saying the closure is not an assessment. |
| `src/lib/recruitment/hiring-deadlines.test.ts` | 38 tests pass. Settings read, saved with a version and audited; a missing table reads as not set up, a failed read as unknown. Holidays with and without the optional-holiday column. The sweep: off, it counts and writes nothing; on, one statement re-checks status, settings version, extension, priority and level, then writes the thread note, the tracker step, the email (its outcome stored), the push and the audit row; a race closes nothing; unreadable settings or holidays, or an incomplete read, close nothing; a reopened application is left alone; at most 40 a run, oldest first. Owner changes refused for anyone else. The application page's line, including a failed read, which says so instead of showing nothing. Wiring: page gate order, nav, setup module, cron schedule, cron secret first. |
| Mutations | 14 changes to the guards, each run against both test files: removing the reopened check, treating the deadline day as due, ignoring an unread holiday calendar, checking the switch before the due date, dropping the count-from day, dropping the status, settings-version or earlier-closure guard from the close statement, closing on an incomplete read, not reporting an unreadable calendar, ignoring the 40-a-run limit, removing the owner check from the page's POST, and two ways of hiding a failed read on the application page. Every one fails the tests. Files restored byte for byte (hashes compared). |
| `src/lib/admin-nav-groups.test.ts` | The new nav entry is the eighth added since the freeze, behind the `applications` section; each built-in role sees exactly one more link if it already saw the recruitment pages, and no top-level row is added. |
| `src/lib/observability-health.test.ts` | The new cron is in `CONFIGURED_CRONS`, matching `vercel.json`. |
| Astro check | 79 errors in the same 13 files as on `main`, none in the pages this change touches. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 333 files, 7,267 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean. |
| Mail checks | Clean. |
| Build | Complete. |
| Not verified | A real closure on the live site: the clock is off until the owner switches it on, and nothing here read or wrote the database. |

## Meetings for two to five people (Directive XX-1, XX-2)

No change to access: the signalling endpoint's gate is unchanged (a meeting room still needs a signed-in
caller whose peer id is their own user id; the test below pins it), and the new `/api/portal/meet/ice`
hands relay credentials to signed-in callers only. No table is added or changed.

| Check | Result |
|---|---|
| `src/lib/meet-mesh.test.ts` | 25 tests pass. The real `public/meet-mesh.js` against a simulated signalling server (same contract as the endpoint, including rows that become visible out of order) and a simulated peer-connection network (a pair connects only when both descriptions are in place and the path is open; a renegotiation from a different connection is refused, as a browser refuses a changed certificate). Three people connect with exactly one offer per pair; somebody with no devices joins, and a camera turned on later is sent without renegotiating; a shared screen replaces the camera on every connection and raises its bitrate; both sides of a pair reload; a late leave from a replaced page is ignored; a blip heals with no renegotiation; a stuck connection is restarted after the grace period; a failure gets an ICE restart on the same connection; a restart that fails gets a fresh connection under a new generation; a blocked path is reported unreachable, keeps trying and recovers; a page that dies without a leave is removed; a phantom roster entry is dropped; a lost offer is asked for again before the setup timeout; a request for an offer already on its way does not start over; ICE candidates are batched; a row committed late is still read and nothing is handled twice; a new page ignores what happened before it joined; polling is slower when alone and every two seconds once connected; version 1 messages are ignored; leave is sent once. |
| Mutations, mesh | 22 changes to `public/meet-mesh.js`: who offers, the sid filter, the version check, the ICE restart, the poll overlap, the duplicate check, the grace period, recovery from disconnected, ICE batching, the hello, the late-leave check, the join floor, replacing a connection on a new sid or generation, the answerer's send direction, the unreachable report, roster removal, a duplicate join, the screen budget, leaving twice, the hello guard, the restart-request guard and the setup grace. Every one fails the tests. File restored byte for byte (hash compared). |
| `src/lib/meet-signal.test.ts` | 11 tests pass. The page-load id is accepted only in its own shape; the join and leave notices carry the version 2 envelope with it and the old shape without it; the join returns the cursor read before its own notice is written; a heartbeat reads no cursor; the gate refuses a signed-out caller before any other statement, refuses a peer id that is not the session user's, and names a joiner from the session. |
| `src/lib/meet-ice.test.ts` | 13 tests pass. Address lists keep only the allowed schemes, once each, at most eight; with nothing configured the default and no relay; relay credentials from the shared secret are the ones the relay recomputes, expire when stated, carry a hash and not the user id, and are clamped to one minute to seven days; fixed credentials are used only when complete; a signed-out caller never gets a relay; the endpoint is never cached. |
| `src/lib/meet-room-page.test.ts` | 18 tests pass. The room's inline script compiles (Astro passes an inline script through unchecked, so a syntax error would otherwise ship with a green build); both pages load the mesh by its versioned address; the call starts without devices; the step-by-step device fallback; the relay configuration is fetched before joining; av-state trusts only the server-recorded sender; screen share, blur, device changes and toggles replace the outgoing track, and stopping a share returns to the camera before the screen track stops; video elements are kept across redraws; sound comes from audio elements outside the grid; the sound button; the roster redraw only on change; the share layout's columns; both style blocks global; leave on pagehide; no emoji. |
| Mutations, server and page | 17 changes across `meet-ice.ts`, `meet-signal.ts`, the endpoint, the ice route and the room page (relay for a signed-out caller, any scheme, no clamp, the raw user id in the relay username, half credentials, an unchecked sid, the cursor read after the insert, notices without the sid, a cached ice response, the call only with devices, a syntax error in the room script, a share not sent, av-state trusting the message, a video element recreated, a redraw every poll, no pagehide). Every one fails the tests. Files restored byte for byte. |
| Real browser, `scripts/meet-browser-check.mjs` | 37 checks pass in headless Chrome with a fake camera and microphone, real peer connections between tabs and an in-memory signalling server on 127.0.0.1 (no database, no outside service). The mesh: three people with video playing on every side; a reload reconnects (the old page's leave arrives first, so the others see a leave and a rejoin); a shared screen arrives at its own size in place of the camera; somebody with no devices joins and sees the other person; five people connect all ten pairs with video playing; closing a tab removes that person and the rest stay connected. The room page's own script (rebuilt in a bare page from its template's element ids and its inline script, since the real page needs a session and the database): tiles with video playing both ways; sound through an audio element while every video is muted; a raised hand, a mute and camera off and on, each shown on the other side; the same video element kept across the redraw and still playing; a person whose devices are refused joins, is shown with a placeholder, then turns a camera on and is seen; the count reads 3 IN ROOM; no uncaught error on any page. |
| Built output | The room page's CSS carries no scoped attribute (it was scoped before, so no rule reached the tiles, chat lines, captions or control labels the script builds); `dist/client/meet-mesh.js` is version 2. |
| Astro check | 79 errors in the same 13 files as on `main`, none in the pages this change touches. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 337 files, 7,334 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring, mail checks, build | Clean, clean, complete. |
| Not verified | A call on the live site between real devices on different networks: it needs two signed-in people. A network that blocks direct calls cannot connect until the owner configures a relay; the tile then says "No connection" rather than freezing. The sound button's path (a browser that refuses to start sound) was not exercised: the browser check runs with autoplay allowed. Screen capture itself was replaced by a canvas track in the browser check, because headless Chrome has no screen to capture. |

## Offers take seats, and the waitlist (Recruitment C2a)

Nobody gains or loses a permission. The waitlist actions on the two offer pages need `offers.edit`, as every other action there does, and on the HR desk they pass the desk's existing refusals first (its own application, or one not at the offer stage, is refused). Taking somebody off a waitlist on a vacancy desk needs `roles.edit`, as every other desk change does; on the HR desk's posting page it is limited to the places the desk handles. The seat gate ships switched off: until the owner turns on `recruitmentSeatGate`, offers are issued exactly as before, with a note when one goes beyond the seats.

| Check | Result |
|---|---|
| `src/lib/recruitment/seat-guard.test.ts` | 53 tests pass, against a fake database that answers the real statements by their SQL text and keeps the driver's rules: a second `FOR UPDATE` on the role waits until the first transaction ends; a statement that fails inside a transaction is remembered even when the code catches it, and rolls the whole transaction back when it ends; drizzle's nested `tx.transaction()` is a savepoint with a scope of its own; after a failure Postgres refuses every statement until the rollback. Two tests prove the fake keeps those rules. What an offer row means for a seat (a sent letter before its expiry and a signed one hold a seat; a draft, an expired, withdrawn or declined one, and a row stored as expired do not). Which writes take a seat: a new letter, a draft sent, a lapsed letter given a new date, a withdrawn or declined letter sent again; not a draft saved, a live letter corrected, or a signed letter reissued for somebody still in post. A signed letter reissued for somebody who joined and left early is counted as a new offer, and so is one whose seat read fails or whose HR register cannot be read (leaving early cannot then be ruled out). The decision: 8 seats with 3 joined and 5 live offers leaves none free and offers the waitlist; released seats; an early leaver gives the seat back, and a new letter to them holds one again; this application's own letter is never counted against it, while the role's printed counts include it; a joined application holds its seat. The lock: the role is locked first; the last seat is refused and the write never runs; three people offering the last seat at once write exactly one letter; the HR register and the requisitions are read in savepoints (`s0`, `s1`), so a missing table rolls back to the savepoint and the letter commits, while any other failure refuses with the part that failed named; a deleted or unreadable role refuses; a second letter for the same application is refused; a failure of the write itself reaches the handler. The switch is read strictly: when it cannot be read the gate is enforced, the refusal says so, and the audit records "switch unread, enforced" (or "not asked" for a write that takes no seat). The sentences: the gate-off note names a vacancy that is not open, a role with no approved seats, or seats exceeded, and says when the count was incomplete, the seats unreadable or the role gone instead of stating a number as fact; the waitlist is offered beside a refusal only when every seat is held on an exact count, the application is open, the table exists and the candidate is not already waiting. |
| `src/lib/hr/offer-actions-seats.test.ts` | 43 tests pass, against the recording database the offer handler's own tests use. Gate on and no seat: nothing written, no account made, nobody told, no audit row, no waitlist change, and the refusal says whether the waitlist is open to them. A new letter: written first, the account made after it and linked by a second write; a failed link is said. A draft sent is refused under the lock with no account touched. A withdrawn, a declined, and a signed-then-withdrawn letter sent again: counted as new offers, the withdrawal or decline cleared from the row and kept in `content.revivals`, an old signature kept in `content.signedHistory`; a withdrawal date left on a letter by an older correction is cleared too, and said. A letter sent with an expiry date that is not a date, or that has already passed, is refused (today is allowed; a draft may keep any date). A letter changed by somebody else between the page and the save is refused, with the gate on and off. When the application cannot be moved to the offer stage after the letter is written, the page says so and the waitlist place is still closed. The waitlist actions: refused for a closed, withdrawn or hired application, with a seat free, on a count that is not exact, for a vacancy that is not open, without a role, for somebody holding a seat by the count, and when the seats are unreadable; a signed letter whose holder left early does not block it. The candidate is told on their thread only when they have a portal account to read it; otherwise the page says nobody can read the note. Taken off with a reason, closing the place the page showed and no newer one; no vacancy event is written. |
| `src/lib/hr/offer-seat-flow.test.ts` | 21 tests pass. The real offer handler (and the HR desk's door in front of it), the real seat engine and the real waitlist module together, over the same driver-faithful fake. A withdrawn letter sent again with no seat free is refused by the real count; with a seat free it commits under the lock, and afterwards the seat engine, the candidate page's refusal and the next candidate's count all read it as live. A lapsed candidate put on the waitlist, then given a seat that came back by a revived letter, has their place closed as offered. A draft sent while the last seat goes to somebody else between the precheck and the lock is refused under the lock, rolled back, and makes no account. No HR register table: the letter commits through the savepoint. An HR register that fails for another reason refuses, offers no waitlist, and the waitlist itself refuses that count. Extending with every seat held is refused; a paused vacancy's gate-off note names the pause; a left-early reissue is refused. After the checks: an unread switch refuses and then, with a seat free, writes under the lock with "switch unread, enforced" audited; a signed reissue with the HR register failing is refused with the gate on and noted with it off; a letter changed between the read and the write is rolled back under the lock, keeps the waiting place and tells nobody; a left-early signed holder can be waitlisted while a live-letter holder cannot; a removal sent from a stale page does not close the candidate's newer place. |
| `src/lib/recruitment/waitlist.test.ts` | 28 tests pass. One table with a partial unique index on what is waiting and no foreign key; the hand-run script names every column; both reverse scripts run nothing as pasted; the setup module is registered. The read is two statements: every place still waiting (up to 500, with a note when cut) and the newest 20 closed places with their total, so a long history never pushes waiting people out. A viewer with no usable id or email is treated as the owner; addresses are compared trimmed. The order counts open applications only; a place whose application has closed is shown apart. India calendar dates. The vacancy desk views for the console and for the HR desk: places it does not handle are counted, never described; a desk that sees only part of the order numbers nothing, counts only open hidden places, and labels its closed list as taken from the role's newest 20. The offer page panel prints the role's own counts, decides "holds a seat" from the count (so a signed letter whose holder left early does not block the waitlist), says when the switch could not be read and when the read was cut, and offers the waitlist only when every seat is held on an exact count, the application is open, the viewer may act and the candidate is neither waiting nor holding a seat. |
| `src/lib/recruitment/desk-post.test.ts` | 18 tests pass, the earlier desk and posting tests among them. The vacancy desk refuses `waitlist-remove` without `roles.edit`; on the HR desk, a place it does not handle is refused even in a hand-built POST; a removal names the place it closes, closes it with the reason and its audit row (carrying the place's id) and writes no vacancy event; a place no longer waiting, or a refusal by the store, records nothing. Both pages pass the viewer, their scope and the place's id. |
| `src/lib/offer-sign-refusal.test.ts` | 19 tests pass. One rule for how a letter ended (`src/lib/offer-end-state.ts`): the stored status first, the dates only under a status that names no ending, an empty or invalid date never a stamp; the seat count, the admin clock and signing agree on mixed rows. The candidate's page refuses on the server to sign a withdrawn, declined, already signed, unissued, stored-expired or lapsed letter (by the India calendar day; the expiry day itself is signable; a status written as `Sent` or `pending` is not signable), before reading the form, and refuses a form opened on an older version of the letter. A committed signature is never reported as not recorded when the thread note after it fails. A decline is refused the same way, never closes a hired application, and is written only over a sent letter; a decline that matched no row is said, never as "Failed to record decline". The page shows the forms exactly when the POST would take them, and counts the expiry day as open until the end of that India day. |
| `src/lib/hr/offer-actions.test.ts`, `offer-desk.test.ts`, `offer-desk-rule.test.ts`, `vacancy-register.test.ts` | 81 tests pass: a new letter is written before its account; the desk posts exactly the console's fields and never extends an offer; a withdrawal is refused when the letter changed since the page showed it, when it matched no row, and for a letter that is a draft or already ended (an expired letter can still be withdrawn); the offer form names each state ("Draft - not sent", "Revoked", "Signed by candidate", "Expired - no longer signable"); the register readers say when a table is missing rather than failing. |
| `src/lib/feature-flags-catalog.test.ts` | 6 tests pass: every switch on `/admin/feature-flags` is read outside the catalogue; both recruitment switches default to off; `featureSwitchState()` reads override, then environment, then default, gives "unknown" (not off) when the overrides cannot be read and logs why, reads a missing table as no overrides, and answers off for an unknown key without reading anything. |
| Offer clock (shim suite) | 41 checks pass: the stored expired state and its sentence, civil days and calendar-date checks, and the refusals above. |
| Mutations | 118 changes to the code, each run against its test files, plus a comment-only control. 117 fail the tests and the control passes. The one that passes is equivalent: removing the "seats unread" test from the left-early reissue rule changes nothing, because every unread seat result also marks the HR register unread, which the remaining test already counts. The first 73 cover the seat engine, the seat count and the register, the handler, the waitlist and both desks, and signing, as before. The 45 added with the checks below cover the ending rule (4), the clock and signing refusals (6), the candidate page's decline and stale-form guards (4), the seat engine's reissue rule, hint, notes and audit (9), the strict switch read (2), the handler's guarded writes, dates and notes (11), the waitlist's place ids, trimming, hidden counts and partial numbering (6) and the panel (3). Files restored byte for byte (hashes compared). |
| Independent review | 26 findings; 25 confirmed and fixed, 1 refuted (that the handover overstated the change: it says the gate ships off). Among them: a failed read under the lock rolled back every seat-taking offer, because postgres-js remembers a caught failure, so the reads now run in savepoints; the account was made before the locked write; a left-early joiner's letter was never counted; seats could be taken outside the lock by correcting a withdrawn letter or extending an offer; the panel left the candidate's own seat out of the role's counts; a revival never closed the waitlist place; the waitlist accepted closed applications, read its oldest 200 rows, wrote into the vacancy history and used UTC dates; the HR desk's posting page listed places it does not handle. |
| Adversarial check of the fixes | Three further checks (the lock and handler, the waitlist and desks, signing) found 30 more: 9, 10 and 11. All 30 are fixed; three leave a narrower known limit, recorded in `REMAINING_WORK.md`. The fixes: one rule for how a letter ended, read by the seat count, the admin clock, signing and the candidate page (a signed-then-withdrawn letter no longer reads as signed anywhere, an old withdrawal date no longer beats a later signature); the switch read strictly, an unread switch enforced; a signed reissue counted when the HR register cannot be read; a letter refused if its expiry is not a date or has passed; the candidate page closing at the end of the India expiry day, not at 05:30; a committed signature never reported as failed; the decline refused as signing is, never closing a hired application, written only over a sent letter; a stale form refused by the letter's version; withdrawals and corrections guarded on what the page showed and refused when they match no row; the waitlist note claimed only when the candidate can read it; hidden places counted only when open, closed counts labelled, a partial desk numbering nothing; a removal naming the place it closes; addresses trimmed; the newest letter read; the hint, the gate-off note and the audit field made accurate. Left as known limits: two simultaneous draft saves can write two letters; the public letter check still compares the expiry in UTC; a correction in the same instant as a signature can still be overwritten. |
| Astro check | 79 errors in the same 13 files as on `main`, none in the pages or the component this change touches. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 343 files and 7,514 tests pass. |
| Shim suites | 80 of 81 suites pass, 2,799 assertions. The one that fails, `src/lib/vod.test.ts` (3 checks), fails the same way in every earlier run on this machine, including the runs for #81 and #82 before they merged; this change does not touch it. |
| Wiring, mail checks, build | Every link, form action and fetch resolves to a route that answers it; the mail lint is clean over 395 files; `astro build` completes. |
| Not verified | Postgres itself: there is no database on this machine and none may be connected to, so the row lock, the savepoints and the partial-index `ON CONFLICT` were exercised against a fake built to the driver's source, not against a server. During the review a reviewer also ran the real driver against an in-process imitation of the Postgres wire protocol on 127.0.0.1 (no database, no settings file); that scratch test is not committed. A live offer with the gate on: the gate ships off, and the waitlist table does not exist until the owner presses Create module tables. |

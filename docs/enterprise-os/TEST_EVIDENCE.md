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

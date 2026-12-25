# Permission matrix

## Where permissions are decided

| Layer | Where | What it decides |
|---|---|---|
| Admin pages | `src/middleware.ts` | `/admin/*` needs an admin-capable role, then a VIEW of the section mapped to the path by longest prefix. A role without the console is sent to its own workspace: the three AquinTutor scopes to their panels, `hr_staff` to `/portal` (`adminBounceFor()` in `src/lib/workforce/landing.ts`). |
| HR desk | `requireHrDesk()` in `src/lib/workforce/hr-desk.ts` | `/portal/hr/*` needs `employee.manage` in the compiled matrix, and refuses an internship record, a closed record, an ambiguous record or a lookup that did not answer. |
| HR workbench | `requireHrWorkbench()` in `src/lib/workforce/hr-workbench-gate.ts`, deciding with `decideWorkbench()` in `src/lib/workforce/position-access.ts` | `/portal/employee/workbench` opens for an open employee record in People & Talent (by the role it was hired into, or by its own department) once onboarding is complete, and for an `employee.manage` holder whose record is not an internship. Worked out on every request from the record as it stands; nothing is stored, so a closed record or an onboarding moved back closes it on the next page load. |
| Section checks | `canAccessSection()` in `src/lib/auth/permissions.ts` | View, edit or delete on a section; built-in roles and custom roles. |
| Named permissions | `can()` and the registry's `hasPermission()` | A specific capability such as `mail.manage`. |
| Admin APIs | each route under `src/pages/api/admin/` | Middleware does not cover these; every route checks for itself. |
| Page writes | the page's own frontmatter | A POST that changes data asks for edit on its section, or the named permission its API asks for (`holdsNamedPermission()` in `src/lib/auth/page-permission.ts`). |

The role by permission table itself is rendered from the code at `/admin/access-preview`, so it is not
copied here.

## Gates on the surfaces added in this series

| Surface | Gate | Why that gate |
|---|---|---|
| `/admin/hr/operating-model` | Sign-in, then view of `hr` | Reads only the catalogue in the repository; no person, no write. |
| `/admin/hr/operating-tools` | Sign-in, then view of `hr` | Computes on what is typed and stores nothing, so there is no write to guard. Forms POST to keep typed figures out of URLs and logs. |
| `/admin/recruitment/seats/[id]` | Sign-in, then `applications.view` to see; `roles.edit` for every write, both through `can()` | The recruitment desk for one vacancy. Records confirmations and changes the vacancy; each change commits with its event in one transaction, and a stale page is refused. No candidate is shown. |
| `/admin/roles/[id]` status control | `roles.edit` (unchanged) | A status that stops recruiting (PAUSED, CLOSED, ARCHIVED) now needs a reason, written to the audit entry and the vacancy history. With the site switch `recruitmentPublicationGate` on, Publish is refused for a role that does not pass the gate. |
| `/portal/hr`, `/portal/hr/work`, `/portal/hr/people`, `/portal/hr/people/[id]`, `/portal/hr/today`, `/portal/hr/ending` | `requireHrDesk()` | The HR desk for people who work in HR, without the admin console. Reads work facts only, never pay, identity numbers, bank details, leave reasons, the punch log or wellness data. Opening a record writes an audit row (`hr_desk.record_view`). |
| `/portal/hr/people/[id]`, Mark onboarding complete | `requireHrDesk()`, a desk user with an employee record of their own, then the write itself: `setOnboardingStatus(..., { from: 'verified', requireOpen: true, notSelf: true })` lands only while the record still says Checked, only on an open record and only on somebody else's record | The one write on the desk. Offered only once HR has checked the joining details in the admin console (the desk never shows bank or identity details); Checked goes back to Submitted by itself if the person later changes a checked detail: on the joining form, on `/portal/employee/profile` (bank and tax saves) or on `/admin/profile` (`src/lib/hr/onboarding-recheck.ts`); an unchanged save leaves it Checked, and Complete is never reopened. Refused on your own record and for an account with no employee record. Tries to tell the person and writes `hr.onboarding_status` with the starting state, the page, what opened and whether they were told; the page says plainly when either the notification or the audit row could not be written. |
| `/admin/hr/employees/[id]`, the Onboarding card | Edit on the `employees` section (the page's own write gate) AND `employee.manage` (the gate of `/admin/hr/reconciliation`), then the write itself: `setOnboardingStatus(..., { from: <the state the page showed>, requireOpen: for Checked and Complete, notSelf: true })` | `/admin/hr/reconciliation` was the only screen that moved onboarding on from Submitted, and its list stops at fifty people, earliest joining date first, so a recent joiner could be unreachable. Nobody can do here what they could not already do there: the gate is the intersection of two existing gates, and the write is guarded more closely than the list's (a page left open, a closed record and your own record are refused). Complete is final; no control is offered once it is reached. Same notification and audit row (`hr.onboarding_status`, surface `/admin/hr/employees`) as the list. |
| `/portal/hr/work` | `requireHrDesk()` | The people team's paperwork on one page, read only: onboarding waiting on the team (Checked ones are finished on the person's record; Submitted ones are checked in the admin console), internships and fixed terms ending in 30 days or held (each links to its completion review), and assigning work (`/portal/tasks`, where `employee.manage` already reaches the whole organisation). Links to job postings for a reader who holds `roles.edit`, and to offer letters for a reader who holds `offers.edit`. It gives nobody a permission they did not already hold. |
| `/portal/employee/workbench` | `requireHrWorkbench()` | The specialisation's duty card and the 27 HR and recruitment calculators. Computes on what is typed and stores nothing, reads no other person, so an internship may open it. |
| `/api/search` (the command palette, Ctrl+K) | `canOpenAdmin()`, then each kind of record only for a holder of the section of the admin page that lists it (users: `users`; applications: `applications`; courses: `training`; institutions: `hei_institutions`), read with `getViewableSectionKeys()`; pages from the sidebar catalogue filtered by `navForSectionKeys()` | Until 2026-12-25 it asked only whether somebody was signed in, so an applicant could read other people's names, email addresses, roles and application numbers. Approved by the owner on 2026-12-25 as a tightening: applicants and any account without the console now get 403; console accounts lose only results from pages their own sidebar does not list. A failed door or permission read answers 503 or a result marked partial, never a wider answer. Never cached (`private, no-store`). |
| `/api/admin/search` (the search box above every admin page) | `canOpenAdmin()` (unchanged), then each of its fifteen sources only for a holder of the section its results link to | It searched every source for anyone who could open the console, so a marketing or editor account was shown applicants, employees and payment orders. Approved with the palette on 2026-12-25. super_admin sees what it saw before; every other console role searches the sources its own sidebar lists. An unreadable permission set searches nothing and says so. |
| `/portal/manager/completion/[employeeId]` | The person's reporting lead (org graph) or `employee.manage`, and never the person themselves: `completionReviewAccess()` in `src/lib/workforce/completion-queue.ts` | The completion review: approve or hold, the recommendation letter (a verifiable credential signed in the reviewer's name) and, at the end date, the certificate when every criterion passes. Refused on the viewer's own record (it used to admit an `employee.manage` holder to their own). A viewer whose own record cannot be confirmed (a failed or ambiguous lookup, or a closed record of their own) may read it but not decide it. Approved by the owner on 2026-12-25 as a tightening. |
| `/admin/hr/completions`, every per-person action | `hr` edit and `employee.manage` (unchanged), then `completionTargetOwnership()` in `src/lib/workforce/completion-self.ts`: refused on the actor's own record (it carries their account, or no account and their sign-in address) and when that cannot be told | Setting an end date, asking the lead, issuing, holding, reopening and closing one record. It used to allow all of them on the actor's own record. The engine run and closing every concluded record at once are not per-person and are unchanged. Approved with the review page on 2026-12-25. |
| `/portal/hr/postings`, `/portal/hr/postings/[id]`, `/portal/hr/postings/new` | `requireHrDesk()` and `roles.edit` through `can()`, both on every request; the handler asks `roles.edit` again | Job postings for people who work in HR, without the admin console. The list shows every role and what it is doing on the careers site today. A posting's page is the same desk as `/admin/recruitment/seats/[id]` (both run `src/lib/recruitment/desk-post.ts`): confirmations with the person's name, and publish, pause, resume, close, reopen, hold, seats and cohorts, each with its logged reason and the publication gate. A new posting is saved closed and marked DRAFT; the only way onto the site is Publish on its desk. No candidate is shown. Added with `roles.edit` for `hr_staff` on 2026-12-25 (owner's decision): holders of `hr_staff` gain these pages; nobody else's access changes, since `super_admin` and `hr` already hold `roles.edit` and also reach the desk. |
| `/portal/hr/offers`, `/portal/hr/offers/[id]` | `requireHrDesk()` and `offers.edit` through `can()`, both on every request; then `deskCaseRefusal()` (the application is at the offer stage and is not the viewer's own) before the candidate is read further; a POST goes through `runDeskOfferAction()`, which asks all of it again and refuses extending an offer and any address but the candidate's own before the handler runs | Offer letters for people who work in HR, without the admin console. The list shows only applications whose status is `offer`: name, role, department and where the letter stands, nothing else. A candidate's page is the same handler as the console's offer page (`src/lib/hr/offer-actions.ts`): write and send the letter, save a draft, update a sent one with a note, reissue a signed one, email the link, withdraw with a reason. The viewer's own application is listed without a link and refused if opened. Added with `offers.edit` for `hr_staff` on 2026-12-26 (owner's decision). |
| `/portal/offer/[token]`, read by the HR desk | The candidate (owner) as before; staff with the console's `offers` section as before; and now `deskMayReadOffer()`: the desk opens for them, `offers.edit`, the application at the offer stage, not their own | Read only, as for any staff viewer: the sign and decline forms are not shown and the page's POST runs for the owner alone. Lets the desk read the letter it writes, a draft included, so nothing is issued unseen. |
| `/admin/applications/[id]/offer-letter` | Unchanged: the console's door, and `offers.edit` for every action | Its handler moved to `src/lib/hr/offer-actions.ts` so the desk runs the same code. Two behaviour changes for everybody: each finished action now writes an audit row (`offer.extended`, `offer.letter.issued`, `offer.letter.draft_saved`, `offer.letter.withdrawn`, with the surface it came from), and a hand-built POST can no longer save a sent or signed letter back to a draft. |
| `/admin/roles/[id]`, What the person hired into this role gets | The page's existing gate, unchanged (a read-only card) | The permission preview the directive asks for in section 8: what the platform opens for the eventual holder of the position, and when, and what the position never opens. Grants nothing. |

## The `hr_staff` role

HR staff who work from the portal. It holds `employee.manage`, `leave.approve`, since the owner's
decision of 2026-12-25 `roles.edit`, and since the owner's decision of 2026-12-26 `offers.edit`, and nothing
else: no `admin.access`, no money, no payroll, no applicant pool, no register of issued offers
(`offers.view`), no console section. Leave is decided on `/portal/approvals` through
`decideLeave()`, which checks `leave.approve` again at the write. Job postings are written and run on
`/portal/hr/postings`. `roles.edit` opens nothing else for this role: every other page that asks for it is
in the admin console, which the role never reaches, and no `/api` route asks for it (a test lists them).
Offer letters are written and sent on `/portal/hr/offers`, for candidates at the offer stage only and never
the person's own. `offers.edit` likewise opens nothing else: the console pages that ask for it are out of
reach, the console's `offers` section is decided by section, where this role has none, and no `/api` route
asks for it (a test lists them). The role
exists in the database once the owner presses **Create module tables** at `/admin/setup` (module
`hr-staff-role`, which reads `pg_enum` afterwards and fails the row if the label is not there) or pastes
`db/hr-staff-role.sql` into the SQL editor. It is then given to a person on `/admin/users`, which is an
audited role change. Adding the label changes nobody's access.

**Given automatically at onboarding** (owner's decision of 2026-12-26). When onboarding is marked
Complete for a record that is open, in People & Talent and not an internship, the linked account moves
from `applicant` to `hr_staff` (`src/lib/workforce/desk-role-grant.ts`; the rule is
`src/lib/workforce/desk-role-rule.ts`). Only `applicant` is ever moved: an account with any other role keeps
it. It is never given by the person it is for, never re-given after somebody took it back by hand, and
the role and its grant row are written in one statement (`hr_desk_role_grants`, module `hr-desk-grants`),
so a database without the table or the label changes nothing. Every grant is audited as `user.role_change`.

**Taken back** when that record closes (relieved, deactivated, separation completed, engagement
completed, application withdrawn or rejected), leaves People & Talent, or becomes an internship: the
paths that do those things recheck the grant after their own write, and the daily engagement-completion
run checks every open grant. The account goes back to `applicant` only while it still reads `hr_staff`
and no other open record carries the desk. A role given by hand has no grant row and is never removed.

**The person's own portal stays theirs.** Pages that show only the signed-in person's own data redirected
every role but `applicant` to `/admin`, which sends `hr_staff` back to `/portal`. They now ask
`isPortalPerson()` (`src/lib/auth/portal-person.ts`: `applicant` and the roles `/admin` sends to the
portal): their application, profile edit, requests, fee-waiver and Visvambhara threads, study abroad,
Visvambhara, waivers and wallet, the apply steps and recruitment-link forms, and the four endpoints behind
them. Course audience and pricing treat `hr_staff` as they treat every other hired person.

**Not given by not being an applicant.** Three checks admitted every role except `applicant` and so let
`hr_staff` in by accident: scheduling an interview (`/api/interviews/schedule`, which reads the
candidate's name and email), posting a course announcement (`/api/discuss/thread`) and the ID-card face
check button (its endpoint already refused). All three now refuse `hr_staff`; the ten older roles keep
what they had.

## What a position opens, and when

The trigger is onboarding marked complete, the step the people team already takes for every joiner on
`/admin/hr/reconciliation` or on the HR desk. Nobody assigns anything by hand, and nothing is stored: the
decision is made again on every request, from the record.

| Position | Before onboarding is complete | After |
|---|---|---|
| Any hire | Their own workspace at `/portal/employee` from the moment the hire creates the record (unchanged). | Unchanged. |
| People & Talent: a record whose own department is `people`, or a record with no readable department that was hired through one of the HR specialisation listings | The workspace shows an HR workbench card that says onboarding is not finished, what is outstanding and who finishes it. | `/portal/employee/workbench` opens: their specialisation's duty card and calculators first, all 27 on request. Closes when the record closes, and closes if the record moves to another department. |
| HR staff who hold `employee.manage` and are not interns | The workbench, its workspace card and its quick action are open (unchanged by onboarding). | Unchanged. |

Which listing counts as an HR specialisation is the mapping in `src/lib/recruitment/internship-terms.ts`
(`HR_SPECIALISATION_LISTINGS`): 15 of the 17 today. R13 and R14 have no listing until the listings change
adds them. The record's own department decides first, so somebody hired through an HR listing and later
moved out of People & Talent no longer gets the workbench.

What the workbench does not open, for anyone: the admin console, live employee or applicant records,
pay, bank or identity details. The HR desk (`hr_staff`) is a separate grant: given automatically at
onboarding to People & Talent records that are not internships (see the `hr_staff` section), and by the
owner on `/admin/users` to anybody else.

Access change, as the three-layer rule asks: **current** behaviour is that a person hired into HR gets
only their own workspace; **proposed** behaviour is that, once onboarding is complete, they also get the
workbench, which reads and stores no record; **affected** are people with an open record in People &
Talent, and `employee.manage` holders who are not interns (`hr`, `super_admin`, `hr_staff`), who also see
the workbench card and quick action on their workspace; **business impact**: HR hires can practise the procedures they are hired for from day one without
anybody assigning a role, and no confidential record becomes reachable.

Every new surface that writes will ask for edit (or a named permission) on the write itself, and will
record an audit row before reporting success.

### Access change: the HR desk role at onboarding (2026-12-26)

**Current:** a People & Talent hire keeps `applicant` after onboarding and reaches the HR desk only if the
owner gives `hr_staff` by hand. `hr_staff` accounts lose their own application, requests, wallet and the
apply steps (each redirected them to `/admin` and back), and can schedule interviews and post course
announcements. **Proposed (built):** onboarding Complete on an open, non-intern People & Talent record
moves `applicant` to `hr_staff` and records it; the grant ends with the record; `hr_staff` keeps the
person's own portal pages and loses interview scheduling and announcements. **Affected:** People & Talent
hires who are not interns, from their next completed onboarding (nobody is moved retroactively), and any
account already holding `hr_staff` by hand. **Business impact:** the people team gets the HR desk without
the owner assigning roles one by one; nobody gains applicant data or the console. Side effects of holding
`hr_staff` rather than `applicant`: a second sign-in step at every password sign-in (the existing staff
posture for anyone with a face on file), the header and footer link to the portal, and the account is
listed among internal accounts on admin pickers (users list, interview panel, mail group "add all").

### Access change: offer letters on the HR desk (2026-12-26)

**Current:** offer letters are written, sent, corrected and withdrawn only in the admin console, by
`super_admin` and `hr` (who hold `offers.edit`); `hr_staff` cannot see a candidate's offer, their address or
the pay line. Issuing, saving a draft, extending and withdrawing an offer wrote no audit row (only an edit
to a sent letter and the email were recorded), and a hand-built POST could save a sent letter back to a
draft. **Proposed (built):** `hr_staff` holds `offers.edit`, and the HR desk at `/portal/hr/offers` lists
the applications whose status is `offer`; for each, the desk writes, sends, corrects, reissues, emails and
withdraws the letter through the console's own handler, and can read the letter at its link. The desk
refuses the viewer's own application, extending an offer (that and every earlier stage stay in the
console), and any address but the candidate's own, so a letter and the account it creates cannot be
pointed at somebody else. Every finished offer action, from either surface, writes an audit row naming
the surface, and a sent letter is never saved back to a draft. **Affected:** holders of `hr_staff`, which
since 2026-12-26 includes People & Talent hires who are not interns once their onboarding completes;
candidates at the offer stage, whose name, address, phone, city, role, terms and pay line become visible to
those holders; `super_admin` and `hr`, only through the new audit rows and the draft refusal. **Business
impact:** the people team issues offers without the owner or an `hr` admin doing it in the console, and
each letter is recorded with who issued it and from where. Points to know: the letter is signed by the
person issuing it unless they write somebody else in (their name and the designation on their own
employee record); a candidate account the letter creates is made the same way from either surface, but
its temporary password is shown only in the console, as before, and never on the desk (the candidate sets
it with "Forgot password", which the covering message tells them to do); and a desk user sees the pay line
the candidate will be offered.


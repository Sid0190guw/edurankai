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
   statements compared with the desks' on an in-memory Postgres). Next, in its own pull request, the
   re-application that is merged into an old closed one (found in the C2b-3 review; see "Known limits");
   then C3: acknowledgements and pay sources.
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

## Waiting on the owner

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
- Pre-existing, found in this pull request's review and not changed here: when an application is made
  from a fee-exempt intent, `materialiseFromIntent()` in `src/lib/fee-waiver.ts` first looks for an
  application by the same person for the same role, with no regard to its status, and returns the
  oldest; the paid path in `src/lib/payment-effects.ts` does the same. A candidate who applies again
  after a rejection or a withdrawal, once the six-month cooling period has passed, is therefore sent to
  the old closed application, and the new one is never stored, although the database's own index
  (`applications_one_live_per_user_role`, `db/reapply-and-dedup.sql`) allows it. Every application
  through /apply takes the fee-exempt path today. It is the next pull request.

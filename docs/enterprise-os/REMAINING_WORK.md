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
   reasons on the role editor's stopping statuses. Next, C2: offers reserve seats under a row lock, the
   waitlist, automatic filled and reopen, seat counts on careers pages, and one distribution decision
   read by JobPosting markup, the jobs feed and the sitemap. Then C3: acknowledgements and pay sources.
   Proof: concurrency test for offers, live check of a closed role leaving every surface.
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
   form versioning (XX-29). Calls of two to five people are done (this pull request). A forwarding server
   for larger calls (XX-2) and transcription (XX-3) wait on the owner.
   [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) has each line and its proof.

## Waiting on the owner

- Whether unpaid internships are lawful and correctly classified in each place they are offered (the
  pay rule itself is unchanged).
- The internship week: the specification's exactly 40 hours including training, or the current 36
  hours (six days of six hours, set on 2026-12-04).
- A closing date that passes: today the careers gate closes the role; the specification says time never
  closes hiring. `/admin/recruitment/seats` lists the roles where the two disagree.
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
- A selective forwarding server for calls above five people, and a transcription engine: each costs money
  to run, so each waits on the owner (Directive XX, AD-4).
- Optional: a relay for participants on networks that block direct calls (many offices, some campus and
  hotel Wi-Fi). Without one they appear in the room but get no picture or sound, and their tile says
  "No connection". To add one, run a relay server of your own or use a hosted one, then set on Vercel
  (Production): `MEET_TURN_URLS` (for example `turn:relay.example.org:3478 turns:relay.example.org:5349`)
  and `MEET_TURN_SECRET` (the relay's shared secret), or `MEET_TURN_USERNAME` and `MEET_TURN_CREDENTIAL`
  if the provider issues fixed ones. Redeploy after setting them.

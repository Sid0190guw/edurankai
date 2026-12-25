# Remaining work

In the order it will be done. Each item names what proves it finished.

0. **HR desk in the portal.** Done in this pull request: `/portal/hr` and its four pages, the `hr_staff`
   role, the workspace door and the nav entry. Next on the desk, each with its own write check and audit
   row: attendance corrections on behalf of a person, onboarding and document steps, and record changes
   routed as requests. Money (withdrawal approval) and payroll stay off the desk until the owner decides.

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
- Running `db/hr-staff-role.sql`, then choosing who gets the HR staff role. Moving somebody from `hr` to
  `hr_staff` removes their admin console.
- Whether HR interns should ever use the HR desk. Today the desk refuses an internship record, the same
  way the admin console does.

# Remaining work

In the order it will be done. Each item names what proves it finished.

1. **Recruitment B: engines and read-only surfaces.** Seat ledger and vacancy lifecycle, experience
   counting, internship terms, publication gate, pay package and incentive rules, availability,
   acknowledgements, competency matching, portfolio requests, coverage report. Proof: tests reproducing
   every figure in RECRUITMENT_CHECKLIST.md, and admin pages reading live roles.
2. **Recruitment C: stored state and wiring.** Seat and closure events, waitlist, acknowledgements and
   pay sources, each with a hand-run file, a setup entry and a reverse script; offers reserve seats under
   a row lock; careers pages, JobPosting markup, the jobs feed and the sitemap read one distribution
   decision. Proof: concurrency test for offers, live check of a closed role leaving every surface.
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
- What GIRIVON and Everything.support are, and which departments hire for them.
- Which of the two talent table families to build on.
- The held SAMARTH rewrite.
- Super-admin scope, payroll dual control, and where the signing key is kept.
- Pressing **Create module tables** at `/admin/setup`.

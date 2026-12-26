# Session handover

Last updated: 2026-12-26.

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
- Meetings for two to five people (this pull request, Directive XX-1 and XX-2): `public/meet-mesh.js`
  version 2 and the room page `/portal/meet/<code>`. One side of each pair offers; a page-load id and a
  generation number keep a reload or a rebuilt connection from being fed the old one's messages; a blip
  gets a grace period, a failure an ICE restart, then a fresh connection with back-off; tracks are
  swapped without renegotiating, so screen share, blur and a camera turned on later reach everyone. The
  room page joins without devices, keeps video elements across redraws, plays sound through its own
  elements, shows call state on each tile, and wires the device pickers. A relay is an optional connector
  (`src/lib/meet-ice.ts`, `/api/portal/meet/ice`). `scripts/meet-browser-check.mjs` runs it all in
  headless Chrome; it needs no database.

## How to resume

0. Read [MASTER_SPECIFICATION.md](MASTER_SPECIFICATION.md) first; it gives the reading order.
1. Read [RECRUITMENT_CHECKLIST.md](RECRUITMENT_CHECKLIST.md). Recruitment C2 is next: the lines still marked C.
2. Read [REMAINING_WORK.md](REMAINING_WORK.md) for the order after that.
3. Before building on a table, read its writer and its `db/` file; a table only `ensureOnce()` creates
   may not exist in production.

## Things that are easy to get wrong here

- No engine in this series decides anything about a person. Classifiers advise a human reviewer.
- Never invent an opening, a pay figure, a market source or an applicant.
- Every internship is unpaid except `llm-engineering-intern`, decided by `publicCompensation()`.
- Documents are links, not uploads; parsing happens in the browser.

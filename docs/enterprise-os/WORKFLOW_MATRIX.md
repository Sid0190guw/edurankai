# Workflow matrix

Each procedure from the operating books, the engine that implements it, where a person can use it, and
whether its results are stored. "Tools" is `/admin/hr/operating-tools`, which computes and stores nothing.

| Procedure | Source | Engine | Surface | Stored |
|---|---|---|---|---|
| Response time: waiting versus in-shift | Book 2 p. 4 | `time.ts` `responseTimes`, `checkTargets` | Tools | No |
| A task paused for urgent cover and resumed | Book 2 p. 17 | `time.ts` `reconcileReplan` | Tools | No |
| The planned 40-hour week | Book 1 p. 5 | `capacity.ts` `weekTotals` | Tools | No |
| Interview panel effort and composition | Book 2 p. 5 | `capacity.ts` `panelEffort`, `panelProblems` | Tools | No |
| Interview slots in the time available | Book 2 p. 19 | `capacity.ts` `planSlots` | Tools | No |
| Reviewer capacity, single and paired | Book 1 p. 45 | `capacity.ts` `reviewerCapacity`, `pairPanelCapacity` | Tools | No |
| Evidence-weighted seniority and disagreement | Book 2 pp. 6-7 | `assessment.ts` | Tools | No |
| Pay benchmark and compa-ratio | Book 2 p. 8 | `pay.ts` `checkAgainstBand`, `compaRatio` | Tools | No |
| Time pay to the paisa | Book 2 p. 9 | `pay.ts` `timePay` | Tools | No |
| Separate pay ledgers, no double award | Book 2 pp. 9-10 | `pay.ts` `applyLedger` | Tools | No |
| Preparation before a decision request | Book 2 pp. 23-25 | `accountability.ts` `checkPreparation` | Tools | No |
| Genuine blocker or avoidable failure | Book 2 pp. 23-25 | `accountability.ts` `classifyFailure` | Tools | No |
| Repeated missed deadlines in an approved window | Book 2 p. 25 | `accountability.ts` `deadlineEscalation` | Tools | No |
| Plan A, B and C | Book 2 p. 24 | `accountability.ts` `activePlan` | Tools | No |
| Funnel, cohorts and waiting times | Book 1 pp. 43-46 | `hiring-analytics.ts` | Tools | No |
| Access request for a duty's feature | HRMS directive | `catalogue.ts` `accessDiff` | `/admin/hr/operating-model` | No |
| A vacancy whose every approved seat has joined, marked filled | Recruitment specification V6, O6 (C2b-2) | `src/lib/recruitment/auto-status.ts` `decideAutoStatus`, `runAutoStatusSweep` | `/admin/recruitment/seats` (the preview, always on), both vacancy desks, a daily run once the owner switches it on | Yes: the vacancy's status, its history line and an audit row |
| A place on a role's waitlist for an application that arrives with every seat held | Recruitment specification V5 (C2b-3) | `src/lib/recruitment/apply-waitlist.ts` `placeAtApply`, over `public-seats.ts` `readListedSeats`, `publicSeats` | `/apply/step-6` and its confirmation page, once the owner switches `recruitmentPublicSeats` on; the preview on `/admin/recruitment/seats?show=public`, always on | Yes: the waitlist place (source `apply`), a message on the candidate's thread and an audit row |
| A hiring decided within its window, or closed automatically | Owner, 2026-12-26 (Directive XX, XX-H) | `src/lib/recruitment/hiring-deadline-rule.ts` `deadlineFor`, `decideClosing`; `hiring-deadlines.ts` `runHiringDeadlineSweep` | `/admin/recruitment/deadlines`, the application page, a daily run | Yes: settings, priorities, extra days, closures |

All engines are under `src/lib/hrms/`. Every worked figure in the books is asserted in
`src/lib/hrms/hrms.test.ts`, and every tool is exercised through its form in `workbench.test.ts`.

The vertical slice that stores records (R11 people operations and R08 HR analytics: My Day, Assign
work, Review, Handover) is in REMAINING_WORK.md.

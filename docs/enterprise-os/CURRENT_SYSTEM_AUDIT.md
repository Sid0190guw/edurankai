# Current system audit

## How it was done

Seven audits cover the directive's areas: an inventory, then parts I, II, III-a, III-b, IV and V-VI.
Each section was classified by verified behaviour, not by the presence of a file:

| Class | Meaning |
|---|---|
| EXISTS | Works end to end, checked in the code path and, where possible, on the deployed site. |
| PARTIAL | Some of the behaviour works; the gap is named. |
| MISSING | Nothing implements it. |
| DEFECTIVE | Something implements it and gets it wrong. |
| CONFLICT | Two parts of the system, or the directive and a standing rule, disagree. |
| OWNER | Only the owner can decide it. |

## Where the results are

The full audits name defects, some of which are still open, so they are kept outside this public
repository with the private implementation register. Defects are fixed in pull requests whose
descriptions state what was wrong in neutral terms once the fix is live.

Public summary: [`docs/audit-2026-12-04-market-readiness.md`](../audit-2026-12-04-market-readiness.md).

## Recruitment audit, December 2026

What the recruitment specification needs that the live system already has, and what it lacks, is
recorded line by line in [RECRUITMENT_CHECKLIST.md](RECRUITMENT_CHECKLIST.md). In short:

- Already present: one role register for every product, application stages with withdrawal, appeals,
  interviews, offer letters with expiry and withdrawal, onboarding, fee-free applications, one
  internship working week defined in one place, JobPosting markup and a sitemap that drop closed roles.
- In conflict: the specification asks for exactly 40 hours a week including training; the current
  internship week is 36 hours (six days of six hours, set on 2026-12-04). The owner decides which applies.
- Missing: seat counts (total, joined, reserved, available), a closure log, waitlists, publication
  confirmations, internship terms checks, experience counting, pay sources, versioned
  acknowledgements, and the adaptive application with two resumes.

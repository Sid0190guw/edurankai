# Enterprise operating system: trackers

Persistent records for the HRMS and recruitment work, so that a session that stops can be resumed
from the files instead of from memory. Update them in the same pull request as the work they describe.

| File | What it records |
|---|---|
| [MASTER_SPECIFICATION.md](MASTER_SPECIFICATION.md) | Read first: the directives, where each is kept, the rules every change follows and the reading order. |
| [MASTER_IMPLEMENTATION_STATUS.md](MASTER_IMPLEMENTATION_STATUS.md) | Each phase of the directive, its state and the evidence for it. Directive XX calls this file IMPLEMENTATION_STATUS.md. |
| [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) | Directive XX requirement by requirement: state, files and next action or blocker. |
| [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) | Decisions taken where the directives left room, why, and what would change them. |
| [20_MEET_CALENDAR_FORMS.md](20_MEET_CALENDAR_FORMS.md) | The text of Directive XX, with requirement ids added. |
| [RECRUITMENT_CHECKLIST.md](RECRUITMENT_CHECKLIST.md) | Every requirement of the recruitment specification, its state and its test. |
| [CURRENT_SYSTEM_AUDIT.md](CURRENT_SYSTEM_AUDIT.md) | How the audit was done and where its public summary is. |
| [ROLE_CAPABILITY_MATRIX.md](ROLE_CAPABILITY_MATRIX.md) | Where the role, skill, duty and feature catalogue lives and the rules it follows. |
| [WORKFLOW_MATRIX.md](WORKFLOW_MATRIX.md) | Each procedure, the engine that implements it, its surface and whether it is stored. |
| [PERMISSION_MATRIX.md](PERMISSION_MATRIX.md) | Where permissions are decided, and the gate on each new surface. |
| [DATABASE_READINESS.md](DATABASE_READINESS.md) | Tables the work needs, how each reaches production, and what is still to run. |
| [TEST_EVIDENCE.md](TEST_EVIDENCE.md) | The checks run for each pull request and their results. |
| [REMAINING_WORK.md](REMAINING_WORK.md) | What is left, in the order it will be done. |
| [SESSION_HANDOVER.md](SESSION_HANDOVER.md) | Where the last session stopped and how to resume. |

The detailed audit names defects, some still open, so it is kept outside this public repository.
Nothing here states a capability as done unless it has been checked on the deployed site or by a test
named in TEST_EVIDENCE.md.

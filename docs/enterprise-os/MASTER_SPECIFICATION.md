# Master specification

The index a new session reads first, so that nothing depends on memory.

## Reading order for every session (XX-40)

1. This file.
2. [MASTER_IMPLEMENTATION_STATUS.md](MASTER_IMPLEMENTATION_STATUS.md), which is the directive's
   IMPLEMENTATION_STATUS.md.
3. [SESSION_HANDOVER.md](SESSION_HANDOVER.md): where the last session stopped and the exact next action.
4. [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) and the original directive for the work in
   hand.
5. [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) before changing anything those decisions cover.

Before a session ends: update the traceability, the decisions, the files changed, the test results, the
open defects, the deployment state and the next action.

## The directives

| Directive | Subject | Where the text is |
|---|---|---|
| I to XIX | The Enterprise Operating System: organisation, authorisation, workflow, HRMS, recruitment, compensation, accountability, integration, security and the rest | The owner's private directive folder, with the implementation register that traces them (it names open defects, so it is not in this public repository). Phase states: [MASTER_IMPLEMENTATION_STATUS.md](MASTER_IMPLEMENTATION_STATUS.md). |
| XX | Meet, Calendar, Forms, and completing everything before it | [20_MEET_CALENDAR_FORMS.md](20_MEET_CALENDAR_FORMS.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) |
| XXI | Workforce demand, intake from every source, HR-controlled onboarding, the visual assignment desk and team deployment | [21_APPLICANT_INTAKE_HR_ONBOARDING.md](21_APPLICANT_INTAKE_HR_ONBOARDING.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) |
| XXII | Professional credentials, leadership recommendations, the universal decision log and founder governance | [22_CREDENTIALS_LEADERSHIP_DECISION_INTELLIGENCE.md](22_CREDENTIALS_LEADERSHIP_DECISION_INTELLIGENCE.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md). The order XXI and XXII are built in: [BUILD_PLAN_XXI_XXII.md](BUILD_PLAN_XXI_XXII.md) |
| XXIII | The employee journey, an HR partner for every person, people care, leave, the organisational needs engine, development, recognition and a respectful exit | [23_EMPLOYEE_JOURNEY_AND_ORGANISATIONAL_NEEDS.md](23_EMPLOYEE_JOURNEY_AND_ORGANISATIONAL_NEEDS.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); its order is in the same build plan |
| XXIV | Documents turned into teams, positions, tasks and onboarding forms; onboarding on the forms platform; the visual workforce desk and the people without a lead or a task; task notices by push and mail; founder attention | [24_DOCUMENT_DRIVEN_ORGANISATIONAL_EXECUTION.md](24_DOCUMENT_DRIVEN_ORGANISATIONAL_EXECUTION.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); its order is in the same build plan |
| XXV | A professional profile for every person; the receiving leader's assessment and acceptance; team induction and first responsibilities; screens on which every person can finish their work | [25_PROFESSIONAL_DISCOVERY_AND_FUNCTIONAL_READINESS.md](25_PROFESSIONAL_DISCOVERY_AND_FUNCTIONAL_READINESS.md), traced in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); its order is in the same build plan |
| The personal mailbox specification (sent with XXIV and XXV) | Each person's EduRankAI mail and official notices in their personal mailbox too, under the EduRankAI name | [PERSONAL_MAILBOX_SPECIFICATION.md](PERSONAL_MAILBOX_SPECIFICATION.md), traced with XXIV and XXV |

All twenty-five are one system: one identity, one hierarchy, one authorisation layer, one task engine, one
notification system. Nothing is rebuilt beside something that exists.

## Rules every change follows

- Organisation, authorisation and workflow stay independent layers. A change to effective access stops for
  the owner's approval, reported with current and proposed behaviour, who is affected and the business
  impact (AD-1).
- Permissions are enforced on the server for every action, whatever a screen shows.
- No schema change on a request in production; tables come from **Create module tables** (AD-2).
- Nobody working on the code reads the production database. A task that needs production data hands the
  owner the query to run.
- Automated detection and scoring advise; a person decides. Automatic employment, pay, disciplinary or
  surveillance actions stay off until the owner approves them.
- Individual health data is never shown to an administrator; oversight is aggregate only.
- Documents are links. A document read to make a proposal is read in the browser and kept as its text, never
  as the file (AD-9), and nothing read from it acts by itself: a person confirms each item, and the writer that
  owns the item checks their authority.
- User-facing copy names no competitor or other real company, uses no emoji, and claims nothing that is
  not true (EduRankAI is the technology platform; accredited partners award credentials).
- Reported success is not the same as an observable result: a change is verified on the deployed site
  before it is called done.

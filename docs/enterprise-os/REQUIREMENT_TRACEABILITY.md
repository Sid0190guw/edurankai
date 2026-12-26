# Requirement traceability

Each requirement, where it stands, the files that carry it and the next action. States use the
directive's words: **Not implemented**, **Partially implemented**, **Implemented, not integrated**,
**Integrated, not tested**, **Tested, not deployed**, **Deployed, not production verified**,
**Operational**, **Blocked**.

Directives I to XIX are traced in the owner's private implementation register, because it names open
defects; their phase-level state is in [MASTER_IMPLEMENTATION_STATUS.md](MASTER_IMPLEMENTATION_STATUS.md).
Directive XX is traced here. Its text is [20_MEET_CALENDAR_FORMS.md](20_MEET_CALENDAR_FORMS.md).

First audit: 2026-12-26, from the repository only (no database was read).

## Directive XX

| Id | Requirement | State | What exists | Next action or blocker |
|---|---|---|---|---|
| XX-0 | Earlier directives audited and completed; persistent files | Partially implemented | This file, [MASTER_SPECIFICATION.md](MASTER_SPECIFICATION.md), [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md), [MASTER_IMPLEMENTATION_STATUS.md](MASTER_IMPLEMENTATION_STATUS.md) (the directive's IMPLEMENTATION_STATUS.md) and [SESSION_HANDOVER.md](SESSION_HANDOVER.md). | Kept current in every pull request. Earlier items still open are listed in [REMAINING_WORK.md](REMAINING_WORK.md). |
| Part A | Connect, Meet, Calendar and Forms as one system on the existing identity, permissions and notifications | Partially implemented | Each exists in some form (rows below), on the same sign-in, `can()` and notification code. | Join them in phases 5 to 9 of XX-39. |
| XX-1 | Conferencing features | Partially implemented | `/portal/meet` (scheduler and room), `src/lib/meet-schema.ts`, `src/lib/meet-access.ts`: rooms, waiting room flag, chat, polls, breakouts, hand raising, reactions. **Calls of two to five people** (2026-12-26): `public/meet-mesh.js` version 2 and the room page. Everybody joins, with or without a camera or microphone, and can turn either on later; a reload, a network blip or a failure reconnects by itself; screen share and background blur reach the others; microphone, camera, hand and screen state are shown on each tile; devices can be changed mid-call; videos no longer restart on every change; sound plays through its own element with a button where the browser holds it back; a tile says connecting, reconnecting or no connection. Verified in simulation and in a real browser ([TEST_EVIDENCE.md](TEST_EVIDENCE.md), "Meetings for two to five people"). | Above five people the mesh does not hold up: the room says so. Larger calls, webinars and server recording need XX-2's forwarding server. |
| XX-2 | Media infrastructure | Partially implemented | Signalling by HTTP polling over Postgres (`/api/portal/meet/[id]/signal`), now with a page-load id, a join cursor and generation numbers so a reload never feeds the wrong connection. Address discovery from `MEET_STUN_URLS` (a public server by default). **A relay is now an optional connector** (`src/lib/meet-ice.ts`, `/api/portal/meet/ice`): the owner points `MEET_TURN_URLS` and a shared secret (or a fixed username and credential) at a relay of their own or a hosted one; signed-in callers get short-lived credentials, signed-out callers none. Nothing is configured, bought or started by the code. | **A selective forwarding server** for calls above five people is still an owner decision with spending (AD-4, XX-36). A relay costs nothing until the owner configures one. |
| XX-3 | Recording and transcription | Partially implemented | A participant can record to their own device; nothing is uploaded, and `meet_recordings` has no writer. No transcription. | Stored recordings need storage and a consent notice. Transcription needs a speech-to-text engine: a self-hosted model (compute) or an optional provider connector (sovereignty constitution). Owner decision. |
| XX-4 | Meeting intelligence | Not implemented | | After XX-3. Drafts only: a person confirms each decision and action. |
| XX-5 | Meeting history and governance | Partially implemented | Rooms, participants and chat are stored. A governance centre exists for mail (`src/lib/mailgov/`). | Meeting records in the governance centre, with technical administration separate from reading content. |
| XX-6 | Meetings as formal responsibilities | Not implemented | The task engine exists (`src/lib/employee-tasks.ts`). | Meeting participation as tasks with separate durations. |
| XX-7 | Personalised calendar | Partially implemented | `src/lib/calendar-hub.ts` reads attendance, leave, roster, holidays, tasks, meetings and training into `/portal/employee/calendar`. The learner calendar has an ICS feed (`src/lib/calendar.ts`). | Interviews, approval deadlines and hiring deadlines (XX-H) as sources; week, month and agenda views; search. |
| XX-8 | Workforce availability engine | Not implemented | Its inputs exist: roster, leave, tasks and meetings. | One engine over the calendar-hub sources, never from presence or an empty calendar alone. |
| XX-9 | Who is doing what | Partially implemented | Scope of the people under a lead (`src/lib/workforce/people-under.ts`) and their task lists. | Capacity views by person, team, department and business. |
| XX-10 | Universal slot booking | Not implemented | Separate bookings for the founder, halls, tests and the forge. | One booking engine with reservation under a lock, reused by interviews. |
| XX-11 | Intelligent scheduling | Not implemented | A slot planner that computes and stores nothing (`src/lib/hrms/capacity.ts`, `/admin/hr/operating-tools`). | After XX-8 and XX-10. |
| XX-12 | Calendar interoperability | Partially implemented | ICS feed for learners. | ICS for staff and for invitations. Any external sync optional and permission-controlled. |
| XX-13, XX-14 | Panel selection and interviewer eligibility | Partially implemented | `interview_panel_assignments`, the panel effort and composition checks (tools), interview pages and scorecards (`/admin/interviews`). | Recommend interviewers by competency from the role catalogue, workload and conflicts. |
| XX-15 | Automated interview scheduling | Not implemented end to end | The steps exist separately. | After XX-10 and XX-13. |
| XX-16 | Interview participation as a task | Not implemented | | With XX-6. |
| XX-17 | Notifications with delivery records | Partially implemented | In-app, push and email. `sendEmail()` returns whether the mail server accepted a message; most callers do not store it. | An outbound queue and delivery records. The hiring clock stores each candidate email's outcome (XX-H). |
| XX-18 | Candidate experience | Partially implemented | Applicant portal `/portal/applications`: six-step tracker, thread, offer signing. | Slot choice, device test, scoped and expiring guest access. |
| XX-19 | Interview evaluation | Partially implemented | Scorecards at `/admin/interviews/[id]/scorecard`. | Independent submissions before the panel review. No decision by automated scoring alone. |
| XX-20 to XX-22 | Forms platform, builder and logic | Partially implemented | `/admin/forms`, public forms at `/f/[slug]`, `src/lib/forms/form-schema.ts` (22 field types, show-when conditions), forms linked to roles. | Drag and drop, calculated fields, multi-page, controlled data sources. |
| XX-23 | Form access and publication | Partially implemented | Public forms by link. | Department, role and invitation-only publication; single-use tokens. |
| XX-24, XX-25 | Forms as workflow triggers; forms on tasks | Partially implemented | A form submission can create an application (`/api/forms/submit`). | Other triggers through the workflow engine; forms attached to tasks. |
| XX-26 | Professional examinations | Partially implemented | The test engine, with proctoring that only advises. | Through the forms platform. |
| XX-27 to XX-29 | Templates, response management, versioning | Not implemented | | Versioning first: a submission keeps the exact form version it answered. |
| XX-30 | Integration with Connect | Partially implemented | Chat channels and threads (`chat_*` tables). Meetings are separate. | Start a call or schedule a meeting from a conversation. |
| XX-31 | Unified personal workspace | Partially implemented | The employee portal and the track portals. | My meetings, forms and bookings. |
| XX-32 | Governance centre | Partially implemented | Mail governance. | Meetings, calendar, bookings, interviews and forms. |
| XX-33 | Organisational accountability | Partially implemented | Advisory engines (phase 13). The hiring clock records who held each application it closed, for review and never as a sanction (XX-H). | Per responsibility as each lands. |
| XX-34 | Central security | Partially implemented | Server-side `can()` on every surface, the audit log. | Applied to each new surface. |
| XX-35 | APIs and SDKs | Partially implemented | `/developers`, the mail API. | OpenAPI and SDK methods for these services. |
| XX-36 | Infrastructure economics | Not implemented | | Budgets and quotas before any media server or transcription runs. |
| XX-37 | Responsive design | Partially implemented | The central design tokens (`era-tokens.css`). | Applied to each new surface. |
| XX-38 | End-to-end tests | Partially implemented | Unit and integration tests for every pull request ([TEST_EVIDENCE.md](TEST_EVIDENCE.md)). | Multi-user runs need a test environment with its own database. |
| XX-39 to XX-41 | Order, compaction protection, final report | Partially implemented | These files. | |
| XX-H | Hiring decision deadlines, closing automatically | Tested, not deployed | `src/lib/recruitment/hiring-deadline-rule.ts`, `src/lib/recruitment/hiring-deadlines.ts`, `/admin/recruitment/deadlines`, `/api/cron/hiring-deadlines` (daily, 09:30 IST), the deadline line on `/admin/applications/[id]`. | Owner: press Create module tables, confirm the windows, then switch the clock on. It closes nothing until then. |

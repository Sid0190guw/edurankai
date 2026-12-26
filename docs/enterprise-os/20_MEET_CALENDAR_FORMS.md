# Directive XX: Meet, Calendar, Forms (saved from the owner's message of 2026-12-26)

Saved as the owner asked, so that no session depends on memory for it. The text below is the owner's,
unchanged except that each numbered section's heading carries a requirement id (XX-0 to XX-41), which
[REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) uses. The owner's addition in the same
message, on hiring deadlines, is recorded at the end as XX-H.

---

# EDURANKAI ENTERPRISE OPERATING SYSTEM

## MASTER DIRECTIVE XX — UNIFIED CONFERENCING, INTELLIGENT SCHEDULING, PERSONALISED CALENDAR, UNIVERSAL FORMS AND COMPLETE PREVIOUS DIRECTIVE IMPLEMENTATION

### XX-0. MANDATORY COMPLETION OF ALL PREVIOUS DIRECTIVES

Before proceeding, recover, read and audit all nineteen preceding master directives, supplementary instructions and architectural decisions.

Do not assume that previous requirements have been implemented merely because they were discussed, documented or partially developed.

Inspect the actual repository, database, migrations, backend services, frontend interfaces, APIs, scheduled automation, security policies, integrations, tests and deployed applications.

For every previous requirement, determine whether it is:

- Not implemented.
- Partially implemented.
- Implemented but not integrated.
- Integrated but not tested.
- Tested but not deployed.
- Deployed but not production verified.
- Fully operational.
- Blocked or defective.

Complete all outstanding requirements in dependency-aware order.

Preserve existing working functionality and legitimate organisational data.

Do not abandon unfinished previous tasks to begin this directive.

Maintain the following persistent files:

docs/enterprise-os/MASTER_SPECIFICATION.md
docs/enterprise-os/REQUIREMENT_TRACEABILITY.md
docs/enterprise-os/IMPLEMENTATION_STATUS.md
docs/enterprise-os/ARCHITECTURAL_DECISIONS.md
docs/enterprise-os/SESSION_HANDOVER.md

Save this directive as:

docs/enterprise-os/20_MEET_CALENDAR_FORMS.md

Ensure context compaction, token limitations or new development sessions cannot cause requirements to be forgotten.

Do not merely acknowledge this prompt. Proceed with actual implementation, subject to required security, legal, financial and production approval gates.

# PART A — UNIFIED ORGANISATIONAL COLLABORATION ARCHITECTURE

Develop and integrate:

1. EduRankAI Connect — internal messaging and collaboration.
2. EduRankAI Meet — conferencing, interviews and meetings.
3. EduRankAI Calendar — personalised scheduling and workforce availability.
4. EduRankAI Forms — universal form creation, assessments and workflow automation.

These shall be interconnected services within the existing Enterprise Operating System.

Do not create separate authentication systems, employee databases, permission engines, notification engines or compensation systems.

Reuse the foundational infrastructure established under Directives I–XIX.

Every existing and future EduRankAI platform must be able to integrate these services through APIs, SDKs, reusable components and configurable connectors.

# PART B — EDURANKAI MEET

## XX-1. Complete conferencing infrastructure

Develop a smooth, professional conferencing experience comparable in usability to Google Meet, Zoom and Microsoft Teams.

Support:

- Instant meetings.
- Scheduled meetings.
- Recurring meetings.
- One-to-one audio and video calls.
- Group audio and video calls.
- Internal organisational meetings.
- Recruitment interviews.
- Technical assessments.
- Research discussions.
- Executive meetings.
- External professional consultations.
- Webinars and large meetings.
- External guest participation.
- Secure meeting links.
- Waiting rooms.
- Host and co-host permissions.
- Participant admission and removal.
- Microphone and camera controls.
- Device selection and testing.
- Screen sharing.
- Presentation sharing.
- Collaborative whiteboards.
- Breakout rooms.
- Meeting chat.
- File sharing.
- Hand raising.
- Reactions.
- Polls.
- Live captions.
- Recording.
- Transcription.
- Meeting summaries.
- Attendance reports.

Every enabled feature must have actual operational functionality.

Do not deliver buttons that do nothing.

## XX-2. Real-time media architecture

Audit existing infrastructure before selecting a conferencing implementation.

Evaluate established WebRTC infrastructure, including LiveKit, Jitsi, mediasoup and appropriate managed or self-hosted alternatives.

Implement suitable:

- Signalling.
- STUN and TURN.
- Selective forwarding infrastructure.
- Adaptive bitrate.
- Network recovery.
- Audio-only fallback.
- Bandwidth optimisation.
- Media encryption.
- Multi-device compatibility.
- Concurrent participant management.

Do not unnecessarily develop proprietary low-level media protocols.

Select infrastructure based on security, reliability, operating expenditure, scalability and existing technical capabilities.

Measure actual participant capacity through load testing.

## XX-3. Recording and transcription

Provide configurable automatic recording and transcription for authorised meeting categories, including formal interviews, assessments, operational reviews and professional meetings.

Provide clear notices and obtain required consent and authorisation.

Support:

- Audio recordings.
- Video recordings.
- Screen-sharing recordings.
- Live transcription.
- Post-meeting transcription.
- Speaker identification where reliable.
- Timestamped transcript segments.
- Multilingual transcription.
- Searchable transcripts.
- Transcript correction.
- Recording playback.
- Authorised downloading.
- Transcript export.
- Retention configuration.
- Confidentiality classification.
- Preservation holds.

Maintain appropriate records in the central communication governance system.

Do not silently record participants.

Do not expose confidential recordings or transcripts to unauthorised personnel.

## XX-4. Meeting intelligence

Generate draft meeting intelligence containing:

- Meeting purpose.
- Participants.
- Discussion topics.
- Decisions.
- Commitments.
- Open questions.
- Risks.
- Dependencies.
- Proposed action items.
- Proposed task owners.
- Proposed deadlines.
- Follow-up requirements.

Link extracted information to relevant transcript segments.

Allow authorised participants to confirm, correct or reject generated information.

Do not automatically convert uncertain AI-generated statements into authoritative decisions.

Allow approved action items to become formal tasks through the central task engine.

## XX-5. Meeting history and governance

Maintain complete authorised records of:

- Meeting identifier.
- Organiser.
- Participants.
- Associated positions.
- Business and department.
- Meeting purpose.
- Scheduled duration.
- Actual duration.
- Joining and leaving timestamps.
- Attendance.
- Recording status.
- Transcript status.
- Shared documents.
- Meeting chat.
- Decisions.
- Follow-up tasks.
- Approvals.
- Cancellation and rescheduling history.

Provide a curated Super Admin Meeting Governance Centre.

Organise records by employee, business, department, project, recruitment requisition, meeting type and date.

Separate technical administration from permission to inspect confidential meeting content.

## XX-6. Meetings as formal responsibilities

Meeting participation shall integrate with the existing task and duration engine.

Support separate authorised durations for:

- Preparation.
- Attendance.
- Presentation.
- Interviewing.
- Technical assessment.
- Evaluation.
- Documentation.
- Report preparation.
- Follow-up.

Maintain scheduled duration, actual working time, accepted contribution and applicable compensation independently.

Prevent double-counting when meeting participation overlaps other responsibilities.

# PART C — EDURANKAI CALENDAR

## XX-7. Personalised organisational calendar

Every authorised individual, from intern to Founder and CEO, shall have a personalised calendar.

Automatically populate:

- Assigned tasks.
- Execution stages.
- Task acknowledgement deadlines.
- Task commencement.
- Submission deadlines.
- Evaluation deadlines.
- Meetings.
- Interviews.
- Examinations.
- Training.
- Approved leave.
- Working schedules.
- External professional engagements.
- Court hearings.
- Research experiments.
- Travel commitments.
- Resource reservations.
- Approval deadlines.
- Contractual milestones.
- Reporting responsibilities.
- Authorised standby.
- Available working capacity.

Support daily, weekly, monthly, yearly, agenda and timeline views.

Support recurring events, multiple timezones, calendar search, filters and configurable event categories.

## XX-8. Live workforce availability intelligence

Build a central workforce availability engine.

Determine availability using:

- Authorised working schedules.
- Assigned tasks.
- Remaining task duration.
- Current execution status.
- Task priorities.
- Existing deadlines.
- Scheduled meetings.
- Approved leave.
- External engagements.
- Required preparation time.
- Travel and transition time.
- Protected rest periods.
- Resource availability.
- Financial allocations.
- Professional qualifications.
- Security clearance.

Do not determine availability solely from online presence or an empty calendar.

Support availability states:

- Available.
- Busy.
- Tentatively available.
- Conditionally available.
- Reserved.
- Awaiting external dependency.
- Awaiting task allocation.
- On leave.
- Outside working hours.
- Unavailable.
- Operationally restricted.

Update availability dynamically whenever relevant organisational records change.

## XX-9. Who is doing what

Provide authorised reporting leads, managers, HR personnel, directors and executive authorities with real-time organisational workload visibility.

Display within their authorised scope:

- Who is performing which responsibility.
- Current task.
- Task status.
- Allocated duration.
- Remaining duration.
- Upcoming commitments.
- Current meetings.
- Available capacity.
- Pending evaluations.
- Blocked responsibilities.
- Required resources.
- Upcoming deadlines.

Provide individual, team, departmental, business and enterprise capacity views.

Do not expose confidential task descriptions to unrelated personnel.

Ordinary employees should receive only the availability information necessary for coordination.

## XX-10. Universal slot-booking system

Develop a configurable booking system comparable in usability to Calendly and other advanced scheduling platforms.

Allow authorised individuals to publish bookable slots for:

- Interviews.
- HR consultations.
- Technical consultations.
- Professional consultations.
- Legal meetings.
- Research meetings.
- Faculty meetings.
- Customer appointments.
- Executive meetings.
- Professional examinations.
- Training.
- Operational reviews.
- Internal assistance.

Support:

- Individual appointments.
- Group appointments.
- Multi-participant appointments.
- Required and optional participants.
- Round-robin allocation.
- Configurable booking duration.
- Preparation buffers.
- Transition buffers.
- Maximum booking capacity.
- Waiting lists.
- Minimum booking notice.
- Cancellation.
- Rescheduling.
- Recurring availability.
- Booking approval.
- Internal booking links.
- Secure external booking links.
- Expiring links.
- Timezone conversion.
- Automatic reminders.
- Calendar conflict detection.

Prevent double-booking through transactional slot reservation and confirmation.

## XX-11. Intelligent scheduling and conflict resolution

When scheduling an activity, identify suitable slots according to:

- Required participant availability.
- Existing responsibilities.
- Task priority.
- Professional competency.
- Meeting duration.
- Preparation requirements.
- Organisational urgency.
- Financial implications.
- Working schedules.
- Applicable policies.

Recommend alternative slots or qualified substitute participants when conflicts arise.

Do not automatically interrupt critical responsibilities merely because a meeting request is received.

Require appropriate authority approval for material changes to existing commitments.

Do not allocate overtime without employee consent, authority approval and applicable financial authorisation.

## XX-12. Calendar interoperability

Support appropriate calendar interoperability through:

- iCalendar.
- ICS invitations.
- CalDAV where appropriate.
- Authorised Google Calendar integrations.
- Authorised Microsoft Outlook integrations.
- Versioned APIs.
- Webhooks.
- SDKs.

Maintain EduRankAI as the authoritative source for internal organisational responsibilities.

External calendar integration shall be optional and permission-controlled.

Prevent confidential organisational details from being synchronised to unauthorised external accounts.

# PART D — AUTOMATED INTERVIEW ORCHESTRATION

## XX-13. Intelligent interview panel selection

Integrate recruitment, calendar, competency, hierarchy, availability and conferencing systems.

When HR schedules an interview, automatically determine:

- Candidate.
- Job requisition.
- Position.
- Domain.
- Subdomain.
- Specialisation.
- Seniority.
- Interview stage.
- Required professional competency.
- Required interview panel.
- Interview duration.
- Preparation requirements.
- Evaluation requirements.

Identify eligible interviewers from the relevant organisational domains.

For example:

Software engineering interviews require appropriately qualified software engineering evaluators.

Quantum computing interviews require relevant quantum computing professionals.

Legal interviews require appropriately qualified legal evaluators.

Procurement interviews require relevant procurement professionals.

Aviation interviews require appropriately qualified aviation professionals.

Executive interviews require appropriate senior authorities.

Do not assume HR alone possesses the technical competency required to evaluate every profession.

## XX-14. Interviewer eligibility

Evaluate potential interviewers based on:

- Verified competency.
- Relevant professional qualifications.
- Domain and subdomain.
- Position.
- Evaluation authority.
- Previous evaluation accuracy.
- Current workload.
- Available capacity.
- Existing task commitments.
- Security clearance.
- Conflicts of interest.
- Organisational scope.

Automatically recommend eligible and available interviewers.

Allow authorised HR or recruitment authorities to confirm or modify the panel.

Do not provide candidate records to unauthorised personnel.

## XX-15. Automated interview scheduling

Implement the complete workflow:

1. HR selects the candidate and interview stage.
2. System determines required panel composition.
3. System identifies qualified interviewers.
4. System checks existing tasks and availability.
5. System collects candidate availability.
6. System identifies mutually available slots.
7. System reserves suitable slots.
8. Required participants confirm.
9. System creates the meeting.
10. System creates personalised calendar entries.
11. System assigns interview responsibilities.
12. System distributes preparation materials.
13. System sends invitations and reminders.
14. Candidate joins through secure guest access.
15. Interview is conducted.
16. Authorised recording and transcription occur.
17. Evaluators complete assessment forms.
18. Required reviews and approvals occur.
19. Recruitment decision is recorded.
20. Candidate receives authorised communication.
21. Next interview stage is scheduled where required.

Support automated rescheduling and qualified substitute interviewers.

## XX-16. Interview participation as a task

Every interviewer must receive a formal interview responsibility containing:

- Candidate reference.
- Interview stage.
- Required competency.
- Preparation duration.
- Interview duration.
- Evaluation duration.
- Report submission deadline.
- Assessment criteria.
- Evaluation authority.
- Applicable financial allocation.
- Confidentiality classification.

Automatically notify interviewers of their responsibilities.

Integrate completed interview responsibilities with contribution, duration, performance and applicable compensation engines.

Failure to complete an authorised interview evaluation shall follow the existing evidence-based accountability framework.

## XX-17. Automatic notifications

Automatically notify relevant participants regarding:

- Interview invitation.
- Slot selection.
- Slot confirmation.
- Interview preparation.
- Upcoming interview.
- Candidate arrival.
- Interview commencement.
- Interviewer substitution.
- Rescheduling.
- Cancellation.
- Evaluation deadline.
- Overdue evaluation.
- Next-stage scheduling.

Use the existing notification infrastructure:

- Internal messaging.
- In-app notifications.
- Browser notifications.
- Push notifications.
- Authorised corporate email.

Maintain actual delivery records.

If SMTP fails, queue outbound messages and use available authorised internal channels.

Do not falsely report successful delivery.

## XX-18. Candidate experience

Provide a professional external candidate interface.

Candidates should be able to:

- View interview instructions.
- Select available slots.
- Confirm appointments.
- Request rescheduling.
- Join meetings.
- Test camera and microphone.
- Upload documents.
- Complete assessments.
- Submit required forms.
- View authorised recruitment updates.

Use secure, scoped and expiring guest access.

Do not grant employee portal privileges to external candidates.

## XX-19. Interview evaluation

Provide role-specific evaluation forms supporting:

- Technical competency.
- Professional knowledge.
- Problem-solving.
- Practical execution.
- Preparedness.
- Innovation.
- Leadership where relevant.
- Communication.
- Role suitability.
- Supporting evidence.
- Evaluator comments.
- Configurable scoring.
- Recommendations.
- Required approvals and signatures.

Support independent evaluator submissions before consolidated panel review.

Link evaluations to recordings, transcripts and relevant evidence.

Do not make final recruitment decisions solely through automated transcription, facial analysis, emotion recognition or opaque AI scoring.

# PART E — EDURANKAI FORMS

## XX-20. Universal form-building infrastructure

Develop a complete form creation platform comparable in usability to Google Forms, Microsoft Forms, Typeform and advanced enterprise workflow systems.

Make it available to every appropriately authorised organisational member, not merely HR.

Support:

- Recruitment forms.
- Interview evaluation forms.
- Technical assessments.
- Professional examinations.
- Employee requests.
- Resource requests.
- Procurement questionnaires.
- Supplier verification.
- Customer requirements.
- Research data collection.
- Experimental observations.
- Incident reporting.
- Compliance declarations.
- Financial requests.
- Feedback.
- Surveys.
- Operational reports.
- Legal questionnaires.
- Training assessments.
- Approval forms.

Do not require developers to write new code whenever a department needs a new form.

## XX-21. Visual no-code form builder

Build an intuitive drag-and-drop form editor.

Support:

- Short text.
- Long text.
- Rich text.
- Numerical fields.
- Email.
- Telephone.
- Dates.
- Time.
- Duration.
- Currency.
- Dropdowns.
- Radio buttons.
- Checkboxes.
- Multiple selection.
- Rating scales.
- Ranking.
- Matrix questions.
- File uploads.
- Image uploads.
- Tables.
- Calculated fields.
- Formula fields.
- Repeating sections.
- Address fields.
- Organisational position selection.
- Employee selection.
- Task selection.
- Professional qualification selection.
- Electronic acknowledgement.
- Appropriate signature mechanisms.
- Conditional sections.
- Multi-page forms.

Provide real-time preview for desktop, tablet and mobile.

Support autosave, drafts, undo, redo, duplication and reusable templates.

## XX-22. Advanced form logic

Support configurable:

- Conditional visibility.
- Branching.
- Skip logic.
- Required fields.
- Field validation.
- Calculations.
- Dynamic questions.
- Conditional scoring.
- Automatic classification.
- Approval routing.
- Dynamic recipients.
- Submission limits.
- Time limits.
- Availability windows.
- Expiration dates.
- Recurring submissions.
- Duplicate submission prevention.

Allow forms to retrieve authorised organisational information through controlled data sources.

Prevent unrestricted database queries or arbitrary code execution through the form builder.

## XX-23. Form access and publication

Support forms that are:

- Personal drafts.
- Internal.
- Department-specific.
- Role-specific.
- Project-specific.
- Business-specific.
- Confidential.
- Invitation-only.
- Public where authorised.
- External guest-accessible.
- Time-limited.

Support authenticated submissions, anonymous submissions where appropriate, single-use links and secure invitation tokens.

Allow form creators to configure who may submit, review, approve, export or manage responses.

Enforce all permissions on the backend.

## XX-24. Forms as workflow triggers

Allow authorised form submissions to initiate:

- Task creation.
- Recruitment applications.
- Interview scheduling.
- Meeting requests.
- Leave requests.
- Resource allocation.
- Financial approval.
- Procurement requests.
- Security investigations.
- Professional examinations.
- Evaluation workflows.
- Notifications.
- Document generation.
- Departmental assignments.
- Escalations.

Provide a visual workflow designer.

Require applicable approval before creating financial commitments or changing employment conditions.

## XX-25. Forms and task integration

Allow managers and reporting authorities to attach forms directly to tasks.

Support mandatory:

- Acknowledgement forms.
- Progress reports.
- Completion reports.
- Evidence submissions.
- Quality assessments.
- Evaluation forms.
- Approval forms.
- Handover reports.

Associate each form with its task, submission deadline, responsible authority and acceptance criteria.

Integrate verified submissions with the existing contribution and evaluation engines.

## XX-26. Professional examinations

Integrate EduRankAI Forms with the professional examination and competency infrastructure established under earlier directives.

Support:

- Question banks.
- Multiple question types.
- Randomised question selection.
- Configurable assessment duration.
- Practical assessments.
- File-based submissions.
- Manual evaluation.
- Automatic scoring where appropriate.
- Partial credit.
- Independent evaluation.
- Result review.
- Reassessment.
- Qualification records.
- Authorised certification.

Maintain professional integrity and accessibility.

Do not claim that internal examinations replace statutory professional qualifications.

## XX-27. Form templates and organisational library

Create a reusable organisational template library.

Support templates by:

- Department.
- Domain.
- Subdomain.
- Profession.
- Position.
- Business.
- Research programme.
- Operational workflow.
- Recruitment stage.
- Security classification.

Allow authorised members to duplicate and customise templates without altering the original.

Support template approval, versioning, ownership transfer and archival.

## XX-28. Form response management

Provide professionally designed response workspaces supporting:

- Individual responses.
- Tabular views.
- Summary analytics.
- Filters.
- Search.
- Response status.
- Assigned reviewer.
- Approval history.
- Comments.
- Corrections.
- Evidence attachments.
- Duplicate detection.
- Export.
- Authorised deletion.
- Retention management.

Support CSV, XLSX, PDF and appropriate structured API exports.

Maintain confidentiality and export permissions.

## XX-29. Form versioning and audit

Maintain:

- Form identifier.
- Creator.
- Owner.
- Business.
- Department.
- Version.
- Publication history.
- Question definitions.
- Validation rules.
- Scoring policies.
- Workflow configuration.
- Access policies.
- Submission history.
- Modification history.
- Approval records.

Preserve the exact form version associated with every historical submission.

Do not silently alter historical answers when a form is modified.

# PART F — UNIFIED COMMUNICATION AND GOVERNANCE

## XX-30. Seamless integration with EduRankAI Connect

Allow authorised personnel to:

- Start calls from direct messages.
- Start group meetings.
- Schedule meetings from conversations.
- Share booking links.
- Share forms.
- Request task allocation.
- Invite qualified colleagues.
- Create tasks from messages.
- Submit forms within conversations.
- View upcoming meetings.
- Access authorised recordings and transcripts.
- Convert approved meeting decisions into tasks.

Maintain consistent navigation and shared identity.

Do not create disconnected communication experiences.

## XX-31. Unified personal workspace

Provide every employee with an integrated workspace containing:

- My tasks.
- My calendar.
- My meetings.
- My messages.
- My groups.
- My forms.
- My submissions.
- My availability.
- My task requests.
- My pending approvals.
- My examinations.
- My notifications.
- My professional records.

Automatically configure visibility according to position, permissions and organisational responsibilities.

## XX-32. Super Admin governance centre

Extend the existing Super Admin Communication Governance Centre to include:

- Direct messages.
- Group messages.
- Corporate email.
- Meeting records.
- Meeting recordings.
- Transcripts.
- Calendar events.
- Slot bookings.
- Interview schedules.
- Interview evaluations.
- Form registry.
- Form submissions.
- Notification records.
- Delivery failures.
- Communication history.
- Administrative access records.
- Integration health.
- Infrastructure usage.
- Storage consumption.
- Operational costs.

Organise information through curated categories, conversation threads, employee profiles, organisational units, tasks, meetings, forms and professional responsibilities.

Do not present all records in one messy chronological list.

Provide advanced filters, permission-aware search, dashboards and historical reconstruction.

Maintain appropriate authorisation and audit records for administrative inspection of confidential content.

## XX-33. Organisational accountability

Apply recursive authority accountability to:

- Meeting organisers.
- Interview schedulers.
- Technical interviewers.
- Form creators.
- Form reviewers.
- Reporting managers.
- HR personnel.
- Task assigners.
- Approval authorities.
- Executive authorities.

Evaluate whether each authority performs their assigned responsibilities within appropriate durations and professional standards.

Do not penalise employees for scheduling conflicts, deficient instructions, unavailable resources, legitimate external dependencies or system failures outside their control.

# PART G — SECURITY, INTEGRATION AND SCALABILITY

## XX-34. Central security

Apply all previous confidentiality, RBAC, ABAC, relationship-based access, security clearance and audit requirements.

Protect:

- Meeting content.
- Recordings.
- Transcripts.
- Calendar details.
- Candidate information.
- Form submissions.
- Shared files.
- Professional evaluations.
- Internal messages.
- Strategic organisational information.

Implement encryption, secure key management, scoped credentials, session revocation, access logging and appropriate retention controls.

Maintain professional confidentiality, legal privilege, protected disclosure channels and applicable privacy requirements.

Do not falsely claim absolute confidentiality or end-to-end encryption where authorised central archival and retrieval are supported.

## XX-35. Reusable APIs and SDKs

Expose all conferencing, calendar, scheduling, availability, interview and forms capabilities through the Developer Console established under Directive XVII.

Provide:

- Versioned REST APIs.
- OpenAPI specifications.
- SDK methods.
- Webhooks.
- Organisational events.
- Reusable frontend components.
- Embeddable forms.
- Embeddable booking interfaces.
- Meeting components.
- Calendar components.
- Integration templates.
- Sandbox environments.

Allow existing and future EduRankAI platforms to integrate these services without rebuilding equivalent infrastructure.

Maintain application-specific scopes and legal-entity isolation.

## XX-36. Infrastructure economics

Measure and manage:

- Conferencing bandwidth.
- Concurrent media connections.
- Recording storage.
- Transcription processing.
- AI summarisation costs.
- TURN server usage.
- Database usage.
- File storage.
- Notification delivery.
- Form submission volume.
- API usage.
- Infrastructure maintenance.

Provide configurable budgets, quotas and alerts.

Evaluate self-hosted and managed infrastructure based on total cost, reliability and security.

Do not assume existing hosting infrastructure can support unlimited video conferencing or transcription.

Do not purchase new paid services or activate material expenditure without authorisation.

## XX-37. Responsive enterprise design

Ensure all services work smoothly across:

- Desktop.
- Laptop.
- Tablet.
- Mobile browsers.
- Progressive Web Apps.
- Authorised native applications.

Maintain the central design system.

Support light and dark themes, accessible interaction, keyboard navigation, fast search, efficient loading and meaningful error recovery.

Avoid unnecessary visual clutter.

# PART H — MANDATORY TESTING AND FINAL EXECUTION ORDER

## XX-38. End-to-end testing

Test actual workflows involving multiple independent authenticated users and external guests.

Mandatory scenarios:

- One-to-one audio and video calls.
- Multi-participant conferencing.
- Network interruption and recovery.
- Meeting scheduling.
- Participant admission.
- Screen sharing.
- Authorised recording.
- Transcription.
- Recording playback.
- Transcript search and correction.
- Personalised calendar.
- Timezone conversion.
- Task-based availability.
- Leave-based availability.
- Concurrent slot reservation.
- Double-booking prevention.
- Technical interviewer selection.
- Interviewer substitution.
- Automated candidate notifications.
- SMTP failure handling.
- Interview evaluation submission.
- Form creation.
- Conditional form logic.
- Form submission.
- File uploads.
- Form-based task creation.
- Form-based approvals.
- Professional examinations.
- Form versioning.
- Response exports.
- Permission isolation.
- Confidentiality enforcement.
- Cross-platform integrations.
- Operational access suspension.
- Mobile responsiveness.
- Scheduler recovery.
- Audit integrity.
- Backup and restoration.

Test both authorised and unauthorised operations.

Use synthetic data for destructive, financial, disciplinary and security tests.

Do not claim functionality is complete merely because the application builds.

## XX-39. Dependency-aware implementation order

Execute in the following order, adjusting only where repository evidence establishes a better dependency sequence:

PHASE 1:
Audit all twenty directives and identify incomplete requirements.

PHASE 2:
Complete outstanding foundational identity, hierarchy, authorisation, design system and API architecture.

PHASE 3:
Complete outstanding task allocation, duration, workforce availability, notification and communication infrastructure.

PHASE 4:
Complete internal messaging, group communication, corporate mail and communication governance.

PHASE 5:
Implement personalised calendar, availability intelligence and slot booking.

PHASE 6:
Implement conferencing, media infrastructure, meeting scheduling and participant management.

PHASE 7:
Implement recording, transcription, meeting intelligence and secure archival.

PHASE 8:
Implement universal form builder, response management and workflow integrations.

PHASE 9:
Implement automated interview scheduling, qualified panel selection and interview evaluation.

PHASE 10:
Integrate compensation, contribution, reputation, ranking, promotion, professional examinations and organisational accountability.

PHASE 11:
Complete Developer Console integrations, APIs, SDKs and reusable components.

PHASE 12:
Perform comprehensive security, performance, accessibility, financial and operational validation.

PHASE 13:
Deploy approved and validated functionality through controlled releases.

PHASE 14:
Verify production workflows and resolve remaining defects.

Do not leave previous directives incomplete without explicitly recording the blocker, dependency, responsible authority and next action.

## XX-40. Context compaction protection

Before every development session:

- Read MASTER_SPECIFICATION.md.
- Read IMPLEMENTATION_STATUS.md.
- Read SESSION_HANDOVER.md.
- Read relevant original directives.
- Identify outstanding dependencies.

Before context compaction or session termination:

- Persist implementation progress.
- Update requirement traceability.
- Record architectural decisions.
- Record files modified.
- Record test results.
- Record unresolved defects.
- Record deployment status.
- Record the exact next implementation action.

Do not depend exclusively on conversational memory.

## XX-41. Final implementation report

Provide a complete evidence-backed report for all twenty directives.

For every module, report:

- Requirement identifiers.
- Implementation status.
- Repository files.
- Database migrations.
- Backend services.
- Frontend interfaces.
- API endpoints.
- Scheduled automation.
- Security controls.
- Test results.
- Deployment status.
- Production verification.
- Remaining blockers.
- Required credentials.
- Infrastructure requirements.
- Operating expenditure implications.
- Outstanding approvals.

Distinguish clearly between:

Implemented.
Integrated.
Tested.
Deployed.
Production verified.
Blocked.

Do not describe partially implemented functionality as complete.

## FINAL EXECUTION COMMAND

All twenty master directives constitute one unified EduRankAI Enterprise Operating System.

Do not treat them as twenty independent applications.

Complete all outstanding requirements from previous directives and implement this directive through the existing unified architecture.

Continue implementation through dependency-aware phases.

Do not repeatedly stop after generating plans, interface mockups or documentation.

Where credentials, infrastructure, legal approval, financial approval or production authorisation are genuinely required, explicitly identify the blocker and continue with other independent work.

Preserve all existing legitimate data and operational continuity.

Do not activate high-risk payroll, disciplinary, surveillance, employment or financial automation without the previously established validation and approval safeguards.

The final system must provide:

One organisational identity.
One dynamic hierarchy.
One central authorisation architecture.
One task and duration engine.
One workforce availability engine.
One contribution and compensation infrastructure.
One recruitment and professional advancement infrastructure.
One internal communication system.
One conferencing system.
One personalised calendar and booking system.
One universal form-building system.
One central governance architecture.
One reusable developer integration ecosystem.

Build once, integrate everywhere, and continuously improve without repeatedly reconstructing foundational infrastructure.

Begin the actual implementation audit and completion process now.

---

## XX-H. The owner's addition in the same message: hiring deadlines

Restated from the owner's words. Their original wording is kept with the private copy of this file.

- Whoever handles a hiring (HR, an executive assistant, a department head or anybody else) completes
  it within **15 working days** for positions up to mid level.
- Above mid level, up to C level, the limit is **at most 28 days**.
- The limit depends on the position's place in that order and on the hiring's priority.
- A hiring not completed within its limit is **rejected automatically**.

How it is built, and the decisions taken where the instruction left room, are in
[ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) under "Hiring decision deadlines".

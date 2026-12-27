# Directive XXI: Workforce demand, multi-source recruitment, HR-controlled onboarding, visual deployment and team assignment (saved from the owner's message of 2026-12-27)

Saved as the owner asked, so that no session depends on memory for it. The text below is the owner's,
unchanged except that each numbered section's heading carries a requirement id (XXI-0 to XXI-53), which
[REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) uses. The owner's message says this text
supersedes and expands an earlier copy of Directive XXI; no earlier copy was saved in this repository,
so this is the only one.

---

# EDURANKAI ENTERPRISE OPERATING SYSTEM

## MASTER DIRECTIVE XXI — UNIFIED WORKFORCE DEMAND, MULTI-SOURCE RECRUITMENT, HR-CONTROLLED ONBOARDING, VISUAL ORGANISATIONAL DEPLOYMENT AND DYNAMIC TEAM ASSIGNMENT

### XXI-0. PREVIOUS DIRECTIVES AND EXECUTION REQUIREMENTS

This directive supersedes and expands the previously supplied Master Directive XXI.

Integrate it with all twenty preceding master directives and supplementary instructions.

Save permanently at:

docs/enterprise-os/21_APPLICANT_INTAKE_HR_ONBOARDING.md

Before introducing additional functionality, audit the actual implementation of all preceding directives.

Identify incomplete, defective, disconnected, untested and undeployed requirements.

Complete outstanding requirements in dependency-aware order.

Reuse existing identity, recruitment, HR Desk, hierarchy, authorisation, position registry, task management, workforce allocation, finance, calendar, communication, conferencing, forms and governance infrastructure.

Do not create duplicate systems.

Do not merely document requirements or generate interface mockups.

Maintain persistent implementation records to prevent context compaction from losing requirements.

# PART A — WORKFORCE DEMAND AND RECRUITMENT REQUISITIONS

## XXI-1. DEPARTMENTAL WORKFORCE REQUIREMENT ENGINE

Allow appropriately authorised:

- Team leads.
- Reporting leads.
- Assistant managers.
- Managers.
- Department heads.
- Directors.
- Executives.
- Research leads.
- Programme managers.
- Project managers.
- Business leaders.

To submit workforce requirements directly to the HR Desk.

Support requirements originating from existing tasks, projects, research programmes, operational demand, customer commitments, organisational expansion, succession planning and professional development.

Do not restrict workforce requirement creation exclusively to HR.

## XXI-2. STRUCTURED WORKFORCE REQUIREMENTS

Every workforce requirement shall contain appropriate information including:

- Requesting authority.
- Business and legal entity.
- Department.
- Domain.
- Subdomain.
- Team.
- Project.
- Required position.
- Number of personnel required.
- Professional competencies.
- Required qualifications.
- Experience.
- Responsibilities.
- Expected deliverables.
- Workload justification.
- Required working duration.
- Engagement classification.
- Expected commencement date.
- Position relevance duration.
- Reporting authority.
- Financial allocation.
- Compensation range.
- Security clearance.
- Recruitment priority.
- Supporting evidence.
- Required approval authorities.

Automatically populate existing organisational information.

Do not require repeated manual entry.

## XXI-3. WORKFORCE DEMAND VALIDATION

Before approving external recruitment, evaluate:

- Existing workforce availability.
- Existing employee competencies.
- Internal promotion possibilities.
- Cross-departmental allocation.
- Temporary assignment possibilities.
- Current workload.
- Expected future demand.
- Position relevance.
- Financial sustainability.
- Available budget.
- Organisational structure.
- Professional and regulatory requirements.

Recommend internal allocation where appropriate.

Do not automatically reject external recruitment when specialised expertise or additional capacity is genuinely required.

## XXI-4. POSITION CREATION BY DEPARTMENTAL AUTHORITIES

Allow authorised departmental leaders and managers to create proposed positions and draft job descriptions.

Support:

- Existing position templates.
- New position proposals.
- Multiple vacancies.
- Temporary positions.
- Fixed-term positions.
- Internship positions.
- Full-time positions.
- Research positions.
- Specialist positions.
- Cross-functional positions.
- Executive positions.

Integrate with the position registry and dynamic organisational hierarchy.

Distinguish an approved organisational position from an individual recruitment vacancy.

## XXI-5. JOB DESCRIPTION DESIGNER

Provide a comprehensive configurable job description builder.

Allow authorised creators to define:

- Position title.
- Designation.
- Department.
- Domain and subdomain.
- Professional specialisation.
- Responsibilities.
- Required competencies.
- Required qualifications.
- Required experience.
- Engagement duration.
- Working schedule.
- Compensation range.
- Reporting structure.
- Evaluation criteria.
- Professional development requirements.
- Confidentiality requirements.
- Required examinations.
- Recruitment stages.
- Interview panel requirements.
- Onboarding requirements.
- Position-specific permissions.
- Required resources.

Automatically incorporate applicable approved organisational policies.

Ensure job descriptions accurately represent engagement conditions and applicable legal requirements.

## XXI-6. HR DESK REQUISITION APPROVAL

All proposed recruitment requisitions shall enter an appropriate approval workflow.

Support:

- HR review.
- Departmental review.
- Financial review.
- Professional review.
- Legal review where required.
- Executive approval where required.

Allow approval, rejection, revision requests, clarification requests and conditional approval.

Maintain complete approval history.

Do not publish unapproved positions.

## XXI-7. DELEGATED JOB PUBLICATION

Following required HR Desk and other applicable approvals, permit authorised departmental leaders or HR personnel to publish approved vacancies.

Support:

- Immediate publication.
- Scheduled publication.
- Internal publication.
- External publication.
- Multi-platform publication.
- Publication expiry.
- Vacancy closure.
- Vacancy reopening.
- Vacancy extension.
- Publication revision.

Do not require HR to manually repeat every approved publication action.

Material changes to an approved job description, compensation range or engagement condition shall require appropriate renewed approval.

## XXI-8. RECRUITMENT DISTRIBUTION

Support authorised publication through:

- EduRankAI websites.
- Individual product websites.
- AICTE Internship Portal.
- LinkedIn.
- Indeed.
- Naukri.
- Internshala.
- University placement cells.
- Recruitment agencies.
- Professional associations.
- Recruitment events.
- Job fairs.
- Other approved channels.

Implement official APIs and supported integrations where available.

Where direct publication integration is unavailable, provide structured exports and assisted publication workflows.

Do not fabricate successful publication or external platform integration.

Maintain external posting identifiers and publication status.

Support eligible JobPosting structured data and search visibility requirements for genuine published vacancies.

# PART B — MULTI-SOURCE APPLICANT INTAKE

## XXI-9. CENTRAL APPLICANT REGISTRY

Create or enhance one central applicant registry for the entire EduRankAI ecosystem.

Accept applications from:

- Direct websites.
- External recruitment platforms.
- AICTE.
- LinkedIn.
- Indeed.
- Naukri.
- Internshala.
- Corporate email.
- University placement cells.
- Employee referrals.
- Walk-in applicants.
- Recruitment events.
- Job fairs.
- Recruitment agencies.
- Direct registrations.
- Manual HR submissions.
- Other authorised sources.

Every legitimate received application shall be capable of entering the system as a new application.

Do not require applicants to unnecessarily repeat information already legitimately received.

## XXI-10. APPLICANT IMPORT INFRASTRUCTURE

Provide:

- Individual applicant creation.
- Resume upload.
- Multiple resume upload.
- CSV import.
- XLSX import.
- Email attachment import.
- Structured data import.
- API intake.
- Webhook intake.
- External application references.
- Bulk applicant creation.
- Referral intake.

Support import previews, validation, error handling, duplicate detection and reconciliation.

Use authorised exports and official APIs.

Do not bypass external platform restrictions.

## XXI-11. INTELLIGENT RESUME PROCESSING

Extract relevant information from applicant documents where available:

- Name.
- Contact information.
- Education.
- Professional experience.
- Skills.
- Qualifications.
- Certifications.
- Projects.
- Research experience.
- Portfolio.
- Relevant domains and subdomains.
- Applied position.
- Availability.

Preserve original documents.

Identify uncertain extracted information.

Allow HR and candidates to correct extracted records.

Do not fabricate qualifications or experience.

## XXI-12. SEPARATE IDENTITY REGISTRIES

Maintain separate but interconnected records for:

- Person.
- Registered user.
- Applicant profile.
- Job application.
- Workforce requirement.
- Recruitment requisition.
- Position.
- Vacancy.
- Interview.
- Assessment.
- Offer.
- Employment engagement.
- Employee identity.
- Organisational assignment.
- Team membership.
- Reporting relationship.

One individual may have multiple applications and authorised organisational assignments without duplicating their permanent identity.

Do not merge identities solely on similar names.

## XXI-13. SOURCE ATTRIBUTION

Maintain original application source, external application identifier, recruitment campaign, posting identifier, applied position, application date, import date, importing authority and original supporting documents.

Preserve attribution when candidates subsequently register directly.

Support recruitment source effectiveness analytics.

## XXI-14. SECURE APPLICANT ACCOUNT LINKING

When an externally sourced applicant registers, identify existing application records through verified contact information, invitation tokens or authorised HR verification.

Allow secure linking to the existing applicant profile.

Do not automatically create duplicate applications.

Do not grant employee permissions through registration.

# PART C — HR DESK AND RECRUITMENT EXECUTION

## XXI-15. CURATED HR DESK

Provide separate operational workspaces for:

- Workforce requirements.
- Position proposals.
- Recruitment requisitions.
- Pending approvals.
- Approved vacancies.
- Publication management.
- New applicants.
- Imported applicants.
- Unassigned applicants.
- Assigned applicants.
- Screening.
- Shortlisting.
- Assessments.
- Interviews.
- Selection.
- Offers.
- Document verification.
- Pre-onboarding.
- Onboarding.
- Workforce assignment.
- Pending team acceptance.
- Completed deployment.
- Talent pool.
- Recruitment analytics.

Avoid one unstructured list containing unrelated records.

## XXI-16. INTELLIGENT HR ALLOCATION

Automatically recommend appropriate HR personnel based on:

- Business.
- Department.
- Domain.
- Subdomain.
- Applied position.
- Recruitment authority.
- HR specialisation.
- Current workload.
- Available capacity.
- Recruitment priority.
- Security clearance.
- Reporting hierarchy.

Allow authorised manual reassignment.

Prevent applications from remaining indefinitely unassigned.

## XXI-17. TIME-BOUND RECRUITMENT RESPONSIBILITIES

Every recruitment responsibility must have an accountable owner, authorised duration, deadline, clear instructions, acceptance criteria and appropriate evaluation.

Include:

- Applicant verification.
- Screening.
- Candidate communication.
- Assessment preparation.
- Interview scheduling.
- Interview participation.
- Evaluation.
- Offer preparation.
- Document verification.
- Onboarding.
- Team assignment.
- Receiving-leader acceptance.
- Operational induction.

Integrate with existing task, contribution, performance, reputation and warning engines.

## XXI-18. DYNAMIC RECRUITMENT PIPELINES

Support configurable recruitment stages according to profession, position, department and business.

Default stages:

New application.
Application verification.
HR screening.
Shortlisting.
Professional assessment.
Technical interview.
HR interview.
Senior review.
Selection.
Offer approval.
Offer issuance.
Offer acceptance.
Pre-onboarding.
Document verification.
HR onboarding.
Team assignment.
Receiving-leader acceptance.
Operational activation.

Allow authorised variations.

Maintain stage transition history.

## XXI-19. INTELLIGENT INTERVIEW ORCHESTRATION

Integrate EduRankAI Meet, Calendar and Forms.

Identify qualified technical and professional interviewers.

Check existing tasks, working schedules, availability, competency, security clearance and conflicts of interest.

Recommend appropriate interview panels and mutually available slots.

Automatically create meeting links, interview responsibilities, calendar entries, invitations and reminders.

Link authorised recordings, transcripts and evaluation forms to the application.

## XXI-20. CANDIDATE COMMUNICATION

Provide complete communication history within each applicant and application record.

Support:

- Application acknowledgement.
- Document requests.
- Assessments.
- Interview invitations.
- Reminders.
- Rescheduling.
- Selection communication.
- Rejection communication.
- Offer letters.
- Onboarding invitations.
- Joining instructions.

Use approved communication channels.

Integrate with the central Communication Governance Centre.

Maintain actual delivery records and failure handling.

## XXI-21. OFFER MANAGEMENT

Reuse existing offer letter infrastructure.

Support approved templates, engagement classification, compensation, contractual duration, reporting authority, working arrangements, confidentiality requirements, signatures, acceptance, expiry, revision and withdrawal.

Ensure offers correspond to approved recruitment requisitions.

Prevent unauthorised changes to employment conditions.

# PART D — HR-CONTROLLED ONBOARDING

## XXI-22. REGISTRATION IS NOT EMPLOYMENT

Strictly distinguish:

- Registration.
- Applicant creation.
- Application.
- Selection.
- Offer acceptance.
- Pre-onboarding.
- Employee onboarding.
- Organisational assignment.
- Operational activation.

A candidate may register and submit documents independently.

However, only the respective authorised HR may complete the onboarding workflow after required approvals.

Do not grant employee portal or operational access merely because a person registers.

## XXI-23. CONFIGURABLE ONBOARDING CHECKLIST

Support appropriate requirements including:

- Identity verification.
- Accepted offer.
- Employment or internship agreement.
- Qualifications.
- Professional certifications.
- Applicable background verification.
- Confidentiality agreement.
- Intellectual property agreement where applicable.
- Information security acknowledgement.
- Policy acknowledgement.
- Compensation configuration.
- Contractual duration.
- Working schedule.
- Position assignment.
- Reporting authority.
- Security clearance.
- Required statutory information.
- Induction.
- Professional training.
- Required examinations.
- Required approvals.

Collect only necessary information.

Protect sensitive documents.

Configure requirements by position and engagement classification.

## XXI-24. HR ONBOARDING APPROVAL

Maintain assigned HR, checklist completion, verification records, approving authorities, policy versions, signatures, onboarding date and activation date.

Prevent unauthorised self-approval.

Support additional legal, financial, professional or executive approval where required.

## XXI-25. ONBOARDED PERSONNEL POOL

After appropriate onboarding, make eligible personnel available in the Workforce Assignment Desk.

Distinguish:

- Selected candidates awaiting onboarding.
- Pre-onboarded candidates.
- Onboarded personnel awaiting team allocation.
- Personnel awaiting receiving-leader acceptance.
- Personnel ready for operational activation.
- Existing personnel available for reassignment.
- Personnel with additional available capacity.

Do not confuse a prospective talent pool with actual employment engagements.

Preserve applicable employment obligations even when team assignment is pending.

# PART E — VISUAL WORKFORCE ASSIGNMENT DESK

## XXI-26. COMPLETE VISUAL ASSIGNMENT INTERFACE

Develop a highly intuitive Workforce Assignment Desk.

Support drag-and-drop assignment of eligible personnel into organisational baskets representing:

- Legal entities.
- Businesses.
- Products.
- Departments.
- Domains.
- Subdomains.
- Teams.
- Projects.
- Research programmes.
- Positions.
- Reporting authorities.
- Temporary assignments.
- Cross-functional responsibilities.

Provide a modern visual experience comparable to advanced Kanban boards, workforce planning interfaces and organisational graph editors.

Support desktop, tablet and mobile.

Provide accessible non-drag alternatives for keyboard and touch users.

## XXI-27. ASSIGNMENT BOARD VIEWS

Provide:

- Kanban assignment board.
- Organisational hierarchy view.
- Departmental basket view.
- Team basket view.
- Position vacancy view.
- Reporting manager view.
- Competency matrix.
- Workforce availability view.
- Capacity heatmap.
- Assignment timeline.
- Pending acceptance view.
- Unassigned personnel view.
- Bulk assignment workspace.

Allow users to switch views without losing context.

## XXI-28. PERSONNEL CARDS

Each personnel card shall display appropriate authorised information:

- Name.
- Position.
- Professional domain.
- Subdomain.
- Competencies.
- Qualifications.
- Engagement classification.
- Onboarding status.
- Available working capacity.
- Current assignments.
- Relevant experience.
- Professional readiness.
- Security clearance eligibility.
- Assignment recommendations.
- Pending requirements.

Display sensitive information only where authorised.

Do not expose unnecessary personal documents in assignment cards.

## XXI-29. TEAM AND DEPARTMENT BASKETS

Each organisational basket shall display:

- Team name.
- Department.
- Reporting leader.
- Current personnel.
- Approved workforce capacity.
- Open positions.
- Pending assignments.
- Accepted assignments.
- Available capacity.
- Current workload.
- Required competencies.
- Budget status.
- Upcoming demand.
- Position relevance.
- Assignment restrictions.

Allow baskets to be created dynamically from the approved organisational hierarchy.

Do not hardcode departments or teams.

## XXI-30. DRAG-AND-DROP ASSIGNMENT WORKFLOW

When an authorised user moves a personnel card into a team basket:

1. Identify the proposed destination.
2. Validate assignment authority.
3. Validate personnel eligibility.
4. Validate position availability.
5. Validate required competencies.
6. Validate professional qualifications.
7. Validate security clearance.
8. Validate existing assignments.
9. Validate available working capacity.
10. Validate reporting hierarchy.
11. Validate applicable financial allocation.
12. Identify required approvals.
13. Create a proposed assignment.
14. Notify the receiving authority.
15. Request acceptance.
16. Complete authorised assignment.
17. Activate appropriate operational permissions.

Do not directly grant unrestricted access through a drag-and-drop action.

Use transactional validation to prevent inconsistent assignments.

## XXI-31. BULK ASSIGNMENT

Support:

- Multi-select personnel.
- Drag multiple cards.
- Assign onboarding cohorts.
- Assign internship batches.
- Allocate recruitment batches.
- Bulk reassignment.
- Bulk transfer.
- Assignment templates.
- Suggested team distribution.

Provide previews showing the effects on workforce capacity, reporting relationships, permissions and budget.

Validate each individual assignment.

Do not bypass individual eligibility requirements through bulk operations.

## XXI-32. RECEIVING-LEADER ACCEPTANCE

Every proposed team assignment shall be routed to the appropriate receiving authority.

Allow the receiving leader to:

- Accept assignment.
- Request clarification.
- Request additional information.
- Request alternative personnel.
- Propose a different position.
- Propose a different commencement date.
- Request training.
- Request temporary assignment.
- Decline with documented justification.

Maintain acceptance deadlines and escalation procedures.

Do not allow arbitrary or discriminatory rejection.

Acceptance shall establish operational responsibility for the assigned individual.

## XXI-33. PERSONNEL ACKNOWLEDGEMENT

Notify the individual of their proposed or confirmed organisational assignment.

Provide:

- Assigned business.
- Department.
- Team.
- Position.
- Reporting authority.
- Responsibilities.
- Working schedule.
- Effective date.
- Required training.
- Relevant policies.

Require acknowledgement where appropriate.

Obtain required consent for material contractual changes, relocation, working schedule changes or other conditions requiring agreement.

## XXI-34. ASSIGNMENT STATES

Support:

- Available for assignment.
- Proposed assignment.
- Validation pending.
- Approval pending.
- Receiving-leader acceptance pending.
- Personnel acknowledgement pending.
- Accepted.
- Scheduled for activation.
- Active.
- Temporarily assigned.
- Reassignment requested.
- Transfer pending.
- Rejected.
- Cancelled.
- Completed.

Maintain complete effective-dated assignment history.

# PART F — INTELLIGENT WORKFORCE MATCHING

## XXI-35. COMPETENCY-BASED RECOMMENDATIONS

Recommend suitable personnel for workforce requirements based on:

- Verified competencies.
- Professional qualifications.
- Relevant experience.
- Domain and subdomain.
- Professional readiness.
- Current responsibilities.
- Available capacity.
- Security clearance.
- Position eligibility.
- Development objectives.
- Organisational priorities.
- Financial allocation.
- Professional independence requirements.

Provide explainable recommendation reasons.

Do not rely exclusively on opaque automated scores.

Require authorised human decisions for material workforce assignments.

## XXI-36. INTERNAL TALENT MARKETPLACE

Before external recruitment, allow authorised authorities to discover suitable existing personnel.

Support:

- Internal vacancies.
- Temporary assignments.
- Project opportunities.
- Cross-functional assignments.
- Professional development opportunities.
- Promotion opportunities.
- Internal transfers.
- Research opportunities.
- Specialist consultations.

Allow employees to express interest where appropriate.

Integrate with competency, promotion, examination and workforce availability engines.

## XXI-37. MULTIPLE SIMULTANEOUS ASSIGNMENTS

Support individuals working across multiple teams, projects or businesses where authorised.

Distinguish:

- Primary organisational position.
- Primary reporting authority.
- Functional reporting authority.
- Project reporting authority.
- Temporary reporting authority.
- Secondary assignment.
- Cross-functional assignment.
- Acting appointment.
- Delegated authority.

Allocate capacity across assignments without double-counting working time.

Prevent contradictory reporting relationships and authority conflicts.

## XXI-38. DYNAMIC CAPACITY MANAGEMENT

Calculate actual available capacity using:

- Authorised working schedules.
- Existing tasks.
- Remaining task durations.
- Meeting commitments.
- External engagements.
- Approved leave.
- Required preparation.
- Professional obligations.
- Resource availability.
- Protected rest.
- Existing assignments.

Do not determine availability solely from online status.

Integrate with EduRankAI Calendar and the central workforce availability engine.

# PART G — FUNCTIONAL TEAM DEPLOYMENT

## XXI-39. AUTOMATIC OPERATIONAL ACTIVATION

After onboarding, required approvals and assignment acceptance:

- Activate the approved employee identity.
- Establish the employment engagement.
- Activate the approved position.
- Establish reporting relationships.
- Activate authorised employee portal access.
- Activate the appropriate workbench.
- Activate position-specific permissions.
- Activate personalised calendar.
- Activate internal communication.
- Add authorised team groups.
- Add relevant departmental channels.
- Enable required forms.
- Enable task request functionality.
- Configure contribution records.
- Configure applicable compensation records.
- Activate required resource access.
- Notify relevant authorities.

Use idempotent workflows and transactional consistency.

Prevent partial activation from producing unauthorised access.

## XXI-40. FUNCTIONAL TEAM WORKSPACES

Every active team shall have an operational workspace containing:

- Team members.
- Reporting hierarchy.
- Approved positions.
- Vacancies.
- Responsibilities.
- Current tasks.
- Pending tasks.
- Task requests.
- Shared calendar.
- Group communication.
- Meetings.
- Shared forms.
- Approved documents.
- Resources.
- Financial allocation.
- Capacity.
- Performance.
- Pending evaluations.
- Escalations.

Apply role-specific permissions.

## XXI-41. INITIAL RESPONSIBILITY ALLOCATION

Following assignment acceptance, notify the receiving leader that the individual is ready for appropriate responsibilities.

Require the receiving authority to:

- Confirm operational readiness.
- Provide appropriate induction.
- Define initial responsibilities.
- Provide required resources.
- Assign suitable time-bound tasks.
- Establish evaluation criteria.
- Establish reporting expectations.

Where no suitable task exists, activate the existing workforce availability and task request mechanism.

Do not fabricate tasks merely to demonstrate activity.

## XXI-42. RECURSIVE LEADERSHIP ACCOUNTABILITY

Treat workforce requirement preparation, recruitment review, receiving-leader acceptance, onboarding, induction and task allocation as independently measurable responsibilities.

Attribute delays to the actual responsible authority.

Integrate with performance, reputation, ranking, warning and applicable compensation engines.

Do not penalise personnel for a receiving manager's failure to allocate responsibilities.

# PART H — TRANSFER, REASSIGNMENT AND ORGANISATIONAL CONTINUITY

## XXI-43. VISUAL TEAM TRANSFERS

Allow authorised users to propose transfers by moving personnel cards between organisational baskets.

Before completing transfers, validate:

- Current assignment.
- Pending responsibilities.
- Required handover.
- Receiving authority.
- Existing commitments.
- Professional qualifications.
- Financial implications.
- Contractual implications.
- Security clearance.
- Permission changes.
- Required approvals.
- Required personnel consent.

Preserve historical assignments.

## XXI-44. HANDOVER AND CONTINUITY

When an individual transfers, is suspended or is offboarded:

- Identify active tasks.
- Identify pending approvals.
- Identify assigned resources.
- Identify customer commitments.
- Identify professional responsibilities.
- Identify relevant communication groups.
- Identify confidential access.
- Initiate appropriate handover.
- Reassign responsibilities.
- Update permissions.
- Update reporting relationships.
- Preserve historical records.

Do not abandon active recruitment applications or operational responsibilities.

## XXI-45. POSITION RELEVANCE AND WORKFORCE PLANNING

Integrate with previous position relevance and organisational sustainability directives.

Provide authorised leadership with:

- Current workforce demand.
- Future workforce requirements.
- Underutilised capacity.
- Overloaded teams.
- Open positions.
- Competency shortages.
- Succession requirements.
- Potential internal redeployment.
- Recruitment requirements.
- Financial implications.

Do not automatically terminate employment solely because a forecasting model predicts reduced position relevance.

# PART I — SUPER ADMIN AND EXECUTIVE GOVERNANCE

## XXI-46. CENTRAL WORKFORCE GOVERNANCE CENTRE

Provide curated oversight of:

- Workforce requirements.
- Position proposals.
- Approved requisitions.
- Published vacancies.
- Recruitment sources.
- Applicant records.
- HR allocation.
- Interviews.
- Offers.
- Onboarding.
- Unassigned personnel.
- Pending team acceptance.
- Active assignments.
- Transfers.
- Temporary assignments.
- Reporting relationships.
- Workforce capacity.
- Recruitment expenditure.
- Organisational risks.
- Approval delays.
- Assignment history.

Support filters, organisational graphs, dashboards, search and historical reconstruction.

Do not display all records in one unstructured list.

## XXI-47. RECRUITMENT AND DEPLOYMENT ANALYTICS

Provide verified metrics including:

- Applications by source.
- Unique applicants.
- Applications per vacancy.
- Qualified applicants.
- Screening completion.
- Interview completion.
- Selection rates.
- Offer acceptance.
- Onboarding completion.
- Time to screen.
- Time to interview.
- Time to offer.
- Time to onboard.
- Time to assign.
- Time to receiving-leader acceptance.
- Time to first responsibility.
- Unassigned personnel.
- Departmental workforce demand.
- Internal allocation rate.
- External recruitment rate.
- Recruitment cost.
- HR workload.
- Receiving-manager responsiveness.
- Workforce utilisation.
- Recruitment quality.

Use consistent metric definitions.

Do not evaluate HR solely by the number of people recruited.

## XXI-48. DYNAMIC APPROVAL CONFIGURATION

Allow authorised administrators to configure:

- Who may request personnel.
- Who may create proposed positions.
- Who may prepare job descriptions.
- Who may approve requisitions.
- Who may publish approved vacancies.
- Who may import applicants.
- Who may conduct interviews.
- Who may issue offers.
- Who may complete onboarding.
- Who may assign personnel.
- Who may accept team assignments.
- Who may approve transfers.
- Who may activate operational access.

Support delegated authority, effective dates, financial thresholds and organisational scopes.

Do not hardcode universal permissions for every manager or HR employee.

# PART J — SECURITY, INTEGRATION AND IMPLEMENTATION

## XXI-49. PRIVACY AND LEGAL GOVERNANCE

Apply all preceding employment, privacy, confidentiality and security requirements.

Maintain appropriate applicant notices, lawful processing, retention, correction and deletion procedures.

Protect sensitive applicant and employee information.

Do not use irrelevant sensitive characteristics for automated recruitment or assignment decisions.

Require appropriate human review of material employment decisions.

Preserve applicable employment obligations during onboarding, assignment and transfer.

## XXI-50. UNIVERSAL API AND SDK INTEGRATION

Expose central workforce demand, recruitment, onboarding and assignment services through the existing Developer Console.

Support:

- Workforce requirement APIs.
- Position proposal APIs.
- Requisition approval APIs.
- Job publication APIs.
- Applicant intake APIs.
- Bulk import APIs.
- Interview scheduling APIs.
- Offer management APIs.
- Onboarding APIs.
- Assignment APIs.
- Team acceptance APIs.
- Transfer APIs.
- Employee activation events.
- Workforce availability APIs.
- Webhooks.
- SDKs.
- Reusable frontend components.
- Embeddable recruitment interfaces.

Allow all existing and future EduRankAI businesses to consume the same infrastructure.

Maintain application scopes and legal-entity isolation.

## XXI-51. PERFORMANCE AND SCALABILITY

Support substantial growth in:

- Recruitment requisitions.
- Published vacancies.
- Applicant records.
- Recruitment documents.
- Employee records.
- Organisational positions.
- Teams.
- Assignments.
- Reporting relationships.
- Concurrent HR operations.

Use appropriate indexing, pagination, virtualised assignment boards, durable queues, asynchronous imports, transactional updates, caching and search infrastructure.

Do not load the entire organisational workforce into a browser simultaneously.

Validate actual scalability through load testing.

## XXI-52. MANDATORY END-TO-END TESTING

Test complete workflows involving independent accounts for:

- Departmental leader.
- Manager.
- HR personnel.
- Applicant.
- Technical interviewer.
- Receiving leader.
- Employee.
- Finance authority.
- Super Admin.

Mandatory scenarios:

- Workforce requirement creation.
- Position proposal.
- Job description creation.
- HR approval.
- Financial approval.
- Delegated job publication.
- External applicant import.
- Bulk applicant import.
- Resume extraction.
- Duplicate detection.
- Existing applicant registration.
- Secure identity linking.
- Multiple applications.
- Automatic HR allocation.
- Interview scheduling.
- Offer approval.
- Offer acceptance.
- Document verification.
- HR-controlled onboarding.
- Personnel pool creation.
- Drag-and-drop team assignment.
- Bulk assignment.
- Invalid assignment rejection.
- Receiving-leader acceptance.
- Personnel acknowledgement.
- Position activation.
- Reporting relationship activation.
- Permission activation.
- Group membership.
- Calendar activation.
- Initial task allocation.
- Cross-functional assignment.
- Team transfer.
- Handover.
- Access revocation.
- Cross-business isolation.
- Recruitment analytics.
- Audit integrity.

Test both authorised and unauthorised operations.

Use synthetic data for destructive and high-risk tests.

## XXI-53. COMPLETE PREVIOUS DIRECTIVES

Audit all twenty-one master directives.

Update:

docs/enterprise-os/MASTER_SPECIFICATION.md
docs/enterprise-os/REQUIREMENT_TRACEABILITY.md
docs/enterprise-os/IMPLEMENTATION_STATUS.md
docs/enterprise-os/ARCHITECTURAL_DECISIONS.md
docs/enterprise-os/SESSION_HANDOVER.md

Complete outstanding requirements from Directives I–XX.

Implement actual database schemas, migrations, backend services, frontend interfaces, scheduled automation, APIs, SDKs, authorisation policies and tests.

Do not merely create documentation or decorative interfaces.

Do not claim production completion without actual verification.

## FINAL EXECUTION COMMAND

Establish one unified workforce lifecycle across the entire EduRankAI ecosystem.

Departmental authorities must be able to identify and request workforce requirements.

Authorised managers must be able to prepare positions and job descriptions.

HR must validate and approve recruitment requisitions.

Approved vacancies must be publishable through authorised channels.

Applicants from multiple sources must enter one central recruitment system.

Candidates may register independently, but onboarding must remain under the respective authorised HR.

Eligible personnel must be assignable through an intuitive visual Workforce Assignment Desk.

Receiving leaders must accept and assume responsibility for assigned personnel.

Approved assignments must activate appropriate organisational relationships, permissions, workbenches, communication groups and operational responsibilities.

All recruitment, onboarding, assignment and leadership responsibilities must be time-bound and traceable.

Every organisational requirement must have an accountable authority.

Every approved position must have a defined purpose.

Every applicant must have a traceable application.

Every employee must have an authorised engagement.

Every team assignment must have an accountable receiving authority.

Every operational permission must originate from an authorised position or assignment.

Complete all outstanding previous directives and integrate this expanded Directive XXI into the existing Enterprise Operating System.

Begin actual implementation now.

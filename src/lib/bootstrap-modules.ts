// THE ONE LIST OF MODULES THAT CREATE THEIR OWN TABLES.
//
// This platform has no migration runner: each module creates its own tables the first time somebody
// opens it, so an unvisited module's first real user is the one who discovers the table is missing.
// Two surfaces exist to do them all deliberately — POST /api/admin/ops/bootstrap and the
// "Create module tables" button on /admin/setup — and until 2026-08-24 EACH OF THEM CARRIED ITS OWN
// COPY OF THE LIST.
//
// They had already drifted, in the direction that shows least and hurts most: the endpoint ran
// twenty-five modules, and the BUTTON — the only one of the two an operator can reach without
// pasting fetch() into DevTools — ran thirteen. Sign-in's four tables, the LMS, the daily report,
// learning progress and the clock-out checks were creatable by API and not by console. The button's
// own label promised what it could not do for half the list, which is the same defect as an empty
// state that overclaims.
//
// So the list lives here and both import it. A module added in one place is added in both, and
// neither surface can quietly fall behind again.
//
// EVERY ENTRY CAN BE RUN TWICE WITH THE SAME RESULT, AND NONE OF THEM DELETES OR RETYPES ANYTHING.
// Almost every statement is CREATE ... IF NOT EXISTS or ADD COLUMN IF NOT EXISTS. The few that are
// not are each listed with its reason in src/lib/bootstrap-modules.test.ts, which fails the moment a
// new one appears: a NOT NULL relaxed, a column default, an index replaced by a wider one only after
// the wider one exists, a guard trigger re-created, and the seed rows and the order backfill some
// modules write the first time they run.

import { compareWithLive, SchemaRepair, type LiveShape } from '@/lib/schema-repair';

export interface BootstrapModule {
  /** What the operator sees when this one fails. */
  name: string;
  /** The import that triggers the module's own bootstrap. */
  run: () => Promise<unknown>;
}

// ORDER IS NOT DECORATION IN THE LAST THIRD OF THIS LIST. A table that REFERENCES another cannot be
// created before it, and these ensures each run their statements in one sequence that stops at the
// first failure — so a dependency that runs afterwards fails and takes its whole batch with it.
// Where order matters it is stated on the entry.
export const BOOTSTRAP_MODULE_LIST: BootstrapModule[] = [
  { name: 'auth-registry', run: async () => (await import('@/lib/auth/registry')).ensureRegistrySchema() },
  { name: 'rbac', run: async () => (await import('@/lib/rbac/store')).ensureRbacSchema() },
  { name: 'observability-health', run: async () => (await import('@/lib/observability-health')).ensureObservabilitySchema() },
  { name: 'feature-flags', run: async () => (await import('@/lib/observability')).ensureFlagSchema() },
  { name: 'knowledge-sync', run: async () => (await import('@/lib/knowledge-sync')).ensureSyncSchema() },
  { name: 'mail', run: async () => (await import('@/lib/mail')).ensureMailSchema() },
  // Discovery. Both its tables are read by /aquintutor/search and /admin/search, and created by
  // nothing else on this deployment -- see db/search-index-schema.sql.
  { name: 'search-index', run: async () => (await import('@/lib/search-index')).ensureSearchSchema() },
  // AUTHENTICATION. Added 2026-08-24, when registering these tables in BOOTSTRAP_MODULES turned
  // "we cannot tell" into /api/health reporting three module tables not yet created. The whole
  // sign-in subsystem was outside this list, so the one button an operator has for "create what is
  // missing" could not create any of it.
  //
  // Each of these four memoises its own bootstrap in a module-level flag, and that flag used to be
  // set even when production had refused the DDL — so a caller would get an instant return and
  // report ok:true over tables that were never created. They now latch only on a run that was
  // permitted to create something, which is what makes pressing the button mean anything.
  { name: 'auth-totp', run: async () => (await import('@/lib/auth/twofactor')).ensureTwoFactorSchema() },
  { name: 'auth-second-step', run: async () => (await import('@/lib/auth/two-factor')).ensureSecondStepSchema() },
  { name: 'auth-passkeys', run: async () => (await import('@/lib/auth/webauthn')).ensurePasskeySchema() },
  { name: 'auth-recovery', run: async () => (await import('@/lib/auth/recovery')).ensureRecoverySchema() },
  // The erasure RECORD, not the erasure. Its table had no exported ensure until now, so its only
  // creator was somebody's first face deletion — the one moment you least want to find it missing.
  { name: 'face-erasure-log', run: async () => (await import('@/lib/auth/face-erasure')).ensureFaceErasureSchema() },
  // THE FOUR THAT WERE MONITORED BUT NOT CREATABLE. /api/health has reported on these for a while
  // and nothing could make any of them, so the button's own label — "create the missing tables now"
  // — was a promise it could not keep for a quarter of the list it verifies against.
  { name: 'daily-report', run: async () => (await import('@/lib/daily-report')).ensureDailyReportSchema() },
  { name: 'learning-progress', run: async () => (await import('@/lib/learning-progress')).ensureLearningProgressSchema() },
  { name: 'clock-out-checks', run: async () => (await import('@/lib/attendance-verify-clockout')).ensureClockOutSchema() },
  { name: 'lms', run: async () => (await import('@/lib/lms/schema')).ensureLmsSchema() },
  // HIRING DECISION SUPPORT AND THE CAPABILITY SPINE IT READS, ADDED 2026-08-24.
  //
  // WHY: /admin/applications/[id]/decision refused to record a real decision in production with
  // relation "hiring_decisions" does not exist. That table's only creator is
  // ensureHiringDecisionSchema(), and src/lib/hiring-decision.ts shipped on 2026-08-23, the same day
  // production stopped running request-path DDL — so it has never been created on the live database
  // and this button, the one control an operator has for "create what is missing", could not create
  // it either.
  //
  // ORDER MATTERS HERE, WHICH IS UNUSUAL FOR THIS LIST. hr_role_requirements and hr_skill_relations
  // both REFERENCE hr_skills, and ensureSpineSchema() runs its CREATEs in one sequence that stops at
  // the first failure — so the skill catalogue is created first, then the spine, then the decision
  // table. Run the other way round, the spine's later statements fail and the failure is silent.
  //
  // AND hr-lifecycle COMES BEFORE THE CATALOGUE, WHICH IS NEW AND IS NOT COSMETIC.
  // ensurePerformanceSchema() sends 48 statements as ONE batch and the first of them is
  // ALTER TABLE hr_employee_goals ADD COLUMN. That table belongs to hr-lifecycle. If it does not
  // exist the batch fails on its first statement and NOTHING in it is created — including hr_skills
  // and hr_employee_skills, which have no connection to goals at all. ensurePerformanceSchema does
  // await ensureLifecycleSchema() itself, but that await goes through ensureOnce, which SWALLOWS: a
  // failure there returns as success and the batch runs anyway against a table that was never made.
  // Listing it as a module of its own is what puts that failure on the screen under its own name,
  // instead of surfacing as a confusing error about goals from a module about skills.
  { name: 'hr-lifecycle', run: async () => (await import('@/lib/hr-lifecycle')).ensureLifecycleSchema() },
  { name: 'capability-catalogue', run: async () => (await import('@/lib/performance-schema')).ensurePerformanceSchema() },
  { name: 'person-spine', run: async () => (await import('@/lib/person-spine')).ensureSpineSchema() },
  { name: 'capability-readings', run: async () => (await import('@/lib/match')).ensureMatchSchema() },
  { name: 'hiring-decision', run: async () => (await import('@/lib/hiring-decision')).ensureHiringDecisionSchema() },
  // THE HR INTELLIGENCE DESK AND ITS ACCESS LOG. Registered 2026-08-29, and the same story as
  // hiring-decision above: six hri_* tables whose only creator is ensureHrIntelSchema(), named in no
  // db/*.sql, so on a deployment that refuses request-path DDL they have never been created and the
  // one button an operator has for "create what is missing" could not create them either.
  //
  // IT IS THE ACCESS LOG THAT MAKES THIS URGENT RATHER THAN UNTIDY. recordAccess() writes the row
  // that says who opened somebody's development record and why, and /admin/hr/intelligence/[id]
  // refuses to assemble anything when that write fails — correctly, because an unlogged read of a
  // person's record is not offered as a fallback. So a missing hri_access_log does not degrade the
  // feature, it closes it, and the sentence the operator gets says the access could not be recorded
  // without saying that the table it would go in does not exist.
  //
  // NO ORDER DEPENDENCY. The only REFERENCES inside this module point at hri_development_plans,
  // which its own DDL creates first; nothing here references another module's table.
  { name: 'hr-intelligence', run: async () => (await import('@/lib/hr-intelligence/schema')).ensureHrIntelSchema() },
  // EMPLOYEE ID CARDS. One table, no REFERENCES, so no order dependency. Read by /portal/employee/id-card,
  // /admin/hr/id-cards and the public /verify/id/<token>; created by nothing else in production.
  { name: 'hr-id-cards', run: async () => (await import('@/lib/hr/id-card')).ensureIdCardSchema() },
  // The completion engine's one state table (no REFERENCES). Read by /admin/hr/completions, the
  // lead's review page and the daily /api/cron/engagement-completion.
  { name: 'hr-engagement-completions', run: async () => (await import('@/lib/hr/completion-engine')).ensureCompletionSchema() },
  // SAMARTH: eight tables, no REFERENCES and no ALTER, one batch. Read by /samarth/* and /admin/samarth/*.
  // Also in db/samarth-schema.sql for a hand run.
  { name: 'samarth', run: async () => (await import('@/lib/samarth/schema')).ensureSamarthSchema() },
  // HR documents register: one table, no REFERENCES. Read by /admin/hr/documents and the public
  // /verify/document/<serial>. Also in db/hr-documents-schema.sql for a hand run.
  { name: 'hr-documents', run: async () => (await import('@/lib/hr/hr-documents-store')).ensureHrDocumentsSchema() },
  // Additional roles: one table, no REFERENCES. Read by /admin/hr/promotions and the HR documents desk.
  { name: 'hr-additional-roles', run: async () => (await import('@/lib/hr/additional-roles')).ensureAdditionalRolesSchema() },
  // Conduct flags and formal warnings (hr_employee_flags, hr_conduct_notices). The flag table had no
  // creator that runs in production, so raising a flag or issuing a warning failed there.
  { name: 'hr-conduct', run: async () => (await import('@/lib/hr/conduct-notices')).ensureConductSchema() },
  // External learning library: six xl_* tables, no REFERENCES. Read by /admin/courses/external and /portal/courses/external.
  { name: 'external-learning', run: async () => (await import('@/lib/external-learning')).ensureExternalLearningSchema() },
  // The Organization Graph: reporting lines and department heads (org_relationships) plus teams and
  // positions. setReportingLine() writes the graph FIRST and stops if it cannot, so on a deployment
  // without these tables no reporting manager could be recorded from an employee record at all.
  // CREATE TABLE/INDEX IF NOT EXISTS only; no REFERENCES to tables outside the module.
  { name: 'org-graph', run: async () => (await import('@/lib/org-graph-schema')).ensureOrgGraphSchema() },
  // HORIZON governance: four tables (hgov_*), CREATE TABLE/INDEX IF NOT EXISTS only, no REFERENCES.
  // Their ensure always existed in src/lib/horizon/governance/schema.ts but was never registered here,
  // so /admin/setup listed them as "this button cannot make them" and the only way to create them was
  // a hand-run psql. db/horizon-governance-schema.sql is the same DDL and still works by hand.
  { name: 'horizon-governance', run: async () => (await import('@/lib/horizon/governance/schema')).ensureGovernanceSchema() },
  // THE DECISION REGISTRY (Directive XXII, slice B1): columns, unique indexes and an append-only
  // trigger added to hgov_decision_log, which the entry above creates, so it runs after it. Additive:
  // no row is rewritten, and the one relaxed rule is agreed_with_system becoming optional.
  // Also db/decision-registry.sql for a hand run, and db/decision-registry-rollback.sql to undo it.
  { name: 'decision-registry', run: async () => (await import('@/lib/horizon/governance/schema')).ensureDecisionRegistrySchema() },
  // THE HR PARTNER REGISTER (Directive XXIII, slice J1): hr_partner_assignments and three indexes, no
  // REFERENCES, CREATE TABLE/INDEX IF NOT EXISTS only. Read by /portal/hr/partners, the HR desk's record
  // page and the portal's HR partner card. Also db/hr-partner-register.sql for a hand run, and
  // db/hr-partner-register-rollback.sql to undo it.
  { name: 'hr-partner-register', run: async () => (await import('@/lib/hr/partner-schema')).ensureHrPartnerSchema() },
  // THE REQUIREMENT REGISTRY (Directive XXIII, slice N1): org_requirements, org_requirement_events and
  // org_requirement_links with their indexes, no REFERENCES, CREATE TABLE/INDEX IF NOT EXISTS, then one DO
  // block that switches row security on for the three and takes every privilege on them from the anon and
  // authenticated roles (so the setup button sends this module as one all-or-nothing batch). Read and
  // written by /portal/employee/requirements. Also db/requirement-registry.sql for a hand run, and
  // db/requirement-registry-rollback.sql to undo it.
  { name: 'requirement-registry', run: async () => (await import('@/lib/needs/requirement-schema')).ensureRequirementSchema() },
  // THE ABSENCE SWITCH (the owner, 2026-12-30): hr_absence_switch_settings, hr_absence_switch_offs and
  // hr_absence_switch_warnings with their indexes, no REFERENCES, CREATE TABLE/INDEX IF NOT EXISTS, then one DO
  // block that keeps the three private, as the requirement registry does. Read and written by the nightly
  // /api/cron/hr-sweep, /admin/hr/attendance/absence-switch and /portal/manager/sign-ins. Until it runs the
  // switch says it is not set up and nobody is switched off. Also db/hr-absence-switch.sql for a hand run, and
  // db/hr-absence-switch-rollback.sql to undo it.
  { name: 'hr-absence-switch', run: async () => (await import('@/lib/hr/absence-switch-schema')).ensureAbsenceSwitchSchema() },
  // THE MAIL LOG (the owner, 2026-12-30): mail_inbound_unrouted, one row per message that arrived for an
  // address nobody here holds, with its two indexes, no REFERENCES, CREATE TABLE/INDEX IF NOT EXISTS, then one
  // DO block that keeps it private, as the absence switch does. Written by the inbound poll and the webhook
  // (src/lib/mail-unrouted.ts), read by /admin/mail/log. Until it runs such a message is still not recorded,
  // and the page says the list is not set up. Also db/mail-inbound-unrouted.sql for a hand run, and
  // db/mail-inbound-unrouted-rollback.sql to undo it.
  { name: 'mail-inbound-unrouted', run: async () => (await import('@/lib/mail-log-schema')).ensureMailUnroutedSchema() },
  // COPIES OF EACH PERSON'S MAIL IN THEIR PERSONAL MAILBOX (the owner, 2027-01-01): mail_personal_destinations,
  // mail_personal_copies and mail_personal_copy_settings, with their indexes, CREATE TABLE/INDEX IF NOT EXISTS, then
  // one DO block that keeps the three private, as the mail log does. After 'mail' on purpose: the copies refer to
  // mail_messages. Read and written by /portal/employee/mail/copies, /admin/mail/copies, the inbound poll and
  // /api/mail/copies/flush (src/lib/mail-copies.ts). Until it runs nobody can give a personal address and nothing is
  // copied; even after, nothing is sent until the mailPersonalCopies switch is on. Also db/mail-personal-copies.sql
  // for a hand run, and db/mail-personal-copies-rollback.sql to undo it.
  { name: 'mail-personal-copies', run: async () => (await import('@/lib/mail-copies-schema')).ensureMailCopiesSchema() },
  // EACH PERSON'S NOTICES AT THE SAME PERSONAL ADDRESS (the owner, 2026-12-31): mail_personal_notices, the record of
  // what was sent, with its indexes, and the column notices_from on mail_personal_copy_settings, then one DO block
  // that keeps the record private. After 'mail-personal-copies' on purpose: it adds a column to that module's
  // settings table. It names no notice by a foreign key, so it does not wait on 'notifications'. Written only by the
  // copies run (src/lib/mail-notices.ts). Until it runs no notice is sent and the copies go on as before; even after,
  // nothing is sent until the mailPersonalNotices switch is on. Also db/mail-personal-notices.sql for a hand run,
  // and db/mail-personal-notices-rollback.sql to undo it.
  { name: 'mail-personal-notices', run: async () => (await import('@/lib/mail-notices-schema')).ensureMailNoticesSchema() },
  // LEGAL HOLD. Its three tables (matters, the access log and retention acknowledgements) were created
  // only by ensureLegalHoldSchema() at request time, which production refuses, and no hand-run file
  // carries them. Without legal_access_log no access can be logged, so the held-records page refuses
  // every read: correct, but it had no way to be put right from the console.
  { name: 'legal-hold', run: async () => (await import('@/lib/legal-hold')).ensureLegalHoldSchema() },
  // These two have no exported ensure; a harmless READ triggers the same internal bootstrap.
  { name: 'error-log', run: async () => (await import('@/lib/logger')).recentErrors(1) },
  { name: 'job-queue', run: async () => (await import('@/lib/job-queue')).claimBatch(0) },
  // ===============================================================================================
  // EVERYTHING ELSE A PAGE NEEDS, REGISTERED 2026-12-25
  // ===============================================================================================
  //
  // Request-path DDL has been off in production since 2026-08-23, and each module below creates its
  // tables "the first time somebody opens it". On the live site that first time creates nothing, so
  // any table that only its own module creates is absent there until something else makes it. The
  // health check was already reporting two (aq_calendar_feed and aq_study_plan, behind the learning
  // calendar feed) as refused statements. This list is what lets one press create all of them.
  //
  // REGISTERING A MODULE WHOSE TABLES ALREADY EXIST COSTS NOTHING. The button reads the catalogue
  // first and sends only what is missing (src/lib/schema-repair.ts), so a complete module is a few
  // planned statements and no round trip.
  //
  // THE ORDER IS BY DEPENDENCY: a module that REFERENCES or alters another module's table comes after
  // the module that creates it. src/lib/bootstrap-modules.test.ts runs every entry against a
  // recording stand-in and fails if a table is referenced before it is created.
  //
  // --- Mail ---
  // The product schema owns mail_automations and mail_automation_runs, which the automation entry
  // below alters, so it runs first.
  { name: 'mail-product', run: async () => (await import('@/lib/mail-product/schema')).ensureMailProductSchema() },
  { name: 'mail-drafts', run: async () => (await import('@/lib/mail-drafts')).ensureDraftSchema() },
  { name: 'mail-shared-mailboxes', run: async () => (await import('@/lib/mail-shared')).ensureSharedSchema() },
  // The mail platform adds columns to api_keys and mailapi_messages, so both owners run before it.
  { name: 'api-keys', run: async () => (await import('@/lib/api-keys')).ensureApiKeysSchema() },
  // Runs ensureMailApiSchema() first, because the daily counter references mailapi_orgs.
  { name: 'mail-developer-api', run: async () => (await import('@/lib/mailapi/send')).ensureDailySendsSchema() },
  // The mail platform: 47 mp_* tables. Domains, workspaces and automation all reference them.
  { name: 'mail-platform', run: async () => (await import('@/lib/mailplatform/schema')).ensureMailPlatformSchema() },
  { name: 'mail-domains', run: async () => (await import('@/lib/mailplatform/domains/store')).ensureDomainSchema() },
  { name: 'mail-workspaces', run: async () => (await import('@/lib/mailplatform/saas/pg-store')).ensureSaasSchema() },
  { name: 'mail-automation', run: async () => (await import('@/lib/mailplatform/pg-store')).ensureAutomationSchema() },
  { name: 'mail-event-stream', run: async () => (await import('@/lib/mailplatform/events')).ensureEventStreamSchema() },
  { name: 'mail-benchmarks', run: async () => (await import('@/lib/mailplatform/bench-store')).ensureBenchSchema() },
  { name: 'mail-continuity', run: async () => (await import('@/lib/mailops/continuity-store')).ensureContinuitySchema() },
  // --- People and HR ---
  { name: 'announcements', run: async () => (await import('@/lib/announcements')).ensureAnnouncementSchema() },
  { name: 'recognition', run: async () => (await import('@/lib/recognition')).ensureRecognitionSchema() },
  { name: 'hr-events', run: async () => (await import('@/lib/hr-events')).ensureHrEventsSchema() },
  { name: 'ai-boundary', run: async () => (await import('@/lib/ai-boundary')).ensureBoundarySchema() },
  { name: 'provenance', run: async () => (await import('@/lib/provenance')).ensureProvenanceSchema() },
  { name: 'evidence-graph', run: async () => (await import('@/lib/evidence-graph')).ensureEvidenceGraphSchema() },
  { name: 'skill-ontology', run: async () => (await import('@/lib/skill-ontology')).ensureSkillOntologySchema() },
  { name: 'job-twin', run: async () => (await import('@/lib/job-twin')).ensureJobTwinSchema() },
  { name: 'benefits', run: async () => (await import('@/lib/benefits')).ensureBenefitsSchema() },
  // Exit records alter hr_separations, and settlement reads both.
  { name: 'hr-separations', run: async () => (await import('@/lib/hr-separation')).ensureSeparationSchema() },
  { name: 'hr-exits', run: async () => (await import('@/lib/hr-separation')).ensureExitSchema() },
  { name: 'hr-settlement', run: async () => (await import('@/lib/settlement')).ensureSettlementSchema() },
  { name: 'hr-moves', run: async () => (await import('@/lib/hr-lifecycle')).ensureMoveSchema() },
  { name: 'hr-probation-decisions', run: async () => (await import('@/lib/hr-lifecycle')).ensureProbationDecisionSchema() },
  { name: 'internship-credit', run: async () => (await import('@/lib/eims-credit')).ensureCreditSchema() },
  { name: 'internship-outcomes', run: async () => (await import('@/lib/eims-outcomes')).ensureOutcomeSchema() },
  { name: 'manager-intelligence', run: async () => (await import('@/lib/manager-intelligence/schema')).ensureManagerIntelligenceSchema() },
  { name: 'intelligence', run: async () => (await import('@/lib/intelligence/schema')).ensureIntelligenceSchema() },
  { name: 'interview-intelligence', run: async () => (await import('@/lib/interview-intelligence')).ensureInterviewIntelSchema() },
  { name: 'fusion', run: async () => (await import('@/lib/fusion/schema')).ensureFusionSchema() },
  { name: 'foundational-record', run: async () => (await import('@/lib/foundational/schema')).ensureFoundationalSchema() },
  // HORIZON. Its core schema holds the consent record the application form writes on every
  // application, and the four after it reference the core.
  { name: 'horizon', run: async () => (await import('@/lib/horizon/schema')).ensureHorizonSchema() },
  { name: 'horizon-intake', run: async () => (await import('@/lib/horizon/intake/schema')).ensureHorizonIntakeSchema() },
  { name: 'horizon-interpretation', run: async () => (await import('@/lib/horizon/interpretation/store')).ensureHorizonInterpretationSchema() },
  { name: 'horizon-feedback', run: async () => (await import('@/lib/horizon/feedback/schema')).ensureHorizonFeedbackSchema() },
  { name: 'horizon-signals', run: async () => (await import('@/lib/horizon/signal-engine')).ensureSignalEngineSchema() },
  // --- Learning ---
  { name: 'programmes', run: async () => (await import('@/lib/aquin-programs')).ensureProgramsSchema() },
  { name: 'competencies', run: async () => (await import('@/lib/aquin-competencies')).ensureCompetencySchema() },
  { name: 'enrolment-events', run: async () => (await import('@/lib/enrolment')).ensureEnrolmentSchema() },
  { name: 'credentials', run: async () => (await import('@/lib/credential')).ensureCredentialSchema() },
  { name: 'credential-store', run: async () => (await import('@/lib/credential-store')).ensure() },
  { name: 'calendar', run: async () => (await import('@/lib/calendar')).ensureCalendarSchema() },
  { name: 'learning-calendar', run: async () => (await import('@/lib/aquintutor-calendar')).ensureCalendarSchema() },
  { name: 'course-community', run: async () => (await import('@/lib/edu-community')).ensureCommunitySchema() },
  { name: 'learning-notices', run: async () => (await import('@/lib/edu-notify')).ensureNotifySchema() },
  { name: 'render-policy', run: async () => (await import('@/lib/render-policy')).ensureRenderSchema() },
  { name: 'render-profile', run: async () => (await import('@/lib/render-profile')).ensureProfileSchema() },
  { name: 'offline-packages', run: async () => (await import('@/lib/offline-package')).ensureOfflineSchema() },
  // proctoring adds a column to edu_attempts, which assessment creates.
  { name: 'assessment', run: async () => (await import('@/lib/assessment')).ensureAssessmentSchema() },
  { name: 'proctoring', run: async () => (await import('@/lib/proctor')).ensureProctorSchema() },
  { name: 'class-moderation', run: async () => (await import('@/lib/moderation')).ensureModerationSchema() },
  { name: 'learning-hub', run: async () => (await import('@/lib/hub')).ensureHubSchema() },
  { name: 'admissions', run: async () => (await import('@/lib/admissions')).ensureAdmissionsSchema() },
  { name: 'course-payments', run: async () => (await import('@/lib/course-payments')).ensureCoursePaymentsSchema() },
  { name: 'learning-admin', run: async () => (await import('@/lib/learning-admin')).ensureLearningAdminSchema() },
  // gamification and leagues add columns to xp_events and user_xp, which xp creates.
  { name: 'xp', run: async () => (await import('@/lib/xp')).ensureXpSchema() },
  { name: 'gamification', run: async () => (await import('@/lib/gamification')).ensureGamificationSchema() },
  { name: 'atelier', run: async () => (await import('@/lib/aquintutor-atelier')).ensureAtelierSchema() },
  { name: 'tutor-questions', run: async () => (await import('@/lib/ask-aquin')).ensureTutorSchema() },
  { name: 'board-assessments', run: async () => (await import('@/lib/board-assess')).ensureBoardAssessSchema() },
  { name: 'learner-accounts', run: async () => (await (await import('@/lib/aquin/store')).aquinStore()).ensureSchema() },
  // --- Platform ---
  { name: 'invoices', run: async () => (await import('@/lib/invoices')).ensureInvoiceSchema() },
  { name: 'crm', run: async () => (await import('@/lib/crm')).ensureCrmSchema() },
  { name: 'mentors', run: async () => (await import('@/lib/mentors')).ensureMentorSchema() },
  { name: 'community-feed', run: async () => (await import('@/lib/feed')).ensureFeedSchema() },
  { name: 'safety', run: async () => (await import('@/lib/safety')).ensureSafetySchema() },
  { name: 'plugins', run: async () => (await import('@/lib/plugins/store')).ensurePluginSchema() },
  { name: 'key-register', run: async () => (await import('@/lib/crypto/keys')).ensureCryptoSchema() },
  { name: 'security-signals', run: async () => (await import('@/lib/security/signals')).ensureSecuritySchema() },
  // --- The rest ---
  //
  // Most of these are expected to exist already, from before request-path DDL was switched off.
  // Expected is not the same as checked, and an entry costs nothing when its tables are there.
  { name: 'account-credit', run: async () => (await import('@/lib/account-credit')).ensureCreditSchema() },
  { name: 'activity-feed', run: async () => (await import('@/lib/activity-feed')).ensureActivitySchema() },
  { name: 'activity-log', run: async () => (await import('@/lib/activity-log')).ensureActivityLogSchema() },
  { name: 'ai-tutor', run: async () => (await import('@/lib/ai-tutor')).ensureTutorConversationSchema() },
  { name: 'app-settings', run: async () => (await import('@/lib/app-settings')).ensureAppSettingsSchema() },
  { name: 'applicant-location', run: async () => (await import('@/lib/applicant-location')).ensureLocationSchema() },
  { name: 'applicant-profile', run: async () => (await import('@/lib/applicant-profile')).ensureApplicantProfileSchema() },
  { name: 'application-appeals', run: async () => (await import('@/lib/application-appeals')).ensureAppealsSchema() },
  { name: 'application-intent', run: async () => (await import('@/lib/application-intent')).ensureApplicationIntentsSchema() },
  { name: 'application-sources', run: async () => (await import('@/lib/application-sources')).ensureSourceSchema() },
  { name: 'application-stages', run: async () => (await import('@/lib/application-stages')).ensureStageSchema() },
  { name: 'aquin-immersive', run: async () => (await import('@/lib/aquin-immersive')).ensureImmersiveSchema() },
  { name: 'aquin-partners', run: async () => (await import('@/lib/aquin-partners')).ensurePartnersSchema() },
  { name: 'aquintutor-authoring', run: async () => (await import('@/lib/aquintutor-authoring')).ensureAquintutorAuthoringSchema() },
  { name: 'aquintutor-learn', run: async () => (await import('@/lib/aquintutor-learn')).ensureLearnSchema() },
  { name: 'aquintutor-research', run: async () => (await import('@/lib/aquintutor-research')).ensureResearchSchema() },
  { name: 'aquintutor-share', run: async () => (await import('@/lib/aquintutor-share')).ensureShareSchema() },
  { name: 'aquintutor-srs', run: async () => (await import('@/lib/aquintutor-srs')).ensureSrsSchema() },
  { name: 'assets', run: async () => (await import('@/lib/assets')).ensureAssetSchema() },
  { name: 'attendance', run: async () => (await import('@/lib/attendance-schema')).ensureAttendanceSchema() },
  { name: 'attendance-verify', run: async () => (await import('@/lib/attendance-verify')).ensureFaceVerifySchema() },
  { name: 'attendance-working-time', run: async () => (await import('@/lib/attendance-schema')).ensureWorkingTimeSchema() },
  { name: 'board-session', run: async () => (await import('@/lib/board-session')).ensureBoardSessionSchema() },
  { name: 'breakout', run: async () => (await import('@/lib/breakout')).ensureBreakoutSchema() },
  { name: 'broadcast', run: async () => (await import('@/lib/broadcast')).ensureBroadcastSchema() },
  { name: 'campus-ambassadors', run: async () => (await import('@/lib/campus-ambassadors')).ensureCaSchema() },
  { name: 'career-intel', run: async () => (await import('@/lib/career-intel/store')).ensureCareerIntelSchema() },
  { name: 'certificates', run: async () => (await import('@/lib/certificates')).ensureCertificateSchema() },
  { name: 'chat', run: async () => (await import('@/lib/chat-schema')).ensureChatSchema() },
  { name: 'classrooms', run: async () => (await import('@/lib/classrooms')).ensureClassroomSchema() },
  { name: 'community', run: async () => (await import('@/lib/community')).ensureCommunitySchema() },
  { name: 'content-crud', run: async () => (await import('@/lib/content-crud')).ensureContentCrudSchema() },
  { name: 'contracts', run: async () => (await import('@/lib/contracts')).ensureContractSchema() },
  { name: 'course-pricing', run: async () => (await import('@/lib/course-pricing')).ensureCoursePricingSchema() },
  { name: 'course-sessions', run: async () => (await import('@/lib/course-sessions')).ensureCourseSessionSchema() },
  { name: 'course-waiver', run: async () => (await import('@/lib/course-waiver')).ensureCourseWaiverSchema() },
  { name: 'credit-ledger', run: async () => (await import('@/lib/credit-ledger')).ensureTermColumns() },
  { name: 'credit-week-ledger', run: async () => (await import('@/lib/credit-week-ledger')).ensureCreditWeekSchema() },
  { name: 'documents', run: async () => (await import('@/lib/documents')).ensureDocumentSchema() },
  { name: 'edu-runtime', run: async () => (await import('@/lib/edu-runtime')).ensureRuntimeSchema() },
  { name: 'eims-activity', run: async () => (await import('@/lib/eims-activity')).ensureActivitySchema() },
  { name: 'eims-evidence', run: async () => (await import('@/lib/eims-evidence')).ensureEvidenceSchema() },
  { name: 'eims-programme', run: async () => (await import('@/lib/eims-programme')).ensureProgrammeSchema() },
  { name: 'eims-schedule', run: async () => (await import('@/lib/eims-schedule')).ensureScheduleSchema() },
  { name: 'eims-workload', run: async () => (await import('@/lib/eims-workload')).ensureWorkloadSchema() },
  { name: 'employee-tasks', run: async () => (await import('@/lib/employee-tasks')).ensureTaskSchema() },
  // THE TIME ALLOWED FOR A TASK (the owner, 2026-12-30; directive I.4): four columns on employee_tasks and
  // employee_task_duration_changes, the record of every setting. After employee-tasks on purpose, because
  // it alters that table. Until it runs the board creates tasks as before and says the time allowed is not
  // switched on yet. Also db/task-durations.sql for a hand run, and db/task-durations-rollback.sql.
  { name: 'task-durations', run: async () => (await import('@/lib/task-duration-schema')).ensureTaskTimeSchema() },
  // ASKING FOR MORE TIME ON A TASK (the owner, 2026-12-30; directive I.11.4 and II.5): one table,
  // employee_task_time_requests, with at most one open request per task. After task-durations on purpose:
  // an approval writes the time allowed and its record, so the request table is useful only once those are
  // there. Until it runs each task page says asking for more time is not switched on yet. Also
  // db/task-time-requests.sql for a hand run, and db/task-time-requests-rollback.sql.
  { name: 'task-time-requests', run: async () => (await import('@/lib/task-time-request-schema')).ensureTaskTimeRequestSchema() },
  // THE TIME WORKED ON A TASK (the owner, 2026-12-30; directive I.5, I.6 and I.8): one table,
  // employee_task_time_entries, with at most one running timer per person. After task-durations on purpose: a
  // task's page reads the time allowed to say how much of it is left. Until it runs each task page says
  // recording time worked is not switched on yet. Also db/task-work-time.sql for a hand run, and
  // db/task-work-time-rollback.sql.
  { name: 'task-work-time', run: async () => (await import('@/lib/task-work-time-schema')).ensureTaskWorkTimeSchema() },
  // A SUGGESTED TIME FROM FINISHED WORK (the owner, 2026-12-30; directive I.11.1, I.11.2 and III.5.3): seven
  // columns on employee_task_duration_changes, the suggestion each setting was made with and the reason for a
  // first time allowed outside it. After task-durations on purpose, because it alters that record, and after
  // task-work-time, whose entries a suggestion is worked out from. Until it runs the time allowed is set as
  // before, with no suggestion. Also db/task-estimates.sql for a hand run, and db/task-estimates-rollback.sql.
  { name: 'task-estimates', run: async () => (await import('@/lib/task-estimate-schema')).ensureTaskEstimateSchema() },
  { name: 'expenses', run: async () => (await import('@/lib/expenses')).ensureExpenseSchema() },
  { name: 'fee-waiver', run: async () => (await import('@/lib/fee-waiver')).ensureFeeWaiverSchema() },
  { name: 'fee-waiver-coupons', run: async () => (await import('@/lib/fee-waiver-coupons')).ensureCouponSchema() },
  { name: 'founder', run: async () => (await import('@/lib/founder')).ensureFounderSchema() },
  { name: 'friends', run: async () => (await import('@/lib/friends')).ensureFriendSchema() },
  { name: 'hei-editorial', run: async () => (await import('@/lib/hei-editorial')).ensureHeiEditorialSchema() },
  { name: 'helpdesk', run: async () => (await import('@/lib/helpdesk')).ensureHelpdeskSchema() },
  { name: 'hire-completion', run: async () => (await import('@/lib/hire-completion')).ensureHireHandoffSchema() },
  { name: 'hiring-invitations', run: async () => (await import('@/lib/hiring/invitations')).ensureInvitationSchema() },
  { name: 'hr-bgv', run: async () => (await import('@/lib/hr-bgv')).ensureBgvSchema() },
  { name: 'hr-classification', run: async () => (await import('@/lib/hr-classification')).ensureClassificationSchema() },
  // The register of HR desk roles given automatically when a People & Talent hire's onboarding is
  // completed. No REFERENCES. Until it exists no such role is given, and the screen says so.
  { name: 'hr-desk-grants', run: async () => (await import('@/lib/workforce/desk-role-grant')).ensureDeskGrantSchema() },
  { name: 'hr-flags', run: async () => (await import('@/lib/hr-flags')).ensureFlagsSchema() },
  { name: 'hr-leave', run: async () => (await import('@/lib/hr-leave')).ensureLeaveSchema() },
  { name: 'hr-onboarding', run: async () => (await import('@/lib/hr-onboarding')).ensureOnboardingDocsSchema() },
  { name: 'hr-requisition', run: async () => (await import('@/lib/hr-requisition')).ensureRequisitionSchema() },
  // Not a table: the hr_staff label on the users.role enum, so the HR staff role can be given on
  // /admin/users without anybody running db/hr-staff-role.sql by hand. Throws when it did not land.
  { name: 'hr-staff-role', run: async () => (await import('@/lib/auth/role-labels')).ensureRoleLabels() },
  { name: 'hr-support', run: async () => (await import('@/lib/hr-support')).ensureHrSupportSchema() },
  { name: 'hr-wallet', run: async () => (await import('@/lib/hr-wallet')).ensureWalletSchema() },
  { name: 'huddle-session', run: async () => (await import('@/lib/huddle-session')).ensureHuddleSchema() },
  { name: 'i18n', run: async () => (await import('@/lib/i18n')).ensureI18nSchema() },
  { name: 'interview-feedback', run: async () => (await import('@/lib/interview-feedback')).ensurePanelSchema() },
  { name: 'kernel', run: async () => (await import('@/lib/kernel/schema')).ensureKernelSchema() },
  { name: 'knowledge-base', run: async () => (await import('@/lib/knowledge-base')).ensureKnowledgeSchema() },
  { name: 'leagues', run: async () => (await import('@/lib/leagues')).ensureLeagueSchema() },
  { name: 'lesson-video', run: async () => (await import('@/lib/lesson-video')).ensureLessonVideoColumns() },
  { name: 'llm', run: async () => (await import('@/lib/llm/gateway')).ensureLlmSchema() },
  { name: 'loans', run: async () => (await import('@/lib/loans')).ensureLoanSchema() },
  { name: 'lti', run: async () => (await import('@/lib/lti')).ensureLtiSchema() },
  { name: 'mail-advanced', run: async () => (await import('@/lib/mail-advanced')).ensureMailAdvancedSchema() },
  { name: 'mail-campaigns', run: async () => (await import('@/lib/mail-campaigns')).ensureCampaignSchema() },
  { name: 'mail-contacts', run: async () => (await import('@/lib/mail-contacts')).ensureContactSchema() },
  { name: 'mail-groups', run: async () => (await import('@/lib/mail-groups')).ensureMailGroupsSchema() },
  { name: 'mail-imap', run: async () => (await import('@/lib/mail-imap')).ensureImapSchema() },
  { name: 'mail-search', run: async () => (await import('@/lib/mail-search')).ensureSearchSchema() },
  { name: 'mail-threading', run: async () => (await import('@/lib/mail-threading')).ensureThreadingSchema() },
  { name: 'mailgov', run: async () => (await import('@/lib/mailgov/schema')).ensureGovernanceSchema() },
  { name: 'mailint', run: async () => (await import('@/lib/mailint/schema')).ensureMailIntSchema() },
  { name: 'meet', run: async () => (await import('@/lib/meet-schema')).ensureMeetSchema() },
  { name: 'mind', run: async () => (await import('@/lib/mind/store')).ensureMindSchema() },
  { name: 'network', run: async () => (await import('@/lib/network')).ensureNetworkSchema() },
  { name: 'notifications', run: async () => (await import('@/lib/notifications-schema')).ensureNotificationsSchema() },
  { name: 'offer-verification', run: async () => (await import('@/lib/offer-verification')).ensureVerificationSchema() },
  { name: 'onboarding-journey', run: async () => (await import('@/lib/onboarding-journey')).ensureJourneySchema() },
  { name: 'onboarding-journey-engagement', run: async () => (await import('@/lib/onboarding-journey')).ensureJourneyEngagementSchema() },
  { name: 'org-assignment', run: async () => (await import('@/lib/org-assignment')).ensureManagerColumn() },
  { name: 'partner-payouts', run: async () => (await import('@/lib/partner-payouts')).ensurePayoutSchema() },
  { name: 'payment-effects', run: async () => (await import('@/lib/payment-effects')).ensurePaymentEffectColumns() },
  { name: 'payroll', run: async () => (await import('@/lib/payroll')).ensurePayrollSchema() },
  { name: 'payroll-bonuses', run: async () => (await import('@/lib/payroll-bonuses')).ensureBonusSchema() },
  { name: 'procurement', run: async () => (await import('@/lib/procurement')).ensureProcurementSchema() },
  { name: 'profile', run: async () => (await import('@/lib/profile')).ensureProfileSchema() },
  { name: 'projects', run: async () => (await import('@/lib/projects')).ensureProjectSchema() },
  { name: 'recruitment-store', run: async () => (await import('@/lib/recruitment/store')).ensureRecruitmentSchema() },
  // The waitlist of a vacancy whose every seat is held (Recruitment C2). One table, no REFERENCES.
  { name: 'recruitment-waitlist', run: async () => (await import('@/lib/recruitment/waitlist')).ensureWaitlistSchema() },
  // The hiring clock's four tables: settings, posting priorities, extensions and closures. No REFERENCES.
  { name: 'hiring-deadlines', run: async () => (await import('@/lib/recruitment/hiring-deadlines')).ensureHiringDeadlineSchema() },
  { name: 'referrals', run: async () => (await import('@/lib/referrals')).ensureReferralSchema() },
  // request-threads adds columns to visvambhara_access_requests.
  { name: 'visvambhara-access', run: async () => (await import('@/lib/visvambhara-access')).ensureVisvambharaAccessSchema() },
  { name: 'request-threads', run: async () => (await import('@/lib/request-threads')).ensureRequestThreadSchema() },
  { name: 'resume', run: async () => (await import('@/lib/resume')).ensureResumeSchema() },
  { name: 'role-aicte', run: async () => (await import('@/lib/role-aicte')).ensureRoleAicteColumns() },
  { name: 'role-products', run: async () => (await import('@/lib/role-products')).ensureRoleProductColumn() },
  { name: 'role-security', run: async () => (await import('@/lib/role-security')).ensureRoleSecurityColumn() },
  { name: 'site-switches', run: async () => (await import('@/lib/feature-flags')).ensureFeatureFlagSchema() },
  { name: 'student-settings', run: async () => (await import('@/lib/student-settings')).ensureSettingsSchema() },
  { name: 'study-abroad', run: async () => (await import('@/lib/study-abroad')).ensureStudyAbroadSchema() },
  { name: 'submissions', run: async () => (await import('@/lib/submissions')).ensureSubmissionsSchema() },
  { name: 'talent-pool', run: async () => (await import('@/lib/talent-pool')).ensureTalentPoolSchema() },
  { name: 'tool-pass', run: async () => (await import('@/lib/tool-pass')).ensureToolPassSchema() },
  { name: 'universal-certificates', run: async () => (await import('@/lib/universal-certificates')).ensureUniversalCertSchema() },
  { name: 'wellness', run: async () => (await import('@/lib/wellness')).ensureWellnessSchema() },
  { name: 'work-groups', run: async () => (await import('@/lib/work-groups')).ensureWorkGroupSchema() },
  { name: 'workflow', run: async () => (await import('@/lib/workflow-schema')).ensureWorkflowSchema() },
  { name: 'xscale', run: async () => (await import('@/lib/xscale/schema')).ensureXscaleSchema() },
  // --- Tables only a page creates ---
  //
  // Some tables and columns are defined nowhere but inline in the page or API route that uses them,
  // with no function to call. db/page-owned-tables.sql holds a copy of each, and it is bundled as
  // text so this button can send it. src/lib/page-owned-tables.test.ts fails if a copy stops
  // matching the file it names.
  {
    name: 'page-owned-tables',
    run: async () => {
      const { runGuardedDdl } = await import('@/lib/ensure-once');
      const text = (await import('../../db/page-owned-tables.sql?raw')).default;
      await runGuardedDdl(text);
    },
  },
];

/** One module's outcome, in the shape both surfaces report. */
export interface BootstrapOutcome {
  module: string;
  ok: boolean;
  /** The real Postgres reason (e.cause.message), never the failed SQL. */
  error?: string;
  /** True when this module was refused by a connection an EARLIER module poisoned, then retried. */
  retriedAfterSweep?: boolean;
  /**
   * The tables (and their columns) this module asked for, when the run had a SchemaRepair in scope.
   * summariseRepair() compares them with the database after the run.
   */
  wanted?: Record<string, string[]>;
}

const reason = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

/**
 * Run every module bootstrap, in order, and report honestly what each one did.
 *
 * THE CALLER MUST ALREADY BE INSIDE allowingDdl(). This does not open that scope itself, because
 * deciding that an operator asked for DDL is a permission question and belongs at the surface that
 * checked the permission — not in a helper that anything could import.
 *
 * ONE FAILURE IS NOT ALLOWED TO BE REPORTED AS TWENTY. SQLSTATE 25P02 ("current transaction is
 * aborted") says the CONNECTION is unusable, not that this module is wrong; before 2026-08-24 one
 * poisoned connection made every module after it look broken and left the real cause off the screen
 * entirely. Such a module is swept and retried once, and counted as failed only if it fails again on
 * a clean connection.
 *
 * WITH A SchemaRepair IN SCOPE (the button on /admin/setup), each module's held-back statements are
 * sent before the next module starts, so a failure is reported against the module whose statement
 * it was. A statement that failed counts against its module even when the module caught the error
 * and carried on: the operator is owed the reason, and the module's own tolerance is for visitors.
 */
export async function runBootstrapModules(
  modules: BootstrapModule[] = BOOTSTRAP_MODULE_LIST,
): Promise<BootstrapOutcome[]> {
  const { healAbortedTransactions, isAbortedTransaction } = await import('@/lib/db');
  const { ddlApplier } = await import('@/lib/schema-bootstrap');
  const applier = ddlApplier();
  const repair = applier instanceof SchemaRepair ? applier : null;
  const results: BootstrapOutcome[] = [];
  for (const m of modules) {
    // The database stopped answering earlier in this run. Saying these ran would be untrue, and
    // trying each one would only wait out the same failure two hundred times.
    if (repair?.broken) {
      results.push({ module: m.name, ok: false, error: 'not run, because the database could not be read: ' + repair.broken });
      continue;
    }
    let outcome: BootstrapOutcome;
    try {
      await m.run();
      outcome = { module: m.name, ok: true };
    } catch (e: any) {
      // The real Postgres reason is on e.cause; e.message is only the failed SQL. Never swallowed —
      // one module failing must not hide behind the ones that worked.
      const why = reason(e);
      console.error('[bootstrap] ' + m.name + ' failed:', why);
      if (!isAbortedTransaction(e)) {
        outcome = { module: m.name, ok: false, error: why };
      } else {
        // Not this module's fault. Clear the pool and give it the fair attempt it never had.
        await healAbortedTransactions().catch(() => {});
        try {
          await m.run();
          outcome = { module: m.name, ok: true, retriedAfterSweep: true };
        } catch (e2: any) {
          const why2 = reason(e2);
          console.error('[bootstrap] ' + m.name + ' failed after sweep:', why2);
          outcome = { module: m.name, ok: false, error: why2, retriedAfterSweep: true };
        }
      }
    }
    // What this module left held back is its own and goes now, before the next one starts.
    if (applier) {
      try {
        await applier.flush();
      } catch (e: any) {
        if (outcome.ok) outcome = { ...outcome, ok: false, error: reason(e) };
      }
    }
    if (repair) {
      const failures = repair.takeFailures();
      if (outcome.ok && failures.length) outcome = { ...outcome, ok: false, error: failures.join('; ').slice(0, 400) };
      if (!outcome.ok) console.error('[bootstrap] ' + m.name + ' failed:', outcome.error);
      const wanted = repair.takeWanted();
      if (wanted.size) outcome.wanted = Object.fromEntries(Array.from(wanted, ([t, c]) => [t, Array.from(c)]));
    }
    results.push(outcome);
  }
  // Before the caller's verification query and anything else it renders. Nothing should have
  // poisoned anything; this costs one round trip on the runs where something did.
  await healAbortedTransactions().catch(() => {});
  return results;
}

/** A run of the button, compared with the database as it was before and as it is after. */
export interface RepairSummary {
  /** Tables that did not exist before the run and do now. */
  created: string[];
  /** `table.column` that did not exist before the run and does now. */
  added: string[];
  /** Per module, what it asked for that still does not exist. Only modules with something listed. */
  missing: { module: string; items: string[] }[];
  /** Every table any module asked for. A table in here that is still missing is in `missing`. */
  attempted: Set<string>;
}

/**
 * What the run actually did, read from the database rather than from the modules' own answers.
 *
 * A table two modules both describe is counted once. A table that is missing after the run is listed
 * under every module that asked for it, because each of those modules is incomplete without it.
 */
export function summariseRepair(results: BootstrapOutcome[], before: LiveShape, after: LiveShape): RepairSummary {
  const created = new Set<string>();
  const added = new Set<string>();
  const missing: { module: string; items: string[] }[] = [];
  const attempted = new Set<string>();
  for (const r of results) {
    if (!r.wanted) continue;
    const wanted = new Map(Object.entries(r.wanted).map(([t, c]) => [t, new Set(c)] as [string, Set<string>]));
    for (const t of wanted.keys()) attempted.add(t);
    const c = compareWithLive(wanted, before, after);
    for (const t of c.created) created.add(t);
    for (const t of c.added) added.add(t);
    if (c.missing.length) missing.push({ module: r.module, items: c.missing });
  }
  return { created: Array.from(created), added: Array.from(added), missing, attempted };
}

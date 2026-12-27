// src/lib/horizon/governance/schema.ts — the FOUR tables PATCH 17 owns, created in ONE round trip.
//
// =================================================================================================
// WHY ONLY FOUR, AND WHAT WAS DELETED FROM THIS FILE TO GET THERE
// =================================================================================================
//
// This file first declared eleven tables. Seven of them were duplicates of concepts other HORIZON
// patches already own, and they were written before this patch had read what was in the tree:
//
//   hgov_consent, hgov_consent_events  ->  hzn_consent_event      (src/lib/horizon/intake/consent.ts)
//   hgov_access_log                    ->  hzn_access_log         (src/lib/horizon/schema.ts, written
//                                                                  through visibility.requireAccessLog)
//   hgov_generation_log                ->  hzn_computation        — already the INPUTS -> PROCESSING ->
//                                                                  OUTPUT -> EVIDENCE -> CONFIDENCE ->
//                                                                  TIMESTAMP record, by name
//   hgov_recompute_log                 ->  hzn_recompute_request
//   hgov_feedback_revisions            ->  hzn_feedback_contribution (src/lib/horizon/feedback/*)
//   hgov_recommendation_log            ->  no table: a recommendation is referenced by an opaque
//                                          string, so this patch does not become its owner
//
// A second table for a concept that has one is not a smaller problem than a missing table. It is a
// bigger one: two access logs means the question "who read this record" has two answers and neither
// is complete, and the screen that reads the wrong one is honestly reporting nothing.
//
// WHAT IS LEFT IS WHAT GENUINELY HAS NO OWNER:
//
//   hgov_decision_log      what a NAMED HUMAN decided, and whether they agreed with the system.
//                          hzn_intelligence_result carries a human_review_status; nothing anywhere
//                          carries who decided, why, and whether they departed from the machine.
//   hgov_engine_version    the registry a version string resolves against. report/version.ts pins
//                          one engine's tag in code; nothing records the set, or retires one.
//   hgov_retention_policy  how long each class is kept, what happens then, and the stated basis.
//   hgov_erasure_request   the request, its second approver, its blockers and its report.
//
// EVERY TABLE HERE IS NEW AND PREFIXED `hgov_`. There are no foreign keys out of this namespace, for
// the reason src/lib/horizon/schema.ts already gives: a constraint against a table another patch may
// reshape is a failure in their deploy caused by mine.
//
// APPEND-ONLY WHERE IT MATTERS. hgov_decision_log has no UPDATE and no DELETE path in this module.
// A decision about somebody's employment that can be edited afterwards is not evidence of anything.
import { ensureBatch } from '@/lib/ensure-once';

/**
 * Bump when the DDL changes materially. ensureOnce() memoises on this key for the life of the
 * process, so a new key is how a running deployment picks up a change without a restart.
 *
 * v2 is the four-table shape. v1 declared eleven and was never deployed anywhere.
 */
export const GOVERNANCE_SCHEMA_KEY = 'horizon_governance_v2';

const DDL = `
-- ============================================================================================
-- hgov_decision_log — WHAT HUMAN ACTION FOLLOWED.
--
-- decided_by is NOT NULL and has no default, and recordHumanDecision() checks it against the users
-- table. (Written without backticks on purpose: this comment lives inside a JS template literal, and
-- a backtick here closes the DDL string early and breaks the build for everything that imports it.)
-- There is no service account, no scheduled writer and no path that writes this row on a timer, so
-- brief rule 14 is enforced by the absence of a caller that could rather than by a policy somebody
-- has to remember.
--
-- subject_ref and recommendation_ref are OPAQUE TEXT. This patch records that a decision was taken
-- about something; it does not own the thing, does not join to it, and cannot be broken by the
-- owning patch reshaping it.
-- ============================================================================================
CREATE TABLE IF NOT EXISTS hgov_decision_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id TEXT NOT NULL DEFAULT 'org_edurankai',
  subject_kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_scheme TEXT NOT NULL DEFAULT 'employee',
  recommendation_ref TEXT,
  result_id UUID,
  decided_by UUID NOT NULL,
  decided_by_name TEXT,
  decision TEXT NOT NULL,
  rationale TEXT NOT NULL,
  agreed_with_system BOOLEAN NOT NULL,
  impact TEXT NOT NULL DEFAULT 'advisory',
  action_taken TEXT,
  engine_version TEXT,
  ip_address TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hgov_decision_subject_idx
  ON hgov_decision_log (organisation_id, subject_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS hgov_decision_ref_idx
  ON hgov_decision_log (recommendation_ref);
CREATE INDEX IF NOT EXISTS hgov_decision_result_idx
  ON hgov_decision_log (result_id);
-- THE DISAGREEMENT READ. How often the humans depart from the machine is the only honest measure of
-- whether the machine is any good, and it is a tiny minority of rows, so it gets a partial index.
CREATE INDEX IF NOT EXISTS hgov_decision_departed_idx
  ON hgov_decision_log (organisation_id, decided_at DESC) WHERE agreed_with_system = FALSE;

-- ============================================================================================
-- hgov_engine_version — WHICH INTELLIGENCE VERSION WAS USED, RESOLVED AGAINST SOMETHING.
--
-- A version string on a computation row is a label until it resolves to a row saying what that
-- version WAS. Registered once and never edited: two runs claiming one version and producing
-- different answers is precisely what this exists to make impossible.
-- ============================================================================================
CREATE TABLE IF NOT EXISTS hgov_engine_version (
  version TEXT PRIMARY KEY,
  engine_id TEXT NOT NULL,
  engine_class TEXT NOT NULL,
  method TEXT NOT NULL,
  params_digest TEXT,
  notes TEXT,
  registered_by UUID,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS hgov_engine_version_engine_idx
  ON hgov_engine_version (engine_id, activated_at DESC);

-- ============================================================================================
-- hgov_retention_policy — HOW LONG, AND WHAT HAPPENS THEN.
--
-- owner_module is recorded on every row. A class this layer does not own is REPORTED and never
-- swept: the due count is shown so somebody can see it, and the removal is the owning patch's to do.
-- ============================================================================================
CREATE TABLE IF NOT EXISTS hgov_retention_policy (
  record_class TEXT PRIMARY KEY,
  owner_module TEXT NOT NULL,
  data_class TEXT NOT NULL,
  retain_days INT NOT NULL,
  action TEXT NOT NULL,
  basis TEXT NOT NULL,
  overridden_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================================
-- hgov_erasure_request — THE DELETION / ANONYMISATION WORKFLOW.
--
-- Two named humans, never one: requested_by and approved_by, and approveErasure() refuses them
-- being the same person with no setting that turns that off.
-- ============================================================================================
CREATE TABLE IF NOT EXISTS hgov_erasure_request (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id TEXT NOT NULL DEFAULT 'org_edurankai',
  subject_kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_scheme TEXT NOT NULL DEFAULT 'employee',
  action TEXT NOT NULL,
  scope JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_by UUID NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  blockers JSONB NOT NULL DEFAULT '[]'::jsonb,
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS hgov_erasure_subject_idx
  ON hgov_erasure_request (organisation_id, subject_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hgov_erasure_status_idx
  ON hgov_erasure_request (status, created_at DESC)
`;

/**
 * Create the four tables this layer owns. Idempotent, memoised per process, and it swallows its own
 * failure the way every other bootstrap here does — a missing table costs a screen that reports
 * nothing, never a page that will not load. ensureOnce logs the real Postgres reason (e.cause).
 *
 * Honours SCHEMA_BOOTSTRAP, which now defaults to OFF in production. On the live database these
 * tables appear only when somebody runs db/horizon-governance-schema.sql by hand.
 */
export function ensureGovernanceSchema(): Promise<void> {
  return ensureBatch(GOVERNANCE_SCHEMA_KEY, DDL);
}

// =================================================================================================
// THE DECISION REGISTRY (Directive XXII, slice B1): hgov_decision_log becomes its spine.
// =================================================================================================
//
// ADDITIVE ONLY, AND KEPT APART FROM THE DDL ABOVE so that block, its key and its hand-run file are
// unchanged. Everything here alters the one table this module already owns:
//
//   - the columns a decision record needs (XXII-23), all nullable or with a constant default, so
//     adding them rewrites no row and every row the older writer made stays as it was;
//   - agreed_with_system may be empty, because most decisions follow no recommendation;
//   - three unique indexes that turn a race into a refused insert the writer retries: one chain
//     position, one predecessor per hash, one row per step of a decision;
//   - triggers that refuse UPDATE, DELETE and TRUNCATE (a row trigger alone lets TRUNCATE empty the
//     table in one statement). The one exception is retention's anonymisation, which may write
//     'anonymised' over subject_id and nothing else, and only inside a transaction that set
//     hgov.anonymise. The policy already refuses to delete this class (setRetentionPolicy), and erasure
//     keeps it (executeErasure), so no code path is closed off by this.
//
// The same statements are in db/decision-registry.sql for a hand run, compared byte for byte by
// src/lib/horizon/governance/registry-schema-sync.test.ts. Written without backticks: this comment
// and the block below live inside a template literal.
export const DECISION_REGISTRY_SCHEMA_KEY = 'horizon_decision_registry_v1';

const REGISTRY_DDL = `
-- ============================================================================================
-- hgov_decision_log, extended: one row per event in the life of one decision.
-- ============================================================================================
ALTER TABLE hgov_decision_log
  ADD COLUMN IF NOT EXISTS decision_key TEXT,
  ADD COLUMN IF NOT EXISTS step INT,
  ADD COLUMN IF NOT EXISTS from_state TEXT,
  ADD COLUMN IF NOT EXISTS state TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS title TEXT,
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS acted_via TEXT,
  ADD COLUMN IF NOT EXISTS authority_ref TEXT,
  ADD COLUMN IF NOT EXISTS correlation_id TEXT,
  ADD COLUMN IF NOT EXISTS record_ref TEXT,
  ADD COLUMN IF NOT EXISTS workflow_instance_id TEXT,
  ADD COLUMN IF NOT EXISTS override_of TEXT,
  ADD COLUMN IF NOT EXISTS evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS policy_version TEXT,
  ADD COLUMN IF NOT EXISTS effective_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS previous_state_ref TEXT,
  ADD COLUMN IF NOT EXISTS proposed_state_ref TEXT,
  ADD COLUMN IF NOT EXISTS final_state_ref TEXT,
  ADD COLUMN IF NOT EXISTS content_hash TEXT,
  ADD COLUMN IF NOT EXISTS prev_hash TEXT,
  ADD COLUMN IF NOT EXISTS chain_hash TEXT,
  ADD COLUMN IF NOT EXISTS chain_seq BIGINT;
-- Most decisions follow no recommendation, so "did they agree with the system" has no answer.
ALTER TABLE hgov_decision_log ALTER COLUMN agreed_with_system DROP NOT NULL;
-- The chain: one row per position, one row per predecessor. Two writers that read the same tail
-- both try the same position and the same predecessor; one insert is refused and retries.
CREATE UNIQUE INDEX IF NOT EXISTS hgov_decision_chain_seq_uidx
  ON hgov_decision_log (chain_seq) WHERE chain_seq IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hgov_decision_chain_prev_uidx
  ON hgov_decision_log (prev_hash) WHERE prev_hash IS NOT NULL;
-- One row per step of a decision: two transitions from the same state cannot both be written.
CREATE UNIQUE INDEX IF NOT EXISTS hgov_decision_step_uidx
  ON hgov_decision_log (decision_key, step) WHERE decision_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS hgov_decision_category_idx
  ON hgov_decision_log (organisation_id, category, decided_at DESC) WHERE decision_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS hgov_decision_correlation_idx
  ON hgov_decision_log (correlation_id) WHERE correlation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hgov_decision_record_idx
  ON hgov_decision_log (record_ref) WHERE record_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS hgov_decision_workflow_idx
  ON hgov_decision_log (workflow_instance_id) WHERE workflow_instance_id IS NOT NULL;
-- ============================================================================================
-- THE REFUSAL, IN THE DATABASE. No UPDATE, no DELETE and no TRUNCATE, with one exception: inside a
-- transaction that set hgov.anonymise (transaction-local, so a pooled connection cannot carry it to
-- the next request), an UPDATE may write 'anonymised' over subject_id and change nothing else. The
-- inner IF keeps NEW and OLD unread on TRUNCATE, whose statement trigger has no row.
-- ============================================================================================
CREATE OR REPLACE FUNCTION hgov_decision_log_guard() RETURNS trigger AS $hgov_decision_log_guard$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF COALESCE(current_setting('hgov.anonymise', true), '') = 'on'
       AND NEW.subject_id = 'anonymised'
       AND (to_jsonb(NEW) - 'subject_id') = (to_jsonb(OLD) - 'subject_id') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'hgov_decision_log is append-only: % is refused', TG_OP;
END;
$hgov_decision_log_guard$ LANGUAGE plpgsql;
DO $hgov_decision_log_trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'hgov_decision_log_no_change' AND tgrelid = 'hgov_decision_log'::regclass) THEN
    CREATE TRIGGER hgov_decision_log_no_change
      BEFORE UPDATE OR DELETE ON hgov_decision_log
      FOR EACH ROW EXECUTE FUNCTION hgov_decision_log_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'hgov_decision_log_no_truncate' AND tgrelid = 'hgov_decision_log'::regclass) THEN
    CREATE TRIGGER hgov_decision_log_no_truncate
      BEFORE TRUNCATE ON hgov_decision_log
      FOR EACH STATEMENT EXECUTE FUNCTION hgov_decision_log_guard();
  END IF;
END
$hgov_decision_log_trigger$
`;

/**
 * Bring hgov_decision_log up to the registry's shape: the governance tables first, then the block
 * above. Memoised and swallowed like every bootstrap here, and a no-op in production, where the
 * "Create module tables" button on /admin/setup (the 'decision-registry' entry in
 * src/lib/bootstrap-modules.ts) or a paste of db/decision-registry.sql does it.
 */
export async function ensureDecisionRegistrySchema(): Promise<void> {
  await ensureGovernanceSchema();
  await ensureBatch(DECISION_REGISTRY_SCHEMA_KEY, REGISTRY_DDL);
}

/** The columns the registry adds. The writer refuses to run, with this list, when one is missing. */
export const DECISION_REGISTRY_COLUMNS: readonly string[] = Object.freeze([
  'decision_key', 'step', 'from_state', 'state', 'category', 'title', 'description', 'acted_via',
  'authority_ref', 'correlation_id', 'record_ref', 'workflow_instance_id', 'override_of', 'evidence_refs',
  'details', 'policy_version', 'effective_at', 'review_due_at', 'previous_state_ref', 'proposed_state_ref',
  'final_state_ref', 'content_hash', 'prev_hash', 'chain_hash', 'chain_seq',
]);

/** The tables this module owns. Nothing else in this layer may create or drop a table. */
export const GOVERNANCE_TABLES: readonly string[] = Object.freeze([
  'hgov_decision_log',
  'hgov_engine_version',
  'hgov_retention_policy',
  'hgov_erasure_request',
]);

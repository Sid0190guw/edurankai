-- db/decision-registry.sql
-- Directive XXII, slice B1: the decision registry, on the table HORIZON governance already owns.
--
-- WHAT IT DOES. Adds to hgov_decision_log the columns a decision record needs (one row per event in
-- the life of one decision), lets agreed_with_system be empty, adds three unique indexes that turn a
-- race into a refused insert the writer retries, four indexes for reading, and a trigger that refuses
-- UPDATE and DELETE on the table. The only UPDATE it lets through is retention's anonymisation, which
-- writes 'anonymised' over subject_id and nothing else, inside a transaction that set hgov.anonymise.
--
-- WHAT IT DOES NOT DO. It rewrites no row and removes nothing: every column is nullable or has a
-- constant default. It records nothing either. The writer (recordDecisionEvent() in
-- src/lib/horizon/governance/ledger.ts) writes only once the site switch "decisionsRegistry" is on,
-- and that switch is added by the first change that calls it.
--
-- NEEDS hgov_decision_log. Run db/horizon-governance-schema.sql first if the governance tables are
-- not there. The "Create module tables" button on /admin/setup does both, in order, and is the
-- easier way: this file is for a paste into the SQL editor, as one block.
--
-- It is idempotent. Running it twice does nothing the second time. To undo it, see
-- db/decision-registry-rollback.sql.
--
-- Kept byte for byte in step with REGISTRY_DDL in src/lib/horizon/governance/schema.ts by
-- src/lib/horizon/governance/registry-schema-sync.test.ts. Edit schema.ts and regenerate; never edit
-- the generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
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
$hgov_decision_log_trigger$;

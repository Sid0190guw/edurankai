-- db/decision-registry-rollback.sql — UNDO db/decision-registry.sql.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a
-- boolean that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block
-- alone. Pasting the whole file as it is executes nothing.
--
-- IT REFUSES WHEN THE REGISTRY HOLDS ANY DECISION. Dropping the columns would destroy every recorded
-- decision, its history and its chain, and the policy for this record class is that it is never
-- deleted (setRetentionPolicy() refuses it; erasure keeps it). To stop new decisions being recorded,
-- do not run this: turn the site switch "decisionsRegistry" off at /admin/feature-flags. The rows
-- already written stay, readable and verifiable.
--
-- IT ALSO REFUSES when any older row has no answer to agreed_with_system, because making the column
-- required again would fail on it.
--
-- WHAT IT REMOVES, when the registry is empty: the two append-only triggers and their function, the seven
-- indexes and the twenty-five columns db/decision-registry.sql added, and it makes agreed_with_system
-- required again. hgov_decision_log is then exactly as db/horizon-governance-schema.sql made it, and
-- the older writer (recordHumanDecision) and every reader work as they did before.

DO $$
DECLARE
  confirm boolean := FALSE;
  recorded bigint;
  unanswered bigint;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to remove the decision registry from hgov_decision_log.';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'hgov_decision_log' AND column_name = 'decision_key') THEN
    EXECUTE 'SELECT COUNT(*) FROM hgov_decision_log WHERE decision_key IS NOT NULL' INTO recorded;
    IF recorded > 0 THEN
      RAISE EXCEPTION 'Refused: the registry holds % recorded decision rows. Turn the switch off instead; nothing was changed.', recorded;
    END IF;
  END IF;
  SELECT COUNT(*) INTO unanswered FROM hgov_decision_log WHERE agreed_with_system IS NULL;
  IF unanswered > 0 THEN
    RAISE EXCEPTION 'Refused: % rows have no answer to agreed_with_system, so it cannot be made required again. Nothing was changed.', unanswered;
  END IF;

  DROP TRIGGER IF EXISTS hgov_decision_log_no_change ON hgov_decision_log;
  DROP TRIGGER IF EXISTS hgov_decision_log_no_truncate ON hgov_decision_log;
  DROP FUNCTION IF EXISTS hgov_decision_log_guard();
  DROP INDEX IF EXISTS hgov_decision_chain_seq_uidx;
  DROP INDEX IF EXISTS hgov_decision_chain_prev_uidx;
  DROP INDEX IF EXISTS hgov_decision_step_uidx;
  DROP INDEX IF EXISTS hgov_decision_category_idx;
  DROP INDEX IF EXISTS hgov_decision_correlation_idx;
  DROP INDEX IF EXISTS hgov_decision_record_idx;
  DROP INDEX IF EXISTS hgov_decision_workflow_idx;
  ALTER TABLE hgov_decision_log
    DROP COLUMN IF EXISTS decision_key,
    DROP COLUMN IF EXISTS step,
    DROP COLUMN IF EXISTS from_state,
    DROP COLUMN IF EXISTS state,
    DROP COLUMN IF EXISTS category,
    DROP COLUMN IF EXISTS title,
    DROP COLUMN IF EXISTS description,
    DROP COLUMN IF EXISTS acted_via,
    DROP COLUMN IF EXISTS authority_ref,
    DROP COLUMN IF EXISTS correlation_id,
    DROP COLUMN IF EXISTS record_ref,
    DROP COLUMN IF EXISTS workflow_instance_id,
    DROP COLUMN IF EXISTS override_of,
    DROP COLUMN IF EXISTS evidence_refs,
    DROP COLUMN IF EXISTS details,
    DROP COLUMN IF EXISTS policy_version,
    DROP COLUMN IF EXISTS effective_at,
    DROP COLUMN IF EXISTS review_due_at,
    DROP COLUMN IF EXISTS previous_state_ref,
    DROP COLUMN IF EXISTS proposed_state_ref,
    DROP COLUMN IF EXISTS final_state_ref,
    DROP COLUMN IF EXISTS content_hash,
    DROP COLUMN IF EXISTS prev_hash,
    DROP COLUMN IF EXISTS chain_hash,
    DROP COLUMN IF EXISTS chain_seq;
  ALTER TABLE hgov_decision_log ALTER COLUMN agreed_with_system SET NOT NULL;
  RAISE NOTICE 'Removed the decision registry from hgov_decision_log.';
END $$;

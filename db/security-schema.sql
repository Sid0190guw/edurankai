-- db/security-schema.sql
--
-- RUN THIS BY HAND AGAINST PRODUCTION. Nothing in the application will create these tables there.
--
-- Schema bootstrap is OFF in production (src/lib/ensure-once.ts), so a table whose only creator is
-- an ensure*() does not exist on the live site. These two were in that position: their CREATE
-- statements lived only in code.
--
--   security_signals  derived threat signals (src/lib/security/schema.ts). Each one is advisory: a
--                     signal is something for a person to look at, never proof of misconduct and
--                     never an automatic action against anyone.
--   crypto_keys       key LIFECYCLE metadata for envelope encryption (src/lib/crypto/schema.ts).
--                     No key material is stored here; keys stay in the deployment environment.
--
-- Every statement is idempotent and creates only. Nothing is altered or dropped, so running it twice
-- or against a database that already has the tables changes nothing. There is no BEGIN/COMMIT, but
-- the client decides how the statements are grouped: `psql -f` commits each one on its own, while a
-- paste into the Supabase SQL editor runs the whole file as ONE transaction, so a failure anywhere
-- there rolls back everything before it. Either way, fix the cause and run the whole file again.
--
-- Kept in step with SECURITY_DDL and CRYPTO_DDL. If either changes, change this file too.

CREATE TABLE IF NOT EXISTS security_signals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            VARCHAR(60) NOT NULL,
  severity        VARCHAR(10) NOT NULL,              -- low | medium | high
  subject_user_id UUID,
  subject_ip      VARCHAR(64),
  score           INTEGER NOT NULL DEFAULT 0,
  evidence        JSONB,
  window_start    TIMESTAMPTZ NOT NULL,
  window_end      TIMESTAMPTZ NOT NULL,
  status          VARCHAR(12) NOT NULL DEFAULT 'open', -- open | ack | dismissed
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS security_signals_kind_idx    ON security_signals (kind);
CREATE INDEX IF NOT EXISTS security_signals_subject_idx ON security_signals (subject_user_id);
CREATE INDEX IF NOT EXISTS security_signals_created_idx ON security_signals (created_at);

CREATE TABLE IF NOT EXISTS crypto_keys (
  key_id        TEXT PRIMARY KEY,                    -- suffix of DATA_ENCRYPTION_KEY_<keyId>
  purpose       TEXT NOT NULL,                       -- data-at-rest | blob | field
  alg           TEXT NOT NULL DEFAULT 'A256GCM',
  state         TEXT NOT NULL DEFAULT 'active',      -- active | rotating | retired
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at    TIMESTAMPTZ,
  rotation_days INTEGER NOT NULL DEFAULT 365
);
CREATE INDEX IF NOT EXISTS crypto_keys_state_idx ON crypto_keys (state);

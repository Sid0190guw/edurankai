-- db/mail-personal-notices.sql
-- Each person's EduRankAI notices at their personal address as well (the owner, 2026-12-31), kept private.
--
-- WHAT IT DOES. Creates one table, mail_personal_notices: one row per notice sent, or decided not to be, to one
-- person's confirmed personal address (which notice, whether it went whole or only as word that a notice is
-- waiting, how many tries, when it was sent, and the mail server's answer with every address taken out), unique
-- per notice, with its indexes. It adds one column, notices_from, to mail_personal_copy_settings: from when
-- notices go, set by the first copies run that finds the switch on. Then it turns row security on for the new
-- table where it is off and takes every privilege on it from the anon and authenticated roles, which the site
-- does not use.
--
-- WHAT IT DOES NOT DO. It stores no notice's title or text and no personal address, changes no other table and
-- writes no row. Nothing is sent because it has run: the switch "Mail: notices to personal addresses" on
-- /admin/feature-flags is off until the owner turns it on, and even then a notice goes only to a person whose
-- copies to a personal address are on.
--
-- It needs the copies to personal addresses to be set up first (db/mail-personal-copies.sql, or that row of
-- Create module tables): it adds its column to their settings table. The "Create module tables" button on
-- /admin/setup does the same and is the easier way: this file is for a paste into the SQL editor, as one block.
-- It is idempotent: running it twice does nothing the second time. To undo it, see
-- db/mail-personal-notices-rollback.sql.
--
-- Kept byte for byte in step with MAIL_NOTICES_DDL in src/lib/mail-notices-schema.ts by
-- src/lib/mail-notices-schema-sync.test.ts. Edit mail-notices-schema.ts and regenerate; never edit the
-- generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS mail_personal_notices (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id  UUID NOT NULL,
  kind             TEXT,
  status           TEXT NOT NULL,
  reason           TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  claimed_at       TIMESTAMPTZ,
  next_attempt_at  TIMESTAMPTZ,
  sent_at          TIMESTAMPTZ,
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_personal_notices_one_uq
  ON mail_personal_notices (notification_id);
CREATE INDEX IF NOT EXISTS mail_personal_notices_due_idx
  ON mail_personal_notices (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS mail_personal_notices_sent_idx
  ON mail_personal_notices (sent_at DESC);
CREATE INDEX IF NOT EXISTS mail_personal_notices_person_idx
  ON mail_personal_notices (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mail_personal_notices_when_idx
  ON mail_personal_notices (created_at DESC);
ALTER TABLE mail_personal_copy_settings ADD COLUMN IF NOT EXISTS notices_from TIMESTAMPTZ;
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_personal_notices'] LOOP
    IF to_regclass(t) IS NULL THEN
      RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    END IF;
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

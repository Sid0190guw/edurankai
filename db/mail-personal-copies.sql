-- db/mail-personal-copies.sql
-- Copies of each person's EduRankAI mail in their personal mailbox (the owner, 2027-01-01), kept private.
--
-- WHAT IT DOES. Creates three tables: mail_personal_destinations, one row per person who gives a personal
-- address (the address once a code has confirmed it, whether copies are on and since when, whole copies or
-- notices only, and the code waiting to be typed, kept only as a salted hash); mail_personal_copies, one row
-- per message copied or decided not to be, for one person (where it went, how many tries, when it was sent and
-- the mail server's answer with every address taken out), unique per person and message; and
-- mail_personal_copy_settings, one row with the owner's daily number, whether mail from outside goes as a
-- notice, and the lease that lets one run send at a time. It adds none_declared_at to the first, where a
-- person's saying they have no personal address is kept, if an earlier run of this file made the table without
-- it. Then it turns row security on for the three where it is off and takes every privilege on them from the
-- anon and authenticated roles, which the site does not use.
--
-- WHAT IT DOES NOT DO. It stores no message subject or body, changes no other table and writes no row. Nothing
-- is sent because it has run: the switch "Mail: copies to personal addresses" on /admin/feature-flags is off
-- until the owner turns it on, and even then a copy goes only to a person who has given an address and typed
-- the code sent to it.
--
-- It needs the mail tables (mail_messages) to exist, as they do wherever the mailbox works. The "Create module
-- tables" button on /admin/setup creates the same tables and is the easier way: this file is for a paste into
-- the SQL editor, as one block. It is idempotent: running it twice does nothing the second time. To undo it,
-- see db/mail-personal-copies-rollback.sql.
--
-- Kept byte for byte in step with MAIL_COPIES_DDL in src/lib/mail-copies-schema.ts by
-- src/lib/mail-copies-schema-sync.test.ts. Edit mail-copies-schema.ts and regenerate; never edit the generated
-- block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS mail_personal_destinations (
  user_id           UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  address           TEXT,
  verified_at       TIMESTAMPTZ,
  mode              TEXT NOT NULL DEFAULT 'full',
  enabled           BOOLEAN NOT NULL DEFAULT false,
  enabled_at        TIMESTAMPTZ,
  pending_address   TEXT,
  code_hash         TEXT,
  code_salt         TEXT,
  code_expires_at   TIMESTAMPTZ,
  code_tries        INTEGER NOT NULL DEFAULT 0,
  code_sent_at      TIMESTAMPTZ,
  codes_sent_on     DATE,
  codes_sent_count  INTEGER NOT NULL DEFAULT 0,
  closed_at         TIMESTAMPTZ,
  closed_reason     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  none_declared_at  TIMESTAMPTZ
);
ALTER TABLE mail_personal_destinations ADD COLUMN IF NOT EXISTS none_declared_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS mail_personal_copies (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id       UUID NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  address          TEXT,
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
CREATE UNIQUE INDEX IF NOT EXISTS mail_personal_copies_one_uq
  ON mail_personal_copies (user_id, message_id);
CREATE INDEX IF NOT EXISTS mail_personal_copies_due_idx
  ON mail_personal_copies (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS mail_personal_copies_sent_idx
  ON mail_personal_copies (sent_at DESC);
CREATE INDEX IF NOT EXISTS mail_personal_copies_when_idx
  ON mail_personal_copies (created_at DESC);
CREATE TABLE IF NOT EXISTS mail_personal_copy_settings (
  id                 INTEGER PRIMARY KEY,
  daily_cap          INTEGER,
  outside_mode       TEXT,
  flush_token        UUID,
  flush_lease_until  TIMESTAMPTZ,
  last_flush_at      TIMESTAMPTZ,
  flush_again        BOOLEAN NOT NULL DEFAULT false,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         UUID
);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_personal_destinations', 'mail_personal_copies', 'mail_personal_copy_settings'] LOOP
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

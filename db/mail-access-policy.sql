-- Employee mail access controls for the super admin (src/lib/mail-policy.ts, /admin/mail/access).
--
-- Run by hand, once:  psql "$DATABASE_URL" -f db/mail-access-policy.sql   (or paste into the SQL
-- editor). Every statement is idempotent, so running it again changes nothing.
--
-- Until this runs, every employee mailbox is ON and /admin/mail/access says the controls are not
-- installed. Nothing in it turns anybody's mail off: the defaults are "on" and "allowed".

-- One row: the organisation switches.
CREATE TABLE IF NOT EXISTS mail_org_policy (
  id                        SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mailboxes_enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  external_sending_enabled  BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by                UUID,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason                    TEXT
);
INSERT INTO mail_org_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- One row per person an administrator has changed. No row means the defaults.
CREATE TABLE IF NOT EXISTS mail_user_policy (
  user_id            UUID PRIMARY KEY,
  mailbox_suspended  BOOLEAN NOT NULL DEFAULT FALSE,
  external_blocked   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by         UUID,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason             TEXT
);

-- Every change, with who made it and why. Written in the same transaction as the change.
CREATE TABLE IF NOT EXISTS mail_policy_log (
  id              BIGSERIAL PRIMARY KEY,
  at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_user_id   UUID NOT NULL,
  scope           TEXT NOT NULL CHECK (scope IN ('org', 'user')),
  target_user_id  UUID,
  change          TEXT NOT NULL,
  reason          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_policy_log_at_idx ON mail_policy_log (at DESC);

-- Append-only for the application: an UPDATE, DELETE or TRUNCATE on the log raises an error.
-- Honest limit: the database owner can still drop these triggers. This stops the application (and
-- anyone acting through it) from rewriting history; it is not protection against the database owner.
CREATE OR REPLACE FUNCTION mail_policy_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'mail_policy_log is append-only';
END
$$;
DROP TRIGGER IF EXISTS mail_policy_log_no_change ON mail_policy_log;
CREATE TRIGGER mail_policy_log_no_change BEFORE UPDATE OR DELETE ON mail_policy_log
  FOR EACH ROW EXECUTE FUNCTION mail_policy_log_append_only();
DROP TRIGGER IF EXISTS mail_policy_log_no_truncate ON mail_policy_log;
CREATE TRIGGER mail_policy_log_no_truncate BEFORE TRUNCATE ON mail_policy_log
  FOR EACH STATEMENT EXECUTE FUNCTION mail_policy_log_append_only();

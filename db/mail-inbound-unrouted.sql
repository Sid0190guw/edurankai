-- db/mail-inbound-unrouted.sql
-- The mail log (the owner, 2026-12-30): the table of arrivals that reached nobody, kept private.
--
-- WHAT IT DOES. Creates mail_inbound_unrouted, one row per message that arrived with an address nobody
-- here holds: when, which door it came through, who sent it, the addresses that reached nobody, how many
-- people here it did reach, its subject and its message id, with two indexes. Then it turns row security
-- on for the table where it is off and takes every privilege on it from the anon and authenticated roles,
-- which the site does not use.
--
-- WHAT IT DOES NOT DO. It stores no message body and touches no other table. It writes no row: the inbound
-- poll and the forwarding webhook write them as messages arrive, and /admin/mail/log lists them for the
-- owner.
--
-- The "Create module tables" button on /admin/setup creates the same table and is the easier way: this
-- file is for a paste into the SQL editor, as one block. It is idempotent: running it twice does nothing
-- the second time. To undo it, see db/mail-inbound-unrouted-rollback.sql.
--
-- Kept byte for byte in step with MAIL_UNROUTED_DDL in src/lib/mail-log-schema.ts by
-- src/lib/mail-log-schema-sync.test.ts. Edit mail-log-schema.ts and regenerate; never edit the generated
-- block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS mail_inbound_unrouted (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  arrived_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  door            TEXT NOT NULL,
  from_email      TEXT,
  addresses       TEXT NOT NULL,
  delivered       INTEGER NOT NULL DEFAULT 0,
  subject         TEXT,
  rfc_message_id  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_inbound_unrouted_msg_uq
  ON mail_inbound_unrouted (rfc_message_id);
CREATE INDEX IF NOT EXISTS mail_inbound_unrouted_when_idx
  ON mail_inbound_unrouted (arrived_at DESC);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_inbound_unrouted'] LOOP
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

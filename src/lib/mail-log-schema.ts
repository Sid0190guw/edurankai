// src/lib/mail-log-schema.ts — THE TABLE OF ARRIVALS THAT REACHED NOBODY.
//
// Created by "Create module tables" on /admin/setup (the 'mail-inbound-unrouted' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/mail-inbound-unrouted.sql; the two are compared byte for
// byte by src/lib/mail-log-schema-sync.test.ts. Request-time DDL is off in production, so until one of them
// runs an arrival that reached nobody is still not recorded, exactly as before, and /admin/mail/log says the
// list is not set up. db/mail-inbound-unrouted-rollback.sql undoes it.
//
//   mail_inbound_unrouted   one row per message that arrived with an address nobody here holds: when, which
//                           door it came through (the inbound poll or the forwarding webhook), who sent it,
//                           the addresses that reached nobody, how many people here it did reach, its subject
//                           and its message id. The message id is unique, so the poll reading the same
//                           message again, or both doors seeing it, writes one row. NEVER THE BODY: a message
//                           read from the company mailbox stays there, and this is the record that it came.
//
// Rows older than UNROUTED_KEEP_DAYS (src/lib/mail-log-rule.ts) are removed by the statement that records
// the next arrival (src/lib/mail-unrouted.ts). No foreign key: no person here is named in it. No CHECK on
// the door: this project has no migration runner, and a CHECK cannot be widened by an IF NOT EXISTS
// statement. Written without backticks: the block below is a template literal.
//
// KEPT PRIVATE (the last statement), as the absence switch and the requirement registry are. Supabase gives
// its public data API every new table; the site does not use that API, and this one holds outside
// addresses and subjects. So row security is turned on where it is off and every privilege is taken from
// the two API roles, when they exist. The site connects as the table's owner, which row security does not
// bind (FORCE is not used). Pressing the setup button again locks nothing; each REVOKE is idempotent.
import { ensureBatch } from '@/lib/ensure-once';

export const MAIL_UNROUTED_SCHEMA_KEY = 'mail_inbound_unrouted_v1';

export const MAIL_UNROUTED_TABLES: readonly string[] = Object.freeze(['mail_inbound_unrouted']);

const MAIL_UNROUTED_DDL = `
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
`;

/** The column list, for the sync test and any reader that names them. */
export const MAIL_UNROUTED_COLUMNS: readonly string[] = Object.freeze([
  'id', 'arrived_at', 'door', 'from_email', 'addresses', 'delivered', 'subject', 'rfc_message_id',
]);

/**
 * Create the table and its indexes if they are absent, then keep it private. A no-op in production, where
 * request-time DDL is off: there the button or the hand-run file creates it.
 */
export function ensureMailUnroutedSchema(): Promise<void> {
  return ensureBatch(MAIL_UNROUTED_SCHEMA_KEY, MAIL_UNROUTED_DDL);
}

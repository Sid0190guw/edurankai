// src/lib/mail-notices-schema.ts — WHERE THE NOTICES SENT TO EACH PERSON'S PERSONAL ADDRESS ARE KEPT TRACK OF.
//
// Created by "Create module tables" on /admin/setup (the 'mail-personal-notices' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/mail-personal-notices.sql; the two are compared byte for byte by
// src/lib/mail-notices-schema-sync.test.ts. Request-time DDL is off in production, so until one of them runs no
// notice is sent, and both copies pages say notices are not set up. db/mail-personal-notices-rollback.sql undoes
// it. The rules are in src/lib/mail-notices-rule.ts and the engine in src/lib/mail-notices.ts.
//
//   mail_personal_notices          one row per notice sent, or decided not to be, to one person's personal
//                                  address: which notice, whether it went whole or as a notice that something
//                                  is waiting, how many tries, when it was sent, and the mail server's answer
//                                  with every address taken out. Unique per notice, which is what makes claiming
//                                  one to send atomic. NEVER A NOTICE'S TITLE OR TEXT, AND NEVER THE PERSONAL
//                                  ADDRESS: the notice stays in notifications, and the address is read from the
//                                  person's confirmed destination at the moment of sending, so forgetting it
//                                  there leaves nothing of it here.
//   mail_personal_copy_settings,   one new column on the copies' own settings row: from when notices go. Set by
//   notices_from                   the first run that finds the switch on, and cleared by the first that finds it
//                                  off, so turning it on never sends what arrived before.
//
// The person is named with REFERENCES users(id) ON DELETE CASCADE, as the copies are. The notice is not: a
// reference to notifications would make every deletion in the bell look here first, and a notice deleted before
// it went is found by the run and recorded as gone. No CHECK, for the reason given in task-duration-schema.ts.
// mail_personal_copy_settings is created by the mail-personal-copies entry, which runs earlier in the list.
// Written without backticks: the block below is a template literal.
//
// KEPT PRIVATE (the last statement), as the copies are. Supabase gives its public data API every new table; the
// site does not use that API. So row security is turned on for the new table where it is off, and every privilege
// on it is taken from the two API roles, when they exist. The site connects as the table's owner, which row
// security does not bind (FORCE is not used). Pressing the setup button again changes nothing.
import { ensureBatch } from '@/lib/ensure-once';

export const MAIL_NOTICES_SCHEMA_KEY = 'mail_personal_notices_v1';

export const MAIL_NOTICES_TABLES: readonly string[] = Object.freeze(['mail_personal_notices']);

/** The columns of mail_personal_notices, in order, for the sync test and the readers that name them. */
export const MAIL_NOTICES_COLUMNS: readonly string[] = Object.freeze([
  'id', 'user_id', 'notification_id', 'kind', 'status', 'reason', 'attempts', 'claimed_at', 'next_attempt_at',
  'sent_at', 'error', 'created_at',
]);

/** The column added to the copies' settings row. */
export const MAIL_NOTICES_ADDED_COLUMN = Object.freeze({ table: 'mail_personal_copy_settings', column: 'notices_from' });

const MAIL_NOTICES_DDL = `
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
`;

/**
 * Create the record and its indexes if they are absent, add the settings column where it is missing, then keep the
 * record private. A no-op in production, where request-time DDL is off: there the button or the hand-run file
 * creates them.
 */
export function ensureMailNoticesSchema(): Promise<void> {
  return ensureBatch(MAIL_NOTICES_SCHEMA_KEY, MAIL_NOTICES_DDL);
}

// src/lib/mail-copies-schema.ts — WHERE COPIES OF A PERSON'S EDURANKAI MAIL TO THEIR PERSONAL ADDRESS ARE KEPT TRACK OF.
//
// Created by "Create module tables" on /admin/setup (the 'mail-personal-copies' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/mail-personal-copies.sql; the two are compared byte for byte by
// src/lib/mail-copies-schema-sync.test.ts. Request-time DDL is off in production, so until one of them runs,
// nobody can give a personal address, nothing is copied, and both pages say copies are not set up.
// db/mail-personal-copies-rollback.sql undoes it. The rules are in src/lib/mail-copies-rule.ts.
//
//   mail_personal_destinations   one row per person who has given a personal address: the address once it
//                                is confirmed with a code, whether copies are on and since when (nothing that
//                                arrived before that is sent), whole copies or notices only, the address and
//                                code waiting to be confirmed (the code only as a salted hash), how many codes
//                                went today, when and why copies stopped because the mailbox closed, and when
//                                the person said they have no personal address (none_declared_at), which ends
//                                their being asked for one at sign-in (src/lib/mail-address-ask.ts).
//   mail_personal_copies         one row per message copied, or decided not to be, for one person: where it
//                                went, whether it went as a copy or a notice, how many tries, when it was
//                                sent, and the mail server's answer with every address taken out. Unique per
//                                person and message, which is what makes claiming a copy to send atomic. NEVER
//                                A MESSAGE'S SUBJECT OR BODY: those stay where they are, in mail_messages.
//   mail_personal_copy_settings  one row: the owner's daily number and whether mail from outside goes as a
//                                notice, the lease that lets one run send at a time, and whether a call found
//                                the lease taken since the run holding it last looked (flush_again).
//
// The first two name the person and the message with REFERENCES ... ON DELETE CASCADE, so a person or a
// message removed takes its rows with it. users is the platform's own table and mail_messages is created by
// the mail module, which runs earlier in the list. No CHECK, for the reason given in task-duration-schema.ts.
// Written without backticks: the block below is a template literal.
//
// none_declared_at came a day after the rest, so it is added by its own ALTER as well as in the CREATE TABLE: a
// database where the button was pressed before it existed gets the column on the next press, and a database
// pressed after gets it either way. Added last in both, so the columns are in the same order on both.
//
// KEPT PRIVATE (the last statement), as the mail log is. Supabase gives its public data API every new table;
// the site does not use that API, and these hold personal addresses. So row security is turned on where it is
// off and every privilege is taken from the two API roles, when they exist. The site connects as the tables'
// owner, which row security does not bind (FORCE is not used). Pressing the setup button again locks nothing.
import { ensureBatch } from '@/lib/ensure-once';

export const MAIL_COPIES_SCHEMA_KEY = 'mail_personal_copies_v1';

export const MAIL_COPIES_TABLES: readonly string[] = Object.freeze([
  'mail_personal_destinations',
  'mail_personal_copies',
  'mail_personal_copy_settings',
]);

const MAIL_COPIES_DDL = `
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
`;

/** The columns of each table, in order, for the sync test and the readers that name them. */
export const MAIL_COPIES_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  mail_personal_destinations: Object.freeze([
    'user_id', 'address', 'verified_at', 'mode', 'enabled', 'enabled_at', 'pending_address', 'code_hash', 'code_salt',
    'code_expires_at', 'code_tries', 'code_sent_at', 'codes_sent_on', 'codes_sent_count', 'closed_at', 'closed_reason',
    'created_at', 'updated_at', 'none_declared_at',
  ]),
  mail_personal_copies: Object.freeze([
    'id', 'user_id', 'message_id', 'address', 'kind', 'status', 'reason', 'attempts', 'claimed_at', 'next_attempt_at',
    'sent_at', 'error', 'created_at',
  ]),
  mail_personal_copy_settings: Object.freeze([
    'id', 'daily_cap', 'outside_mode', 'flush_token', 'flush_lease_until', 'last_flush_at', 'flush_again', 'updated_at',
    'updated_by',
  ]),
});

/** The column added after the tables were first made, by its own ALTER (and in the CREATE TABLE). */
export const MAIL_COPIES_ADDED_COLUMN = Object.freeze({ table: 'mail_personal_destinations', column: 'none_declared_at' });

/**
 * Create the three tables and their indexes if they are absent, add the later column where it is missing, then
 * keep them private. A no-op in production, where request-time DDL is off: there the button or the hand-run file
 * creates them.
 */
export function ensureMailCopiesSchema(): Promise<void> {
  return ensureBatch(MAIL_COPIES_SCHEMA_KEY, MAIL_COPIES_DDL);
}

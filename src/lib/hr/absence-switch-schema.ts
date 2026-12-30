// src/lib/hr/absence-switch-schema.ts — THE ABSENCE SWITCH'S THREE TABLES.
//
// Created by "Create module tables" on /admin/setup (the 'hr-absence-switch' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/hr-absence-switch.sql; the two are compared byte for byte
// by src/lib/hr/absence-switch-schema-sync.test.ts. Request-time DDL is off in production, so until one of
// them runs the switch says it is not set up and the nightly sweep switches nobody off.
// db/hr-absence-switch-rollback.sql undoes it.
//
//   hr_absence_switch_settings   ONE ROW (id = 1): whether the rule is on, the day it counts from, and who
//                                last changed it, why and when. No row means off.
//   hr_absence_switch_offs       one row per switch-off: whose record and sign-in, the days that counted,
//                                how many sessions ended, whether the email reached them, and, once somebody
//                                switches it back on, who did, why, when, and whether the sign-in came back
//                                on. One open row per record, by a partial unique index, so two runs at once
//                                cannot switch the same person off twice.
//   hr_absence_switch_warnings   one row per warning: the record and the most recent day it counted. The
//                                primary key is the pair, so a run repeated on the same morning cannot warn
//                                the same person twice for the same days.
//
// No foreign keys, as with the other hr_* tables: a closed record must not take its history with it. No
// CHECK on a vocabulary: this project has no migration runner, and a CHECK cannot be widened by an IF NOT
// EXISTS statement. Written without backticks: the block below is a template literal.
//
// KEPT PRIVATE (the last statement), as the requirement registry does. Supabase gives its public data API
// every new table; the site does not use that API, and these tables say whose sign-in was switched off for
// absence and on which days. So row security is turned on where it is off and every privilege is taken
// from the two API roles, when they exist. The site connects as the tables' owner, which row security does
// not bind (FORCE is not used). Pressing the setup button again locks nothing; each REVOKE is idempotent.
import { ensureBatch } from '@/lib/ensure-once';

export const ABSENCE_SWITCH_SCHEMA_KEY = 'hr_absence_switch_v1';

export const ABSENCE_SWITCH_TABLES: readonly string[] = Object.freeze([
  'hr_absence_switch_settings', 'hr_absence_switch_offs', 'hr_absence_switch_warnings',
]);

const ABSENCE_SWITCH_DDL = `
CREATE TABLE IF NOT EXISTS hr_absence_switch_settings (
  id               INTEGER PRIMARY KEY,
  switched_on      BOOLEAN NOT NULL DEFAULT FALSE,
  count_from       DATE,
  reason           TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  updated_by       UUID,
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT hr_absence_switch_settings_one_row CHECK (id = 1)
);
CREATE TABLE IF NOT EXISTS hr_absence_switch_offs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id       UUID NOT NULL,
  user_id           UUID NOT NULL,
  days              INTEGER NOT NULL,
  dates             TEXT NOT NULL,
  switched_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sessions_ended    INTEGER NOT NULL DEFAULT 0,
  mailed            BOOLEAN,
  mail_error        TEXT,
  restored_at       TIMESTAMPTZ,
  restored_by       UUID,
  restored_by_name  TEXT,
  restored_reason   TEXT,
  restored_sign_in  BOOLEAN
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_absence_switch_one_open_uq
  ON hr_absence_switch_offs (employee_id)
  WHERE restored_at IS NULL;
CREATE INDEX IF NOT EXISTS hr_absence_switch_offs_emp_idx
  ON hr_absence_switch_offs (employee_id, switched_at DESC);
CREATE INDEX IF NOT EXISTS hr_absence_switch_offs_when_idx
  ON hr_absence_switch_offs (switched_at DESC);
CREATE TABLE IF NOT EXISTS hr_absence_switch_warnings (
  employee_id  UUID NOT NULL,
  through_day  DATE NOT NULL,
  days         INTEGER NOT NULL,
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  mailed       BOOLEAN,
  mail_error   TEXT,
  PRIMARY KEY (employee_id, through_day)
);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_absence_switch_settings', 'hr_absence_switch_offs', 'hr_absence_switch_warnings'] LOOP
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

/** The column lists, for the sync test and any reader that names them. */
export const ABSENCE_SWITCH_COLUMNS: Readonly<{ [table: string]: readonly string[] }> = Object.freeze({
  hr_absence_switch_settings: Object.freeze(['id', 'switched_on', 'count_from', 'reason', 'version', 'updated_by', 'updated_by_name', 'updated_at']),
  hr_absence_switch_offs: Object.freeze(['id', 'employee_id', 'user_id', 'days', 'dates', 'switched_at', 'sessions_ended', 'mailed',
    'mail_error', 'restored_at', 'restored_by', 'restored_by_name', 'restored_reason', 'restored_sign_in']),
  hr_absence_switch_warnings: Object.freeze(['employee_id', 'through_day', 'days', 'sent_at', 'mailed', 'mail_error']),
});

/**
 * Create the three tables and their indexes if they are absent, then keep them private. A no-op in production, where
 * request-time DDL is off: there the button or the hand-run file creates them.
 */
export function ensureAbsenceSwitchSchema(): Promise<void> {
  return ensureBatch(ABSENCE_SWITCH_SCHEMA_KEY, ABSENCE_SWITCH_DDL);
}

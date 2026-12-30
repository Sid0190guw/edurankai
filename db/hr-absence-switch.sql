-- db/hr-absence-switch.sql
-- The absence switch (the owner, 2026-12-30): three tables, kept private.
--
-- WHAT IT DOES. Creates hr_absence_switch_settings (one row: whether the rule is on and the day it counts
-- from), hr_absence_switch_offs (one row per sign-in switched off for three working days in a row with
-- nothing recorded, and who switched it back on, why and when) and hr_absence_switch_warnings (one row per
-- warning sent at two days), with their indexes. Then it turns row security on for the three where it is
-- off and takes every privilege on them from the anon and authenticated roles, which the site does not use.
--
-- WHAT IT DOES NOT DO. It switches nobody off. The rule stays off until the owner turns it on at
-- /admin/hr/attendance/absence-switch, and it counts no day before the day it is turned on. It touches no
-- other table and writes no row.
--
-- The "Create module tables" button on /admin/setup creates the same tables and is the easier way: this
-- file is for a paste into the SQL editor, as one block. It is idempotent: running it twice does nothing
-- the second time. To undo it, see db/hr-absence-switch-rollback.sql.
--
-- Kept byte for byte in step with ABSENCE_SWITCH_DDL in src/lib/hr/absence-switch-schema.ts by
-- src/lib/hr/absence-switch-schema-sync.test.ts. Edit absence-switch-schema.ts and regenerate; never edit
-- the generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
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

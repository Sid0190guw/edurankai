-- db/task-durations.sql
-- The time allowed for a task (the owner, 2026-12-30; Enterprise OS directive I.4, II.4 and III.5).
--
-- WHAT IT DOES. Adds four nullable columns to employee_tasks: allocated_us (the time allowed, in whole
-- microseconds), duration_exception (the stated reason a task has no set time), duration_set_by_user_id
-- and duration_set_at (who set either, and when). Creates employee_task_duration_changes, one row for
-- every time a task's time allowed is set, with one index. Then it turns row security on for the new table
-- where it is off and takes every privilege on it from the anon and authenticated roles, which the site
-- does not use.
--
-- WHAT IT DOES NOT DO. It writes no row and sets no task's time: every existing task stays as it is, with
-- nothing set, until the person who assigned it or the department lead sets it on the task's page. It
-- changes no existing column and nobody's access. Nothing compares the time allowed with anything.
--
-- The "Create module tables" button on /admin/setup does the same and is the easier way: this file is for
-- a paste into the SQL editor, as one block. It is idempotent: running it twice does nothing the second
-- time. To undo it, see db/task-durations-rollback.sql.
--
-- Kept byte for byte in step with TASK_TIME_DDL in src/lib/task-duration-schema.ts by
-- src/lib/task-duration-schema-sync.test.ts. Edit task-duration-schema.ts and regenerate; never edit the
-- generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS allocated_us BIGINT;
ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_exception TEXT;
ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_set_by_user_id UUID;
ALTER TABLE employee_tasks ADD COLUMN IF NOT EXISTS duration_set_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS employee_task_duration_changes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id           UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
  allocated_us      BIGINT,
  exception_reason  TEXT,
  change_reason     TEXT,
  set_by_user_id    UUID NOT NULL,
  set_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS employee_task_duration_changes_task_idx
  ON employee_task_duration_changes (task_id, set_at DESC);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_task_duration_changes'] LOOP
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

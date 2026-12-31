-- db/task-work-time.sql
-- The time worked on a task (the owner, 2026-12-30; Enterprise OS directive I.3, I.4, I.5, I.6, I.8 and I.14).
--
-- WHAT IT DOES. Creates employee_task_time_entries: one row for every stretch of time somebody recorded on a
-- task in their own name, by a timer started and stopped on the task's page or by hand, with when it started and
-- ended, how long it was in whole microseconds, an optional note on a hand entry, when it was recorded, and, for
-- an entry voided as a mistake, who voided it, when and why. Adds three indexes: one that lets a person have at
-- most one running timer, one for a task's entries newest first, and one for a person's entries in time order.
-- Then it turns row security on for the new table where it is off and takes every privilege on it from the anon
-- and authenticated roles, which the site does not use.
--
-- WHAT IT DOES NOT DO. It writes no row and records no time: nothing is recorded until somebody doing a task
-- starts a timer or enters time by hand. It changes no existing table, column or anybody's access, and it does
-- not read or change the daily time logs. It needs the time allowed for each task to be set up first
-- (db/task-durations.sql, or the task-durations row of Create module tables), because the task's page reads the
-- time allowed to say how much of it is left.
--
-- The "Create module tables" button on /admin/setup does the same and is the easier way: this file is for a
-- paste into the SQL editor, as one block. It is idempotent: running it twice does nothing the second time. To
-- undo it, see db/task-work-time-rollback.sql.
--
-- Kept byte for byte in step with TASK_WORK_TIME_DDL in src/lib/task-work-time-schema.ts by
-- src/lib/task-work-time-schema-sync.test.ts. Edit task-work-time-schema.ts and regenerate; never edit the
-- generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS employee_task_time_entries (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id            UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL,
  source             TEXT NOT NULL,
  started_at         TIMESTAMPTZ NOT NULL,
  ended_at           TIMESTAMPTZ,
  worked_us          BIGINT,
  note               TEXT,
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  voided_at          TIMESTAMPTZ,
  voided_by_user_id  UUID,
  void_reason        TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_entries_one_running_uq
  ON employee_task_time_entries (user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS employee_task_time_entries_task_idx
  ON employee_task_time_entries (task_id, started_at DESC);
CREATE INDEX IF NOT EXISTS employee_task_time_entries_user_idx
  ON employee_task_time_entries (user_id, started_at);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_task_time_entries'] LOOP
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

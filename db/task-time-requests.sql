-- db/task-time-requests.sql
-- Asking for more time on a task (the owner, 2026-12-30; Enterprise OS directive I.6.2, I.9.2, I.11.4 and
-- II.5).
--
-- WHAT IT DOES. Creates employee_task_time_requests: one row for every request for more time on a task,
-- with the time allowed and the due date asked for, what the task carried when it was asked, the reason,
-- and how the request was closed (approved, declined or withdrawn, by whom, when, with what note). Adds
-- two indexes: one that lets a task have at most one open request, and one for a task's requests newest
-- first. Then it turns row security on for the new table where it is off and takes every privilege on it
-- from the anon and authenticated roles, which the site does not use.
--
-- WHAT IT DOES NOT DO. It writes no row and changes no task: no task's time allowed or due date moves
-- until somebody asks and the person who assigned the task or the department lead approves. It changes
-- no existing table, column or anybody's access. It needs the time allowed for each task to be set up
-- first (db/task-durations.sql, or the task-durations row of Create module tables), because an approval
-- writes the time allowed and its record.
--
-- The "Create module tables" button on /admin/setup does the same and is the easier way: this file is for
-- a paste into the SQL editor, as one block. It is idempotent: running it twice does nothing the second
-- time. To undo it, see db/task-time-requests-rollback.sql.
--
-- Kept byte for byte in step with TASK_TIME_REQUEST_DDL in src/lib/task-time-request-schema.ts by
-- src/lib/task-time-request-schema-sync.test.ts. Edit task-time-request-schema.ts and regenerate; never
-- edit the generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS employee_task_time_requests (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id            UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
  asked_by_user_id   UUID NOT NULL,
  asked_us           BIGINT,
  asked_due_on       DATE,
  from_us            BIGINT,
  from_exception     TEXT,
  from_due_on        DATE,
  reason             TEXT NOT NULL,
  asked_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  outcome            TEXT,
  closed_by_user_id  UUID,
  closed_at          TIMESTAMPTZ,
  closing_note       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_requests_one_open_uq
  ON employee_task_time_requests (task_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS employee_task_time_requests_task_idx
  ON employee_task_time_requests (task_id, asked_at DESC);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_task_time_requests'] LOOP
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

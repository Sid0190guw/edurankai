// src/lib/task-duration-schema.ts — WHERE THE TIME ALLOWED FOR A TASK IS KEPT.
//
// Created by "Create module tables" on /admin/setup (the 'task-durations' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/task-durations.sql; the two are compared byte for byte by
// src/lib/task-duration-schema-sync.test.ts. Request-time DDL is off in production, so until one of them
// runs, the board creates tasks exactly as before and says the time allowed is not switched on yet.
// db/task-durations-rollback.sql undoes it.
//
//   employee_tasks, four new columns     what a task carries NOW: allocated_us, its time allowed in whole
//                                        microseconds (a BIGINT, directive I.3.3), or duration_exception,
//                                        the stated reason it has no set time; and who set either, when.
//                                        All four are nullable, and no reader that existed before names
//                                        them, so a database without them serves every task page as before.
//   employee_task_duration_changes       one row for every time a task's time allowed was set, the first
//                                        included: the value or the reason for no set time, the reason
//                                        for the change when it was one, who, and when. Written by the same
//                                        statement that changes the task, so the record cannot miss one.
//
// The reference to employee_tasks cascades, as employee_task_comments does: a change record has no meaning
// without its task, and tasks are archived here, never deleted. No CHECK: this project has no migration
// runner, and a CHECK cannot be widened by an IF NOT EXISTS statement; src/lib/task-duration-rule.ts and
// the writers in src/lib/employee-tasks.ts hold the rules. Written without backticks: the block below is a
// template literal.
//
// KEPT PRIVATE (the last statement), as the mail log and the absence switch are. Supabase gives its public
// data API every new table; the site does not use that API. So row security is turned on for the new table
// where it is off and every privilege on it is taken from the two API roles, when they exist. The site
// connects as the table's owner, which row security does not bind (FORCE is not used). Pressing the setup
// button again changes nothing; each statement is idempotent. employee_tasks itself is not touched beyond
// its four new columns.
import { ensureBatch } from '@/lib/ensure-once';

export const TASK_TIME_SCHEMA_KEY = 'task_time_allowed_v1';

export const TASK_TIME_TABLES: readonly string[] = Object.freeze(['employee_task_duration_changes']);

/** The columns added to employee_tasks, in the order they are added. */
export const TASK_TIME_TASK_COLUMNS: readonly string[] = Object.freeze([
  'allocated_us', 'duration_exception', 'duration_set_by_user_id', 'duration_set_at',
]);

/** The columns of employee_task_duration_changes. */
export const TASK_TIME_CHANGE_COLUMNS: readonly string[] = Object.freeze([
  'id', 'task_id', 'allocated_us', 'exception_reason', 'change_reason', 'set_by_user_id', 'set_at',
]);

const TASK_TIME_DDL = `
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
`;

/**
 * Add the four columns and create the change record if they are absent, then keep the record private. A
 * no-op in production, where request-time DDL is off: there the button or the hand-run file does it.
 */
export function ensureTaskTimeSchema(): Promise<void> {
  return ensureBatch(TASK_TIME_SCHEMA_KEY, TASK_TIME_DDL);
}

-- db/task-durations-rollback.sql — UNDO THE TIME ALLOWED FOR TASKS.
--
-- The time allowed for a task (the owner, 2026-12-30) is set up through Create module tables on
-- /admin/setup (src/lib/task-duration-schema.ts, ensureTaskTimeSchema; the row is task-durations) or
-- db/task-durations.sql. This is its reverse script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every task's time allowed, every recorded reason for no set time, and the record of
-- who set each one and why it changed. The tasks themselves are not touched: their titles, people,
-- statuses, due dates, comments and history stay as they are.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these. With them gone the board creates tasks without
-- a time allowed, exactly as before Create module tables was pressed, and every task page says the time
-- allowed is not switched on yet.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to remove the time allowed for tasks.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS employee_task_duration_changes;
  ALTER TABLE employee_tasks DROP COLUMN IF EXISTS allocated_us;
  ALTER TABLE employee_tasks DROP COLUMN IF EXISTS duration_exception;
  ALTER TABLE employee_tasks DROP COLUMN IF EXISTS duration_set_by_user_id;
  ALTER TABLE employee_tasks DROP COLUMN IF EXISTS duration_set_at;
  RAISE NOTICE 'Dropped employee_task_duration_changes and the four time-allowed columns on employee_tasks.';
END $$;

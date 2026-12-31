-- db/task-work-time-rollback.sql — UNDO THE TIME WORKED ON A TASK.
--
-- The time worked on a task (the owner, 2026-12-30) is set up through Create module tables on /admin/setup
-- (src/lib/task-work-time-schema.ts, ensureTaskWorkTimeSchema; the row is task-work-time) or
-- db/task-work-time.sql. This is its reverse script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statement is inside a DO block guarded by a boolean that is
-- FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone. Pasting the whole
-- file as it is executes nothing.
--
-- WHAT IT DESTROYS: every entry of time worked, by timer or by hand, running or stopped, voided or not, with its
-- note and the reason it was voided. A timer running when this runs is gone with it.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one. Tasks, their time allowed, its record and the
-- requests for more time are not touched. With it gone, every task's page says recording time worked is not
-- switched on yet, and nothing else changes.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to remove the time worked on tasks.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS employee_task_time_entries;
  RAISE NOTICE 'Dropped employee_task_time_entries.';
END $$;

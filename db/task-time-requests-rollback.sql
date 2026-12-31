-- db/task-time-requests-rollback.sql — UNDO ASKING FOR MORE TIME ON A TASK.
--
-- Asking for more time on a task (the owner, 2026-12-30) is set up through Create module tables on
-- /admin/setup (src/lib/task-time-request-schema.ts, ensureTaskTimeRequestSchema; the row is
-- task-time-requests) or db/task-time-requests.sql. This is its reverse script, which every new table
-- ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statement is inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every request for more time, open or closed, with its reason and how it was decided.
-- What an approval already changed stays: a task's time allowed and due date are not touched, and the
-- record of the time allowed (employee_task_duration_changes) keeps each setting an approval made.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one. With it gone, every task's page says asking
-- for more time is not switched on yet, and nothing else changes.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to remove the requests for more time.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS employee_task_time_requests;
  RAISE NOTICE 'Dropped employee_task_time_requests.';
END $$;

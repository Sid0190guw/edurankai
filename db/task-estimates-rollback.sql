-- db/task-estimates-rollback.sql — UNDO THE SUGGESTED TIMES KEPT WITH EACH SETTING.
--
-- A suggested time from finished work (the owner, 2026-12-30) is set up through Create module tables on
-- /admin/setup (src/lib/task-estimate-schema.ts, ensureTaskEstimateSchema; the row is task-estimates) or
-- db/task-estimates.sql. This is its reverse script.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean that is
-- FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone. Pasting the whole
-- file as it is executes nothing.
--
-- WHAT IT DESTROYS: the suggestion recorded with every setting of a time allowed, and every reason given for a
-- first time allowed outside the suggested range. The settings themselves are not touched: each task keeps its
-- time allowed, and its record keeps who set it, when, the value, the reason for no set time and the reason for
-- each change.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these columns. With them gone the time allowed is set exactly
-- as before they were added, with no suggestion shown and none recorded, and every task's record of settings
-- reads as it did.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to remove the suggested times kept with each setting.';
    RETURN;
  END IF;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggested_us;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggested_low_us;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggested_high_us;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggestion_tasks;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggestion_method;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS suggestion_department_id;
  ALTER TABLE employee_task_duration_changes DROP COLUMN IF EXISTS override_reason;
  RAISE NOTICE 'Dropped the seven suggestion columns from employee_task_duration_changes.';
END $$;

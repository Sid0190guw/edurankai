-- db/task-estimates.sql
-- A suggested time from finished work (the owner, 2026-12-30; Enterprise OS directive I.11.1, I.11.2, III.5.3
-- and III.5.4).
--
-- WHAT IT DOES. Adds seven nullable columns to employee_task_duration_changes, the record of every setting of a
-- task's time allowed: suggested_us, suggested_low_us and suggested_high_us (the time suggested from finished
-- work and the range most of it fell in, in whole microseconds), suggestion_tasks (how many finished tasks it
-- came from), suggestion_method (the method that made it), suggestion_department_id (the department whose
-- finished work was read) and override_reason (why a first time allowed was set outside that range).
--
-- WHAT IT DOES NOT DO. It writes no row and changes no setting already recorded: every earlier setting keeps its
-- record as it is, with nothing in the new columns. It creates no table, changes no existing column and nobody's
-- access, and nothing compares anybody with anybody. It needs the time allowed for each task and the time worked
-- to be set up first (db/task-durations.sql and db/task-work-time.sql, or those rows of Create module tables):
-- it adds to the first's record and reads the second's entries to make a suggestion.
--
-- The "Create module tables" button on /admin/setup does the same and is the easier way: this file is for a
-- paste into the SQL editor, as one block. It is idempotent: running it twice does nothing the second time. To
-- undo it, see db/task-estimates-rollback.sql.
--
-- Kept byte for byte in step with TASK_ESTIMATE_DDL in src/lib/task-estimate-schema.ts by
-- src/lib/task-estimate-schema-sync.test.ts. Edit task-estimate-schema.ts and regenerate; never edit the
-- generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_low_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_high_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_tasks INTEGER;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_method TEXT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_department_id TEXT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS override_reason TEXT;

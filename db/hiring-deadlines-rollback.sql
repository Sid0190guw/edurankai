-- db/hiring-deadlines-rollback.sql — UNDO THE HIRING CLOCK'S FOUR TABLES.
--
-- The hiring clock (#81) creates hiring_deadline_settings, hiring_role_priorities,
-- hiring_deadline_extensions and hiring_deadline_closures through Create module tables on /admin/setup
-- (src/lib/recruitment/hiring-deadlines.ts, ensureHiringDeadlineSchema; the row is hiring-deadlines).
-- This is their reverse script, which every new table ships with (recruitment checklist O5).
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a
-- boolean that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block
-- alone. Pasting the whole file as it is executes nothing.
--
-- TURN THE CLOCK OFF FIRST, on /admin/recruitment/deadlines. Then nothing is being closed while the
-- tables go.
--
-- WHAT IT DESTROYS: the clock's switch and its windows, every posting priority with its reason, every
-- application's extra days with its reason, and the record of every application the clock closed (who
-- held it, the deadline, and whether the email went). audit_log keeps its own 'hiring_deadlines.*' and
-- 'application.closed_by_deadline' lines, and an application the clock closed stays closed:
-- applications.status is not restored by this, because reopening an application is a person's decision.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these four. With them gone, the deadlines page says
-- they are missing, the windows read as the defaults, the switch reads as off and the daily run closes
-- nothing, exactly as before Create module tables was pressed.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the hiring clock tables.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS hiring_deadline_closures;
  DROP TABLE IF EXISTS hiring_deadline_extensions;
  DROP TABLE IF EXISTS hiring_role_priorities;
  DROP TABLE IF EXISTS hiring_deadline_settings;
  RAISE NOTICE 'Dropped the four hiring clock tables.';
END $$;

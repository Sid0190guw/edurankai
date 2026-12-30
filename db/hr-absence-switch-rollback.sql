-- db/hr-absence-switch-rollback.sql — UNDO THE ABSENCE SWITCH'S TABLES.
--
-- The absence switch (the owner, 2026-12-30) creates hr_absence_switch_settings, hr_absence_switch_offs and
-- hr_absence_switch_warnings through Create module tables on /admin/setup (src/lib/hr/absence-switch-schema.ts,
-- ensureAbsenceSwitchSchema; the row is hr-absence-switch) or db/hr-absence-switch.sql. This is its reverse
-- script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- SWITCH BACK ON EVERY SIGN-IN THAT IS STILL OFF FIRST, from /portal/manager/sign-ins or
-- /admin/hr/attendance/absence-switch. Dropping the tables does not switch anybody's sign-in back on: it
-- only forgets that the switch did it, and the lists that say who to switch back on go with it.
--
-- WHAT IT DESTROYS: the switch's setting, every switch-off and who switched each back on and why, and every
-- warning. audit_log keeps its own 'hr.absence.*' and 'hr.absence_switch.*' lines.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these. With them gone, the switch says it is not set up
-- and the nightly sweep switches nobody off, exactly as before Create module tables was pressed.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the absence switch tables.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS hr_absence_switch_warnings;
  DROP TABLE IF EXISTS hr_absence_switch_offs;
  DROP TABLE IF EXISTS hr_absence_switch_settings;
  RAISE NOTICE 'Dropped the three absence switch tables.';
END $$;

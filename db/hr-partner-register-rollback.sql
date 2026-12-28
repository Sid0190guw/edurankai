-- db/hr-partner-register-rollback.sql — UNDO THE HR PARTNER REGISTER'S TABLE.
--
-- The HR partner register (Directive XXIII slice J1) creates hr_partner_assignments through Create
-- module tables on /admin/setup (src/lib/hr/partner-schema.ts, ensureHrPartnerSchema; the row is
-- hr-partner-register) or db/hr-partner-register.sql. This is its reverse script, which every new table
-- ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statement is inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every HR partner assignment, ended and withdrawn ones included, with who made,
-- ended or withdrew each one and why. audit_log keeps its own 'hr_partner.*' lines.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one, and nothing was routed by it. With it gone,
-- /portal/hr/partners says the register is not set up, and the portal shows no HR partner card,
-- exactly as before Create module tables was pressed.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the HR partner register.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS hr_partner_assignments;
  RAISE NOTICE 'Dropped hr_partner_assignments.';
END $$;

-- ================================================================================================
-- db/hr-staff-role-rollback.sql — UNDO db/hr-staff-role.sql.
--
-- WHO RUNS THIS: the owner, deliberately. NOTHING IN THIS FILE RUNS BY ACCIDENT: the block below is
-- guarded by `confirm boolean := FALSE;`. To run it, change FALSE to TRUE and execute the block.
--
-- WHAT IT DOES. Moves every account holding hr_staff back to `applicant` — the role an ordinary
-- employee account carries — and writes one audit_log row per account it moved. Their employee
-- records, leave, attendance and everything else are untouched; they lose the HR desk and nothing
-- more. The `hr_staff` enum label stays in the database, unused: Postgres cannot drop an enum label
-- without rebuilding the type, and an unused label grants nothing.
--
-- WHAT IT DOES NOT DO. It does not give anybody back an `hr` role they held before. If a person was
-- moved from hr to hr_staff, set them back on /admin/users by hand; this file cannot know who that was
-- except through audit_log (action user.role_change).
-- ================================================================================================

DO $$
DECLARE
  confirm boolean := FALSE;
  present boolean;
  moved int := 0;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to move hr_staff accounts to applicant.';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'user_role' AND e.enumlabel = 'hr_staff'
  ) INTO present;
  IF NOT present THEN
    RAISE NOTICE 'The hr_staff role was never added to this database. Nothing to undo.';
    RETURN;
  END IF;

  WITH changed AS (
    UPDATE users SET role = 'applicant', updated_at = NOW()
     WHERE role::text = 'hr_staff'
    RETURNING id
  ), logged AS (
    INSERT INTO audit_log (user_id, action, entity, entity_id, diff)
    SELECT NULL, 'user.role_change', 'user', id::text,
           jsonb_build_object('role', 'applicant', 'from', 'hr_staff', 'via', 'db/hr-staff-role-rollback.sql')
      FROM changed
    RETURNING 1
  )
  SELECT COUNT(*) INTO moved FROM logged;

  RAISE NOTICE 'Moved % account(s) from hr_staff to applicant.', moved;
END $$;

-- POSTCONDITION. Expect: still_hr_staff = 0.
SELECT COUNT(*) AS still_hr_staff FROM users WHERE role::text = 'hr_staff';

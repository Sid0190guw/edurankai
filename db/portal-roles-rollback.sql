-- ================================================================================================
-- db/portal-roles-rollback.sql — UNDO the hr_lead role of db/portal-roles.sql.
--
-- WHO RUNS THIS: the owner, deliberately. NOTHING IN THIS FILE RUNS BY ACCIDENT: the block below is
-- guarded by `confirm boolean := FALSE;`. To run it, change FALSE to TRUE and execute the block.
--
-- WHAT IT DOES. Moves every account holding hr_lead to hr_staff: they keep the HR desk and lose the
-- power to give it. One audit_log row per account moved. The labels stay in the database, unused:
-- Postgres cannot drop an enum label without rebuilding the type, and an unused label grants nothing.
-- Desk grants a lead already gave stay in force; take any back on /portal/hr/access or /admin/users.
-- To undo hr_staff itself, db/hr-staff-role-rollback.sql.
-- ================================================================================================

DO $$
DECLARE
  confirm boolean := FALSE;
  moved int := 0;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to move hr_lead accounts to hr_staff.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'user_role' AND e.enumlabel = 'hr_lead') THEN
    WITH changed AS (
      UPDATE users SET role = 'hr_staff', updated_at = NOW()
       WHERE role::text = 'hr_lead'
      RETURNING id
    ), logged AS (
      INSERT INTO audit_log (user_id, action, entity, entity_id, diff)
      SELECT NULL, 'user.role_change', 'user', id::text,
             jsonb_build_object('role', 'hr_staff', 'from', 'hr_lead', 'via', 'db/portal-roles-rollback.sql')
        FROM changed
      RETURNING 1
    )
    SELECT COUNT(*) INTO moved FROM logged;
    RAISE NOTICE 'Moved % account(s) from hr_lead to hr_staff.', moved;
  END IF;
END $$;

-- POSTCONDITION. Expect: still_hr_lead = 0 once the block ran with confirm := TRUE.
SELECT COUNT(*) AS still_hr_lead FROM users WHERE role::text = 'hr_lead';

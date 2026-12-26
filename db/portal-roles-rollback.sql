-- ================================================================================================
-- db/portal-roles-rollback.sql — UNDO the hr_lead and ops_coordinator roles of db/portal-roles.sql.
--
-- WHO RUNS THIS: the owner, deliberately. NOTHING IN THIS FILE RUNS BY ACCIDENT: each block below is
-- guarded by its own `confirm boolean := FALSE;`. To run one, change its FALSE to TRUE and execute it.
-- The two blocks are independent: undo one role and keep the other if that is the decision.
--
-- BLOCK 1 moves every account holding hr_lead to hr_staff: they keep the HR desk and lose the power
-- to give it. Desk grants a lead already gave stay in force; take any back on /portal/hr/access or
-- /admin/users.
--
-- BLOCK 2 moves every account holding ops_coordinator back to applicant: they keep their own portal
-- and lose /portal/organization/assign. Heads and reporting lines they recorded stay as recorded; the
-- Organization Graph is append-only and each change is in audit_log with their reason.
--
-- One audit_log row per account moved. The labels stay in the database, unused: Postgres cannot drop
-- an enum label without rebuilding the type, and an unused label grants nothing. To undo hr_staff
-- itself, db/hr-staff-role-rollback.sql.
-- ================================================================================================

-- BLOCK 1: hr_lead to hr_staff
DO $$
DECLARE
  confirm boolean := FALSE;
  moved int := 0;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Block 1: nothing done. Set confirm := TRUE in this block to move hr_lead accounts to hr_staff.';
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
    RAISE NOTICE 'Block 1: moved % account(s) from hr_lead to hr_staff.', moved;
  END IF;
END $$;

-- BLOCK 2: ops_coordinator to applicant
DO $$
DECLARE
  confirm boolean := FALSE;
  moved int := 0;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Block 2: nothing done. Set confirm := TRUE in this block to move ops_coordinator accounts to applicant.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'user_role' AND e.enumlabel = 'ops_coordinator') THEN
    WITH changed AS (
      UPDATE users SET role = 'applicant', updated_at = NOW()
       WHERE role::text = 'ops_coordinator'
      RETURNING id
    ), logged AS (
      INSERT INTO audit_log (user_id, action, entity, entity_id, diff)
      SELECT NULL, 'user.role_change', 'user', id::text,
             jsonb_build_object('role', 'applicant', 'from', 'ops_coordinator', 'via', 'db/portal-roles-rollback.sql')
        FROM changed
      RETURNING 1
    )
    SELECT COUNT(*) INTO moved FROM logged;
    RAISE NOTICE 'Block 2: moved % account(s) from ops_coordinator to applicant.', moved;
  END IF;
END $$;

-- POSTCONDITION. Expect 0 in a column once its block ran with confirm := TRUE.
SELECT (SELECT COUNT(*) FROM users WHERE role::text = 'hr_lead') AS still_hr_lead,
       (SELECT COUNT(*) FROM users WHERE role::text = 'ops_coordinator') AS still_ops_coordinator;

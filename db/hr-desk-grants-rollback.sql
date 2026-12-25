-- ================================================================================================
-- db/hr-desk-grants-rollback.sql — UNDO THE HR DESK ROLES GIVEN AT ONBOARDING.
--
-- HOW: Supabase dashboard, SQL editor, paste this whole file, Run. Not a terminal command.
-- WHO DOES NOT RUN THIS: the agent that wrote it. Nothing in this change connected to a database.
--
-- WHAT IT DOES. Every account that still holds hr_staff because of an open automatic grant goes back to
-- `applicant`, and those grants are closed with the reason "rolled back". A role given by hand on
-- /admin/users has no grant row and is not touched. The table is left in place (empty of open grants),
-- which is harmless: the code reads it and finds nothing to undo.
--
-- A SQL-editor paste runs as one transaction, so the roles and the grant rows move together or not at
-- all. Run twice, the second run changes nothing.
-- ================================================================================================

UPDATE users u
   SET role = 'applicant', updated_at = NOW()
 WHERE u.role::text = 'hr_staff'
   AND EXISTS (SELECT 1 FROM hr_desk_role_grants g WHERE g.user_id = u.id AND g.revoked_at IS NULL);

UPDATE hr_desk_role_grants
   SET revoked_at = NOW(), revoke_reason = 'rolled back by db/hr-desk-grants-rollback.sql'
 WHERE revoked_at IS NULL;


-- POSTCONDITION. Expect: open_grants = 0.
SELECT COUNT(*)::int AS open_grants FROM hr_desk_role_grants WHERE revoked_at IS NULL;

-- ================================================================================================
-- db/hr-desk-grants.sql — THE REGISTER OF HR DESK ROLES GIVEN AT ONBOARDING.
--
-- WHO RUNS THIS: nobody needs to. The "Create module tables" button on /admin/setup sends the same
-- statements (module hr-desk-grants, src/lib/workforce/desk-role-grant.ts). This file stays for the
-- SQL editor, if the button cannot be used.
-- HOW, IF YOU DO: open the Supabase dashboard, SQL editor, paste this whole file and press Run. It is
-- not a terminal command.
-- WHO DOES NOT RUN THIS: the agent that wrote it. Nothing in this change connected to a database.
--
-- WHAT IT IS FOR. When onboarding is marked Complete for somebody in People & Talent whose engagement
-- is not an internship, their account moves from `applicant` to `hr_staff` and the HR desk
-- (/portal/hr) opens for them. Each such change is one row here, and only a row here is ever undone:
-- when that record closes, leaves People & Talent or becomes an internship, the account goes back to
-- `applicant` (if it still reads hr_staff). A role given by hand on /admin/users has no row and is
-- never touched.
--
-- NEEDS THE hr_staff LABEL TOO: db/hr-staff-role.sql, or the same button (module hr-staff-role).
-- Until both exist, completing onboarding gives no role and says so on the screen.
--
-- SAFE ON PRODUCTION. Creates one empty table and two indexes, all IF NOT EXISTS. Changes no row and
-- nobody's access. Running it twice does nothing the second time.
-- ================================================================================================

CREATE TABLE IF NOT EXISTS hr_desk_role_grants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL,
  employee_id    uuid NOT NULL,
  granted_at     timestamptz NOT NULL DEFAULT NOW(),
  granted_by     uuid,
  grant_surface  text,
  revoked_at     timestamptz,
  revoked_by     uuid,
  revoke_reason  text
);

-- One open grant per record.
CREATE UNIQUE INDEX IF NOT EXISTS hr_desk_role_grants_open_record
  ON hr_desk_role_grants (employee_id) WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS hr_desk_role_grants_open_user
  ON hr_desk_role_grants (user_id) WHERE revoked_at IS NULL;

-- POSTCONDITION. Expect: hr_desk_role_grants_present = true.
SELECT to_regclass('public.hr_desk_role_grants') IS NOT NULL AS hr_desk_role_grants_present;

-- ================================================================================================
-- db/hr-desk-grants.sql — THE REGISTER OF HR DESK ROLES GIVEN AT ONBOARDING OR BY THE HR LEAD.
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
-- NEEDS THE ROLE LABELS TOO: db/portal-roles.sql, or the same button (module hr-staff-role).
-- Until both exist, completing onboarding gives no role and says so on the screen.
--
-- SAFE ON PRODUCTION. Creates one empty table and two indexes and adds three columns, all IF NOT
-- EXISTS. Changes no row and nobody's access. Running it twice does nothing the second time.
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

-- WHERE A GRANT CAME FROM (2026-12-26). 'onboarding' is the automatic grant above; 'lead' is a desk
-- given by the HR lead on /portal/hr/access, with the lead's reason. revoke_surface names the screen
-- that ended a grant, so a desk taken back on /portal/hr/access is not given again automatically by
-- the next onboarding completion. Additive and defaulted: every existing row reads as 'onboarding'.
ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS grant_source text NOT NULL DEFAULT 'onboarding';
ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS grant_reason text;
ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS revoke_surface text;

-- POSTCONDITION. Expect: hr_desk_role_grants_present = true, source_columns = 3.
SELECT to_regclass('public.hr_desk_role_grants') IS NOT NULL AS hr_desk_role_grants_present,
       (SELECT COUNT(*) FROM information_schema.columns
         WHERE table_name = 'hr_desk_role_grants'
           AND column_name IN ('grant_source', 'grant_reason', 'revoke_surface')) AS source_columns;

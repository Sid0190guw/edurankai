-- ================================================================================================
-- db/hr-staff-role.sql — ADD THE `hr_staff` ROLE TO THE DATABASE.
--
-- WHO RUNS THIS: nobody needs to any more. The "Create module tables" button on /admin/setup sends
-- the same statement (module hr-staff-role, src/lib/auth/role-labels.ts) and reads pg_enum after it.
-- This file stays for the SQL editor, if the button cannot be used.
-- HOW, IF YOU DO: open the Supabase dashboard, SQL editor, paste this whole file and press Run. It is
-- not a command: typed into PowerShell or a terminal, `db/hr-staff-role.sql` is only a file name and
-- the shell answers "not recognized". From a terminal it is `psql "<connection string>" -f db/hr-staff-role.sql`.
-- WHO DOES NOT RUN THIS: the agent that wrote it. Nothing in this change connected to a database.
--
-- WHAT IT DOES. users.role is a Postgres ENUM (user_role). The code now knows a role called
-- hr_staff — HR staff who work from the portal's HR desk (/portal/hr) and hold no admin console. Its
-- abilities are written in src/lib/auth/permissions.ts and are exactly two:
--
--   employee.manage   the HR desk: the register, one person's working record, today's attendance,
--                     what is coming due; organisation-wide task assignment on /portal/tasks.
--   leave.approve     every pending leave request in the company, on /portal/approvals.
--
-- It does NOT hold admin.access, so the admin console refuses it and sends it to /portal.
--
-- SAFE ON PRODUCTION. One statement, ADD VALUE IF NOT EXISTS: it adds a label to the enum and
-- changes no row. Running it twice does nothing the second time. Until somebody is given the role
-- on /admin/users, nobody's access changes at all.
--
-- AFTER RUNNING IT: open /admin/users, pick the person, choose "HR staff (portal desk, no admin
-- console)" and save. That is an audited role change (user.role_change in audit_log). If the person
-- currently holds the `hr` role, moving them to hr_staff REMOVES their admin console — decide that
-- per person; nothing here moves anybody.
--
-- ROLLBACK: db/hr-staff-role-rollback.sql. Postgres cannot drop an enum label in place; the rollback
-- moves anybody holding the role back to `applicant` and leaves the unused label behind, which is
-- harmless.
-- ================================================================================================

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_staff';

-- POSTCONDITION. Read from the catalogue as text, so it is legal in the same transaction as the ADD
-- (a SQL-editor paste runs as one transaction, and using the new label itself there is refused).
-- Expect: hr_staff_role_present = true.
SELECT EXISTS (
  SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
   WHERE t.typname = 'user_role' AND e.enumlabel = 'hr_staff'
) AS hr_staff_role_present;

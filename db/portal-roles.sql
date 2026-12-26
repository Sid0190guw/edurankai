-- ================================================================================================
-- db/portal-roles.sql — ADD THE PORTAL ROLES TO THE DATABASE: hr_staff, hr_lead, ops_coordinator.
--
-- WHO RUNS THIS: nobody needs to. The "Create module tables" button on /admin/setup sends the same
-- statements (module hr-staff-role, src/lib/auth/role-labels.ts) and reads pg_enum after them. This
-- file is for the SQL editor, if the button cannot be used.
-- HOW, IF YOU DO: open the Supabase dashboard, SQL editor, paste this whole file and press Run. It is
-- not a command: typed into PowerShell or a terminal, `db/portal-roles.sql` is only a file name.
-- WHO DOES NOT RUN THIS: the agent that wrote it. Nothing in this change connected to a database.
--
-- WHAT IT DOES. users.role is a Postgres ENUM (user_role). The code knows these portal roles, whose
-- abilities are written in src/lib/auth/permissions.ts (PERMS_BY_ROLE) and nowhere else:
--
--   hr_staff   the HR desk at /portal/hr: the register, today, coming due, job postings, offer
--              letters at the offer stage, and every leave request on /portal/approvals.
--   hr_lead    everything hr_staff holds, plus /portal/hr/access: giving and taking back the HR desk
--              (hr_staff, nothing else) for open, non-intern records in People & Talent and the
--              Founder's & Executive Office, never their own, with a written reason.
--   ops_coordinator  /portal/organization/assign: who heads a department and who reports to whom,
--              through the console's own writer, each with a written reason. Never for themselves,
--              never for or onto an account with the admin console, never an internship as a head
--              or a manager, never a loop. No HR desk and no employee records.
--
-- None holds admin.access, so the admin console refuses all three and sends them to /portal.
--
-- SAFE ON PRODUCTION. ADD VALUE IF NOT EXISTS adds a label to the enum and changes no row. Running it
-- twice does nothing the second time. Until somebody is given a role on /admin/users, nobody's access
-- changes at all.
--
-- AFTER RUNNING IT: open /admin/users, pick the person, choose the role and save. That is an audited
-- role change (user.role_change in audit_log). If the person holds a console role today, moving them
-- to a portal role REMOVES their admin console; decide that per person.
--
-- ROLLBACK: db/portal-roles-rollback.sql.
-- ================================================================================================

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_staff';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'hr_lead';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ops_coordinator';

-- POSTCONDITION. Read from the catalogue as text, so it is legal in the same transaction as the ADD
-- (a SQL-editor paste runs as one transaction, and using a new label itself there is refused).
-- Expect one row per label, every one present = true.
SELECT l.label, EXISTS (
         SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'user_role' AND e.enumlabel = l.label
       ) AS present
  FROM (VALUES ('hr_staff'), ('hr_lead'), ('ops_coordinator')) AS l(label);

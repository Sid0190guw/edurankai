# Database readiness

## How a table reaches production

Schema changes at request time are refused in production, and `ensureOnce()` does not run there. A new
table therefore needs:

1. a hand-run file in `db/`, which the owner applies; and
2. an entry in `BOOTSTRAP_MODULES` (`src/lib/bootstrap-modules.ts`), so that **Create module tables** at
   `/admin/setup` can create it. A done-flag in that path must allow the operator's run.

A file in the repository is not applied until the owner runs it. Readers of a new table retry with a
narrower query, or show that the table is not there yet, rather than failing the page.

## Tables needed by this series

| Table | For | State |
|---|---|---|
| none | The HRMS catalogue and tools | The catalogue is in the repository and the tools store nothing. |
| `recruit_confirmations`, `recruit_vacancy_events` | The recruitment desk: confirmations the publication gate reads, and every change to a vacancy with its reason (recruitment C1); the vacancy lifecycle's daily run writes its `auto-filled` lines there too, and fills nothing without it (C2b-2) | `db/recruitment-schema.sql`, also created by **Create module tables** (`recruitment-store`); reverse script `db/recruitment-rollback.sql`. Not applied until the owner runs one of them. Until then the desk shows that they are missing and changes nothing. |
| `recruit_waitlist` | The waitlist of a vacancy whose every seat is held: one application per role in the order it was added, closed as offered or removed with a reason (recruitment C2) | `db/recruitment-waitlist-schema.sql`, also created by **Create module tables** (`recruitment-waitlist`); reverse script `db/recruitment-waitlist-rollback.sql`. Not applied until the owner runs one of them. Until then the offer pages and the vacancy desks say the waitlist is not set up, nobody can be put on one, and offers are issued as before. The seat lock needs no table of its own: a reservation is the offer letter. It reads `hr_employees` and `hiring_requisitions` when they exist; a table that does not exist is read as empty, and with the seat gate on any other failure to read one refuses the offer. Its second shape (C2b-3): `added_by_user_id` may be empty and a `source` column (`staff` or `apply`, default `staff`) says who made each place, so that Apply can add a place nobody on the staff made. Two additive statements in the same file and module (`ALTER COLUMN added_by_user_id DROP NOT NULL`, `ADD COLUMN IF NOT EXISTS source`), which a table made before 2026-12-27 needs, since `CREATE TABLE IF NOT EXISTS` leaves an existing table's shape alone; the file's last row says whether both are in place. Until they have run, Apply adds no place and records why in the audit log, the job page promises no place (it reads the shape from the catalogue, `waitlistShape()`), and the seats page says Apply adds none, while the offer pages and the desks read and write either shape. |
| acknowledgements | Application acknowledgements (recruitment C) | Not written yet. |
| pay sources | Market pay ranges (recruitment C) | Not written yet. |
| catalogue, grants and access requests | HRMS vertical slice | Not written yet. |
| `user_role` enum label `hr_staff` | The HR desk role | One `ALTER TYPE ... ADD VALUE IF NOT EXISTS`, sent by **Create module tables** (`hr-staff-role`, which then reads `pg_enum` and fails the row if the label is missing), or pasted from `db/hr-staff-role.sql` into the SQL editor; reverse script `db/hr-staff-role-rollback.sql`. Not applied until the owner does one of them. The HR desk itself needs no new table. |
| `hr_desk_role_grants` | The HR desk role given at onboarding to People & Talent records that are not internships, and taken back with the record | Created by **Create module tables** (`hr-desk-grants`) or pasted from `db/hr-desk-grants.sql`; reverse script `db/hr-desk-grants-rollback.sql` (returns every automatic grant still open to `applicant`). Until it exists, completing onboarding gives no role and the screen says to press the button. Needs the `hr_staff` label too. |
| none | The HR workbench and the onboarding trigger | Reads `hr_employees`, `applications` and `roles`, which exist. Nothing is stored. |
| `user_role` enum labels `hr_lead`, `ops_coordinator` | The HR lead and the Operations coordinator | The same kind of statement, sent by **Create module tables** (`hr-staff-role` now adds all three portal labels and fails the row if any is missing) or pasted from `db/portal-roles.sql`; reverse script `db/portal-roles-rollback.sql` (two independent blocks, each off until its `confirm` is set). Not applied until the owner does one of them. Until then neither role can be given. |
| `hr_desk_role_grants`: `grant_source`, `grant_reason`, `revoke_surface` | Who gave a desk (onboarding or a lead), the lead's reason, and where it was taken back | `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, defaulted, in the same module (`hr-desk-grants`) and `db/hr-desk-grants.sql`. At the last health check that module had not run on production, so the table itself may not exist yet. Readers fall back to the older columns when these are missing. |
| `org_relationships` (the Organization Graph) | Department heads and reporting lines recorded from `/portal/organization/assign` | Exists where the graph module has run. The page checks for it on every request and records nothing without it, saying so. |
| `hr_promotions.to_employment_type` | The conversion that ends an internship | Read only. A database without the table or the column has recorded no conversion, and everybody stays as they were. |
| `hiring_deadline_settings`, `hiring_role_priorities`, `hiring_deadline_extensions`, `hiring_deadline_closures` | The hiring clock: its switch and windows, a posting's priority, an application's extra days, and every closure with who held it and whether the email went | Created by **Create module tables** (`hiring-deadlines`); reverse script `db/hiring-deadlines-rollback.sql` (added with recruitment C2, off until its `confirm` is set). Additive; nothing existing changes. Until they exist the page says so, the windows are the defaults, the switch reads as off and the daily run closes nothing. |

Each will ship with a reverse script, and every migration is additive: nothing existing is dropped,
renamed or overwritten.

## Outstanding owner action

Press **Create module tables** at `/admin/setup` (signed in with settings edit). At the last check the
health report counted 72 of 76 monitored tables present.

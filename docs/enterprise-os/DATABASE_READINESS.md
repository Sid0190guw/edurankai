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
| `recruit_confirmations`, `recruit_vacancy_events` | The recruitment desk: confirmations the publication gate reads, and every change to a vacancy with its reason (recruitment C1) | `db/recruitment-schema.sql`, also created by **Create module tables** (`recruitment-store`); reverse script `db/recruitment-rollback.sql`. Not applied until the owner runs one of them. Until then the desk shows that they are missing and changes nothing. |
| waitlist | Vacancy lifecycle (recruitment C) | Not written yet. |
| acknowledgements | Application acknowledgements (recruitment C) | Not written yet. |
| pay sources | Market pay ranges (recruitment C) | Not written yet. |
| catalogue, grants and access requests | HRMS vertical slice | Not written yet. |
| `user_role` enum label `hr_staff` | The HR desk role | One `ALTER TYPE ... ADD VALUE IF NOT EXISTS`, sent by **Create module tables** (`hr-staff-role`, which then reads `pg_enum` and fails the row if the label is missing), or pasted from `db/hr-staff-role.sql` into the SQL editor; reverse script `db/hr-staff-role-rollback.sql`. Not applied until the owner does one of them. The HR desk itself needs no new table. |
| `hr_desk_role_grants` | The HR desk role given at onboarding to People & Talent records that are not internships, and taken back with the record | Created by **Create module tables** (`hr-desk-grants`) or pasted from `db/hr-desk-grants.sql`; reverse script `db/hr-desk-grants-rollback.sql` (returns every automatic grant still open to `applicant`). Until it exists, completing onboarding gives no role and the screen says to press the button. Needs the `hr_staff` label too. |
| none | The HR workbench and the onboarding trigger | Reads `hr_employees`, `applications` and `roles`, which exist. Nothing is stored. |

Each will ship with a reverse script, and every migration is additive: nothing existing is dropped,
renamed or overwritten.

## Outstanding owner action

Press **Create module tables** at `/admin/setup` (signed in with settings edit). At the last check the
health report counted 72 of 76 monitored tables present.

# Permission matrix

## Where permissions are decided

| Layer | Where | What it decides |
|---|---|---|
| Admin pages | `src/middleware.ts` | `/admin/*` needs an admin-capable role, then a VIEW of the section mapped to the path by longest prefix. A role without the console is sent to its own workspace: the three AquinTutor scopes to their panels, `hr_staff` to `/portal` (`adminBounceFor()` in `src/lib/workforce/landing.ts`). |
| HR desk | `requireHrDesk()` in `src/lib/workforce/hr-desk.ts` | `/portal/hr/*` needs `employee.manage` in the compiled matrix, and refuses an internship record, a closed record, an ambiguous record or a lookup that did not answer. |
| Section checks | `canAccessSection()` in `src/lib/auth/permissions.ts` | View, edit or delete on a section; built-in roles and custom roles. |
| Named permissions | `can()` and the registry's `hasPermission()` | A specific capability such as `mail.manage`. |
| Admin APIs | each route under `src/pages/api/admin/` | Middleware does not cover these; every route checks for itself. |
| Page writes | the page's own frontmatter | A POST that changes data asks for edit on its section, or the named permission its API asks for (`holdsNamedPermission()` in `src/lib/auth/page-permission.ts`). |

The role by permission table itself is rendered from the code at `/admin/access-preview`, so it is not
copied here.

## Gates on the surfaces added in this series

| Surface | Gate | Why that gate |
|---|---|---|
| `/admin/hr/operating-model` | Sign-in, then view of `hr` | Reads only the catalogue in the repository; no person, no write. |
| `/admin/hr/operating-tools` | Sign-in, then view of `hr` | Computes on what is typed and stores nothing, so there is no write to guard. Forms POST to keep typed figures out of URLs and logs. |
| `/admin/recruitment/seats/[id]` | Sign-in, then `applications.view` to see; `roles.edit` for every write, both through `can()` | The recruitment desk for one vacancy. Records confirmations and changes the vacancy; each change commits with its event in one transaction, and a stale page is refused. No candidate is shown. |
| `/admin/roles/[id]` status control | `roles.edit` (unchanged) | A status that stops recruiting (PAUSED, CLOSED, ARCHIVED) now needs a reason, written to the audit entry and the vacancy history. With the site switch `recruitmentPublicationGate` on, Publish is refused for a role that does not pass the gate. |
| `/portal/hr`, `/portal/hr/people`, `/portal/hr/people/[id]`, `/portal/hr/today`, `/portal/hr/ending` | `requireHrDesk()` | The HR desk for people who work in HR, without the admin console. Reads work facts only, never pay, identity numbers, bank details, leave reasons, the punch log or wellness data. Opening a record writes an audit row (`hr_desk.record_view`). |

## The `hr_staff` role

HR staff who work from the portal. It holds `employee.manage` and `leave.approve` and nothing else: no
`admin.access`, no money, no payroll, no applicant data, no console section. Leave is decided on
`/portal/approvals` through `decideLeave()`, which checks `leave.approve` again at the write. The role
exists in the database only after the owner runs `db/hr-staff-role.sql`; it is then given to a person on
`/admin/users`, which is an audited role change.

Every new surface that writes will ask for edit (or a named permission) on the write itself, and will
record an audit row before reporting success.

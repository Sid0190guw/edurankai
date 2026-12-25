# Permission matrix

## Where permissions are decided

| Layer | Where | What it decides |
|---|---|---|
| Admin pages | `src/middleware.ts` | `/admin/*` needs an admin-capable role, then a VIEW of the section mapped to the path by longest prefix. |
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

Every new surface that writes will ask for edit (or a named permission) on the write itself, and will
record an audit row before reporting success.

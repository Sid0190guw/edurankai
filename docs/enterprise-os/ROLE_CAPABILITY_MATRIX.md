# Role and capability matrix

## Where it lives

The matrix is not copied into this file, so it cannot drift from the code.

| What | Where |
|---|---|
| The 22 starter rows (R01 to R22), as data | `src/lib/hrms/catalogue-seed.ts` |
| The registers built from them, the consistency check and the access diff | `src/lib/hrms/catalogue.ts` |
| Every role with its skill, evidence test, duty and feature, and an access preview | `/admin/hr/operating-model` |
| What is actually enforced today | `src/lib/auth/permissions.ts` and `src/lib/auth/registry.ts` |
| The roles that work from the portal and never the console (`hr_staff`, `hr_lead`, `ops_coordinator`) | `PORTAL_WORKSPACE_ROLES` in `src/lib/workforce/landing.ts`; what each holds is in `docs/enterprise-os/PERMISSION_MATRIX.md` |

## Rules the catalogue follows

1. **Proposed, not appointed.** Every entry has status `proposed`. A role template appoints nobody and
   sets no pay.
2. **Titles are unverified.** Every title starts unverified. R13 to R17 (employee relations,
   performance management, compensation and benefits, workforce planning, organisational development)
   must be checked against the organisation's authorised records before use.
3. **A skill is observed, not inferred.** Each skill names the observable test that shows it and who
   verifies it. A job title is never evidence of a skill.
4. **A duty never grants access.** Every seeded feature defaults to `request_only`. Access needs a
   grant approved by a named person, with a purpose, a start, an end and no revocation.
5. **Stable keys.** R, S, D and F numbers never change. A replaced entry is deprecated and names its
   replacement.

Proven by `src/lib/hrms/hrms.test.ts` ("the starter catalogue" and "the access diff").

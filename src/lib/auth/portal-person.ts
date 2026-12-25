// src/lib/auth/portal-person.ts — WHOSE OWN PAGES ARE IN THE PORTAL.
//
// Every hired employee keeps the `applicant` role, so for years "is this person's role applicant?" was
// how a page asked "is this the person's own portal?" — their application, their requests, their
// wallet, the apply steps. Those pages redirected every other role to /admin.
//
// `hr_staff` broke that reading. It is given to People & Talent hires when their onboarding finishes
// (src/lib/workforce/desk-role-grant.ts), and it is a role WITHOUT the admin console: /admin sends it
// back to /portal. Asked the old way, an HR hire would lose their own application, requests and wallet
// the moment the HR desk opened for them, and land in a loop on the way. The owner approved keeping
// those pages open to the HR desk role on 2026-12-26, because each shows only the person's own data.
//
// So a page that means "this person's own portal" asks isPortalPerson(), and a page that means "staff"
// asks the opposite of it. The roles here are the applicant role and the roles whose workspace is the
// portal (PORTAL_WORKSPACE_ROLES in src/lib/workforce/landing.ts, the list /admin bounces to /portal),
// so the two cannot drift: a role the console turns away is a role the portal keeps.
//
// THIS IS NOT A PERMISSION. It opens nothing a stranger could not reach by signing up: every page that
// asks it scopes its rows to the signed-in account. Powers are asked with can() and the gates beside it.
import { PORTAL_WORKSPACE_ROLES } from '@/lib/workforce/landing';

/** The applicant role and every role whose home is the portal rather than the console. */
export const PORTAL_PERSON_ROLES: readonly string[] = Object.freeze(['applicant', ...PORTAL_WORKSPACE_ROLES]);

/** Is this role's home the portal, so the person's own portal pages are theirs? */
export function isPortalPerson(role: unknown): boolean {
  const r = String(role ?? '').trim().toLowerCase();
  return r !== '' && PORTAL_PERSON_ROLES.includes(r);
}

// src/lib/workforce/form-origin.ts — WAS THIS FORM SENT FROM ANOTHER SITE?
//
// Browsers name the origin of every request in Sec-Fetch-Site. The session cookie is SameSite=Lax
// already (src/lib/auth/cookie.ts), so a form another site posts arrives signed out; the portal pages
// that change somebody's access or authority refuse it by name as well. A request without the header
// (an older browser) is left to the cookie rule.
//
// NOT the Origin header against the request URL: production requests reach the server as
// https://localhost (the platform's internal origin), so that comparison would refuse every real
// form. Sec-Fetch-Site is set by the browser and does not depend on how the server sees itself.
//
// PURE: no database and no import.

export function crossSitePost(request: Request): boolean {
  const site = String(request.headers.get('sec-fetch-site') || '').trim().toLowerCase();
  return site !== '' && site !== 'same-origin' && site !== 'none';
}

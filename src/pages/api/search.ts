// GET /api/search?q=<term> - the command palette (Ctrl+K, and Search on the floating button).
// Its only caller is public/cmdk.js, which AdminLayout loads on every admin page.
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { canOpenAdmin } from '@/lib/auth/admin-access';
import { getViewableSectionKeys } from '@/lib/auth/permissions';
import { withDbTimeout, withDbRetry, isDbUnavailable } from '@/lib/db-timeout';
import { ADMIN_NAV, navForSectionKeys, searchNav } from '@/lib/admin-nav';
import { likeTerm } from '@/pages/api/admin/search';

// =================================================================================================
// WHAT THIS USED TO ANSWER, AND TO WHOM
// =================================================================================================
//
// It asked one question: is somebody signed in. An applicant's session is a session, so any
// applicant could call this URL and read other people's names, email addresses, roles and
// application numbers. /api/* is outside the middleware's admin gate, so nothing else asked.
//
// It also offered a hand-kept list of 27 pages to every caller, including pages the caller's role
// cannot open. That list is a disclosure of its own (what exists, and who works on what), and it
// was a third copy of the menu, already out of date with the other two.
//
// WHAT IT ANSWERS NOW
//
//   - The same door as the admin console: canOpenAdmin, bounded and retried like the middleware's
//     own gates. A failure there refuses; it never degrades into an answer.
//   - Pages come from the sidebar catalogue, filtered by the sidebar's own rule
//     (navForSectionKeys), so the palette cannot offer a page the sidebar would hide.
//   - Each kind of record is searched only for someone who holds the section of the admin page that
//     lists it, which is the page the result links to (RECORD_SECTION below).
//   - The typed term is escaped (likeTerm), so a typed % or _ cannot turn a search into every row.
//   - Each record query is bounded and marked cosmetic, and the record queries share one budget: a
//     slow palette must never be what opens the database breaker for everybody's next page.
//   - An answer that is short because something failed says so (`partial`, and a `notice`), rather
//     than passing a shortened list off as the whole one.

/** No single record query may hold a pool slot longer than this. */
const PALETTE_QUERY_MS = 700;
/** And the record queries together may not hold one longer than this. */
const PALETTE_BUDGET_MS = 1500;
/** Pages offered for one search; records fill the rest of the list. */
const PALETTE_PAGE_LIMIT = 8;
/** The most rows the palette is ever handed. */
const PALETTE_RESULT_LIMIT = 20;
/** A search term longer than this is cut, so one request cannot carry a page of text into four scans. */
const PALETTE_MAX_TERM = 100;

/**
 * The section a person must hold to be shown each kind of record: the one src/middleware.ts asks for
 * at the admin page the result links to (PATH_SECTION there). A result for a page someone cannot open
 * is still a disclosure, because the name and the email address are on the result itself.
 */
const RECORD_SECTION = {
  user: 'users',                    // /admin/users
  application: 'applications',      // /admin/applications/<id>
  course: 'training',               // /admin/hr/training
  institution: 'hei_institutions',  // /admin/hei/institutions
} as const;

function json(d: any, s = 200) {
  // Per person and per permission set, so no cache anywhere may keep it.
  return new Response(JSON.stringify(d), {
    status: s,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

function rows(r: any): any[] {
  return Array.isArray(r) ? r : (r?.rows || []);
}

export const GET: APIRoute = async ({ request, locals }) => {
  const user = (locals as any).user;

  let verdict: Awaited<ReturnType<typeof canOpenAdmin>>;
  try {
    verdict = await withDbRetry(() => canOpenAdmin(user), 'paletteSearch.canOpenAdmin');
  } catch (e: any) {
    if (isDbUnavailable(e)) return json({ ok: false, error: 'unavailable', results: [] }, 503);
    throw e;
  }
  if (!verdict.allowed) {
    // A failed lookup is not a refusal: the palette says the database could not be reached, never
    // "this account cannot use admin search" to somebody who can.
    if (verdict.reason === 'lookup-failed') return json({ ok: false, error: 'unavailable', results: [] }, 503);
    return json({ ok: false, error: 'unauthorized', results: [] }, verdict.reason === 'not-signed-in' ? 401 : 403);
  }

  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, PALETTE_MAX_TERM);
  if (q.length < 2) return json({ ok: true, results: [], partial: false });

  // The sidebar's own question, asked the sidebar's way. On failure the answer is the EMPTY set,
  // never null: null means "no restriction", the super_admin answer, and defaulting to it would hand
  // a restricted account every page and every record. The empty set still leaves the pages everyone
  // has (Dashboard, Mail, Notifications), and the notice says why the list is short.
  let keys: Set<string> | null;
  let sectionsUnreadable = false;
  try {
    keys = await withDbRetry(() => getViewableSectionKeys(user), 'paletteSearch.sectionKeys');
  } catch (e: any) {
    console.error('[api/search] section permissions could not be read -', e?.cause?.message || e?.message);
    keys = new Set<string>();
    sectionsUnreadable = true;
  }
  const holds = (section: string): boolean => keys === null || keys.has(section);

  const results: any[] = [];

  // Pages first: they cost no query, and they are what someone opening a palette usually wants.
  for (const page of searchNav(navForSectionKeys(ADMIN_NAV, keys), q, PALETTE_PAGE_LIMIT)) {
    results.push({
      type: 'page',
      title: page.label,
      subtitle: page.group ? page.group + ' - ' + page.href : page.href,
      url: page.href,
    });
  }

  // Records. One at a time, each bounded, all inside one budget, and each statement built fresh at
  // its own call site.
  const term = likeTerm(q.toLowerCase());
  const deadline = Date.now() + PALETTE_BUDGET_MS;
  let partial = sectionsUnreadable;

  const read = async (label: string, statement: any): Promise<any[]> => {
    if (Date.now() >= deadline) { partial = true; return []; }
    try {
      return rows(await withDbTimeout(db.execute(statement), 'paletteSearch.' + label, PALETTE_QUERY_MS, { cosmetic: true }));
    } catch (e: any) {
      // No answer is not the same as an empty answer; the palette is told which it got.
      partial = true;
      console.error('[api/search] ' + label + ' could not be searched -', e?.cause?.message || e?.message);
      return [];
    }
  };

  if (holds(RECORD_SECTION.user)) {
    const found = await read('users', sql`
      SELECT id, name, email, role FROM users
      WHERE lower(name) LIKE ${term} OR lower(email) LIKE ${term}
      ORDER BY name LIMIT 6
    `);
    for (const u of found) {
      results.push({
        type: 'user',
        title: u.name || u.email,
        subtitle: (u.email || '') + ' - ' + (u.role || ''),
        url: '/admin/users?filter=' + (u.role === 'applicant' ? 'applicants' : 'admins'),
      });
    }
  }

  if (holds(RECORD_SECTION.application)) {
    const found = await read('applications', sql`
      SELECT id, application_number, first_name, last_name, email, status, role_title_snapshot
      FROM applications
      WHERE lower(first_name) LIKE ${term} OR lower(last_name) LIKE ${term}
         OR lower(email) LIKE ${term} OR lower(application_number) LIKE ${term}
      ORDER BY created_at DESC LIMIT 6
    `);
    for (const a of found) {
      results.push({
        type: 'application',
        title: ((a.first_name || '') + ' ' + (a.last_name || '')).trim() + ' - ' + (a.role_title_snapshot || 'Application'),
        subtitle: (a.application_number || '') + ' - ' + (a.email || '') + ' [' + (a.status || '') + ']',
        url: '/admin/applications/' + a.id,
      });
    }
  }

  if (holds(RECORD_SECTION.course)) {
    const found = await read('courses', sql`
      SELECT id, slug, title, instructor_name FROM training_courses
      WHERE lower(title) LIKE ${term} OR lower(instructor_name) LIKE ${term}
      LIMIT 5
    `);
    for (const c of found) {
      results.push({ type: 'course', title: c.title, subtitle: 'by ' + (c.instructor_name || 'EduRankAI'), url: '/admin/hr/training' });
    }
  }

  if (holds(RECORD_SECTION.institution)) {
    const found = await read('institutions', sql`
      SELECT id, name FROM hei_institutions
      WHERE lower(name) LIKE ${term}
      LIMIT 5
    `);
    for (const i of found) {
      results.push({ type: 'institution', title: i.name, subtitle: 'HEI', url: '/admin/hei/institutions' });
    }
  }

  const notice = sectionsUnreadable
    ? 'Your permissions could not be read, so only the pages everyone can open are listed and no records were searched.'
    : partial
      ? 'Some records could not be searched just now, so this list may be incomplete.'
      : undefined;

  return json({ ok: true, results: results.slice(0, PALETTE_RESULT_LIMIT), partial, notice });
};

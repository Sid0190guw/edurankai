// GET /api/aquintutor/lms/export?course=<id>[&section=<id>] — the registrar's grade export.
//
// GATED THE SAME WAY THE GRADEBOOK PAGE IS, and for the same reason: this file is the gradebook,
// in one request, in a format that leaves the building. A route that returned a CSV of a cohort's
// grades to anybody holding a course id would be the single worst leak in this spine, so the teach
// claim is resolved from the SESSION user server-side, never from anything in the query string.
import type { APIRoute } from 'astro';
import { teachClaim } from '@/lib/lms/access';
import { gradebookMatrix, sectionInCourse, COURSE_ROSTER_LIMIT } from '@/lib/lms/gradebook';
import { buildGradeCsv } from '@/lib/lms/interop';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

export const prerender = false;

function text(body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

/** A uuid in the hyphenated form Postgres writes. Case is folded by the caller. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The download's headers. One function, so a HEAD answer and the GET it describes cannot drift. */
function csvHeaders(slug: string, sectionId: string | null): Record<string, string> {
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="grades-' + slug + (sectionId ? '-section' : '') + '.csv"',
    'cache-control': 'no-store',
  };
}

export const GET: APIRoute = async ({ url, request, locals }) => {
  const user = (locals as any)?.user;
  if (!user?.id) return text('Sign in required', 401);

  // Ids in their one canonical spelling. Postgres also accepts upper case, braces and no hyphens for a
  // uuid, so every query below would succeed on such a spelling while the audit row kept it, and a
  // lookup of this course's exports by its id would miss the row.
  const rawCourse = String(url.searchParams.get('course') || '').trim();
  const rawSection = String(url.searchParams.get('section') || '').trim();
  if (!rawCourse) return text('course is required', 400);
  if (!UUID_RE.test(rawCourse)) return text('That is not a course id', 400);
  if (rawSection && !UUID_RE.test(rawSection)) return text('That is not a section id', 400);
  const courseId = rawCourse.toLowerCase();
  const sectionId = rawSection ? rawSection.toLowerCase() : null;

  const claim = await teachClaim(user, courseId);
  if (!claim.canGrade) return text('You do not have grading access to this course', 403);

  // A HEAD REQUEST GETS THE HEADERS AND NOTHING ELSE. Astro answers HEAD by running this GET and
  // throwing the body away, so it used to read the whole gradebook and record an export that
  // delivered nothing. Nothing is read past the gate and no row is written, which is also why the
  // filename says 'course' where the GET puts the course's slug: the slug is a read.
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: csvHeaders('course', sectionId) });

  try {
    // A SECTION MUST BELONG TO THE COURSE. The claim above is on the course, so a section id from
    // another course is refused here, before a grade is read or a row is written. gradebookMatrix
    // joins its roster to the course as well; this answers the caller plainly instead of with an
    // empty file. A failed check throws, and is reported below as a failed export, never as a 404.
    if (sectionId && !(await sectionInCourse(courseId, sectionId))) {
      return text('That section is not part of this course', 404);
    }

    const matrix = await gradebookMatrix(courseId, sectionId);
    // A READ THAT FAILED IS NOT AN EMPTY GRADEBOOK. gradebookMatrix answers with what it could read,
    // which on the page is better than nothing; in a file it is a record that looks whole and is not.
    // So nothing is sent and no export row is written, because nothing left.
    if (matrix.failed) {
      return text('The gradebook could not be read in full just now, so nothing was exported. Try again in a moment.', 503);
    }
    // The cut is DECLARED IN THE FILE, as the contacts export declares its own. A gradebook that
    // stopped at the roster limit and looked whole is the one a registrar reconciles and cannot explain.
    const csv = buildGradeCsv(matrix) + (matrix.truncated
      ? '\r\n# This export stopped at ' + COURSE_ROSTER_LIMIT + ' students and is INCOMPLETE. Narrow it to one section and export again.'
      : '');

    let slug = 'course';
    try {
      const r = await db.execute(sql`SELECT slug FROM training_courses WHERE id = ${courseId} LIMIT 1`);
      const rowList = Array.isArray(r) ? r : ((r as any)?.rows || []);
      slug = rowList[0]?.slug || 'course';
    } catch (e: any) {
      console.error('[lms/export] slug:', e?.cause?.message || e?.message);
    }

    // A bulk download of personal data is recorded as an administrative action, after the gate.
    // logAudit swallows its own failure, so it cannot turn a permitted export into an error.
    // The row says what left: which course, which section (null for the whole course), how many
    // students, and whether the roster limit cut them short. Without them it could not answer the
    // one question an export audit exists for.
    await (await import('@/lib/audit')).logAudit({
      userId: user?.id ?? null, action: 'export.gradebook', entity: 'lms', entityId: courseId,
      diff: { sectionId, rows: matrix.students.length, truncated: matrix.truncated },
    });
    // The BOM keeps a spreadsheet from mangling non-ASCII names on open, which is most of them here.
    return new Response('﻿' + csv, {
      status: 200,
      headers: csvHeaders(slug, sectionId),
    });
  } catch (e: any) {
    console.error('[lms/export]', e?.cause?.message || e?.message);
    return text('The export failed: ' + (e?.cause?.message || e?.message || 'unknown error'), 500);
  }
};

// Private study-plan calendar feed, served as iCalendar (ICS) by feed token.
// No auth cookie (calendar apps can't send one) — the per-user token is the
// secret. Any calendar app can subscribe to this URL (Google "Add by URL",
// Apple, Outlook) and stay in sync.
import type { APIRoute } from 'astro';
import { userIdForToken, buildIcs } from '@/lib/aquintutor-calendar';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const token = (params.token || '').trim();
  const userId = await userIdForToken(token);
  if (!userId) {
    return new Response('Calendar feed not found.', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  }
  let ics: string;
  try {
    ics = await buildIcs(userId);
  } catch (e: any) {
    // Not an empty or partial feed: a calendar app would replace the learner's copy with it. On a
    // non-2xx answer the app keeps its last good copy and asks again later.
    console.error('[aquintutor/calendar.ics]', e?.cause?.message || e?.message);
    return new Response('The calendar could not be read just now.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '300' },
    });
  }
  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="aquintutor-study-plan.ics"',
      'Cache-Control': 'public, max-age=1800',
    },
  });
};

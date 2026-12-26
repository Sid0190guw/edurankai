// GET|POST /api/cron/hiring-deadlines — the hiring clock's daily run.
//
// WHAT IT DOES. Works out every open application's deadline (src/lib/recruitment/hiring-deadline-rule.ts)
// and, only when the owner has switched the clock on at /admin/recruitment/deadlines, closes those past
// it, at most CLOSE_LIMIT a run, each in one statement that re-checks what the decision rested on. Each
// candidate is told why in their thread and by email; the person who held each application is told
// before the deadline. With the clock off it closes nothing and reports what it would close.
//
// ?dry=1 reports and writes nothing, and records no run: a preview is not a run. It returns counts
// only. Names are on the page behind the admin sign-in, never in a URL's answer.
//
// AUTH OUTSIDE THE TELEMETRY, as in /api/cron/hr-sweep: an unauthorised probe must not write an
// execution row and fake a healthy run history.
import type { APIRoute } from 'astro';
import { isCronAuthorized } from '@/lib/auth/cron-auth';
import { withCronRun } from '@/lib/observability-health';
import { runHiringDeadlineSweep } from '@/lib/recruitment/hiring-deadlines';

export const prerender = false;

function json(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });
}

const CRON_ID = '/api/cron/hiring-deadlines';

async function run(request: Request, url: URL): Promise<Response> {
  if (!isCronAuthorized(request, url)) return json({ ok: false, error: 'unauthorized' }, 401);

  if (url.searchParams.get('dry') === '1') {
    const r = await runHiringDeadlineSweep({ dryRun: true });
    return json({ ...r, ok: r.ok, errors: r.errors.length }, r.ok ? 200 : 500);
  }

  return withCronRun(CRON_ID, async () => {
    const r = await runHiringDeadlineSweep();
    // The errors carry application ids, never names. They are kept out of the response body all the
    // same; the run record and the server log hold them.
    const body = { ...r, errors: r.errors.length };
    if (!r.ok && r.examined === 0) {
      return {
        outcome: { status: 'failed' as const, errorMessage: r.errors[0] || 'the hiring clock did not run' },
        value: json({ ...body, ok: false }, 500),
      };
    }
    return {
      outcome: {
        processed: r.examined,
        succeeded: r.closed,
        failed: r.failed,
        detail: `${r.closed} closed, ${r.wouldClose} past deadline with the clock off, ${r.remaining} left for the next run, ${r.raced} changed while running, ${r.dueSoon} due soon, ${r.untimed} without a deadline, ${r.emailFailed} emails not sent`,
        errorMessage: r.errors[0],
      },
      value: json(body, r.ok ? 200 : 207),
    };
  });
}

export const GET: APIRoute = ({ request, url }) => run(request, url);
export const POST: APIRoute = ({ request, url }) => run(request, url);

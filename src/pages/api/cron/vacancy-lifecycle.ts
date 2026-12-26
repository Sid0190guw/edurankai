// GET|POST /api/cron/vacancy-lifecycle — vacancies whose every approved seat has joined, marked filled.
//
// WHAT IT DOES. Reads every vacancy and decides each one (src/lib/recruitment/auto-status.ts). Only when
// the owner has switched recruitmentAutoStatus on at /admin/feature-flags does it mark the full ones
// filled, at most FILL_LIMIT a run, each read again on its own and written by the desk's own writer with
// its line in the vacancy history. A full vacancy whose closing date has passed, that is overbooked, that
// has a joiner who finished, or whose seats could not be counted completely is left for a person. It never
// reopens anything. With the switch off it writes nothing and reports what it would fill.
//
// ?dry=1 reports and writes nothing, even with the switch on, and records no run: a preview is not a run.
// It returns counts only.
//
// AUTH OUTSIDE THE TELEMETRY, as in /api/cron/hiring-deadlines: an unauthorised probe must not write an
// execution row and fake a healthy run history.
import type { APIRoute } from 'astro';
import { isCronAuthorized } from '@/lib/auth/cron-auth';
import { withCronRun } from '@/lib/observability-health';
import { runAutoStatusSweep } from '@/lib/recruitment/auto-status';

export const prerender = false;

function json(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });
}

const CRON_ID = '/api/cron/vacancy-lifecycle';

async function run(request: Request, url: URL): Promise<Response> {
  if (!isCronAuthorized(request, url)) return json({ ok: false, error: 'unauthorized' }, 401);

  if (url.searchParams.get('dry') === '1') {
    const r = await runAutoStatusSweep({ dryRun: true });
    return json({ ...r, errors: r.errors.length }, r.ok ? 200 : 500);
  }

  return withCronRun(CRON_ID, async () => {
    const r = await runAutoStatusSweep();
    // The errors carry role ids and database reasons. They stay out of the response body; the run record
    // and the server log hold them.
    const body = { ...r, errors: r.errors.length };
    if (!r.ok && r.examined === 0) {
      return {
        outcome: { status: 'failed' as const, errorMessage: r.errors[0] || 'the vacancy lifecycle did not run' },
        value: json({ ...body, ok: false }, 500),
      };
    }
    return {
      outcome: {
        // A run that could not judge or record everything (the switch or part of a count unread, an audit
        // row not written) is not a success, even when no write failed. A failed write is in the count.
        ...(!r.ok && r.failed === 0 ? { status: 'partial' as const } : {}),
        processed: r.examined,
        succeeded: r.filled,
        failed: r.failed,
        detail: `switch ${r.switchState}: ${r.filled} filled, ${r.wouldFill} full with the switch off, ${r.remaining} left for the next run, ${r.raced} changed while running, `
          + `${r.deadlinePassed + r.overbooked + r.earlierIntake} full but left for a person (${r.deadlinePassed} past the closing date, ${r.overbooked} overbooked, ${r.earlierIntake} with a joiner who finished), `
          + `${r.partialRead} not counted completely${r.notSetUp ? ', vacancy history not set up' : ''}`,
        errorMessage: r.errors[0],
      },
      value: json(body, r.ok ? 200 : 207),
    };
  });
}

export const GET: APIRoute = ({ request, url }) => run(request, url);
export const POST: APIRoute = ({ request, url }) => run(request, url);

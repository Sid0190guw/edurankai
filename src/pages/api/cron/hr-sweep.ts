// GET|POST /api/cron/hr-sweep — the recurring HR sweep.
//
// WHAT IT DOES. Runs the attendance-lapse assessment across every active employee and raises a
// Level-1 flag for anyone at a warning boundary or past the lapse threshold.
//
// WHY IT EXISTS. src/lib/attendance-lapse.ts was complete, tested, and called by nothing: the
// detection only ran when a human opened a screen, which is the moment it is least useful because
// somebody has already noticed by then. This is the door.
//
// THE LAPSE SWEEP CHANGES NO ACCESS. It raises flags and stops — see the header of
// src/lib/hr/scheduled.ts for why that separation is load-bearing rather than timid.
//
// THE ABSENCE SWITCH RUNS SECOND (the owner, 2026-12-30): src/lib/hr/absence-switch.ts warns at two
// working days in a row with nothing recorded and switches the sign-in off at three, after a warning, but
// only once the owner has turned it on at /admin/hr/attendance/absence-switch, and counting no day before
// that. ONE assessment is made and handed to both, so they cannot disagree about a day and the database
// is read once.
//
// THE HANDLER CAME FIRST. A scheduler entry pointing at a route that does not work is a guaranteed
// nightly failure, and red an operator cannot act on trains them to ignore the panel. The library
// function and its tests landed before this file, and this file landed before the vercel.json entry.
import type { APIRoute } from 'astro';
import { isCronAuthorized } from '@/lib/auth/cron-auth';
import { withCronRun } from '@/lib/observability-health';
import { runAttendanceLapseSweep } from '@/lib/hr/scheduled';
import { assessAll } from '@/lib/attendance-lapse';
import { runAbsenceSwitch, planAbsenceSwitch, readSwitchSettings } from '@/lib/hr/absence-switch';

export const prerender = false;

function json(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });
}

const CRON_ID = '/api/cron/hr-sweep';

async function run(request: Request, url: URL): Promise<Response> {
  // Auth outside the telemetry: an unauthorised probe must not be able to write an execution row
  // and fabricate a healthy run history for a job that never ran.
  if (!isCronAuthorized(request, url)) return json({ ok: false, error: 'unauthorized' }, 401);

  // A dry run reports what the sweep WOULD raise and writes nothing. It records no execution
  // either — a preview is not a run, and counting it as one would make the ops view show the sweep
  // as having executed on a day it only looked.
  const dry = url.searchParams.get('dry') === '1';
  if (dry) {
    const { lapseNoticesFor } = await import('@/lib/hr/scheduled');
    const pre = await assessAll();
    if (pre.error) return json({ ok: false, dryRun: true, error: pre.error }, 500);
    const notices = lapseNoticesFor(pre.rows);
    // The absence switch's counts too, against its stored day, writing nothing.
    const settings = await readSwitchSettings();
    const plan = settings.on ? await planAbsenceSwitch({ pre, countFrom: settings.countFrom }) : null;
    return json({
      ok: true, dryRun: true, assessed: pre.rows.length,
      wouldRaise: notices.length,
      // Counts and day-buckets only. A JSON list of who has stopped turning up, served from a URL,
      // is not a thing to produce casually.
      byKind: notices.reduce((m: Record<string, number>, n) => { m[n.kind] = (m[n.kind] || 0) + 1; return m; }, {}),
      absenceSwitch: {
        on: settings.on,
        setUp: !settings.tableMissing,
        wouldSwitchOff: plan && plan.ok ? plan.decisions.filter((d) => d.kind === 'switch_off').length : 0,
        wouldWarn: plan && plan.ok ? plan.decisions.filter((d) => d.kind === 'warn').length : 0,
        error: plan && !plan.ok ? plan.error : (settings.read ? null : settings.error),
      },
    });
  }

  return withCronRun(CRON_ID, async () => {
    const pre = await assessAll();
    const r = await runAttendanceLapseSweep(undefined, pre);
    // The switch decides on its own reads; a failed assessment stops it before anybody is switched off.
    const s = await runAbsenceSwitch({ pre });
    const switchLine = !s.setUp ? 'absence switch not set up'
      : !s.on ? 'absence switch off'
        : `absence switch: ${s.switchedOff} switched off, ${s.warned} warned, ${s.failed} failed`;

    if (!r.ok && r.assessed === 0) {
      // The assessment itself could not run, so nothing was examined. Reporting zero absences here
      // would be the calm zero over a failed read.
      return {
        outcome: { status: 'failed' as const, errorMessage: r.errors[0] || 'assessment did not run' },
        // The switch saw the same failed assessment and did nothing; its report says so.
        // `...r` carries SweepReport.ok, which is already false on this branch. Writing
        // `{ ok: false, ...r }` would put the literal BEFORE the spread and let r.ok
        // silently overwrite it — a shape that reads as a guarantee and is not one.
        value: json({ ...r, ok: false, absenceSwitch: s }, 500),
      };
    }

    const allOk = r.ok && s.ok;
    return {
      outcome: {
        processed: r.assessed,
        succeeded: Math.max(0, r.assessed - r.failed - s.failed),
        failed: r.failed + s.failed,
        detail: `${r.raised} raised, ${r.alreadyRaised} already flagged, ${r.warned} warnings, ${r.lapsed} lapsed; ${switchLine}`,
        errorMessage: r.errors[0] || s.errors[0],
      },
      value: json({ ...r, ok: allOk, absenceSwitch: s }, allOk ? 200 : 207),
    };
  });
}

export const GET: APIRoute = ({ request, url }) => run(request, url);
export const POST: APIRoute = ({ request, url }) => run(request, url);

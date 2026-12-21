// GET/POST /api/cron/search-submit - once a day, tell search engines which job pages changed.
// See src/lib/search-submit.ts. ?all=1 submits every open job once, for use after a large change.
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { isCronAuthorized } from '@/lib/auth/cron-auth';
import { withCronRun } from '@/lib/observability-health';
import { submitChangedJobs } from '@/lib/search-submit';

export const prerender = false;

const CRON_ID = '/api/cron/search-submit';
const json = (d: any, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });

async function run(request: Request, url: URL): Promise<Response> {
  // Auth outside the telemetry, so an unauthorised probe cannot write a run row.
  if (!isCronAuthorized(request, url)) return json({ ok: false, error: 'unauthorized' }, 401);
  return withCronRun(CRON_ID, async () => {
    const r = await submitChangedJobs(db, url.searchParams.get('all') === '1');
    if (!r.ok) return { outcome: { status: 'failed' as const, processed: r.count, failed: r.count, errorMessage: r.message }, value: json(r, 502) };
    return { outcome: r.count ? { processed: r.count, succeeded: r.count, detail: r.message } : { status: 'skipped' as const, detail: r.message }, value: json(r) };
  });
}

export const GET: APIRoute = ({ request, url }) => run(request, url);
export const POST: APIRoute = ({ request, url }) => run(request, url);

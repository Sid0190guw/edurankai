// src/lib/search-submit.ts — TELLING SEARCH ENGINES WHICH JOB PAGES CHANGED.
//
// Runs once a day from /api/cron/search-submit. It sends the public addresses of jobs that were
// published, edited or closed in the last two days to the search engines that take part in IndexNow,
// so a new job is read within the day and a closed one is dropped, instead of waiting for the next
// crawl. Google does not take part: it reads /sitemap-jobs.xml, which carries the same changes.
//
// It sends page addresses and nothing else. It does not make anything rank.
import { sql } from 'drizzle-orm';
import { SITE } from '@/lib/site';
import { submitIndexNow } from '@/lib/samarth/indexnow';
import { liveRoleClause, publicRoleClause } from '@/lib/xscale/public-role';

type Db = { execute: (q: any) => Promise<any> };
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

/** Two days, so that a run that was missed or refused is made good by the next one. */
export const CHANGED_WITHIN_DAYS = 2;

/**
 * Job pages that changed, closed ones included: a search engine has to be told to look again at a
 * page that now says "closed". A posting with no public page (a draft, one pending approval, one
 * archived or on compliance hold) is left out; pending and held postings used to be sent although
 * their address only says the job is no longer here. Both rules are the careers pages' own
 * (src/lib/xscale/public-role.ts), and they read the status through to_jsonb because the column does
 * not exist on every database.
 */
export async function changedJobPaths(db: Db, everyOpenJob = false): Promise<string[]> {
  const changed = everyOpenJob
    ? liveRoleClause('r', 'row')
    : sql`(r.updated_at > NOW() - make_interval(days => ${CHANGED_WITHIN_DAYS}::int)
        OR r.created_at > NOW() - make_interval(days => ${CHANGED_WITHIN_DAYS}::int)
        OR r.application_deadline BETWEEN NOW() - make_interval(days => ${CHANGED_WITHIN_DAYS}::int) AND NOW())`;
  const rows = rowsOf(await db.execute(sql`
    SELECT r.slug FROM roles r
     WHERE ${publicRoleClause('r', 'row')} AND ${changed}
     ORDER BY r.updated_at DESC LIMIT 9000`));
  return rows.map((x) => '/careers/' + String(x.slug));
}

export interface SubmitResult { ok: boolean; count: number; message: string }

export async function submitChangedJobs(db: Db, everyOpenJob = false, submit = submitIndexNow): Promise<SubmitResult> {
  const jobs = await changedJobPaths(db, everyOpenJob);
  if (!jobs.length) return { ok: true, count: 0, message: 'No job page changed.' };
  const paths = ['/careers', '/careers/opportunities', ...jobs];
  const r = await submit(SITE.url, paths);
  return { ok: r.ok, count: jobs.length, message: r.message };
}

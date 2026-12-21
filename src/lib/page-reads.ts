// THE DATABASE READS OF ONE PUBLIC PAGE: SENT TOGETHER, WITH ONE LIMIT ON THE WHOLE WAIT.
//
// src/lib/db-fanout.ts already sends a page's reads as one bounded wave. This adds the two things
// every page then has to get right by hand. Getting them wrong is how the course catalogue told
// visitors "0 courses currently open across 0 schools" while the database was refusing every
// connection (seen on the live site, 2026-12-20):
//
//   1. Each read comes back as answered or not answered, so "we could not read it" never reaches the
//      page looking like "there are none".
//   2. The result is fixed when the wait ends. A read that answers afterwards cannot change a list
//      while the page is being written.
//
// When something a page shows comes back `ok: false`, say so in one sentence where that part would
// be, and set the x-era-degraded response header: src/middleware.ts keeps that copy out of the CDN.
//
// READS ONLY. The scheduler may decide not to send a member at all, and a write that was never sent
// would look like one that worked.
import { runFanout } from '@/lib/db-fanout';
import { DB_TRY_MS } from '@/lib/db-timeout';

export type PageRead<T> = { ok: true; value: T } | { ok: false; value: null };

/**
 * Run a page's independent reads together. Never throws.
 *
 * `ms` covers all of them, not each of them. The default, five seconds, is above the slowest healthy
 * answer measured here (src/lib/db-timeout.ts): past it a visitor is better served by the rest of
 * the page than by more waiting.
 */
export async function readTogether<R extends Record<string, () => PromiseLike<unknown>>>(
  page: string,
  reads: R,
  ms: number = DB_TRY_MS,
): Promise<{ [K in keyof R]: PageRead<Awaited<ReturnType<R[K]>>> }> {
  const names = Object.keys(reads);
  const answers = new Map<string, unknown>();
  const wave = await runFanout(names.map((name) => ({
    label: name,
    run: async () => {
      try {
        answers.set(name, await reads[name]());
      } catch (e: any) {
        // The scheduler counts a failure but not the reason for it.
        console.error('[' + page + '] ' + name + ' could not be read:', e?.cause?.message || e?.message);
        throw e;
      }
    },
  })), { label: page, ms });

  const unread = new Set(wave.unread);
  const result: Record<string, PageRead<unknown>> = {};
  for (const name of names) {
    result[name] = unread.has(name) ? { ok: false, value: null } : { ok: true, value: answers.get(name) };
  }
  return result as any;
}

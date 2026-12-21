// WRITING ONE PAGE VIEW, WITHOUT LETTING IT COST ANYBODY ANYTHING.
//
// /api/track runs on every page of the site, for every visitor, and nobody is waiting for its answer.
// With no limit on the write it was the route most often killed at the platform's 300 seconds: 26 of
// the 164 in the week to 2026-12-19. Losing a page view is fine. These are not, so each has a rule:
//
//   A REQUEST LEFT OPEN.   All the statements share one limit, three seconds. Past it the caller is
//                          answered, and statements not sent yet are never sent.
//   THE CONNECTIONS.       A server has five (POOL_MAX in src/lib/db/index.ts) and a statement the
//                          database does not answer keeps the one it is on. Page views may hold two,
//                          so a slow database still has three for sign-in and real pages.
//   THE CIRCUIT BREAKER.   `cosmetic` keeps these timeouts out of its evidence. Three seconds is
//                          shorter than some answers that do arrive (src/lib/db-timeout.ts measured
//                          3.2), and three of them in a row would refuse every read on the server.
import { dbCircuitOpen, withDbTimeout } from '@/lib/db-timeout';

export const PAGE_VIEW_MS = 3000;
export const PAGE_VIEWS_AT_ONCE = 2;

let writing = 0;

/**
 * Send the statements in order, one at a time. True only if every one of them was written.
 *
 * Never throws: withDbTimeout() has already logged the reason, and a page view that was not recorded
 * is an answer, not an error.
 */
export async function writePageView(statements: Array<() => Promise<unknown>>, ms: number = PAGE_VIEW_MS): Promise<boolean> {
  // Checked before anything is sent. withDbTimeout() can only refuse to WAIT for a statement.
  if (dbCircuitOpen() || writing >= PAGE_VIEWS_AT_ONCE) return false;
  const deadline = Date.now() + ms;
  writing += 1;
  const work = (async () => {
    try {
      for (const send of statements) {
        if (Date.now() >= deadline) return false;
        await send();
      }
      return true;
    } finally {
      // When the database lets go, not when the caller does: until then the connection is taken.
      writing -= 1;
    }
  })();
  return withDbTimeout(work, 'api.track', ms, { cosmetic: true }).catch(() => false);
}

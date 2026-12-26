// Small pure pieces of the meeting signalling endpoint (src/pages/api/portal/meet/[id]/signal.ts),
// kept here so they can be tested without a request or a database.

/** A page-load id as public/meet-mesh.js makes it. Anything else is treated as absent, never stored. */
export function sidOf(v: unknown): string | null {
  const s = typeof v === 'string' ? v : '';
  return /^[A-Za-z0-9_-]{4,40}$/.test(s) ? s : null;
}

/**
 * The join/leave notice the endpoint writes for a page. Version 2's envelope when the page sent a sid,
 * so the others can tell a reload from a second person and ignore a late leave from the replaced page;
 * the old shape when it did not, which version 2 ignores and an old cached page still understands.
 */
export function noticePayload(kind: 'join' | 'leave', sid: string | null, name: string): string {
  if (!sid) return JSON.stringify(kind === 'join' ? { name } : {});
  return JSON.stringify({ v: 2, sid, to: null, gen: 0, body: kind === 'join' ? { name } : null });
}

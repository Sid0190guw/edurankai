// GET /api/portal/meet/ice — the address-discovery and relay servers for a meeting's browsers.
// See src/lib/meet-ice.ts for what each is and why a relay is an optional, owner-configured connector.
//
// Signed in: relay credentials too, when a relay is configured. Signed out (the public classroom
// demo): address discovery only. Never cached: relay credentials are per person and expire.
import type { APIRoute } from 'astro';
import { iceConfig } from '@/lib/meet-ice';

export const prerender = false;

// Declared before the handler — `const` is not hoisted.
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s,
  headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store, private' },
});

export const GET: APIRoute = async ({ locals }) => {
  const user = (locals as any)?.user;
  const cfg = iceConfig({
    env: {
      MEET_STUN_URLS: process.env.MEET_STUN_URLS,
      MEET_TURN_URLS: process.env.MEET_TURN_URLS,
      MEET_TURN_SECRET: process.env.MEET_TURN_SECRET,
      MEET_TURN_USERNAME: process.env.MEET_TURN_USERNAME,
      MEET_TURN_CREDENTIAL: process.env.MEET_TURN_CREDENTIAL,
    },
    userId: user?.id ? String(user.id) : null,
    nowMs: Date.now(),
  });
  return json({ ok: true, ...cfg });
};

import type { APIRoute } from 'astro';
import { raiseSos } from '@/lib/safety';

// POST /api/safety/sos - the Emergency SOS button in the portal (public/sos.js).
//
// Everything that matters is in raiseSos(): who is told, what is recorded, and the rule that `ok`
// means at least one responder has the alert. This file only reads the request.
//
// WHAT COMES BACK. How many people were alerted, and how many others were nearby. The names, email
// addresses and distances of people nearby used to be returned to whoever pressed the button, which
// no screen ever used; they are on the record for the responder instead.
export const prerender = false;

const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request, locals }) => {
  const user = (locals as any).user;
  if (!user) return json({ ok: false, error: 'you are signed out' }, 401);
  let body: any = {};
  // A body that cannot be read is still somebody asking for help: the alert goes without details.
  try { body = (await request.json()) || {}; } catch { body = {}; }
  const r = await raiseSos({ user, lat: body.lat, lon: body.lon, accuracy: body.accuracy, message: body.message });
  if (!r.ok) return json({ ok: false, error: r.error }, 503);
  return json({ ok: true, sosId: r.eventId, alerted: r.alerted, nearbyCount: r.nearbyCount });
};

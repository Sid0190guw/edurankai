import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { geoFromHeaders } from '@/lib/request-geo';
import { writePageView } from '@/lib/page-view';

export const POST: APIRoute = async ({ request, clientAddress, locals }) => {
  try {
    const body = await request.json();
    const { page, referrer, sessionId, deviceType, browser, os, duration, deviceInfo } = body;
    const loggedInUser = locals.user;

    // From the edge's own request headers: no outside lookup, no visitor IP sent anywhere, no wait.
    const { country, city, region, lat, lon } = geoFromHeaders(request.headers);
    const isp = null;

    const ipHash = clientAddress ? Buffer.from(clientAddress).toString('base64').substring(0, 16) : null;
    let referrerSource = 'direct';
    if (referrer) {
      if (referrer.includes('google')) referrerSource = 'google';
      else if (referrer.includes('linkedin')) referrerSource = 'linkedin';
      else if (referrer.includes('twitter') || referrer.includes('x.com')) referrerSource = 'twitter';
      else if (referrer.includes('facebook')) referrerSource = 'facebook';
      else if (referrer.includes('instagram')) referrerSource = 'instagram';
      else if (referrer.includes('whatsapp')) referrerSource = 'whatsapp';
      else if (referrer.includes('edurankai.in')) referrerSource = 'internal';
      else referrerSource = 'external';
    }

    // Extract device info
    const screen = deviceInfo?.screen || null;
    const timezone = deviceInfo?.timezone || null;
    const language = deviceInfo?.language || null;
    const cores = deviceInfo?.cores ? parseInt(deviceInfo.cores) : null;
    const memory = deviceInfo?.memory ? parseFloat(deviceInfo.memory) : null;
    const connectionType = deviceInfo?.connection || null;
    const pixelRatio = deviceInfo?.pixelRatio ? parseFloat(deviceInfo.pixelRatio) : null;
    const touchPoints = deviceInfo?.touchPoints ? parseInt(deviceInfo.touchPoints) : null;

    const statements: Array<() => Promise<unknown>> = [() => db.execute(sql`
      INSERT INTO analytics_pageviews
        (session_id, page, referrer, browser, os, device_type, country, city, ip_hash,
         duration_ms, user_id, user_name, user_role, region, isp, lat, lon, referrer_source,
         screen, timezone, language, cores, memory, connection_type, pixel_ratio, touch_points)
      VALUES
        (${sessionId||null}, ${page||'/'}, ${referrer||null}, ${browser||null}, ${os||null},
         ${deviceType||null}, ${country}, ${city}, ${ipHash}, ${duration||null},
         ${loggedInUser?.id||null}, ${loggedInUser?.name||null}, ${loggedInUser?.role||null},
         ${region}, ${isp}, ${lat}, ${lon}, ${referrerSource},
         ${screen}, ${timezone}, ${language}, ${cores}, ${memory}, ${connectionType}, ${pixelRatio}, ${touchPoints})
    `)];

    if (sessionId) {
      statements.push(() => db.execute(sql`
        INSERT INTO analytics_sessions (session_id, page, last_seen, country, city, device_type, is_admin, user_id)
        VALUES (${sessionId}, ${page||'/'}, NOW(), ${country}, ${city}, ${deviceType||null},
                ${loggedInUser?.role !== 'applicant' && !!loggedInUser}, ${loggedInUser?.id||null})
        ON CONFLICT (session_id) DO UPDATE SET page=${page||'/'}, last_seen=NOW(),
          country=COALESCE(analytics_sessions.country,${country}), city=COALESCE(analytics_sessions.city,${city})
      `));
    }

    // Three seconds at most for both statements. A page view not written by then is dropped.
    const ok = await writePageView(statements);
    return new Response(JSON.stringify({ ok }), { headers: { 'Content-Type': 'application/json' } });
  } catch(e: any) {
    return new Response(JSON.stringify({ ok: false }), { headers: { 'Content-Type': 'application/json' } });
  }
};

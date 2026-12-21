// POST /api/auth/save-id-doc  { url, idType?, idNumber? }
// Saves a self-uploaded government-ID document on the signed-in user and queues it for a person to
// check, at /admin/hr/sign-in-help and in the AquinTutor moderation console.
//
// The queue entry used to be written with a verdict the table refuses and a bare catch around it, so
// the page said "our team will verify it" about a request no screen ever showed. The document itself
// was saved, on the account. Both halves are reported now.
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { recordIdentity, SELF_UPLOAD } from '@/lib/auth/identity-review';

function json(d: any, s = 200) { return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } }); }

export const POST: APIRoute = async ({ request, locals }) => {
  const user = (locals as any)?.user;
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  let body: any = {};
  try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid JSON' }, 400); }
  const url = (body?.url || '').toString().slice(0, 1000);
  if (!/^https?:\/\//i.test(url)) return json({ ok: false, error: 'invalid document url' }, 400);
  const idType = (body?.idType || '').toString().slice(0, 50);
  const idNumber = (body?.idNumber || '').toString().slice(0, 60);

  try {
    await db.execute(sql`
      UPDATE users SET id_doc_url = ${url}, id_card_type = COALESCE(${idType || null}, id_card_type),
        id_number = COALESCE(${idNumber || null}, id_number), updated_at = NOW()
      WHERE id = ${user.id}
    `);
    const queued = await recordIdentity({
      userId: String(user.id), email: (user.email || '').toString(), claimedName: (user.name || '').toString(),
      idCardType: idType, idDocUrl: url, verdict: 'pending_review', method: SELF_UPLOAD,
      reason: 'Added by the person from their own account', metadata: idNumber ? { idNumber } : null,
    });
    if (!queued.ok) {
      return json({ ok: false, error: 'Your link is saved on your account, but the request to check it could not be sent. Please press Save again in a few minutes.' }, 503);
    }
    return json({ ok: true });
  } catch (e: any) {
    // NEITHER SWALLOWED NOR ECHOED. This was the one endpoint in the folder still returning
    // `e.message` to the caller, and on postgres-js e.message is the SQL STATEMENT THAT FAILED —
    // table and column names handed to whoever posted — while the database's own reason sits
    // unread on e.cause and nothing was written to the log at all. So a document that never saved
    // reported a fragment of the schema to the user and left no trace for anyone looking into it.
    console.error('[api/auth/save-id-doc]', e?.cause?.message || e?.message, e?.stack);
    return json({ ok: false, error: 'We could not save that document. Please try again.' }, 500);
  }
};

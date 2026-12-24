// GET/POST /api/admin/security/keys — Block 11: key metadata (never material) + rotation.
import type { APIRoute } from 'astro';
import { authorizeRequest } from '@/lib/security';
import { listKeyMetadata, markRotating, inspectKeyMaterial, activeKeyId } from '@/lib/crypto';
import { ForbiddenError } from '@/lib/rbac';

function j(d: any, s = 200) { return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } }); }

export const GET: APIRoute = async ({ locals }) => {
  try { await authorizeRequest(locals as any, 'audit', { type: 'security' }); }
  catch (e) { if (e instanceof ForbiddenError) return j({ ok: false, error: 'not permitted', reason: e.decision.reason }, 403); throw e; }
  return j({ ok: true, keys: await listKeyMetadata() });   // metadata only — material stays in env
};

export const POST: APIRoute = async ({ request, locals }) => {
  try { await authorizeRequest(locals as any, 'configure', { type: 'security' }); }
  catch (e) { if (e instanceof ForbiddenError) return j({ ok: false, error: 'not permitted', reason: e.decision.reason }, 403); throw e; }
  let b: any = {}; try { b = await request.json(); } catch { return j({ ok: false, error: 'bad json' }, 400); }
  if (b.op === 'rotate' && b.oldKeyId && b.newKeyId) {
    // THIS RECORDS A ROTATION; IT DOES NOT PERFORM ONE. Which key new data is encrypted under is set
    // by ACTIVE_DATA_KEY_ID in the deployment, and nothing here re-encrypts existing data. So the
    // record is refused until the deployment already does what it would claim: the new key's
    // material is present and valid, and it is the active key. Writing 'rotating' before that would
    // be a status with nothing behind it.
    const oldKeyId = String(b.oldKeyId), newKeyId = String(b.newKeyId);
    if (oldKeyId === newKeyId) return j({ ok: false, error: 'The old and new key are the same key.' }, 400);
    const material = inspectKeyMaterial(newKeyId);
    if (material.status !== 'valid') {
      return j({ ok: false, error: 'The new key has no usable material in the deployment (' + material.status + '), so no rotation was recorded.' }, 409);
    }
    if (activeKeyId() !== newKeyId) {
      return j({ ok: false, error: 'The deployment still encrypts new data under ' + activeKeyId() + '. Make ' + newKeyId + ' the active key there first; this only records what the deployment already does.' }, 409);
    }
    const marked = await markRotating(oldKeyId, newKeyId);
    if (!marked.ok) return j({ ok: false, error: marked.error }, 409);
    const { logAudit } = await import('@/lib/audit');
    await logAudit({ userId: String((locals as any)?.user?.id || '') || null, action: 'security.key_rotation_recorded', entity: 'crypto_keys', entityId: newKeyId, diff: { oldKeyId, newKeyId } });
    return j({
      ok: true,
      recorded: true,
      note: 'Recorded. New data is encrypted under ' + newKeyId + '. Data already encrypted under ' + oldKeyId + ' is not re-encrypted and still needs that key to be read, so keep its material until it is retired.',
    });
  }
  return j({ ok: false, error: 'unknown op' }, 400);
};

// src/lib/auth/page-permission.ts — the named-permission test an /admin PAGE uses before it writes.
//
// The API routes ask this question through denyAdminApi({ permission }): the compiled matrix first,
// then the registry, so a custom role granted the permission in the admin panel holds it too. A page
// that asked only can() would refuse that custom role on the page while the API beside it let the
// same person through, and two doors that disagree about one person are how access bugs hide. This
// is the same two-step, with the same fail-closed answer when the registry cannot be read.
import { can, type Permission } from '@/lib/auth/permissions';

export async function holdsNamedPermission(user: any, permission: Permission, locals?: any): Promise<boolean> {
  if (!user?.id) return false;
  if (can(user, permission)) return true;
  try {
    const { hasPermission } = await import('@/lib/auth/registry');
    return await hasPermission(String(user.id), permission, { locals });
  } catch (e: any) {
    console.error('[page-permission] registry lookup failed:', e?.cause?.message || e?.message || e);
    return false;
  }
}

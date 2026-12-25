// /api/admin/backup — kernel export (GET) + restore (POST) (Prompt 23). STRICTLY superadmin
// (can(administer)). Restore validates + integrity-checks; a dry-run reports before applying and
// blocks on failure; apply is additive/non-destructive.
//
// AUDITED, AND HONEST ABOUT FAILURE. The header above once said "Audited" while neither the export nor
// the restore wrote a row, and every read in src/lib/backup.ts turned its error into an empty list: an
// unreadable kernel downloaded as a valid-looking package with nothing in it. Now a failed read is a
// 503 that says no backup was produced, an export is recorded after the read (so the row can say how
// much left), and a restore is recorded with what it wrote, what it skipped and what failed.
// The database's own reason goes to the log, never to the caller.
import type { APIRoute } from 'astro';
import { can } from '@/lib/rbac';
import { logAudit } from '@/lib/audit';
import { exportKernel, existingObjectIds, planRestore, applyRestore, integrityReport } from '@/lib/backup';

const NO_STORE = { 'Cache-Control': 'no-store' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function j(d: any, s = 200) { return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', ...NO_STORE } }); }
function logReason(where: string, e: any) { console.error('[api/admin/backup] ' + where + ':', e?.cause?.message || e?.message || e); }

export const GET: APIRoute = async ({ url, locals }) => {
  const user = (locals as any)?.user;
  if (!user) return new Response('sign in required', { status: 401, headers: NO_STORE });
  if (!(await can(user, 'administer', { type: 'platform' })).allow) return new Response('superadmin only', { status: 403, headers: NO_STORE });

  if (url.searchParams.get('integrity') === '1') {
    try { return j({ ok: true, report: await integrityReport() }); } catch (e: any) {
      logReason('integrity', e);
      return j({ ok: false, error: 'The kernel could not be read, so no integrity report was made.' }, 503);
    }
  }

  const course = (url.searchParams.get('course') || '').trim() || undefined;
  if (course && !UUID_RE.test(course)) return j({ ok: false, error: 'A course subtree export needs the course object id (a UUID).' }, 400);

  let pkg;
  try { pkg = await exportKernel(course); } catch (e: any) {
    logReason('export', e);
    return j({ ok: false, error: 'The kernel could not be read, so no backup was produced. Nothing was downloaded; try again in a minute.' }, 503);
  }

  // After the gate and after the read, so a refusal or a failed read is never written as an export.
  // logAudit swallows its own failure, so a permitted export is never turned into a 500 by it.
  await logAudit({
    userId: user?.id ?? null, action: 'export.kernel', entity: 'kernel_objects', entityId: course,
    diff: { scope: course ? 'course' : 'full', objects: pkg.objects.length, edges: pkg.edges.length },
  });

  return new Response(JSON.stringify(pkg, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="aquintutor-kernel-${course ? 'course' : 'full'}.json"`,
      ...NO_STORE,
    },
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const user = (locals as any)?.user;
  if (!user) return j({ ok: false, error: 'sign in required' }, 401);
  if (!(await can(user, 'administer', { type: 'platform' })).allow) return j({ ok: false, error: 'superadmin only' }, 403);
  let b: any = {}; try { b = await request.json(); } catch { return j({ ok: false, error: 'bad json' }, 400); }
  const pkg = b.package;
  if (b.action !== 'dryRun' && b.action !== 'apply') return j({ ok: false, error: 'unknown action' }, 400);

  let existing: string[];
  try { existing = await existingObjectIds(); } catch (e: any) {
    logReason('existing ids', e);
    return j({ ok: false, error: 'The current kernel could not be read, so no plan was made and nothing was restored.' }, 503);
  }

  const plan = planRestore(pkg, existing);
  if (b.action === 'dryRun') return j({ ok: true, plan });
  if (plan.blocked) return j({ ok: false, plan, error: plan.reason || 'blocked by integrity check' });

  let applied;
  try { applied = await applyRestore(pkg); } catch (e: any) {
    logReason('apply', e);
    return j({ ok: false, error: 'The restore stopped before it finished. Rows already written stay written (it is additive); run a dry-run to see what is left.' }, 500);
  }
  const failed = applied.failedObjects + applied.failedEdges;
  if (applied.firstError) logReason('apply row', applied.firstError);

  const audit = await logAudit({
    userId: user?.id ?? null, action: 'restore.kernel', entity: 'kernel_objects',
    diff: {
      scope: typeof pkg?.scope === 'string' ? pkg.scope : null,
      objects: applied.objects, edges: applied.edges,
      skippedObjects: applied.skippedObjects, skippedEdges: applied.skippedEdges,
      failedObjects: applied.failedObjects, failedEdges: applied.failedEdges,
    },
  });

  // firstError is a database reason, so it stays in the log; the caller gets the counts.
  const { firstError: _hidden, ...counts } = applied;
  return j({
    ok: failed === 0,
    applied: counts,
    auditRecorded: audit.ok,
    error: failed ? failed + ' row(s) could not be written. The rest were written; nothing was overwritten.' : undefined,
  });
};

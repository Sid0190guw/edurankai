// POST /api/admin/ops/bootstrap — create every self-bootstrapping module table on demand.
//
// This platform has no migration runner: each module creates its own tables the first time somebody
// opens it. That works, but it means /api/health reports "degraded — N module table(s) not yet
// created" until a human happens to visit each surface, and an unvisited module's first real user
// is the one who discovers the table is missing. This endpoint touches them all deliberately.
//
// Every ensure can be run twice with the same result, and none deletes or retypes anything (the few
// statements that are not plain IF NOT EXISTS are listed in src/lib/bootstrap-modules.test.ts). Only
// what the catalogue shows is missing is sent. Safe to run repeatedly.
import type { APIRoute } from 'astro';
import { can } from '@/lib/auth/permissions';
import { allowingDdl } from '@/lib/schema-bootstrap';
import { runBootstrapModules, summariseRepair } from '@/lib/bootstrap-modules';
import { readLiveShape, reasonOf, SchemaRepair, type LiveShape } from '@/lib/schema-repair';

function j(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
}

// THE LIST IS NOT WRITTEN OUT HERE ANY MORE. It lived in this file AND in the frontmatter of
// /admin/setup, and the two had drifted: twenty-five modules here, thirteen on the page. Both now
// import src/lib/bootstrap-modules.ts, which also owns the loop — including the part that stops one
// poisoned connection being reported as twenty broken modules.
export const POST: APIRoute = async ({ locals }) => {
  const user = (locals as any)?.user;
  if (!user) return j({ ok: false, error: 'sign in required' }, 401);
  // 'settings.edit' is the real key for changing platform configuration. A capability string outside
  // the union answers false for EVERY role including super_admin, so this is checked, not assumed.
  if (!can(user as any, 'settings.edit')) return j({ ok: false, error: 'not permitted' }, 403);

  // READ THE CATALOGUE FIRST, AND REFUSE IF IT CANNOT BE READ.
  //
  // The run compares every statement with what the database already has and sends only what is
  // missing (src/lib/schema-repair.ts). Without that reading it would have to send all of them,
  // several thousand, and it would have nothing to compare the result with. A database that cannot
  // answer one catalogue query is not one to start sending DDL into.
  let before: LiveShape;
  try {
    before = await readLiveShape();
  } catch (e: any) {
    return j({ ok: false, error: 'The database\'s list of tables could not be read, so nothing was run: ' + reasonOf(e) }, 503);
  }

  // INSIDE allowingDdl(), BECAUSE THIS ENDPOINT IS THE ESCAPE HATCH.
  //
  // src/lib/db/index.ts refuses DDL at db.execute when SCHEMA_BOOTSTRAP is off, which is the
  // production default, and that is right for every request-time bootstrap. It is exactly wrong
  // here: creating the module tables on demand IS this endpoint's entire contract, and an operator
  // reaches for it during an incident. Without this wrapper every CREATE TABLE below is suppressed
  // while each module still reports ok:true — the silent failure the verify step further down was
  // already written to catch, now arriving through a new door.
  //
  // Scoped to this handler by AsyncLocalStorage, so nothing else in the process is affected while
  // it runs, and the permission checks above still decide who may reach it. The SchemaRepair rides
  // in the same scope, so only this run's statements pass through it.
  const repair = new SchemaRepair(before);
  const results = await allowingDdl(() => runBootstrapModules(), repair);

  // VERIFY, do not trust the return. A module can resolve having created nothing — ensureOnce()
  // swallows by design — so the only evidence is the database itself, read again after the run.
  //
  // BOOTSTRAP_MODULES in src/lib/observability-health.ts is what /api/health reports on, so this
  // endpoint and that endpoint answer the same question from the same source. It is broader than
  // what the modules above create, and that is the right direction for a verify step: it can only
  // over-report what is still missing, never under-report it.
  const { BOOTSTRAP_MODULES } = await import('@/lib/observability-health');
  const EXPECTED = BOOTSTRAP_MODULES.map((m) => m.table);
  let after: LiveShape | null = null;
  let verifyError = '';
  try {
    after = await readLiveShape();
  } catch (e: any) {
    verifyError = reasonOf(e);
  }
  // Only meaningful when the check itself succeeded. A failed verification means we do not KNOW,
  // and saying "still missing" would be the same false certainty this endpoint exists to remove.
  const missing = after ? EXPECTED.filter((t) => !after!.tables.has(t)) : [];
  const summary = after ? summariseRepair(results, before, after) : null;

  const failed = results.filter((r) => !r.ok);
  return j({
    ok: failed.length === 0 && missing.length === 0 && verifyError === '' && !!summary && summary.missing.length === 0,
    ran: results.length,
    failed: failed.length,
    results: results.map(({ wanted: _wanted, ...r }) => r),
    statements: { sent: repair.sent, alreadyThere: repair.skipped },
    repaired: summary ? { created: summary.created, added: summary.added, stillMissing: summary.missing } : null,
    verified: after ? { present: EXPECTED.length - missing.length, missing } : null,
    verifyError: verifyError || undefined,
  });
};

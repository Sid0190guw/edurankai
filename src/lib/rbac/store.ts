// src/lib/rbac/store.ts — DB layer for the permission engine. Self-bootstraps + seeds,
// resolves a Principal from the EXISTING auth user (locals.user), writes audit rows, and
// drives permission-grant lifecycle. Built ON TOP of the existing auth/session — it never
// touches login, sessions, users, team_roles, or user_role_assignments.
import { CORE_CAPABILITIES, type Capability } from './capabilities';
import { SEED_ROLES, resolveRoleCapabilities, type SeedRole } from './roles';
import { RBAC_DDL, RBAC_TOKENS_DDL } from './schema';
import { ddlPermitted, operatorRun } from '@/lib/schema-bootstrap';
import { assertPermissionTransition, type CapabilityToken, type PermissionGrant, type PermissionState, type Principal } from './types';
import type { AuditEntry } from './guard';
import { textIn, textArray } from '@/lib/pg-array';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

// Map the existing coarse users.role enum onto an education RBAC role so current users keep
// working without any new assignment. Admins refine via the (2b) management UI.
const LEGACY_ROLE_MAP: Record<string, string> = {
  super_admin: 'superadmin', applicant: 'applicant', editor: 'content_author', hr: 'support',
};

let bootstrapped = false;
async function ctx() {
  const { db } = await import('@/lib/db');
  const { sql } = await import('drizzle-orm');
  return { db, sql };
}

export async function ensureRbacSchema(): Promise<void> {
  if (bootstrapped && !operatorRun()) return;
  const { db, sql } = await ctx();
  for (const ddl of [...RBAC_DDL, ...RBAC_TOKENS_DDL]) await db.execute(sql.raw(ddl));
  // NOT `= true`. A suppressed DDL run must not latch as a completed one.
  //
  // db.execute refuses DDL when schema bootstrap is off (src/lib/schema-bootstrap.ts) and returns
  // the same empty result a real statement would, deliberately, so nothing downstream has to
  // change. The cost of that indistinguishability is exactly here: setting the flag
  // unconditionally recorded "already bootstrapped" for a loop that created nothing. Any earlier
  // request on a warm instance -- a page render, a health probe, even loading /admin/setup before
  // pressing its button -- would latch it, and the operator's allowingDdl() pass would then return
  // at the guard above and report success having done nothing.
  // Recording what actually happened means a suppressed run stays unlatched and the deliberate
  // operator pass re-runs it for real.
  bootstrapped = ddlPermitted();
}

/** Idempotently seed capabilities + roles + role_capabilities from the code roster. */
export async function seedRbac(): Promise<{ roles: number; capabilities: number }> {
  await ensureRbacSchema();
  const { db, sql } = await ctx();
  for (const c of CORE_CAPABILITIES) {
    await db.execute(sql`INSERT INTO rbac_capabilities (key) VALUES (${c}) ON CONFLICT (key) DO NOTHING`);
  }
  for (const r of SEED_ROLES) {
    // `${r.inherits ?? []}` WAS THE BUG THAT KILLED /admin/rbac ENTIRELY.
    //
    // inherits is TEXT[], and a JS array interpolated into a drizzle template is serialised by
    // postgres-js as a RECORD literal — so a role with no parents rendered as `()` and Postgres
    // answered "syntax error at or near )". Every role with parents would have failed too, with
    // "cannot cast type record to text[]".
    //
    // seedRbac() therefore NEVER ONCE SUCCEEDED. rbac_roles stayed empty, so the console saw zero
    // roles, called seedRbac() to self-heal on every single visit, and threw — which is why
    // /admin/rbac answered ERR_INVALID_RESPONSE rather than rendering. The page's new per-read
    // error banner named this in one reload: "Seeding the default roles - syntax error at or near )".
    //
    // textArray() is the house fragment for exactly this, and it returns ARRAY[]::text[] when the
    // list is empty rather than nothing at all.
    await db.execute(sql`INSERT INTO rbac_roles (key, surface, description, color, is_system, inherits)
      VALUES (${r.key}, ${r.surface}, ${r.description}, ${r.color || 'orange'}, true, ${textArray(r.inherits ?? [])})
      ON CONFLICT (key) DO NOTHING`);
    for (const cap of r.capabilities) {
      await db.execute(sql`INSERT INTO rbac_role_capabilities (role_key, capability) VALUES (${r.key}, ${cap}) ON CONFLICT DO NOTHING`);
    }
  }
  // The graph on disk has just changed; drop the memo rather than let this instance serve the
  // pre-seed answer for the rest of the TTL.
  invalidateRoleGraph();
  return { roles: SEED_ROLES.length, capabilities: CORE_CAPABILITIES.length };
}

/**
 * Load the role graph from the database.
 *
 * AN EMPTY TABLE AND AN UNREADABLE ONE ARE NOT THE SAME ANSWER, and they used to share a `catch`.
 * No rows means the module has not been seeded yet, and the code roster IS what seedRbac() would
 * write, so returning it is a correct bootstrap answer and stays. A failed READ means we do not know
 * what the roles grant — and falling back to the code roster there is fail-OPEN whenever an
 * administrator has since narrowed a role in the database, because a hiccup would silently restore
 * the capabilities they removed. That case now reports `degraded`, and the caller turns it into a
 * denial rather than a guess.
 */
// -------------------------------------------------------------------------------------------------
// THE ROLE GRAPH IS GLOBAL, IT BARELY EVER CHANGES, AND IT WAS BEING RE-READ ON EVERY can() CALL
// -------------------------------------------------------------------------------------------------
//
// loadRoleGraph() had no cache of any kind, and resolvePrincipal() calls it every time. So every
// single can() issued two full-table reads -- `SELECT key, surface, inherits FROM rbac_roles` and
// `SELECT role_key, capability FROM rbac_role_capabilities`, both unfiltered -- for a graph of about
// seventeen roles and fifty capability rows that is identical between requests.
//
// That is a few kilobytes, which is why it never looked like anything. What makes it matter is where
// can() is called from: src/pages/api/aquintutor/board/inspect.ts is polled every 4 seconds by
// /aquintutor/board, and src/pages/api/aquintutor/moderate.ts every 6 seconds by /aquintutor/moderate.
// One faculty tab left open is 21,600 polls a day, each re-reading both tables. The cost does not
// scale with visitors; it scales with how long somebody leaves a tab open, which is exactly the kind
// of load nobody notices until a quota does.
//
// A DEGRADED READ IS NEVER CACHED, and that is the part to keep right. `degraded: true` means we do
// not know what the roles grant, and the engine turns it into a denial at Tier 0. Caching that would
// hold the whole platform in a denial state for the life of the TTL after one hiccup -- and caching
// its opposite would be worse, because a stale permissive graph is a security answer given from
// memory. So only a good read is remembered.
//
// THIRTY SECONDS, and invalidated explicitly by seedRbac() below, so an administrator changing a
// role sees it take effect within half a minute at worst and immediately when the change goes
// through this module. Per-process, like everything else on this deployment: a warm instance holds
// it, a cold one reads it once.
let _graphCache: { at: number; value: { graph: SeedRole[]; degraded: boolean } } | null = null;

function graphTtlMs(): number {
  const n = Number(process.env.RBAC_GRAPH_TTL_MS);
  return Number.isFinite(n) && n >= 0 ? n : 30000;
}

/** Drop the memoised role graph. Called by every writer in this module. */
export function invalidateRoleGraph(): void {
  _graphCache = null;
}

async function loadRoleGraph(): Promise<{ graph: SeedRole[]; degraded: boolean }> {
  const ttl = graphTtlMs();
  const cached = _graphCache;
  if (cached && ttl > 0 && Date.now() - cached.at < ttl) return cached.value;
  try {
    const { db, sql } = await ctx();
    const roleRows = rows(await db.execute(sql`SELECT key, surface, inherits FROM rbac_roles`));
    // The unseeded answer is a real answer and is cached like any other: the code roster IS what
    // seedRbac() would write. seedRbac() invalidates on the way out, so the flip to real rows is not
    // waited out.
    if (!roleRows.length) return remember({ graph: SEED_ROLES, degraded: false });
    const capRows = rows(await db.execute(sql`SELECT role_key, capability FROM rbac_role_capabilities`));
    return remember({
      graph: roleRows.map((r: any) => ({
        key: r.key, surface: r.surface, description: '',
        inherits: r.inherits ?? [],
        capabilities: capRows.filter((c: any) => c.role_key === r.key).map((c: any) => c.capability as Capability),
      })),
      degraded: false,
    });
  } catch (e: any) {
    // The real Postgres reason is on e.cause; e.message is only the failed SQL.
    console.error('[rbac] role graph read failed', e?.cause?.message || e?.message);
    // NOT remembered. See the note above: a degraded answer denies, and a denial served from cache
    // outlives the hiccup that caused it.
    return { graph: SEED_ROLES, degraded: true };
  }
}

/** Cache a GOOD read and return it unchanged, so the call sites above stay one expression. */
function remember(value: { graph: SeedRole[]; degraded: boolean }): { graph: SeedRole[]; degraded: boolean } {
  if (!value.degraded) _graphCache = { at: Date.now(), value };
  return value;
}

/** Resolve a full Principal from the existing auth user object (locals.user) or null.
 *  `presentedTokens` (e.g. from an `x-capability-token` header) are validated and the live
 *  ones attached to `Principal.capabilityTokens` for engine Tier 4. */
export async function resolvePrincipal(user: any, presentedTokens: string[] = []): Promise<Principal> {
  const loaded = await loadRoleGraph();
  const graph = loaded.graph;
  // THE ONE FLAG. Any source that did not answer sets it, and the engine denies at Tier 0. See the
  // note on Principal.contextDegraded in ./types.ts for why a partial read cannot be evaluated.
  let contextDegraded = loaded.degraded;
  const capsFor = (keys: string[]) => {
    const s = new Set<Capability>();
    for (const k of keys) for (const c of resolveRoleCapabilities(k, graph)) s.add(c);
    return s;
  };

  if (!user?.id) {
    return { userId: null, sessionValid: true, contextDegraded, roles: ['guest'], capabilities: capsFor(['guest']) };
  }

  const userId: string = user.id;
  let roleKeys: string[] = [];
  let stage: string | null = user.stage ?? null;
  let grants: PermissionGrant[] = [];
  let hasGuardian = false;

  const legacy = LEGACY_ROLE_MAP[user.role as string];
  if (legacy) roleKeys.push(legacy);

  try {
    await ensureRbacSchema();
    const { db, sql } = await ctx();
    const ur = rows(await db.execute(sql`SELECT role_key, stage FROM rbac_user_roles WHERE user_id = ${userId}`));
    for (const r of ur) { roleKeys.push(r.role_key); if (r.role_key === 'student' && r.stage) stage = r.stage; }
    const roleIdents = roleKeys.map((k) => `role:${k}`);
    const g = rows(await db.execute(sql`SELECT * FROM rbac_permission_grants WHERE identity_ref = ${userId} OR identity_ref IN ${textIn(roleIdents)}`));
    grants = g.map((r: any) => ({
      permissionId: r.permission_id, identityRef: r.identity_ref, resourceRef: r.resource_ref, operation: r.operation,
      effect: r.effect, state: r.state, inheritancePolicy: r.inheritance_policy, conditions: r.conditions ?? {},
      priority: Number(r.priority), version: Number(r.version), flags: r.flags ?? [],
    }));
    const gl = rows(await db.execute(sql`SELECT 1 FROM rbac_guardian_links WHERE minor_user_id = ${userId} LIMIT 1`));
    hasGuardian = gl.length > 0;
  } catch (e: any) {
    // THE SHADOW PATH THAT USED TO LIVE HERE IS GONE. This catch read
    // `/* DB unreachable -> proceed with the legacy-mapped role only */` and did exactly that: it
    // kept the LEGACY_ROLE_MAP role and its inherited capabilities — super_admin maps to
    // 'superadmin', which carries `administer`, the engine's Tier-2 administrative override — while
    // throwing away every row of rbac_permission_grants.
    //
    // THAT WAS FAIL-OPEN IN THE ONE DIRECTION THAT MATTERS. rbac_permission_grants is where explicit
    // DENY grants live, and Tier 1 evaluates them before anything else specifically so a deny can
    // override `administer`. Dropping them meant a principal whose access had been NARROWED by a
    // deny grant was evaluated as though the deny had never been written — on a gate that stands in
    // front of real reads and writes through plugins/host.ts and security/authz.ts. Losing an ALLOW
    // was fail-closed and harmless; losing a DENY was a hole that opened exactly when the database
    // was least healthy.
    //
    // There is now one path and no fallback: unknown permission context is a denial, decided in the
    // engine so every caller inherits it and the audit row says what actually happened.
    //
    // THE COST IS REAL AND IS STATED. While this read is failing, every surface gated by this engine
    // refuses everyone, including the founder — the same trade canOpenAdmin() already makes for the
    // /admin door, and the direction AUTHORIZATION_FIRST names for a database timeout. It is an
    // availability cost, and it is the safe direction.
    contextDegraded = true;
    console.error('[rbac] principal context read failed', e?.cause?.message || e?.message);
  }

  if (!roleKeys.length) roleKeys = ['applicant'];   // signed-in but unassigned -> minimal role
  roleKeys = [...new Set(roleKeys)];

  // Attach any presented bearer capability tokens that validate as live (engine Tier 4).
  let capabilityTokens: CapabilityToken[] | undefined;
  if (presentedTokens.length) {
    try {
      const { resolveToken } = await import('./tokens');
      const live: CapabilityToken[] = [];
      for (const raw of presentedTokens) {
        const t = await resolveToken(raw);   // liveness/expiry only; engine matches op/resource/scope
        if (t) live.push(t);
      }
      if (live.length) capabilityTokens = live;
    } catch { /* token store unreachable -> no tokens attached */ }
  }

  return { userId, sessionValid: true, contextDegraded, roles: roleKeys, capabilities: capsFor(roleKeys), stage: stage as any, hasGuardian, grants, capabilityTokens };
}

export async function writeAudit(e: AuditEntry): Promise<void> {
  try {
    await ensureRbacSchema();
    const { db, sql } = await ctx();
    await db.execute(sql`INSERT INTO rbac_audit (user_id, capability, resource, allow, reason, stage, matched_grant, context, at)
      VALUES (${e.userId}, ${e.capability}, ${e.resource}, ${e.allow}, ${e.reason}, ${e.stage}, ${e.matchedGrant}, ${JSON.stringify(e.context)}::jsonb, ${e.at})`);
  } catch (err) { console.error('[rbac] audit write failed:', (err as any)?.cause?.message || (err as any)?.message); }
}

// ---- permission grant lifecycle ----
export async function createGrant(input: Omit<PermissionGrant, 'permissionId' | 'state' | 'version'> & { state?: PermissionState }): Promise<string> {
  await ensureRbacSchema();
  const { db, sql } = await ctx();
  const r = rows(await db.execute(sql`INSERT INTO rbac_permission_grants
    (identity_ref, resource_ref, operation, effect, state, inheritance_policy, conditions, priority, version, flags)
    VALUES (${input.identityRef}, ${input.resourceRef}, ${input.operation}, ${input.effect}, ${input.state ?? 'defined'},
            ${input.inheritancePolicy}, ${JSON.stringify(input.conditions || {})}::jsonb, ${input.priority}, 1, ${input.flags ?? []})
    RETURNING permission_id`));
  return r[0].permission_id;
}
export async function transitionGrant(permissionId: string, to: PermissionState): Promise<void> {
  await ensureRbacSchema();
  const { db, sql } = await ctx();
  const cur = rows(await db.execute(sql`SELECT state FROM rbac_permission_grants WHERE permission_id = ${permissionId} LIMIT 1`))[0];
  if (!cur) throw new Error('grant not found');
  assertPermissionTransition(cur.state, to);
  const bumpVersion = to === 'modified';
  await db.execute(sql`UPDATE rbac_permission_grants SET state = ${to}, updated_at = NOW()${bumpVersion ? sql`, version = version + 1` : sql``} WHERE permission_id = ${permissionId}`);
}

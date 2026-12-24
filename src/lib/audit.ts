// Resolved LAZILY. A top-level db import makes src/lib/db throw DATABASE_URL is not set the moment
// any importer loads, which puts every pure function in this module — and in anything that imports
// it — out of reach of a test that needs no database at all.
let _db: any = null;
async function database(): Promise<any> {
  if (!_db) _db = (await import('@/lib/db')).db;
  return _db;
}
import { sql } from 'drizzle-orm';
import { auditLog } from '@/lib/db/schema';
import { ensureOnce } from '@/lib/ensure-once';

/**
 * The indexes every reader of audit_log depends on.
 *
 * WHY THIS IS NOT ALREADY GUARANTEED. src/lib/db/schema.ts declares audit_user_idx,
 * audit_entity_idx and audit_created_idx on this table — but this project has NO migration runner
 * (schema changes self-bootstrap as CREATE TABLE / ADD COLUMN IF NOT EXISTS), so a Drizzle index()
 * declaration is on the live database only if drizzle-kit was pointed at it. I cannot connect to the
 * database to check, so this makes the guarantee unconditional instead of assumed.
 *
 * Every statement is IF NOT EXISTS, so on a database that already has them this is a no-op, and the
 * names match the Drizzle declarations exactly so nothing ends up duplicated under two names.
 *
 * audit_action_idx has no Drizzle counterpart and is the one genuinely new index: /admin/audit both
 * filters and builds its facet list on `action`, which had nothing to read but a sequential scan.
 *
 * Called from READERS, not from logAudit(): a write path must not pay for schema work. ensureOnce
 * memoises it to one round-trip per process and swallows failure, so an index that has not appeared
 * yet costs a slow page, never a broken one.
 */
export function ensureAuditIndexes(): Promise<void> {
  return ensureOnce('audit_log:indexes', async () => {
    await (await database()).execute(sql`CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_log (created_at)`);
    await (await database()).execute(sql`CREATE INDEX IF NOT EXISTS audit_user_idx ON audit_log (user_id)`);
    await (await database()).execute(sql`CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log (entity, entity_id)`);
    await (await database()).execute(sql`CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_log (action)`);
  });
}

/**
 * The outcome of an audit write.
 *
 * WHY THIS EXISTS. `logAudit()` returned `void`, so all 454 call sites across this codebase carried
 * on identically whether the row was written or silently lost. Several of those call sites are the
 * only record that a sensitive action happened at all. A caller that cannot tell the difference
 * cannot roll back, cannot warn, and cannot decline to proceed — so "audited" quietly degraded to
 * "attempted to audit" everywhere, with nothing on any surface to say so.
 *
 * `ok: false` is not an exception. The swallow is deliberate and stays: 454 callers depend on a
 * logging hiccup never blocking somebody's work, and turning that into a throw would convert a
 * degraded log into an outage. What changes is that the failure is now RETURNED, TRACKED and
 * VISIBLE instead of dying in a console nobody reads. Callers that must fail closed have
 * `logAuditOrThrow()` below.
 */
export interface AuditResult {
  /** The row reached `audit_log`. */
  ok: boolean;
  /** Why it did not. Taken from `e.cause`, where postgres-js puts the real reason. Absent when ok. */
  error?: string;
}

// ---- A request cannot suppress its own row -------------------------------------------------------
//
// Diffs carry request text now. An export records the filter it was asked for, so a search term, a
// tag, a list id and a whole posted segment reach this table. Postgres refuses two things a
// JavaScript string can hold: U+0000, which jsonb rejects (22P05) and so do the varchar columns, and
// a lone surrogate, which JSON.stringify writes out as an escape that jsonb will not parse either.
// Either one fails the insert, and logAudit swallows a failed insert by design, so the action it was
// recording would go ahead with no row at all.
//
// So the row is cleaned HERE, once, for every caller, rather than at each call site. Cleaned, not
// refused, because a refusal is the same lost row by another route. A NUL is dropped and a lone
// surrogate becomes U+FFFD, which is what a UTF-8 encoder does with one anyway. Only arrays and plain
// objects are walked; numbers, booleans, null, Dates and every other value pass through as they are,
// so nothing a caller logs today is stored differently unless it held one of those two things.
//
// The walk is bounded. Past MAX_DIFF_DEPTH, and at a value that contains itself, a marker is stored
// in place of the rest: a cap that left the deeper part as it was would leave the same hole one level
// further down, and a value that contains itself would otherwise be walked without end.

/** Containers nested deeper than this are stored as a marker. Real diffs are a few levels deep. */
const MAX_DIFF_DEPTH = 32;
const NUL = String.fromCharCode(0);
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);
const TOO_DEEP = '[not recorded: nested more than ' + MAX_DIFF_DEPTH + ' levels deep]';
const CIRCULAR = '[not recorded: contains itself]';

/** NUL removed, every lone surrogate replaced with U+FFFD, a well-formed pair kept as it is. */
function cleanText(s: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) {
      out += s.slice(from, i);
      from = i + 1;
    } else if (c >= 0xd800 && c <= 0xdbff) {
      // A high surrogate is lone unless a low one follows it. Past the end charCodeAt is NaN, so a
      // high surrogate in the last position is lone as well.
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
      } else {
        out += s.slice(from, i) + REPLACEMENT_CHARACTER;
        from = i + 1;
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      // Reached on its own, so no high surrogate came before it.
      out += s.slice(from, i) + REPLACEMENT_CHARACTER;
      from = i + 1;
    }
  }
  return from === 0 ? s : out + s.slice(from);
}

/** For the varchar columns. The driver writes a lone surrogate there as U+FFFD; a NUL it cannot write. */
function withoutNul<T>(v: T): T {
  return (typeof v === 'string' && v.includes(NUL) ? v.split(NUL).join('') : v) as T;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** An own enumerable key, even "__proto__", which plain assignment would turn into a prototype change. */
function putKey(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** A cleaned COPY: the caller's object is never changed. `above` holds the containers enclosing `v`. */
function cleanValue(v: unknown, depth: number, above: Set<object>): unknown {
  if (typeof v === 'string') return cleanText(v);
  const isList = Array.isArray(v);
  if (!isList && !isPlainObject(v)) return v;
  const container = v as object;
  if (above.has(container)) return CIRCULAR;
  if (depth >= MAX_DIFF_DEPTH) return TOO_DEEP;
  above.add(container);
  try {
    if (isList) return (v as unknown[]).map((x) => cleanValue(x, depth + 1, above));
    const out: Record<string, unknown> = {};
    const renamed: Array<[string, unknown]> = [];
    for (const [key, x] of Object.entries(v as Record<string, unknown>)) {
      const clean = cleanText(key);
      if (clean === key) putKey(out, key, cleanValue(x, depth + 1, above));
      else renamed.push([clean, x]);
    }
    // A key that had to be cleaned never displaces one that did not, in whichever order they came: a
    // posted key spelled "rows" plus a NUL must not become "rows" and overwrite the count written here.
    for (const [key, x] of renamed) {
      if (!Object.prototype.hasOwnProperty.call(out, key)) putKey(out, key, cleanValue(x, depth + 1, above));
    }
    return out;
  } finally {
    above.delete(container);
  }
}

function cleanDiff(diff: Record<string, unknown> | undefined): Record<string, unknown> | null {
  return (diff == null ? null : cleanValue(diff, 0, new Set())) as Record<string, unknown> | null;
}

export async function logAudit(args: {
  userId: string | null;
  action: string;
  entity: string;
  entityId?: string;
  diff?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<AuditResult> {
  try {
    // Through the SAME lazy resolver ensureAuditIndexes() uses. The lazy-db pass converted the
    // statements above it and left this one referring to a bare `db` that this module no longer
    // imports, so the file did not compile — and every surface that writes an audit entry went down
    // with it. Resolved here rather than by re-adding a module-scope import, because that import is
    // precisely what the lazy resolver exists to avoid.
    const dbi = await database();
    // Cleaned inside the try, so a value that cannot even be walked is a failed write reported
    // below, never an exception thrown at the caller.
    await dbi.insert(auditLog).values({
      userId: args.userId,
      action: withoutNul(args.action),
      entity: withoutNul(args.entity),
      entityId: withoutNul(args.entityId ?? null),
      diff: cleanDiff(args.diff),
      ipAddress: args.ipAddress ?? null
    });
    return { ok: true };
  } catch (err: any) {
    // NOT A BARE console.error ANY MORE, for two reasons this project has already paid for.
    //
    // 1. `console.error('Audit log failed:', err)` surfaced `err.message`, which for postgres-js is
    //    the FAILED SQL, not the reason it failed. The reason is on `e.cause`. An operator reading
    //    that line saw an INSERT statement and no cause — indistinguishable from noise.
    // 2. stdout is not a surface. `/admin/ops` builds its incident board from `edu_error_log`
    //    (observability-health.errorGroups), and a failing audit subsystem was the one class of
    //    fault that never appeared there, so the board could read healthy while the audit trail had
    //    stopped recording. trackError() writes the row, fingerprints it for grouping and tags the
    //    release — the same treatment every other fault in this codebase already gets.
    //
    // `args.diff` is deliberately NOT forwarded. Diffs carry the values being changed — salary, PAN,
    // health-adjacent fields — and the error log is a lower-trust store with different retention and
    // a wider read audience than `audit_log` itself. Action, entity and entity id identify the failed
    // operation precisely enough to investigate without copying the payload into a second table.
    // `userId` is omitted for the same reason: the failure is a property of the operation, not of
    // the person who happened to trigger it.
    const reason = err?.cause?.message || err?.message || String(err);
    try {
      const { trackError } = await import('@/lib/logger');
      await trackError('audit.write_failed', err, {
        action: args.action,
        entity: args.entity,
        entityId: args.entityId ?? null,
      });
    } catch {
      // trackError carries its own fallbacks and is written never to throw. If it does anyway, the
      // audit failure must still leave a trace, and that trace must carry the cause not the statement.
      console.error('[audit] write failed, and the failure could not be tracked: ' + reason);
    }
    return { ok: false, error: reason };
  }
}

/**
 * Audit write for paths where an unrecorded action must not be allowed to stand.
 *
 * Use this where the audit row IS the control — a permission grant, a legal-hold access, a payroll
 * approval, a health-data disclosure. The caller is expected to catch and undo the work it was
 * auditing, exactly as `registry.ts` already does around its own strict sink (`recordStrict`).
 *
 * Do NOT use it for ordinary activity (`content.view` and friends). Making those throw would take a
 * page down over a logging hiccup, which is the failure the swallow in `logAudit` exists to prevent.
 */
export async function logAuditOrThrow(args: Parameters<typeof logAudit>[0]): Promise<void> {
  const result = await logAudit(args);
  if (!result.ok) {
    throw new Error(`Audit write failed for ${args.action} on ${args.entity}: ${result.error || 'unknown reason'}`);
  }
}

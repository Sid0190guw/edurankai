// Feature flags — hide in-development / non-functional surfaces so nothing reads
// as a dead end. Now DB-backed and editable by a super-admin at
// /admin/feature-flags. Precedence for a flag's value:
//   1. DB override (admin toggle)  ->  2. env var FEATURE_<ENV>  ->  3. default
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { operatorRun } from '@/lib/schema-bootstrap';

export interface FlagDef { key: string; env: string; label: string; desc: string; def: boolean; group: string; }

// Catalog — add a row here to expose a new flag in the admin panel.
//
// A ROW HERE IS A PROMISE THAT SOMETHING ASKS isFeatureEnabled() FOR IT. `storyReading` was in this
// list, so /admin/feature-flags rendered it with a working toggle and a source badge — and
// isFeatureEnabled('storyReading') is called NOWHERE in the repository. Toggling it wrote a row to
// feature_flags, reported success, and changed nothing on any surface. Its two siblings are read for
// real (aiTutor at /aquintutor/converse and /aquintutor/dashboard; dailyChallenge at
// /aquintutor/daily and the same dashboard), which is exactly why the dead one was invisible: it sat
// in a list of working switches.
//
// Removed rather than left disabled: an admin who flips a switch labelled "Story reading" is
// entitled to assume a story-reading surface stopped serving. When that mode ships, add the row back
// in the same commit as the isFeatureEnabled() call that reads it.
export const FLAG_CATALOG: FlagDef[] = [
  { key: 'aiTutor',        env: 'AI_TUTOR',        label: 'AI conversation tutor', desc: 'Conversational AI tutor (/aquintutor/converse). Needs the LLM key + a verified flow.', def: false, group: 'AquinTutor' },
  { key: 'dailyChallenge', env: 'DAILY_CHALLENGE', label: 'Daily challenge',        desc: 'Daily challenge surface (/aquintutor/daily).', def: false, group: 'AquinTutor' },
  // Read by src/lib/samarth/payments.ts (startFeeCheckout / startEngagementCheckout) and by the
  // applicant workspace /samarth/r/<ref>, which offers online payment only when these are on.
  // ON BY DEFAULT since 2026-11-08, at the owner's request ("connect gateway"). Online payment still
  // needs Razorpay keys on the deployment and an approved fee; without them the workspace offers
  // payment against an invoice only. Switch either off here to fall back to invoices.
  { key: 'samarthFeeCheckout', env: 'SAMARTH_FEE_CHECKOUT', label: 'SAMARTH booking-fee checkout', desc: 'Online payment of the SAMARTH consultation booking fee (/samarth/r/<ref>). Off: payment against an invoice only.', def: true, group: 'SAMARTH' },
  // Read by the recruitment desk (/admin/recruitment/seats/[id]), which hands it to planDeskChange() in
  // src/lib/recruitment/desk.ts, and by the role editor's Publish button (/admin/roles/[id]). On: a vacancy that does not pass the
  // publication gate (work, supervisor, budget and compliance confirmed, seats approved, compliant
  // internship terms) cannot be published, resumed or reopened. Off, the default: the blockers are shown
  // and written into the event, and nothing is refused. Off until the owner decides, because turning it
  // on blocks every role that has no recorded confirmations yet.
  { key: 'recruitmentPublicationGate', env: 'RECRUITMENT_PUBLICATION_GATE', label: 'Recruitment publication gate', desc: 'Refuse to publish, resume or reopen a vacancy until the work, supervisor, budget and compliance are confirmed and its seats approved (/admin/recruitment/seats). Off: blockers are shown and nothing is refused.', def: false, group: 'Recruitment' },
  { key: 'samarthEngagementCheckout', env: 'SAMARTH_ENGAGEMENT_CHECKOUT', label: 'SAMARTH engagement checkout', desc: 'Online payment of accepted SAMARTH quotations whose payment method is online. Off: engagements are invoiced.', def: true, group: 'SAMARTH' },
];

function envOverride(envName: string): boolean | null {
  const raw = (typeof process !== 'undefined' && process.env && process.env['FEATURE_' + envName]) || '';
  const v = raw.toLowerCase();
  if (v === 'on' || v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'off' || v === 'false' || v === '0' || v === 'no') return false;
  return null;
}

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

let ready: Promise<void> | null = null;
/** What the button on /admin/setup runs. */
export function ensureFeatureFlagSchema(): Promise<void> { return ensureSchema(); }

function ensureSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS feature_flags (
        key TEXT PRIMARY KEY,
        enabled BOOLEAN NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    } catch (_) { ready = null; }
  })();
  return ready;
}

async function dbFlags(): Promise<Record<string, boolean>> {
  try {
    await ensureSchema();
    const out: Record<string, boolean> = {};
    for (const r of rows(await db.execute(sql`SELECT key, enabled FROM feature_flags`))) out[r.key] = !!r.enabled;
    return out;
  } catch { return {}; }
}

/** Resolve one flag (async). DB override > env > default. */
export async function isFeatureEnabled(key: string): Promise<boolean> {
  const cat = FLAG_CATALOG.find((f) => f.key === key);
  if (!cat) return false;
  const overrides = await dbFlags();
  if (key in overrides) return overrides[key];
  const env = envOverride(cat.env);
  if (env !== null) return env;
  return cat.def;
}

/** All flags with their resolved value + where it came from (for the admin UI). */
export async function getAllFlags(): Promise<Array<FlagDef & { enabled: boolean; source: 'admin' | 'env' | 'default' }>> {
  const overrides = await dbFlags();
  return FLAG_CATALOG.map((cat) => {
    if (cat.key in overrides) return { ...cat, enabled: overrides[cat.key], source: 'admin' as const };
    const env = envOverride(cat.env);
    if (env !== null) return { ...cat, enabled: env, source: 'env' as const };
    return { ...cat, enabled: cat.def, source: 'default' as const };
  });
}

/** Admin: set (or clear) a flag override. */
export async function setFlag(key: string, enabled: boolean): Promise<void> {
  if (!FLAG_CATALOG.find((f) => f.key === key)) return;
  await ensureSchema();
  await db.execute(sql`
    INSERT INTO feature_flags (key, enabled, updated_at) VALUES (${key}, ${enabled}, NOW())
    ON CONFLICT (key) DO UPDATE SET enabled = ${enabled}, updated_at = NOW()
  `);
}

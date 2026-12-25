// THE EXTERNAL LEARNING LIBRARY: courses, programmes and learner communities that live on an outside
// learning provider, curated by an administrator and offered to learners inside the portal.
//
// =================================================================================================
// WHY IT WORKS THIS WAY, AND WHAT IT DELIBERATELY DOES NOT DO
// =================================================================================================
//
// The brief asked to share ONE administrator's logged-in provider account with every learner, so that
// nobody needs their own account or subscription. That is not built, and must not be:
//
//   1. It is not permitted. Provider terms grant a personal, non-transferable licence and forbid
//      letting anyone else use your account or sharing its access. Serving one person's session to
//      many people is account sharing, whatever the plumbing.
//   2. It is not offered. Providers expose no delegated access to a personal account. The officially
//      supported way to give many people paid access is the provider's organisation plan (licensed
//      seats, single sign-on, and its own reporting API), bought from the provider.
//   3. It would be a security failure. Every way of doing it means holding the administrator's
//      password, cookies or session token on our servers and acting as them, which is exactly what
//      the brief's security section forbids.
//
// So this library does the permitted thing, inside the portal: the administrator chooses which
// resources are offered (by address), organises them into paths, cohorts, departments and
// communities, and decides who sees each path. Each learner opens the resource on the provider's own
// site with THEIR OWN account (most courses can be audited, and most learner communities joined, with
// a free account). The portal keeps its own record of who was assigned what, what they started and
// finished, the evidence they linked, a reviewer's verification, and the analytics over all of it.
//
// No provider content is copied, downloaded, proxied, framed or transcoded, and no credential, cookie
// or token is ever stored. A resource is a title and an address. That is also why it costs nothing to
// run: one row per resource, one row per learner per resource.
//
// EXCLUDED CONTENT. Degree programmes are admission-based and personal to each enrolled student, so
// they can never be offered through a shared library: any address with a /degrees/ path, and any
// title naming a bachelor's or master's degree, is refused on save and hidden on display. An
// administrator can add further exclusions (an address fragment or a title phrase); a resource that
// matches an exclusion added later is hidden at once and disabled.
//
// NO PROVIDER IS NAMED IN THE INTERFACE (house rule: no real company names in user-facing copy). The
// provider's host is shown as data, because a learner needs to know where a link goes.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureBatch } from '@/lib/ensure-once';
import { treatedAsEmployee } from '@/lib/course-pricing';

export const EXTERNAL_LEARNING_DDL = `
CREATE TABLE IF NOT EXISTS xl_resources (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  url           TEXT NOT NULL UNIQUE,
  provider_host TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'course',
  description   TEXT,
  level         TEXT,
  est_hours     NUMERIC(6,1),
  access_note   TEXT,
  status        TEXT NOT NULL DEFAULT 'enabled',
  created_by    UUID,
  created_name  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS xl_paths (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  description   TEXT,
  kind          TEXT NOT NULL DEFAULT 'path',
  audience      TEXT NOT NULL DEFAULT 'members',
  department_id UUID,
  status        TEXT NOT NULL DEFAULT 'enabled',
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS xl_path_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id        UUID NOT NULL,
  resource_id    UUID NOT NULL,
  position       INT NOT NULL DEFAULT 0,
  required       BOOLEAN NOT NULL DEFAULT true,
  assessment_url TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS xl_path_items_uniq ON xl_path_items (path_id, resource_id);
CREATE TABLE IF NOT EXISTS xl_path_members (
  path_id   UUID NOT NULL,
  user_id   UUID NOT NULL,
  added_by  UUID,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (path_id, user_id)
);
CREATE TABLE IF NOT EXISTS xl_progress (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL,
  resource_id   UUID NOT NULL,
  state         TEXT NOT NULL DEFAULT 'started',
  evidence_url  TEXT,
  note          TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  verified_by   UUID,
  verified_name TEXT,
  verified_at   TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, resource_id)
);
CREATE TABLE IF NOT EXISTS xl_exclusions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_text  TEXT NOT NULL UNIQUE,
  reason      TEXT NOT NULL,
  created_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export const XL_TABLES = ['xl_resources', 'xl_paths', 'xl_path_items', 'xl_path_members', 'xl_progress', 'xl_exclusions'] as const;

export function ensureExternalLearningSchema(): Promise<void> {
  return ensureBatch('xl_schema_v1', EXTERNAL_LEARNING_DDL);
}

export const NOT_SET_UP = 'The external learning library is not set up on this database yet. Open /admin/setup and press "Create module tables".';

// -------------------------------------------------------------------------------------------------
// PURE RULES
// -------------------------------------------------------------------------------------------------

export const RESOURCE_KINDS: readonly { value: string; label: string }[] = [
  { value: 'course', label: 'Course' },
  { value: 'specialization', label: 'Series of courses' },
  { value: 'certificate', label: 'Certificate programme' },
  { value: 'project', label: 'Guided project' },
  { value: 'community', label: 'Learner community' },
  { value: 'video', label: 'Video or lecture' },
  { value: 'reading', label: 'Article or reading' },
];

export const PATH_KINDS: readonly { value: string; label: string }[] = [
  { value: 'path', label: 'Learning path' },
  { value: 'cohort', label: 'Cohort' },
  { value: 'department', label: 'Department' },
  { value: 'community', label: 'Community' },
];

/** Who a path is offered to. 'members' = the people added to it; 'department' = that department's staff. */
export const AUDIENCES: readonly { value: string; label: string }[] = [
  { value: 'members', label: 'Only the people added to it' },
  { value: 'department', label: 'Everyone in one department' },
  { value: 'employees', label: 'All employees and interns' },
  { value: 'applicants', label: 'All applicants and learners' },
  { value: 'all', label: 'Everyone with a portal account' },
];

/** Built-in exclusions: degree programmes are admission-based and personal, never shareable. */
export const BUILT_IN_EXCLUSIONS: readonly { test: (url: string, title: string) => boolean; reason: string }[] = [
  { test: (url) => /\/degrees?\//i.test(url), reason: 'Degree programmes are admission-based and belong to each enrolled student. They cannot be offered through the library.' },
  // Degree words only. "Master Python" or "Masterclass" is not a degree; "B.Sc.", "Bachelor of",
  // "Master's degree", "MBA" and "degree" are.
  { test: (_u, title) => /\b(b\.?\s?sc|b\.?\s?tech|m\.?\s?sc|m\.?\s?tech|mba)\b|\bbachelor|\bmaster'?s\s+(degree|of)\b|\bdegree\b/i.test(title), reason: 'The title names a degree programme. Degree programmes cannot be offered through the library.' },
];

/** The host a learner will land on, lower-cased, without "www.". Null for anything but a plain https address. */
export function providerHost(url: string): string | null {
  try {
    const u = new URL(String(url || '').trim());
    if (u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    const h = u.hostname.toLowerCase();
    if (!h.includes('.') || /^(localhost|127\.|10\.|192\.168\.|0\.)/.test(h)) return null;
    return h.replace(/^www\./, '');
  } catch { return null; }
}

/** The address as stored: https, no credentials, no fragment, and no tracking or session parameters. */
export function normaliseUrl(url: string): string | null {
  if (!providerHost(url)) return null;
  const u = new URL(String(url).trim());
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid|ref|session|token|auth|sig|signature|key|code|state)/i.test(k)) u.searchParams.delete(k);
  }
  return u.toString();
}

/** Why this resource may not be offered, or null when it may. Built-in rules first, then the admin's list. */
export function exclusionReason(url: string, title: string, adminExclusions: readonly { match_text: string; reason: string }[]): string | null {
  for (const r of BUILT_IN_EXCLUSIONS) if (r.test(url, title)) return r.reason;
  const hay = (url + ' ' + title).toLowerCase();
  for (const e of adminExclusions) {
    const m = String(e.match_text || '').trim().toLowerCase();
    if (m && hay.includes(m)) return 'Excluded by the administrator: ' + e.reason;
  }
  return null;
}

export interface ResourceInput { title: string; url: string; kind: string; description: string; level: string; estHours: string; accessNote: string }

export function resourceProblems(i: ResourceInput): string[] {
  const p: string[] = [];
  if (i.title.trim().length < 3) p.push('Give the resource a title.');
  if (!normaliseUrl(i.url)) p.push('Give the full https address of the resource on the provider\'s site. Addresses with a user name or password in them are refused.');
  if (!RESOURCE_KINDS.some((k) => k.value === i.kind)) p.push('Choose what kind of resource it is.');
  if (i.estHours && !(Number(i.estHours) > 0 && Number(i.estHours) < 10000)) p.push('Estimated hours should be a positive number.');
  return p;
}

/** May this user see this path? Pure: the caller supplies the user's facts. */
export function pathVisibleTo(p: { audience: string; department_id: string | null; status: string }, u: { isEmployee: boolean; departmentId: string | null; isMember: boolean }): boolean {
  if (p.status !== 'enabled') return false;
  switch (p.audience) {
    case 'all': return true;
    case 'employees': return u.isEmployee;
    case 'applicants': return !u.isEmployee;
    case 'department': return !!p.department_id && p.department_id === u.departmentId;
    case 'members': return u.isMember;
    default: return false;
  }
}

/** Evidence of completion is a LINK (a certificate verification page), never an upload. */
export function evidenceProblem(url: string): string | null {
  if (!url.trim()) return null;
  return normaliseUrl(url) ? null : 'Paste the full https address of the certificate or completion record.';
}

// -------------------------------------------------------------------------------------------------
// DATABASE
// -------------------------------------------------------------------------------------------------

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const missing = (e: any): boolean => String(e?.cause?.code || e?.code) === '42P01';
const isUuid = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

export type Read<T> = { ok: true; value: T } | { ok: false; error: string; missing?: boolean };
export type Write<T = {}> = ({ ok: true } & T) | { ok: false; error: string };

async function read<T>(what: string, fn: () => Promise<T>): Promise<Read<T>> {
  try { await ensureExternalLearningSchema(); return { ok: true, value: await fn() }; } catch (e: any) {
    if (missing(e)) return { ok: false, missing: true, error: NOT_SET_UP };
    console.error('[external-learning] ' + what + ' failed:', why(e));
    return { ok: false, error: 'The learning library could not be read just now (' + what + '). Try again in a minute.' };
  }
}

async function write<T = {}>(what: string, fn: () => Promise<Write<T>>): Promise<Write<T>> {
  try { await ensureExternalLearningSchema(); return await fn(); } catch (e: any) {
    if (missing(e)) return { ok: false, error: NOT_SET_UP };
    if (/duplicate key|unique/i.test(why(e))) return { ok: false, error: 'That is already in the library.' };
    console.error('[external-learning] ' + what + ' failed:', why(e));
    return { ok: false, error: 'Could not save (' + what + '). Nothing was changed.' };
  }
}

export interface Resource { id: string; title: string; url: string; host: string; kind: string; description: string; level: string; estHours: number | null; accessNote: string; status: 'enabled' | 'disabled'; excludedReason: string | null }
export interface Path { id: string; name: string; description: string; kind: string; audience: string; departmentId: string | null; departmentName: string; status: 'enabled' | 'disabled'; memberCount: number; itemCount: number }
export interface PathItem { id: string; pathId: string; resource: Resource; position: number; required: boolean; assessmentUrl: string }
export interface Progress { resourceId: string; state: 'started' | 'completed'; evidenceUrl: string; note: string; startedAt: string; completedAt: string | null; verifiedName: string; verifiedAt: string | null }

const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

async function exclusions(): Promise<{ id: string; match_text: string; reason: string }[]> {
  return rows(await db.execute(sql`SELECT id, match_text, reason FROM xl_exclusions ORDER BY created_at ASC`)).map((r) => ({ id: String(r.id), match_text: String(r.match_text), reason: String(r.reason) }));
}

function toResource(r: any, ex: { match_text: string; reason: string }[]): Resource {
  return {
    id: String(r.id), title: String(r.title || ''), url: String(r.url || ''), host: String(r.provider_host || ''), kind: String(r.kind || 'course'),
    description: String(r.description || ''), level: String(r.level || ''), estHours: r.est_hours == null ? null : Number(r.est_hours),
    accessNote: String(r.access_note || ''), status: r.status === 'disabled' ? 'disabled' : 'enabled',
    excludedReason: exclusionReason(String(r.url || ''), String(r.title || ''), ex),
  };
}

export async function listExclusions(): Promise<Read<{ id: string; match_text: string; reason: string }[]>> {
  return read('exclusions', exclusions);
}

export async function listResources(): Promise<Read<Resource[]>> {
  return read('resources', async () => {
    const ex = await exclusions();
    return rows(await db.execute(sql`SELECT * FROM xl_resources ORDER BY status ASC, title ASC LIMIT 1000`)).map((r) => toResource(r, ex));
  });
}

export async function saveResource(i: ResourceInput, who: { id: string | null; name: string }, id?: string): Promise<Write<{ id: string }>> {
  const problems = resourceProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  const url = normaliseUrl(i.url)!;
  return write<{ id: string }>('saving the resource', async () => {
    const reason = exclusionReason(url, i.title, await exclusions());
    if (reason) return { ok: false, error: 'Not added. ' + reason };
    const hours = i.estHours ? Number(i.estHours) : null;
    if (id && isUuid(id)) {
      const r = rows(await db.execute(sql`
        UPDATE xl_resources SET title = ${i.title.trim().slice(0, 300)}, url = ${url}, provider_host = ${providerHost(url)}, kind = ${i.kind},
               description = ${i.description.trim().slice(0, 2000) || null}, level = ${i.level.trim().slice(0, 40) || null}, est_hours = ${hours},
               access_note = ${i.accessNote.trim().slice(0, 500) || null}, updated_at = NOW()
         WHERE id = ${id}::uuid RETURNING id`))[0];
      return r ? { ok: true, id: String(r.id) } : { ok: false, error: 'That resource no longer exists.' };
    }
    const r = rows(await db.execute(sql`
      INSERT INTO xl_resources (title, url, provider_host, kind, description, level, est_hours, access_note, created_by, created_name)
      VALUES (${i.title.trim().slice(0, 300)}, ${url}, ${providerHost(url)}, ${i.kind}, ${i.description.trim().slice(0, 2000) || null},
              ${i.level.trim().slice(0, 40) || null}, ${hours}, ${i.accessNote.trim().slice(0, 500) || null}, ${who.id}::uuid, ${who.name.slice(0, 200)})
      RETURNING id`))[0];
    return { ok: true, id: String(r?.id) };
  });
}

export async function setResourceStatus(id: string, status: 'enabled' | 'disabled'): Promise<Write> {
  if (!isUuid(id)) return { ok: false, error: 'Unknown resource.' };
  return write('changing the resource', async () => {
    if (status === 'enabled') {
      const r = rows(await db.execute(sql`SELECT url, title FROM xl_resources WHERE id = ${id}::uuid`))[0];
      if (!r) return { ok: false, error: 'That resource no longer exists.' };
      const reason = exclusionReason(String(r.url), String(r.title), await exclusions());
      if (reason) return { ok: false, error: 'It cannot be enabled. ' + reason };
    }
    await db.execute(sql`UPDATE xl_resources SET status = ${status}, updated_at = NOW() WHERE id = ${id}::uuid`);
    return { ok: true };
  });
}

export async function addExclusion(matchText: string, reason: string, who: { id: string | null }): Promise<Write<{ disabled: number }>> {
  const m = matchText.trim();
  if (m.length < 3) return { ok: false, error: 'Give at least three characters to match (part of an address, or a title phrase).' };
  if (reason.trim().length < 3) return { ok: false, error: 'Say why it is excluded.' };
  return write<{ disabled: number }>('adding the exclusion', async () => {
    await db.execute(sql`INSERT INTO xl_exclusions (match_text, reason, created_by) VALUES (${m.slice(0, 300)}, ${reason.trim().slice(0, 300)}, ${who.id}::uuid)`);
    // Anything already in the library that now matches is disabled at once, not just hidden.
    const like = '%' + m.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const d = rows(await db.execute(sql`
      UPDATE xl_resources SET status = 'disabled', updated_at = NOW()
       WHERE status = 'enabled' AND (LOWER(url) LIKE ${like} OR LOWER(title) LIKE ${like}) RETURNING id`));
    return { ok: true, disabled: d.length };
  });
}

export async function removeExclusion(id: string): Promise<Write> {
  if (!isUuid(id)) return { ok: false, error: 'Unknown exclusion.' };
  return write('removing the exclusion', async () => { await db.execute(sql`DELETE FROM xl_exclusions WHERE id = ${id}::uuid`); return { ok: true }; });
}

// Paths

export interface PathInput { name: string; description: string; kind: string; audience: string; departmentId: string }

export function pathProblems(i: PathInput): string[] {
  const p: string[] = [];
  if (i.name.trim().length < 3) p.push('Name the path, cohort, department group or community.');
  if (!PATH_KINDS.some((k) => k.value === i.kind)) p.push('Choose what kind of group it is.');
  if (!AUDIENCES.some((a) => a.value === i.audience)) p.push('Choose who it is offered to.');
  if (i.audience === 'department' && !isUuid(i.departmentId)) p.push('Choose the department.');
  return p;
}

export async function listPaths(): Promise<Read<Path[]>> {
  return read('paths', async () => rows(await db.execute(sql`
    SELECT p.*, d.name AS department_name,
           (SELECT COUNT(*)::int FROM xl_path_members m WHERE m.path_id = p.id) AS member_count,
           (SELECT COUNT(*)::int FROM xl_path_items i WHERE i.path_id = p.id) AS item_count
      FROM xl_paths p LEFT JOIN departments d ON d.id = p.department_id::text
     ORDER BY p.status ASC, p.name ASC LIMIT 500`)).map((r) => ({
    id: String(r.id), name: String(r.name || ''), description: String(r.description || ''), kind: String(r.kind || 'path'), audience: String(r.audience || 'members'),
    departmentId: r.department_id ? String(r.department_id) : null, departmentName: String(r.department_name || ''), status: r.status === 'disabled' ? 'disabled' as const : 'enabled' as const,
    memberCount: Number(r.member_count) || 0, itemCount: Number(r.item_count) || 0,
  })));
}

export async function savePath(i: PathInput, who: { id: string | null }, id?: string): Promise<Write<{ id: string }>> {
  const problems = pathProblems(i);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  const dept = i.audience === 'department' ? i.departmentId : null;
  return write<{ id: string }>('saving the path', async () => {
    if (id && isUuid(id)) {
      const r = rows(await db.execute(sql`
        UPDATE xl_paths SET name = ${i.name.trim().slice(0, 200)}, description = ${i.description.trim().slice(0, 2000) || null}, kind = ${i.kind},
               audience = ${i.audience}, department_id = ${dept}::uuid, updated_at = NOW() WHERE id = ${id}::uuid RETURNING id`))[0];
      return r ? { ok: true, id: String(r.id) } : { ok: false, error: 'That path no longer exists.' };
    }
    const r = rows(await db.execute(sql`
      INSERT INTO xl_paths (name, description, kind, audience, department_id, created_by)
      VALUES (${i.name.trim().slice(0, 200)}, ${i.description.trim().slice(0, 2000) || null}, ${i.kind}, ${i.audience}, ${dept}::uuid, ${who.id}::uuid)
      RETURNING id`))[0];
    return { ok: true, id: String(r?.id) };
  });
}

export async function setPathStatus(id: string, status: 'enabled' | 'disabled'): Promise<Write> {
  if (!isUuid(id)) return { ok: false, error: 'Unknown path.' };
  return write('changing the path', async () => { await db.execute(sql`UPDATE xl_paths SET status = ${status}, updated_at = NOW() WHERE id = ${id}::uuid`); return { ok: true }; });
}

export async function pathItems(pathId: string): Promise<Read<PathItem[]>> {
  return read('path items', async () => {
    const ex = await exclusions();
    return rows(await db.execute(sql`
      SELECT i.id AS item_id, i.path_id, i.position, i.required, i.assessment_url, r.*
        FROM xl_path_items i JOIN xl_resources r ON r.id = i.resource_id
       WHERE i.path_id = ${pathId}::uuid ORDER BY i.position ASC, r.title ASC`)).map((r) => ({
      id: String(r.item_id), pathId: String(r.path_id), position: Number(r.position) || 0, required: !!r.required,
      assessmentUrl: String(r.assessment_url || ''), resource: toResource(r, ex),
    }));
  });
}

export async function addPathItem(pathId: string, resourceId: string, required: boolean, assessmentUrl: string): Promise<Write> {
  if (!isUuid(pathId) || !isUuid(resourceId)) return { ok: false, error: 'Choose the path and the resource.' };
  const a = assessmentUrl.trim();
  // An internal assessment or assignment is a page on THIS portal, so the link must be a site path.
  if (a && !/^\/[a-z0-9/_?=&.-]*$/i.test(a)) return { ok: false, error: 'The assessment must be a page on this portal, written as a path like /aquintutor/... .' };
  return write('adding to the path', async () => {
    const pos = rows(await db.execute(sql`SELECT COALESCE(MAX(position), 0) + 1 AS n FROM xl_path_items WHERE path_id = ${pathId}::uuid`))[0];
    await db.execute(sql`
      INSERT INTO xl_path_items (path_id, resource_id, position, required, assessment_url)
      VALUES (${pathId}::uuid, ${resourceId}::uuid, ${Number(pos?.n) || 1}, ${required}, ${a || null})`);
    return { ok: true };
  });
}

export async function removePathItem(itemId: string): Promise<Write> {
  if (!isUuid(itemId)) return { ok: false, error: 'Unknown item.' };
  return write('removing from the path', async () => { await db.execute(sql`DELETE FROM xl_path_items WHERE id = ${itemId}::uuid`); return { ok: true }; });
}

export async function pathMembers(pathId: string): Promise<Read<{ userId: string; name: string; email: string }[]>> {
  return read('members', async () => rows(await db.execute(sql`
    SELECT m.user_id, u.name, u.email FROM xl_path_members m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.path_id = ${pathId}::uuid ORDER BY u.name ASC LIMIT 1000`)).map((r) => ({ userId: String(r.user_id), name: String(r.name || ''), email: String(r.email || '') })));
}

/** Add people by email (one per line). Returns who was added and which addresses have no portal account. */
export async function addMembersByEmail(pathId: string, emails: string[], who: { id: string | null }): Promise<Write<{ added: number; unknown: string[] }>> {
  if (!isUuid(pathId)) return { ok: false, error: 'Unknown path.' };
  const list = Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))).slice(0, 500);
  if (!list.length) return { ok: false, error: 'Give at least one email address, one per line.' };
  return write<{ added: number; unknown: string[] }>('adding members', async () => {
    let added = 0; const unknown: string[] = [];
    for (const e of list) {
      const u = rows(await db.execute(sql`SELECT id FROM users WHERE LOWER(email) = ${e} LIMIT 1`))[0];
      if (!u) { unknown.push(e); continue; }
      const r = rows(await db.execute(sql`
        INSERT INTO xl_path_members (path_id, user_id, added_by) VALUES (${pathId}::uuid, ${String(u.id)}::uuid, ${who.id}::uuid)
        ON CONFLICT (path_id, user_id) DO NOTHING RETURNING user_id`));
      added += r.length;
    }
    return { ok: true, added, unknown };
  });
}

export async function removeMember(pathId: string, userId: string): Promise<Write> {
  if (!isUuid(pathId) || !isUuid(userId)) return { ok: false, error: 'Unknown member.' };
  return write('removing the member', async () => { await db.execute(sql`DELETE FROM xl_path_members WHERE path_id = ${pathId}::uuid AND user_id = ${userId}::uuid`); return { ok: true }; });
}

// Learner side

async function userFacts(userId: string, role: string): Promise<{ isEmployee: boolean; departmentId: string | null; memberOf: Set<string> }> {
  let departmentId: string | null = null;
  try {
    const e = rows(await db.execute(sql`SELECT department_id FROM hr_employees WHERE user_id = ${userId}::uuid AND is_active = true LIMIT 1`))[0];
    departmentId = e?.department_id ? String(e.department_id) : null;
  } catch { /* no employee record: not in any department */ }
  const m = rows(await db.execute(sql`SELECT path_id FROM xl_path_members WHERE user_id = ${userId}::uuid`)).map((r) => String(r.path_id));
  return { isEmployee: treatedAsEmployee({ role }), departmentId, memberOf: new Set(m) };
}

export interface LearnerPath { path: Path; items: (PathItem & { progress: Progress | null })[] }

/** Everything this learner may see, with their own progress. Excluded and disabled resources never appear. */
export async function libraryFor(userId: string, role: string): Promise<Read<LearnerPath[]>> {
  if (!isUuid(userId)) return { ok: true, value: [] };
  return read('your library', async () => {
    const facts = await userFacts(userId, role);
    const paths = rows(await db.execute(sql`
      SELECT p.*, d.name AS department_name FROM xl_paths p LEFT JOIN departments d ON d.id = p.department_id::text
       WHERE p.status = 'enabled' ORDER BY p.name ASC LIMIT 200`)).filter((p) => pathVisibleTo(
      { audience: String(p.audience), department_id: p.department_id ? String(p.department_id) : null, status: String(p.status) },
      { isEmployee: facts.isEmployee, departmentId: facts.departmentId, isMember: facts.memberOf.has(String(p.id)) },
    ));
    if (!paths.length) return [];
    const ex = await exclusions();
    const progress = new Map(rows(await db.execute(sql`SELECT * FROM xl_progress WHERE user_id = ${userId}::uuid`)).map((r) => [String(r.resource_id), {
      resourceId: String(r.resource_id), state: r.state === 'completed' ? 'completed' as const : 'started' as const, evidenceUrl: String(r.evidence_url || ''),
      note: String(r.note || ''), startedAt: iso(r.started_at) || '', completedAt: iso(r.completed_at), verifiedName: String(r.verified_name || ''), verifiedAt: iso(r.verified_at),
    }]));
    const out: LearnerPath[] = [];
    for (const p of paths) {
      const items = rows(await db.execute(sql`
        SELECT i.id AS item_id, i.path_id, i.position, i.required, i.assessment_url, r.*
          FROM xl_path_items i JOIN xl_resources r ON r.id = i.resource_id
         WHERE i.path_id = ${String(p.id)}::uuid AND r.status = 'enabled' ORDER BY i.position ASC`))
        .map((r) => ({ id: String(r.item_id), pathId: String(r.path_id), position: Number(r.position) || 0, required: !!r.required, assessmentUrl: String(r.assessment_url || ''), resource: toResource(r, ex) }))
        .filter((it) => !it.resource.excludedReason)
        .map((it) => ({ ...it, progress: progress.get(it.resource.id) || null }));
      out.push({
        path: { id: String(p.id), name: String(p.name), description: String(p.description || ''), kind: String(p.kind), audience: String(p.audience), departmentId: p.department_id ? String(p.department_id) : null, departmentName: String(p.department_name || ''), status: 'enabled', memberCount: 0, itemCount: items.length },
        items,
      });
    }
    return out;
  });
}

/** May this learner record progress on this resource? Only if it is enabled, not excluded, and in a path they can see. */
async function learnerMaySee(userId: string, role: string, resourceId: string): Promise<boolean> {
  const lib = await libraryFor(userId, role);
  return lib.ok && lib.value.some((lp) => lp.items.some((it) => it.resource.id === resourceId));
}

export async function recordProgress(userId: string, role: string, resourceId: string, state: 'started' | 'completed', evidenceUrl: string, note: string): Promise<Write> {
  if (!isUuid(userId) || !isUuid(resourceId)) return { ok: false, error: 'Unknown resource.' };
  const ev = evidenceProblem(evidenceUrl);
  if (ev) return { ok: false, error: ev };
  if (!(await learnerMaySee(userId, role, resourceId))) return { ok: false, error: 'That resource is not in your library.' };
  const evidence = evidenceUrl.trim() ? normaliseUrl(evidenceUrl) : null;
  return write('saving your progress', async () => {
    await db.execute(sql`
      INSERT INTO xl_progress (user_id, resource_id, state, evidence_url, note, completed_at)
      VALUES (${userId}::uuid, ${resourceId}::uuid, ${state}, ${evidence}, ${note.trim().slice(0, 1000) || null}, ${state === 'completed' ? new Date() : null})
      ON CONFLICT (user_id, resource_id) DO UPDATE SET
        state = EXCLUDED.state,
        evidence_url = COALESCE(EXCLUDED.evidence_url, xl_progress.evidence_url),
        note = COALESCE(EXCLUDED.note, xl_progress.note),
        completed_at = CASE WHEN EXCLUDED.state = 'completed' THEN COALESCE(xl_progress.completed_at, NOW()) ELSE NULL END,
        -- A change to what the learner claims clears an earlier verification: it verified something else.
        verified_by = NULL, verified_name = NULL, verified_at = NULL,
        updated_at = NOW()`);
    return { ok: true };
  });
}

// Reviewer side and analytics

export interface CompletionRow { progressId: string; userName: string; email: string; resourceTitle: string; completedAt: string | null; evidenceUrl: string; verifiedName: string; verifiedAt: string | null }

export async function completionsAwaitingReview(limit = 100): Promise<Read<CompletionRow[]>> {
  return read('completions', async () => rows(await db.execute(sql`
    SELECT p.id, p.completed_at, p.evidence_url, p.verified_name, p.verified_at, u.name, u.email, r.title
      FROM xl_progress p JOIN xl_resources r ON r.id = p.resource_id LEFT JOIN users u ON u.id = p.user_id
     WHERE p.state = 'completed' ORDER BY (p.verified_at IS NULL) DESC, p.completed_at DESC LIMIT ${Math.min(Math.max(limit, 1), 500)}`)).map((r) => ({
    progressId: String(r.id), userName: String(r.name || ''), email: String(r.email || ''), resourceTitle: String(r.title || ''),
    completedAt: iso(r.completed_at), evidenceUrl: String(r.evidence_url || ''), verifiedName: String(r.verified_name || ''), verifiedAt: iso(r.verified_at),
  })));
}

export async function verifyCompletion(progressId: string, who: { id: string | null; name: string }): Promise<Write> {
  if (!isUuid(progressId)) return { ok: false, error: 'Unknown record.' };
  return write('verifying', async () => {
    const r = rows(await db.execute(sql`
      UPDATE xl_progress SET verified_by = ${who.id}::uuid, verified_name = ${who.name.slice(0, 200)}, verified_at = NOW(), updated_at = NOW()
       WHERE id = ${progressId}::uuid AND state = 'completed' RETURNING id`));
    return r.length ? { ok: true } : { ok: false, error: 'Only a completed resource can be verified.' };
  });
}

export interface PathAnalytics { pathId: string; name: string; audience: string; items: number; learnersStarted: number; completions: number; verified: number }

export async function pathAnalytics(): Promise<Read<PathAnalytics[]>> {
  return read('analytics', async () => rows(await db.execute(sql`
    SELECT p.id, p.name, p.audience,
           (SELECT COUNT(*)::int FROM xl_path_items i WHERE i.path_id = p.id) AS items,
           (SELECT COUNT(DISTINCT g.user_id)::int FROM xl_progress g JOIN xl_path_items i ON i.resource_id = g.resource_id WHERE i.path_id = p.id) AS learners,
           (SELECT COUNT(*)::int FROM xl_progress g JOIN xl_path_items i ON i.resource_id = g.resource_id WHERE i.path_id = p.id AND g.state = 'completed') AS completions,
           (SELECT COUNT(*)::int FROM xl_progress g JOIN xl_path_items i ON i.resource_id = g.resource_id WHERE i.path_id = p.id AND g.verified_at IS NOT NULL) AS verified
      FROM xl_paths p ORDER BY p.name ASC LIMIT 200`)).map((r) => ({
    pathId: String(r.id), name: String(r.name || ''), audience: String(r.audience || ''), items: Number(r.items) || 0,
    learnersStarted: Number(r.learners) || 0, completions: Number(r.completions) || 0, verified: Number(r.verified) || 0,
  })));
}

// src/lib/mailplatform/orgs.ts — organizations, membership, and the default tenant.
//
// TENANCY FROM DAY ONE, EVEN THOUGH THERE IS ONE TENANT TODAY. Every row in this subsystem carries
// an org_id. Retrofitting that column onto twenty tables holding millions of rows, and then finding
// every query that forgot to filter on it, is one of the most expensive migrations there is — and
// the brief names multi-tenant SaaS as an explicit destination. Adding the column now costs a few
// bytes a row; adding it later costs a weekend and a data-leak review.
//
// EduRankAI itself is org `edurankai`, the HOME organization, created on first use. Existing
// single-tenant behaviour is unchanged: callers that pass no org get that one.
//
// NOT THE SAME LIST AS /admin/mail/enterprise. That console reads `mailapi_orgs`, the developer API's
// sending products, which is a different table. An organization shown there proves nothing about
// whether the mp_ tables below exist on this database.

import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureMailPlatformSchema } from './schema';
import { mailRoleForInternalUser } from './permissions';
import type { Organization, OrganizationMember, OrgMemberRole, UUID } from './types';
import { classifyMailReadError } from './access-notice';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const causeOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

/** The slug of the organization that IS EduRankAI. Never a user-supplied value. */
export const DEFAULT_ORG_SLUG = 'edurankai';
export const DEFAULT_ORG_NAME = 'EduRankAI';

function toOrg(row: any): Organization {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    settings: row.settings || {},
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
  };
}

function iso(v: any): string {
  return v instanceof Date ? v.toISOString() : String(v ?? '');
}

// The resolved id is cached per process: it is looked up on nearly every request and it never
// changes for the lifetime of a deployment. A failed lookup is NOT cached — see the note in
// schema.ts about memoising a failure as a success.
let defaultOrgIdCache: string | null = null;

// ---------------------------------------------------------------------------
// Reads that THROW. Everything that decides access uses these, because "could not be read" and "is not
// there" lead to different answers and a function that returns null for both has already lost one.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readHomeOrg(): Promise<Organization | null> {
  const r = rows(await db.execute(sql`
    SELECT * FROM mp_organizations WHERE lower(slug) = ${DEFAULT_ORG_SLUG} AND deleted_at IS NULL LIMIT 1`));
  if (!r.length) return null;
  defaultOrgIdCache = r[0].id;
  return toOrg(r[0]);
}

async function readOrg(idOrSlug: string): Promise<Organization | null> {
  const key = idOrSlug.trim();
  const r = rows(await db.execute(
    UUID_RE.test(key)
      ? sql`SELECT * FROM mp_organizations WHERE id = ${key} AND deleted_at IS NULL LIMIT 1`
      : sql`SELECT * FROM mp_organizations WHERE lower(slug) = ${key.toLowerCase()} AND deleted_at IS NULL LIMIT 1`,
  ));
  return r.length ? toOrg(r[0]) : null;
}

/** The oldest organization there is, active ones first. A fixed order, so it is the same one each time. */
async function readOldestOrg(): Promise<Organization | null> {
  const r = rows(await db.execute(sql`
    SELECT * FROM mp_organizations WHERE deleted_at IS NULL
    ORDER BY (status = 'active') DESC, created_at ASC, id ASC LIMIT 1`));
  return r.length ? toOrg(r[0]) : null;
}

async function readMembership(orgId: UUID, userId: UUID): Promise<OrganizationMember | null> {
  const r = rows(await db.execute(sql`
    SELECT * FROM mp_organization_members
    WHERE org_id = ${orgId} AND user_id = ${userId} AND deleted_at IS NULL LIMIT 1`));
  return r.length ? toMember(r[0]) : null;
}

/** An organization this person was explicitly added to, active ones first, then the oldest membership. */
async function readOwnOrg(userId: UUID): Promise<Organization | null> {
  const r = rows(await db.execute(sql`
    SELECT o.* FROM mp_organizations o
    JOIN mp_organization_members m ON m.org_id = o.id
    WHERE m.user_id = ${userId} AND m.deleted_at IS NULL AND o.deleted_at IS NULL
    ORDER BY (o.status = 'active') DESC, m.created_at ASC, o.id ASC LIMIT 1`));
  return r.length ? toOrg(r[0]) : null;
}

/** Create the home organization. A concurrent request may win the insert, so it is read back. */
async function createHomeOrg(): Promise<Organization | null> {
  const created = rows(await db.execute(sql`
    INSERT INTO mp_organizations (slug, name, status)
    VALUES (${DEFAULT_ORG_SLUG}, ${DEFAULT_ORG_NAME}, 'active')
    ON CONFLICT DO NOTHING
    RETURNING *`));
  if (created.length) {
    defaultOrgIdCache = created[0].id;
    return toOrg(created[0]);
  }
  return readHomeOrg();
}

/**
 * Run a read, and only when the tables turn out to be missing try to create them and run it again.
 *
 * THE SCHEMA CHECK USED TO COME FIRST AND ITS ANSWER DECIDED EVERYTHING. In production it cannot
 * create anything, and ensureMailPlatformSchema() remembers "not applied" for the life of the process
 * -- including when its one probe merely timed out, or when the tables exist but the version marker is
 * an older number. Each of those refused every administrator. Asking the table itself is the question
 * that matters, and it is asked again on every request.
 */
async function withMailTables<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e: any) {
    if (classifyMailReadError(e) !== 'not_set_up') throw e;
    const schema = await ensureMailPlatformSchema();
    if (!schema.ok) throw e;
    return read();
  }
}

/**
 * The home organization, created if it does not exist.
 *
 * For machine callers that name no organization: a send, an older API key. A PERSON opening a screen
 * goes through resolveSeat(), which will use another organization rather than create this one.
 *
 * Returns null rather than throwing when the database is unreachable, so a caller can render a
 * refusal that names the real problem instead of a stack trace.
 */
export async function ensureDefaultOrg(): Promise<Organization | null> {
  try {
    return await withMailTables(async () => (await readHomeOrg()) || (await createHomeOrg()));
  } catch (e: any) {
    console.error('[mailplatform/orgs] ensureDefaultOrg failed -', causeOf(e));
    return null;
  }
}

/** The default org's id, cached. Null when the database could not answer. */
export async function defaultOrgId(): Promise<UUID | null> {
  if (defaultOrgIdCache) return defaultOrgIdCache;
  const org = await ensureDefaultOrg();
  return org?.id ?? null;
}

export async function getOrg(idOrSlug: string): Promise<Organization | null> {
  if (!idOrSlug) return null;
  try {
    return await readOrg(idOrSlug);
  } catch (e: any) {
    console.error('[mailplatform/orgs] getOrg failed -', causeOf(e));
    return null;
  }
}

export async function listOrgs(limit = 100): Promise<Organization[]> {
  try {
    const r = rows(await db.execute(sql`
      SELECT * FROM mp_organizations WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT ${Math.min(limit, 500)}`));
    return r.map(toOrg);
  } catch (e: any) {
    console.error('[mailplatform/orgs] listOrgs failed -', causeOf(e));
    return [];
  }
}

export async function createOrg(input: {
  slug: string;
  name: string;
  settings?: Record<string, unknown>;
}): Promise<{ ok: boolean; org?: Organization; error?: string }> {
  const slug = String(input.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(slug)) {
    return { ok: false, error: 'Slug must be 3-80 characters, lowercase letters, digits and hyphens, not starting or ending with a hyphen.' };
  }
  if (!String(input.name || '').trim()) return { ok: false, error: 'Name is required.' };
  try {
    const r = rows(await db.execute(sql`
      INSERT INTO mp_organizations (slug, name, settings)
      VALUES (${slug}, ${String(input.name).trim().slice(0, 200)}, ${JSON.stringify(input.settings || {})}::jsonb)
      RETURNING *`));
    return { ok: true, org: toOrg(r[0]) };
  } catch (e: any) {
    const reason = causeOf(e);
    if (/duplicate key|unique/i.test(reason)) return { ok: false, error: `An organization with the slug "${slug}" already exists.` };
    return { ok: false, error: reason };
  }
}

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

function toMember(row: any): OrganizationMember {
  return {
    id: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    role: row.role,
    invitedBy: row.invited_by ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
  };
}

/** The membership row, or null. Does NOT fall back to an internal role — see decideOrgRole(). */
export async function getMembership(orgId: UUID, userId: UUID): Promise<OrganizationMember | null> {
  if (!orgId || !userId) return null;
  try {
    return await readMembership(orgId, userId);
  } catch (e: any) {
    console.error('[mailplatform/orgs] getMembership failed -', causeOf(e));
    return null;
  }
}

/** The signed-in account, as far as this module needs to know it. */
export interface SeatUser {
  id: string;
  role?: string | null;
  isActive?: boolean;
}

/**
 * The role a person holds in one organization. PURE: every fact is passed in, so every rule is testable.
 *
 * Order matters and is deliberate:
 *   1. An explicit membership row always wins. If someone has been made an `analyst` of this
 *      tenant, an internal job title must not silently upgrade them.
 *   2. Only for the HOME organization, and only when there is no membership row at all, an
 *      internal EduRankAI role is mapped through (admin -> admin, and so on). That is what lets the
 *      existing admin console keep working on day one without an invite step. Which roles are
 *      internal is a short list in mailRoleForInternalUser(); an applicant, a partner or a teacher is
 *      not on it and maps to nothing.
 *   3. When there is NO home organization, the organization standing in for it admits a super
 *      administrator, and nobody else. Staff are not members of it just because it is the only one.
 *   4. Otherwise: no role. A user with no membership in another tenant is not a member of it, no
 *      matter what they are internally. This is the line that stops the mail platform from becoming
 *      a way for an EduRankAI employee to read a customer's mailbox.
 */
export function decideOrgRole(input: {
  user: SeatUser | null | undefined;
  /** The role on this person's membership row in this organization, if there is one. */
  membershipRole: OrgMemberRole | null;
  /** This organization is EduRankAI itself. */
  isHome: boolean;
  /** There is no home organization, and this is the one used in its place. */
  isStandIn: boolean;
}): OrgMemberRole | null {
  const { user, membershipRole, isHome, isStandIn } = input;
  if (!user?.id || user.isActive === false) return null;
  if (membershipRole) return membershipRole;
  if (isHome) return mailRoleForInternalUser(user);
  if (isStandIn && user.role === 'super_admin') return mailRoleForInternalUser(user);
  return null;
}

/** Where somebody sits in the mail platform, or which of three very different reasons they do not. */
export type Seat =
  | { state: 'ok'; org: Organization; role: OrgMemberRole }
  /** Everything was read, and this person has no role. The only state that is about the person. */
  | { state: 'no_role' }
  /** The mp_ tables are not on this database. */
  | { state: 'not_set_up'; error: string }
  /** The question was not answered. Nothing is known about this person's role. */
  | { state: 'unreadable'; error: string };

/**
 * Which organization is this person acting for, and as what?
 *
 * `requested` is an id or slug the caller asked for. It only ever selects: the role is decided the
 * same way, so asking for an organization you do not belong to gets `no_role`.
 *
 * With nothing requested, in order: the home organization; for a super administrator with no home
 * organization, the oldest one that exists; for anybody else, one they were added to. The home
 * organization is created only when the table holds no organization at all.
 *
 * FAILS CLOSED. A membership row that could not be read refuses, because it might have said `analyst`
 * to somebody whose job title would otherwise make them an administrator.
 */
export async function resolveSeat(user: SeatUser | null | undefined, requested?: string | null): Promise<Seat> {
  if (!user?.id || user.isActive === false) return { state: 'no_role' };
  try {
    return await withMailTables(() => findSeat(user, (requested || '').trim()));
  } catch (e: any) {
    const error = causeOf(e);
    console.error('[mailplatform/orgs] resolveSeat failed -', error);
    return { state: classifyMailReadError(e), error };
  }
}

async function findSeat(user: SeatUser, requested: string): Promise<Seat> {
  const seatIn = async (org: Organization, isHome: boolean, isStandIn: boolean): Promise<Seat> => {
    const membership = await readMembership(org.id, user.id);
    const role = decideOrgRole({ user, membershipRole: membership?.role ?? null, isHome, isStandIn });
    return role ? { state: 'ok', org, role } : { state: 'no_role' };
  };

  const home = await readHomeOrg();

  if (requested) {
    const target = await readOrg(requested);
    if (!target) return { state: 'no_role' };
    const standIn = !home && user.role === 'super_admin' ? await readOldestOrg() : null;
    return seatIn(target, home?.id === target.id, standIn?.id === target.id);
  }

  if (home) {
    const seat = await seatIn(home, true, false);
    if (seat.state === 'ok') return seat;
  }

  const oldest = home || (await readOldestOrg());
  if (!oldest) {
    // An empty table. Somebody with no internal role must not be the one who creates the organization.
    if (!decideOrgRole({ user, membershipRole: null, isHome: true, isStandIn: false })) return { state: 'no_role' };
    const created = await createHomeOrg();
    if (!created) throw new Error('The home organization could not be created.');
    return seatIn(created, true, false);
  }
  if (!home && user.role === 'super_admin') return seatIn(oldest, false, true);

  const own = await readOwnOrg(user.id);
  return own ? seatIn(own, false, false) : { state: 'no_role' };
}

/** The role this user holds in this organization, or null. See resolveSeat() for why it was refused. */
export async function resolveOrgRole(orgId: UUID, user: SeatUser | null | undefined): Promise<OrgMemberRole | null> {
  if (!orgId) return null;
  const seat = await resolveSeat(user, orgId);
  return seat.state === 'ok' ? seat.role : null;
}

export async function addMember(input: {
  orgId: UUID;
  userId: UUID;
  role: OrgMemberRole;
  invitedBy?: UUID | null;
}): Promise<{ ok: boolean; member?: OrganizationMember; error?: string }> {
  try {
    const r = rows(await db.execute(sql`
      INSERT INTO mp_organization_members (org_id, user_id, role, invited_by)
      VALUES (${input.orgId}, ${input.userId}, ${input.role}, ${input.invitedBy || null})
      ON CONFLICT DO NOTHING
      RETURNING *`));
    if (r.length) return { ok: true, member: toMember(r[0]) };
    // Already a member (possibly soft-deleted): restore rather than refuse, and set the new role.
    const restored = rows(await db.execute(sql`
      UPDATE mp_organization_members
      SET role = ${input.role}, deleted_at = NULL
      WHERE org_id = ${input.orgId} AND user_id = ${input.userId}
      RETURNING *`));
    return restored.length
      ? { ok: true, member: toMember(restored[0]) }
      : { ok: false, error: 'Could not add the member and could not find an existing row to restore.' };
  } catch (e: any) {
    return { ok: false, error: causeOf(e) };
  }
}

/**
 * Remove a member. Answers whether THIS call removed them.
 *
 * `deleted_at IS NULL` is in the WHERE for a reason: without it, removing an already-removed member
 * returns "done" and an admin screen reports success for an action that changed nothing. That exact
 * pattern is written up in src/lib/api-keys.ts on this repository's key-revocation path.
 */
export async function removeMember(orgId: UUID, userId: UUID): Promise<{ ok: boolean; removed: boolean; error?: string }> {
  try {
    // The last owner cannot be removed. An organization with no owner has no one who can add one,
    // which requires a database fix to undo.
    const owners = rows(await db.execute(sql`
      SELECT user_id FROM mp_organization_members
      WHERE org_id = ${orgId} AND role = 'owner' AND deleted_at IS NULL`));
    if (owners.length === 1 && owners[0].user_id === userId) {
      return { ok: false, removed: false, error: 'This is the last owner of the organization. Make someone else an owner first.' };
    }
    const r = rows(await db.execute(sql`
      UPDATE mp_organization_members SET deleted_at = NOW()
      WHERE org_id = ${orgId} AND user_id = ${userId} AND deleted_at IS NULL
      RETURNING id`));
    return { ok: true, removed: r.length > 0 };
  } catch (e: any) {
    return { ok: false, removed: false, error: causeOf(e) };
  }
}

export async function listMembers(orgId: UUID, limit = 200): Promise<(OrganizationMember & { email?: string; name?: string })[]> {
  try {
    const r = rows(await db.execute(sql`
      SELECT m.*, u.email, u.name AS name
      FROM mp_organization_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ${orgId} AND m.deleted_at IS NULL
      ORDER BY m.created_at ASC
      LIMIT ${Math.min(limit, 1000)}`));
    return r.map((row) => ({ ...toMember(row), email: row.email, name: row.name }));
  } catch (e: any) {
    console.error('[mailplatform/orgs] listMembers failed -', causeOf(e));
    return [];
  }
}

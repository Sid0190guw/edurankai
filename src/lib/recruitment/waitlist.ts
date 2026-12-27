// src/lib/recruitment/waitlist.ts — THE WAITLIST OF A VACANCY WHOSE EVERY SEAT IS HELD.
//
// From the recruitment specification: when every seat is held by a joiner or a live offer, the next
// candidate is offered a place on the waitlist instead of an offer. A seat comes back when an offer
// expires, is withdrawn or is declined, or when somebody leaves early.
//
// ONE TABLE, recruit_waitlist. An entry is one application waiting for one role, in the order it was
// added. It is closed, never deleted or edited: `offered` when an offer letter is issued to that
// application, `removed` by a person with a reason. The history is the table.
//
// WHO: an entry is added or closed from the offer page (offers.edit, both doors: the admin console
// and the HR desk), and closed from the vacancy desk (roles.edit). The caller asks the permission;
// this module refuses without a signed-in actor and reads no authorization engine itself. The one
// entry made without a person is the place Apply gives an application when every seat is held on an
// exact count (src/lib/recruitment/apply-waitlist.ts, behind the site switch recruitmentPublicSeats):
// no actor is recorded, because nobody on the staff acted, and `source` says 'apply'. Staff entries
// say 'staff'. Closing one still needs a signed-in person.
//
// THE ORDER IS SHOWN, NOT ENFORCED. Who is offered a seat that comes back is a person's decision; the
// desk shows who has waited longest, and nothing skips or offers anybody automatically.
//
// NO CANDIDATE IS NAMED HERE. An entry holds the application id; the screens link to it. The reader
// joins the application for its status only, so a place whose application has since been rejected,
// withdrawn or hired is shown as closed rather than counted in the order. For the HR desk it can also
// say whether an entry is the viewer's own; that comparison runs in the database and returns a yes or
// no, so no address leaves it.
//
// THE TABLE IS NOT CREATED ON A REQUEST in production. Create module tables on /admin/setup creates
// it (recruitment-waitlist), as does db/recruitment-waitlist-schema.sql. Every reader reports
// `tableMissing`, so a screen says "not set up" rather than "nobody is waiting".
//
// TWO SHAPES. The table made for C2a has added_by_user_id NOT NULL and no `source`. The same button
// and the same file bring it to the shape Apply needs (C2b-3): the actor may be empty, and `source`
// is added with 'staff' for every place already there. CREATE TABLE IF NOT EXISTS alone would leave
// the old shape as it is, so the two changes are made by ALTER, which does nothing on a table that
// already has them. Until they are made, readers work as before (`source` is read through the row, so
// its absence reads as 'staff') and Apply adds no place (addApplyPlace reports `oldShape`).
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureOnce } from '@/lib/ensure-once';
import type { Actor, StoreRead } from './store';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const codeOf = (e: any): string => String(e?.cause?.code || e?.code || '');
/**
 * The table does not exist (42P01). The code decides when there is one: a write naming a column the
 * table lacks fails with 42703 and the words 'column "source" of relation "recruit_waitlist" does not
 * exist', which contain the words of a missing table. Without a code, only a message that starts with
 * them counts.
 */
const missingTable = (e: any): boolean => {
  const code = codeOf(e);
  return code ? code === '42P01' : /^relation "[^"]+" does not exist/i.test(reasonOf(e));
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NOT_SET_UP = 'The waitlist is not set up on this database yet. Press Create module tables on /admin/setup, then try again.';
export const OLD_SHAPE = 'The waitlist table has its first shape, which needs a person for every place. Press Create module tables on /admin/setup, which adds what Apply needs.';

export function ensureWaitlistSchema(): Promise<void> {
  return ensureOnce('recruitment_waitlist_v2', async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS recruit_waitlist (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role_id UUID NOT NULL,
      application_id UUID NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'waiting',
      note TEXT,
      added_by_user_id UUID,
      added_by_name VARCHAR(200),
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ,
      closed_by_user_id UUID,
      closed_by_name VARCHAR(200),
      close_reason TEXT,
      source VARCHAR(12) NOT NULL DEFAULT 'staff'
    )`);
    // The C2a shape, brought up to this one. Neither statement changes a table that already has it.
    await db.execute(sql`ALTER TABLE recruit_waitlist ALTER COLUMN added_by_user_id DROP NOT NULL`);
    await db.execute(sql`ALTER TABLE recruit_waitlist ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'staff'`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS recruit_waitlist_waiting_uq
      ON recruit_waitlist (role_id, application_id) WHERE status = 'waiting'`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS recruit_waitlist_role_idx
      ON recruit_waitlist (role_id, status, added_at)`);
  });
}

/** Who made a place: a person on the staff, or Apply when every seat was held. */
export type WaitlistSource = 'staff' | 'apply';
/** What the desks show as "added by" for a place Apply made. Stored in added_by_name as well. */
export const APPLY_ADDED_BY = 'Apply (every seat was held)';

export type WaitlistStatus = 'waiting' | 'offered' | 'removed';

/** Application statuses that end it: a place for one of these is no longer waiting for anything. */
export const CLOSED_APPLICATION_STATUSES: readonly string[] = Object.freeze(['rejected', 'withdrawn', 'hired']);

/** Is this application still open, so a place on a waitlist means something? */
export function applicationIsOpen(status: unknown): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  return !!s && !CLOSED_APPLICATION_STATUSES.includes(s);
}

export interface WaitlistEntry {
  id: string;
  roleId: string;
  applicationId: string;
  status: WaitlistStatus;
  note: string;
  addedBy: string;
  /** 'apply' for a place Apply made, 'staff' otherwise (and for every place on a table without the column). */
  source: WaitlistSource;
  /** Full UTC time to the microsecond: the order of the list. */
  addedAt: string;
  /** The calendar day it was added, in Asia/Kolkata, for display. */
  addedOn: string;
  closedAt: string | null;
  closedOn: string | null;
  closedBy: string | null;
  closeReason: string | null;
  /** applications.status now, or null when the application no longer exists. */
  applicationStatus: string | null;
  /** The application still exists and is open: only these are counted in the order. */
  active: boolean;
  /** Read only when the reader was given a viewer: the application or its letter is the viewer's own. */
  viewerOwns: boolean;
}

const yes = (v: unknown) => v === true || v === 't' || v === 'true';

function entryFromRow(x: any): WaitlistEntry {
  const st = String(x.status || '');
  const appStatus = x.application_status == null ? null : String(x.application_status);
  const found = yes(x.application_found);
  const source: WaitlistSource = String(x.source || '').trim().toLowerCase() === 'apply' ? 'apply' : 'staff';
  return {
    id: String(x.id), roleId: String(x.role_id), applicationId: String(x.application_id),
    status: (st === 'offered' || st === 'removed' ? st : 'waiting') as WaitlistStatus,
    note: String(x.note || ''),
    // A place Apply made names no person: nobody on the staff added it, and the candidate is never
    // named on these screens.
    addedBy: source === 'apply' ? APPLY_ADDED_BY : String(x.added_by_name || 'Unnamed account'),
    source,
    addedAt: String(x.added_at_iso || ''),
    addedOn: String(x.added_on || String(x.added_at_iso || '').slice(0, 10)),
    closedAt: x.closed_at_iso == null ? null : String(x.closed_at_iso),
    closedOn: x.closed_on == null ? (x.closed_at_iso == null ? null : String(x.closed_at_iso).slice(0, 10)) : String(x.closed_on),
    closedBy: x.closed_by_name == null ? null : String(x.closed_by_name),
    closeReason: x.close_reason == null ? null : String(x.close_reason),
    applicationStatus: found ? appStatus : null,
    active: found && applicationIsOpen(appStatus),
    viewerOwns: yes(x.viewer_owns),
  };
}

/** Who is looking, for the HR desk's own-application rule. Unknown viewers count as the owner. */
export interface WaitlistViewer { id?: string | null; email?: string | null }

const SELECT_COLUMNS = (viewer: WaitlistViewer | null) => {
  const vid = viewer && UUID.test(String(viewer.id || '')) ? String(viewer.id) : null;
  const vem = viewer ? String(viewer.email || '').trim().toLowerCase() : '';
  // The comparison stays in the database: the reader returns whether the entry is the viewer's own,
  // never an address. Both sides are trimmed and in lower case, as the desk's own-application rule
  // compares them (src/lib/hr/offer-desk-rule.ts).
  const owns = !viewer ? sql`FALSE`
    : !vid && !vem ? sql`TRUE`
    : sql`(COALESCE(a.applicant_user_id = ${vid}::uuid, FALSE)
            OR (${vem}::text <> '' AND lower(btrim(a.email)) = ${vem}::text)
            OR EXISTS (SELECT 1 FROM offer_letters ol
                        WHERE ol.application_id = w.application_id
                          AND (COALESCE(ol.created_user_id = ${vid}::uuid, FALSE)
                               OR (${vem}::text <> '' AND lower(btrim(ol.candidate_email)) = ${vem}::text))))`;
  // `source` through the row: on the first shape of the table the column does not exist, and naming it
  // would fail every read of the waitlist.
  return sql`
  w.id::text AS id, w.role_id::text AS role_id, w.application_id::text AS application_id, w.status, w.note, w.added_by_name,
  to_jsonb(w)->>'source' AS source,
  to_char(w.added_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS added_at_iso,
  to_char(w.added_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS added_on,
  to_char(w.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS closed_at_iso,
  to_char(w.closed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS closed_on,
  w.closed_by_name, w.close_reason,
  a.status::text AS application_status, (a.id IS NOT NULL) AS application_found,
  ${owns} AS viewer_owns`;
};

/** At most this many waiting entries are read; a longer list says it was cut. */
export const WAITING_CAP = 500;
/** The closed places shown: the newest, with the total beside them. */
export const CLOSED_SHOWN = 20;

export type WaitlistRead = StoreRead<WaitlistEntry> & {
  /** Every closed place of the role, of which the newest CLOSED_SHOWN are in `rows`. */
  closedTotal: number;
  /** More than WAITING_CAP are waiting; the first WAITING_CAP are in `rows`. */
  truncated: boolean;
};

/**
 * One role's waitlist: EVERY entry still waiting, oldest first, then the newest closed places. Two
 * statements, one after the other, so a role with a long history never pushes the people still
 * waiting out of the read.
 */
export async function readWaitlist(roleId: string, opts: { viewer?: WaitlistViewer | null } = {}): Promise<WaitlistRead> {
  const empty = { readable: true, tableMissing: false, rows: [], reason: null, closedTotal: 0, truncated: false };
  if (!UUID.test(String(roleId || ''))) return empty;
  const viewer = opts.viewer === undefined ? null : opts.viewer;
  try {
    const waiting = rowsOf(await db.execute(sql`
      SELECT ${SELECT_COLUMNS(viewer)}
        FROM recruit_waitlist w
        LEFT JOIN applications a ON a.id = w.application_id
       WHERE w.role_id = ${roleId}::uuid AND w.status = 'waiting'
       ORDER BY w.added_at, w.id
       LIMIT ${WAITING_CAP + 1}`));
    const closed = rowsOf(await db.execute(sql`
      SELECT ${SELECT_COLUMNS(viewer)}, (COUNT(*) OVER ())::int AS closed_total
        FROM recruit_waitlist w
        LEFT JOIN applications a ON a.id = w.application_id
       WHERE w.role_id = ${roleId}::uuid AND w.status <> 'waiting'
       ORDER BY w.closed_at DESC NULLS LAST, w.id DESC
       LIMIT ${CLOSED_SHOWN}`));
    const truncated = waiting.length > WAITING_CAP;
    return {
      readable: true, tableMissing: false, reason: null, truncated,
      rows: [...waiting.slice(0, WAITING_CAP), ...closed].map(entryFromRow),
      closedTotal: closed.length ? Number(closed[0].closed_total) || closed.length : 0,
    };
  } catch (e: any) {
    console.error('[recruitment/waitlist] read', reasonOf(e));
    return { readable: false, tableMissing: missingTable(e), rows: [], reason: reasonOf(e), closedTotal: 0, truncated: false };
  }
}

/**
 * Has this application a place still waiting on this role? One statement that returns a yes or no:
 * 'waiting' or 'none', 'missing' without the table, 'unknown' when it could not be read.
 */
export async function waitingPlace(roleId: string, applicationId: string): Promise<'waiting' | 'none' | 'missing' | 'unknown'> {
  if (!UUID.test(String(roleId || '')) || !UUID.test(String(applicationId || ''))) return 'unknown';
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT 1 AS waiting FROM recruit_waitlist
       WHERE role_id = ${roleId}::uuid AND application_id = ${applicationId}::uuid AND status = 'waiting'
       LIMIT 1`));
    return r.length ? 'waiting' : 'none';
  } catch (e: any) {
    console.error('[recruitment/waitlist] place', reasonOf(e));
    return missingTable(e) ? 'missing' : 'unknown';
  }
}

/**
 * Has this application a place still waiting on this role that APPLY made? The same answers as
 * waitingPlace(). A place a person added from the offer page is not one: the confirmation page tells a
 * candidate only about the place Apply gave them when they applied. `source` is read through the row,
 * so on the first shape of the table, which has no such column, no place was made by Apply ('none').
 */
export async function waitingApplyPlace(roleId: string, applicationId: string): Promise<'waiting' | 'none' | 'missing' | 'unknown'> {
  if (!UUID.test(String(roleId || '')) || !UUID.test(String(applicationId || ''))) return 'unknown';
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT 1 AS waiting FROM recruit_waitlist w
       WHERE w.role_id = ${roleId}::uuid AND w.application_id = ${applicationId}::uuid AND w.status = 'waiting'
         AND to_jsonb(w)->>'source' = 'apply'
       LIMIT 1`));
    return r.length ? 'waiting' : 'none';
  } catch (e: any) {
    console.error('[recruitment/waitlist] apply place', reasonOf(e));
    return missingTable(e) ? 'missing' : 'unknown';
  }
}

/** Whether the table can take a place from Apply. */
export type WaitlistShape = 'second' | 'first' | 'missing' | 'unknown';

/**
 * The shape of the waitlist table, read from the catalogue, so the statement names no column the table
 * may lack: 'second' when it has `source` and an actor that may be empty (Apply can write a place),
 * 'first' when it is the C2a table (Apply cannot, until Create module tables has brought it up to date),
 * 'missing' without the table, 'unknown' when it could not be read. Never throws. The careers job page
 * asks it before promising a place, and the seats page before saying Apply adds one.
 */
export async function waitlistShape(): Promise<WaitlistShape> {
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT to_regclass('public.recruit_waitlist') IS NOT NULL AS present,
             EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'recruit_waitlist' AND column_name = 'source') AS has_source,
             EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'recruit_waitlist' AND column_name = 'added_by_user_id'
                        AND is_nullable = 'YES') AS actor_may_be_empty`));
    const x = r[0];
    if (!x) return 'unknown';
    if (!yes(x.present)) return 'missing';
    return yes(x.has_source) && yes(x.actor_may_be_empty) ? 'second' : 'first';
  } catch (e: any) {
    console.error('[recruitment/waitlist] shape', reasonOf(e));
    return 'unknown';
  }
}

const byOrder =(a: WaitlistEntry, b: WaitlistEntry) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id);

export interface WaitlistPosition {
  /** 1 for whoever has waited longest, counting only open applications. Null when not counted. */
  position: number | null;
  /** How many open applications are waiting. */
  waiting: number;
  /** This application's waiting entry, counted or not. */
  entry: WaitlistEntry | null;
}

/** Where one application stands on its role's waitlist. Pure. */
export function positionOf(rows: WaitlistEntry[], applicationId: string): WaitlistPosition {
  const waitingAll = rows.filter((e) => e.status === 'waiting').sort(byOrder);
  const counted = waitingAll.filter((e) => e.active);
  const entry = waitingAll.find((e) => e.applicationId === applicationId) || null;
  const i = counted.findIndex((e) => e.applicationId === applicationId);
  return { position: i < 0 ? null : i + 1, waiting: counted.length, entry };
}

/** Problems with an entry before it is written, as sentences. Pure. */
export function addProblems(input: { roleId: string; applicationId: string; actor: Actor | null; note: string }): string[] {
  const out: string[] = [];
  if (!UUID.test(String(input.roleId || ''))) out.push('This application is not for a listed role, so there is no waitlist to join.');
  if (!UUID.test(String(input.applicationId || ''))) out.push('No application was named.');
  if (!input.actor || !UUID.test(String(input.actor.userId || ''))) out.push('Adding to the waitlist needs a signed-in person.');
  if (String(input.note || '').length > 1000) out.push('Keep the note under 1,000 characters.');
  return out;
}

export type WaitlistWrite = { ok: true; already?: boolean; id?: string } | { ok: false; error: string; tableMissing?: boolean };

/** Put an application on its role's waitlist. Adding one that is already waiting changes nothing. */
export async function addToWaitlist(input: { roleId: string; applicationId: string; note: string; actor: Actor }): Promise<WaitlistWrite> {
  const problems = addProblems(input);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  try {
    const r = rowsOf(await db.execute(sql`
      INSERT INTO recruit_waitlist (role_id, application_id, note, added_by_user_id, added_by_name)
      VALUES (${input.roleId}::uuid, ${input.applicationId}::uuid, ${String(input.note || '').trim() || null},
              ${input.actor.userId}::uuid, ${input.actor.name || null})
      ON CONFLICT (role_id, application_id) WHERE status = 'waiting' DO NOTHING
      RETURNING id::text AS id`));
    return r.length ? { ok: true, id: String(r[0].id) } : { ok: true, already: true };
  } catch (e: any) {
    console.error('[recruitment/waitlist] add', reasonOf(e));
    return missingTable(e) ? { ok: false, tableMissing: true, error: NOT_SET_UP } : { ok: false, error: 'The waitlist entry was not saved: ' + reasonOf(e).slice(0, 200) };
  }
}

/**
 * The place Apply gives an application when every seat of its role is held (apply-waitlist.ts decides
 * that; this only writes). No actor, because nobody on the staff acted, and source 'apply'. A place
 * already waiting for the same application changes nothing (`already`).
 *
 * On the table's first shape the statement fails, because `source` does not exist or the actor may not
 * be empty: that is `oldShape`, and no place is written. Only a statement that returned the new row's
 * id has written one; the caller tells the candidate only then.
 */
export async function addApplyPlace(input: { roleId: string; applicationId: string }): Promise<WaitlistWrite & { oldShape?: boolean }> {
  if (!UUID.test(String(input.roleId || '')) || !UUID.test(String(input.applicationId || ''))) {
    return { ok: false, error: 'No role or no application was named, so no place was written.' };
  }
  try {
    const r = rowsOf(await db.execute(sql`
      INSERT INTO recruit_waitlist (role_id, application_id, note, added_by_user_id, added_by_name, source)
      VALUES (${input.roleId}::uuid, ${input.applicationId}::uuid, NULL, NULL, ${APPLY_ADDED_BY}, 'apply')
      ON CONFLICT (role_id, application_id) WHERE status = 'waiting' DO NOTHING
      RETURNING id::text AS id`));
    return r.length ? { ok: true, id: String(r[0].id) } : { ok: true, already: true };
  } catch (e: any) {
    console.error('[recruitment/waitlist] apply place', reasonOf(e));
    // 42703: no `source` column. 23502: the actor may not be empty. Both are the first shape.
    if (codeOf(e) === '42703' || codeOf(e) === '23502') return { ok: false, oldShape: true, error: OLD_SHAPE };
    if (missingTable(e)) return { ok: false, tableMissing: true, error: NOT_SET_UP };
    return { ok: false, error: 'The waitlist place was not saved: ' + reasonOf(e).slice(0, 200) };
  }
}

/**
 * Close the waiting entry of one application: `removed` by a person with a reason, or `offered` when
 * an offer letter has been issued to it. Matches only an entry still waiting, so a stale page cannot
 * close one twice. `entryId` names the place a page showed: with it, only that place is closed, so a
 * page opened before the candidate was taken off and put back cannot close the newer place.
 */
export async function closeWaitlistEntry(input: {
  roleId: string; applicationId: string; status: 'offered' | 'removed'; reason: string; actor: Actor; entryId?: string | null;
}): Promise<WaitlistWrite & { closed?: number }> {
  if (!UUID.test(String(input.roleId || '')) || !UUID.test(String(input.applicationId || ''))) return { ok: false, error: 'No waitlist entry was named.' };
  const entryId = String(input.entryId || '').trim();
  if (entryId && !UUID.test(entryId)) return { ok: false, error: 'No waitlist entry was named.' };
  if (!UUID.test(String(input.actor?.userId || ''))) return { ok: false, error: 'Closing a waitlist entry needs a signed-in person.' };
  const reason = String(input.reason || '').trim();
  if (input.status === 'removed' && reason.length < 5) return { ok: false, error: 'Give the reason for taking them off the waitlist, in a sentence. It is kept with your name.' };
  try {
    const which = entryId
      ? sql`id = ${entryId}::uuid AND role_id = ${input.roleId}::uuid AND application_id = ${input.applicationId}::uuid`
      : sql`role_id = ${input.roleId}::uuid AND application_id = ${input.applicationId}::uuid`;
    const r = rowsOf(await db.execute(sql`
      UPDATE recruit_waitlist
         SET status = ${input.status}, closed_at = NOW(), closed_by_user_id = ${input.actor.userId}::uuid,
             closed_by_name = ${input.actor.name || null}, close_reason = ${reason.slice(0, 1000) || null}
       WHERE ${which} AND status = 'waiting'
      RETURNING id::text AS id`));
    return { ok: true, closed: r.length };
  } catch (e: any) {
    console.error('[recruitment/waitlist] close', reasonOf(e));
    return missingTable(e) ? { ok: false, tableMissing: true, error: NOT_SET_UP } : { ok: false, error: 'The waitlist entry was not closed: ' + reasonOf(e).slice(0, 200) };
  }
}

const APPLICATION_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['rejected', 'closed'], ['withdrawn', 'withdrawn'], ['hired', 'hired'],
];
const applicationWord = (s: string | null) => (APPLICATION_WORDS.find((p) => p[0] === s) || [s, String(s || '')])[1];

/**
 * One waitlist as a vacancy desk draws it. Pure.
 *
 * `waiting` is the order, counting only open applications. `stale` are places still marked waiting
 * whose application has since closed or gone: shown apart, so a person takes them off, never counted.
 * `visible` decides which entries this desk may show at all (the HR desk shows only what it handles);
 * the rest are counted in `hiddenWaiting` and never described. A desk that shows only some places
 * shows no numbers in the order either (`position` is null): a number counts the places it does not
 * show, and "who has waited longest" is a claim about the whole list.
 */
export function waitlistView(rows: WaitlistEntry[], opts: {
  seatsFree: number | null;
  /** The vacancy is open: a seat that is free can be offered. */
  open: boolean;
  closedTotal?: number;
  truncated?: boolean;
  visible?: (e: WaitlistEntry) => boolean;
}) {
  const visible = opts.visible || (() => true);
  const everyEntryVisible = !opts.visible;
  const waitingAll = rows.filter((e) => e.status === 'waiting').sort(byOrder);
  const counted = waitingAll.filter((e) => e.active);
  const closedAll = rows.filter((e) => e.status !== 'waiting').sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')));
  const line = (e: WaitlistEntry) => ({
    id: e.id,
    applicationId: e.applicationId,
    ref: e.applicationId.slice(0, 8).toUpperCase(),
    since: e.addedOn,
    by: e.addedBy,
    note: e.note,
  });
  const waiting = counted.map((e, i) => ({ e, position: i + 1 })).filter((x) => visible(x.e))
    .map((x) => ({ ...line(x.e), position: everyEntryVisible ? x.position as number | null : null }));
  const stale = waitingAll.filter((e) => !e.active && visible(e)).map((e) => ({
    ...line(e),
    why: e.applicationStatus == null ? 'The application no longer exists.' : 'The application is ' + applicationWord(e.applicationStatus) + '.',
  }));
  const closed = closedAll.filter(visible).slice(0, CLOSED_SHOWN).map((e) => ({
    ...line(e),
    what: e.status === 'offered' ? 'Offered a seat' : 'Taken off the waitlist',
    when: String(e.closedOn || ''),
    closedBy: e.closedBy || 'Unnamed account',
    reason: e.closeReason || '',
  }));
  // Places still counted in the order that this desk does not show. A stale place is not waiting for
  // anything, so it is not one of them.
  const hiddenWaiting = counted.filter((e) => !visible(e)).length;
  // The role's closed places were read newest first, at most CLOSED_SHOWN of them. A desk that shows
  // only some of them says when the read stopped short of the whole history.
  const roleClosed = Math.max(opts.closedTotal ?? closedAll.length, closedAll.length);
  const closedLabel = everyEntryVisible
    ? (roleClosed > closed.length ? roleClosed + ', the newest ' + closed.length + ' shown' : String(closed.length))
    : (roleClosed > closedAll.length ? closed.length + ', from the newest ' + closedAll.length + ' of this role' : String(closed.length));
  const free = opts.seatsFree || 0;
  const freeLead = free === 1 ? 'A seat is free and ' : free + ' seats are free and ';
  return {
    waiting,
    stale,
    closed,
    hasWaiting: waiting.length > 0,
    hasStale: stale.length > 0,
    hasClosed: closed.length > 0,
    hiddenWaiting,
    closedLabel,
    truncatedNote: opts.truncated ? 'More than ' + WAITING_CAP + ' are waiting; the first ' + WAITING_CAP + ' are shown.' : '',
    seatBackNote: opts.open && counted.length > 0 && free > 0
      ? (everyEntryVisible
        ? freeLead + counted.length + ' waiting. A person decides who is offered it; the list shows who has waited longest.'
        : freeLead + counted.length + ' waiting in all. A person decides who is offered it; this list shows only the places this desk handles, in the order they were added.')
      : '',
  };
}

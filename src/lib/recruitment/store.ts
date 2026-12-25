// src/lib/recruitment/store.ts — WHAT A PERSON RECORDED ABOUT A VACANCY: CONFIRMATIONS AND EVENTS.
//
// Two tables, both written only from the recruitment desk (/admin/recruitment/seats/[id]) and the
// role editor's status control (/admin/roles/[id]), both by an account holding roles.edit:
//
//   recruit_confirmations   Somebody accountable confirmed that the work exists, that a supervisor is
//                           assigned, that the budget is approved, that the terms comply, or (for an
//                           unpaid internship) why an unpaid placement is lawful here. Each carries the
//                           person, the moment and a note of what they relied on. A confirmation is
//                           revoked, never deleted or edited, so the history is the table.
//   recruit_vacancy_events  Every change to a vacancy: published, paused, resumed, resized, closed,
//                           reopened, held, released, a new cohort, and each confirmation recorded or
//                           revoked. Who, when, from what to what, and the reason. Append-only.
//
// THE PUBLICATION GATE READS THE CONFIRMATIONS (src/lib/recruitment/internship-terms.ts). Whether a
// publish is REFUSED without them is a site switch, recruitmentPublicationGate, off until the owner
// turns it on; until then the blockers are shown beside the Publish button and nothing is refused.
//
// THE TABLES ARE NOT CREATED ON A REQUEST in production. db/recruitment-schema.sql creates them, and
// so does Create module tables on /admin/setup. Every reader reports `tableMissing` when they are
// absent, so a screen says "not set up" rather than "nobody has confirmed anything".
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureOnce } from '@/lib/ensure-once';
import type { Confirmation } from './internship-terms';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const missingTable = (e: any): boolean => String(e?.cause?.code || e?.code || '') === '42P01' || /relation "[^"]+" does not exist/i.test(reasonOf(e));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ensureRecruitmentSchema(): Promise<void> {
  return ensureOnce('recruitment_store_v1', async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS recruit_confirmations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role_id UUID NOT NULL,
      kind VARCHAR(20) NOT NULL,
      note TEXT NOT NULL,
      confirmed_by_user_id UUID NOT NULL,
      confirmed_by_name VARCHAR(200),
      confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ,
      revoked_by_user_id UUID,
      revoked_by_name VARCHAR(200),
      revoke_reason TEXT
    )`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS recruit_confirmations_role_idx
      ON recruit_confirmations (role_id, kind, confirmed_at DESC)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS recruit_vacancy_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role_id UUID NOT NULL,
      kind VARCHAR(30) NOT NULL,
      reason TEXT,
      actor_user_id UUID,
      actor_name VARCHAR(200),
      from_status VARCHAR(20),
      to_status VARCHAR(20),
      headcount_from INT,
      headcount_to INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS recruit_vacancy_events_role_idx
      ON recruit_vacancy_events (role_id, created_at DESC)`);
  });
}

// ── confirmations ────────────────────────────────────────────────────────────────────────────────

export type ConfirmationKind = 'work' | 'supervision' | 'budget' | 'compliance' | 'lawful-basis';

export const CONFIRMATION_KINDS: readonly { kind: ConfirmationKind; label: string; asks: string }[] = Object.freeze([
  { kind: 'work', label: 'The work exists', asks: 'What the work is, who it is for, and why it needs these seats now.' },
  { kind: 'supervision', label: 'A supervisor is assigned', asks: 'Who supervises, and that they have the time to.' },
  { kind: 'budget', label: 'The budget is approved', asks: 'What these seats cost and who approved it.' },
  { kind: 'compliance', label: 'The terms comply', asks: 'That the duration, hours, pay status and promises in the listing were checked, and against what.' },
  { kind: 'lawful-basis', label: 'Unpaid placement is lawful here', asks: 'Why an unpaid placement is lawful for this role and how it is classified. Only an unpaid internship needs this.' },
]);
const KINDS = new Set(CONFIRMATION_KINDS.map((k) => k.kind));
export const isConfirmationKind = (k: unknown): k is ConfirmationKind => KINDS.has(k as ConfirmationKind);

export interface StoredConfirmation {
  id: string;
  roleId: string;
  kind: ConfirmationKind;
  note: string;
  byUserId: string;
  byName: string | null;
  at: string;
}

export interface StoreRead<T> { readable: boolean; tableMissing: boolean; rows: T[]; reason: string | null }

function confirmationFromRow(x: any): StoredConfirmation {
  return {
    id: String(x.id), roleId: String(x.role_id), kind: String(x.kind) as ConfirmationKind, note: String(x.note || ''),
    byUserId: String(x.confirmed_by_user_id), byName: x.confirmed_by_name == null ? null : String(x.confirmed_by_name),
    at: String(x.confirmed_at_iso || ''),
  };
}

/** The confirmations in force (not revoked), for one role or for every role. */
export async function readConfirmations(roleId?: string): Promise<StoreRead<StoredConfirmation>> {
  if (roleId != null && !UUID.test(roleId)) return { readable: true, tableMissing: false, rows: [], reason: null };
  try {
    const r = await db.execute(sql`
      SELECT id::text AS id, role_id::text AS role_id, kind, note, confirmed_by_user_id::text AS confirmed_by_user_id,
             confirmed_by_name, to_char(confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS confirmed_at_iso
        FROM recruit_confirmations
       WHERE revoked_at IS NULL ${roleId != null ? sql`AND role_id = ${roleId}::uuid` : sql``}
       ORDER BY confirmed_at DESC`);
    return { readable: true, tableMissing: false, rows: rowsOf(r).map(confirmationFromRow), reason: null };
  } catch (e: any) {
    console.error('[recruitment/store] confirmations', reasonOf(e));
    return { readable: false, tableMissing: missingTable(e), rows: [], reason: reasonOf(e) };
  }
}

/** The newest confirmation of each kind, as the publication gate takes them. */
export function confirmationsForGate(rows: StoredConfirmation[]): Partial<Record<ConfirmationKind, Confirmation & { id: string }>> {
  const out: Partial<Record<ConfirmationKind, Confirmation & { id: string }>> = {};
  const sorted = [...rows].sort((a, b) => b.at.localeCompare(a.at));
  for (const c of sorted) {
    if (out[c.kind]) continue;
    out[c.kind] = { id: c.id, by: c.byName || c.byUserId, at: c.at, note: c.note };
  }
  return out;
}

export interface Actor { userId: string; name: string }

/** Problems with a confirmation before it is written, as sentences. Pure. */
export function confirmationProblems(input: { roleId: string; kind: unknown; note: string; actor: Actor | null }): string[] {
  const out: string[] = [];
  if (!UUID.test(String(input.roleId || ''))) out.push('No role was named.');
  if (!isConfirmationKind(input.kind)) out.push('That is not something that can be confirmed.');
  if (!input.actor || !UUID.test(String(input.actor.userId || ''))) out.push('A confirmation needs a signed-in person.');
  if (String(input.note || '').trim().length < 10) out.push('Say what the confirmation rests on, in a sentence. It is kept with your name.');
  return out;
}

export async function recordConfirmation(input: { roleId: string; kind: ConfirmationKind; note: string; actor: Actor }): Promise<{ ok: boolean; error?: string; id?: string }> {
  const problems = confirmationProblems(input);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  try {
    const r = rowsOf(await db.execute(sql`
      INSERT INTO recruit_confirmations (role_id, kind, note, confirmed_by_user_id, confirmed_by_name)
      VALUES (${input.roleId}::uuid, ${input.kind}, ${input.note.trim()}, ${input.actor.userId}::uuid, ${input.actor.name || null})
      RETURNING id::text AS id`));
    return { ok: true, id: r[0]?.id };
  } catch (e: any) {
    console.error('[recruitment/store] record confirmation', reasonOf(e));
    return { ok: false, error: missingTable(e) ? 'The confirmation records are not set up yet. Press Create module tables on /admin/setup, then try again.' : 'The confirmation was not saved: ' + reasonOf(e).slice(0, 200) };
  }
}

export async function revokeConfirmation(input: { id: string; roleId: string; reason: string; actor: Actor }): Promise<{ ok: boolean; error?: string; kind?: ConfirmationKind }> {
  if (!UUID.test(String(input.id || '')) || !UUID.test(String(input.roleId || ''))) return { ok: false, error: 'No confirmation was named.' };
  if (String(input.reason || '').trim().length < 5) return { ok: false, error: 'Give the reason for withdrawing it. It is kept with your name.' };
  try {
    const r = rowsOf(await db.execute(sql`
      UPDATE recruit_confirmations
         SET revoked_at = NOW(), revoked_by_user_id = ${input.actor.userId}::uuid, revoked_by_name = ${input.actor.name || null},
             revoke_reason = ${input.reason.trim()}
       WHERE id = ${input.id}::uuid AND role_id = ${input.roleId}::uuid AND revoked_at IS NULL
      RETURNING kind`));
    return r.length ? { ok: true, kind: String(r[0].kind) as ConfirmationKind } : { ok: false, error: 'That confirmation was already withdrawn. Reload the page.' };
  } catch (e: any) {
    console.error('[recruitment/store] revoke confirmation', reasonOf(e));
    return { ok: false, error: 'The confirmation was not withdrawn: ' + reasonOf(e).slice(0, 200) };
  }
}

// ── events ───────────────────────────────────────────────────────────────────────────────────────

export interface StoredEvent {
  id: string;
  roleId: string;
  kind: string;
  reason: string | null;
  actorName: string | null;
  from: string | null;
  to: string | null;
  headcountFrom: number | null;
  headcountTo: number | null;
  at: string;
}

export interface EventInput {
  roleId: string;
  kind: string;
  reason: string | null;
  actor: Actor | null;
  from: string | null;
  to: string | null;
  headcountFrom: number | null;
  headcountTo: number | null;
}

/** The INSERT for one event. A fresh fragment per call: a fragment shared between statements can mis-bind. */
function eventInsert(ev: EventInput) {
  return sql`
    INSERT INTO recruit_vacancy_events (role_id, kind, reason, actor_user_id, actor_name, from_status, to_status, headcount_from, headcount_to)
    VALUES (${ev.roleId}::uuid, ${String(ev.kind).slice(0, 30)}, ${ev.reason}, ${ev.actor && UUID.test(ev.actor.userId) ? ev.actor.userId : null}::uuid,
            ${ev.actor ? ev.actor.name || null : null}, ${ev.from}, ${ev.to}, ${ev.headcountFrom}, ${ev.headcountTo})`;
}

/** Append one event. Never throws: the caller decides what a failed write means for its action. */
export async function recordVacancyEvent(ev: EventInput): Promise<{ ok: boolean; error?: string; tableMissing?: boolean }> {
  if (!UUID.test(String(ev.roleId || ''))) return { ok: false, error: 'No role was named.' };
  try {
    await db.execute(eventInsert(ev));
    return { ok: true };
  } catch (e: any) {
    console.error('[recruitment/store] record event', reasonOf(e));
    return { ok: false, error: reasonOf(e), tableMissing: missingTable(e) };
  }
}

/**
 * One change to a vacancy made on the recruitment desk, and the event that records it, together.
 *
 * ONE TRANSACTION. The UPDATE to roles and the INSERT of its event commit or fail as one, so the desk
 * can never make a change without its logged reason, and never logs a change that did not happen.
 * When the event table is missing, nothing changes and the caller is told to create it.
 *
 * GUARDED AGAINST A STALE PAGE. The UPDATE matches only while the role still has the status (and, for
 * a headcount change, the headcount) the person was looking at. If somebody else changed it in the
 * meantime, no row matches, the transaction is rolled back, and the person is asked to reload rather
 * than having their change applied on top of one they never saw.
 *
 * is_open IS WRITTEN WITH job_status, as setJobStatus() does: every public surface filters on is_open.
 */
export interface VacancyChange {
  roleId: string;
  /** What the page read. */
  expect: { jobStatus: string | null; isOpen: boolean; openings: number | null };
  set: { jobStatus?: string; openings?: number | null };
  event: EventInput;
}

export type ChangeResult = { ok: true } | { ok: false; error: string; stale?: boolean; tableMissing?: boolean };

const STALE = 'recruit-vacancy-stale';

export async function applyVacancyChange(c: VacancyChange): Promise<ChangeResult> {
  if (!UUID.test(String(c.roleId || ''))) return { ok: false, error: 'No role was named.' };
  if (c.event.roleId !== c.roleId) return { ok: false, error: 'The event names a different role.' };
  const settingStatus = c.set.jobStatus !== undefined;
  const settingOpenings = c.set.openings !== undefined;
  if (!settingStatus && !settingOpenings) return { ok: false, error: 'Nothing to change.' };
  const openings = settingOpenings && c.set.openings != null && Number.isInteger(c.set.openings) && c.set.openings > 0 ? c.set.openings : null;
  const sets = [
    ...(settingStatus ? [sql`job_status = ${c.set.jobStatus}`, sql`is_open = ${c.set.jobStatus === 'PUBLISHED'}`] : []),
    ...(settingOpenings ? [sql`openings = ${openings}`] : []),
    sql`updated_at = NOW()`,
  ];
  try {
    await db.transaction(async (tx: any) => {
      const r = rowsOf(await tx.execute(sql`
        UPDATE roles SET ${sql.join(sets, sql`, `)}
         WHERE id = ${c.roleId}::uuid
           AND is_open = ${c.expect.isOpen}
           ${settingStatus ? sql`AND job_status IS NOT DISTINCT FROM ${c.expect.jobStatus}` : sql``}
           ${settingOpenings ? sql`AND (CASE WHEN openings > 0 THEN openings END) IS NOT DISTINCT FROM ${c.expect.openings}::int` : sql``}
        RETURNING id`));
      if (!r.length) throw new Error(STALE);
      await tx.execute(eventInsert(c.event));
    });
    return { ok: true };
  } catch (e: any) {
    if (String(e?.message) === STALE) {
      return { ok: false, stale: true, error: 'This vacancy changed after you opened the page, so nothing was changed. Reload it, check what is there now, and try again.' };
    }
    console.error('[recruitment/store] vacancy change', reasonOf(e));
    if (missingTable(e)) {
      return { ok: false, tableMissing: true, error: 'The vacancy history is not set up yet, so nothing was changed: a change is never made without its logged reason. Press Create module tables on /admin/setup, then try again.' };
    }
    return { ok: false, error: 'Nothing was changed: ' + reasonOf(e).slice(0, 200) };
  }
}

export async function readVacancyEvents(roleId?: string, limit = 50): Promise<StoreRead<StoredEvent>> {
  if (roleId != null && !UUID.test(roleId)) return { readable: true, tableMissing: false, rows: [], reason: null };
  const n = Math.max(1, Math.min(500, Math.floor(limit)));
  try {
    const r = await db.execute(sql`
      SELECT id::text AS id, role_id::text AS role_id, kind, reason, actor_name, from_status, to_status, headcount_from, headcount_to,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
        FROM recruit_vacancy_events
       ${roleId != null ? sql`WHERE role_id = ${roleId}::uuid` : sql``}
       ORDER BY created_at DESC
       LIMIT ${n}`);
    return {
      readable: true, tableMissing: false, reason: null,
      rows: rowsOf(r).map((x) => ({
        id: String(x.id), roleId: String(x.role_id), kind: String(x.kind), reason: x.reason == null ? null : String(x.reason),
        actorName: x.actor_name == null ? null : String(x.actor_name), from: x.from_status ?? null, to: x.to_status ?? null,
        headcountFrom: x.headcount_from == null ? null : Number(x.headcount_from), headcountTo: x.headcount_to == null ? null : Number(x.headcount_to),
        at: String(x.at || ''),
      })),
    };
  } catch (e: any) {
    console.error('[recruitment/store] events', reasonOf(e));
    return { readable: false, tableMissing: missingTable(e), rows: [], reason: reasonOf(e) };
  }
}

/** The status a vacancy had before its current hold: the `from` of the newest hold event. Pure. */
export function statusBeforeHold(events: StoredEvent[]): string | null {
  const hold = [...events].sort((a, b) => b.at.localeCompare(a.at)).find((e) => e.kind === 'hold');
  return hold ? hold.from : null;
}

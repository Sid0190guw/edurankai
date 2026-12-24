// src/lib/legal-hold.ts — retention of business communications, and controlled access to them.
//
// WHAT THIS IS. EduRankAI's groups, direct messages and application threads are business records.
// Retaining them is ordinary and lawful: employers do it for dispute resolution, regulatory
// enquiries, harassment investigations and litigation hold. This module is the retention and the
// access path for that.
//
// WHAT MAKES IT LAWFUL RATHER THAN SURVEILLANCE — three things, built in rather than left as policy
// somebody has to remember:
//
//   1. DISCLOSURE. Staff are told, before they write anything, that work communications are
//      retained and may be disclosed. disclosureText() is the notice, and hasAcknowledged() records
//      that each person saw it. India's DPDP Act 2023 requires notice for processing personal data;
//      most employment law elsewhere requires it too. Silent monitoring is the thing that turns a
//      defensible record into a liability.
//
//   2. A STATED REASON, EVERY TIME. There is no "browse everyone's messages" mode. Access is opened
//      as a numbered matter with a written reason and a scope, because "why were you reading that
//      conversation" must have an answer that is not "I was curious".
//
//   3. AN AUDIT THE SUBJECT CAN BE SHOWN. Every access is logged with who looked, whose messages,
//      when, and under which matter. The log is append-only and readable by the subject on request.
//      An access record nobody can inspect protects nobody.
//
// WHAT THIS DELIBERATELY DOES NOT DO. It does not read anyone's personal accounts, private devices,
// or communications outside EduRankAI's own systems. The boundary is business records on our
// infrastructure — everything else is not ours to retain.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureOnce } from '@/lib/ensure-once';
import { uuidIn, textIn } from '@/lib/pg-array';

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

export type MatterStatus = 'open' | 'closed';
export type SourceKind = 'group' | 'dm' | 'application_thread' | 'mail';

export interface Matter {
  id: string;
  reference: string;
  title: string;
  reason: string;
  status: MatterStatus;
  openedBy: string;
  openedAt: string;
  closedAt: string | null;
  subjectUserIds: string[];
}

export function ensureLegalHoldSchema(): Promise<void> {
  return ensureOnce('legal_hold_v1', async () => {
    // A matter is the unit of authorisation. Access happens under one, never on its own.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS legal_matters (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      reference TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      subject_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      opened_by UUID NOT NULL,
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ,
      closed_by UUID
    )`);
    // Append-only by intent: there is no update or delete path in this module. A tamperable access
    // log is not evidence of anything.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS legal_access_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      matter_id UUID REFERENCES legal_matters(id),
      accessed_by UUID NOT NULL,
      subject_user_id UUID,
      source_kind TEXT NOT NULL,
      source_id TEXT,
      item_count INT NOT NULL DEFAULT 0,
      justification TEXT NOT NULL,
      ip TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS legal_access_subject_idx ON legal_access_log (subject_user_id, created_at DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS legal_access_matter_idx ON legal_access_log (matter_id, created_at DESC)`);
    // Who has seen the retention notice, so disclosure is provable rather than assumed.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS retention_acknowledgements (
      user_id UUID PRIMARY KEY,
      version TEXT NOT NULL,
      acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ip TEXT
    )`);
  });
}

/** Bump when the wording changes materially, so people re-acknowledge rather than being assumed to. */
export const DISCLOSURE_VERSION = '2026-08-01';

/**
 * The notice shown to every member of staff. Written to be understood, not to be technically true
 * while practically misleading — someone reading this should come away knowing exactly what is kept
 * and who can see it.
 */
export function disclosureText(): string[] {
  return [
    'Messages you send in EduRankAI groups, direct messages, application threads and work email are business records. They are retained by EduRankAI.',
    'They may be reviewed if there is a specific, recorded reason — a dispute, a complaint, a safety or harassment concern, a regulatory enquiry, or a legal obligation. Access is opened as a numbered matter with a written justification.',
    'Every access is logged: who looked, whose messages, when, and under which matter. You may request that log for your own account at any time, and we will provide it.',
    'Nobody browses messages casually. There is no general monitoring, and no access without a stated reason.',
    'This covers EduRankAI systems only. We do not access your personal accounts, your own devices, or anything outside our platform.',
    'If you would not write it in a work email, do not write it in a work group.',
  ];
}

export async function hasAcknowledged(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    await ensureLegalHoldSchema();
    const r = rows(await db.execute(sql`
      SELECT 1 FROM retention_acknowledgements
      WHERE user_id = ${userId} AND version = ${DISCLOSURE_VERSION} LIMIT 1`));
    return r.length > 0;
  } catch { return false; }
}

export async function acknowledge(userId: string, ip?: string | null): Promise<void> {
  try {
    await ensureLegalHoldSchema();
    await db.execute(sql`
      INSERT INTO retention_acknowledgements (user_id, version, ip)
      VALUES (${userId}, ${DISCLOSURE_VERSION}, ${ip || null})
      ON CONFLICT (user_id) DO UPDATE SET version = ${DISCLOSURE_VERSION}, acknowledged_at = NOW()`);
  } catch { /* never block someone from working over an acknowledgement write */ }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
/** How many messages of one conversation the thread view reads, oldest first. threadScope() counts
    and logs within the same window, so the log and the screen describe the same records. */
const HELD_MESSAGE_WINDOW = 500;
/** The people a matter names, as user ids. Anything that is not an id is dropped here rather than
    reaching a query; resolveSubjects() is what stops such an entry being stored in the first place. */
export function matterSubjects(ids: unknown): string[] {
  return Array.isArray(ids) ? [...new Set(ids.map((x) => String(x || '').trim().toLowerCase()).filter((x) => UUID.test(x)))] : [];
}

/** The entries typed into the matter form: commas, semicolons, spaces or new lines between them. */
export function subjectEntries(raw: string): string[] {
  return [...new Set(String(raw || '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

/**
 * THE PEOPLE A MATTER NAMES, CHECKED AGAINST REAL ACCOUNTS BEFORE THE MATTER EXISTS.
 *
 * The form used to take "user IDs, optional", store whatever was typed, and drop anything that was
 * not an id when the matter was used. So a matter opened blank, or with an email, or with the id of
 * an employee record (a different id space from accounts), was accepted and then either refused
 * every access ("names nobody") or, worse, matched nobody and reported "no conversations found",
 * a false negative in a legal matter. A matter's scope is fixed when it is opened, so it is checked
 * then: every entry must be an account email or an account id, and at least one is required.
 */
export async function resolveSubjects(raw: string): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const entries = subjectEntries(raw);
  if (!entries.length) {
    return { ok: false, error: 'Name at least one person this matter concerns, by account email or user ID. A matter that names nobody can open nothing.' };
  }
  const malformed = entries.filter((e) => !UUID.test(e) && !EMAIL.test(e));
  if (malformed.length) {
    return { ok: false, error: 'These are neither an account email nor a user ID: ' + malformed.join(', ') + '. Nothing was opened.' };
  }
  const ids = entries.filter((e) => UUID.test(e));
  const emails = entries.filter((e) => EMAIL.test(e));
  try {
    const found = rows(await db.execute(sql`
      SELECT id::text AS id, lower(email) AS email FROM users
       WHERE ${ids.length ? sql`id IN ${uuidIn(ids)}` : sql`FALSE`}
          OR ${emails.length ? sql`lower(email) IN ${textIn(emails)}` : sql`FALSE`}`));
    const byId = new Set(found.map((r: any) => String(r.id).toLowerCase()));
    const byEmail = new Map(found.map((r: any) => [String(r.email || ''), String(r.id).toLowerCase()]));
    const unmatched = entries.filter((e) => (UUID.test(e) ? !byId.has(e) : !byEmail.has(e)));
    if (unmatched.length) {
      return {
        ok: false,
        error: 'These do not match any account: ' + unmatched.join(', ') + '. Use the person\'s account email or user ID; '
          + 'an employee record number is not an account. Nothing was opened.',
      };
    }
    const resolved = entries.map((e) => (UUID.test(e) ? e : String(byEmail.get(e))));
    return { ok: true, ids: [...new Set(resolved)] };
  } catch (e: any) {
    const reason = e?.cause?.message || e?.message || 'unknown';
    console.error('[legal-hold] resolveSubjects', reason);
    return { ok: false, error: 'The accounts could not be checked, so the matter was not opened: ' + reason };
  }
}

/** Display names for the people matters name, so the console shows who each matter covers. */
export async function subjectLabels(ids: string[]): Promise<ListResult<{ id: string; label: string }>> {
  const subjects = matterSubjects(ids);
  if (!subjects.length) return { ok: true, rows: [] };
  try {
    const out = rows(await db.execute(sql`
      SELECT id::text AS id, COALESCE(NULLIF(name, ''), email) AS label FROM users WHERE id IN ${uuidIn(subjects)}`))
      .map((r: any) => ({ id: String(r.id).toLowerCase(), label: String(r.label || r.id) }));
    return { ok: true, rows: out };
  } catch (e: any) { return readFailed('subjectLabels', e); }
}

const map = (r: any): Matter => ({
  id: r.id, reference: r.reference, title: r.title, reason: r.reason,
  status: r.status, openedBy: r.opened_by, openedAt: String(r.opened_at),
  closedAt: r.closed_at ? String(r.closed_at) : null,
  subjectUserIds: Array.isArray(r.subject_user_ids) ? r.subject_user_ids : [],
});

/**
 * Open a matter. The reason is mandatory and substantive — a one-word "investigation" is refused,
 * because the whole point is that the answer to "why did you read this" exists in writing and was
 * written BEFORE the reading, not reconstructed afterwards.
 */
export async function openMatter(input: {
  title: string; reason: string; openedBy: string; subjectUserIds?: string[];
}): Promise<{ ok: boolean; id?: string; reference?: string; error?: string }> {
  const title = (input.title || '').trim();
  const reason = (input.reason || '').trim();
  if (title.length < 4) return { ok: false, error: 'Give the matter a title.' };
  if (reason.length < 20) {
    return { ok: false, error: 'Give a specific reason of at least 20 characters. This is the record of why the access was justified, and it is written before anything is read.' };
  }
  // Only ids reach the row (resolveSubjects() turns emails into ids and checks every one), and a
  // matter that names nobody is not opened: it could open nothing, and would sit open forever.
  const subjects = matterSubjects(input.subjectUserIds || []);
  if (!subjects.length) {
    return { ok: false, error: 'Name at least one person this matter concerns. A matter that names nobody can open nothing.' };
  }
  try {
    await ensureLegalHoldSchema();
    const reference = 'LM-' + new Date().getFullYear() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
    const r = rows(await db.execute(sql`
      INSERT INTO legal_matters (reference, title, reason, subject_user_ids, opened_by)
      VALUES (${reference}, ${title.slice(0, 200)}, ${reason.slice(0, 4000)},
              ${JSON.stringify(subjects)}::jsonb, ${input.openedBy})
      RETURNING id`))[0];
    return { ok: true, id: r?.id, reference };
  } catch (e: any) {
    return { ok: false, error: e?.cause?.message || e?.message || 'Could not open the matter.' };
  }
}

export async function closeMatter(id: string, byUserId: string): Promise<void> {
  await ensureLegalHoldSchema();
  await db.execute(sql`
    UPDATE legal_matters SET status = 'closed', closed_at = NOW(), closed_by = ${byUserId}
    WHERE id = ${id} AND status = 'open'`);
}

/**
 * THE EMPTY-LIST LIE, AND WHY EVERY READ IN THIS MODULE IS NOW DISCRIMINATED.
 *
 * These three reads (listMatters, accessHistoryFor, accessLogForMatter) each ended in
 * `catch { return []; }`. An empty legal access log is not a UI state — it is a statement, made to
 * the person whose messages may have been read, that nobody read them. `[]` was returned both when
 * that statement was true and when the query had failed, and the two are indistinguishable on
 * screen: a subject asking "has anyone opened my records?" was answered "nobody has" by a database
 * error.
 *
 * Every read now returns { ok:true, rows } or { ok:false, reason }; the reason is logged with
 * e.cause (the real Postgres message — e.message is only the failed SQL) and the surfaces render
 * "the log could not be read" instead of "no accesses recorded".
 *
 * hasAcknowledged() above is deliberately left returning false on error: that one fails CLOSED —
 * it re-shows the disclosure — so a failure there over-protects rather than under-reports.
 */
export type ListResult<T> = { ok: true; rows: T[] } | { ok: false; reason: string };

function readFailed(where: string, e: any): { ok: false; reason: string } {
  const reason = e?.cause?.message || e?.message || 'unknown';
  console.error('[legal-hold] ' + where, reason);
  return { ok: false, reason };
}

export async function listMatters(status?: MatterStatus): Promise<ListResult<Matter>> {
  try {
    await ensureLegalHoldSchema();
    const r = status
      ? await db.execute(sql`SELECT * FROM legal_matters WHERE status = ${status} ORDER BY opened_at DESC LIMIT 200`)
      : await db.execute(sql`SELECT * FROM legal_matters ORDER BY opened_at DESC LIMIT 200`);
    return { ok: true, rows: rows(r).map(map) };
  } catch (e: any) { return readFailed('listMatters', e); }
}

/**
 * Record an access. Called BEFORE the messages are returned, never after — if the log write fails,
 * the access does not happen. An unlogged read is precisely what this module exists to prevent, so
 * failing closed here is the whole design and not an inconvenience to work around.
 */
export async function logAccess(input: {
  matterId: string; accessedBy: string; subjectUserId?: string | null;
  /** Everyone whose communications this access reads: one log row each, so each of them finds it
      in their own access history (accessHistoryFor reads by subject). */
  subjectUserIds?: string[];
  sourceKind: SourceKind; sourceId?: string | null; itemCount: number;
  /** Each person's own share of the access, where it differs: a list of conversations is, for each
      person, the conversations THEY are in, not the total across everyone the matter names. */
  itemCountBySubject?: Record<string, number>;
  justification: string; ip?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    await ensureLegalHoldSchema();
    const m = rows(await db.execute(sql`SELECT status FROM legal_matters WHERE id = ${input.matterId} LIMIT 1`))[0];
    if (!m) return { ok: false, error: 'No such matter.' };
    if (m.status !== 'open') return { ok: false, error: 'That matter is closed. Reopen it or open a new one before accessing anything further.' };

    const subjects = matterSubjects([...(input.subjectUserIds || []), ...(input.subjectUserId ? [input.subjectUserId] : [])]);
    const justification = (input.justification || '').slice(0, 2000);
    const countFor = (id: string) => {
      const own = input.itemCountBySubject ? input.itemCountBySubject[id] : undefined;
      return Math.max(0, Math.floor(Number(own === undefined ? input.itemCount : own) || 0));
    };
    if (subjects.length) {
      // One statement, so either every subject's row is written or none is.
      const values = sql.join(subjects.map((id) => sql`(${id}::uuid, ${countFor(id)}::int)`), sql`, `);
      await db.execute(sql`
        INSERT INTO legal_access_log
          (matter_id, accessed_by, subject_user_id, source_kind, source_id, item_count, justification, ip)
        SELECT ${input.matterId}::uuid, ${input.accessedBy}::uuid, v.id, ${input.sourceKind}, ${input.sourceId || null},
               v.n, ${justification}, ${input.ip || null}
          FROM (VALUES ${values}) AS v(id, n)`);
    } else {
      await db.execute(sql`
        INSERT INTO legal_access_log
          (matter_id, accessed_by, subject_user_id, source_kind, source_id, item_count, justification, ip)
        VALUES (${input.matterId}, ${input.accessedBy}, NULL,
                ${input.sourceKind}, ${input.sourceId || null}, ${input.itemCount},
                ${justification}, ${input.ip || null})`);
    }
    return { ok: true };
  } catch (e: any) {
    // Fail closed: the caller must not proceed to show anything.
    return { ok: false, error: e?.cause?.message || e?.message || 'Could not record the access, so it was not permitted.' };
  }
}

// ---------------------------------------------------------------------------------------------
// Retrieval.
//
// WHAT CAN AND CANNOT BE PRODUCED. Portal direct messages are end-to-end encrypted: chat_messages
// stores `ciphertext` and `iv`, and there is no key escrow, so the server has never held the keys
// and CANNOT decrypt them. No amount of authority changes that — it is a property of how the
// messages were stored, not a permission setting.
//
// So what these functions return is the ENVELOPE: who spoke to whom, when, how often, whether an
// attachment was involved, whether a message was later deleted. That is real evidence and it is
// honestly labelled. What must never happen is a screen that shows a thread, shows no messages,
// and lets a reader conclude the conversation was reviewed and found innocuous when in fact it was
// never readable. Every caller surfaces `contentRecoverable: false` alongside the rows.
// ---------------------------------------------------------------------------------------------

export interface HeldThread {
  id: string;
  kind: string;
  title: string | null;
  /** The people the matter names who are in this conversation. Nobody else is named here. */
  participants: string[];
  /** How many other people are in it. Counted, not named: listing conversations reads only the
      people the matter names, and the access is logged against exactly them. */
  otherParticipants: number;
  messageCount: number;
  firstAt: string | null;
  lastAt: string | null;
  contentRecoverable: boolean;
}

/** How many threads involve the people a matter names, in total and for each person: counted, not
    read, so the access can be logged with its real extent before anything is shown, and each
    person's log row says how many of THEIR conversations were listed. Null when it could not be
    counted. */
export async function countHeldThreads(subjectUserIds: string[]): Promise<{ total: number; bySubject: Record<string, number> } | null> {
  const subjects = matterSubjects(subjectUserIds);
  if (!subjects.length) return { total: 0, bySubject: {} };
  try {
    const total = Number(rows(await db.execute(sql`
      SELECT COUNT(DISTINCT cm.thread_id)::int AS n FROM chat_thread_members cm WHERE cm.user_id IN ${uuidIn(subjects)}`))[0]?.n) || 0;
    const bySubject: Record<string, number> = {};
    for (const r of rows(await db.execute(sql`
      SELECT cm.user_id::text AS id, COUNT(DISTINCT cm.thread_id)::int AS n
        FROM chat_thread_members cm WHERE cm.user_id IN ${uuidIn(subjects)} GROUP BY cm.user_id`))) {
      bySubject[String((r as any).id).toLowerCase()] = Number((r as any).n) || 0;
    }
    return { total, bySubject };
  } catch (e: any) {
    console.error('[legal-hold] countHeldThreads', e?.cause?.message || e?.message);
    return null;
  }
}

/**
 * The extent of opening one conversation, read before anything in it is shown.
 *
 * `subjects` is who the matter names among its members: none means the conversation is outside the
 * matter and cannot be opened. `people` is everyone whose message records the thread view will show,
 * the named members plus every sender among the messages it lists (the first 500, the same window
 * heldThreadMessages reads). The access is logged against each of them, because the thread view
 * shows every sender's name, times and message sizes: somebody whose records were shown must find
 * the access in their own history, named in the matter or not. Null when it could not be read.
 */
export async function threadScope(threadId: string, subjectUserIds: string[]): Promise<{ subjects: string[]; people: string[]; messages: number } | null> {
  const subjects = matterSubjects(subjectUserIds);
  if (!threadId || !UUID.test(threadId) || !subjects.length) return { subjects: [], people: [], messages: 0 };
  try {
    const members = rows(await db.execute(sql`SELECT user_id::text AS id FROM chat_thread_members WHERE thread_id = ${threadId} AND user_id IN ${uuidIn(subjects)}`)).map((x: any) => String(x.id).toLowerCase());
    if (!members.length) return { subjects: [], people: [], messages: 0 };
    const n = rows(await db.execute(sql`SELECT COUNT(*)::int AS n FROM chat_messages WHERE thread_id = ${threadId}`))[0]?.n;
    const senders = rows(await db.execute(sql`
      SELECT DISTINCT s.sender_user_id::text AS id
        FROM (SELECT sender_user_id FROM chat_messages WHERE thread_id = ${threadId}
               ORDER BY created_at ASC LIMIT ${HELD_MESSAGE_WINDOW}) s
       WHERE s.sender_user_id IS NOT NULL`)).map((x: any) => String(x.id).toLowerCase());
    return { subjects: members, people: [...new Set([...members, ...senders])], messages: Math.min(Number(n) || 0, HELD_MESSAGE_WINDOW) };
  } catch (e: any) {
    console.error('[legal-hold] threadScope', e?.cause?.message || e?.message);
    return null;
  }
}

/**
 * The conversations that involve the people a matter names, with volume. Content is NOT included,
 * and nobody outside the matter is named: other members are counted only.
 *
 * There is no form of this that lists conversations without naming whose they are. It used to
 * accept no subject at all and return every thread on the platform, a browse-everything mode at the
 * library level that this module promises does not exist. A matter that names nobody reads nothing.
 *
 * DISCRIMINATED, like the log reads. It used to end in `catch { return []; }`, so a read that failed
 * after the access had been logged printed "No conversations involving the people this matter names
 * were found": in a legal matter, a database error presented as a finding.
 */
export async function listHeldThreads(opts: { subjectUserIds: string[]; limit?: number }): Promise<ListResult<HeldThread>> {
  const limit = Math.min(Math.max(opts.limit || 100, 1), 300);
  const subjects = matterSubjects(opts.subjectUserIds);
  if (!subjects.length) return { ok: true, rows: [] };
  try {
    const r = await db.execute(sql`
      SELECT t.id, t.kind, t.title,
             COUNT(m.id)::int AS message_count,
             MIN(m.created_at) AS first_at,
             MAX(m.created_at) AS last_at,
             COALESCE(
               (SELECT array_agg(DISTINCT COALESCE(NULLIF(u.name, ''), u.email))
                  FROM chat_thread_members cm JOIN users u ON u.id = cm.user_id
                 WHERE cm.thread_id = t.id AND cm.user_id IN ${uuidIn(subjects)}), '{}') AS participants,
             (SELECT COUNT(*)::int FROM chat_thread_members cm
               WHERE cm.thread_id = t.id AND cm.user_id NOT IN ${uuidIn(subjects)}) AS others
        FROM chat_threads t
        LEFT JOIN chat_messages m ON m.thread_id = t.id
       WHERE EXISTS (SELECT 1 FROM chat_thread_members x WHERE x.thread_id = t.id AND x.user_id IN ${uuidIn(subjects)})
       GROUP BY t.id, t.kind, t.title
       ORDER BY MAX(m.created_at) DESC NULLS LAST
       LIMIT ${limit}`);
    return {
      ok: true,
      rows: rows(r).map((x: any) => ({
        id: x.id, kind: x.kind, title: x.title,
        participants: Array.isArray(x.participants) ? x.participants.filter(Boolean) : [],
        otherParticipants: Number(x.others) || 0,
        messageCount: Number(x.message_count) || 0,
        firstAt: x.first_at ? String(x.first_at) : null,
        lastAt: x.last_at ? String(x.last_at) : null,
        // Always false for portal DMs. Stated per-thread rather than as a footnote so it travels
        // with the data if these rows are ever exported.
        contentRecoverable: false,
      })),
    };
  } catch (e: any) { return readFailed('listHeldThreads', e); }
}

export interface HeldMessage {
  id: string;
  senderName: string | null;
  createdAt: string;
  deletedAt: string | null;
  hasAttachment: boolean;
  sizeBytes: number;
  contentRecoverable: boolean;
}

/**
 * The message envelopes in one thread: the first HELD_MESSAGE_WINDOW, oldest first.
 *
 * Returns no plaintext, because none exists server-side. `sizeBytes` is the length of the stored
 * ciphertext — useful for establishing that a substantive exchange took place, and useless for
 * inferring what was said. Discriminated for the same reason as listHeldThreads: "No messages in
 * this thread" must never be a failed read.
 */
export async function heldThreadMessages(threadId: string): Promise<ListResult<HeldMessage>> {
  if (!threadId || !UUID.test(threadId)) return { ok: true, rows: [] };
  try {
    const r = await db.execute(sql`
      SELECT m.id, m.created_at, m.deleted_at, m.attachment_url,
             LENGTH(m.ciphertext) AS size_bytes,
             COALESCE(NULLIF(u.name, ''), u.email) AS sender_name
        FROM chat_messages m
        LEFT JOIN users u ON u.id = m.sender_user_id
       WHERE m.thread_id = ${threadId}
       ORDER BY m.created_at ASC
       LIMIT ${HELD_MESSAGE_WINDOW}`);
    return {
      ok: true,
      rows: rows(r).map((x: any) => ({
        id: x.id,
        senderName: x.sender_name || null,
        createdAt: String(x.created_at),
        deletedAt: x.deleted_at ? String(x.deleted_at) : null,
        hasAttachment: !!x.attachment_url,
        sizeBytes: Number(x.size_bytes) || 0,
        contentRecoverable: false,
      })),
    };
  } catch (e: any) { return readFailed('heldThreadMessages', e); }
}

export interface AccessRecord {
  id: string; matterReference: string | null; matterTitle: string | null;
  accessedBy: string; accessedByName: string | null;
  /** Whose records this row is for. One access writes one row per person it covered, so without
      this the matter's log showed the same access N times over with nothing to tell the rows apart. */
  subjectUserId: string | null; subjectName: string | null;
  sourceKind: string; itemCount: number; justification: string; createdAt: string;
}

/**
 * The access history for one person's communications.
 *
 * Deliberately available to the SUBJECT, not only to the founder. A log that only the people doing
 * the looking can see does not hold anyone to account, and the disclosure notice promises this.
 */
export async function accessHistoryFor(subjectUserId: string): Promise<ListResult<AccessRecord>> {
  if (!subjectUserId) return { ok: false, reason: 'missing-subject' };
  try {
    await ensureLegalHoldSchema();
    const out = rows(await db.execute(sql`
      SELECT a.id, m.reference AS matter_reference, m.title AS matter_title,
             a.accessed_by, u.name AS accessed_by_name,
             a.subject_user_id::text AS subject_user_id, COALESCE(NULLIF(su.name, ''), su.email) AS subject_name,
             a.source_kind, a.item_count, a.justification, a.created_at
      FROM legal_access_log a
      LEFT JOIN legal_matters m ON m.id = a.matter_id
      LEFT JOIN users u ON u.id = a.accessed_by
      LEFT JOIN users su ON su.id = a.subject_user_id
      WHERE a.subject_user_id = ${subjectUserId}
      ORDER BY a.created_at DESC LIMIT 200`)).map((r: any) => ({
        id: r.id, matterReference: r.matter_reference, matterTitle: r.matter_title,
        accessedBy: r.accessed_by, accessedByName: r.accessed_by_name,
        subjectUserId: r.subject_user_id || null, subjectName: r.subject_name || null,
        sourceKind: r.source_kind, itemCount: Number(r.item_count) || 0,
        justification: r.justification, createdAt: String(r.created_at),
      }));
    return { ok: true, rows: out };
  } catch (e: any) { return readFailed('accessHistoryFor', e); }
}

/** Full access log for a matter, for the founder console and for producing a disclosure bundle. */
export async function accessLogForMatter(matterId: string): Promise<ListResult<AccessRecord>> {
  try {
    await ensureLegalHoldSchema();
    const out = rows(await db.execute(sql`
      SELECT a.id, m.reference AS matter_reference, m.title AS matter_title,
             a.accessed_by, u.name AS accessed_by_name,
             a.subject_user_id::text AS subject_user_id, COALESCE(NULLIF(su.name, ''), su.email) AS subject_name,
             a.source_kind, a.item_count, a.justification, a.created_at
      FROM legal_access_log a
      LEFT JOIN legal_matters m ON m.id = a.matter_id
      LEFT JOIN users u ON u.id = a.accessed_by
      LEFT JOIN users su ON su.id = a.subject_user_id
      WHERE a.matter_id = ${matterId}
      ORDER BY a.created_at DESC LIMIT 500`)).map((r: any) => ({
        id: r.id, matterReference: r.matter_reference, matterTitle: r.matter_title,
        accessedBy: r.accessed_by, accessedByName: r.accessed_by_name,
        subjectUserId: r.subject_user_id || null, subjectName: r.subject_name || null,
        sourceKind: r.source_kind, itemCount: Number(r.item_count) || 0,
        justification: r.justification, createdAt: String(r.created_at),
      }));
    return { ok: true, rows: out };
  } catch (e: any) { return readFailed('accessLogForMatter', e); }
}

/**
 * Who may open a matter or access held records.
 *
 * The founder only. Not "admins", not super admins generally — the narrower the set, the more
 * meaningful the audit trail is, and the easier it is to answer who could possibly have looked.
 */
export function canAccessHeldRecords(user: { role?: string | null; email?: string | null } | null | undefined): boolean {
  if (!user) return false;
  const founder = (process.env.FOUNDER_EMAIL || 'siddharth@edurankai.in').toLowerCase();
  return (user.email || '').toLowerCase() === founder;
}

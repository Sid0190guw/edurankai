// src/lib/mail-log.ts — THE READS BEHIND /admin/mail/log. The page asks settings.edit (the owner) first.
//
// Four lists; src/lib/mail-log-rule.ts says what each is, and what is never shown. Every read here:
//
//   - names its columns, and never body_html, body_text, snippet, an attachment or a read receipt;
//   - says when it could not run, with the database's reason, instead of drawing an empty list. The question
//     this page answers is whether mail moved at all, so a broken read shown as "no mail" is the one answer it
//     must never give;
//   - leaves out every message to or from a confidential intake's address (CONFIDENTIAL_NOTE), inside the
//     query, so neither a line nor a count can show one.
//
// THE VIEW IS AUDITED BEFORE ANYTHING IS READ (auditMailLogView). A list of everyone's mail is a sensitive
// read even for the owner; when the audit line cannot be written, the page reads nothing and says why.
//
// TIMES ARE PAGED TO THE MICROSECOND. The database keeps microseconds and a JavaScript date keeps
// milliseconds, so a page marker built from a date would skip a line written in the same millisecond as the
// last one shown. The marker is the database's own text of the time (to_char ... US), read back exactly.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { uuidIn, textIn } from '@/lib/pg-array';
import { getDeliveryStatuses, deliveryWording, type DeliveryStatus } from '@/lib/mail';
import { INTAKE_KINDS, recipientFor } from '@/lib/intake-routing';
import { logAudit } from '@/lib/audit';
import { reasonOf, sqlStateOf } from '@/lib/mail-inbound-clean';
import {
  MAIL_LOG_PAGE_SIZE, UUID_PATTERN, addressesIn, confidentialAddressesFrom, dayAfter, doorWording, encodeCursor,
  istDayStart, likePattern, personLine, printable, recipientSummary, sendStatusWording, statusesFor,
  type LogRecipient, type MailLogFilter, type MailLogView, type PollFacts, type Tone,
} from '@/lib/mail-log-rule';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

export interface MailLogLine {
  id: string | null;
  /** When, as the database keeps it (a Date from the driver). */
  at: unknown;
  from: string;
  subject: string;
  to: { shown: string[]; more: number };
  /** What became of it, where the list knows. */
  state: { label: string; tone: Tone; detail: string | null } | null;
  /** How an arrival that reached nobody came in. */
  door: string | null;
}

export interface MailLogPage {
  view: MailLogView;
  lines: MailLogLine[];
  /** The marker for the next, older page; null on the last one. */
  older: string | null;
  /** Set when the list could not be read at all. `lines` is then empty and must not be read as "no mail". */
  error: string | null;
  /** The list's table does not exist yet (Create module tables has not been pressed). */
  notSetUp: boolean;
  /** Set when the lines were read but one part of them was not. */
  partial: string | null;
}

/** The addresses the confidential intakes go to, as configured on this deployment. */
export function confidentialAddresses(): string[] {
  return confidentialAddressesFrom(INTAKE_KINDS, (envVar) => recipientFor(envVar));
}

/** Write the audit line for one view of the log. The page reads nothing when this fails. */
export async function auditMailLogView(viewerId: string, f: MailLogFilter): Promise<{ ok: boolean; error: string | null }> {
  const r = await logAudit({
    userId: viewerId || null,
    action: 'mail.log.viewed',
    entity: 'mail_log',
    entityId: f.view,
    diff: { view: f.view, search: f.q || null, from: f.fromDay, to: f.toDay, status: f.status, older: !!f.cursor },
  });
  return r.ok ? { ok: true, error: null } : { ok: false, error: r.error || 'the audit log could not be written' };
}

function failed(view: MailLogView, where: string, e: unknown): MailLogPage {
  console.error('[mail-log] ' + where + ' read failed:', sqlStateOf(e) || '', reasonOf(e));
  return { view, lines: [], older: null, error: reasonOf(e), notSetUp: false, partial: null };
}

function pageOf(found: any[]): { page: any[]; older: string | null } {
  const page = found.slice(0, MAIL_LOG_PAGE_SIZE);
  const last = page[page.length - 1];
  const older = found.length > MAIL_LOG_PAGE_SIZE && last ? encodeCursor(String(last.at_key), last.id ? String(last.id) : null) : null;
  return { page, older };
}

/** The lines of one list, newest first, one page at a time. */
export async function readMailLog(f: MailLogFilter, confidential: readonly string[]): Promise<MailLogPage> {
  if (f.view === 'system') return readSiteSends(f, confidential);
  if (f.view === 'unrouted') return readUnrouted(f, confidential);
  return readMailbox(f, confidential);
}

/** Sent from mailboxes here, or received into them. One query for the messages, one for who they went to. */
async function readMailbox(f: MailLogFilter, conf: readonly string[]): Promise<MailLogPage> {
  const sent = f.view === 'sent';
  const conds: SQL[] = [sent ? sql`m.from_user_id IS NOT NULL AND m.is_draft = false` : sql`m.direction = 'inbound'`];
  if (f.fromDay) conds.push(sql`m.created_at >= ${istDayStart(f.fromDay)}::timestamptz`);
  if (f.toDay) conds.push(sql`m.created_at < ${istDayStart(dayAfter(f.toDay))}::timestamptz`);
  if (f.q) {
    const p = likePattern(f.q);
    conds.push(sql`(lower(m.from_email) LIKE ${p} ESCAPE '!' OR lower(coalesce(m.from_name, '')) LIKE ${p} ESCAPE '!'
      OR lower(coalesce(m.subject, '')) LIKE ${p} ESCAPE '!'
      OR m.id IN (SELECT r.message_id FROM mail_recipients r
                  WHERE lower(r.email) LIKE ${p} ESCAPE '!' OR lower(coalesce(r.name, '')) LIKE ${p} ESCAPE '!'))`);
  }
  if (sent && f.status) {
    conds.push(sql`m.id::text IN (SELECT l.message_id::text FROM email_logs l
                                  WHERE l.message_id IS NOT NULL AND l.status IN ${textIn(statusesFor(f.status))})`);
  }
  if (conf.length) {
    conds.push(sql`lower(m.from_email) NOT IN ${textIn(conf)}
      AND NOT EXISTS (SELECT 1 FROM mail_recipients cr WHERE cr.message_id = m.id AND lower(cr.email) IN ${textIn(conf)})`);
  }
  if (f.cursor) {
    conds.push(f.cursor.id
      ? sql`(m.created_at, m.id) < (${f.cursor.at}::timestamptz, ${f.cursor.id}::uuid)`
      : sql`m.created_at < ${f.cursor.at}::timestamptz`);
  }

  let found: any[];
  try {
    found = rowsOf(await db.execute(sql`
      SELECT m.id::text AS id,
             to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_key,
             m.created_at, m.from_email, m.from_name, m.subject
      FROM mail_messages m
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${MAIL_LOG_PAGE_SIZE + 1}
    `));
  } catch (e) {
    return failed(f.view, sent ? 'sent mail' : 'received mail', e);
  }
  const { page, older } = pageOf(found);
  const ids = page.map((r) => String(r.id));

  let partial: string | null = null;
  const byMessage = new Map<string, LogRecipient[]>();
  const externalCounts: Record<string, number> = {};
  if (ids.length) {
    try {
      const rec = rowsOf(await db.execute(sql`
        SELECT message_id::text AS mid, kind, email, name, (user_id IS NOT NULL) AS in_app
        FROM mail_recipients
        WHERE message_id IN ${uuidIn(ids)}
      `));
      for (const x of rec) {
        const mid = String(x.mid);
        const list = byMessage.get(mid) || [];
        list.push({ kind: String(x.kind || 'to'), email: String(x.email || ''), name: x.name == null ? null : String(x.name) });
        byMessage.set(mid, list);
        if (!x.in_app) externalCounts[mid] = (externalCounts[mid] || 0) + 1;
      }
    } catch (e: any) {
      console.error('[mail-log] recipients read failed:', sqlStateOf(e) || '', reasonOf(e));
      partial = 'Who each message went to could not be read: ' + reasonOf(e);
    }
  }

  // Delivery only when the recipients were read: without them every message would count as having no
  // outside address, and getDeliveryStatuses() would call it "Delivered in app" - a claim nothing made.
  let delivery: Record<string, DeliveryStatus> = {};
  if (sent && ids.length && !partial) delivery = await getDeliveryStatuses(ids, externalCounts);

  const lines: MailLogLine[] = page.map((r) => {
    const id = String(r.id);
    const d = delivery[id];
    const w = sent && d ? deliveryWording(d) : null;
    return {
      id,
      at: r.created_at,
      from: personLine(r.from_email, r.from_name),
      subject: printable(r.subject).trim() || '(no subject)',
      to: recipientSummary(byMessage.get(id) || []),
      state: w ? { label: w.label, tone: w.tone, detail: w.detail } : null,
      door: null,
    };
  });
  return { view: f.view, lines, older, error: null, notSetUp: false, partial };
}

/**
 * Mail the site sent by itself: email_logs lines that are not a copy of a person's message. A person's message
 * is logged with its mail_messages id; everything else has no id, or an id of another shape from before the
 * column was typed, and is the site's own.
 */
async function readSiteSends(f: MailLogFilter, conf: readonly string[]): Promise<MailLogPage> {
  const conds: SQL[] = [sql`(l.message_id IS NULL OR l.message_id::text !~* ${UUID_PATTERN})`];
  if (f.fromDay) conds.push(sql`l.created_at >= ${istDayStart(f.fromDay)}::timestamptz`);
  if (f.toDay) conds.push(sql`l.created_at < ${istDayStart(dayAfter(f.toDay))}::timestamptz`);
  if (f.q) {
    const p = likePattern(f.q);
    conds.push(sql`(lower(coalesce(l.to_email, '')) LIKE ${p} ESCAPE '!' OR lower(coalesce(l.from_email, '')) LIKE ${p} ESCAPE '!'
      OR lower(coalesce(l.subject, '')) LIKE ${p} ESCAPE '!')`);
  }
  if (f.status) conds.push(sql`l.status IN ${textIn(statusesFor(f.status))}`);
  // to_email can hold several addresses in one line, so this looks for each address inside it.
  if (conf.length) {
    conds.push(sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify([...conf])}::jsonb) AS c(a)
      WHERE position(c.a IN lower(coalesce(l.to_email, ''))) > 0 OR position(c.a IN lower(coalesce(l.from_email, ''))) > 0)`);
  }
  if (f.cursor) conds.push(sql`l.created_at < ${f.cursor.at}::timestamptz`);

  let found: any[];
  try {
    found = rowsOf(await db.execute(sql`
      SELECT to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_key,
             l.created_at, l.to_email, l.from_email, l.subject, l.status, l.error
      FROM email_logs l
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY l.created_at DESC
      LIMIT ${MAIL_LOG_PAGE_SIZE + 1}
    `));
  } catch (e) {
    return failed('system', 'site send', e);
  }
  const { page, older } = pageOf(found);
  const lines: MailLogLine[] = page.map((r) => {
    const parsed = addressesIn(r.to_email);
    const to = parsed.length
      ? recipientSummary(parsed.map((email) => ({ kind: 'to', email, name: null })))
      : { shown: [printable(r.to_email).trim() || 'no address'], more: 0 };
    const w = sendStatusWording(r.status);
    const err = printable(r.error).trim();
    return {
      id: null,
      at: r.created_at,
      from: personLine(r.from_email, null),
      subject: printable(r.subject).trim() || '(no subject)',
      to,
      state: { label: w.label, tone: w.tone, detail: err ? err.slice(0, 300) : null },
      door: null,
    };
  });
  return { view: 'system', lines, older, error: null, notSetUp: false, partial: null };
}

/** Arrivals that reached nobody (src/lib/mail-unrouted.ts writes them). */
async function readUnrouted(f: MailLogFilter, conf: readonly string[]): Promise<MailLogPage> {
  const conds: SQL[] = [sql`TRUE`];
  if (f.fromDay) conds.push(sql`u.arrived_at >= ${istDayStart(f.fromDay)}::timestamptz`);
  if (f.toDay) conds.push(sql`u.arrived_at < ${istDayStart(dayAfter(f.toDay))}::timestamptz`);
  if (f.q) {
    const p = likePattern(f.q);
    conds.push(sql`(lower(coalesce(u.from_email, '')) LIKE ${p} ESCAPE '!' OR lower(u.addresses) LIKE ${p} ESCAPE '!'
      OR lower(coalesce(u.subject, '')) LIKE ${p} ESCAPE '!')`);
  }
  if (conf.length) {
    conds.push(sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify([...conf])}::jsonb) AS c(a)
      WHERE position(c.a IN lower(u.addresses)) > 0 OR position(c.a IN lower(coalesce(u.from_email, ''))) > 0)`);
  }
  if (f.cursor) {
    conds.push(f.cursor.id
      ? sql`(u.arrived_at, u.id) < (${f.cursor.at}::timestamptz, ${f.cursor.id}::uuid)`
      : sql`u.arrived_at < ${f.cursor.at}::timestamptz`);
  }

  let found: any[];
  try {
    found = rowsOf(await db.execute(sql`
      SELECT u.id::text AS id,
             to_char(u.arrived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_key,
             u.arrived_at, u.door, u.from_email, u.addresses, u.delivered, u.subject
      FROM mail_inbound_unrouted u
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY u.arrived_at DESC, u.id DESC
      LIMIT ${MAIL_LOG_PAGE_SIZE + 1}
    `));
  } catch (e) {
    if (sqlStateOf(e) === '42P01') return { view: 'unrouted', lines: [], older: null, error: null, notSetUp: true, partial: null };
    return failed('unrouted', 'unrouted arrival', e);
  }
  const { page, older } = pageOf(found);
  const lines: MailLogLine[] = page.map((r) => {
    const addresses = printable(r.addresses).trim();
    const reached = Math.max(0, Number(r.delivered) || 0);
    return {
      id: String(r.id),
      at: r.arrived_at,
      from: personLine(r.from_email, null),
      subject: printable(r.subject).trim() || '(no subject)',
      to: { shown: [addresses || 'No To or Cc address: it came as a blind copy'], more: 0 },
      state: reached > 0
        ? { label: 'Reached ' + reached + ' other ' + (reached === 1 ? 'person' : 'people') + ' on it', tone: 'warn', detail: null }
        : { label: 'Reached nobody', tone: 'bad', detail: null },
      door: doorWording(r.door),
    };
  });
  return { view: 'unrouted', lines, older, error: null, notSetUp: false, partial: null };
}

/** Whether the inbound poll is set up and when it last read the company mailbox. Never the credentials. */
export async function readInboundPoll(): Promise<PollFacts> {
  try {
    const found = rowsOf(await db.execute(sql`
      SELECT (coalesce(imap_host, '') <> '' AND coalesce(imap_user, '') <> '' AND coalesce(imap_pass, '') <> '') AS configured,
             imap_last_run, imap_last_uid
      FROM mail_config
      WHERE id = 1
      LIMIT 1
    `));
    const row = found[0];
    if (!row) return { read: true, error: null, configured: false, lastRun: null, lastUid: null };
    return {
      read: true,
      error: null,
      configured: !!row.configured,
      lastRun: row.imap_last_run || null,
      lastUid: row.imap_last_uid == null ? null : Number(row.imap_last_uid),
    };
  } catch (e) {
    console.error('[mail-log] inbound poll state read failed:', sqlStateOf(e) || '', reasonOf(e));
    return { read: false, error: reasonOf(e), configured: false, lastRun: null, lastUid: null };
  }
}

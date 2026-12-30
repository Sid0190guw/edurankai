// src/lib/mail-log-rule.ts — THE MAIL LOG'S RULES: WHICH LIST, WHICH FILTERS, WHAT A LINE SAYS. Pure: no
// database, no network.
//
// The owner, 2026-12-30: there was no log of the mail people at the company send, and a message the owner
// sent from another address to a company address never reached the person it was for. Two records were
// missing:
//
//   - WHAT WAS SENT. Mail a person sends from their mailbox here is stored (mail_messages, mail_recipients)
//     and each copy that leaves for an outside address is logged (email_logs), but no screen listed it
//     across the company. /admin/mail/health shows the last ten outside sends, and nothing more.
//   - WHAT ARRIVED FOR NOBODY. The inbound poll reads the company mailbox and hands each message to whoever
//     holds the address it was sent to. An address nobody held was skipped with no record anywhere, so a
//     message sent to it looked exactly like a message that was never sent. It is now written down
//     (src/lib/mail-unrouted.ts, table mail_inbound_unrouted) and listed.
//
// /admin/mail/log reads both, for the owner alone (settings.edit). WHAT IT NEVER READS: a message's body,
// its snippet, its attachments, or whether it was opened. A line says who, to whom, when, the subject and
// what became of it: the line email_logs already keeps for every outside send.
//
// WHAT IT NEVER LISTS: mail to or from an address a confidential intake goes to (INTAKE_KINDS in
// src/lib/intake-routing.ts with mayForwardContent false; the counselling address today). Who wrote to the
// counsellor is the fact those notices were built to keep off the admin mail screens, and a list of
// everyone's mail would have put it back. The page says so in one fixed sentence, never as a count, so a
// search for one person cannot tell whether they did.
import { cleanInboundText, INBOUND_WIDTH } from '@/lib/mail-inbound-clean';

export const MAIL_LOG_PATH = '/admin/mail/log';

/** The four lists, in the order the page offers them. */
export const MAIL_LOG_VIEWS = Object.freeze(['sent', 'received', 'system', 'unrouted'] as const);
export type MailLogView = (typeof MAIL_LOG_VIEWS)[number];

/** Lines on one page. One more is read to know whether an older page exists. */
export const MAIL_LOG_PAGE_SIZE = 100;
/** The longest search kept. */
export const MAIL_LOG_MAX_QUERY = 120;
/**
 * How long an arrival that reached nobody is kept: the mail platform's default for delivery events
 * (RETENTION_SPECS.delivery_events in src/lib/mailgov/retention-policy.ts), since that is what it is.
 */
export const UNROUTED_KEEP_DAYS = 180;
/** The most addresses one record keeps; the rest are counted. */
export const UNROUTED_MAX_ADDRESSES = 20;
/** The inbound poll is meant to run every half hour. Two hours without a run is said out loud. */
export const POLL_STALE_HOURS = 2;

/** Filters on the state of a send, for the two lists that have one. */
export const STATUS_FILTERS = Object.freeze(['failed', 'sent', 'queued'] as const);
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** The email_logs statuses each filter stands for. */
export function statusesFor(f: StatusFilter): string[] {
  if (f === 'failed') return ['failed', 'bounced', 'no_transport'];
  if (f === 'sent') return ['sent'];
  return ['queued'];
}

/** Whether a list has a send state to filter by. */
export function hasStatusFilter(view: MailLogView): boolean {
  return view === 'sent' || view === 'system';
}

export interface MailLogCursor {
  /** The last line's time, to the microsecond, as the database printed it (UTC). */
  at: string;
  /** Its id, where the list has one; the site's own sends are paged by time alone. */
  id: string | null;
}

export interface MailLogFilter {
  view: MailLogView;
  /** Lower case, trimmed; '' for no search. */
  q: string;
  fromDay: string | null;
  toDay: string | null;
  status: StatusFilter | null;
  cursor: MailLogCursor | null;
  /** A sentence for each part of the address that was not used, and why. */
  problems: string[];
}

const AT_KEY = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same pattern, for the database: a mail_messages id in email_logs.message_id looks like this. */
export const UUID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

export function isIsoDay(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function dayAfter(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The instant an India day starts, as an ISO string. The filters are days as the people here live them. */
export function istDayStart(day: string): string {
  return new Date(day + 'T00:00:00+05:30').toISOString();
}

/** Text with every character below a space, and DEL, taken out. Written as character codes, not escapes. */
export function printable(value: unknown): string {
  const s = value == null ? '' : String(value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 32 && c !== 127) out += s[i];
  }
  return out;
}

/** A search as it is matched: printable, single-spaced (a tab or a line break is a space), trimmed, lower case. */
export function cleanQuery(value: unknown): string {
  const s = value == null ? '' : String(value);
  return printable(s.replace(/\s+/g, ' ')).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A LIKE pattern that matches the search anywhere, with the search's own % and _ taken literally (ESCAPE '!'). */
export function likePattern(q: string): string {
  return '%' + q.replace(/[!%_]/g, (c) => '!' + c) + '%';
}

export function encodeCursor(atKey: string, id: string | null): string {
  return id ? atKey + '~' + id : atKey;
}

export function decodeCursor(raw: string): MailLogCursor | null {
  const parts = raw.split('~');
  if (parts.length > 2) return null;
  const at = parts[0];
  if (!AT_KEY.test(at)) return null;
  if (parts.length === 2) {
    if (!UUID.test(parts[1])) return null;
    return { at, id: parts[1].toLowerCase() };
  }
  return { at, id: null };
}

/** The page's address, read into a filter. Anything not understood is left out and said. */
export function parseMailLogFilter(params: URLSearchParams): MailLogFilter {
  const problems: string[] = [];

  const rawView = String(params.get('view') || '').trim();
  let view: MailLogView = 'sent';
  if (rawView) {
    if ((MAIL_LOG_VIEWS as readonly string[]).indexOf(rawView) >= 0) view = rawView as MailLogView;
    else problems.push('That list is not one this page has, so the mail sent from mailboxes here is shown.');
  }

  let q = cleanQuery(params.get('q'));
  if (q.length > MAIL_LOG_MAX_QUERY) {
    q = q.slice(0, MAIL_LOG_MAX_QUERY).trim();
    problems.push('The search was cut to ' + MAIL_LOG_MAX_QUERY + ' characters.');
  }

  const rawFrom = String(params.get('from') || '').trim();
  const rawTo = String(params.get('to') || '').trim();
  let fromDay: string | null = isIsoDay(rawFrom) ? rawFrom : null;
  let toDay: string | null = isIsoDay(rawTo) ? rawTo : null;
  if (rawFrom && !fromDay) problems.push('The first day was not a date, so it was not used.');
  if (rawTo && !toDay) problems.push('The last day was not a date, so it was not used.');
  if (fromDay && toDay && fromDay > toDay) {
    problems.push('The first day is after the last day, so neither was used.');
    fromDay = null;
    toDay = null;
  }

  let status: StatusFilter | null = null;
  const rawStatus = String(params.get('status') || '').trim();
  if (rawStatus && hasStatusFilter(view)) {
    if ((STATUS_FILTERS as readonly string[]).indexOf(rawStatus) >= 0) status = rawStatus as StatusFilter;
    else problems.push('That delivery state is not one this page filters by, so every state is shown.');
  }

  let cursor: MailLogCursor | null = null;
  const rawBefore = String(params.get('before') || '').trim();
  if (rawBefore) {
    cursor = decodeCursor(rawBefore);
    if (!cursor) problems.push('The page marker was not understood, so the newest lines are shown.');
  }

  return { view, q, fromDay, toDay, status, cursor, problems };
}

/** A link to the page with these filters. A status is kept only on a list that has one. */
export function mailLogHref(f: {
  view: MailLogView; q?: string; fromDay?: string | null; toDay?: string | null; status?: StatusFilter | null; before?: string | null;
}): string {
  const p = new URLSearchParams();
  p.set('view', f.view);
  if (f.q) p.set('q', f.q);
  if (f.fromDay) p.set('from', f.fromDay);
  if (f.toDay) p.set('to', f.toDay);
  if (f.status && hasStatusFilter(f.view)) p.set('status', f.status);
  if (f.before) p.set('before', f.before);
  return MAIL_LOG_PATH + '?' + p.toString();
}

export function viewTitle(v: MailLogView): string {
  if (v === 'sent') return 'Sent from mailboxes here';
  if (v === 'received') return 'Received';
  if (v === 'system') return 'Sent by the site';
  return 'Reached nobody';
}

export function viewLede(v: MailLogView): string {
  if (v === 'sent') {
    return 'Every message a person sent from their mailbox on this site, newest first: who sent it, to whom, when, the subject, '
      + 'and what became of each copy that left for an outside address. Mail sent from a mail program or from the mail '
      + 'provider\'s own webmail never passes through this site, so it cannot be listed here.';
  }
  if (v === 'received') {
    return 'Every message from outside that reached a mailbox here, newest first, and whose mailbox it reached.';
  }
  if (v === 'system') {
    return 'Mail the site sends by itself, such as sign-in links, letters, notices and receipts: one line for each send, '
      + 'with the mail server\'s answer. Campaign mail and mail sent through the mail API keep their own records and are not listed here.';
  }
  return 'Messages that arrived for an address nobody here holds, so no mailbox took them. A message read from the company '
    + 'mailbox stays there; this is the record that it came. Each is kept for ' + UNROUTED_KEEP_DAYS + ' days.';
}

/** The one sentence about the confidential addresses. Fixed text: never a count, which a search could read. */
export const CONFIDENTIAL_NOTE =
  'Mail to or from the address that counselling requests go to is never listed on this page, in any list or search.';

/** What to do when a message is in none of the lists. */
export const NOT_HERE_NOTE =
  'A message that is in none of these lists never reached this site. Either the address it was sent to is not delivered '
  + 'to the company mailbox this site reads, which is set with the mail provider, or the inbound poll has not read it yet.';

const IST = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** A time as people here read it. */
export function istStamp(at: unknown): string {
  const d = at instanceof Date ? at : new Date(String(at == null ? '' : at));
  if (isNaN(d.getTime())) return 'an unknown time';
  return IST.format(d) + ' IST';
}

export interface LogRecipient { kind: string; email: string; name: string | null }

/** A person as a line shows them: the name and the address, or the address alone. */
export function personLine(email: unknown, name: unknown): string {
  const e = printable(email).trim();
  const n = printable(name).trim();
  if (!n || n.toLowerCase() === e.toLowerCase()) return e || 'no address';
  return e ? n + ' (' + e + ')' : n;
}

/** The first few recipients, To first, and how many more there are. */
export function recipientSummary(list: readonly LogRecipient[], shown = 3): { shown: string[]; more: number } {
  const order = (k: string): number => (k === 'to' ? 0 : k === 'cc' ? 1 : 2);
  const sorted = [...list].sort((a, b) => order(a.kind) - order(b.kind));
  const out = sorted.slice(0, shown).map((r) => (r.kind === 'cc' || r.kind === 'bcc' ? r.kind + ' ' : '') + personLine(r.email, r.name));
  return { shown: out, more: Math.max(0, sorted.length - shown) };
}

export type Tone = 'ok' | 'warn' | 'bad' | 'muted';

/** What a line in email_logs says about one send. */
export function sendStatusWording(status: unknown): { label: string; tone: Tone } {
  const s = String(status == null ? '' : status);
  if (s === 'sent') return { label: 'Sent', tone: 'ok' };
  if (s === 'failed') return { label: 'Not sent', tone: 'bad' };
  if (s === 'bounced') return { label: 'Bounced', tone: 'bad' };
  if (s === 'no_transport') return { label: 'No mail server set up', tone: 'bad' };
  if (s === 'queued') return { label: 'Waiting to send', tone: 'warn' };
  return { label: s ? 'Recorded as ' + s : 'No state recorded', tone: 'muted' };
}

/** How an arrival came in. */
export function doorWording(door: unknown): string {
  if (door === 'imap') return 'Read from the company mailbox';
  if (door === 'webhook') return 'Forwarded to the site';
  return 'Came in another way';
}

export interface PollFacts { read: boolean; error: string | null; configured: boolean; lastRun: unknown; lastUid: number | null }

/** One sentence on the inbound poll, so a missing message can be told from a poll that has not run. */
export function pollStatus(p: PollFacts, now: Date): { tone: Tone; text: string } {
  if (!p.read) {
    return { tone: 'bad', text: 'Whether the inbound poll has run could not be read' + (p.error ? ': ' + p.error : '.') };
  }
  if (!p.configured) {
    return {
      tone: 'bad',
      text: 'No company mailbox is set up for this site to read, so mail sent to company addresses never reaches it. Set one up on Mail settings.',
    };
  }
  const last = p.lastRun instanceof Date ? p.lastRun : (p.lastRun ? new Date(String(p.lastRun)) : null);
  if (!last || isNaN(last.getTime())) {
    return { tone: 'warn', text: 'The inbound poll has not read the company mailbox yet, so nothing has arrived through it.' };
  }
  const hours = (now.getTime() - last.getTime()) / 3600000;
  const when = 'The inbound poll last read the company mailbox at ' + istStamp(last);
  if (hours > POLL_STALE_HOURS) {
    const whole = Math.floor(hours);
    return {
      tone: 'warn',
      text: when + ', ' + whole + ' hour' + (whole === 1 ? '' : 's') + ' ago. Mail that reached the mailbox after that has not been read yet. '
        + 'Check now on Mail settings reads it at once.',
    };
  }
  return { tone: 'ok', text: when + '.' };
}

// ---- Confidential addresses -------------------------------------------------------------------

/** The address inside a value such as "Name <someone@example.org>", lower case; null when there is none. */
export function addressOf(value: unknown): string | null {
  const s = printable(value).trim();
  if (!s) return null;
  const m = s.match(/<([^<>\s]+@[^<>\s]+)>/);
  const a = (m ? m[1] : s).trim().toLowerCase();
  return /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(a) ? a : null;
}

/** Every address in a value that may name several, separated by commas or semicolons. */
export function addressesIn(value: unknown): string[] {
  const out: string[] = [];
  for (const part of printable(value).split(/[,;]/)) {
    const a = addressOf(part);
    if (a && out.indexOf(a) < 0) out.push(a);
  }
  return out;
}

export interface IntakeLike { envVar: string; mayForwardContent: boolean }

/** The addresses the confidential intakes go to, read through `read` (recipientFor in intake-routing.ts). */
export function confidentialAddressesFrom(kinds: readonly IntakeLike[], read: (envVar: string) => string | null): string[] {
  const out: string[] = [];
  for (const k of kinds) {
    if (k.mayForwardContent) continue;
    for (const a of addressesIn(read(k.envVar))) if (out.indexOf(a) < 0) out.push(a);
  }
  return out;
}

// ---- An arrival that reached nobody ------------------------------------------------------------

export interface UnroutedArrival {
  door: 'imap' | 'webhook';
  fromEmail: unknown;
  /** The addresses on the message that nobody here holds. Empty when it named none (a blind copy). */
  addresses: readonly unknown[];
  /** How many people here it did reach. */
  delivered: number;
  subject: unknown;
  rfcMessageId: unknown;
}

export interface UnroutedRow {
  door: 'imap' | 'webhook';
  fromEmail: string | null;
  addresses: string;
  delivered: number;
  subject: string | null;
  rfcMessageId: string;
}

/** Whether an arrival is recorded: an address on it reached nobody, or the message reached nobody at all. */
export function shouldRecordArrival(addressesForNobody: readonly unknown[], delivered: number): boolean {
  return addressesForNobody.length > 0 || !(delivered > 0);
}

/** The row for one arrival, every field as its column takes it. Null when there is no message id to key it by. */
export function unroutedRow(a: UnroutedArrival): UnroutedRow | null {
  const rfcMessageId = printable(cleanInboundText(a.rfcMessageId, INBOUND_WIDTH.rfcMessageId)).trim();
  if (!rfcMessageId) return null;
  const list: string[] = [];
  let extra = 0;
  for (const x of a.addresses || []) {
    const s = printable(x).trim().toLowerCase().slice(0, 254);
    if (!s || list.indexOf(s) >= 0) continue;
    if (list.length >= UNROUTED_MAX_ADDRESSES) { extra++; continue; }
    list.push(s);
  }
  const fromEmail = printable(cleanInboundText(a.fromEmail, INBOUND_WIDTH.fromEmail)).trim().toLowerCase();
  const subject = printable(cleanInboundText(a.subject, INBOUND_WIDTH.subject)).trim();
  return {
    door: a.door === 'webhook' ? 'webhook' : 'imap',
    fromEmail: fromEmail || null,
    addresses: list.join(', ') + (extra ? ' and ' + extra + ' more' : ''),
    delivered: Math.max(0, Math.floor(Number(a.delivered) || 0)),
    subject: subject || null,
    rfcMessageId,
  };
}

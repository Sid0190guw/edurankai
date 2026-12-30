// WHAT AN INBOUND MESSAGE MAY CARRY INTO THE DATABASE. Pure: no database, no network.
//
// One message the database refuses used to stop the inbound poll for the whole company. The poll keeps
// its place (the IMAP UID watermark) until a message is stored, so a message that can never be stored
// blocks every message after it, on every poll, for good: nobody receives mail and the only sign is a
// failed scheduled run. Two refusals are common and both are about the text, not the mail:
//
//   - a NUL character. Postgres refuses it in any text column (SQLSTATE 22021). Mail parsers pass it
//     through from a badly encoded part, so a newsletter or an automated notice can carry one;
//   - a value longer than its column (SQLSTATE 22001). from_email, rfc_message_id and in_reply_to are
//     VARCHAR(255) and from_name VARCHAR(200). In-Reply-To in particular is not one id: a client may put
//     several there, and nothing cut it.
//
// Every field deliverInbound() writes goes through cleanInboundDelivery() first, for both doors (the
// IMAP poll and the webhook). What is removed is a character no reader can see and the tail of a header
// no person reads; the subject, the sender and the body a person reads are kept.
//
// minimalInboundCopy() is the second line, for the poll only: when a message is still refused for its
// data (SQLSTATE class 22) after cleaning, the recipient gets its sender, its subject and its plain text
// with a sentence saying the rest could not be stored, and the original stays in the company mailbox the
// poll reads. Anything else (the database unreachable, a table missing) still stops the poll where it
// is, so a passing failure never skips a message.

/** Postgres's column widths for the inbound rows (src/lib/mail.ts, ensureMailSchema). */
export const INBOUND_WIDTH = Object.freeze({
  fromEmail: 255,
  fromName: 200,
  rfcMessageId: 255,
  inReplyTo: 255,
  recipientEmail: 255,
  recipientName: 200,
  subject: 500,
});

// Written as a character code: the escape for it is turned into the character itself by some editors
// and tools, and a NUL in source is its own problem.
const NUL = String.fromCharCode(0);

/** Text with every NUL removed, cut to `max` characters when a width is given. */
export function cleanInboundText(value: unknown, max?: number): string {
  let s = value == null ? '' : String(value);
  if (s.indexOf(NUL) >= 0) s = s.split(NUL).join('');
  if (max && max > 0 && s.length > max) s = s.slice(0, max);
  return s;
}

/**
 * The first message id an In-Reply-To header names, as `<id>`, or the header itself cleaned and cut.
 * Null when there is nothing. Threading looks a reply up by this id, so the first one is also the useful
 * one: it is the message being answered.
 */
export function firstMessageId(value: unknown): string | null {
  const s = cleanInboundText(value).trim();
  if (!s) return null;
  const m = s.match(/<[^<>\s]+>/);
  const id = m ? m[0] : s;
  return id.length > INBOUND_WIDTH.inReplyTo ? id.slice(0, INBOUND_WIDTH.inReplyTo) : id;
}

export interface InboundFields {
  userId: string;
  email: string;
  name: string | null;
  fromEmail: string;
  fromName: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  rfcMessageId: string;
  inReplyTo: string | null;
}

/** Every field as the inbound tables accept it. The user id is passed through untouched. */
export function cleanInboundDelivery(d: InboundFields): InboundFields {
  const name = d.name == null ? null : cleanInboundText(d.name, INBOUND_WIDTH.recipientName);
  return {
    userId: d.userId,
    email: cleanInboundText(d.email, INBOUND_WIDTH.recipientEmail),
    name: name === '' ? null : name,
    fromEmail: cleanInboundText(d.fromEmail, INBOUND_WIDTH.fromEmail),
    fromName: cleanInboundText(d.fromName, INBOUND_WIDTH.fromName),
    subject: cleanInboundText(d.subject, INBOUND_WIDTH.subject),
    bodyText: cleanInboundText(d.bodyText),
    bodyHtml: cleanInboundText(d.bodyHtml),
    rfcMessageId: cleanInboundText(d.rfcMessageId, INBOUND_WIDTH.rfcMessageId),
    inReplyTo: firstMessageId(d.inReplyTo),
  };
}

/** The most of the plain text the minimal copy keeps. */
export const MINIMAL_TEXT_LIMIT = 20_000;

export const MINIMAL_COPY_NOTE =
  'This message could not be stored in full, so only its plain text is shown here. The original is kept in the company mailbox.';

/**
 * The copy the poll stores when the full message is refused for its data: the same recipient, sender,
 * subject, message id and reply id, the plain text cut to MINIMAL_TEXT_LIMIT with only ordinary
 * characters, no HTML, and the note above first. Cleaned again, so it can be stored whatever the
 * original held.
 */
export function minimalInboundCopy(d: InboundFields): InboundFields {
  const c = cleanInboundDelivery(d);
  // Control characters other than tab, line feed and carriage return are the usual companions of a NUL
  // in a badly decoded part; the minimal copy drops them too.
  let text = '';
  for (const ch of c.bodyText) {
    const code = ch.codePointAt(0) || 0;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) continue;
    if (code === 127) continue;
    text += ch;
    if (text.length >= MINIMAL_TEXT_LIMIT) break;
  }
  return { ...c, bodyHtml: '', bodyText: MINIMAL_COPY_NOTE + '\n\n' + text };
}

/**
 * The Postgres SQLSTATE on an error or its cause, when it is one: five digits or capitals with at least
 * one digit, so a socket code such as EPIPE is not taken for one.
 */
export function sqlStateOf(error: unknown): string | null {
  let current: any = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const code = typeof current === 'object' ? String(current.code || '') : '';
    if (/^[0-9A-Z]{5}$/.test(code) && /[0-9]/.test(code)) return code;
    current = current?.cause;
  }
  return null;
}

/** A refusal of the data itself (SQLSTATE class 22), as opposed to the database failing. */
export function isDataRefusal(error: unknown): boolean {
  const s = sqlStateOf(error);
  return !!s && s.startsWith('22');
}

/** The reason to log: the database's own sentence, never the failed SQL (CLAUDE.md, e.cause). */
export function reasonOf(error: unknown): string {
  const e: any = error;
  return String(e?.cause?.message || e?.message || 'unknown error').slice(0, 300);
}

// src/lib/mail-copies-rule.ts — A COPY OF EACH PERSON'S EDURANKAI MAIL IN THEIR OWN PERSONAL MAILBOX: THE RULES.
// Pure: no database, no network.
//
// The owner, 2027-01-01: people receive their mail in EduRankAI, late and where they do not look, and should
// also receive it in their personal mailbox, sent through the company's own mail server under the EduRankAI
// name. The engine is src/lib/mail-copies.ts, the tables src/lib/mail-copies-schema.ts, the person's page
// /portal/employee/mail/copies and the owner's /admin/mail/copies.
//
// WHAT A COPY IS. After a message reaches a person's EduRankAI mailbox, the same message is sent once more,
// through the company's mail server, to one personal address that person has proved is theirs with a code.
// It is From the company's sending address with the writer's name ("Asha Example via EduRankAI"), it names the
// person's EduRankAI address as To, and its only real recipient is the personal address (the SMTP envelope).
// A reply written from the personal mailbox goes to whoever wrote the message, and the copy says so.
//
// WHAT NEVER HAPPENS. Nothing here reads a personal mailbox, holds a password for one, or sends anything AS
// the person. The personal address is never shown to anyone else: not in a copy's headers (which name the
// EduRankAI address, or, for a person with none on record, the personal address itself, to its own owner),
// not on the owner's page (which hides most of it), not in the mail log. Mail to or from the address that
// counselling requests go to is never copied: the person is sent a notice that a message is waiting,
// with nothing about it. A copy is never sent of a copy, of a bounce, of mail the person wrote, or of mail
// from the personal address itself, which is what keeps a forwarding rule in the personal mailbox from
// turning into a loop.
//
// Declared as functions and constants at the top, in the order they are used: `const` is not hoisted.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { htmlToPlainText, OUTBOUND, sanitizeEmailHtmlString } from '@/lib/mailsec/html';

export const COPIES_PAGE = '/portal/employee/mail/copies';
export const COPIES_ADMIN_PAGE = '/admin/mail/copies';
export const MAILBOX_PAGE = '/portal/employee/mail';

/** A message older than this when the sender reaches it is not copied. It stays in EduRankAI. */
export const COPY_WINDOW_DAYS = 7;
/** Tries at sending one copy. The fifth failure is final. */
export const COPY_MAX_ATTEMPTS = 5;
/** Minutes to wait after the first, second, third and fourth failed try. */
export const COPY_RETRY_MINUTES: readonly number[] = Object.freeze([5, 15, 60, 240]);
/** A copy claimed this long ago and never finished is tried again (the run that claimed it was cut off). */
export const COPY_LEASE_MINUTES = 10;
/**
 * What the company mail account may send in a day, all mail together: the mail provider's published limit for
 * this kind of account is 500 messages a day and 100 addresses a message. Copies share it with everything else
 * the site sends (offer letters, password resets, mail people write to outside addresses), which is why the
 * default below is well under it and the owner's page shows both. Shown, never enforced here: the provider
 * enforces it, and a number in this file cannot know about mail sent from elsewhere with the same account.
 */
export const ACCOUNT_DAILY_LIMIT = 500;
/** Copies sent in any 24 hours, for everyone together, unless the owner sets another number. */
export const DEFAULT_DAILY_CAP = 200;
export const MAX_DAILY_CAP = 5000;
/** Copies sent to one person in any 24 hours. The rest wait; this also bounds any loop. */
export const PER_PERSON_DAILY_CAP = 60;
/** The most copies one run sends, notices (src/lib/mail-notices.ts) included. */
export const RUN_MAX_COPIES = 40;
/** Claims of any kind one run makes, sent or not: a bound on the database work, as RUN_MAX_COPIES is on sending. */
export const RUN_MAX_CLAIMS = RUN_MAX_COPIES * 3;
/** Failed sends in a row after which a run stops: the mail server is refusing, and more tries cost nothing useful. */
export const STOP_AFTER_FAILURES = 2;
/** What a copy or a notice left claimed by a run that was cut off is recorded with. */
export const CUT_OFF_ERROR = 'The mail server\'s answer never arrived: the run sending it was cut off. It may or may not have been delivered.';

export const CODE_DIGITS = 6;
export const CODE_TTL_MINUTES = 30;
/** Wrong codes allowed before a new code is needed. */
export const CODE_MAX_TRIES = 5;
/** Codes sent to one person in one India day. */
export const CODES_PER_DAY = 5;
/** The shortest gap between two codes. */
export const CODE_GAP_SECONDS = 60;

/**
 * How long one run may hold the sender. Longer than the longest run (FLUSH_BUDGET_MS or POLL_BUDGET_MS, plus one
 * send that started just before the budget ran out and may take the transport's own 20 seconds), so a slow run
 * never has a second one start beside it; and short, so a run that died lets the next one start within a minute.
 */
export const FLUSH_LEASE_SECONDS = 60;
/** Time a run asked for from a mailbox may spend sending. */
export const FLUSH_BUDGET_MS = 20_000;
/** Time the scheduled inbound poll's run may spend sending. */
export const POLL_BUDGET_MS = 25_000;

/** The longest address kept (the limit of the mail standards). */
export const MAX_ADDRESS = 254;
/** The start of the message id of every copy that is not the message itself. A message carrying it is ours. */
export const COPY_ID_PREFIX = 'personal-copy.';

export type CopyMode = 'full' | 'notice';
export const COPY_MODES: readonly CopyMode[] = Object.freeze(['full', 'notice'] as CopyMode[]);
/** What is sent. `confidential` is a notice with nothing about the message; it is recorded as a notice. */
export type CopyKind = 'full' | 'notice' | 'confidential';
export type OutsideMode = 'full' | 'notice';
export type CopyStatus = 'sending' | 'sent' | 'retry' | 'failed' | 'skipped';

/** Why a message was not copied, as stored. */
export type SkipReason =
  | 'own-copy'
  | 'mail-system'
  | 'own-address'
  | 'own-message'
  | 'moved'
  | 'turned-off'
  | 'mailbox-closed'
  | 'mailbox-suspended';

// ---- Text ------------------------------------------------------------------------------------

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

/** One line, single-spaced, at most `max` characters. */
export function oneLine(value: unknown, max: number): string {
  const s = printable(String(value == null ? '' : value).replace(/\s+/g, ' ')).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 3).trimEnd() + '...' : s;
}

export function escapeHtml(value: unknown): string {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The India day a moment falls on, as YYYY-MM-DD. Codes are counted per day as the people here live it. */
export function istDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

// ---- Addresses -------------------------------------------------------------------------------

/** An address as it is compared and kept: printable, trimmed, lower case. */
export function normalizeAddress(value: unknown): string {
  return printable(value).trim().toLowerCase();
}

const LOCAL = /^[a-z0-9](?:[a-z0-9._%+'-]{0,62}[a-z0-9_%+'-])?$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Whether a value is one plain address: one @, a local part of at most 64, a domain of labels with a dot. */
export function isPlainAddress(value: unknown): boolean {
  const a = normalizeAddress(value);
  if (!a || a.length > MAX_ADDRESS) return false;
  const at = a.indexOf('@');
  if (at <= 0 || at !== a.lastIndexOf('@')) return false;
  const local = a.slice(0, at);
  const domain = a.slice(at + 1);
  if (local.length > 64 || local.indexOf('..') >= 0 || !LOCAL.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const l of labels) if (!LABEL.test(l)) return false;
  return !/^\d+$/.test(labels[labels.length - 1]);
}

/** The domain of an address, or '' when it has none. */
export function domainOf(address: unknown): string {
  const a = normalizeAddress(address);
  const at = a.lastIndexOf('@');
  return at < 0 ? '' : a.slice(at + 1);
}

/** Whether an address is at the company's own mail domain or below it. */
export function isCompanyAddress(address: unknown, companyDomain: string): boolean {
  const d = domainOf(address);
  const c = String(companyDomain || '').trim().toLowerCase();
  return !!c && (d === c || d.endsWith('.' + c));
}

export interface AddressContext {
  companyDomain: string;
  /** The addresses counselling requests go to. Copies never go there. */
  confidential: readonly string[];
}

/** Why an address cannot receive copies, as a sentence; null when it can. */
export function addressProblem(value: unknown, ctx: AddressContext): string | null {
  const a = normalizeAddress(value);
  if (!a) return 'Type the personal email address the copies should go to.';
  if (!isPlainAddress(a)) return 'That does not look like an email address. Check it and try again.';
  if (isCompanyAddress(a, ctx.companyDomain)) {
    return 'That is an EduRankAI address. Copies go to a personal address outside EduRankAI, such as the one on your phone.';
  }
  if (ctx.confidential.map(normalizeAddress).indexOf(a) >= 0) {
    return 'That address belongs to a confidential service here, so copies cannot go to it.';
  }
  return null;
}

/** An address with most of its first part hidden, for a screen that is not the person's own. */
export function maskAddress(value: unknown): string {
  const a = normalizeAddress(value);
  const at = a.lastIndexOf('@');
  if (at <= 0) return a ? '***' : '';
  const local = a.slice(0, at);
  const keep = local.length <= 2 ? 1 : 2;
  return local.slice(0, keep) + '***' + a.slice(at);
}

/** Every address in a piece of text replaced, so a mail server's answer kept for the owner names nobody. */
export function withoutAddresses(value: unknown): string {
  return printable(value).replace(/[^\s<>()\[\],;:"']+@[^\s<>()\[\],;:"']+/g, '[address]');
}

/** A mail server's answer as it is kept: no addresses, one line, at most 300 characters. */
export function keptError(value: unknown): string {
  return oneLine(withoutAddresses(value), 300) || 'The mail server gave no reason.';
}

/** What the mail server answered, as a sentence of its own for the person who asked: addresses taken out. */
export function serverSaid(value: unknown): string {
  const said = oneLine(withoutAddresses(value), 300);
  if (!said) return 'The mail server gave no reason.';
  return 'The mail server said: ' + said + (/[.!?]$/.test(said) ? '' : '.');
}

// ---- Codes -----------------------------------------------------------------------------------

/** Six digits from the operating system's random source. */
export function newCode(): string {
  return String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0');
}

export function newSalt(): string {
  return randomBytes(16).toString('hex');
}

/** The code as stored: bound to the person and the address, so a code for one cannot confirm another. */
export function codeHash(code: string, salt: string, userId: string, address: string): string {
  return createHash('sha256').update(salt + ':' + userId + ':' + normalizeAddress(address) + ':' + code).digest('hex');
}

/** What was typed, as a code: its digits, when there are exactly six of them; '' otherwise. */
export function cleanCode(value: unknown): string {
  const digits = printable(value).replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : '';
}

/** Whether a typed code is the one sent. Compared in constant time. */
export function codeMatches(typed: string, hash: string, salt: string, userId: string, address: string): boolean {
  const code = cleanCode(typed);
  if (!code || !hash || !salt) return false;
  const a = Buffer.from(codeHash(code, salt, userId, address), 'hex');
  const b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export interface CodeSendState {
  codeSentAt: Date | null;
  codesSentOn: string | null;
  codesSentCount: number;
}

/** Why another code cannot be sent yet, as a sentence; null when it can. */
export function codeRequestProblem(s: CodeSendState, now: Date): string | null {
  if (s.codeSentAt && now.getTime() - s.codeSentAt.getTime() < CODE_GAP_SECONDS * 1000) {
    return 'A code was asked for less than a minute ago. Wait a minute before asking for another.';
  }
  if (s.codesSentOn === istDay(now) && s.codesSentCount >= CODES_PER_DAY) {
    return CODES_PER_DAY + ' codes have been asked for today, which is the most in one day. Try again tomorrow.';
  }
  return null;
}

// ---- Which messages are copied, and how ------------------------------------------------------

export interface CopyCandidate {
  rfcMessageId: string | null;
  fromEmail: string | null;
  fromUserId: string | null;
  /** 'inbound' for mail from outside; 'internal' or 'outbound' for mail written here. */
  direction: string | null;
  /** The message is from, or was sent to, an address counselling requests go to. */
  touchesConfidential: boolean;
}

export interface CopyContext {
  userId: string;
  personalAddress: string;
  mode: CopyMode;
  outsideMode: OutsideMode;
}

export type CopyDecision = { send: false; reason: SkipReason } | { send: true; kind: CopyKind };

/** The local part of an address that only a mail server writes from. A bounce is never copied. */
const MAIL_SYSTEM_SENDER = /^(mailer-daemon|postmaster)$/i;

/** Whether a message id is one of ours: a notice, or a copy of a message that had no id of its own. */
export function isCopyMessageId(rfc: unknown): boolean {
  return printable(rfc).trim().toLowerCase().startsWith('<' + COPY_ID_PREFIX);
}

/** Whether a message, reaching this person, is copied to their personal address, and in what form. */
export function decideCopy(c: CopyCandidate, ctx: CopyContext): CopyDecision {
  if (isCopyMessageId(c.rfcMessageId)) return { send: false, reason: 'own-copy' };
  const from = normalizeAddress(c.fromEmail);
  const local = from.slice(0, Math.max(0, from.lastIndexOf('@')));
  if (local && MAIL_SYSTEM_SENDER.test(local)) return { send: false, reason: 'mail-system' };
  if (from && from === normalizeAddress(ctx.personalAddress)) return { send: false, reason: 'own-address' };
  if (c.fromUserId && String(c.fromUserId) === String(ctx.userId)) return { send: false, reason: 'own-message' };
  if (c.touchesConfidential) return { send: true, kind: 'confidential' };
  if (ctx.mode === 'notice') return { send: true, kind: 'notice' };
  if (c.direction === 'inbound' && ctx.outsideMode === 'notice') return { send: true, kind: 'notice' };
  return { send: true, kind: 'full' };
}

/** How a copy of this kind is recorded. A confidential notice is recorded as a notice, so no list can tell them apart. */
export function recordedKind(kind: CopyKind): 'full' | 'notice' {
  return kind === 'full' ? 'full' : 'notice';
}

/** Whether a value is one message id, as the mail standards write it. */
export function isMessageId(value: unknown): boolean {
  const s = printable(value).trim();
  return s.length <= 255 && /^<[^<>\s@]+@[^<>\s@]+>$/.test(s);
}

/**
 * The message id a copy is sent with. A full copy keeps the message's own id, so the personal mailbox keeps
 * conversations together, a reply from there answers the message itself, a copy that comes back through a
 * forwarding rule is recognised as a message the person already has, and a second try at the same copy is
 * one message, not two. Anything else gets an id of ours that names the copy, which is just as stable.
 */
export function copyMessageId(kind: CopyKind, original: unknown, copyId: string, domain: string): string {
  if (kind === 'full' && isMessageId(original)) return printable(original).trim();
  return '<' + COPY_ID_PREFIX + String(copyId) + '@' + String(domain || 'edurankai.in') + '>';
}

export interface CopyInput {
  copyId: string;
  domain: string;
  /** The person's EduRankAI address. */
  mailbox: string;
  /** The message, in EduRankAI. */
  threadLink: string;
  /** The person's mailbox, in EduRankAI. */
  mailboxLink: string;
  /** Their copies page, where the form of a copy is chosen and copies are turned off. */
  settingsLink: string;
  subject: string | null;
  fromName: string | null;
  fromEmail: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  hasAttachments: boolean;
  /** Why a notice is a notice: the person chose it, or the owner set outside mail to be announced only. */
  noticeWhy: 'person' | 'outside';
}

export interface CopyMessage {
  subject: string;
  text: string;
  html: string;
  messageId: string;
  inReplyTo: string | null;
  /** The address a reply goes to; null leaves the From address. */
  replyTo: string | null;
  /** The name in the From line, never an address (see fromLineName); the address is always the company's sending address. */
  fromName: string;
  /** Whether the From line says the writer's name "via EduRankAI", or the mail service's own name. */
  fromIsWriter: boolean;
  headers: Record<string, string>;
}

/** The name a line shows for the writer. */
export function senderLabel(name: unknown, email: unknown): string {
  return oneLine(name, 80) || normalizeAddress(email) || 'Someone';
}

/**
 * The writer's name as a From line can carry it, which is never an address (the From line's address is always the
 * company's). A writer with no name, or whose name is an address, is shown by the first part of the address, so a
 * personal inbox still says who wrote: "ravi.example via EduRankAI", not "EduRankAI". '' when there is nothing.
 */
export function fromLineName(name: unknown, email: unknown): string {
  const n = oneLine(name, 80);
  if (n && n.indexOf('@') < 0) return n;
  const addr = normalizeAddress(n || email);
  return oneLine(addr.slice(0, Math.max(0, addr.lastIndexOf('@'))), 64);
}

/** The line between the note and the message in a copy's text. Also the notices' (src/lib/mail-notices-rule.ts). */
export const RULE_TEXT = '------------------------------------------------------------';

/** Lines already escaped, as paragraphs. Shared with the notices, so the two look alike in a personal inbox. */
export function paragraphsHtml(lines: readonly string[]): string {
  return lines.map((l) => '<p style="margin:0 0 6px">' + l + '</p>').join('');
}

export function boxHtml(inner: string): string {
  return '<div style="border:1px solid #d6d3cc;border-radius:8px;padding:12px 14px;margin:0 0 16px;'
    + 'font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#3f3c36;background:#f7f6f2">'
    + inner + '</div>';
}

export function linkHtml(href: string, label: string): string {
  return '<a href="' + escapeHtml(href) + '" style="color:#7c2d12">' + escapeHtml(label) + '</a>';
}

/** The message a copy, a notice or a confidential notice is sent as. */
export function buildCopy(kind: CopyKind, p: CopyInput): CopyMessage {
  const headers: Record<string, string> = {
    // No out-of-office reply to a copy, from any mailbox that honours these (RFC 3834 and its older cousin).
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'All',
    'X-EduRankAI-Copy': recordedKind(kind),
  };
  const messageId = copyMessageId(kind, p.rfcMessageId, p.copyId, p.domain);
  const mailbox = normalizeAddress(p.mailbox);
  const writer = senderLabel(p.fromName, p.fromEmail);
  const writerAddress = isPlainAddress(p.fromEmail) ? normalizeAddress(p.fromEmail) : null;

  if (kind === 'confidential') {
    const text = [
      'A message kept in EduRankAI only has reached ' + mailbox + '.',
      'Open your mailbox to read it: ' + p.mailboxLink,
      '',
      'Nothing about it is sent here: not who it is from and not what it says.',
    ].join('\n');
    const html = boxHtml(paragraphsHtml([
      'A message kept in EduRankAI only has reached ' + escapeHtml(mailbox) + '.',
      linkHtml(p.mailboxLink, 'Open your mailbox to read it'),
      'Nothing about it is sent here: not who it is from and not what it says.',
    ]));
    // A reply goes back to the person's own EduRankAI mailbox, and to nobody else.
    return {
      subject: 'A message is waiting in your EduRankAI mailbox',
      text, html, messageId, inReplyTo: null, replyTo: mailbox || null,
      fromName: 'EduRankAI Mail', fromIsWriter: false, headers,
    };
  }

  if (kind === 'notice') {
    const why = p.noticeWhy === 'outside'
      ? 'Mail from outside EduRankAI is announced here without what it says.'
      : 'You chose to be told about new mail here without what it says.';
    const text = [
      writer + ' sent a message to ' + mailbox + '.',
      'Open it in EduRankAI: ' + p.threadLink,
      '',
      why + ' To change what is sent here, or to stop it: ' + p.settingsLink,
    ].join('\n');
    const html = boxHtml(paragraphsHtml([
      escapeHtml(writer) + ' sent a message to ' + escapeHtml(mailbox) + '.',
      linkHtml(p.threadLink, 'Open it in EduRankAI'),
      escapeHtml(why) + ' ' + linkHtml(p.settingsLink, 'Change what is sent here, or stop it'),
    ]));
    return {
      subject: oneLine('New message from ' + writer + ' in your EduRankAI mailbox', 200),
      text, html, messageId, inReplyTo: null, replyTo: writerAddress,
      fromName: fromLineName(p.fromName, p.fromEmail), fromIsWriter: true, headers,
    };
  }

  // A full copy: the message as it was written, below a short note of what this is.
  const subject = oneLine(p.subject, 500) || '(no subject)';
  const replyLine = writerAddress
    ? 'A reply from this mailbox goes to ' + writerAddress + ' from this mailbox\'s own address, unless you have set it up to send as ' + mailbox + '.'
    : 'Reply in EduRankAI to answer from ' + mailbox + '.';
  const attachLine = p.hasAttachments ? 'It has attachments. Open it in EduRankAI to see them.' : '';
  const noteText = [
    'A copy of a message in your EduRankAI mailbox (' + mailbox + ').',
    'Open it in EduRankAI: ' + p.threadLink,
    replyLine,
    attachLine,
    'To change what is sent here, or to stop it: ' + p.settingsLink,
  ].filter(Boolean).join('\n');
  const original = String(p.bodyText || '').trim()
    ? String(p.bodyText)
    : htmlToPlainText(p.bodyHtml || '');
  const text = noteText + '\n' + RULE_TEXT + '\n' + 'From: ' + writer + (writerAddress && writerAddress !== writer ? ' <' + writerAddress + '>' : '')
    + '\n\n' + original;

  const cleanHtml = String(p.bodyHtml || '').trim()
    ? sanitizeEmailHtmlString(p.bodyHtml, OUTBOUND)
    : '<div style="white-space:pre-wrap;font-family:Arial,Helvetica,sans-serif">' + escapeHtml(original) + '</div>';
  const note = boxHtml(paragraphsHtml([
    'A copy of a message in your EduRankAI mailbox (' + escapeHtml(mailbox) + ').',
    linkHtml(p.threadLink, 'Open it in EduRankAI'),
    escapeHtml(replyLine),
    attachLine ? escapeHtml(attachLine) : '',
    linkHtml(p.settingsLink, 'Change what is sent here, or stop it'),
  ].filter(Boolean)));
  const html = note + cleanHtml;

  const inReplyTo = isMessageId(p.inReplyTo) ? printable(p.inReplyTo).trim() : null;
  if (inReplyTo) headers['References'] = inReplyTo;
  return {
    subject, text, html, messageId, inReplyTo, replyTo: writerAddress,
    fromName: fromLineName(p.fromName, p.fromEmail), fromIsWriter: true, headers,
  };
}

/** The message that carries a code. It names what the code confirms, and what happens if it is ignored. */
export function codeMessage(code: string, mailbox: string): { subject: string; text: string; html: string } {
  const box = normalizeAddress(mailbox);
  const text = [
    'Your code is ' + code + '.',
    '',
    'Type it on the EduRankAI page where you asked for it, within ' + CODE_TTL_MINUTES + ' minutes. It confirms that this address may '
      + 'receive copies of the mail that reaches ' + box + '.',
    '',
    'If you did not ask for this, ignore this message. Nothing is sent here unless the code is typed.',
  ].join('\n');
  const html = boxHtml(paragraphsHtml([
    'Your code is <strong style="font-size:18px;letter-spacing:2px">' + escapeHtml(code) + '</strong>.',
    'Type it on the EduRankAI page where you asked for it, within ' + CODE_TTL_MINUTES + ' minutes. It confirms that this address may '
      + 'receive copies of the mail that reaches ' + escapeHtml(box) + '.',
    'If you did not ask for this, ignore this message. Nothing is sent here unless the code is typed.',
  ]));
  return { subject: 'Confirm this address for copies of your EduRankAI mail', text, html };
}

// ---- Tries -----------------------------------------------------------------------------------

/** What becomes of a copy after a failed try, given how many tries have now been made. */
export function afterFailure(attempts: number): { status: 'retry'; delayMinutes: number } | { status: 'failed' } {
  const n = Math.max(1, Math.floor(Number(attempts) || 0));
  if (n >= COPY_MAX_ATTEMPTS) return { status: 'failed' };
  const i = Math.min(n - 1, COPY_RETRY_MINUTES.length - 1);
  return { status: 'retry', delayMinutes: COPY_RETRY_MINUTES[i] };
}

/** The owner's daily number, read from a form: a whole number from 0 to MAX_DAILY_CAP, or a sentence. */
export function parseDailyCap(value: unknown): { ok: true; cap: number } | { ok: false; problem: string } {
  const s = printable(value).trim();
  if (!/^\d{1,5}$/.test(s)) return { ok: false, problem: 'Type a whole number of copies a day, from 0 to ' + MAX_DAILY_CAP + '.' };
  const n = Number(s);
  if (n > MAX_DAILY_CAP) return { ok: false, problem: 'That is more than ' + MAX_DAILY_CAP + ' a day. Type a smaller number.' };
  return { ok: true, cap: n };
}

export function isOutsideMode(value: unknown): value is OutsideMode {
  return value === 'full' || value === 'notice';
}

export function isCopyMode(value: unknown): value is CopyMode {
  return value === 'full' || value === 'notice';
}

// ---- Wording ---------------------------------------------------------------------------------

export type Tone = 'ok' | 'warn' | 'bad' | 'muted';

/** What a copy line says. */
export function copyStatusWording(status: unknown, reason: unknown): { label: string; tone: Tone } {
  const s = String(status == null ? '' : status);
  if (s === 'sent') return { label: 'Sent', tone: 'ok' };
  if (s === 'sending') return { label: 'Being sent', tone: 'warn' };
  if (s === 'retry') return { label: 'Not sent yet, trying again', tone: 'warn' };
  if (s === 'failed') return { label: 'Not sent', tone: 'bad' };
  if (s === 'skipped') return { label: skipWording(reason), tone: 'muted' };
  return { label: s ? 'Recorded as ' + s : 'No state recorded', tone: 'muted' };
}

export function skipWording(reason: unknown): string {
  const r = String(reason == null ? '' : reason);
  if (r === 'own-copy') return 'Not copied: it was a copy itself';
  if (r === 'mail-system') return 'Not copied: a mail server\'s own message';
  if (r === 'own-address') return 'Not copied: it came from the personal address';
  if (r === 'own-message') return 'Not copied: written by this person';
  if (r === 'moved') return 'Not copied: moved out of the inbox first';
  if (r === 'turned-off') return 'Not copied: copies were turned off';
  if (r === 'mailbox-closed') return 'Not copied: the mailbox had closed';
  if (r === 'mailbox-suspended') return 'Not copied: the mailbox was switched off';
  return 'Not copied';
}

export function kindWording(kind: unknown): string {
  return kind === 'full' ? 'Copy' : kind === 'notice' ? 'Notice' : 'Not decided';
}

export interface DestinationFacts {
  address: string | null;
  verifiedAt: unknown;
  enabled: boolean;
  pendingAddress: string | null;
  closedAt: unknown;
}

export type DestinationState = 'none' | 'pending' | 'on' | 'off' | 'closed';

/** Where a person's copies stand. A code waiting takes precedence over everything but the copies going out. */
export function destinationState(d: DestinationFacts | null): DestinationState {
  if (!d) return 'none';
  const verified = !!d.address && !!d.verifiedAt;
  if (verified && d.closedAt) return d.pendingAddress ? 'pending' : 'closed';
  if (verified && d.enabled) return 'on';
  if (d.pendingAddress) return 'pending';
  if (verified) return 'off';
  return 'none';
}

const IST = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** A time as people here read it. */
export function istStamp(at: unknown): string {
  const d = at instanceof Date ? at : new Date(String(at == null ? '' : at));
  if (isNaN(d.getTime())) return 'an unknown time';
  return IST.format(d) + ' IST';
}

// src/lib/mail-notices-rule.ts — EACH PERSON'S EDURANKAI NOTICES AT THEIR PERSONAL ADDRESS AS WELL: THE RULES.
// Pure: no database, no network.
//
// The owner, 2026-12-31 (docs/enterprise-os/PERSONAL_MAILBOX_SPECIFICATION.md, PM-3): every official notice should
// reach both the person's EduRankAI account and their personal mailbox, each on its own, and a confidential one by
// a link that needs sign-in, never with what it says. This is that for the notices in the bell (the notifications
// table, written by notifyUser() in src/lib/notify.ts and sendPushToUser() in src/lib/push.ts), for each person
// whose copies of mail are on (src/lib/mail-copies.ts): the same confirmed address, the same run, the same daily
// number. The engine is src/lib/mail-notices.ts and the record src/lib/mail-notices-schema.ts.
//
// TWO FORMS.
//   whole   the notice's title and text, with a link to it in EduRankAI. Only for the kinds WHOLE_TYPES and
//           WHOLE_PATHS name: routine work whose words may sit in a personal mailbox.
//   notice  that a notice is waiting, with a link to the notifications page, which needs sign-in. Nothing about it:
//           not its kind, not its title, not where it leads. Everything else goes this way: the kinds the
//           NOTICE_ONLY lists name (health and counselling, conduct, appeals, safety, leave, pay and money,
//           approvals and decisions about people, help requests, identity papers), and every kind on no list at
//           all, which is how a kind added later starts until somebody decides otherwise here, with its test.
// A person who chose notices only for their mail gets only the second form here too.
//
// NEVER SENT. A notice that announces mail, because the mail itself is copied; and what is not a notice to one
// person about their work: posts in discussion channels, the activity roll-up, and learning nudges.
//
// A notice is sent with a message id that starts as a copy's does (COPY_ID_PREFIX), so one that comes back into
// EduRankAI, by a forwarding rule or a reply, is never copied out again.
//
// Declared as functions and constants at the top, in the order they are used: `const` is not hoisted.
import { metaFor } from '@/lib/notification-catalog';
import {
  COPY_ID_PREFIX, RULE_TEXT, boxHtml, escapeHtml, istStamp, linkHtml, normalizeAddress, oneLine, paragraphsHtml,
  printable, type CopyMode, type Tone,
} from '@/lib/mail-copies-rule';

/** The owner's switch, in the catalogue in src/lib/feature-flags.ts. */
export const NOTICES_SWITCH = 'mailPersonalNotices';
/** Where a person reads their notices. It needs sign-in; every notice-only message links here and nowhere else. */
export const NOTIFICATIONS_PAGE = '/portal/notifications';
/** A notice older than this when the sender reaches it is not sent. It stays in EduRankAI. */
export const NOTICE_WINDOW_HOURS = 48;
/**
 * Notices sent to one person in any 24 hours. Within PER_PERSON_DAILY_CAP, which counts copies and notices
 * together, so a day of notices never leaves anyone's mail waiting.
 */
export const NOTICE_PER_PERSON_DAILY_CAP = 30;
/** The start of the message id of every notice. It begins as a copy's does, so a notice is recognised as ours. */
export const NOTICE_ID_PREFIX = COPY_ID_PREFIX + 'notice.';

/** What notices may use of the owner's daily number in any 24 hours: half of it, rounded down, so mail keeps room. */
export function noticeDailyCap(dailyCap: number): number {
  const n = Math.floor(Number(dailyCap) || 0);
  return n > 0 ? Math.floor(n / 2) : 0;
}

// ---- Which notices go, and how ----------------------------------------------------------------

/** Kinds that announce mail. The mail itself is copied, so the notice would be the same message twice. */
export const MAIL_NOTICE_TYPES: readonly string[] = Object.freeze(['inbound_mail']);
/** The two mailboxes themselves: a notice that leads to one of them announces mail, whatever its kind. */
export const MAIL_NOTICE_PATHS: readonly string[] = Object.freeze(['/portal/employee/mail', '/admin/mail']);
/** Not a notice to one person about their work. Never sent, and never recorded: the look leaves them out. */
export const NOT_A_NOTICE_TYPES: readonly string[] = Object.freeze([
  // A post in a discussion channel, which reaches every member of staff who can read it.
  'chat_message',
  // The periodic roll-up of routine platform activity.
  'activity_digest',
  // Learning nudges and friends.
  'daily_done', 'streak_at_risk', 'friend_joined',
]);
/** Both never-sent lists together: the look names these to the database so it does not return them. */
export const NEVER_SENT_TYPES: readonly string[] = Object.freeze([...MAIL_NOTICE_TYPES, ...NOT_A_NOTICE_TYPES]);

/**
 * Never whole, whatever else says so. Named so that a kind added to the whole lists later cannot carry one of these
 * out with what it says.
 */
export const NOTICE_ONLY_TYPES: readonly string[] = Object.freeze([
  // Conduct, moderation, appeals, safety, and somebody locked out asking for help with their papers.
  'hr_notice', 'content_warning', 'sos_alert', 'signin_help_request', 'activity_alert',
  // The generic kind health and counselling notices use, direct messages, the help inbox and help tickets.
  'message', 'dm', 'dm_message', 'help_message', 'helpdesk',
  // Leave.
  'leave', 'leave_request', 'leave_decision',
  // Approvals and their outcomes, which name the person waiting and what they asked for.
  'workflow_approval', 'workflow_settled', 'completion_review',
  // Pay and money.
  'payroll_run', 'expense_claim', 'withdrawal_decision', 'withdrawal_paid', 'bank_account', 'loan_decision',
  'loan_cleared', 'invoice_paid', 'payment_effect_failed', 'credit_debit_stranded', 'tool_pass_stranded',
  'paid_application_stuck', 'duplicate_application_fee', 'partnership_starter_paid', 'partner_payout_request',
  'procurement_update', 'samarth_payment',
  // A document shared with one person.
  'document_shared',
]);
/** Families of kinds named by their start, such as partner_payout_paid and fee_waiver_approved. All money. */
export const NOTICE_ONLY_TYPE_PREFIXES: readonly string[] = Object.freeze([
  'partner_payout_', 'fee_waiver_', 'course_fee_waiver_', 'intl_payment_',
]);
/** Pages whose notices are never whole, whatever their kind: a notice leading here is about one of these. */
export const NOTICE_ONLY_PATHS: readonly string[] = Object.freeze([
  // Health and counselling.
  '/portal/wellness', '/admin/wellness',
  // Conduct and appeals.
  '/portal/employee/conduct', '/admin/hr/warnings', '/portal/appeals', '/admin/appeals',
  // Safety, face data, and joining papers (identity documents).
  '/admin/sos', '/portal/face-data', '/portal/onboarding',
  // Leave.
  '/portal/employee/leave', '/admin/hr/leave',
  // Pay and money.
  '/portal/employee/wallet', '/portal/employee/loans', '/portal/employee/expenses', '/portal/employee/payslips',
  '/admin/finance', '/portal/course-waivers', '/admin/course-waivers', '/portal/requests',
  // What is said about a person, and decisions about people.
  '/portal/employee/feedback', '/portal/employee/performance', '/portal/manager/sign-ins', '/portal/approvals',
  '/admin/hr/separation', '/admin/hr/contracts', '/admin/hr/promotions', '/admin/hr/transfers',
  // Help.
  '/portal/employee/support', '/admin/helpdesk', '/admin/help',
]);

/** Sent whole: routine work. Each was read for what its title and text say before it went on this list. */
export const WHOLE_TYPES: readonly string[] = Object.freeze([
  // The owner's own test notice, from /admin/notifications.
  'test',
  // Recruitment, to the people who hire.
  'new_application', 'application', 'application_status', 'offer', 'offer_extended', 'offer_signed',
  'offer_declined', 'interview_scheduled', 'ai_interview_completed', 'test_submitted',
  // To an applicant, about their own application.
  'applicant_offer', 'applicant_status_change', 'applicant_task_deadline',
  // Work: daily reports, things issued, joining.
  'daily_report_filed', 'daily_report_reviewed', 'asset_issued', 'hire',
  // Learning.
  'lms_enrolment', 'course_completed', 'certificate_issued',
  // Institutions and new accounts.
  'new_hei_submission', 'hei_truth_report', 'new_user',
]);
/** Pages whose notices go whole, whatever their kind: company announcements and thanks, and courses. */
export const WHOLE_PATHS: readonly string[] = Object.freeze(['/portal/feed/company', '/portal/employee/learning']);

/** A notice's kind as it is compared: printable, trimmed, lower case, at most 80 characters. */
export function noticeType(value: unknown): string {
  return printable(value).trim().toLowerCase().slice(0, 80);
}

/**
 * The page a notice leads to, as it is compared: its path alone, without its query or fragment, in lower case,
 * with no slash at the end. Null when it is not a plain path on this site: a full address, a path with a double
 * slash, a backslash, a percent sign or a dot segment in it.
 */
export function noticePath(value: unknown): string | null {
  const s = printable(value).trim();
  if (!s || s.length > 500 || s[0] !== '/') return null;
  const path = s.split(/[?#]/)[0].toLowerCase();
  if (path.indexOf('//') >= 0 || /[\\%\s]/.test(path) || /\/\.\.?(\/|$)/.test(path)) return null;
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** Whether a path is a page or below it: '/admin/sos' and '/admin/sos/1', never '/admin/sosx'. */
export function pathUnder(path: string, page: string): boolean {
  return path === page || path.startsWith(page + '/');
}

export function isNoticeOnlyType(type: string): boolean {
  if (NOTICE_ONLY_TYPES.indexOf(type) >= 0) return true;
  for (const p of NOTICE_ONLY_TYPE_PREFIXES) if (type.startsWith(p)) return true;
  return false;
}

export type NoticeClass = 'mail' | 'not-a-notice' | 'notice' | 'full';

/**
 * Which of the four a notice is, from its kind and the page it leads to. The order is the rule: never sent first,
 * then never whole, then whole; anything else, and any notice whose link is not a plain path here, is a notice.
 */
export function classifyNotice(type: unknown, actionUrl: unknown): NoticeClass {
  const t = noticeType(type);
  const raw = printable(actionUrl).trim();
  const path = raw ? noticePath(raw) : null;
  if (MAIL_NOTICE_TYPES.indexOf(t) >= 0 || (path !== null && MAIL_NOTICE_PATHS.indexOf(path) >= 0)) return 'mail';
  if (NOT_A_NOTICE_TYPES.indexOf(t) >= 0) return 'not-a-notice';
  if (raw && path === null) return 'notice';
  if (isNoticeOnlyType(t)) return 'notice';
  if (path !== null && NOTICE_ONLY_PATHS.some((p) => pathUnder(path, p))) return 'notice';
  if (WHOLE_TYPES.indexOf(t) >= 0) return 'full';
  if (path !== null && WHOLE_PATHS.some((p) => pathUnder(path, p))) return 'full';
  return 'notice';
}

export type NoticeForm = 'full' | 'notice';

/** Why a notice was not sent, as stored. */
export type NoticeSkipReason =
  | 'mail-notice'
  | 'not-a-notice'
  | 'switched-off'
  | 'turned-off'
  | 'mailbox-closed'
  | 'mailbox-suspended'
  | 'gone';

export type NoticeDecision =
  | { send: false; reason: NoticeSkipReason }
  | { send: true; form: NoticeForm; why: 'person' | 'kind' | null };

/** Whether a notice reaching this person goes to their personal address, and in which form. */
export function decideNotice(n: { type: unknown; actionUrl: unknown }, ctx: { mode: CopyMode }): NoticeDecision {
  const c = classifyNotice(n.type, n.actionUrl);
  if (c === 'mail') return { send: false, reason: 'mail-notice' };
  if (c === 'not-a-notice') return { send: false, reason: 'not-a-notice' };
  if (c === 'notice') return { send: true, form: 'notice', why: 'kind' };
  if (ctx.mode === 'notice') return { send: true, form: 'notice', why: 'person' };
  return { send: true, form: 'full', why: null };
}

/**
 * Where a whole notice links: its own page, query and all, when that is a plain path on this site; otherwise the
 * notifications page. A notice-only message always links to the notifications page, so not even where a notice
 * leads is told.
 */
export function noticeTarget(actionUrl: unknown): string {
  const s = printable(actionUrl).trim();
  if (!s || noticePath(s) === null || /[\s<>"'\\]/.test(s)) return NOTIFICATIONS_PAGE;
  return s;
}

/** Whether a notice of this kind is marked critical in the catalogue: the only thing a notice-only message adds. */
export function isUrgentNotice(type: unknown): boolean {
  return metaFor(noticeType(type)).priority === 'critical';
}

export function noticeMessageId(noticeId: string, domain: string): string {
  return '<' + NOTICE_ID_PREFIX + String(noticeId) + '@' + String(domain || 'edurankai.in') + '>';
}

/** A notice's text as lines: each printable and single-spaced, at most forty of them. */
export function noticeLines(value: unknown): string[] {
  const s = String(value == null ? '' : value).slice(0, 4000);
  return s.split(/\r?\n/).map((l) => oneLine(l, 1000)).filter(Boolean).slice(0, 40);
}

export interface NoticeInput {
  /** The record of this send, whose id names the message. */
  noticeId: string;
  domain: string;
  /** The person's EduRankAI address. */
  mailbox: string;
  title: string | null;
  body: string | null;
  type: string | null;
  /** The notice's own page, as a full address (a whole notice only). */
  actionLink: string;
  /** The notifications page, as a full address. */
  notificationsLink: string;
  /** The person's copies page, where what is sent is changed or stopped. */
  settingsLink: string;
  /** When the notice reached EduRankAI. */
  postedAt: unknown;
  /** Why a notice-only message is one: the person chose notices only, or the kind stays in EduRankAI. */
  why: 'person' | 'kind' | null;
}

export interface NoticeMessage {
  subject: string;
  text: string;
  html: string;
  messageId: string;
  /** The person's own EduRankAI mailbox, so a reply written in the personal mailbox goes back to them alone. */
  replyTo: string | null;
  /** The name in the From line; the address is always the company's sending address. */
  fromName: string;
  headers: Record<string, string>;
}

export const NOTICE_FROM_NAME = 'EduRankAI Notices';

/** The message a notice is sent as, whole or as a notice that something is waiting. */
export function buildNotice(form: NoticeForm, p: NoticeInput): NoticeMessage {
  const headers: Record<string, string> = {
    // No out-of-office reply to a notice, from any mailbox that honours these (RFC 3834 and its older cousin).
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'All',
    'X-EduRankAI-Notice': form,
  };
  const mailbox = normalizeAddress(p.mailbox);
  const when = istStamp(p.postedAt);
  const reached = 'It reached your EduRankAI account' + (mailbox ? ' (' + mailbox + ')' : '') + ' at ' + when + '.';
  const base = { messageId: noticeMessageId(p.noticeId, p.domain), replyTo: mailbox || null, fromName: NOTICE_FROM_NAME, headers };

  if (form === 'notice') {
    const urgent = isUrgentNotice(p.type);
    const what = urgent ? 'An urgent notice' : 'A notice';
    const why = p.why === 'person'
      ? 'You chose to be told here only that something is waiting.'
      : 'Notices of this kind stay in EduRankAI: nothing about it is sent here, not what it is about and not what it says.';
    const first = what + ' is waiting for you in EduRankAI. ' + reached;
    const text = [
      first,
      'Sign in to read it: ' + p.notificationsLink,
      '',
      why + ' To change what is sent here, or to stop it: ' + p.settingsLink,
    ].join('\n');
    const html = boxHtml(paragraphsHtml([
      escapeHtml(first),
      linkHtml(p.notificationsLink, 'Sign in to read it'),
      escapeHtml(why) + ' ' + linkHtml(p.settingsLink, 'Change what is sent here, or stop it'),
    ]));
    return { ...base, subject: what + ' is waiting for you in EduRankAI', text, html };
  }

  const title = oneLine(p.title, 200) || 'A notice in EduRankAI';
  const lines = noticeLines(p.body);
  const text = [
    title,
    ...(lines.length ? ['', ...lines] : []),
    '',
    'Open it in EduRankAI: ' + p.actionLink,
    reached,
    RULE_TEXT,
    'A copy of a notice in EduRankAI, sent to the personal address you confirmed. To change what is sent here, or to stop it: ' + p.settingsLink,
  ].join('\n');
  const html = boxHtml(paragraphsHtml([
    '<strong>' + escapeHtml(title) + '</strong>',
    ...lines.map(escapeHtml),
    linkHtml(p.actionLink, 'Open it in EduRankAI'),
    escapeHtml(reached),
  ])) + boxHtml(paragraphsHtml([
    'A copy of a notice in EduRankAI, sent to the personal address you confirmed.',
    linkHtml(p.settingsLink, 'Change what is sent here, or stop it'),
  ]));
  return { ...base, subject: title, text, html };
}

// ---- Wording ---------------------------------------------------------------------------------

export function noticeSkipWording(reason: unknown): string {
  const r = String(reason == null ? '' : reason);
  if (r === 'mail-notice') return 'Not sent: it announced mail, which is copied itself';
  if (r === 'not-a-notice') return 'Not sent: not a notice, such as a channel post or a learning reminder';
  if (r === 'switched-off') return 'Not sent: notices to personal addresses were switched off';
  if (r === 'turned-off') return 'Not sent: copies were turned off';
  if (r === 'mailbox-closed') return 'Not sent: the mailbox had closed';
  if (r === 'mailbox-suspended') return 'Not sent: the mailbox was switched off';
  if (r === 'gone') return 'Not sent: the notice was deleted first';
  return 'Not sent';
}

/** What a notice line says. */
export function noticeStatusWording(status: unknown, reason: unknown): { label: string; tone: Tone } {
  const s = String(status == null ? '' : status);
  if (s === 'sent') return { label: 'Sent', tone: 'ok' };
  if (s === 'sending') return { label: 'Being sent', tone: 'warn' };
  if (s === 'retry') return { label: 'Not sent yet, trying again', tone: 'warn' };
  if (s === 'failed') return { label: 'Not sent', tone: 'bad' };
  if (s === 'skipped') return { label: noticeSkipWording(reason), tone: 'muted' };
  return { label: s ? 'Recorded as ' + s : 'No state recorded', tone: 'muted' };
}

export function noticeFormWording(form: unknown): string {
  return form === 'full' ? 'Whole notice' : form === 'notice' ? 'Notice only' : 'Not decided';
}

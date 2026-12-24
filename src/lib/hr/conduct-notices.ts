// src/lib/hr/conduct-notices.ts — FORMAL WARNINGS: written, delivered, answered and appealed.
//
// WHAT WAS MISSING. HR could record a conduct flag against somebody (src/lib/hr-flags.ts) and that was
// all: the flag sat on an admin page, the person was never told, and they had nowhere to answer or
// appeal. The policy promises the opposite: every warning in writing, a right to reply and a right to
// appeal within seven days. The flag table also had no creator that runs in production.
//
// WHAT A NOTICE IS. A letter to one person about one matter: what happened, which standard it breaks,
// what must change and by when. Issuing it records the flag (so the three-strike rule still counts),
// notifies the person, and opens a page where they read it, acknowledge it, reply and appeal.
//
// RULES THAT HOLD EVERYWHERE IN THIS FILE
//   - acknowledging is not agreeing, and the person is told so;
//   - an issued notice is never edited. It is withdrawn, with a reason, and stays on the record;
//   - an appeal is decided by somebody other than the person who issued the notice;
//   - a notice is visible to the person it names and to people who may manage employee records.
//
// NOT CREATED ON A REQUEST IN PRODUCTION. "Create module tables" on /admin/setup creates it, or by
// hand: psql -v ON_ERROR_STOP=1 -f db/hr-conduct-schema.sql
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { ensureBatch } from '@/lib/ensure-once';
import { logAudit } from '@/lib/audit';
import { civilToday } from '@/lib/page-safety';
import { BRAND, esc, longDate } from '@/lib/hr/brand-doc';
import { BREACH_TYPES, ensureFlagsSchema, raiseFlag, type BreachType } from '@/lib/hr-flags';

export const CONDUCT_DDL = `
CREATE TABLE IF NOT EXISTS hr_conduct_notices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref               TEXT NOT NULL UNIQUE,
  employee_id       UUID NOT NULL,
  flag_id           UUID,
  kind              TEXT NOT NULL,
  breach_type       TEXT NOT NULL,
  subject           TEXT NOT NULL,
  what_happened     TEXT NOT NULL,
  what_must_change  TEXT NOT NULL,
  change_by         DATE,
  status            TEXT NOT NULL DEFAULT 'issued',
  issued_by         UUID,
  issued_by_name    TEXT NOT NULL,
  issued_by_title   TEXT,
  issued_on         DATE NOT NULL DEFAULT CURRENT_DATE,
  read_at           TIMESTAMPTZ,
  acknowledged_at   TIMESTAMPTZ,
  reply             TEXT,
  replied_at        TIMESTAMPTZ,
  appeal            TEXT,
  appealed_at       TIMESTAMPTZ,
  appeal_outcome    TEXT,
  appeal_reason     TEXT,
  appeal_decided_by UUID,
  appeal_decided_by_name TEXT,
  appeal_decided_at TIMESTAMPTZ,
  withdrawn_reason  TEXT,
  withdrawn_by_name TEXT,
  withdrawn_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_conduct_emp_idx ON hr_conduct_notices (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_conduct_open_idx ON hr_conduct_notices (status, created_at DESC);
`;

export async function ensureConductSchema(): Promise<void> {
  await ensureFlagsSchema();
  await ensureBatch('hr_conduct_notices_v1', CONDUCT_DDL);
}

export const NOT_SET_UP = 'Warnings are not set up on this database. Open /admin/setup and press "Create module tables".';

/** Days somebody has to appeal, from the Recruitment and Work Policy (Rights and appeals). */
export const APPEAL_DAYS = 7;

export const NOTICE_KINDS = [
  { key: 'advisory', label: 'Advisory note', title: 'Advisory note', lead: 'This note records a concern early, so it can be put right. It is not a formal warning.' },
  { key: 'written', label: 'Written warning', title: 'Written warning', lead: 'This is a formal written warning. It is kept on your record.' },
  { key: 'final', label: 'Final warning', title: 'Final written warning', lead: 'This is a final written warning. A further breach can end your engagement.' },
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number]['key'];
export const noticeKind = (k: string) => NOTICE_KINDS.find((x) => x.key === k) || NOTICE_KINDS[1];

export const APPEAL_OUTCOMES = [
  { key: 'upheld', label: 'The warning stands' },
  { key: 'modified', label: 'The warning is reduced' },
  { key: 'overturned', label: 'The warning is cancelled' },
] as const;

const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');
const isMissing = (e: any): boolean => String(e?.cause?.code || e?.code) === '42P01';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: any): string => (!v ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const iso = (v: any): string => (v ? new Date(v).toISOString() : '');
const s = (v: unknown): string => String(v ?? '').trim();
const auditFail = (e: any) => console.error('[conduct] audit', why(e));

export interface NoticeInput {
  employeeId: string; kind: string; breachType: string; subject: string;
  whatHappened: string; whatMustChange: string; changeBy: string; issuerTitle: string;
}

/** PURE. What is missing from a warning. A vague one cannot be answered, defended or appealed. */
export function noticeProblems(i: NoticeInput, today: string): string[] {
  const p: string[] = [];
  if (!UUID.test(s(i.employeeId))) p.push('Choose who it is for.');
  if (!NOTICE_KINDS.some((k) => k.key === i.kind)) p.push('Choose the kind of notice.');
  if (!Object.prototype.hasOwnProperty.call(BREACH_TYPES, i.breachType)) p.push('Choose which standard was broken.');
  if (s(i.subject).length < 5) p.push('Give it a subject.');
  if (s(i.whatHappened).length < 30) p.push('Say what happened, with the date and the facts, in at least 30 characters.');
  if (s(i.whatMustChange).length < 15) p.push('Say what must change.');
  if (s(i.changeBy) && (!DATE.test(s(i.changeBy)) || s(i.changeBy) < today)) p.push('The date to put it right by must be today or later.');
  return p;
}

export interface Notice {
  id: string; ref: string; employeeId: string; employeeName: string; employeeCode: string; designation: string; employeeEmail: string; employeeUserId: string;
  kind: NoticeKind; breachType: string; breachLabel: string; breachLevel: number;
  subject: string; whatHappened: string; whatMustChange: string; changeBy: string;
  status: 'issued' | 'withdrawn'; issuedBy: string; issuedByName: string; issuedByTitle: string; issuedOn: string;
  readAt: string; acknowledgedAt: string; reply: string; repliedAt: string;
  appeal: string; appealedAt: string; appealOutcome: string; appealReason: string; appealDecidedByName: string; appealDecidedAt: string;
  withdrawnReason: string; withdrawnByName: string; withdrawnAt: string; createdAt: string;
}

function toNotice(r: any): Notice {
  const spec = (BREACH_TYPES as Record<string, { label: string; level: number }>)[s(r.breach_type)];
  return {
    id: s(r.id), ref: s(r.ref), employeeId: s(r.employee_id), employeeName: s(r.full_name), employeeCode: s(r.employee_code), designation: s(r.designation),
    employeeEmail: s(r.email), employeeUserId: s(r.user_id),
    kind: noticeKind(s(r.kind)).key, breachType: s(r.breach_type), breachLabel: spec ? spec.label : s(r.breach_type), breachLevel: spec ? spec.level : 1,
    subject: s(r.subject), whatHappened: s(r.what_happened), whatMustChange: s(r.what_must_change), changeBy: day(r.change_by),
    status: r.status === 'withdrawn' ? 'withdrawn' : 'issued', issuedBy: s(r.issued_by), issuedByName: s(r.issued_by_name), issuedByTitle: s(r.issued_by_title), issuedOn: day(r.issued_on),
    readAt: iso(r.read_at), acknowledgedAt: iso(r.acknowledged_at), reply: s(r.reply), repliedAt: iso(r.replied_at),
    appeal: s(r.appeal), appealedAt: iso(r.appealed_at), appealOutcome: s(r.appeal_outcome), appealReason: s(r.appeal_reason), appealDecidedByName: s(r.appeal_decided_by_name), appealDecidedAt: iso(r.appeal_decided_at),
    withdrawnReason: s(r.withdrawn_reason), withdrawnByName: s(r.withdrawn_by_name), withdrawnAt: iso(r.withdrawn_at), createdAt: iso(r.created_at),
  };
}

/** PURE. Where a notice stands, in the words both sides see. */
export function noticeState(n: Pick<Notice, 'status' | 'appealOutcome' | 'appealedAt' | 'acknowledgedAt' | 'readAt'>): { key: string; label: string } {
  if (n.status === 'withdrawn') return { key: 'withdrawn', label: 'Withdrawn' };
  if (n.appealOutcome === 'overturned') return { key: 'cancelled', label: 'Cancelled on appeal' };
  if (n.appealedAt && !n.appealOutcome) return { key: 'appealed', label: 'Appeal to decide' };
  if (n.appealOutcome) return { key: 'decided', label: n.appealOutcome === 'modified' ? 'Reduced on appeal' : 'Stands after appeal' };
  if (n.acknowledgedAt) return { key: 'acknowledged', label: 'Acknowledged' };
  if (n.readAt) return { key: 'read', label: 'Read' };
  return { key: 'sent', label: 'Not opened' };
}

/** PURE. The last day an appeal can be made: seven days after the person first opened the notice. */
export function appealClosesOn(n: Pick<Notice, 'issuedOn' | 'readAt'>): string {
  const d = new Date((n.readAt ? n.readAt.slice(0, 10) : n.issuedOn) + 'T00:00:00Z');
  if (isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + APPEAL_DAYS);
  return d.toISOString().slice(0, 10);
}

/** PURE. An unopened notice has no deadline yet; opening it starts the seven days. */
export function mayAppeal(n: Pick<Notice, 'status' | 'kind' | 'appealedAt' | 'issuedOn' | 'readAt'>, today: string): boolean {
  return n.status === 'issued' && n.kind !== 'advisory' && !n.appealedAt && (!n.readAt || today <= appealClosesOn(n));
}

export type Read<T> = { ok: true; value: T } | { ok: false; error: string };
const SELECT = () => sql`SELECT n.*, e.full_name, e.employee_code, e.designation, e.email, e.user_id FROM hr_conduct_notices n LEFT JOIN hr_employees e ON e.id = n.employee_id`;

async function read(q: any): Promise<Read<Notice[]>> {
  try {
    return { ok: true, value: rows(await db.execute(q)).map(toNotice) };
  } catch (e: any) {
    if (isMissing(e)) return { ok: false, error: NOT_SET_UP };
    console.error('[conduct] read failed:', why(e));
    return { ok: false, error: 'Warnings could not be read just now.' };
  }
}

export function listNotices(opts: { employeeId?: string; limit?: number } = {}): Promise<Read<Notice[]>> {
  const one = UUID.test(s(opts.employeeId)) ? sql`WHERE n.employee_id = ${s(opts.employeeId)}::uuid` : sql``;
  return read(sql`${SELECT()} ${one} ORDER BY n.created_at DESC LIMIT ${Math.min(Math.max(Number(opts.limit) || 200, 1), 500)}`);
}

export async function getNotice(id: string): Promise<Read<Notice | null>> {
  if (!UUID.test(s(id))) return { ok: true, value: null };
  const r = await read(sql`${SELECT()} WHERE n.id = ${s(id)}::uuid LIMIT 1`);
  return r.ok ? { ok: true, value: r.value[0] || null } : r;
}

/** Notices this person has not acknowledged, for the reminder on their home page. Zero on any failure. */
export async function openNoticeCount(employeeId: string): Promise<number> {
  if (!UUID.test(s(employeeId))) return 0;
  try {
    return Number(rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM hr_conduct_notices
       WHERE employee_id = ${s(employeeId)}::uuid AND status = 'issued' AND acknowledged_at IS NULL`))[0]?.n) || 0;
  } catch (e: any) {
    if (!isMissing(e)) console.error('[conduct] count failed:', why(e));
    return 0;
  }
}

function makeRef(today: string): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'ERA-WN-' + today.slice(0, 4) + '-' + Array.from(b, (x) => abc[x % abc.length]).join('');
}

/**
 * Tell one person something is waiting for them. The message never says what the matter is: a lock
 * screen and an inbox are both places other people look.
 */
async function tell(userId: string, email: string, name: string, title: string, body: string, path: string): Promise<boolean> {
  let told = false;
  if (userId) {
    try {
      const { sendPushToUser } = await import('@/lib/push');
      await sendPushToUser(userId, { type: 'hr_notice', title, body, url: path, tag: 'hr-notice' } as any);
      told = true;
    } catch (e: any) { console.error('[conduct] push failed:', why(e)); }
  }
  if (email) {
    try {
      const { sendEmail, brandedEmail } = await import('@/lib/email');
      const { publicUrl } = await import('@/lib/public-origin');
      const r = await sendEmail({
        to: email, subject: title,
        html: brandedEmail({
          preheader: title, heading: title,
          body: '<p>Dear ' + esc(name.split(/\s+/)[0] || 'colleague') + ',</p><p>' + esc(body) + '</p>',
          ctaText: 'Open it in your portal', ctaUrl: publicUrl(path),
        }),
      });
      told = told || r.ok;
    } catch (e: any) { console.error('[conduct] email failed:', why(e)); }
  }
  return told;
}

export type IssueResult =
  | { ok: true; id: string; ref: string; told: boolean; escalated: boolean; note: string }
  | { ok: false; error: string };

/**
 * ISSUE A WARNING. The notice is written first and the flag after it, because the notice is what the
 * person is told; an advisory records no flag, so it never counts toward three strikes. Telling them
 * is separate and reported: a saved notice nobody was told about is said out loud.
 */
export async function issueNotice(i: NoticeInput, by: { id: string; name: string }): Promise<IssueResult> {
  const today = civilToday();
  const problems = noticeProblems(i, today);
  if (problems.length) return { ok: false, error: problems.join(' ') };
  try {
    await ensureConductSchema();
    const emp = rows(await db.execute(sql`SELECT id, full_name, email, user_id, is_active FROM hr_employees WHERE id = ${i.employeeId}::uuid LIMIT 1`))[0];
    if (!emp) return { ok: false, error: 'That person’s record could not be found. Nothing was issued.' };
    if (emp.is_active === false) return { ok: false, error: 'That record is closed, so a warning cannot be issued on it.' };
    if (emp.user_id && s(emp.user_id) === by.id) return { ok: false, error: 'You cannot issue a warning to yourself.' };
    const ref = makeRef(today);
    const made = rows(await db.execute(sql`
      INSERT INTO hr_conduct_notices (ref, employee_id, kind, breach_type, subject, what_happened, what_must_change, change_by, issued_by, issued_by_name, issued_by_title, issued_on)
      VALUES (${ref}, ${i.employeeId}::uuid, ${i.kind}, ${i.breachType}, ${s(i.subject).slice(0, 200)}, ${s(i.whatHappened).slice(0, 6000)}, ${s(i.whatMustChange).slice(0, 4000)},
              ${s(i.changeBy) || null}::date, ${by.id}::uuid, ${by.name.slice(0, 200)}, ${s(i.issuerTitle).slice(0, 200) || null}, ${today}::date)
      RETURNING id`))[0];
    const id = s(made?.id);
    let escalated = false;
    let note = '';
    if (i.kind !== 'advisory') {
      const f = await raiseFlag({
        employeeId: i.employeeId, breachType: i.breachType as BreachType,
        description: s(i.subject) + ': ' + s(i.whatHappened).slice(0, 3000),
        actionTaken: noticeKind(i.kind).label + ' ' + ref, flaggedByUserId: by.id, flaggedByName: by.name,
      });
      if (f.ok) {
        escalated = !!f.autoEscalated;
        await db.execute(sql`UPDATE hr_conduct_notices SET flag_id = ${f.flagId || null}::uuid WHERE id = ${id}::uuid`);
      } else {
        note = 'The conduct flag was not recorded: ' + (f.error || 'unknown reason') + '.';
      }
    }
    await logAudit({ userId: by.id, action: 'hr.conduct.issued', entity: 'hr_conduct_notice', entityId: id, diff: { ref, employeeId: i.employeeId, kind: i.kind, breachType: i.breachType } }).catch(auditFail);
    const told = await tell(s(emp.user_id), s(emp.email), s(emp.full_name), noticeKind(i.kind).title + ' from HR',
      'HR has sent you a notice that needs your attention. Open it to read it and reply.', '/portal/employee/conduct/' + id);
    if (!told) note = (note + ' The person could not be notified: no sign-in is linked to the record and the email was not accepted. Tell them yourself.').trim();
    return { ok: true, id, ref, told, escalated, note };
  } catch (e: any) {
    if (isMissing(e)) return { ok: false, error: NOT_SET_UP };
    console.error('[conduct] issue failed:', why(e));
    return { ok: false, error: 'The warning was not issued: ' + why(e) };
  }
}

export type Act = { ok: true; message: string } | { ok: false; error: string };
const GONE: Act = { ok: false, error: 'That could not be saved. Reload the page and try again.' };

/** Opening a notice starts the appeal period. Bound to the person's OWN record id, like every write below. */
export async function markRead(id: string, employeeId: string): Promise<void> {
  if (!UUID.test(id) || !UUID.test(employeeId)) return;
  try {
    await db.execute(sql`UPDATE hr_conduct_notices SET read_at = NOW() WHERE id = ${id}::uuid AND employee_id = ${employeeId}::uuid AND read_at IS NULL`);
  } catch (e: any) { console.error('[conduct] read stamp failed:', why(e)); }
}

export async function respond(id: string, employeeId: string, action: 'acknowledge' | 'reply' | 'appeal', text: string, userId: string): Promise<Act> {
  const t = s(text).slice(0, 6000);
  if (action !== 'acknowledge' && t.length < 10) return { ok: false, error: action === 'appeal' ? 'Say why you are appealing.' : 'Write your reply first.' };
  const got = await getNotice(id);
  if (!got.ok) return got;
  const n = got.value;
  if (!n || n.employeeId !== employeeId) return { ok: false, error: 'That notice could not be found.' };
  if (n.status === 'withdrawn') return { ok: false, error: 'This notice has been withdrawn, so there is nothing to answer.' };
  if (action === 'appeal' && !mayAppeal(n, civilToday())) {
    return { ok: false, error: n.appealedAt ? 'You have already appealed this notice.' : 'The time to appeal this notice has passed. Write to hr@edurankai.in if something stopped you from appealing in time.' };
  }
  try {
    const own = sql`WHERE id = ${id}::uuid AND employee_id = ${employeeId}::uuid AND status = 'issued'`;
    const q = action === 'acknowledge'
      ? sql`UPDATE hr_conduct_notices SET acknowledged_at = COALESCE(acknowledged_at, NOW()) ${own} RETURNING flag_id`
      : action === 'reply'
        ? sql`UPDATE hr_conduct_notices SET reply = ${t}, replied_at = NOW(), acknowledged_at = COALESCE(acknowledged_at, NOW()) ${own} RETURNING flag_id`
        : sql`UPDATE hr_conduct_notices SET appeal = ${t}, appealed_at = NOW() ${own} AND appealed_at IS NULL RETURNING flag_id`;
    const r = rows(await db.execute(q));
    if (!r.length) return GONE;
    if (action === 'appeal') await setFlagAppeal(s(r[0].flag_id), 'pending', null);
    await logAudit({ userId, action: 'hr.conduct.' + action, entity: 'hr_conduct_notice', entityId: id }).catch(auditFail);
    if (action !== 'acknowledge' && n.issuedBy) {
      await tell(n.issuedBy, '', '', action === 'appeal' ? 'An HR notice has been appealed' : 'A reply to an HR notice', 'Open ' + n.ref + ' to read it.', '/admin/hr/warnings/' + id);
    }
    return { ok: true, message: action === 'acknowledge' ? 'You have confirmed that you read this notice.'
      : action === 'reply' ? 'Your reply is on the record and HR has been told.'
        : 'Your appeal is in. Somebody who did not issue this notice decides it, and you will have the answer in writing.' };
  } catch (e: any) {
    console.error('[conduct] ' + action + ' failed:', why(e));
    return GONE;
  }
}

/** The flag behind a notice carries the same outcome, so the conduct register agrees with the letter. */
async function setFlagAppeal(flagId: string, status: string, notes: string | null): Promise<void> {
  if (!UUID.test(flagId)) return;
  try {
    await db.execute(sql`UPDATE hr_employee_flags SET appeal_status = ${status}, appeal_notes = COALESCE(${notes}, appeal_notes) WHERE id = ${flagId}::uuid`);
  } catch (e: any) { console.error('[conduct] flag appeal state:', why(e)); }
}

export async function decideAppeal(id: string, outcome: string, reason: string, by: { id: string; name: string }): Promise<Act> {
  if (!APPEAL_OUTCOMES.some((o) => o.key === outcome)) return { ok: false, error: 'Choose the outcome.' };
  const because = s(reason).slice(0, 4000);
  if (because.length < 15) return { ok: false, error: 'Give the reason in at least 15 characters. The person is shown it.' };
  const got = await getNotice(id);
  if (!got.ok) return got;
  const n = got.value;
  if (!n || !n.appealedAt) return { ok: false, error: 'There is no appeal to decide on that notice.' };
  if (n.appealOutcome) return { ok: false, error: 'That appeal is already decided.' };
  if (n.issuedBy === by.id) return { ok: false, error: 'You issued this notice, so somebody else has to decide the appeal.' };
  if (n.employeeUserId && n.employeeUserId === by.id) return { ok: false, error: 'This notice is about you, so somebody else has to decide the appeal.' };
  try {
    const r = rows(await db.execute(sql`
      UPDATE hr_conduct_notices SET appeal_outcome = ${outcome}, appeal_reason = ${because}, appeal_decided_by = ${by.id}::uuid,
             appeal_decided_by_name = ${by.name.slice(0, 200)}, appeal_decided_at = NOW()
       WHERE id = ${id}::uuid AND appeal_outcome IS NULL RETURNING flag_id`));
    if (!r.length) return GONE;
    await setFlagAppeal(s(r[0].flag_id), outcome, because);
    await logAudit({ userId: by.id, action: 'hr.conduct.appeal_decided', entity: 'hr_conduct_notice', entityId: id, diff: { outcome } }).catch(auditFail);
    const told = await tell(n.employeeUserId, n.employeeEmail, n.employeeName, 'Your appeal has been decided', 'The outcome and the reason are in your portal.', '/portal/employee/conduct/' + id);
    return { ok: true, message: 'Decision recorded.' + (told ? ' They have been told.' : ' They could not be notified, so tell them yourself.') };
  } catch (e: any) {
    console.error('[conduct] decide failed:', why(e));
    return GONE;
  }
}

export async function withdrawNotice(id: string, reason: string, by: { id: string; name: string }): Promise<Act> {
  const because = s(reason).slice(0, 2000);
  if (because.length < 10) return { ok: false, error: 'Say why it is being withdrawn.' };
  const got = await getNotice(id);
  if (!got.ok) return got;
  const n = got.value;
  if (!n || n.status === 'withdrawn') return { ok: false, error: 'That notice is already withdrawn, or could not be found.' };
  // NOBODY WITHDRAWS A NOTICE ABOUT THEMSELVES. decideAppeal() refuses the person a notice is about,
  // and withdrawing marks the flag overturned, the same result, so it is refused here too.
  if (n.employeeUserId && n.employeeUserId === by.id) return { ok: false, error: 'This notice is about you, so somebody else has to withdraw it.' };
  try {
    const r = rows(await db.execute(sql`
      UPDATE hr_conduct_notices SET status = 'withdrawn', withdrawn_reason = ${because}, withdrawn_by_name = ${by.name.slice(0, 200)}, withdrawn_at = NOW()
       WHERE id = ${id}::uuid AND status = 'issued' RETURNING flag_id`));
    if (!r.length) return GONE;
    await setFlagAppeal(s(r[0].flag_id), 'overturned', 'Notice withdrawn: ' + because);
    await logAudit({ userId: by.id, action: 'hr.conduct.withdrawn', entity: 'hr_conduct_notice', entityId: id, diff: { reason: because.slice(0, 500) } }).catch(auditFail);
    await tell(n.employeeUserId, n.employeeEmail, n.employeeName, 'An HR notice has been withdrawn', 'A notice sent to you no longer stands. The reason is in your portal.', '/portal/employee/conduct/' + id);
    return { ok: true, message: 'Withdrawn. It stays on the record, marked as withdrawn.' };
  } catch (e: any) {
    console.error('[conduct] withdraw failed:', why(e));
    return GONE;
  }
}

/* ------------------------------------------------------------------------------------ the letter */

const para = (x: string) => '<p>' + esc(x).replace(/\r?\n/g, '<br>') + '</p>';

/** The notice as a letter. Uses the offer letter's stylesheet (OFFER_DOC_CSS), so HR letters match. */
export function noticeHtml(n: Notice): string {
  const k = noticeKind(n.kind);
  const fact = (l: string, v: string) => (v ? '<tr><th scope="row">' + esc(l) + '</th><td>' + esc(v) + '</td></tr>' : '');
  const mark = n.status === 'withdrawn' ? 'Withdrawn. This notice no longer stands.'
    : n.appealOutcome === 'overturned' ? 'Cancelled on appeal. This notice no longer stands.' : '';
  return '<article class="ol-doc">' + (mark ? '<p class="ol-mark">' + mark + '</p>' : '')
    + '<table class="ol-frame" role="presentation"><thead><tr><td><div class="ol-top"></div></td></tr></thead>'
    + '<tfoot><tr><td><div class="ol-run">EduRankAI · ' + esc(k.title) + ' · ' + esc(n.ref) + ' · Private and confidential</div></td></tr></tfoot><tbody><tr><td>'
    + '<header class="ol-head"><div><p class="ol-word">Edu<span>Rank</span>AI</p><p class="ol-tag">' + esc(BRAND.tagline) + '</p></div>'
    + '<div class="ol-meta"><p>' + esc(BRAND.address) + '</p><p>hr@edurankai.in</p></div></header>'
    + '<div class="ol-lead"><div><p class="ol-to">' + esc(n.employeeName) + '</p><p class="ol-contact">' + [n.designation, n.employeeCode].filter(Boolean).map(esc).join('<br>') + '</p></div>'
    + '<dl class="ol-ref"><dt>Reference</dt><dd>' + esc(n.ref) + '</dd><dt>Date</dt><dd>' + esc(longDate(n.issuedOn)) + '</dd></dl></div>'
    + '<p class="ol-private">Private and confidential</p><h1>' + esc(k.title) + ': ' + esc(n.subject) + '</h1>'
    + '<p>Dear ' + esc(n.employeeName.split(/\s+/)[0] || 'colleague') + ',</p>' + para(k.lead)
    + '<table class="ol-facts"><tbody>' + fact('Standard', n.breachLabel)
    + fact('Level', n.kind === 'advisory' ? '' : 'Level ' + n.breachLevel + ' under the Recruitment and Work Policy')
    + fact('Put right by', n.changeBy ? longDate(n.changeBy) : '') + '</tbody></table>'
    + '<section class="ol-sec"><h2>What happened</h2>' + para(n.whatHappened) + '</section>'
    + '<section class="ol-sec"><h2>What must change</h2>' + para(n.whatMustChange) + '</section>'
    + '<section class="ol-sec"><h2>Your rights</h2>' + para('Confirm in your portal that you have read this. Confirming is not agreeing. You can reply there, and your reply is kept with this notice.')
    + (n.kind === 'advisory' ? '' : para('You can appeal within ' + APPEAL_DAYS + ' days of opening this notice. Somebody who did not issue it decides the appeal and answers you in writing.'))
    + '</section>'
    + '<section class="ol-signs"><div><p class="ol-sigfor">For EduRankAI</p><div class="ol-sigtype">' + esc(n.issuedByName) + '</div><p class="ol-signame">' + esc(n.issuedByName) + '</p><p class="ol-sigmeta">' + esc(n.issuedByTitle || 'People Operations') + '</p></div></section>'
    + '</td></tr></tbody></table></article>';
}

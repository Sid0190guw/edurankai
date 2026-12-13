// src/lib/mail-policy.ts - WHO MAY USE THEIR MAILBOX, AND WHO MAY WRITE OUTSIDE THE ORGANISATION.
//
// The super admin's controls over employee mail, enforced on the server:
//
//   - an organisation switch for employee mailboxes (off = every employee mailbox is suspended),
//   - an organisation switch for external sending (off = outbound lockdown: employees can still
//     write to edurankai.in addresses, nothing leaves),
//   - per person: suspend the mailbox, or block external sending.
//
// Default is ON for everyone. The tables come from db/mail-access-policy.sql, which is run by hand;
// until it runs, every employee mailbox is on and the admin screen says the controls are not
// installed. That is the one fallback: any OTHER read failure refuses (fails closed), because a
// database hiccup must never let a suspended person keep sending.
//
// Scope, stated so nobody over-reads it: these switches govern mail an employee composes in the
// EduRankAI mailbox (/api/mail/send and scheduled sends). They do not govern system mail (offer
// letters, notifications), campaigns, or the transactional API, which have their own controls. The
// super admin's own capability (mail.manage) is never switched off by them.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

function rows(r: any): any[] { return Array.isArray(r) ? r : (r?.rows || []); }
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

/** Postgres "undefined_table": the hand-run SQL has not been applied yet. */
export function isMissingTable(e: any): boolean {
  return (e?.cause?.code || e?.code) === '42P01';
}

export interface OrgMailPolicy { mailboxesEnabled: boolean; externalEnabled: boolean; updatedAt: string | null; reason: string | null }
export interface UserMailPolicy { mailboxSuspended: boolean; externalBlocked: boolean; updatedAt: string | null; reason: string | null }

export const DEFAULT_ORG: OrgMailPolicy = { mailboxesEnabled: true, externalEnabled: true, updatedAt: null, reason: null };
export const DEFAULT_USER: UserMailPolicy = { mailboxSuspended: false, externalBlocked: false, updatedAt: null, reason: null };

export interface EffectivePolicy {
  /** False until db/mail-access-policy.sql has been run; the defaults are in force. */
  installed: boolean;
  mailboxOn: boolean;
  externalAllowed: boolean;
  /** A sentence for the person, when something is switched off. */
  mailboxNote: string | null;
  externalNote: string | null;
}

/** The decision itself, separate from the reads so it can be tested without a database. */
export function decidePolicy(org: OrgMailPolicy, user: UserMailPolicy, installed: boolean): EffectivePolicy {
  const mailboxOn = org.mailboxesEnabled && !user.mailboxSuspended;
  const externalAllowed = mailboxOn && org.externalEnabled && !user.externalBlocked;
  return {
    installed,
    mailboxOn,
    externalAllowed,
    mailboxNote: mailboxOn ? null
      : !org.mailboxesEnabled
        ? 'Employee mailboxes are switched off for the whole organisation at the moment.'
        : 'Your mailbox has been suspended by an administrator.',
    externalNote: externalAllowed ? null
      : !mailboxOn ? null
        : !org.externalEnabled
          ? 'Sending outside the organisation is paused for everyone at the moment. You can still write to edurankai.in addresses.'
          : 'Your account can send only to edurankai.in addresses.',
  };
}

const toOrg = (r: any): OrgMailPolicy => ({
  mailboxesEnabled: r?.mailboxes_enabled !== false,
  externalEnabled: r?.external_sending_enabled !== false,
  updatedAt: r?.updated_at ? new Date(r.updated_at).toISOString() : null,
  reason: r?.reason || null,
});
const toUser = (r: any): UserMailPolicy => ({
  mailboxSuspended: r?.mailbox_suspended === true,
  externalBlocked: r?.external_blocked === true,
  updatedAt: r?.updated_at ? new Date(r.updated_at).toISOString() : null,
  reason: r?.reason || null,
});

export type PolicyRead = { ok: true; policy: EffectivePolicy } | { ok: false; error: string };

/**
 * The effective policy for one person. Missing tables mean the defaults (everyone on). Any other
 * failure is returned as an error, and every caller refuses on it.
 */
export async function getMailPolicy(userId: string): Promise<PolicyRead> {
  try {
    const org = rows(await db.execute(sql`SELECT mailboxes_enabled, external_sending_enabled, updated_at, reason FROM mail_org_policy WHERE id = 1`))[0];
    const usr = rows(await db.execute(sql`SELECT mailbox_suspended, external_blocked, updated_at, reason FROM mail_user_policy WHERE user_id = ${userId}`))[0];
    return { ok: true, policy: decidePolicy(org ? toOrg(org) : DEFAULT_ORG, usr ? toUser(usr) : DEFAULT_USER, true) };
  } catch (e: any) {
    if (isMissingTable(e)) return { ok: true, policy: decidePolicy(DEFAULT_ORG, DEFAULT_USER, false) };
    console.error('[mail-policy] read failed:', reasonOf(e));
    return { ok: false, error: 'We could not check your mail permissions just now. Nothing has been sent; please try again in a moment.' };
  }
}

/**
 * The From line for mail that leaves through the company's SMTP account. The SMTP server only lets
 * us send AS that account, so the address is the company's; the NAME says who wrote it
 * ("Test Writer via EduRankAI"), and Reply-To carries the writer's own address. It used to show only
 * the organisation's name, so every employee's external mail looked like it came from nobody.
 * Characters that would break the header (quotes, angle brackets, commas, line breaks) are removed.
 */
export function outboundFrom(personName: string, orgName: string, address: string): string {
  const clean = (s: string) => String(s || '').replace(/[\r\n"<>,;\\]/g, ' ').replace(/\s+/g, ' ').trim();
  const person = clean(personName);
  const org = clean(orgName) || 'EduRankAI';
  const name = person && person.toLowerCase() !== org.toLowerCase() && !person.includes('@') ? person + ' via ' + org : org;
  return '"' + name + '" <' + address + '>';
}

// ---------------------------------------------------------------------------------------------
// The super admin's side: read everything, change one thing at a time, and write the reason down.
// ---------------------------------------------------------------------------------------------

export interface PolicyOverview {
  installed: boolean;
  org: OrgMailPolicy;
  users: Map<string, UserMailPolicy>;
  log: Array<{ at: string; actor: string | null; target: string | null; change: string; reason: string }>;
}

export async function readPolicyOverview(): Promise<PolicyOverview> {
  try {
    const org = rows(await db.execute(sql`SELECT mailboxes_enabled, external_sending_enabled, updated_at, reason FROM mail_org_policy WHERE id = 1`))[0];
    const users = new Map<string, UserMailPolicy>();
    for (const r of rows(await db.execute(sql`SELECT user_id, mailbox_suspended, external_blocked, updated_at, reason FROM mail_user_policy`))) {
      users.set(String(r.user_id), toUser(r));
    }
    const log = rows(await db.execute(sql`
      SELECT l.at, a.name AS actor, t.name AS target, l.change, l.reason
      FROM mail_policy_log l
      LEFT JOIN users a ON a.id = l.actor_user_id
      LEFT JOIN users t ON t.id = l.target_user_id
      ORDER BY l.at DESC LIMIT 60
    `)).map((r: any) => ({ at: new Date(r.at).toISOString(), actor: r.actor || null, target: r.target || null, change: String(r.change), reason: String(r.reason || '') }));
    return { installed: true, org: org ? toOrg(org) : DEFAULT_ORG, users, log };
  } catch (e: any) {
    if (isMissingTable(e)) return { installed: false, org: DEFAULT_ORG, users: new Map(), log: [] };
    throw e;
  }
}

export type PolicyChange =
  | { scope: 'org'; field: 'mailboxes_enabled' | 'external_sending_enabled'; value: boolean }
  | { scope: 'user'; userId: string; field: 'mailbox_suspended' | 'external_blocked'; value: boolean };

export function describeChange(c: PolicyChange): string {
  if (c.scope === 'org') {
    return c.field === 'mailboxes_enabled'
      ? (c.value ? 'Employee mailboxes switched on for everyone' : 'Employee mailboxes switched off for everyone')
      : (c.value ? 'External sending resumed for everyone' : 'External sending paused for everyone (outbound lockdown)');
  }
  return c.field === 'mailbox_suspended'
    ? (c.value ? 'Mailbox suspended' : 'Mailbox restored')
    : (c.value ? 'External sending blocked' : 'External sending allowed');
}

/**
 * Apply one change and write it to the append-only log in the same transaction, so a change can
 * never exist without its record. A reason is required: a switch flipped with no reason is a
 * switch nobody can account for later.
 */
export async function applyPolicyChange(actorUserId: string, change: PolicyChange, reason: string): Promise<void> {
  await applyPolicyChanges(actorUserId, [change], reason);
}

/** The most people one request may change, so a mistaken "select all" is bounded. */
export const MAX_BULK_CHANGES = 500;

/**
 * Several changes with one reason, all in ONE transaction: either every selected person is changed
 * and logged, or nobody is. Used by the selection bar on /admin/mail/access.
 */
export async function applyPolicyChanges(actorUserId: string, changes: PolicyChange[], reason: string): Promise<number> {
  const why = String(reason || '').trim().slice(0, 500);
  if (why.length < 5) throw new Error('Write a reason of at least a few words. It is kept with the change.');
  if (!changes.length) throw new Error('Select at least one person first.');
  if (changes.length > MAX_BULK_CHANGES) throw new Error('Change at most ' + MAX_BULK_CHANGES + ' people at a time.');
  await db.transaction(async (tx: any) => {
    for (const change of changes) {
      const summary = describeChange(change);
      if (change.scope === 'org') {
        await tx.execute(sql`INSERT INTO mail_org_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
        if (change.field === 'mailboxes_enabled') {
          await tx.execute(sql`UPDATE mail_org_policy SET mailboxes_enabled = ${change.value}, updated_by = ${actorUserId}, updated_at = NOW(), reason = ${why} WHERE id = 1`);
        } else {
          await tx.execute(sql`UPDATE mail_org_policy SET external_sending_enabled = ${change.value}, updated_by = ${actorUserId}, updated_at = NOW(), reason = ${why} WHERE id = 1`);
        }
        await tx.execute(sql`INSERT INTO mail_policy_log (actor_user_id, scope, target_user_id, change, reason) VALUES (${actorUserId}, 'org', NULL, ${summary}, ${why})`);
      } else {
        await tx.execute(sql`INSERT INTO mail_user_policy (user_id) VALUES (${change.userId}) ON CONFLICT (user_id) DO NOTHING`);
        if (change.field === 'mailbox_suspended') {
          await tx.execute(sql`UPDATE mail_user_policy SET mailbox_suspended = ${change.value}, updated_by = ${actorUserId}, updated_at = NOW(), reason = ${why} WHERE user_id = ${change.userId}`);
        } else {
          await tx.execute(sql`UPDATE mail_user_policy SET external_blocked = ${change.value}, updated_by = ${actorUserId}, updated_at = NOW(), reason = ${why} WHERE user_id = ${change.userId}`);
        }
        await tx.execute(sql`INSERT INTO mail_policy_log (actor_user_id, scope, target_user_id, change, reason) VALUES (${actorUserId}, 'user', ${change.userId}, ${summary}, ${why})`);
      }
    }
  });
  return changes.length;
}

// src/lib/mail-address-ask.ts — ASKING FOR A PERSONAL ADDRESS AT SIGN-IN: THE CHECK.
//
// The rule is src/lib/mail-address-ask-rule.ts. This reads what it needs and answers one question for a sign-in
// that has just succeeded: does it go first to the copies page, asking for a personal address, or straight on?
// Called by the four places a session is opened for someone who may have a mailbox: /portal/login (every arm,
// through its one destinationFor()), /admin/login (both arms), and the passkey and authenticator-code routes;
// and, once a day, by the pages a signed-in person lands on (askOnceToday, below).
// Not by the sign-ins and sign-ups for learners, institutions and applicants (aquintutor, hei, portal signup and
// claim): those accounts have no mailbox, and anyone who has one and signs in there is asked at a sign-in above.
// The two routes answer a script on the sign-in page, and do not see its `next`: they go on to /portal or /admin.
//
// IT CAN NEVER COST ANYONE THEIR SIGN-IN. signInDestination() does not throw, and it is bounded: past
// ASK_BUDGET_MS, or on any failure at all, the sign-in goes on to where it was going and the person is asked at
// the next one. The bound is cosmetic for the circuit breaker (src/lib/db-timeout.ts): it bounds several small
// reads together, so running past it says nothing about the database and must not count toward opening the
// circuit. While the circuit is open nothing here is started at all: the database is already refusing.
//
// WHO IS ASKED. Only while both switches read on: mailPersonalAddressAsk (the asking) and mailPersonalCopies
// (without it a personal address could not be given). Only a person whose mailbox is open to them, asked of
// canUseMailbox(), the mailbox's own gate, as the copies themselves are. And only until they have answered
// (needsAddressAsk). Until the owner has pressed Create module tables, nobody is asked.
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { eq, sql } from 'drizzle-orm';
import { featureSwitchState } from '@/lib/feature-flags';
import { canUseMailbox } from '@/lib/auth/mail-access';
import { dbCircuitOpen, withDbTimeout } from '@/lib/db-timeout';
import {
  ASK_BUDGET_MS, ASK_DAY_COOKIE, ASK_DAY_COOKIE_SECONDS, askDayMark, askPageFor, needsAddressAsk,
} from '@/lib/mail-address-ask-rule';

// Declared before every function that uses them: `const` is not hoisted.
const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const NOT_SET_UP_STATES = ['42P01', '42703'];
const stateOf = (e: any): string => String(e?.cause?.code || e?.code || '');
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error').slice(0, 300);

/** The answer, and why: every reason but 'ask' sends the sign-in straight on. */
export type AskAnswer =
  | 'ask'
  | 'switch-off' | 'switch-unreadable'
  | 'copies-off'
  | 'no-account'
  | 'no-mailbox'
  | 'not-set-up'
  | 'answered';

/**
 * Whether this person is asked now. Throws what the database throws, except that tables or a column not yet
 * created mean nobody is asked ('not-set-up'): the asking needs the column that records "I have none".
 */
export async function addressAskAnswer(userId: string, now: Date = new Date()): Promise<AskAnswer> {
  const asking = await featureSwitchState('mailPersonalAddressAsk');
  if (asking !== true) return asking === null ? 'switch-unreadable' : 'switch-off';
  const copies = await featureSwitchState('mailPersonalCopies');
  if (copies !== true) return 'copies-off';

  // The five columns the mailbox's gate reads, and no more: never the password hash.
  const u = (await db.select({
    id: users.id, email: users.email, role: users.role, assignedDepartmentId: users.assignedDepartmentId, isActive: users.isActive,
  }).from(users).where(eq(users.id, userId)).limit(1))[0];
  if (!u || u.isActive === false) return 'no-account';
  const access = await canUseMailbox({
    id: u.id, email: u.email, role: u.role, assignedDepartmentId: u.assignedDepartmentId ?? null, isActive: u.isActive,
  });
  if (!access.allowed) return 'no-mailbox';

  let d: any;
  try {
    d = rows(await db.execute(sql`
      SELECT d.address, d.verified_at, d.closed_at, d.pending_address, d.code_expires_at, d.none_declared_at
        FROM mail_personal_destinations d
       WHERE d.user_id = ${userId}::uuid
    `))[0];
  } catch (e) {
    if (NOT_SET_UP_STATES.indexOf(stateOf(e)) >= 0) return 'not-set-up';
    throw e;
  }
  const facts = d
    ? {
      address: d.address ? String(d.address) : null,
      verifiedAt: d.verified_at,
      closedAt: d.closed_at,
      pendingAddress: d.pending_address ? String(d.pending_address) : null,
      codeExpiresAt: d.code_expires_at,
      noneDeclaredAt: d.none_declared_at,
    }
    : null;
  return needsAddressAsk(facts, now) ? 'ask' : 'answered';
}

/** Astro's cookies, as far as the asking needs them. */
export interface AskCookies {
  get(name: string): { value: string } | undefined;
  set(name: string, value: string, options?: Record<string, unknown>): void;
}

/**
 * Record that this person was asked today in this browser, so the landing pages do not ask again until tomorrow.
 * The asking page sets it too, so going on from there is not asked twice. Never throws.
 */
export function markAskedToday(cookies: AskCookies, userId: string, now: Date = new Date()): void {
  if (!userId) return;
  try {
    cookies.set(ASK_DAY_COOKIE, askDayMark(userId, now), { path: '/', httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, maxAge: ASK_DAY_COOKIE_SECONDS });
  } catch (e) {
    console.warn('[mail-address-ask] the day mark could not be set:', reasonOf(e));
  }
}

/**
 * THE SAME QUESTION, ONCE A DAY, FOR SOMEONE WHO STAYED SIGNED IN. Called at the top of the pages a signed-in
 * person lands on: their workspace (/portal/employee), the HR desk (/portal/hr) and the console's home (/admin).
 * Returns where to send them first, or null to carry on. Only for a GET: a form posted to one of those pages is
 * never turned away. At most one check a day in one browser: the mark is set whatever the answer, so a check that
 * fails or runs slow costs its bound once that day, not on every page. Never throws.
 */
export async function askOnceToday(
  a: { request: Request; url: URL; locals: any; cookies: AskCookies },
  now: Date = new Date(),
): Promise<string | null> {
  if (a.request.method !== 'GET') return null;
  const userId = String(a.locals?.user?.id || '');
  if (!userId) return null;
  let seen = '';
  try { seen = String(a.cookies.get(ASK_DAY_COOKIE)?.value || ''); } catch { seen = ''; }
  if (seen === askDayMark(userId, now)) return null;
  const here = a.url.pathname + a.url.search;
  const at = await signInDestination(userId, here);
  markAskedToday(a.cookies, userId, now);
  return at === here ? null : at;
}

/**
 * Where a sign-in that has just succeeded goes: `dest`, or first the copies page asking for a personal address,
 * carrying `dest` to go on to. Never throws, and never waits longer than ASK_BUDGET_MS.
 */
export async function signInDestination(userId: string, dest: string): Promise<string> {
  if (!userId) return dest;
  // Checked before the reads start, not only by withDbTimeout: its argument would already be running.
  if (dbCircuitOpen()) {
    console.warn('[mail-address-ask] not asked at this sign-in: the database circuit is open');
    return dest;
  }
  try {
    const answer = await withDbTimeout(addressAskAnswer(String(userId)), 'signIn.addressAsk', ASK_BUDGET_MS, { cosmetic: true });
    return answer === 'ask' ? askPageFor(dest) : dest;
  } catch (e) {
    // Logged with the real Postgres reason, and the sign-in goes on: this is a question, never a gate.
    console.error('[mail-address-ask] not asked at this sign-in:', stateOf(e), reasonOf(e));
    return dest;
  }
}

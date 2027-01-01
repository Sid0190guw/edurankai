// src/lib/mail-address-ask-rule.ts — WHEN A PERSON IS ASKED FOR A PERSONAL ADDRESS AT SIGN-IN: THE RULE.
//
// The owner's specification of 2027-01-01: everyone with an EduRankAI mailbox connects a personal mailbox when
// they are onboarded and at their next sign-in. Here that means: while the owner's switch is on, each sign-in of
// a person whose mailbox is open to them goes first to the copies page (src/lib/mail-copies.ts), in its asking
// form, until they have confirmed a personal address, have a code on its way to one, or have said that they
// have none. A person whose copies are off has answered too: they confirmed an address and chose. A new hire is
// asked at their first sign-in with a mailbox, which is their onboarding.
//
// AND ONCE A DAY FOR WHOEVER STAYS SIGNED IN. A session lasts 30 days and is renewed while it is used
// (src/lib/auth/session.ts), so for someone who works here every day "the next sign-in" may never come. The
// pages a signed-in person lands on ask the same question at most once an India day in one browser, kept by
// the cookie ASK_DAY_COOKIE.
//
// Pure, and with no imports at all: the sign-in pages load this, and they are kept light. The reads are in
// src/lib/mail-address-ask.ts.

/** The page a sign-in is sent to first. The same path as COPIES_PAGE in mail-copies-rule.ts; a test keeps them equal. */
export const ASK_PAGE = '/portal/employee/mail/copies';

/** The most the check may add to one sign-in. Past it the person is not asked this time, and is at the next. */
export const ASK_BUDGET_MS = 2500;

/** What a sign-in goes on to when none was given: where a signed-in person lands on the portal. */
export const ASK_DEFAULT_NEXT = '/portal';

/** The cookie that keeps the asking on the landing pages to once a day in one browser: "<user id>.<India day>". */
export const ASK_DAY_COOKIE = 'era_mail_ask';

/** How long the cookie is kept. Its value names the day, so a day is all it needs. */
export const ASK_DAY_COOKIE_SECONDS = 24 * 60 * 60;

/** The India day of a moment, as YYYY-MM-DD: the day the asking is kept to once in. India keeps no summer time. */
export function indiaDay(now: Date): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/** The mark for one person on one India day. */
export function askDayMark(userId: string, now: Date): string {
  return String(userId) + '.' + indiaDay(now);
}

/** The person's row of mail_personal_destinations, as far as the question needs it. */
export interface AskFacts {
  address: string | null;
  verifiedAt: unknown;
  closedAt: unknown;
  pendingAddress: string | null;
  codeExpiresAt: unknown;
  noneDeclaredAt: unknown;
}

const present = (v: unknown): boolean => v != null && v !== '' && v !== false;

const timeOf = (v: unknown): number => {
  if (v == null || v === '') return NaN;
  const d = v instanceof Date ? v : new Date(String(v));
  return d.getTime();
};

/**
 * Whether this person is asked. `d` is their row, or null when they have none.
 *
 * Not asked: a confirmed address whose copies have not stopped (on or off, they chose); having said they have no
 * personal address; a code sent and still good (they are part way, and can type it later). Asked: nothing given,
 * a code that ran out unconfirmed, a cancelled code, a forgotten address, and copies that stopped when the
 * mailbox closed, because those need an address confirmed again.
 */
export function needsAddressAsk(d: AskFacts | null, now: Date): boolean {
  if (!d) return true;
  if (d.address && present(d.verifiedAt) && !present(d.closedAt)) return false;
  if (present(d.noneDeclaredAt)) return false;
  if (d.pendingAddress && timeOf(d.codeExpiresAt) > now.getTime()) return false;
  return true;
}

/** Where a sign-in goes first, carrying where it was going. */
export function askPageFor(next: string): string {
  return ASK_PAGE + '?ask=1&next=' + encodeURIComponent(next || ASK_DEFAULT_NEXT);
}

/** The same address, asking again, with the outcome of a change that worked: how the page keeps `next` through a form. */
export function askPageAfter(done: string, next: string): string {
  return ASK_PAGE + '?done=' + encodeURIComponent(done) + '&ask=1&next=' + encodeURIComponent(next || ASK_DEFAULT_NEXT);
}

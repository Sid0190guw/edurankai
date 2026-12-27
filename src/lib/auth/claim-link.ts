// src/lib/auth/claim-link.ts - which accounts a claim link may set a password for.
//
// A claim link (/portal/claim/<token>) sets the account's password and signs the holder in. Staff make
// one on /admin/applications/new for an applicant account that page has just created, so that the
// person can choose their own password. It is the only writer of invite_tokens.
//
// THE LINK IS FOR AN ACCOUNT MADE WITH IT, NEVER FOR ONE THAT ALREADY EXISTED. The page used to reuse any
// account with the typed address and make a link for it, and the link set that account's password
// whatever the account was. So whoever could add an application could type the address of any account,
// a staff or an administrator account included, open the link they were shown, and sign in as its
// owner. Now the page makes a link only for an account it created in the same request, and the claim
// page refuses a link for an account that is not an applicant account, was made well before the link
// or after it, or has been signed in to, which also stops any such link made before this change. Nobody
// loses a way in: a person whose account already existed signs in with it, or recovers it from the
// sign-in page.
//
// "Signed in to" is read two ways, because neither is complete alone: the account's last sign-in time,
// which some sign-in paths do not write, and whether any session was ever opened for it. When the
// sessions cannot be read, the link is refused rather than trusted.

/** How long before its link an account may have been made and still be the account the link was made with. */
export const CLAIM_ACCOUNT_WINDOW_MS = 10 * 60_000;

export const CLAIM_IN_USE_REASON =
  'This link cannot set a password for this account, because the account already existed. Sign in with it, or choose "Forgot password" on the sign-in page.';

export const CLAIM_UNCHECKED_REASON =
  'We could not check this link just now, so it has not been used. Try again in a minute.';

const ms = (v: Date | string | null | undefined): number => (v == null ? NaN : new Date(v as any).getTime());

/**
 * Why a claim link may not set this account's password, or null when it may. The account must be an
 * applicant account made with the link (no more than CLAIM_ACCOUNT_WINDOW_MS before it, and not after
 * it) and never signed in to: no last sign-in time and no session (`hasSession` false; null means the
 * sessions could not be read). A time that cannot be read refuses.
 */
export function claimRefusal(
  account: { role?: string | null; createdAt?: Date | string | null; lastLoginAt?: Date | string | null },
  linkCreatedAt: Date | string | null | undefined,
  hasSession: boolean | null,
): string | null {
  if (String(account.role || '') !== 'applicant') return CLAIM_IN_USE_REASON;
  if (account.lastLoginAt != null) return CLAIM_IN_USE_REASON;
  const made = ms(account.createdAt);
  const link = ms(linkCreatedAt);
  if (!Number.isFinite(made) || !Number.isFinite(link)) return CLAIM_IN_USE_REASON;
  if (made > link || link - made > CLAIM_ACCOUNT_WINDOW_MS) return CLAIM_IN_USE_REASON;
  if (hasSession === null) return CLAIM_UNCHECKED_REASON;
  if (hasSession) return CLAIM_IN_USE_REASON;
  return null;
}

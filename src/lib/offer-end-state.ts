// src/lib/offer-end-state.ts — HAS THIS OFFER LETTER ENDED, AND HOW? One answer for every reader.
//
// Four places ask whether a letter was signed, withdrawn or declined: the seat count
// (src/lib/recruitment/seats.ts offerState), the clock both offer pages show (src/lib/offer-clock.ts
// offerClock), the candidate's sign refusal (signRefusal, beside it) and the candidate's page itself
// (/portal/offer/[token]). They used to read the row in different orders, so one letter could be
// "signed" on the offer page, "withdrawn" in the seat count and refused for a third reason on the
// candidate's page (Recruitment C2a verification). This is the one order all of them read now.
//
// THE STATUS FIRST, THEN THE STAMPS. offer_letters.status is what the last write to the letter set;
// signed_at, withdrawn_at and declined_at are what happened to it on the way. So a letter withdrawn
// after it was signed is withdrawn (its status), not signed (its older stamp).
//
// A stamp is read only under a status that names no ending (sent, draft, expired, or anything else).
// There it records an ending that a later write did not clear: before Recruitment C2a, correcting a
// withdrawn letter set it back to `sent` and left the withdrawal date on the row. Such a letter is read
// as ended, as the seat count always read it, until it is sent again (which now clears the stamp).
// Among the stamps, a withdrawal is read before a decline and a decline before a signature, the order
// the seat count has always used.
//
// Pure. Never throws.

export type OfferEnding = 'withdrawn' | 'declined' | 'signed';

export interface OfferEndRow {
  status?: string | null;
  signedAt?: unknown;
  withdrawnAt?: unknown;
  declinedAt?: unknown;
}

/** Status words that name an ending, as stored or as written by an older screen. */
const WITHDRAWN_WORDS = ['withdrawn', 'revoked', 'cancelled'];
const DECLINED_WORDS = ['declined', 'rejected'];
const SIGNED_WORDS = ['signed', 'accepted'];

const stamped = (v: unknown): boolean => v != null && v !== '' && !(v instanceof Date && Number.isNaN(v.getTime()));

/** The status as stored, trimmed and in lower case. */
export function offerStatusWord(o: OfferEndRow | null | undefined): string {
  return String(o?.status ?? '').trim().toLowerCase();
}

/** How this letter ended, or null while it has not. */
export function offerEndState(o: OfferEndRow | null | undefined): OfferEnding | null {
  if (!o) return null;
  const s = offerStatusWord(o);
  if (WITHDRAWN_WORDS.includes(s)) return 'withdrawn';
  if (DECLINED_WORDS.includes(s)) return 'declined';
  if (SIGNED_WORDS.includes(s)) return 'signed';
  if (stamped(o.withdrawnAt)) return 'withdrawn';
  if (stamped(o.declinedAt)) return 'declined';
  if (stamped(o.signedAt)) return 'signed';
  return null;
}

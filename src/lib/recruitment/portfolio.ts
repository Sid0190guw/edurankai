// src/lib/recruitment/portfolio.ts — ASKING TO SEE SOMEBODY'S WORK WITHOUT ASKING FOR THEIR KEYS.
//
// A recruiter may ask to see portfolio items through a public link, a read-only share, a redacted
// copy or a private demonstration. A recruiter may NEVER ask for a password, a one-time code, a
// recovery code or any other credential, and a request that does is refused before it is sent.
//
// When an item cannot be accepted it goes back to the candidate with the specific item, the reason, a
// deadline and a reminder, and every return and resubmission is kept. A link that does not open is a
// technical problem, not a candidate failing: it is never a reason to reject anybody automatically.
// A person may reject an application for unresolved MANDATORY evidence only after the candidate has
// had a chance to correct it and the deadline has passed, and the rejection names who made it.

export type AccessMode = 'public-link' | 'read-only-share' | 'redacted-copy' | 'private-demo';

export const ACCESS_MODES: Readonly<Record<AccessMode, string>> = Object.freeze({
  'public-link': 'A public link',
  'read-only-share': 'A read-only share to a named reviewer',
  'redacted-copy': 'A copy with confidential parts removed',
  'private-demo': 'A private demonstration on a call',
});

const CREDENTIAL = /\b(pass ?word|passcode|pass ?phrase|pin|otp|one[- ]time (?:code|password)|verification code|recovery code|backup code|2fa|two[- ]factor|mfa|login details|log-?in credentials|credentials|username and password|api key|secret key|private key|access token|session cookie)\b/i;

/** Problems with a request before it is sent. A request for any credential is refused outright. */
export function requestProblems(r: { item: string; reason: string; mode: AccessMode | string; deadline: string; message: string }, todayIso: string): string[] {
  const out: string[] = [];
  if (CREDENTIAL.test(r.message) || CREDENTIAL.test(r.item)) out.push('The request asks for a password or other credential. Never ask for one: ask for a link, a read-only share, a redacted copy or a demonstration instead.');
  if (!Object.prototype.hasOwnProperty.call(ACCESS_MODES, r.mode)) out.push('Choose how the item can be shared: a public link, a read-only share, a redacted copy or a private demonstration.');
  if (!r.item.trim()) out.push('Name the specific item you want to see.');
  if (!r.reason.trim()) out.push('Say why you need to see it.');
  if (Number.isNaN(Date.parse(r.deadline))) out.push('Give a deadline.');
  else if (r.deadline.slice(0, 10) <= todayIso.slice(0, 10)) out.push('The deadline must be after today.');
  return out;
}

export type PortfolioEvent = 'requested' | 'returned' | 'resubmitted' | 'technical-issue' | 'accepted' | 'rejected';

export interface PortfolioRequest {
  id: string;
  item: string;
  mandatory: boolean;
  deadline: string;
  history: { at: string; event: PortfolioEvent; note: string; by: string }[];
}

export interface PortfolioStatus {
  state: PortfolioEvent;
  /** Whether a PERSON may now reject for this item. Nothing is ever rejected automatically. */
  humanMayReject: boolean;
  why: string;
  /** When to remind the candidate, if a reminder is due. */
  remindOn: string | null;
}

const minusDays = (iso: string, d: number) => new Date(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') - d * 86400000).toISOString().slice(0, 10);

export function portfolioStatus(r: PortfolioRequest, todayIso: string): PortfolioStatus {
  const sorted = [...r.history].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = sorted[sorted.length - 1];
  const state: PortfolioEvent = last ? last.event : 'requested';
  const returned = sorted.some((h) => h.event === 'returned');
  const pastDeadline = r.deadline.slice(0, 10) < todayIso.slice(0, 10);
  const waiting = state === 'requested' || state === 'returned';
  const remindOn = waiting && !pastDeadline ? minusDays(r.deadline, 2) : null;
  if (state === 'accepted') return { state, humanMayReject: false, why: 'Accepted.', remindOn: null };
  if (state === 'rejected') return { state, humanMayReject: false, why: 'Rejected by ' + (last?.by || 'a reviewer') + '.', remindOn: null };
  if (state === 'technical-issue') return { state, humanMayReject: false, remindOn: null,
    why: 'The item could not be opened. That is a technical problem, not a failure: offer another way to share it.' };
  if (state === 'resubmitted') return { state, humanMayReject: false, remindOn: null, why: 'Resubmitted; waiting for a reviewer.' };
  if (!r.mandatory) return { state, humanMayReject: false, remindOn, why: 'Optional evidence. Its absence is never a reason to reject.' };
  if (!returned) return { state, humanMayReject: false, remindOn, why: 'The candidate has not yet been told what is wrong and given a chance to correct it.' };
  if (!pastDeadline) return { state, humanMayReject: false, remindOn, why: 'Returned for correction; the deadline has not passed.' };
  return { state, humanMayReject: true, remindOn: null,
    why: 'Mandatory evidence is still unresolved after a correction opportunity and the deadline. A named reviewer may decide; the candidate can appeal.' };
}

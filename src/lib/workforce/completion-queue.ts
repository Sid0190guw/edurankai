// src/lib/workforce/completion-queue.ts — THE END OF AN INTERNSHIP OR FIXED TERM, AS HR WORK.
//
// The completion engine (src/lib/hr/completion-engine.ts) already decides everything about the end of
// an engagement: when it ends, who reviews it, whether the certificate is issued. What the HR desk was
// missing is a list of where each one stands, so the people team can see whose completion review,
// recommendation letter or certificate is waiting, and open the review page that does the work
// (/portal/manager/completion/<employeeId>).
//
// PURE. It reads an engagement list somebody else fetched, so it can be tested without a database, and
// it never decides anything: every state below is read off the engine's own fields.
import type { Engagement } from '@/lib/hr/completion-engine';

/** Where one engagement's completion stands, in the order a person can act on it. */
export type CompletionState =
  | 'held-by-hr'      // the people team held the certificate; somebody decides next
  | 'held-by-lead'    // the lead held it, with a reason; the people team decides next
  | 'waiting-lead'    // the lead has been asked and has not answered
  | 'not-asked'       // the engine has not asked the lead yet (it does a week before the end)
  | 'approved'        // the lead approved; the certificate follows on the end date if every criterion passes
  | 'issued';         // the certificate is issued

export interface CompletionItem {
  employeeId: string;
  fullName: string;
  designation: string;
  endDate: string | null;
  daysLeft: number | null;
  state: CompletionState;
  /** One sentence a person can read, saying where it stands and who acts next. */
  stateText: string;
  /** A person has to do something: a hold to resolve, or a review due within a week or overdue. */
  needsSomeone: boolean;
  lorSerial: string | null;
  certificateSerial: string | null;
}

/** How far ahead the desk lists ends. The engine asks the lead seven days before. */
export const COMPLETION_HORIZON_DAYS = 30;

export function completionState(e: Pick<Engagement, 'outcome' | 'leadDecision' | 'leadNotifiedAt'>): CompletionState {
  if (e.outcome === 'certificate_issued') return 'issued';
  if (e.outcome === 'held') return 'held-by-hr';
  if (e.leadDecision === 'held') return 'held-by-lead';
  if (e.leadDecision === 'approved') return 'approved';
  if (e.leadNotifiedAt) return 'waiting-lead';
  return 'not-asked';
}

const STATE_TEXT: Record<CompletionState, string> = {
  'held-by-hr': 'Held by the people team. Open the review to see why and decide.',
  'held-by-lead': 'Held by their lead, with a reason. The people team decides next.',
  'waiting-lead': 'Their lead has been asked to review it and has not answered yet.',
  'not-asked': 'Not reviewed yet. The lead is asked a week before the end date.',
  approved: 'Approved by the lead. The certificate is issued on the end date if every criterion passes.',
  issued: 'Certificate issued.',
};

export function completionStateText(state: CompletionState): string {
  return STATE_TEXT[state];
}

/**
 * The engagements the desk lists: those ending within the horizon or already past it, and any that is
 * held whatever its date. Issued ones stay on the list while their record is open, at the bottom, so the
 * people team can see the serial and close the record. Ordered: needs someone first, then by end date.
 */
export function completionQueue(list: readonly Engagement[], horizonDays = COMPLETION_HORIZON_DAYS): CompletionItem[] {
  const horizon = Math.max(1, Math.trunc(Number(horizonDays) || COMPLETION_HORIZON_DAYS));
  const out: CompletionItem[] = [];
  for (const e of list || []) {
    if (!e || !e.employeeId) continue;
    const state = completionState(e);
    const held = state === 'held-by-hr' || state === 'held-by-lead';
    const days = typeof e.daysLeft === 'number' && Number.isFinite(e.daysLeft) ? e.daysLeft : null;
    const inWindow = days !== null && days <= horizon;
    if (!held && !inWindow) continue;
    const reviewDue = days !== null && days <= 7 && (state === 'waiting-lead' || state === 'not-asked');
    const approvedPast = state === 'approved' && days !== null && days < 0;
    out.push({
      employeeId: String(e.employeeId),
      fullName: String(e.fullName || ''),
      designation: String(e.designation || ''),
      endDate: e.endDate || null,
      daysLeft: days,
      state,
      stateText: approvedPast
        ? 'Approved by the lead, and the end date has passed without a certificate: a criterion is not met yet. Open the review to see which.'
        : STATE_TEXT[state],
      needsSomeone: held || reviewDue || approvedPast,
      lorSerial: e.lorSerial || null,
      certificateSerial: e.certificateSerial || null,
    });
  }
  out.sort((a, b) => {
    if (a.needsSomeone !== b.needsSomeone) return a.needsSomeone ? -1 : 1;
    const ai = a.state === 'issued' ? 1 : 0;
    const bi = b.state === 'issued' ? 1 : 0;
    if (ai !== bi) return ai - bi;
    const ad = a.daysLeft === null ? Number.POSITIVE_INFINITY : a.daysLeft;
    const bd = b.daysLeft === null ? Number.POSITIVE_INFINITY : b.daysLeft;
    if (ad !== bd) return ad - bd;
    return a.fullName.localeCompare(b.fullName);
  });
  return out;
}

/** "Ends in 5 days", "Ends today", "Ended 3 days ago", or the date alone when no count is known. */
export function endsText(item: Pick<CompletionItem, 'endDate' | 'daysLeft'>): string {
  const d = item.daysLeft;
  if (d === null) return item.endDate ? 'Ends ' + item.endDate : 'No end date recorded';
  if (d === 0) return 'Ends today' + (item.endDate ? ' (' + item.endDate + ')' : '');
  if (d > 0) return 'Ends in ' + d + (d === 1 ? ' day' : ' days') + (item.endDate ? ' (' + item.endDate + ')' : '');
  const ago = -d;
  return 'Ended ' + ago + (ago === 1 ? ' day' : ' days') + ' ago' + (item.endDate ? ' (' + item.endDate + ')' : '');
}

/** The review page that does the work. Nothing on the desk decides a completion by itself. */
export function completionReviewHref(employeeId: string): string {
  return '/portal/manager/completion/' + encodeURIComponent(String(employeeId || '').toLowerCase());
}

/**
 * WHO MAY REVIEW THIS COMPLETION. The reporting lead (from the org graph) or the people desk
 * (employee.manage), and never the person themselves: approving your own completion issues your own
 * certificate, and writing your own recommendation signs a credential about yourself.
 *
 * `own` is what the viewer's own employee lookup said: their record id, 'none' when they have no
 * record (so it cannot be this one), or 'unknown' when the lookup failed or was ambiguous. An unknown
 * answer may still READ the review (it shows work facts only) but may not decide it, because whether it
 * is their own cannot be told.
 */
export type ReviewerSelf = { kind: 'record'; employeeId: string } | { kind: 'none' } | { kind: 'unknown' };

export interface ReviewAccess {
  view: boolean;
  decide: boolean;
  /** Set when the viewer is refused something: the sentence to show. */
  refusal: string | null;
}

export function completionReviewAccess(f: {
  holdsEmployeeManage: boolean;
  isLead: boolean;
  targetEmployeeId: string;
  self: ReviewerSelf;
}): ReviewAccess {
  if (!f.holdsEmployeeManage && !f.isLead) {
    return { view: false, decide: false, refusal: 'Only the person\'s lead, or the People desk, can review a completion.' };
  }
  const target = String(f.targetEmployeeId || '').trim().toLowerCase();
  if (f.self.kind === 'record' && String(f.self.employeeId || '').trim().toLowerCase() === target) {
    return {
      view: false, decide: false,
      refusal: 'This is your own record. Your completion, your certificate and any recommendation about you are decided by your lead or by somebody else on the people team.',
    };
  }
  if (f.self.kind === 'unknown') {
    return {
      view: true, decide: false,
      refusal: 'Your own employee record could not be confirmed just now, so this review cannot be decided from your account: whether it is your own cannot be told. Reload in a moment, or ask somebody else on the people team.',
    };
  }
  return { view: true, decide: true, refusal: null };
}

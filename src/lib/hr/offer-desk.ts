// OFFER LETTERS ON THE HR DESK: the list, the one door to the shared handler, and who may read a letter.
//
// The rules are in offer-desk-rule.ts (pure); the handler is offer-actions.ts, the same one the admin
// console runs. This file only reads the candidates at the desk's two stages (interview, to extend the
// offer, and offer, for the letter) and puts the desk's refusals in front of that handler. Approved by
// the owner on 2026-12-26; extending the offer added on 2026-12-30.
import { db } from '@/lib/db';
import { applications, offerLetters } from '@/lib/db/schema';
import { desc, eq } from 'drizzle-orm';
import { can } from '@/lib/auth/permissions';
import { requireHrDesk } from '@/lib/workforce/hr-desk';
import { offerClock } from '@/lib/offer-clock';
import { civilToday } from '@/lib/page-safety';
import {
  NOT_ALLOWED_OFFER, runOfferAction, type OfferActionInput, type OfferActionResult,
} from '@/lib/hr/offer-actions';
import {
  DESK_EXTEND_STAGE, DESK_OFFER_STAGE, deskCaseRefusal, deskPostRefusal, isOfferStage, isOwnOffer, type DeskOfferActor,
} from '@/lib/hr/offer-desk-rule';

const why = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

/** The most rows the list reads. More than this is said on the page, never dropped silently. */
export const DESK_OFFER_LIST_LIMIT = 200;

export interface DeskOfferRow {
  applicationId: string;
  candidateName: string;
  roleTitle: string;
  department: string;
  /** The viewer's own application: listed, never linked. */
  own: boolean;
  /** Where the letter stands, in a word or two. */
  letterLabel: string;
  /** One sentence on its dates, from offerClock(). */
  letterSentence: string;
  /** 'red' for a letter that is dead or overdue, 'hot' for one due soon, '' otherwise. */
  tone: '' | 'hot' | 'red';
}

export interface DeskOfferList {
  rows: DeskOfferRow[];
  /** True when there may be more than the list shows. */
  capped: boolean;
  /** Set when the list could not be read. The rows are then empty because they are unknown. */
  error: string | null;
}

/** The two stages the desk lists: the interview stage, to extend the offer, and the offer stage. */
export type DeskOfferStage = typeof DESK_OFFER_STAGE | typeof DESK_EXTEND_STAGE;

/**
 * Everybody at one of the desk's two stages (the offer stage unless told otherwise), newest first,
 * with where their letter stands.
 *
 * The columns are what the list shows and no more: no address, no pay, nothing from the application
 * itself. One application can carry more than one letter row (the column is not unique); the newest
 * is shown.
 */
export async function readDeskOfferCases(actor: DeskOfferActor, stage: DeskOfferStage = DESK_OFFER_STAGE): Promise<DeskOfferList> {
  // Only the two stages the desk shows; anything else reads the offer stage, never the pool.
  const status: DeskOfferStage = stage === DESK_EXTEND_STAGE ? DESK_EXTEND_STAGE : DESK_OFFER_STAGE;
  let raw: any[];
  try {
    raw = await db.select({
      applicationId: applications.id,
      firstName: applications.firstName,
      lastName: applications.lastName,
      email: applications.email,
      applicantUserId: applications.applicantUserId,
      roleTitle: applications.roleTitleSnapshot,
      department: applications.departmentSnapshot,
      offerId: offerLetters.id,
      offerStatus: offerLetters.status,
      offerName: offerLetters.candidateName,
      offerEmail: offerLetters.candidateEmail,
      createdUserId: offerLetters.createdUserId,
      responseDeadline: offerLetters.responseDeadline,
      expiryDate: offerLetters.expiryDate,
      signedAt: offerLetters.signedAt,
      withdrawnAt: offerLetters.withdrawnAt,
      declinedAt: offerLetters.declinedAt,
    })
      .from(applications)
      .leftJoin(offerLetters, eq(offerLetters.applicationId, applications.id))
      .where(eq(applications.status, status))
      .orderBy(desc(applications.updatedAt), desc(offerLetters.createdAt))
      .limit(DESK_OFFER_LIST_LIMIT + 1);
  } catch (e: any) {
    console.error('[offer-desk] list read failed -', why(e));
    return { rows: [], capped: false, error: why(e) };
  }
  const list = Array.isArray(raw) ? raw : [];
  const today = civilToday();
  const seen = new Set<string>();
  const rows: DeskOfferRow[] = [];
  for (const r of list) {
    const appId = String(r.applicationId || '');
    if (!appId || seen.has(appId)) continue;
    seen.add(appId);
    const hasLetter = !!r.offerId;
    const clock = offerClock(hasLetter ? {
      status: r.offerStatus, responseDeadline: r.responseDeadline, expiryDate: r.expiryDate,
      signedAt: r.signedAt, withdrawnAt: r.withdrawnAt, declinedAt: r.declinedAt,
    } : null, today);
    const name = String((hasLetter && r.offerName) || ((r.firstName || '') + ' ' + (r.lastName || '')).trim() || 'Unnamed candidate');
    const dead = ['withdrawn', 'declined', 'expired', 'overdue'].includes(String(clock.state));
    rows.push({
      applicationId: appId,
      candidateName: name,
      roleTitle: String(r.roleTitle || ''),
      department: String(r.department || ''),
      own: isOwnOffer({
        app: { applicantUserId: r.applicantUserId, email: r.email },
        offer: hasLetter ? { createdUserId: r.createdUserId, candidateEmail: r.offerEmail } : null,
        actor,
      }),
      letterLabel: clock.label,
      letterSentence: clock.sentence,
      tone: dead ? 'red' : clock.state === 'due_soon' ? 'hot' : '',
    });
  }
  return { rows: rows.slice(0, DESK_OFFER_LIST_LIMIT), capped: list.length > DESK_OFFER_LIST_LIMIT, error: null };
}

/**
 * THE DESK'S ONE DOOR TO THE HANDLER. Every refusal is asked before runOfferAction() is called, so a
 * refused POST writes nothing, notifies nobody and sends nothing.
 *
 * mayIssueOffer is can(user, 'offers.edit'), asked by the page and asked again here.
 */
export async function runDeskOfferAction(
  input: Omit<OfferActionInput, 'surface' | 'surfacePath'>,
): Promise<OfferActionResult> {
  const refuse = (message: string): OfferActionResult =>
    ({ errorMsg: message, successMsg: '', letterSendRemoved: [], offer: input.existingOffer });
  if (!input.mayIssueOffer) return refuse(NOT_ALLOWED_OFFER);
  const onCase = deskCaseRefusal({ app: input.app, offer: input.existingOffer, actor: input.actor });
  if (onCase) return refuse(onCase.title + '. ' + onCase.reason + ' Nothing was changed.');
  const onPost = deskPostRefusal({
    action: String(input.fd.get('action') || ''),
    get: (key) => input.fd.get(key),
    app: input.app,
    offer: input.existingOffer,
  });
  if (onPost) return refuse(onPost);
  return runOfferAction({ ...input, surface: 'desk', surfacePath: '/portal/hr/offers/[id]' });
}

/**
 * MAY THIS PERSON READ THIS LETTER FROM THE DESK? For /portal/offer/[token], which shows a letter to
 * its candidate (who may sign it) and to staff (who may only read it).
 *
 * Yes only when every desk rule holds: the desk opens for them, they hold offers.edit, the application
 * is at the offer stage, and it is not their own. Fails closed: any read that does not answer is a no.
 */
export async function deskMayReadOffer(
  user: any,
  offer: { applicationId?: unknown; createdUserId?: unknown; candidateEmail?: unknown } | null | undefined,
): Promise<boolean> {
  try {
    if (!user?.id || !offer?.applicationId || !can(user, 'offers.edit')) return false;
    const gate = await requireHrDesk(user, '/portal/hr/offers');
    if (!gate.ok) return false;
    const rows = await db.select({
      status: applications.status,
      email: applications.email,
      applicantUserId: applications.applicantUserId,
    }).from(applications).where(eq(applications.id, String(offer.applicationId))).limit(1);
    const app = (Array.isArray(rows) ? rows : [])[0];
    if (!app) return false;
    // A letter is read from the desk only at the offer stage: the interview stage is on the desk to
    // extend the offer, and a letter left from an earlier round is not part of that.
    if (!isOfferStage(app)) return false;
    return deskCaseRefusal({ app, offer, actor: { id: user.id, email: user.email } }) === null;
  } catch (e: any) {
    console.error('[offer-desk] letter read check failed -', why(e));
    return false;
  }
}

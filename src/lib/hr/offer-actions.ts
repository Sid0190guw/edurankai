// THE OFFER LETTER, ISSUED FROM ONE PLACE.
//
// Everything /admin/applications/[id]/offer-letter.astro did on a POST, and everything it worked out
// for its form, moved here on 2026-12-26 so the HR desk (/portal/hr/offers/[applicationId]) runs the
// same handler rather than a copy of it. The comments came with the code: they are the history of what
// went wrong on this path, and the reasons still hold.
//
// WHAT CHANGED IN THE MOVE, AND NOTHING ELSE DID:
//   - every action that finishes writes an audit row (offer.extended, offer.letter.issued,
//     offer.letter.draft_saved, offer.letter.withdrawn), with where it was taken; before, only an edit
//     to a sent letter (offer.letter.edited) and the email (hr.letter.emailed) were recorded;
//   - a letter that has gone out can no longer be saved back to a draft by a hand-built POST;
//   - a withdrawal taken on the HR desk names the next step in words the desk can act on.
//
// WHO MAY CALL IT is the caller's question, asked before this runs: the admin page passes
// can(user, 'offers.edit'); the HR desk goes through runDeskOfferAction() in offer-desk.ts, which adds
// its own refusals first. This module never decides access on its own.
import { randomBytes, createHmac } from 'node:crypto';
import { db } from '@/lib/db';
import { applications, offerLetters, users, applicationMessages, roles } from '@/lib/db/schema';
// The offer path had NO compensation guard at all - see the doc comment on offerCompensationFor.
import { offerCompensationFor } from '@/lib/compensation-text';
import { generateInternalHandle } from '@/lib/auth/handle';
import { eq, and, desc } from 'drizzle-orm';
import { resolveEngagementPolicy, hoursForEditing } from '@/lib/engagement-policy';
// The stamp that says which clauses a letter carries. A letter without it keeps its earlier terms.
import { OFFER_TERMS_VERSION } from '@/lib/hr/offer-letter-doc';
// The funnel engine. applications.stage is never written by hand from here — advanceStage() owns the
// column, its history table and the notification that goes with a move.
import { advanceStage } from '@/lib/application-stages';
import { civilToday } from '@/lib/page-safety';
// One place decides how much time is left and whether a revoke may be offered. The candidate's
// page has counted these dates down since the table was written; this side showed nothing.
import { offerClock, isCivilDate } from '@/lib/offer-clock';
// A work mode was written into every offer letter as "Remote" by default. The company does not
// offer remote work: permanent roles are on site, and hybrid exists only for internships and
// apprenticeships. The same module the careers pages use decides it here, so an offer letter cannot
// promise terms the job posting does not.
import {
  workModeTitle, resolveWorkMode,
  offerableWorkModes, offerWorkModeTitle, resolveOfferWorkMode,
} from '@/lib/work-mode';
import { sendLetterEmail } from '@/lib/hr/letter-mail';
// The card the offer email carries: role, dates and reference at a glance, with the logo. NOT the
// letter - the signable copy at the token URL stays the only copy of the terms. See brand-doc.ts.
import { offerSummaryHtml } from '@/lib/hr/brand-doc';
import { publicUrl } from '@/lib/public-origin';
// AN OFFER TAKES A SEAT (Recruitment C2). Whether a letter takes a seat, whether one is free, and the
// row lock under which the letter is written when the site switch recruitmentSeatGate is on. The switch
// is read strictly: one that cannot be read is treated as on (featureSwitchState in feature-flags.ts).
import { featureSwitchState } from '@/lib/feature-flags';
import {
  seatFromLetter, seatPrecheck, writeUnderSeatLock, readOfferSeat, waitlistHint, applicationHoldsSeat, seatGateAudit,
  NO_SEAT_CHECK, type SeatPrecheck,
} from '@/lib/recruitment/seat-guard';
import { offerState } from '@/lib/recruitment/seats';
// The waitlist keeps its own history (who, when, why, and how each place closed), so nothing about a
// candidate is written into the vacancy history from here.
import { addToWaitlist, closeWaitlistEntry, applicationIsOpen } from '@/lib/recruitment/waitlist';

/** What the handler is refused with when the caller does not hold offers.edit. */
export const NOT_ALLOWED_OFFER = 'You do not hold the authority to issue or send offer letters. '
  + 'Ask someone on the People desk.';

// Terminal states an offer may not be emailed in. A plain list, written when this lived in an .astro
// page, where a typed Record is not safe to read; src/lib/offer-send-guards.test.ts pins it.
export const DEAD_OFFER_STATES = ['withdrawn', 'declined', 'expired'];

/** What the candidate reads on their application thread when they are put on a waitlist. */
// It promises nothing the waitlist does not decide: an application can still be closed for other
// reasons (the hiring clock among them), so it says only that the waitlist does not close it.
export const WAITLIST_THREAD_MESSAGE = 'Every seat for this role is held at the moment, so you have been placed on its waitlist. '
  + 'Being on the waitlist does not close your application. If a seat comes back and it is offered to you, you will be told.';

/**
 * A refusal found under the seat lock, after the form was accepted. Thrown so that nothing after the
 * write runs (no stage move, no notice, no email), and caught at the foot of the handler, which shows
 * its sentence as it is. The write it interrupted was rolled back.
 */
class OfferRefused extends Error {}

// The application-status wording used on /admin/applications/[id], repeated here as pairs (the shape
// it had in the .astro page this came from).
const APP_STATUS_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['submitted', 'Submitted'], ['reviewing', 'Under Review'], ['task_sent', 'Task / Walkthrough sent'],
  ['interview', 'Interview'], ['offer', 'Offer Extended'], ['hired', 'Hired'],
  ['rejected', 'Closed'], ['withdrawn', 'Withdrawn'],
];
export function appStatusWord(s: string): string {
  const hit = APP_STATUS_WORDS.find((p) => p[0] === String(s || ''));
  return hit ? hit[1] : String(s || 'unset');
}

function genToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghjkmnpqrstuvwxyz';
  let t = '';
  const bytes = randomBytes(32);
  for (let i = 0; i < 32; i++) t += chars[bytes[i] % chars.length];
  return t;
}

function integrityHmac(parts: string[]): string {
  const secret = import.meta.env.OFFER_INTEGRITY_SECRET || process.env.OFFER_INTEGRITY_SECRET || 'dev-fallback-change-in-prod';
  return createHmac('sha256', secret).update(parts.join('|')).digest('hex').slice(0, 16);
}

function genPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const pwBytes = randomBytes(16);
  let p = '';
  for (let i = 0; i < 16; i++) {
    if (i > 0 && i % 4 === 0) p += '-';
    p += chars[pwBytes[i] % chars.length];
  }
  return p;
}

async function createUserAccount(email: string, fullName: string, plaintextPw: string, templateType: string): Promise<{userId: string, handle: string, isNew: boolean} | null> {
  try {
    const { hashPassword } = await import('@/lib/auth/password');
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      // Existing account: keep their password (they already know it) - never reset
      // it here or we lock the applicant out of the portal they signed up through.
      // Just ensure the account is active and carries an internal handle.
      const existingUserId = existing[0].id;
      const u = await db.select({ h: users.internalHandle, n: users.name }).from(users).where(eq(users.id, existingUserId)).limit(1);
      let handle = u[0]?.h || null;
      if (!handle) {
        handle = await generateInternalHandle(fullName);
      }
      await db.update(users).set({ internalHandle: handle, isActive: true, updatedAt: new Date() }).where(eq(users.id, existingUserId));
      return { userId: existingUserId, handle, isNew: false };
    }
    // A candidate who has not accepted yet is NOT staff. This used to create the account as
    // 'editor', which meant merely SENDING an offer handed out internal access — and 'editor'
    // passes every `role !== 'applicant'` test in the codebase. The account is created as
    // 'applicant' (which is all /portal and /portal/employee need). Signing the offer no longer
    // promotes it either (see "PRIVILEGE ESCALATION, REMOVED" in /portal/offer/[token].astro): a
    // console role is given by hand on /admin/users, and the HR desk role only when onboarding on a
    // People & Talent record completes (src/lib/workforce/desk-role-grant.ts).
    let role: any = 'applicant';
    const hashed = await hashPassword(plaintextPw);
    const inserted = await db.insert(users).values({
      email,
      name: fullName,
      passwordHash: hashed,
      role,
      isActive: true
    }).returning({ id: users.id });
    const newUserId = inserted[0]?.id;
    if (!newUserId) return null;
    const handle = await generateInternalHandle(fullName);
    await db.update(users).set({ internalHandle: handle }).where(eq(users.id, newUserId));
    return { userId: newUserId, handle, isNew: true };
  } catch (e) {
    console.error('createUserAccount failed:', e);
    return null;
  }
}

/** What the desk is told instead of a new account's temporary password. */
const NEW_ACCOUNT_ON_DESK = (email: string) =>
  'A portal account was made for the candidate under ' + email + '. Its password is not shown on the desk: '
  + 'the candidate sets it with "Forgot password" on the sign-in page, which the covering message the desk '
  + 'starts from tells them to do.';

/** Who is acting: the signed-in account. */
export interface OfferActor {
  id: string;
  name?: string | null;
  email?: string | null;
}

/** The four fields the pay allowlist judges a letter by, the same four the job advert is judged by. */
export interface OfferPayRole {
  level: any;
  engagementType: any;
  title: any;
  slug: string;
}

export interface OfferCase {
  /** The application row, as the page read it. Its status is updated in place by an action. */
  app: any;
  payRole: OfferPayRole;
  /** The offer letter on this application, or null. */
  existingOffer: any | null;
}

/**
 * The application and its offer letter. Null when there is no such application.
 *
 * The two reads throw on a database failure, exactly as they did at the top of the page: a page that
 * cannot read the application has nothing true to show. The role-slug lookup is the only one that
 * degrades, and it degrades to the unpaid side.
 */
export async function loadOfferCase(id: string): Promise<OfferCase | null> {
  const found = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  if (found.length === 0) return null;
  const app: any = found[0];
  // THE SLUG IS THE ONLY THING THAT MAY MAKE A TRAINEE PAID (the allowlist in compensation-text.ts),
  // and applications stores no slug snapshot - only roleId and roleTitleSnapshot. One lookup, so the
  // offer letter is judged by the same four fields the job advert is. A general application carries no
  // roleId and a failed read leaves the slug empty; both land on the unpaid side, which is the only
  // safe direction for a document somebody signs.
  let payRoleSlug = '';
  if (app.roleId) {
    try {
      const rr = await db.select({ slug: roles.slug }).from(roles).where(eq(roles.id, app.roleId)).limit(1);
      if (rr.length > 0) payRoleSlug = String(rr[0].slug || '');
    } catch (e: any) {
      console.error('[offer-letter] role slug lookup -', e?.cause?.message || e?.message);
    }
  }
  const payRole = {
    level: app.level, engagementType: app.engagementType,
    title: app.roleTitleSnapshot, slug: payRoleSlug,
  };

  // The newest letter, which is the one the seat count reads (vacancy-register.ts, latest_offer). One
  // application has one letter; if a second was ever written, both read the same one.
  const existing = await db.select().from(offerLetters).where(eq(offerLetters.applicationId, id))
    .orderBy(desc(offerLetters.createdAt)).limit(1);
  return { app, payRole, existingOffer: existing.length > 0 ? existing[0] : null };
}

export interface OfferActionInput {
  fd: FormData;
  applicationId: string;
  app: any;
  payRole: OfferPayRole;
  existingOffer: any | null;
  actor: OfferActor;
  /** can(actor, 'offers.edit'), asked by the caller. Every action is refused without it. */
  mayIssueOffer: boolean;
  /** Which screen the action came from. Changes one sentence, never what an action does. */
  surface: 'console' | 'desk';
  /** Written on the audit row, so the log says where the action was taken. */
  surfacePath: string;
}

export interface OfferActionResult {
  errorMsg: string;
  successMsg: string;
  /** The sanitiser's report on the covering message, when it removed anything. */
  letterSendRemoved: { kind: string; name: string; reason: string }[];
  /** The offer letter as it stands after the action, read again. */
  offer: any | null;
}

/**
 * Run one POST from the offer form: extend_offer, email_offer, generate or withdraw.
 *
 * Never decides who may act (see the header). Reports rather than throws for everything but the two
 * reads the page always let throw: the action itself is caught and reported as "Failed: <reason>".
 */
export async function runOfferAction(input: OfferActionInput): Promise<OfferActionResult> {
  // The page's own names, so the handler below reads exactly as it did where it came from.
  const fd = input.fd;
  const id = input.applicationId;
  const app = input.app;
  const payRole = input.payRole;
  const user = input.actor;
  const mayIssueOffer = input.mayIssueOffer;
  const NOT_ALLOWED = NOT_ALLOWED_OFFER;
  let existingOffer = input.existingOffer;
  let errorMsg = '';
  let successMsg = '';
  // There is NO EMAIL FALLBACK for the push, so the push is the only thing that tells a candidate an
  // offer exists — and it sat inside a bare catch while the page printed "Offer sent." A candidate who
  // is never told has not been sent anything.
  let candidateNotTold = '';
  // The candidate's six-step tracker, reported separately from the letter itself.
  let stageNotMoved = '';
  // THE LETTER COULD NOT BE SENT TO THE PERSON IT WAS ABOUT.
  //
  // This page generates a real record — offer_letters, with a token, a reference number and an
  // integrity hash — moves the application to "offer", creates the portal account and pushes a
  // notification. It said so about itself, in its own comment forty lines below: "this file sends no
  // email either. The candidate learned about their offer only if an admin told them by hand."
  //
  // A push notification reaches a device that has granted permission and installed the app. An offer
  // is the one message a candidate reads in their inbox. So this is the missing step, and it is a
  // LINK rather than a copy of the letter on purpose: the offer at /portal/offer/<token> is the
  // signable document, and a candidate who treats an emailed copy as the artefact is a candidate who
  // never signs.
  //
  // Declared ABOVE the POST handler that assigns them. `const` is not hoisted and this page's own
  // header says what that has cost here before.
  let letterSendOk = '';
  let letterSendErr = '';
  let letterSendRemoved: { kind: string; name: string; reason: string }[] = [];
  // THE DESK IS NEVER SHOWN A CANDIDATE'S PASSWORD. The console has always printed the temporary password
  // of an account this handler creates, once, for the operator to pass on. Whoever holds it can sign in as
  // the candidate, and the candidate's letter is signed from their own account. The desk does not need
  // it: the account exists under the candidate's own address, and the covering message the form starts
  // from tells them to set their password with "Forgot password". The console's message is unchanged.
  const showsPassword = input.surface !== 'desk';
  // Set where an action has finished; written once, after the handler.
  let audit: { action: string; entity: string; entityId: string; diff: Record<string, unknown> } | null = null;
  // THE SEAT. What this write does to the role's seats, decided before anything is written (see
  // seatPrecheck in src/lib/recruitment/seat-guard.ts). `issuedNow` is set where a write leaves a letter
  // holding a seat it did not hold, so a waitlist place for this application is closed as offered after.
  let seatCheck: SeatPrecheck = NO_SEAT_CHECK;
  let issuedNow = false;
  let seatWarning = '';
  // Set when a portal account was made after the letter but could not be linked to it.
  let accountNotLinked = '';
  // Set when a letter was issued but its application could not be moved to the offer stage.
  let applicationNotMoved = '';
  const seatToday = civilToday();
  const seatRoleId = app && app.roleId ? String(app.roleId) : '';
  const seatActor = { userId: String(user.id || ''), name: String(user.name || user.email || 'People desk') };
  // A closed application (closed, withdrawn or hired) is never offered the waitlist.
  const appOpen = applicationIsOpen(app?.status);
  /** Write through the lock when the gate is on; as before when it is off. */
  const underSeat = async <T>(write: (ex: any) => Promise<T>, expectNoLetter: boolean): Promise<T> => {
    if (!seatCheck.enforced) return write(db);
    const w = await writeUnderSeatLock({ roleId: seatCheck.roleId, applicationId: id, todayIso: seatToday, expectNoLetter, write });
    if (!w.ok) throw new OfferRefused(w.error + await waitlistHint(w.decision, appOpen, seatRoleId, id));
    return w.value;
  };
  /** The seat gate's switch, read strictly: null when it cannot be read, which the precheck treats as on. */
  const seatGate = () => featureSwitchState('recruitmentSeatGate');
  /**
   * Move the application to the offer stage once a letter is issued. Reported, never thrown: the letter
   * is already written, and a failure here used to fall to the foot of the handler as "Failed: ...",
   * which read as the letter not having been issued.
   */
  const moveToOfferStage = async () => {
    try {
      await db.update(applications).set({ status: 'offer', updatedAt: new Date() }).where(eq(applications.id, id));
      app.status = 'offer';
    } catch (e: any) {
      const why = e?.cause?.message || e?.message || 'unknown reason';
      console.error('[offer-letter] the application was not moved to the offer stage for', id, '-', why);
      applicationNotMoved = 'The letter is issued, but the application was not moved to the offer stage (' + why
        + '), so it still reads "' + appStatusWord(app.status) + '" in the funnel. '
        + (input.surface === 'desk'
          ? 'Its status is set in the admin console by whoever runs applications.'
          : 'Set it on the application page (Status panel at /admin/applications/' + id + ').');
    }
  };
  /** Link an account made after the letter was written. Reported, never thrown: the letter stands. */
  const linkAccount = async (where: any, userId: string) => {
    try {
      await db.update(offerLetters).set({ createdUserId: userId }).where(where);
    } catch (e: any) {
      const why = e?.cause?.message || e?.message || 'unknown reason';
      console.error('[offer-letter] account not linked to the letter for application', id, '-', why);
      accountNotLinked = 'The portal account was made, but linking it to the letter failed (' + why
        + '), so the candidate may be refused when they open the letter. Tell whoever runs the console.';
    }
  };

  const action = fd.get('action') as string;

  // Every action this page accepts changes an offer. Checked once, here, rather than four times
  // inside branches where the next one added would forget it.
  if (!mayIssueOffer) {
    errorMsg = NOT_ALLOWED;
  } else
  try {
    if (action === 'extend_offer' && (seatCheck = await seatPrecheck({
      // AN OFFER EXTENDED IS AN OFFER. With the seat gate on it is refused when no seat is free, as a
      // letter is. It reserves nothing (a seat is held by a letter), so nothing is locked here: the letter
      // that follows is counted again, under the lock.
      roleId: seatRoleId, applicationId: id, todayIso: seatToday,
      before: existingOffer ? seatFromLetter(existingOffer) : null,
      after: seatFromLetter({ status: 'sent', expiryDate: null }),
      gateEnforced: seatGate,
      verb: 'extended',
    })).refusal) {
      errorMsg = seatCheck.refusal + await waitlistHint(seatCheck.decision, appOpen, seatRoleId, id);
    } else if (action === 'extend_offer') {
      // Milestone only: mark the application stage as "offer extended" without
      // sending the formal letter. The letter is a separate step below.
      await db.update(applications).set({ status: 'offer', updatedAt: new Date() }).where(eq(applications.id, id));
      // The same omission as the letter branch below, on the milestone-only path: status moved and
      // applications.stage did not, so the candidate's six-step tracker went on showing an earlier
      // step after they had been told an offer was coming.
      try {
        const _moved = await advanceStage({
          applicationId: id,
          toStage: 'decision',
          actorUserId: user.id,
          actorName: user.name || user.email || 'People desk',
          note: 'Offer extended. The formal letter follows.',
        });
        if (!_moved.ok) {
          console.error('[offer-letter] tracker did not move for application', id, '-', _moved.error);
          stageNotMoved = 'The offer stage is recorded, but the candidate’s six-step tracker did not move: '
            + (_moved.error || 'unknown reason') + ' - they still see the previous step.';
        }
      } catch (e: any) {
        console.error('[offer-letter] tracker did not move for application', id, '-', e?.cause?.message || e?.message);
        stageNotMoved = 'The offer stage is recorded, but the candidate’s six-step tracker did not move: '
          + (e?.cause?.message || e?.message || 'unknown reason') + ' - they still see the previous step.';
      }
      try {
        await db.insert(applicationMessages).values({
          applicationId: id,
          senderUserId: user.id,
          senderRole: 'system',
          senderName: 'System',
          body: 'Offer extended to the candidate. A formal offer letter will follow.',
          isSystem: true
        });
      } catch (e: any) {
        // The thread entry is what the candidate reads on their application page. The stage change
        // above has committed, so this cannot abort — but it must not vanish either.
        console.error('[offer-letter] the "offer extended" thread message was not written for', id, '-', e?.cause?.message || e?.message);
        candidateNotTold = 'The offer stage was recorded, but the note explaining it was NOT added to the candidate\'s thread.';
      }
      // Nothing on this page notified anyone: this branch bypasses [id].astro entirely, so
      // neither pushNotify.applicationStatus nor pushApplicant.offerExtended ran, and this file
      // sends no email either. The candidate learned about their offer only if an admin told them
      // by hand. Both sends are individually guarded — the enclosing try/catch sets
      // errorMsg = 'Failed: ...', so an unguarded push throw would report failure to the admin
      // even though the offer stage had already committed.
      // Build the name inline: fullName/shortId are declared with const further down the file.
      const _candName = ((app.firstName || '') + ' ' + (app.lastName || '')).trim() || app.email || 'The candidate';
      const _roleTitle = app.roleTitleSnapshot || 'the role';
      if (app.applicantUserId) {
        try {
          const { sendPushToUser } = await import('@/lib/push');
          await sendPushToUser(app.applicantUserId, {
            type: 'applicant_offer',
            title: 'You have an offer',
            body: 'An offer has been extended for ' + _roleTitle + '. The formal letter follows shortly.',
            url: '/portal/applications/' + id,
            tag: 'offer-extended-' + id,
          });
        } catch (e: any) {
          console.error('[offer-letter] "offer extended" notification failed for', id, '-', e?.cause?.message || e?.message);
          candidateNotTold = 'The candidate was NOT notified that an offer has been extended — tell them yourself.';
        }
      } else {
        candidateNotTold = 'This application has no portal account attached, so the candidate could not be notified that an offer has been extended.';
      }
      try {
        const { sendPushToAdmins } = await import('@/lib/push');
        await sendPushToAdmins({
          type: 'offer_extended',
          title: 'Offer extended',
          body: _candName + ' - ' + _roleTitle,
          url: '/admin/applications/' + id,
          tag: 'offer-extended-admin-' + id,
        }, user.id);
      } catch (e: any) {
        // Admin-side notice only — never blocks the offer, but never silent either.
        console.error('[offer-letter] admin notification failed -', e?.cause?.message || e?.message);
      }
      app.status = 'offer';
      successMsg = 'Offer extension confirmed. Application stage is now "Offer". Send the formal letter below when ready.';
      if (seatCheck.note) seatWarning = seatCheck.note;
      audit = { action: 'offer.extended', entity: 'application', entityId: id, diff: { seatGate: seatGateAudit(seatCheck), seatCounted: seatCheck.takesSeat } };
    } else if (action === 'email_offer') {
      // Only ever for a letter that already exists and has already been issued. Emailing a DRAFT
      // would hand somebody a link to a document the desk has not finished writing.
      if (!existingOffer) {
        errorMsg = 'There is no offer letter to email yet. Generate and send it first.';
      } else if (existingOffer.status === 'draft') {
        errorMsg = 'That offer is still a draft. Send it first, then email the candidate their link.';
      } else if (DEAD_OFFER_STATES.includes(offerClock(existingOffer as any, civilToday()).state)) {
        // A WITHDRAWN, DECLINED OR EXPIRED OFFER MUST NOT GO OUT AS A LIVE ONE. The guard above
        // tested only "no offer" and "draft", so every terminal state fell through to the send -
        // and letter-mail.ts labels the button "Open the signed copy", so a revoked offer would have
        // arrived under a call to action inviting the candidate to sign it. offerClock() already
        // computed the right answer for the panel below; the handler simply never asked it.
        //
        // A SIGNED offer is deliberately still sendable: a candidate who lost the message should be
        // able to be sent their own signed copy again.
        errorMsg = 'That offer is ' + offerClock(existingOffer as any, civilToday()).label.toLowerCase()
          + ', so nothing was emailed. Issue a new offer letter if the candidate should have one.';
      } else {
        const out = await sendLetterEmail({
          actorUserId: user.id,
          typeKey: 'offer:offer',
          noteHtml: String(fd.get('noteHtml') || ''),
          // A SUMMARY, NOT THE LETTER. The letter lives at its token URL, where it can be read AND
          // SIGNED; a full copy in the body would be the same words with none of the consequence.
          // The card names the role and the dates so the email reads as an offer, not a bare link.
          letterHtml: offerSummaryHtml({
            candidateName: existingOffer.candidateName || '',
            roleTitle: existingOffer.roleTitle || '',
            department: existingOffer.department || '',
            employmentType: String((existingOffer.content as any)?.employmentType || ''),
            workMode: String((existingOffer.content as any)?.workMode || ''),
            duration: String((existingOffer.content as any)?.duration || ''),
            joiningDate: String(existingOffer.joiningDate || ''),
            responseDeadline: String(existingOffer.responseDeadline || ''),
            expiryDate: String(existingOffer.expiryDate || ''),
            refNumber: existingOffer.refNumber || '',
          }),
          ctx: {
            recipientName: existingOffer.candidateName || '',
            recipientEmail: String(fd.get('recipientEmail') || existingOffer.candidateEmail || '').trim(),
            roleTitle: existingOffer.roleTitle || '',
            department: existingOffer.department || '',
            refNumber: existingOffer.refNumber || '',
            issueDate: existingOffer.offerDate || '',
            letterUrl: publicUrl('/portal/offer/' + existingOffer.token),
          },
        });
        letterSendRemoved = out.removed;
        if (out.sent) letterSendOk = out.message;
        else letterSendErr = out.message;
      }
    } else if (action === 'generate') {
      const candidateName = ((fd.get('candidateName') as string) || '').trim();
      const candidateEmail = ((fd.get('candidateEmail') as string) || '').trim();
      const roleTitle = ((fd.get('roleTitle') as string) || '').trim();
      const department = ((fd.get('department') as string) || '').trim();
      // THE LAST INTERN FALLBACK IN A WRITE PATH.
      //
      // This form has no templateType input. `fd.get('templateType')` is therefore ALWAYS null, and
      // this line was writing template_type = 'intern' onto every single offer letter this page has
      // ever generated — Chief Officers included. The letter page treats that column as an override
      // REQUEST and refuses it wherever the agreed fields contradict it, which is why the leak was
      // no longer visible; but with no level recorded and no employment type typed, 'intern' was
      // still enough to supply the engagement and select the internship template on its own.
      //
      // The default is now "no request". A human who wants a specific template asks for one; nobody
      // asks for one by omission.
      const templateType = ((fd.get('templateType') as string) || '').trim();
      const employmentType = ((fd.get('employmentType') as string) || '').trim();
      // VALIDATED, not merely trusted. An offer letter records an arrangement agreed with one named
      // person, so all three modes are selectable here — but only those three. Anything the form did
      // not offer (an empty field, a hand-built POST, a value carried over from an older letter)
      // falls back to what this engagement would be ADVERTISED as, which is never remote.
      //
      // This is the offer path, deliberately distinct from the advertising path: /careers, the jobs
      // feed and the JobPosting structured data still speak in WorkMode, which has no remote member.
      const submittedWorkMode = ((fd.get('workMode') as string) || '').trim();
      const workMode = offerWorkModeTitle(resolveOfferWorkMode(employmentType, app.level, submittedWorkMode));
      const duration = ((fd.get('duration') as string) || '').trim();
      const hoursCommitment = ((fd.get('hoursCommitment') as string) || '').trim();
      // NORMALISED, not trusted. This box is free text and an operator can type a stipend into it
      // for a role that pays nothing - which is exactly how 49 job rows came to advertise stipends
      // before roleSchema started healing them. The offer letter is the document the candidate acts
      // on, so it gets the same treatment.
      const compensation = offerCompensationFor(payRole, ((fd.get('compensation') as string) || 'Unpaid').trim());
      const reportingTo = ((fd.get('reportingTo') as string) || '').trim();
      const candidatePhone = ((fd.get('candidatePhone') as string) || '').trim();
      const candidateCity = ((fd.get('candidateCity') as string) || '').trim();
      const offerDate = ((fd.get('offerDate') as string) || '').trim();
      const joiningDate = ((fd.get('joiningDate') as string) || '').trim();
      const expiryDate = ((fd.get('expiryDate') as string) || '').trim();
      const responseDeadline = ((fd.get('responseDeadline') as string) || '').trim();
      const signatoryName = ((fd.get('signatoryName') as string) || '').trim();
      const signatoryTitle = ((fd.get('signatoryTitle') as string) || '').trim();
      const customNote = ((fd.get('customNote') as string) || '').trim();
      const refNumber = ((fd.get('refNumber') as string) || '').trim();
      // The operator's covering message, written in the composer on the generate form. Read here
      // with every other field; the send below is the only thing that uses it.
      const offerNoteHtml = String((fd.get('noteHtml') as string) || '');
      const saveDraft = fd.get('saveDraft') === '1';
      // The Founder's wellbeing remark is optional per offer — some candidates would not welcome
      // it. The checkbox is unchecked by default, so it is only added when the sender opts in.
      const includeFounderRemark = fd.get('includeFounderRemark') === '1';

      // AN OFFER THAT HAS GONE OUT IS CORRECTED WITH A REASON. The letter can be changed after it is
      // sent - names get misspelt, dates move - but the candidate may already have read the earlier
      // wording, so every such change carries a note, kept on the letter's own record (content.editLog)
      // and in the audit log, and shown on this page.
      const editNote = ((fd.get('editNote') as string) || '').trim().slice(0, 1000);
      const isRevision = !!existingOffer && existingOffer.status !== 'draft';
      // A WITHDRAWN OR DECLINED LETTER SENT AGAIN IS A NEW OFFER. A correction used to set it back to
      // `sent` with the withdrawal or decline still on the row, so the candidate's page offered it for
      // signing while every seat count read it as withdrawn. The correction now clears them, keeps what
      // they said on the letter's own record (content.revivals), and the letter takes a seat again:
      // counted, and with the gate on written under the lock, like any new offer.
      const beforeSeat = existingOffer ? seatFromLetter(existingOffer) : null;
      const beforeState = beforeSeat ? offerState(beforeSeat, seatToday) : null;
      // A SIGNED LETTER IS A CONTRACT. Saving this form over one used to flip it back to "sent" with the
      // old signature still attached to new terms. Changing it now means reissuing it: the signed copy is
      // kept on the record, the signature is cleared, and the person signs again. Signed is read as the
      // form reads it (offerState, src/lib/offer-end-state.ts), so the form offers the reissue exactly
      // where this asks for it.
      const wasSigned = beforeState === 'signed';
      const reissue = fd.get('reissueSigned') === '1';
      const prevContent: any = (existingOffer as any)?.content || {};
      const signedHistory: any[] = Array.isArray(prevContent.signedHistory) ? prevContent.signedHistory : [];
      const priorLog: any[] = Array.isArray((existingOffer as any)?.content?.editLog) ? (existingOffer as any).content.editLog : [];
      const revivesDead = !saveDraft && (beforeState === 'withdrawn' || beforeState === 'declined');
      // A withdrawal or decline date left on a letter whose status says otherwise (a signed letter that
      // was withdrawn and corrected before corrections cleared the date) is cleared by any send too, and
      // kept in content.revivals: left on the row, it would read the letter sent now as withdrawn.
      const leftoverEnding = !saveDraft && !revivesDead && (!!(existingOffer as any)?.withdrawnAt || !!(existingOffer as any)?.declinedAt);
      const clearsEnded = revivesDead || leftoverEnding;
      // A letter signed before it was withdrawn is signed again, as a reissue is: the signature is kept
      // in signedHistory and cleared from the row.
      const clearsSignature = wasSigned || (revivesDead && !!(existingOffer as any)?.signedAt);
      const priorRevivals: any[] = Array.isArray(prevContent.revivals) ? prevContent.revivals : [];
      const isoOrBlank = (v: any): string => { try { return v ? new Date(v).toISOString() : ''; } catch { return ''; } };
      if (!candidateName || !candidateEmail || !roleTitle || !signatoryName) {
        errorMsg = 'Required: candidate name, email, role, and signatory.';
      } else if ((expiryDate && !isCivilDate(expiryDate)) || (responseDeadline && !isCivilDate(responseDeadline))) {
        // The two dates the clock, the seat count and the candidate's page all read. Anything that is not a
        // calendar date would be read as no date at all, and a letter with no expiry never lapses.
        errorMsg = 'The ' + (expiryDate && !isCivilDate(expiryDate) ? 'expiry date' : 'reply-by date')
          + ' must be a calendar date written YYYY-MM-DD. Nothing was saved.';
      } else if (!saveDraft && expiryDate && expiryDate < seatToday) {
        // A LETTER THAT HAS LAPSED IS NOT SENT. Sending, correcting or reissuing one with an expiry date in
        // the past told the candidate their letter was ready to sign when their page refuses to let them.
        // A draft keeps whatever date it was given; the date is asked again when it is sent.
        errorMsg = 'The expiry date has passed (' + expiryDate + '), so the candidate would receive a letter they cannot sign. '
          + 'Set an expiry date from today on, or withdraw the offer instead. Nothing was saved.';
      } else if (saveDraft && !!existingOffer && existingOffer.status !== 'draft') {
        // A LETTER THAT HAS GONE OUT IS NEVER A DRAFT AGAIN. The form offers "Save as draft" only
        // before a letter is sent, but the handler took the flag from any POST, so a hand-built one
        // set a sent - or, with the reissue tick, a signed - letter back to `draft`, which the
        // candidate's page will not let them sign. Refused before anything is written.
        errorMsg = 'This letter has already been sent, so it cannot be saved as a draft. Update it instead, and say what changed.';
      } else if (wasSigned && !reissue) {
        errorMsg = 'This letter is already signed, so it was not changed. To change its terms, tick "Reissue for a new signature" and say what changed.';
      } else if (isRevision && editNote.length < 5) {
        errorMsg = 'This offer has already been sent. Write what you changed and why in "What changed" - it is kept with the letter. Nothing was saved.';
      } else if ((seatCheck = await seatPrecheck({
        // What the letter is now, and what this write leaves: a revival clears the withdrawal or decline,
        // and a reissue clears the signature, exactly as the write below does.
        roleId: seatRoleId, applicationId: id, todayIso: seatToday,
        before: beforeSeat,
        after: seatFromLetter({
          ...(existingOffer || {}), status: saveDraft ? 'draft' : 'sent', expiryDate: expiryDate || null,
          signedAt: clearsSignature ? null : (existingOffer as any)?.signedAt,
          ...(clearsEnded ? { withdrawnAt: null, declinedAt: null } : {}),
        }),
        gateEnforced: seatGate,
      })).refusal) {
        // The seat gate is on and no seat is free (or none could be counted). Nothing is written, no
        // account is made, nobody is told.
        errorMsg = seatCheck.refusal + await waitlistHint(seatCheck.decision, appOpen, seatRoleId, id);
      } else {
        const integrityHash = integrityHmac([refNumber, candidateName, roleTitle, department, offerDate, employmentType]);
        const contentBlob = {
          termsVersion: OFFER_TERMS_VERSION,
          // THE AGREED LEVEL TRAVELS WITH THE LETTER. It was never stored, so the letter had to go
          // back to the application row to find out who it was describing — and if that row was
          // later edited, or the level had never been set on it, the document silently changed
          // meaning. It is the field the candidate was assessed at; it belongs in the record of
          // what was offered.
          level: app.level || '',
          candidateName, candidateEmail, candidatePhone, candidateCity,
          roleTitle, department, employmentType, workMode, duration,
          hoursCommitment, compensation, reportingTo,
          offerDate, joiningDate, expiryDate, responseDeadline,
          signatoryName, signatoryTitle, customNote, templateType,
          includeFounderRemark,
          editLog: isRevision
            ? priorLog.concat([{ at: new Date().toISOString(), byName: user.name || user.email || 'People desk', note: editNote }]).slice(-50)
            : priorLog,
          ...(clearsSignature || signedHistory.length
            ? { signedHistory: (clearsSignature ? signedHistory.concat([{
                signedAt: existingOffer!.signedAt ? new Date(existingOffer!.signedAt as any).toISOString() : '',
                signedName: prevContent.signedName || '', doc: prevContent.signedDoc || null,
                content: prevContent.signedDoc ? undefined : { ...prevContent, signedHistory: undefined },
                signatureDataUrl: existingOffer!.signatureDataUrl || '', ip: existingOffer!.signatureIp || '',
                reissuedAt: new Date().toISOString(), reissuedBy: user.name || user.email || 'People desk', reason: editNote,
              }]) : signedHistory).slice(-5) }
            : {}),
          ...(clearsEnded || priorRevivals.length
            ? { revivals: (clearsEnded ? priorRevivals.concat([{
                at: new Date().toISOString(), byName: user.name || user.email || 'People desk',
                from: revivesDead ? beforeState : ((existingOffer as any)?.withdrawnAt ? 'withdrawn' : 'declined'),
                ...(leftoverEnding ? { leftover: 'The ' + ((existingOffer as any)?.withdrawnAt ? 'withdrawal' : 'decline') + ' date was still on the letter under the status ' + String(existingOffer?.status || '') + '.' } : {}),
                withdrawnAt: isoOrBlank((existingOffer as any)?.withdrawnAt), withdrawnReason: String((existingOffer as any)?.withdrawnReason || ''),
                declinedAt: isoOrBlank((existingOffer as any)?.declinedAt), declinedReason: String((existingOffer as any)?.declinedReason || ''),
                note: editNote,
              }]) : priorRevivals).slice(-10) }
            : {}),
        };
        if (existingOffer) {
          const wasDraft = existingOffer.status === 'draft';
          const sendingNow = !saveDraft;
          const newStatus = sendingNow ? 'sent' : 'draft';
          const setVals: any = {
            templateType, content: contentBlob,
            candidateName, candidateEmail, roleTitle, department,
            refNumber, integrityHash,
            offerDate: offerDate || null,
            joiningDate: joiningDate || null,
            expiryDate: expiryDate || null,
            responseDeadline: responseDeadline || null,
            status: newStatus,
            updatedAt: new Date()
          };
          if (clearsSignature) Object.assign(setVals, { signedAt: null, signatureDataUrl: null, signatureIp: null, signatureUserAgent: null });
          if (clearsEnded) Object.assign(setVals, { withdrawnAt: null, withdrawnReason: null, declinedAt: null, declinedReason: null });
          // Under the seat lock when this send takes a seat and the gate is on: refused there, nothing
          // below runs and the update is rolled back.
          //
          // ONLY OVER THE LETTER AS IT WAS READ. Everything above was decided from its status: a letter
          // signed, declined or withdrawn between that read and this write would otherwise be overwritten
          // (a signature cleared without the reissue being asked for, a decline reopened). Matched on the
          // status read, and refused when the row no longer has it.
          const seenStatus = String(existingOffer.status);
          await underSeat(async (ex) => {
            const r = await ex.update(offerLetters).set(setVals)
              .where(and(eq(offerLetters.id, existingOffer!.id), eq(offerLetters.status, seenStatus)))
              .returning({ id: offerLetters.id });
            if (!(Array.isArray(r) ? r : []).length) {
              throw new OfferRefused('This letter changed while you were working on it (it may have just been signed, declined or withdrawn), so nothing was saved. Reload the page to see it as it is now.');
            }
            return r;
          }, false);
          if (seatCheck.note) seatWarning = seatCheck.note;
          // The letter is written. When it went out holding a seat it did not hold (a draft sent, or a
          // correction that took a seat), a waitlist place for this application closes as offered, whatever
          // happens to the steps below.
          if (sendingNow && (wasDraft || seatCheck.takesSeat)) issuedNow = true;
          // Draft -> Send transition: create the account now if it wasn't yet. AFTER the write, so a send
          // refused under the seat lock leaves no account behind; linked to the letter by a second write.
          let acct: any = null;
          let tempPw = '';
          if (wasDraft && sendingNow && !existingOffer.createdUserId) {
            tempPw = genPassword();
            acct = await createUserAccount(candidateEmail, candidateName, tempPw, templateType);
            if (acct?.userId) await linkAccount(eq(offerLetters.id, existingOffer!.id), acct.userId);
          }
          if (wasDraft && sendingNow) {
            if (app.status !== 'hired' && app.status !== 'offer') await moveToOfferStage();
            // AND THE CANDIDATE'S OWN TRACKER MOVES WITH IT.
            //
            // Issuing the letter wrote applications.status and stopped. applications.stage — the six
            // steps the candidate is actually shown on /portal/applications/[id] — was left where it
            // was, so somebody holding an offer letter in their hand was still being told "01 ·
            // Submitted: your application is in our queue". advanceStage() owns that column, its
            // history and the notification; it reports rather than throwing, so a tracker that does
            // not move never un-sends an offer that has.
            try {
              const _moved = await advanceStage({
                applicationId: id,
                toStage: 'decision',
                actorUserId: user.id,
                actorName: user.name || user.email || 'People desk',
                note: 'Offer letter issued.',
              });
              if (!_moved.ok) {
                console.error('[offer-letter] tracker did not move for application', id, '-', _moved.error);
                stageNotMoved = 'The offer is issued, but the candidate’s six-step tracker did not move: '
                  + (_moved.error || 'unknown reason') + ' - they still see the previous step.';
              }
            } catch (e: any) {
              console.error('[offer-letter] tracker did not move for application', id, '-', e?.cause?.message || e?.message);
              stageNotMoved = 'The offer is issued, but the candidate’s six-step tracker did not move: '
                + (e?.cause?.message || e?.message || 'unknown reason') + ' - they still see the previous step.';
            }
            // This was a no-op: pushNotify has no `offerSent` member (only offerSigned /
            // offerDeclined), so the guard was always false and the candidate was never told
            // their offer letter had been issued.
            const _to = acct?.userId || existingOffer.createdUserId || app.applicantUserId;
            if (_to) {
              try {
                const { sendPushToUser } = await import('@/lib/push');
                await sendPushToUser(_to, {
                  type: 'applicant_offer',
                  title: 'Your offer letter is ready',
                  body: roleTitle ? 'Your offer for ' + roleTitle + ' is ready to review and sign.' : 'Your offer letter is ready to review and sign.',
                  url: '/portal/offer/' + existingOffer.token,   // straight to the signable document
                  tag: 'offer-letter-' + id,
                });
              } catch (e: any) {
                console.error('[offer-letter] candidate notification failed for application', id, '-', e?.cause?.message || e?.message);
                candidateNotTold = 'The candidate was NOT notified that their offer letter is ready — send them the link yourself.';
              }
            } else {
              candidateNotTold = 'This offer has no portal account attached, so nobody could be notified — send the candidate the link yourself.';
            }
            try {
              const { sendPushToAdmins } = await import('@/lib/push');
              await sendPushToAdmins({
                type: 'offer_extended',
                title: 'Offer letter sent',
                body: (candidateName || 'Candidate') + (roleTitle ? ' - ' + roleTitle : ''),
                url: '/admin/applications/' + id,
                tag: 'offer-letter-admin-' + id,
              }, user.id);
            } catch (e: any) {
              // Admin-side notice only — never blocks the offer, but never silent either.
              console.error('[offer-letter] admin notification failed -', e?.cause?.message || e?.message);
            }

            // THE SEND. Placed here, inside if (wasDraft && sendingNow), because that is the only
            // branch where an offer is actually ISSUED: a draft save and a re-save of an
            // already-sent letter both reach this action and neither may mail the candidate.
            // The record is committed and the stage is moved by this point, which is why
            // sendLetterEmail() is contractually incapable of throwing - a failure here must not
            // undo work that has already happened.
            //
            // NOTHING DERIVED FROM successMsg. That string interpolates the plaintext temporary
            // password one line below, and LetterContext has no password field precisely so a
            // credential cannot ride along with a letter. The covering note is the operator's own
            // text and nothing else.
            {
              const out = await sendLetterEmail({
                actorUserId: user.id,
                typeKey: 'offer:offer',
                noteHtml: offerNoteHtml,
                letterHtml: offerSummaryHtml({
                  candidateName, roleTitle, department, employmentType, workMode, duration,
                  joiningDate, responseDeadline, expiryDate, refNumber,
                }),
                ctx: {
                  recipientName: candidateName,
                  recipientEmail: candidateEmail,
                  roleTitle,
                  department,
                  refNumber,
                  issueDate: offerDate,
                  signatoryName,
                  signatoryTitle,
                  letterUrl: publicUrl('/portal/offer/' + existingOffer.token),
                },
              });
              letterSendRemoved = out.removed;
              if (out.sent) letterSendOk = out.message;
              else letterSendErr = out.message;
            }

            // "Issued", not "sent". The offer record is committed either way, but whether anything
            // reached the candidate is now a real question with a real answer, and it is appended to
            // this line by the folding at the foot of the handler. A green banner reading "sent"
            // beside a red one reading "not sent" is the contradiction this wording removes.
            successMsg = acct?.isNew
              ? (showsPassword
                ? 'Offer issued. TEMPORARY PASSWORD (copy now, shown once): ' + tempPw + ' — email ' + candidateEmail + (acct.handle ? ' OR handle ' + acct.handle : '') + '. Token: ' + existingOffer.token + '.'
                : 'Offer issued. ' + NEW_ACCOUNT_ON_DESK(candidateEmail) + ' Token: ' + existingOffer.token + '.')
              : 'Offer issued. Token: ' + existingOffer.token + '.';
            audit = { action: 'offer.letter.issued', entity: 'offer_letter', entityId: String(existingOffer.id), diff: { refNumber, accountCreated: !!acct?.isNew, seatGate: seatGateAudit(seatCheck), seatTaken: seatCheck.takesSeat } };
          } else {
            // A revival leaves the application where it was: what the application becomes is decided
            // where applications are run, as it is after a withdrawal. Said, when it still reads closed.
            const stillClosed = revivesDead && !applicationIsOpen(app.status)
              ? (input.surface === 'desk'
                ? ' The application is still marked "' + appStatusWord(app.status) + '". Its status is set in the admin console by whoever runs applications.'
                : ' The application is still marked "' + appStatusWord(app.status) + '": set its status on the application page (Status panel at /admin/applications/' + id + ') so it matches the letter.')
              : '';
            successMsg = saveDraft ? 'Draft saved. It has not been sent.'
              : revivesDead ? 'Letter reissued. The offer had been ' + beforeState + ' and is open again; the '
                + (beforeState === 'declined' ? 'decline' : 'withdrawal') + ' is kept on the letter record'
                + (clearsSignature ? ', with the signature it had' : '') + '.' + stillClosed
              : wasSigned ? 'Letter reissued for a new signature. The earlier signed copy is kept on the record.'
              : 'Offer letter updated.';
            // Recorded after the write, so a correction refused under the seat lock (or one whose write
            // failed) leaves no row saying it was made. A draft save is recorded as one.
            audit = saveDraft
              ? { action: 'offer.letter.draft_saved', entity: 'offer_letter', entityId: String(existingOffer.id), diff: { refNumber } }
              : { action: 'offer.letter.edited', entity: 'offer_letter', entityId: String(existingOffer.id), diff: {
                  note: editNote, seatGate: seatGateAudit(seatCheck), seatTaken: seatCheck.takesSeat,
                  ...(revivesDead ? { revived: beforeState } : {}), ...(leftoverEnding ? { leftoverEndingCleared: true } : {}),
                  ...(clearsSignature ? { signatureCleared: true } : {}),
                } };
            // A correction that took a seat (a revived letter, an expired one given a new date, a reissue
            // for somebody who had left early) is an offer issued: its waitlist place was marked for
            // closing as offered when the letter was written, above.
            const _who = existingOffer.createdUserId || app.applicantUserId;
            if (!saveDraft && _who) {
              try {
                const { sendPushToUser } = await import('@/lib/push');
                await sendPushToUser(_who, {
                  type: 'applicant_offer',
                  title: revivesDead ? 'Your offer is open again' : wasSigned ? 'Your offer letter needs a new signature' : 'Your offer letter was updated',
                  body: revivesDead ? 'Your offer letter was reissued. Read it before you sign it.'
                    : 'Read the updated letter' + (wasSigned ? ' and sign it again.' : ' before you sign it.'),
                  url: '/portal/offer/' + existingOffer.token,
                  tag: 'offer-letter-' + id,
                });
              } catch (e: any) {
                console.error('[offer-letter] update notice failed for', id, '-', e?.cause?.message || e?.message);
                candidateNotTold = 'The candidate was not notified of this change. Tell them yourself.';
              }
            }
          }
        } else {
          const token = genToken();
          let createdUserId: string | null = null;
          let internalHandle: string | null = null;
          let accountIsNew = false;
          let plaintextPw = '';

          // Under the seat lock when this letter takes a seat and the gate is on, which also refuses a
          // second letter for the same application written a moment earlier.
          const _inserted = await underSeat((ex) => ex.insert(offerLetters).values({
            token,
            applicationId: id,
            generatedByUserId: user.id,
            status: saveDraft ? 'draft' : 'sent',
            templateType,
            content: contentBlob,
            candidateName,
            candidateEmail,
            roleTitle,
            department: department || null,
            refNumber,
            integrityHash,
            offerDate: offerDate || null,
            joiningDate: joiningDate || null,
            expiryDate: expiryDate || null,
            responseDeadline: responseDeadline || null,
            // plaintextPassword intentionally omitted - do not store plaintext passwords
            // The account is linked below, once the letter is written.
            createdUserId: null
          }).returning({ id: offerLetters.id }), true);
          if (seatCheck.note) seatWarning = seatCheck.note;
          // The letter is written: a waitlist place for this application closes as offered, whatever
          // happens to the steps below.
          if (!saveDraft) issuedNow = true;
          const _newOfferId = String((Array.isArray(_inserted) ? _inserted : [])[0]?.id || '');
          // Only provision an account + advance + notify when actually sending. AFTER the letter is
          // written, so a letter refused under the seat lock leaves no account behind.
          if (!saveDraft) {
            plaintextPw = genPassword();
            const accountResult = await createUserAccount(candidateEmail, candidateName, plaintextPw, templateType);
            createdUserId = accountResult?.userId || null;
            internalHandle = accountResult?.handle || null;
            accountIsNew = accountResult?.isNew || false;
            if (createdUserId) await linkAccount(_newOfferId ? eq(offerLetters.id, _newOfferId) : eq(offerLetters.token, token), createdUserId);
          }
          if (saveDraft) {
            successMsg = 'Draft saved (not sent). Review it, then click "Generate & send" to issue. Token: ' + token + '.';
            audit = { action: 'offer.letter.draft_saved', entity: 'offer_letter', entityId: _newOfferId, diff: { refNumber } };
          } else {
            // Sending the formal letter implies the offer is extended - advance
            // the application stage so status reflects it everywhere.
            if (app.status !== 'hired' && app.status !== 'offer') await moveToOfferStage();
            // AND THE CANDIDATE'S OWN TRACKER MOVES WITH IT.
            //
            // Issuing the letter wrote applications.status and stopped. applications.stage — the six
            // steps the candidate is actually shown on /portal/applications/[id] — was left where it
            // was, so somebody holding an offer letter in their hand was still being told "01 ·
            // Submitted: your application is in our queue". advanceStage() owns that column, its
            // history and the notification; it reports rather than throwing, so a tracker that does
            // not move never un-sends an offer that has.
            try {
              const _moved = await advanceStage({
                applicationId: id,
                toStage: 'decision',
                actorUserId: user.id,
                actorName: user.name || user.email || 'People desk',
                note: 'Offer letter issued.',
              });
              if (!_moved.ok) {
                console.error('[offer-letter] tracker did not move for application', id, '-', _moved.error);
                stageNotMoved = 'The offer is issued, but the candidate’s six-step tracker did not move: '
                  + (_moved.error || 'unknown reason') + ' - they still see the previous step.';
              }
            } catch (e: any) {
              console.error('[offer-letter] tracker did not move for application', id, '-', e?.cause?.message || e?.message);
              stageNotMoved = 'The offer is issued, but the candidate’s six-step tracker did not move: '
                + (e?.cause?.message || e?.message || 'unknown reason') + ' - they still see the previous step.';
            }
            // The common path: a brand-new letter being issued. Nothing here notified anyone
            // before, and this file sends no email either, so the candidate only found out if an
            // admin copied the token out of successMsg and messaged them by hand.
            if (createdUserId) {
              try {
                const { sendPushToUser } = await import('@/lib/push');
                await sendPushToUser(createdUserId, {
                  type: 'applicant_offer',
                  title: 'Your offer letter is ready',
                  body: roleTitle ? 'Your offer for ' + roleTitle + ' is ready to review and sign.' : 'Your offer letter is ready to review and sign.',
                  url: '/portal/offer/' + token,   // straight to the signable document
                  tag: 'offer-letter-' + id,
                });
              } catch (e: any) {
                console.error('[offer-letter] candidate notification failed for application', id, '-', e?.cause?.message || e?.message);
                candidateNotTold = 'The candidate was NOT notified that their offer letter is ready — send them the link yourself.';
              }
            } else {
              candidateNotTold = 'No portal account was created for this candidate, so nobody could be notified — send them the offer link yourself.';
            }
            try {
              const { sendPushToAdmins } = await import('@/lib/push');
              await sendPushToAdmins({
                type: 'offer_extended',
                title: 'Offer letter sent',
                body: (candidateName || 'Candidate') + (roleTitle ? ' - ' + roleTitle : ''),
                url: '/admin/applications/' + id,
                tag: 'offer-letter-admin-' + id,
              }, user.id);
            } catch (e: any) {
              // Admin-side notice only — never blocks the offer, but never silent either.
              console.error('[offer-letter] admin notification failed -', e?.cause?.message || e?.message);
            }

            // THE SEND. Placed here, inside the else of if (saveDraft), because that is the only
            // branch where an offer is actually ISSUED: a draft save and a re-save of an
            // already-sent letter both reach this action and neither may mail the candidate.
            // The record is committed and the stage is moved by this point, which is why
            // sendLetterEmail() is contractually incapable of throwing - a failure here must not
            // undo work that has already happened.
            //
            // NOTHING DERIVED FROM successMsg. That string interpolates the plaintext temporary
            // password one line below, and LetterContext has no password field precisely so a
            // credential cannot ride along with a letter. The covering note is the operator's own
            // text and nothing else.
            {
              const out = await sendLetterEmail({
                actorUserId: user.id,
                typeKey: 'offer:offer',
                noteHtml: offerNoteHtml,
                letterHtml: offerSummaryHtml({
                  candidateName, roleTitle, department, employmentType, workMode, duration,
                  joiningDate, responseDeadline, expiryDate, refNumber,
                }),
                ctx: {
                  recipientName: candidateName,
                  recipientEmail: candidateEmail,
                  roleTitle,
                  department,
                  refNumber,
                  issueDate: offerDate,
                  signatoryName,
                  signatoryTitle,
                  letterUrl: publicUrl('/portal/offer/' + token),
                },
              });
              letterSendRemoved = out.removed;
              if (out.sent) letterSendOk = out.message;
              else letterSendErr = out.message;
            }
            if (accountIsNew && !showsPassword) {
              successMsg = 'Offer letter issued. ' + NEW_ACCOUNT_ON_DESK(candidateEmail) + ' Offer token: ' + token + '.';
            } else if (accountIsNew) {
              successMsg = 'Offer letter issued. Login at edurankai.in/admin/login with email ' + candidateEmail + (internalHandle ? ' OR handle ' + internalHandle : '') + '. TEMPORARY PASSWORD (shown once, copy now and send to the candidate): ' + plaintextPw + ' — they should change it after first sign-in. Offer token: ' + token + '.';
            } else {
              successMsg = 'Offer letter issued. Token: ' + token + '. Existing account — the candidate keeps their current password (handle ' + (internalHandle || candidateEmail) + ').';
            }
            audit = { action: 'offer.letter.issued', entity: 'offer_letter', entityId: _newOfferId, diff: { refNumber, accountCreated: accountIsNew, seatGate: seatGateAudit(seatCheck), seatTaken: seatCheck.takesSeat } };
          }
        }
      }
    } else if (action === 'waitlist_add') {
      // THE WAITLIST, WHEN EVERY SEAT IS HELD. Offered only then: with a seat free, the answer is an
      // offer; with the vacancy paused, closed or without approved seats, there is nothing to wait for.
      const note = String(fd.get('waitlistNote') || '').trim().slice(0, 1000);
      if (!seatRoleId) {
        errorMsg = 'This application is not for a listed role, so there is no waitlist to join. Nothing was saved.';
      } else if (!appOpen) {
        // A waitlist place for an application that is closed, withdrawn or hired would be a place
        // nobody can be offered: the hiring clock and the offer page both skip it.
        errorMsg = (String(app?.status || '') === 'hired' ? 'This candidate is already hired' : 'This application is ' + appStatusWord(app?.status).toLowerCase())
          + ', so they were not put on the waitlist. Nothing was saved.';
      } else {
        const seat = await readOfferSeat(seatRoleId, id, seatToday);
        const d = seat.decision;
        if (!seat.readable || !d) {
          errorMsg = 'The seats could not be counted, so nobody was put on the waitlist: ' + String(seat.reason || (seat.roleMissing ? 'the role no longer exists' : 'unknown reason')).slice(0, 200);
        } else if (!seat.countsExact) {
          // Every seat held is a claim about the whole count. With the register or the requisitions
          // unread, a seat may be free (a joiner who left, a requisition that approved more seats).
          errorMsg = 'The seats could not be counted exactly, so nobody was put on the waitlist: ' + seat.inexactReason;
        } else if (d.ok && d.joined) {
          errorMsg = 'This candidate has joined, so they hold a seat as a joiner and were not put on the waitlist.';
        } else if (applicationHoldsSeat(d)) {
          // By the count, not the letter alone: a signed letter whose holder joined and left early holds
          // nothing, so somebody who left early can wait for a seat again.
          errorMsg = 'This candidate already holds a seat with a live offer, so they were not put on the waitlist.';
        } else if (d.ok) {
          errorMsg = 'A seat is free on this role, so the candidate was not put on the waitlist. Issue the offer instead.';
        } else if (!d.waitlist) {
          errorMsg = d.reason + ' The waitlist is for a vacancy whose every seat is held, so nobody was put on it.';
        } else {
          const w = await addToWaitlist({ roleId: seatRoleId, applicationId: id, note, actor: seatActor });
          if (!w.ok) {
            errorMsg = w.error + (w.tableMissing ? '' : ' Nothing was saved.');
          } else if (w.already) {
            successMsg = 'Already on the waitlist for this role. Nothing changed.';
          } else {
            // The note is written whether or not anybody can read it: it is the record on the thread. Only
            // an application with a portal account can be read by its candidate (the thread page asks for
            // the applicant's own account), so without one nobody is told by it.
            let noteWritten = true;
            try {
              await db.insert(applicationMessages).values({
                applicationId: id, senderUserId: user.id, senderRole: 'system', senderName: 'System',
                body: WAITLIST_THREAD_MESSAGE, isSystem: true,
              });
            } catch (e: any) {
              noteWritten = false;
              console.error('[offer-letter] waitlist thread message not written for', id, '-', e?.cause?.message || e?.message);
              candidateNotTold = 'They are on the waitlist, but the note telling them so was NOT added to their thread. Tell them yourself.';
            }
            if (noteWritten && !app?.applicantUserId) {
              candidateNotTold = 'This application has no portal account attached, so the candidate cannot read the note on their thread. Tell them yourself.';
            }
            successMsg = 'Put on the waitlist for this role. Their application status is unchanged'
              + (candidateNotTold ? '.' : ', and they are told on their application thread.');
            audit = { action: 'recruitment.waitlist.add', entity: 'application', entityId: id, diff: { roleId: seatRoleId, waitlistId: w.id || '' } };
          }
        }
      }
    } else if (action === 'waitlist_leave') {
      const reason = String(fd.get('reason') || '').trim();
      // The place the page showed, so a page opened before the candidate was taken off and put back
      // cannot close the newer place. A page from before it was posted names only the application.
      const entryId = String(fd.get('entry') || '').trim();
      if (!seatRoleId) {
        errorMsg = 'This application is not for a listed role, so it is on no waitlist. Nothing was changed.';
      } else {
        const w = await closeWaitlistEntry({ roleId: seatRoleId, applicationId: id, entryId, status: 'removed', reason, actor: seatActor });
        if (!w.ok) {
          errorMsg = w.error;
        } else if (!w.closed) {
          errorMsg = 'That place is no longer waiting on this role, so nothing was changed. Reload the page.';
        } else {
          successMsg = 'Taken off the waitlist, with your reason, which is kept with the place. The candidate is not told by this, and their application status is unchanged.';
          audit = { action: 'recruitment.waitlist.remove', entity: 'application', entityId: id, diff: { roleId: seatRoleId, waitlistId: entryId, reason } };
        }
      }
    } else if (action === 'withdraw' && existingOffer && !offerClock(existingOffer as any, civilToday()).canRevoke) {
      // The page offers Revoke only where offerClock() says a letter can be revoked: not a draft nobody
      // was sent, and not a letter already withdrawn or declined. A hand-built or repeated POST is
      // refused the same way, so the candidate is not told twice, or told about a letter they never had.
      errorMsg = 'This letter cannot be revoked: it is ' + offerClock(existingOffer as any, civilToday()).label.toLowerCase() + '. Nothing was changed.';
    } else if (action === 'withdraw' && existingOffer
      && String(fd.get('seenStatus') ?? '').trim() !== '' && String(fd.get('seenStatus')).trim() !== String(existingOffer.status)) {
      // THE LETTER CHANGED AFTER THE PAGE WAS OPENED. The revoke form says what it withdraws (a live
      // offer, or one the candidate has signed) and asks for that acknowledgement; it carries the status
      // it was shown with, so a letter signed while the page sat open is not rescinded under the words
      // for a live one.
      errorMsg = 'This letter changed after you opened the page (it may have just been signed), so nothing was withdrawn. Reload the page, read where it stands, and revoke it from there if you still mean to.';
    } else if (action === 'withdraw' && existingOffer) {
      const reason = ((fd.get('reason') as string) || '').trim();
      // Only over the letter as it was read: a signature or a decline that lands between that read and
      // this write is not overwritten by a withdrawal decided without it.
      const withdrawn = await db.update(offerLetters).set({
        status: 'withdrawn',
        withdrawnAt: new Date(),
        withdrawnReason: reason || null,
        updatedAt: new Date()
      }).where(and(eq(offerLetters.id, existingOffer.id), eq(offerLetters.status, String(existingOffer.status))))
        .returning({ id: offerLetters.id });
      if (!(Array.isArray(withdrawn) ? withdrawn : []).length) {
        throw new OfferRefused('This letter changed after you opened the page (it may have just been signed), so nothing was withdrawn. Reload the page, read where it stands, and revoke it from there if you still mean to.');
      }

      // THE PERSON WHOSE JOB IT WAS IS TOLD.
      //
      // Every other branch of this handler pushes the candidate and reports separately when it could
      // not. This one updated the row and printed "Offer withdrawn." — so somebody who had been told
      // they had a job found out only if they happened to re-open the token, which is the one link
      // they had no reason to open again. The withdrawal is already committed by this point; a failed
      // notification is reported to the person who pressed the button rather than swallowed.
      // `roleTitle` IS DECLARED IN THE `generate` BRANCH, NOT THIS ONE.
      //
      // The two push bodies below read a `const` that is block-scoped to a sibling branch, so every
      // withdrawal raised a ReferenceError — AFTER the UPDATE above had already committed. The offer
      // was withdrawn, the candidate was never told, the notification code never ran, and the whole
      // handler fell into the outer catch, which printed a failure for something that had in fact
      // happened. The operator's reasonable next move is to press Withdraw again.
      //
      // The title is taken from the OFFER ROW — the document actually being withdrawn — falling back
      // to the application snapshot, so the sentence names the role the candidate was told about.
      const _wRole = String((existingOffer as any).roleTitle || app.roleTitleSnapshot || '').trim();
      const _wTo = existingOffer.createdUserId || app.applicantUserId;
      if (_wTo) {
        try {
          const { sendPushToUser } = await import('@/lib/push');
          await sendPushToUser(_wTo, {
            type: 'applicant_offer',
            title: 'Your offer has been withdrawn',
            body: reason
              ? 'The offer for ' + (_wRole || 'this role') + ' has been withdrawn: ' + reason
              : 'The offer for ' + (_wRole || 'this role') + ' has been withdrawn. Open it for the details.',
            url: '/portal/offer/' + existingOffer.token,
            tag: 'offer-withdrawn-' + id,
          });
        } catch (e: any) {
          console.error('[offer-letter] withdrawal notification failed for application', id, '-', e?.cause?.message || e?.message);
          candidateNotTold = 'The offer is withdrawn, but the candidate was NOT notified - tell them yourself.';
        }
      } else {
        candidateNotTold = 'The offer is withdrawn, but no portal account is attached, so the candidate could not be notified - tell them yourself.';
      }
      // THE APPLICATION IS NOT CLOSED BY THIS, AND THE SCREEN NOW SAYS SO.
      //
      // Withdrawing the letter moves offer_letters.status and nothing else. applications.status is
      // left reading "Offer Extended" for an offer that no longer exists, and the candidate's own
      // six-step tracker is left on 05 · Decision — so the application sits in the funnel with a
      // live-looking offer against it and no owner. Deciding what the application becomes (closed,
      // or back under review for another role) is a judgement, not a default, so this states the
      // outstanding step and where it is done rather than guessing at it.
      //
      // The HR desk cannot open the application page, so it is told where the step is taken instead.
      successMsg = input.surface === 'desk'
        ? 'Offer withdrawn. The application is still marked "' + appStatusWord(app.status)
          + '". Its final status is set in the admin console by whoever runs applications; until then it '
          + 'stays on this desk with no live offer against it.'
        : 'Offer withdrawn. The application is still marked "' + appStatusWord(app.status)
        + '" — set its final status on the application page (Status panel at /admin/applications/' + id
        + '), or it stays in the funnel with no live offer against it.';
      audit = { action: 'offer.letter.withdrawn', entity: 'offer_letter', entityId: String(existingOffer.id), diff: { reason: reason || '' } };
    }
  } catch (err: any) {
    if (err instanceof OfferRefused) {
      // Refused under the seat lock: the write was rolled back and nothing after it ran.
      errorMsg = err.message;
      successMsg = '';
      audit = null;
    } else {
      // `.message` on a drizzle error is only the failed SQL; the reason lives on `.cause`.
      const real = err?.cause?.message || err?.message;
      console.error('[offer-letter] action failed for application', id, '-', real);
      errorMsg = 'Failed: ' + (real || 'Unknown');
    }
  }

  // A LETTER ISSUED TO SOMEBODY WHO WAS WAITING CLOSES THEIR PLACE ON THE WAITLIST, as offered. No table
  // means no waitlist, so nothing to close; any other failure is said beside the result.
  if (issuedNow && seatRoleId) {
    const wl = await closeWaitlistEntry({ roleId: seatRoleId, applicationId: id, status: 'offered', reason: 'Offer letter issued.', actor: seatActor });
    if (!wl.ok && !wl.tableMissing) {
      errorMsg = (errorMsg ? errorMsg + ' ' : '') + 'The offer is issued, but its waitlist entry was not marked as offered: ' + wl.error;
    } else if (wl.ok && wl.closed) {
      successMsg = (successMsg ? successMsg + ' ' : '') + 'Their place on the waitlist is closed as offered.';
      if (audit) audit = { ...audit, diff: { ...audit.diff, waitlistClosed: true } };
    }
  }
  // Set only after a letter was written beyond the seats with the gate off: true whatever followed.
  if (seatWarning) errorMsg = (errorMsg ? errorMsg + ' ' : '') + seatWarning;

  // EVERY ACTION THAT FINISHED IS RECORDED. Issuing, saving a draft, extending and withdrawing an offer
  // wrote no audit row before this moved here: only an edit to a sent letter and the email itself
  // were recorded. Written once, after the action, with where it was taken; a row that could not be
  // written is reported beside the result, never in place of it.
  if (audit) {
    let auditFailed = '';
    try {
      const { logAudit } = await import('@/lib/audit');
      const a = await logAudit({
        userId: user.id,
        action: audit.action,
        entity: audit.entity,
        entityId: audit.entityId || undefined,
        diff: { ...audit.diff, applicationId: id, surface: input.surfacePath },
      });
      if (!a.ok) auditFailed = a.error || 'the audit log did not take the entry';
    } catch (e: any) {
      auditFailed = e?.cause?.message || e?.message || 'unknown reason';
    }
    if (auditFailed) {
      console.error('[offer-actions] audit entry not written for application', id, '-', auditFailed);
      errorMsg = (errorMsg ? errorMsg + ' ' : '') + 'The change is made, but its audit entry was not written: ' + auditFailed + '.';
    }
  }

  // "Offer sent." was printed whatever happened to the notification. It is still printed — the
  // letter IS sent and the token IS valid — but the one thing that reaches the candidate is now
  // reported separately when it did not happen.
  if (candidateNotTold) errorMsg = (errorMsg ? errorMsg + ' ' : '') + candidateNotTold;
  if (stageNotMoved) errorMsg = (errorMsg ? errorMsg + ' ' : '') + stageNotMoved;
  if (accountNotLinked) errorMsg = (errorMsg ? errorMsg + ' ' : '') + accountNotLinked;
  if (applicationNotMoved) errorMsg = (errorMsg ? errorMsg + ' ' : '') + applicationNotMoved;
  // Kept as its OWN pair rather than folded into successMsg/errorMsg: "the offer was issued" and
  // "the candidate has it in their inbox" are different facts, and this page's history is entirely
  // about the second one being assumed from the first.
  if (letterSendOk) successMsg = (successMsg ? successMsg + ' ' : '') + letterSendOk;
  if (letterSendErr) errorMsg = (errorMsg ? errorMsg + ' ' : '') + letterSendErr;

  const refresh = await db.select().from(offerLetters).where(eq(offerLetters.applicationId, id))
    .orderBy(desc(offerLetters.createdAt)).limit(1);
  existingOffer = refresh.length > 0 ? refresh[0] : null;

  return { errorMsg, successMsg, letterSendRemoved, offer: existingOffer };
}

export interface OfferFormInput {
  applicationId: string;
  app: any;
  payRole: OfferPayRole;
  currentOffer: any | null;
  /** Who the letter is signed by unless the form says otherwise. */
  signatory: { name: string; title: string };
}

/** Everything the offer form shows, worked out once, for the admin page and the HR desk alike. */
export function offerFormModel(input: OfferFormInput) {
  const id = input.applicationId;
  const app = input.app;
  const payRole = input.payRole;
  // The covering message the composer opens with, so the operator is never handed a blank box on the
  // one screen where the wording matters most.
  //
  // IT TELLS THEM HOW TO GET IN, and that is not padding. /portal/offer/[token].astro:16 redirects
  // anyone who is not signed in to /portal/login, and an owner check refuses the token to anybody
  // else - so the link in this email is NOT self-authenticating. For a candidate whose account was
  // created seconds ago by this very page, the only credential is a temporary password printed once
  // on the admin's screen. An email that just says "here is your offer, click here" walks that person
  // into a login wall with nothing to type. The reset link works because the account already exists
  // under their address, so it is the one route they can complete alone.
  //
  // {{tokens}} rather than values: the composer substitutes them server-side after sanitising.
  const offerNoteDefault = [
    '<p>Dear {{name}},</p>',
    '<p>We are glad to offer you the position of {{role}}. Your offer letter is ready and is waiting '
      + 'for you to read and sign.</p>',
    '<p>Open it using the button below and sign in with this email address. If you have not set a '
      + 'password yet, choose &ldquo;Forgot password&rdquo; on the sign-in page and we will send you a '
      + 'link to set one.</p>',
    '<p>The letter carries the reference {{ref}} and is dated {{date}}. Please read it in full before '
      + 'signing, and reply to this message if anything in it is not what you expected.</p>',
    '<p>{{signatory}}<br/>EduRankAI People Operations</p>',
  ].join(String.fromCharCode(10));

  const currentOffer = input.currentOffer;
  const shortId = id.substring(0, 8).toUpperCase();
  const fullName = ((app.firstName || '') + ' ' + (app.lastName || '')).trim();
  const defaultRef = 'ERA-2026-' + shortId.substring(0, 6);

  // THE ENGAGEMENT THIS FORM IS ACTUALLY OFFERING, resolved ONCE so that two fields cannot disagree
  // about it.
  //
  // They did. `employmentType` below falls back to 'Internship' when the application carries no
  // engagement type, while the work-mode list was computed from the raw `app.engagementType`. So an
  // application with nothing stored rendered "Employment Type: Internship" beside a Work Mode select
  // whose only option was On-Site — because allowedWorkModes(null, level) is the PERMANENT answer, and
  // permanent work is on site. The screen stated an internship and then refused the hybrid an
  // internship is entitled to, with a note underneath explaining that hybrid was available.
  //
  // Declared here, above the form that renders it: a const is not hoisted, and this page's POST
  // handler runs first.
  const effectiveEngagement = app.engagementType || 'Internship';
  // ALL THREE MODES, because this is an offer to one named person rather than a public advert. The
  // engagement no longer narrows the list — see the OfferWorkMode section of src/lib/work-mode.ts for
  // why the advertising path is kept separate and still cannot say remote.
  const offerWorkModes = offerableWorkModes().map(offerWorkModeTitle);
  // The note says what this control now IS. It previously told the reader remote was not offered,
  // which would be a false statement beside a select that offers it.
  const offerWorkModeNote =
    'The arrangement agreed with this person. Public job postings remain on-site or hybrid — '
    + 'choosing Remote here records it for this offer only, and does not advertise remote roles.';

  const editingPolicy = resolveEngagementPolicy({
    level: app.level, engagementType: effectiveEngagement, roleTitle: app.roleTitleSnapshot,
  });
  const fallbackDefaults = {
    candidateName: fullName,
    candidateEmail: app.email,
    candidatePhone: app.phone || '',
    candidateCity: app.city || '',
    roleTitle: app.roleTitleSnapshot || '',
    department: app.departmentSnapshot || '',
    employmentType: effectiveEngagement,
    // On site unless this is an internship or apprenticeship, where hybrid may be selected below.
    // Resolved from the SAME engagement the select above will show, for the reason given where
    // effectiveEngagement is declared.
    // Defaults to what this engagement would be advertised as — on-site, or hybrid for a trainee —
    // so remote is always a deliberate choice somebody makes, never the value that was already there.
    workMode: workModeTitle(resolveWorkMode(effectiveEngagement, app.level, null)),
    duration: app.level === 'Intern' ? '3 Months' : '12 Months',
    // From src/lib/engagement-policy.ts, resolved per level. This box used to default every intern
    // to "2.5 hrs/day, 5 days/week" — a figure that appears nowhere in the published internship
    // policy, which is six days and about 40 hours of TOTAL ENGAGEMENT — and every non-intern to the
    // bare word "Full-time", which tells a Chief Officer nothing at all about what they owe.
    hoursCommitment: hoursForEditing('', editingPolicy),
    // app.compensation is the CANDIDATE'S OWN EXPECTED CTC (schema.ts:180, written by apply/step-5
    // from a field placeheld "e.g. 25 LPA INR"), so it may never reach a trainee offer: the old
    // one-field level test missed 'Intern' rows stored with engagementType 'Full-Time', and the
    // internship template then printed "This internship carries a stipend of 25 LPA INR".
    compensation: offerCompensationFor(payRole, app.compensation || 'To be discussed'),
    reportingTo: '',
    // THE DATE ON THE OFFER, CUT IN THE WRONG CALENDAR. `new Date().toISOString()` is the UTC day on a
    // UTC server whose candidates and signatories are in IST, so between 00:00 and 05:29 IST this
    // opened - and, once saved, PRINTED on the letter - with YESTERDAY's date, and the response
    // deadline, expiry and joining date are all read against it. civilToday() is the Asia/Kolkata
    // civil date, the same repair /admin/finance/invoices already carries.
    offerDate: civilToday(),
    joiningDate: '',
    expiryDate: '',
    responseDeadline: '',
    signatoryName: input.signatory.name,
    signatoryTitle: input.signatory.title,
    customNote: '',
    // No template is requested by default. The letter is written from the agreed fields
    // (src/lib/offer-templates.ts decides); nothing here pre-selects a seniority for anyone.
    templateType: '',
    includeFounderRemark: false
  };

  const defaults: any = currentOffer && currentOffer.content
    ? { ...(currentOffer.content as any), hoursCommitment: hoursForEditing((currentOffer.content as any).hoursCommitment, editingPolicy) }
    : fallbackDefaults;
  const onEarlierTerms = !!currentOffer && !(currentOffer.content as any)?.termsVersion;
  const editLog: any[] = Array.isArray(defaults.editLog) ? defaults.editLog : [];
  const fmtEditWhen = (iso: string) => { try { return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return String(iso || ''); } };
  const refNum = (currentOffer && currentOffer.refNumber) ? currentOffer.refNumber : defaultRef;

  // Two independent milestones surfaced as status:
  //  1. Offer extension - the application stage ('offer' or 'hired')
  //  2. Offer letter    - whether the formal letter exists and its sign state
  const offerExtended = app.status === 'offer' || app.status === 'hired';
  const STAGE_LABELS: Record<string, string> = {
    submitted: 'Submitted', reviewing: 'Under review', task_sent: 'Task sent',
    interview: 'Interview', offer: 'Offer extended', hired: 'Hired',
    rejected: 'Closed', withdrawn: 'Withdrawn'
  };
  const stageLabel = STAGE_LABELS[app.status] || app.status;
  // THE CLOCK, AND THE STATUS LINE THAT USED TO IGNORE IT.
  //
  // This read "Sent - awaiting signature" for an offer whose expiry had passed a fortnight earlier —
  // the row said `sent`, and nothing on this side ever compared a date. offerClock() reads the same
  // two columns the candidate's page has always counted down, so the two surfaces can no longer
  // disagree about whether an offer is still open.
  const clock = offerClock(currentOffer as any, civilToday());
  // Signed, withdrawn and declined are read from the clock, which reads them as every other screen does
  // (src/lib/offer-end-state.ts): a letter withdrawn after it was signed is withdrawn here too, and the
  // reissue the form offers for a signed letter is the one the handler asks for.
  const isSigned = !!currentOffer && clock.state === 'signed';
  const isWithdrawn = !!currentOffer && clock.state === 'withdrawn';
  const isDeclined = !!currentOffer && clock.state === 'declined';
  const letterStatusLabel = !currentOffer ? 'Not sent'
    : isSigned ? 'Signed by candidate'
    : isWithdrawn ? 'Revoked'
    : isDeclined ? 'Declined'
    : clock.state === 'draft' ? 'Draft - not sent'
    : clock.state === 'expired' ? 'Expired - no longer signable'
    : clock.state === 'overdue' ? 'Sent - reply overdue'
    : 'Sent - awaiting signature';

  // Colour for the clock line. Kept out of JSX because a conditional chain that long is unreadable
  // inline, and .astro will not take a typed Record here.
  const clockTone = clock.state === 'expired' || clock.state === 'overdue' ? 'var(--o-bad)'
    : clock.state === 'due_soon' ? 'var(--o-warn)'
    : clock.state === 'signed' ? 'var(--o-good)'
    : 'var(--o-mid)';

  return {
    offerNoteDefault, currentOffer, shortId, fullName, defaultRef, effectiveEngagement,
    offerWorkModes, offerWorkModeNote, editingPolicy, defaults, onEarlierTerms, editLog, fmtEditWhen,
    refNum, isWithdrawn, isSigned, isDeclined, offerExtended, stageLabel, clock, letterStatusLabel,
    clockTone,
  };
}

export type OfferFormModel = ReturnType<typeof offerFormModel>;

// WHICH OFFER LETTERS THE HR DESK MAY TOUCH. Pure: no database, so every rule is tested on its own.
//
// The owner's decision of 2026-12-26: `hr_staff` holds `offers.edit`, and the desk at /portal/hr/offers
// shows only candidates whose application has reached the offer stage. On 2026-12-30 the owner added
// extending the offer itself, from the interview stage. The desk asks requireHrDesk() and offers.edit
// first; these are the refusals it adds on top, before the shared handler in
// src/lib/hr/offer-actions.ts runs:
//
//   NOT AT THE INTERVIEW OR OFFER STAGE. The desk never lists the applicant pool. An application is on
//   it only while applications.status reads `interview` or `offer`; every earlier stage, and every later
//   one, is handled in the admin console.
//
//   AT THE INTERVIEW STAGE, ONE ACTION. Extending the offer (`extend_offer`), confirmed with a tick, and
//   nothing else: the letter is written once the offer stage is recorded, so the candidate is told an
//   offer is coming before a letter can reach them, exactly as the console does it.
//
//   THE VIEWER'S OWN. Nobody issues, changes or withdraws their own offer letter. Ownership is read every
//   way it can be tied to a person: their account on the application, the account the letter created,
//   or their sign-in address on either. An actor with neither an id nor an address is treated as the
//   owner, so a case that cannot be told is refused.
//
//   AT THE OFFER STAGE, NO SECOND EXTENSION. The offer is already extended, so `extend_offer` is refused
//   there with that sentence (a reloaded form would otherwise send the same step twice).
//
//   A LETTER ADDRESSED ANYWHERE BUT THE CANDIDATE. The console lets an operator type another address.
//   The desk does not: the handler finds the candidate's account BY that address (createUserAccount), so
//   a typed address would hand the letter, its portal account and its signature to whoever owns it,
//   the desk user included. The email of a sent letter likewise goes only to the address on the letter.
//   A change of address is made in the console.

/** The applications.status value that puts a candidate on the desk for their letter. */
export const DESK_OFFER_STAGE = 'offer';

/** The applications.status value from which the desk extends an offer (the owner, 2026-12-30). */
export const DESK_EXTEND_STAGE = 'interview';

// waitlist_add and waitlist_leave (Recruitment C2): a place on the waitlist of a role whose every seat
// is held, and taking it back with a reason. Less than issuing a letter, which the desk already does.
/** The form actions the desk takes at the offer stage. */
export const DESK_OFFER_ACTIONS: readonly string[] = Object.freeze(['generate', 'email_offer', 'withdraw', 'waitlist_add', 'waitlist_leave']);

/** The one form action the desk takes at the interview stage. */
export const DESK_EXTEND_ACTIONS: readonly string[] = Object.freeze(['extend_offer']);

const low = (v: unknown): string => String(v ?? '').trim().toLowerCase();

export interface DeskOfferActor {
  id?: string | null;
  email?: string | null;
}

export interface DeskRefusal {
  title: string;
  reason: string;
}

/** Is this application at the stage the desk writes letters at? */
export function isOfferStage(app: { status?: unknown } | null | undefined): boolean {
  return !!app && low(app.status) === DESK_OFFER_STAGE;
}

/** Is this application at the stage the desk extends an offer from? */
export function isExtendStage(app: { status?: unknown } | null | undefined): boolean {
  return !!app && low(app.status) === DESK_EXTEND_STAGE;
}

/** Is this application, or the letter on it, the actor's own? Unknown actors count as the owner. */
export function isOwnOffer(input: { app: any; offer?: any | null; actor: DeskOfferActor | null | undefined }): boolean {
  const me = String(input.actor?.id ?? '').trim().toLowerCase();
  const myEmail = low(input.actor?.email);
  if (!me && !myEmail) return true;
  const app = input.app || {};
  const offer = input.offer || {};
  if (me) {
    if (low(app.applicantUserId) === me) return true;
    if (low(offer.createdUserId) === me) return true;
  }
  if (myEmail) {
    if (low(app.email) === myEmail) return true;
    if (low(offer.candidateEmail) === myEmail) return true;
  }
  return false;
}

/** The one address the desk writes and sends to: the letter's once there is one, else the application's. */
export function deskLetterAddress(app: any, offer: any | null | undefined): string {
  return String((offer && offer.candidateEmail) || (app && app.email) || '').trim();
}

/** May the desk open this candidate at all? Null when it may. */
export function deskCaseRefusal(input: { app: any | null; offer: any | null; actor: DeskOfferActor | null | undefined }): DeskRefusal | null {
  if (!input.app) {
    return { title: 'No such candidate', reason: 'There is no application with this id. It may have been removed.' };
  }
  if (isOwnOffer({ app: input.app, offer: input.offer, actor: input.actor })) {
    return {
      title: 'This is your own application',
      reason: 'Nobody issues, changes or withdraws their own offer letter. Somebody else on the people team handles it.',
    };
  }
  if (!isOfferStage(input.app) && !isExtendStage(input.app)) {
    return {
      title: 'Not at the interview or offer stage',
      reason: 'The HR desk shows candidates whose application is at the interview stage, to extend the offer, '
        + 'or at the offer stage, for the letter. This one is at neither, so it is handled in the admin console.',
    };
  }
  return null;
}

/** May the desk take this POST? Null when it may. Asked after deskCaseRefusal(). */
export function deskPostRefusal(input: {
  action: string;
  get: (key: string) => unknown;
  app: any;
  offer: any | null;
}): string | null {
  const action = String(input.action || '');
  if (isExtendStage(input.app)) {
    if (!DESK_EXTEND_ACTIONS.includes(action)) {
      return 'This candidate is at the interview stage, so the desk extends the offer first and the letter is '
        + 'written once the offer stage is recorded. Nothing was changed.';
    }
    if (!input.get('ack')) {
      return 'Tick the box to confirm the offer is being extended. The candidate is told at once. Nothing was changed.';
    }
    return null;
  }
  if (action === 'extend_offer') {
    return 'The offer is already extended: this candidate is at the offer stage. Nothing was changed.';
  }
  if (!DESK_OFFER_ACTIONS.includes(action)) {
    return 'The HR desk does not take that action, so nothing was changed. Every step before the interview '
      + 'stage is done in the admin console.';
  }
  if (action === 'generate') {
    const address = low(deskLetterAddress(input.app, input.offer));
    if (!address) {
      return 'This application has no email address on it, so the desk cannot write a letter for it. Nothing was saved. '
        + 'It is issued in the admin console.';
    }
    if (low(input.get('candidateEmail')) !== address) {
      return 'On the HR desk a letter goes only to the candidate\'s own address, the one shown on the form. Nothing was saved. '
        + 'A different address is set in the admin console.';
    }
  }
  if (action === 'withdraw' && !input.offer) {
    // The handler has no branch for it and would answer with nothing at all.
    return 'There is no offer letter on this application to withdraw. Nothing was changed.';
  }
  if (action === 'email_offer' && input.offer) {
    const typed = low(input.get('recipientEmail'));
    if (typed && typed !== low(input.offer.candidateEmail)) {
      return 'On the HR desk the offer is emailed only to the address on the letter. Nothing was sent.';
    }
  }
  return null;
}

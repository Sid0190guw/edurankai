// src/lib/recruitment/offer-seat-panel.ts — THE SEATS AND THE WAITLIST, ON THE OFFER PAGE.
//
// Both offer pages (/admin/applications/[id]/offer-letter and /portal/hr/offers/[id]) show the same
// panel above the letter: how many seats the role has and who holds them, whether the seat gate is on,
// and where this candidate stands on the waitlist, with the two waitlist forms when they apply. The
// forms post to the offer handler (waitlist_add, waitlist_leave), which asks every rule again.
//
// The reads are here; the decisions are in offerSeatPanelView(), which is pure, so the markup in
// src/components/recruitment/OfferSeatPanel.astro compares nothing.
import { featureSwitchState } from '@/lib/feature-flags';
import { readOfferSeat, seatFromLetter, holdsSeat, seatSentence, statusWords, refusalReason, applicationHoldsSeat, type SeatReading } from './seat-guard';
import { readWaitlist, positionOf, applicationIsOpen, WAITING_CAP, type WaitlistPosition, type WaitlistRead } from './waitlist';

export interface OfferSeatPanelInput {
  seat: SeatReading;
  waitlist: WaitlistRead | null;
  /** The seat gate's switch: on, off, or null when it could not be read (offers are then checked as if on). */
  gateOn: boolean | null;
  /** The application has a portal account, so the candidate can read a note on their thread. */
  hasPortalAccount: boolean;
  applicationId: string;
  /** applications.status: a closed application is not offered the waitlist. */
  applicationStatus: string | null;
  /** The offer letter on this application, or null. */
  offer: any | null;
  /** can(user, 'offers.edit'), asked by the page. */
  mayAct: boolean;
  todayIso: string;
}

const APP_CLOSED_WORDS: ReadonlyArray<readonly [string, string]> = [['rejected', 'closed'], ['withdrawn', 'withdrawn'], ['hired', 'hired']];
const closedWord = (s: string | null) => (APP_CLOSED_WORDS.find((p) => p[0] === String(s || '').toLowerCase()) || ['', 'closed'])[1];

/** Everything the panel shows. Pure. */
export function offerSeatPanelView(i: OfferSeatPanelInput) {
  const d = i.seat.decision;
  const readableWaitlist = !!i.waitlist && i.waitlist.readable;
  const pos: WaitlistPosition = readableWaitlist ? positionOf(i.waitlist!.rows, i.applicationId) : { position: null, waiting: 0, entry: null };
  // Whether this candidate holds a seat, by the count when there is one (a signed letter whose holder
  // joined and left early holds nothing), by the letter alone when there is not.
  const holding = d ? applicationHoldsSeat(d) && !(d.ok && d.joined) : holdsSeat(i.offer ? seatFromLetter(i.offer) : null, i.todayIso);
  const appOpen = applicationIsOpen(i.applicationStatus);
  const waitlistMissing = !!i.waitlist && i.waitlist.tableMissing;
  const waitlistUnread = !!i.waitlist && !i.waitlist.readable && !i.waitlist.tableMissing;
  // Only on an exact count: the handler refuses the waitlist when the count is not (offer-actions.ts).
  const canAdd = i.mayAct && readableWaitlist && appOpen && i.seat.countsExact && !!d && !d.ok && d.waitlist && !pos.entry && !holding;
  // The role's own counts (every holder, this candidate included), as /admin/recruitment/seats shows them.
  const seatLine = i.seat.noRole ? 'This application is not for a listed role, so no seat applies to it.'
    : i.seat.roleMissing ? 'The role this application was for no longer exists.'
    : !i.seat.readable || !d ? 'The seats could not be counted: ' + String(i.seat.reason || 'unknown reason').slice(0, 200)
    : seatSentence(d.roleCounts);
  const holdLine = !d ? ''
    : d.ok && d.joined ? 'This candidate has joined, so they hold a seat as a joiner.'
    : holding ? 'This candidate holds one of them with a live offer.'
    : d.ok ? 'A seat is free for this candidate.'
    : !appOpen ? refusalReason(d) + ' This application is ' + closedWord(i.applicationStatus) + ', so the waitlist does not apply to it.'
    : refusalReason(d) + (d.waitlist && canAdd ? ' The candidate can be put on the waitlist below.' : '');
  const gateLine = i.seat.noRole ? ''
    : i.gateOn === null ? 'The seat gate' + String.fromCharCode(8217) + 's switch could not be read, so offers are checked as if the gate were on: refused when no seat is free, and written under a lock.'
    : i.gateOn ? 'The seat gate is on: an offer is refused when no seat is free, and written under a lock so two offers cannot take one seat.'
    : 'The seat gate is off: an offer is issued as before, and this page says when one goes beyond the seats.';
  // More are waiting than were read, and this candidate was not among those read: whether they wait is unknown.
  const cutOff = readableWaitlist && i.waitlist!.truncated && !pos.entry;
  const waitLine = i.seat.noRole || i.seat.roleMissing ? ''
    : waitlistMissing ? 'The waitlist is not set up on this database yet; an administrator sets it up with Create module tables on /admin/setup.'
    : waitlistUnread ? 'The waitlist could not be read. That is not the same as nobody waiting.'
    : pos.position != null ? 'On the waitlist: number ' + pos.position + ' of ' + pos.waiting + ', since ' + String(pos.entry?.addedOn || '') + '.'
    : pos.entry ? 'Still marked as waiting since ' + String(pos.entry.addedOn || '') + ', but this application is ' + closedWord(i.applicationStatus) + ', so the place is not counted. Take them off the waitlist.'
    : cutOff ? 'More than ' + WAITING_CAP + ' candidates are waiting for this role and only the first ' + WAITING_CAP + ' were read, so whether this one is among them is not shown here.'
    : pos.waiting ? 'Not on the waitlist. ' + pos.waiting + ' other candidate' + (pos.waiting === 1 ? ' is' : 's are') + ' waiting for this role.'
    : 'Nobody is on the waitlist for this role.';
  const joinersUnknown = !!d && !i.seat.joinersReadable && !i.seat.joinersAbsent;
  const requisitionsUnknown = !!d && !i.seat.requisitionsReadable && !i.seat.requisitionsAbsent;
  return {
    seatLine,
    holdLine,
    gateLine,
    waitLine,
    statusLine: d ? 'The vacancy is ' + statusWords(d.status).toLowerCase() + '.' : '',
    tone: !d ? 'mute' : (holding || d.ok) ? 'good' : 'warn',
    canAdd,
    /** What adding them tells the candidate, said before the button is pressed. */
    addNote: (i.hasPortalAccount
      ? 'A note on their application thread tells them every seat is held, that they are on the waitlist, and that this does not close their application.'
      : 'This application has no portal account, so the candidate cannot read a note on their thread: tell them yourself.')
      + ' Their application status does not change.',
    canLeave: i.mayAct && readableWaitlist && !!pos.entry,
    /** The place the leave form closes, so a stale page cannot close a newer one. */
    leaveEntryId: pos.entry ? pos.entry.id : '',
    countsIncomplete: joinersUnknown
      ? 'The employee register could not be read, so people who joined without an offer letter are not counted and the free seats may be too many. With the seat gate on, offers are refused until it can be read.'
      : '',
    requisitionsIncomplete: requisitionsUnknown
      ? 'The approved requisitions could not be read, so the seats shown are the number set on the role. With the seat gate on, offers are refused until they can be read.'
      : '',
  };
}

export type OfferSeatPanel = ReturnType<typeof offerSeatPanelView>;

/** Read the seats, the waitlist and the switch for one application, and build the panel. Never throws. */
export async function readOfferSeatPanel(input: { app: any; applicationId: string; offer: any | null; mayAct: boolean; todayIso: string }): Promise<OfferSeatPanel> {
  const roleId = input.app && input.app.roleId ? String(input.app.roleId) : '';
  let seat: SeatReading;
  try {
    seat = await readOfferSeat(roleId, input.applicationId, input.todayIso);
  } catch (e: any) {
    seat = {
      readable: false, reason: String(e?.cause?.message || e?.message || e), noRole: false, roleMissing: false, decision: null,
      joinersReadable: false, joinersAbsent: false, requisitionsReadable: false, requisitionsAbsent: false,
      countsExact: false, inexactReason: '', ownLeftEarly: false, title: '',
    };
  }
  const waitlist = roleId && !seat.roleMissing ? await readWaitlist(roleId) : null;
  // Null when the switches cannot be read: the offer handler then checks offers as if the gate were on,
  // and the panel says so. It does not throw.
  const gateOn = await featureSwitchState('recruitmentSeatGate');
  return offerSeatPanelView({
    seat, waitlist, gateOn, applicationId: input.applicationId, applicationStatus: input.app ? (input.app.status ?? null) : null,
    hasPortalAccount: !!(input.app && input.app.applicantUserId),
    offer: input.offer, mayAct: input.mayAct, todayIso: input.todayIso,
  });
}

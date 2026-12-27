// src/lib/recruitment/apply-waitlist.ts — A WAITLIST PLACE FOR AN APPLICATION MADE WHILE EVERY SEAT IS HELD.
//
// Recruitment C2b-3. /apply/step-6 calls placeAtApply() once the application row exists and before
// it sends the candidate to the confirmation page.
//
// DECIDED HERE, ON THE SERVER, WHEN THE APPLICATION IS SUBMITTED. Never from what a careers page said:
// those pages are kept by the CDN for minutes. The seats of the application's own role are read again,
// by the reader and the rule the careers pages use (public-seats.ts), so a place is given exactly when
// the role's page, counted at that moment, would say every seat is held.
//
// THE APPLICATION IS STORED EITHER WAY. This adds a place beside it and nothing else: it never refuses,
// delays or changes the application, and every path that does not end in a written place changes
// nothing at all.
//
// ONLY WITH THE SWITCH ON, READ STRICTLY. recruitmentPublicSeats through featureSwitchState(): when the
// switches cannot be read, no place is given, because a place is what the switch adds.
//
// ONLY ON AN EXACT COUNT. When any part of the count could not be read, no place is given: nobody is
// put on a waitlist because a read failed. Only an open application gets one.
//
// TOLD ONLY WHEN WRITTEN. The message in the candidate's thread is written only after the insert
// returned the new place's id, and the confirmation page reads the place itself, and only a place
// this module made (waitingApplyPlace() in waitlist.ts: source 'apply', still waiting) on an
// application that is still open, so nobody is told about a place that does not exist, and a place
// staff added from an offer page is not told there as Apply's. An insert that changed nothing
// because a place was already waiting writes no second message.
//
// THE PREVIEW SAYS WHAT THIS DOES. applyPlacePreview() below gives the seats page its words for a
// role whose every seat is held, from the switch and the waitlist table's shape. This module never
// reads the shape: it tries the insert, and a table without the second shape refuses it (old-shape,
// audited). So the preview reads the shape to say what that insert would do, and when the shape
// could not be read it says so rather than guessing either way.
//
// NOTHING IS SENT. No email and no push: the candidate is on the confirmation page at that moment, and
// the thread is where every update to them appears.
//
// The staff waitlist (offer page, vacancy desk) is unchanged: a person adds and closes places there, and
// the order is shown, never enforced.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { logAudit } from '@/lib/audit';
import { featureSwitchState } from '@/lib/feature-flags';
import { readListedSeats, publicSeats } from './public-seats';
import { addApplyPlace, applicationIsOpen, type WaitlistShape } from './waitlist';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The switch: off by default, changed only by the owner on /admin/feature-flags. */
export const APPLY_WAITLIST_SWITCH = 'recruitmentPublicSeats';

/** Written in the candidate's thread when the place was written. */
export const APPLY_WAITLIST_MESSAGE = 'Every seat for this role was held when you applied, so your application was stored as usual and was also given a place on the role\u2019s waitlist. '
  + 'Being on the waitlist does not close your application. A seat comes back when an offer expires, is withdrawn or is declined, or when somebody leaves early, '
  + 'and a person decides who is offered it. If a seat comes back and it is offered to you, you will be told here.';

/** Why no place was given. */
export type ApplySkip =
  | 'bad-input'          // the application id is not an id
  | 'switch-unread'      // the switches could not be read
  | 'switch-off'
  | 'application-unread' // the application could not be read, or no longer exists
  | 'no-role'            // the application is not for a listed role
  | 'application-closed' // rejected, withdrawn or hired: a place would wait for nothing
  | 'seats-unknown'      // a part of the count could not be read
  | 'not-shown'          // the role shows no seats (not live, none recorded, or a joiner who finished)
  | 'seat-free'          // a seat is available
  | 'already'            // a place for this application was already waiting
  | 'not-set-up'         // the waitlist table does not exist
  | 'old-shape'          // the table still needs a person for every place
  | 'failed';            // the place was not written

export type ApplyPlaceOutcome =
  | { placed: true; id: string; roleId: string; told: boolean }
  | { placed: false; why: ApplySkip; roleId?: string; error?: string };

/** The decision said every seat is held, but no place was written. Recorded for the owner. */
const NOT_WRITTEN: ReadonlySet<ApplySkip> = new Set<ApplySkip>(['not-set-up', 'old-shape', 'failed']);

/**
 * Give the application a place on its role's waitlist when every seat is held on an exact count.
 * Never throws: a failure here must not cost the candidate the confirmation page.
 */
export async function placeAtApply(input: { applicationId: string; todayIso: string }): Promise<ApplyPlaceOutcome> {
  let out: ApplyPlaceOutcome;
  try {
    out = await decideAndPlace(String(input.applicationId || '').trim(), input.todayIso);
  } catch (e: any) {
    console.error('[recruitment/apply-waitlist]', reasonOf(e));
    out = { placed: false, why: 'failed', error: reasonOf(e).slice(0, 200) };
  }
  if (!out.placed && NOT_WRITTEN.has(out.why)) {
    await logAudit({
      userId: null, action: 'recruitment.waitlist.apply_not_written', entity: 'application', entityId: String(input.applicationId || ''),
      diff: { roleId: out.roleId || null, why: out.why, error: out.error || null },
    });
  }
  return out;
}

async function decideAndPlace(applicationId: string, todayIso: string): Promise<ApplyPlaceOutcome> {
  if (!UUID.test(applicationId)) return { placed: false, why: 'bad-input' };
  const on = await featureSwitchState(APPLY_WAITLIST_SWITCH);
  if (on === null) return { placed: false, why: 'switch-unread' };
  if (!on) return { placed: false, why: 'switch-off' };

  // The role and status of the application itself, not of the page it came from.
  let app: { roleId: string | null; status: string | null } | null = null;
  try {
    const r = rowsOf(await db.execute(sql`
      SELECT role_id::text AS role_id, status::text AS status FROM applications WHERE id = ${applicationId}::uuid LIMIT 1`));
    if (r.length) app = { roleId: r[0].role_id == null ? null : String(r[0].role_id), status: r[0].status == null ? null : String(r[0].status) };
  } catch (e: any) {
    console.error('[recruitment/apply-waitlist] application', reasonOf(e));
    return { placed: false, why: 'application-unread', error: reasonOf(e).slice(0, 200) };
  }
  if (!app) return { placed: false, why: 'application-unread' };
  if (!app.roleId || !UUID.test(app.roleId)) return { placed: false, why: 'no-role' };
  const roleId = app.roleId;
  if (!applicationIsOpen(app.status)) return { placed: false, why: 'application-closed', roleId };

  const view = publicSeats(await readListedSeats([roleId], todayIso, 'apply/step-6'), roleId);
  if (view.show === 'unknown') return { placed: false, why: 'seats-unknown', roleId };
  if (view.show === 'none') return { placed: false, why: 'not-shown', roleId };
  if (!view.full) return { placed: false, why: 'seat-free', roleId };

  const w = await addApplyPlace({ roleId, applicationId });
  if (!w.ok) {
    const why: ApplySkip = w.tableMissing ? 'not-set-up' : w.oldShape ? 'old-shape' : 'failed';
    return { placed: false, why, roleId, error: w.error };
  }
  if (w.already || !w.id) return { placed: false, why: 'already', roleId };

  let told = false;
  try {
    await db.execute(sql`
      INSERT INTO application_messages (application_id, sender_user_id, sender_role, sender_name, body, is_system)
      VALUES (${applicationId}::uuid, NULL, 'system', 'System', ${APPLY_WAITLIST_MESSAGE}, true)`);
    told = true;
  } catch (e: any) {
    console.error('[recruitment/apply-waitlist] thread message', reasonOf(e));
  }
  await logAudit({
    userId: null, action: 'recruitment.waitlist.apply', entity: 'application', entityId: applicationId,
    diff: { roleId, waitlistId: w.id, told },
  });
  return { placed: true, id: w.id, roleId, told };
}

/** What the seats page says Apply does for a role whose every seat is held. */
export interface ApplyPlacePreview {
  /** Whether Apply gives such an application a place now: 'unknown' when the switch or the table's shape could not be read. */
  now: 'yes' | 'no' | 'unknown';
  /** The sentence about the switch, without its full stop. */
  lead: string;
  /** Added to the seat words of each role whose every seat is held. */
  clause: string;
  /** The label of the tile that counts those roles. */
  tile: string;
}

/**
 * The seats page's words for what Apply does when every seat is held, by the switch (read strictly, as
 * placeAtApply reads it: null when it could not be read) and by the waitlist table's shape
 * (waitlistShape()). Only the switch on and the second shape give a place. A shape that could not be
 * read is said to be unknown, never taken for either answer: Apply would still try the insert, so "no
 * place" would be as unfounded as "a place". A switch this page could not read is said so, with Apply's
 * own rule (it adds no place whenever it cannot read the switch), not as a fact about Apply now. A table
 * that does not exist is "not set up", as the desks say it; one of the first shape is "not up to date".
 * With the switch off, what Apply would do once it is on is said from the shape too, so the preview is
 * right at the moment it exists for. Pure.
 */
export function applyPlacePreview(switchOn: boolean | null, shape: WaitlistShape): ApplyPlacePreview {
  const ready = shape === 'second';
  const unread = shape === 'unknown';
  const missing = shape === 'missing';
  const notReady = missing ? 'the waitlist is not set up on this database yet' : 'the waitlist table is not up to date';
  const until = missing ? 'until the waitlist is set up' : 'until the waitlist is up to date';
  if (switchOn === true) {
    if (ready) {
      return { now: 'yes', lead: 'The switch is on and the waitlist is up to date, so Apply adds a waitlist place', clause: '; Apply adds a waitlist place', tile: 'Every seat held: Apply adds a waitlist place' };
    }
    if (unread) {
      return {
        now: 'unknown',
        lead: 'The switch is on, but whether the waitlist can take a place could not be checked just now, so whether Apply adds one is not known',
        clause: '; whether Apply adds a waitlist place could not be checked just now',
        tile: 'Every seat held: whether Apply adds a waitlist place could not be checked just now',
      };
    }
    return {
      now: 'no',
      lead: 'The switch is on, but ' + notReady + ', so Apply adds no place until Create module tables has run',
      clause: '; Apply adds no place ' + until,
      tile: 'Every seat held: Apply adds no place ' + until,
    };
  }
  // After the sentence about the switch, what the shape means for Apply, so every lead says whether the
  // waitlist is up to date. With the switch off, what would happen once it is on; with it unread,
  // nothing is assumed about the switch at all.
  const shapeAfter = (switchedOff: boolean) => ready
    ? (switchedOff ? '. The waitlist is up to date, so Apply would add a waitlist place once the switch is on' : '. The waitlist is up to date')
    : unread ? (switchedOff
      ? '. Whether the waitlist could take a place once the switch is on could not be checked just now'
      : '. Whether the waitlist can take a place could not be checked just now either')
    : '. ' + (missing ? 'The waitlist is not set up on this database yet either' : 'The waitlist table is not up to date either')
      + ': until Create module tables has run, Apply would add no place even with the switch on';
  if (switchOn === false) {
    return {
      now: 'no',
      lead: 'The switch is off, so no seat number is shown and Apply adds no place' + shapeAfter(true),
      clause: ready ? '; Apply would add a waitlist place (switched off)'
        : unread ? '; whether Apply would add a waitlist place could not be checked (switched off)'
        : '; Apply would add no place ' + until + ' (switched off)',
      tile: ready ? 'Every seat held: Apply would add a waitlist place (switched off)'
        : unread ? 'Every seat held: whether Apply would add a waitlist place could not be checked (switched off)'
        : 'Every seat held: Apply would add no place ' + until + ' (switched off)',
    };
  }
  return {
    now: 'unknown',
    lead: 'The switch could not be read just now; Apply adds no place whenever it cannot read the switch' + shapeAfter(false),
    clause: '; Apply adds no place while the switch cannot be read',
    tile: 'Every seat held: Apply adds no place while the switch cannot be read',
  };
}

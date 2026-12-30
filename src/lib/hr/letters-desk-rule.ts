// src/lib/hr/letters-desk-rule.ts — THE LETTERS THE HR DESK WRITES, FOR WHOM, AND WHAT IT REFUSES.
//
// The owner asked on 2026-12-30 that the people team write, from the HR desk and without the admin
// console, the letters they were already asked to write: the letter of recommendation, the letter "to
// whom it may concern", the completion letter, warnings, and the experience letter, relieving letter
// and no-objection certificate. The console had every one of them; the desk had none, so somebody who
// works in HR from the portal had to ask an administrator for each.
//
// The documents themselves are not new and are not written again here. The desk pages call the same
// libraries the console pages call (src/lib/hr/letter-mail.ts, conduct-notices.ts, hr-documents.ts and
// hr-documents-store.ts), so a letter reads, numbers, sends and records the same from either. What this
// file adds is what the DESK refuses on top of those, because the desk is opened by a role given more
// widely than the console:
//
//   ONE PERSON ON THE REGISTER, NEVER NOBODY. The console lets an operator type any name onto a letter.
//   On the desk a letter, a warning and a document are written about a person picked from the employee
//   register, and the name on it is the register's, so every one of them names a record it is about.
//
//   NEVER THE VIEWER'S OWN. Nobody writes their own recommendation, their own experience letter or
//   their own warning. A record is the viewer's when it is their own record, when its sign-in is their
//   account, or when any of its addresses is their sign-in address. A viewer who cannot be told is
//   treated as the owner, so a case that cannot be decided is refused.
//
//   NEVER TO THE VIEWER. A letter emailed from the desk does not go to the viewer's own address: a
//   signed company letter in your own inbox about somebody else is how a forgery starts.
//
//   ONLY THE DESK'S LETTERS. The letter endpoint sends the three letter types above and no other. Offer
//   letters have their own desk (/portal/hr/offers); documents are sent from their own record, as stored.
//
// PURE: no database and no import that opens one.

/** The letter types the desk's letter page writes, by their key in LETTER_TYPES (letter-mail.ts). */
export const DESK_LETTER_TYPE_KEYS: readonly string[] = Object.freeze([
  'recommendation:recommendation',
  'recommendation:twmic',
  'recommendation:completion',
]);

/** The page's own names for the three, in the order the page offers them. */
export const DESK_LETTER_KINDS: ReadonlyArray<{ value: string; key: string; label: string }> = Object.freeze([
  { value: 'recommendation', key: 'recommendation:recommendation', label: 'Letter of recommendation (to a named addressee)' },
  { value: 'twmic', key: 'recommendation:twmic', label: 'To whom it may concern' },
  { value: 'completion', key: 'recommendation:completion', label: 'Completion letter' },
]);

/** Who is working the desk, as far as ownership is concerned. */
export interface DeskViewer {
  /** users.id of the signed-in account. */
  userId?: string | null;
  /** The sign-in address. */
  email?: string | null;
  /** hr_employees.id of the viewer's own open record, when they have one. */
  employeeId?: string | null;
}

/** A record on the register, as far as ownership is concerned. */
export interface DeskPerson {
  id: string;
  /** hr_employees.user_id, the sign-in the record is linked to. */
  userId?: string | null;
  /** Every address on the record (work, personal, the record's own). */
  emails?: ReadonlyArray<string | null | undefined>;
}

const low = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/** Is this record the viewer's own? A viewer with neither an account nor an address counts as the owner. */
export function isOwnPerson(person: DeskPerson | null | undefined, viewer: DeskViewer | null | undefined): boolean {
  const me = low(viewer?.userId);
  const myEmail = low(viewer?.email);
  if (!me && !myEmail) return true;
  if (!person) return false;
  const mine = low(viewer?.employeeId);
  if (mine && low(person.id) === mine) return true;
  if (me && low(person.userId) === me) return true;
  if (myEmail && (person.emails || []).some((e) => low(e) === myEmail)) return true;
  return false;
}

/** The register, without the viewer's own records. The desk never offers the viewer themselves. */
export function othersOnly<T extends DeskPerson>(people: readonly T[], viewer: DeskViewer | null | undefined): T[] {
  return people.filter((p) => !isOwnPerson(p, viewer));
}

/** The sentence for picking nobody, or the viewer themselves. Null when the person may be written about. */
export function deskPersonRefusal(person: DeskPerson | null | undefined, viewer: DeskViewer | null | undefined): string | null {
  if (!person || !String(person.id || '').trim()) {
    return 'Choose the person from the register. On the HR desk every letter is about somebody on it. Nothing was done.';
  }
  if (isOwnPerson(person, viewer)) {
    return 'This is your own record. Nobody writes their own letter, warning or document; somebody else on the people team does. Nothing was done.';
  }
  return null;
}

/** The sentence for a letter or document addressed to the person working the desk. */
export const TO_VIEWER = 'That is your own address. A letter from the desk goes to the person it is about, or to whoever they asked it be sent to, never to you. Nothing was sent.';

/**
 * MAY THE DESK SEND THIS LETTER? Null when it may. Asked by the letter endpoint after the desk gate,
 * before anything is composed.
 */
export function deskLetterRefusal(input: {
  typeKey: unknown;
  person: DeskPerson | null | undefined;
  recipientEmail: unknown;
  viewer: DeskViewer | null | undefined;
}): string | null {
  if (!DESK_LETTER_TYPE_KEYS.includes(String(input.typeKey ?? ''))) {
    return 'The HR desk sends a letter of recommendation, a letter to whom it may concern and a completion letter. That is not one of them, so nothing was sent.';
  }
  const onPerson = deskPersonRefusal(input.person, input.viewer);
  if (onPerson) return onPerson;
  if (addressedToViewer(input.recipientEmail, input.viewer)) return TO_VIEWER;
  return null;
}

/** Is this address the viewer's own sign-in address? */
export function addressedToViewer(to: unknown, viewer: DeskViewer | null | undefined): boolean {
  const a = low(to);
  return a !== '' && a === low(viewer?.email);
}

/** A reference for a desk letter: LTR, the year, and six characters nobody misreads. */
export function deskLetterRef(today: string, random: Uint8Array): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const year = /^\d{4}/.test(String(today || '')) ? String(today).slice(0, 4) : '0000';
  return 'LTR-' + year + '-' + Array.from(random.slice(0, 6), (x) => abc[x % abc.length]).join('');
}

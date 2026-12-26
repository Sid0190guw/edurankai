// A letter is signed or declined only while it is live, and the server decides it (Recruitment C2a review,
// L4, and the verification after it).
//
// The candidate's page hid the sign form once a letter lapsed, but its POST handler accepted a signature
// on any row still marked `sent`, so a long-open or hand-built form signed an offer whose seat had
// already gone back. signRefusal() and declineRefusal() are what the page now asks first; the page tests
// below pin that it does, and that every screen reads how a letter ended in the same order.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signRefusal, declineRefusal, offerClock, civilDay, isCivilDate } from './offer-clock';
import { offerEndState } from './offer-end-state';
import { offerState } from './recruitment/seats';
import { seatFromLetter } from './recruitment/seat-guard';

const TODAY = '2026-12-26';
const CLOSED = 'This offer closed on 20 December 2026 and can no longer be signed. If you still want to accept, write to hr@edurankai.in and ask for it to be reissued.';

describe('how a letter ended, read once for every screen', () => {
  it('reads the status first, then the dates under a status that names no ending', () => {
    expect(offerEndState({ status: 'sent' })).toBeNull();
    expect(offerEndState({ status: 'draft' })).toBeNull();
    expect(offerEndState({ status: 'expired' })).toBeNull();
    expect(offerEndState(null)).toBeNull();
    // Withdrawn after it was signed: the status says what the last write did.
    expect(offerEndState({ status: 'withdrawn', signedAt: '2026-12-10', withdrawnAt: '2026-12-20' })).toBe('withdrawn');
    // Signed after a correction that left an old withdrawal date on the row: signed.
    expect(offerEndState({ status: 'signed', withdrawnAt: '2026-12-01', signedAt: '2026-12-20' })).toBe('signed');
    expect(offerEndState({ status: ' Declined ', withdrawnAt: '2026-12-01' })).toBe('declined');
    // A date left under `sent` by an older correction still reads as the ending it records.
    expect(offerEndState({ status: 'sent', withdrawnAt: '2026-12-20T09:00:00Z' })).toBe('withdrawn');
    expect(offerEndState({ status: 'sent', declinedAt: '2026-12-21' })).toBe('declined');
    expect(offerEndState({ status: 'sent', signedAt: new Date('2026-12-21T10:00:00Z') })).toBe('signed');
    // Among the dates: a withdrawal before a decline before a signature, as the seat count has always read them.
    expect(offerEndState({ status: 'sent', signedAt: '2026-12-21', declinedAt: '2026-12-22' })).toBe('declined');
    expect(offerEndState({ status: 'sent', declinedAt: '2026-12-22', withdrawnAt: '2026-12-23' })).toBe('withdrawn');
    expect(offerEndState({ status: 'sent', withdrawnAt: '', declinedAt: null, signedAt: new Date('nonsense') })).toBeNull();
    expect(offerEndState({ status: 'revoked' })).toBe('withdrawn');
    expect(offerEndState({ status: 'accepted' })).toBe('signed');
  });

  it('the seat count, the clock and the sign refusal agree on every mixed row', () => {
    const rows = [
      { status: 'withdrawn', signedAt: '2026-12-10T10:00:00Z', withdrawnAt: '2026-12-20T10:00:00Z' },
      { status: 'signed', withdrawnAt: '2026-12-01T10:00:00Z', signedAt: '2026-12-20T10:00:00Z' },
      { status: 'sent', withdrawnAt: '2026-12-20T09:00:00Z' },
      { status: 'sent', signedAt: '2026-12-21T10:00:00Z' },
      { status: 'declined', withdrawnAt: '2026-12-01T10:00:00Z' },
    ];
    for (const r of rows) {
      const seat = offerState(seatFromLetter(r), TODAY);
      expect(offerClock(r, TODAY).state, JSON.stringify(r)).toBe(seat);
      const refusal = signRefusal(r, TODAY, '');
      expect(refusal, JSON.stringify(r)).toContain(seat === 'signed' ? 'already been signed' : seat);
    }
  });
});

describe('signRefusal', () => {
  it('a live letter may be signed, on its expiry day too, as long as the seat count holds it', () => {
    expect(signRefusal({ status: 'sent', expiryDate: '2027-01-31' }, TODAY, '31 January 2027')).toBe('');
    expect(signRefusal({ status: 'sent', expiryDate: TODAY }, TODAY, '26 December 2026')).toBe('');
    expect(signRefusal({ status: 'sent', expiryDate: null }, TODAY, '')).toBe('');
    // Past its reply deadline but before its expiry: late, still signable.
    expect(signRefusal({ status: 'sent', responseDeadline: '2026-12-20', expiryDate: '2027-01-31' }, TODAY, '31 January 2027')).toBe('');
  });

  it('a lapsed letter is refused with the date it closed and how to ask for it again', () => {
    expect(signRefusal({ status: 'sent', expiryDate: '2026-12-20' }, TODAY, '20 December 2026')).toBe(CLOSED);
    // A date stored with a time after it is read as its day, as the seat count reads it.
    expect(signRefusal({ status: 'sent', expiryDate: '2026-12-20T00:00:00' }, TODAY, '20 December 2026')).toBe(CLOSED);
    // Marked expired by the sweep, whatever its date says.
    expect(signRefusal({ status: 'expired', expiryDate: '2027-06-30' }, TODAY, '30 June 2027')).toMatch(/^This offer closed on 30 June 2027 and can no longer be signed\./);
    expect(signRefusal({ status: 'expired', expiryDate: null }, TODAY, '')).toMatch(/^This offer has closed and can no longer be signed\./);
  });

  it('withdrawn, declined, signed and unissued letters are refused, read in the order the seat count reads them', () => {
    expect(signRefusal({ status: 'withdrawn' }, TODAY, '')).toBe('This offer has been withdrawn and cannot be signed.');
    // A letter corrected after a withdrawal once kept its withdrawal date under a `sent` status.
    expect(signRefusal({ status: 'sent', withdrawnAt: '2026-12-20T09:00:00Z' }, TODAY, '')).toBe('This offer has been withdrawn and cannot be signed.');
    // Withdrawn after it was signed: withdrawn, and the clock now says so too.
    expect(offerClock({ status: 'withdrawn', signedAt: '2026-12-10', withdrawnAt: '2026-12-20' }, TODAY).state).toBe('withdrawn');
    expect(signRefusal({ status: 'withdrawn', signedAt: '2026-12-10', withdrawnAt: '2026-12-20' }, TODAY, '')).toBe('This offer has been withdrawn and cannot be signed.');
    expect(signRefusal({ status: 'declined' }, TODAY, '')).toBe('This offer has been declined, so it can no longer be signed.');
    expect(signRefusal({ status: 'sent', declinedAt: '2026-12-21' }, TODAY, '')).toBe('This offer has been declined, so it can no longer be signed.');
    expect(signRefusal({ status: 'signed' }, TODAY, '')).toBe('This offer has already been signed.');
    expect(signRefusal({ status: 'draft' }, TODAY, '')).toBe('This offer has not been issued yet, so it cannot be signed.');
    expect(signRefusal({ status: '' }, TODAY, '')).toBe('This offer has not been issued yet, so it cannot be signed.');
    expect(signRefusal(null, TODAY, '')).toBe('There is no offer letter to sign.');
  });

  it('only a letter stored exactly as sent is signable, because the signature is written only over that status', () => {
    const notOpen = 'This offer is not open for signing. Ask HR about it on your application thread.';
    expect(signRefusal({ status: 'Sent', expiryDate: '2027-01-31' }, TODAY, '')).toBe(notOpen);
    expect(signRefusal({ status: 'sent ', expiryDate: '2027-01-31' }, TODAY, '')).toBe(notOpen);
    expect(signRefusal({ status: 'pending' }, TODAY, '')).toBe(notOpen);
  });
});

describe('declineRefusal', () => {
  it('a live letter may be declined, late or not', () => {
    expect(declineRefusal({ status: 'sent', expiryDate: '2027-01-31' }, TODAY, '')).toBe('');
    expect(declineRefusal({ status: 'sent', responseDeadline: '2026-12-20', expiryDate: '2027-01-31' }, TODAY, '')).toBe('');
    expect(declineRefusal({ status: 'sent', expiryDate: TODAY }, TODAY, '')).toBe('');
  });

  it('nothing is declined on a letter that ended, lapsed or was never issued, whatever its status column says', () => {
    expect(declineRefusal({ status: 'sent', withdrawnAt: '2026-12-20T09:00:00Z' }, TODAY, '')).toBe('This offer has been withdrawn, so there is nothing to decline.');
    expect(declineRefusal({ status: 'declined' }, TODAY, '')).toBe('This offer has already been declined.');
    expect(declineRefusal({ status: 'sent', signedAt: '2026-12-21T10:00:00Z' }, TODAY, '')).toMatch(/^This offer has already been signed and cannot be declined\./);
    expect(declineRefusal({ status: 'draft' }, TODAY, '')).toBe('This offer has not been issued yet, so there is nothing to decline.');
    expect(declineRefusal({ status: 'sent', expiryDate: '2026-12-20' }, TODAY, '20 December 2026')).toBe('This offer closed on 20 December 2026, so there is nothing to decline. If you want to withdraw your application, say so on your application thread.');
    expect(declineRefusal({ status: 'expired' }, TODAY, '')).toMatch(/^This offer has closed, so there is nothing to decline\./);
    expect(declineRefusal({ status: 'Sent' }, TODAY, '')).toBe('This offer is not open for a reply. Ask HR about it on your application thread.');
    expect(declineRefusal(null, TODAY, '')).toBe('There is no offer letter to decline.');
  });
});

describe('the clock reads the dates the way the seat count does', () => {
  it('a stored expired letter is expired, with its own sentence, and may still be revoked', () => {
    const c = offerClock({ status: 'expired', expiryDate: '2026-12-01' }, TODAY);
    expect(c.state).toBe('expired');
    expect(c.live).toBe(false);
    expect(c.canRevoke).toBe(true);
    expect(c.revokeIsRescission).toBe(false);
    expect(c.label).toBe('Expired');
    expect(c.sentence).toBe('This offer was closed as expired (its expiry date was 2026-12-01). The candidate can no longer sign it. Reissue it with a new date below, or revoke it so the record says what happened.');
    // Whatever its date says.
    expect(offerClock({ status: 'expired', expiryDate: '2027-06-30' }, TODAY).state).toBe('expired');
    expect(offerClock({ status: ' EXPIRED ' }, TODAY).state).toBe('expired');
    expect(offerClock({ status: 'expired' }, TODAY).sentence).toMatch(/^This offer was closed as expired\. The candidate/);
  });

  it('a date with a time after it is read as its day; anything else is no date', () => {
    expect(civilDay('2026-12-31T00:00:00Z')).toBe('2026-12-31');
    expect(civilDay(' 2026-12-31 ')).toBe('2026-12-31');
    expect(civilDay(new Date('2026-12-31T10:00:00Z'))).toBe('2026-12-31');
    expect(civilDay(new Date('nonsense'))).toBeNull();
    expect(civilDay('31-12-2026')).toBeNull();
    expect(civilDay('soon')).toBeNull();
    expect(civilDay(null)).toBeNull();
    expect(offerClock({ status: 'sent', expiryDate: '2026-12-20T09:00:00' }, TODAY).state).toBe('expired');
    expect(offerClock({ status: 'sent', expiryDate: '2026-12-28 00:00' }, TODAY)).toMatchObject({ state: 'due_soon', expiryDays: 2, expiryDate: '2026-12-28' });
  });

  it('a form date is a real calendar day written YYYY-MM-DD', () => {
    expect(isCivilDate('2026-12-31')).toBe(true);
    expect(isCivilDate('2028-02-29')).toBe(true);
    expect(isCivilDate('2027-02-29')).toBe(false);
    expect(isCivilDate('2026-13-01')).toBe(false);
    expect(isCivilDate('2026-12-31T00:00')).toBe(false);
    expect(isCivilDate('31/12/2026')).toBe(false);
    expect(isCivilDate('')).toBe(false);
    expect(isCivilDate(null)).toBe(false);
  });
});

describe('the candidate page', () => {
  const page = readFileSync(resolve(__dirname, '../..', 'src/pages/portal/offer/[token].astro'), 'utf8');
  const handler = page.indexOf("if (Astro.request.method === 'POST' && isOwner) {");

  it('asks signRefusal once, above the POST handler, with the civil date and the date as it prints it', () => {
    const asked = page.indexOf('const signRefusedFor = signRefusal(offer, civilToday(), formatDate(offer.expiryDate));');
    expect(asked).toBeGreaterThan(0);
    expect(handler).toBeGreaterThan(asked);
  });

  it('refuses before the form is read or anything is written, and the old status-only checks are gone', () => {
    const refused = page.indexOf('} else if (signRefusedFor) {');
    const formRead = page.indexOf('const fd = await Astro.request.formData();');
    const signWrite = page.indexOf("status: 'signed',");
    expect(refused).toBeGreaterThan(0);
    expect(formRead).toBeGreaterThan(refused);
    expect(signWrite).toBeGreaterThan(formRead);
    expect(page).not.toContain("} else if (offer.status === 'withdrawn') {");
    expect(page).not.toContain("if (offer.status === 'signed') {\n      errorMsg = 'This offer has already been signed and cannot be declined.';");
    // The atomic guard on the write is still there: two signatures cannot both win.
    const guard = page.indexOf(".where(and(eq(offerLetters.id, offer.id), eq(offerLetters.status, 'sent')))", signWrite);
    expect(guard).toBeGreaterThan(signWrite);
  });

  it('signs only the letter the form showed: its fingerprint is made above the handler and compared before the write', () => {
    const made = page.indexOf("const letterVersion = createHash('sha256').update(JSON.stringify(built.doc)).digest('hex').slice(0, 32);");
    expect(made).toBeGreaterThan(page.indexOf('const built = buildOfferDoc('));
    expect(handler).toBeGreaterThan(made);
    const missing = page.indexOf('if (!signedVersion) {');
    const compared = page.indexOf('} else if (signedVersion !== letterVersion) {');
    expect(missing).toBeGreaterThan(page.indexOf('const fd = await Astro.request.formData();'));
    expect(compared).toBeGreaterThan(missing);
    expect(page.indexOf("status: 'signed',")).toBeGreaterThan(compared);
    expect(page).toContain('<input type="hidden" name="letterVersion" value={letterVersion} />');
  });

  it('a signature that matched no row says why from the row as it is now', () => {
    const none = page.indexOf('if (signedRows.length === 0) {');
    const reread = page.indexOf('why = signRefusal(now[0], civilToday(), formatDate(now[0].expiryDate));');
    expect(none).toBeGreaterThan(0);
    expect(reread).toBeGreaterThan(none);
    expect(page).toContain("'This offer has already been signed. Nothing was recorded twice.'");
  });

  it('the thread line after a committed signature is guarded, so it cannot report the signature as failed', () => {
    const insert = page.indexOf("body: 'Offer accepted and signed by the applicant. Status updated to: Hired.'");
    const guard = page.lastIndexOf('try {', insert);
    expect(insert).toBeGreaterThan(0);
    expect(insert - guard).toBeLessThan(400);
    expect(page.indexOf("console.error('[offer] the signature was NOT noted on the thread for application'")).toBeGreaterThan(insert);
  });

  it('a decline is refused as signing is, never closes a hired application, and is written only over a sent letter', () => {
    const branch = page.indexOf("} else if (_action === 'decline') {");
    const asked = page.indexOf('const declineRefusedFor = declineRefusal(offer, civilToday(), formatDate(offer.expiryDate));');
    const hired = page.indexOf("} else if (app && String(app.status || '') === 'hired') {");
    const write = page.indexOf("status: 'declined',");
    expect(asked).toBeGreaterThan(branch);
    // The refusal is not only asked: it is the first test of the branch, and it ends the branch.
    const refused = page.indexOf('    if (declineRefusedFor) {\n      errorMsg = declineRefusedFor;\n    } else if (', asked);
    expect(refused).toBeGreaterThan(asked);
    expect(refused - asked).toBeLessThan(200);
    expect(hired).toBeGreaterThan(refused);
    expect(write).toBeGreaterThan(hired);
    const guarded = page.indexOf(".where(and(eq(offerLetters.id, offer.id), eq(offerLetters.status, 'sent')))", write);
    expect(guarded).toBeGreaterThan(write);
    expect(guarded - write).toBeLessThan(300);
    // Nothing after the recorded decline can turn it into "Failed to record decline".
    expect(page).not.toContain("errorMsg = 'Failed to record decline: '");
    expect(page).toContain('if (declinedRows && declinedRows.length === 0) {');
  });

  it('reads how the letter ended from one place, and shows the forms exactly when the POST would take them', () => {
    expect(page).toContain('const endState = offerEndState(offer);');
    expect(page).toContain("const isSigned = endState === 'signed';");
    expect(page).toContain("const isWithdrawn = endState === 'withdrawn';");
    expect(page).toContain("const isDeclined = endState === 'declined';");
    expect(page).toContain("const isAvailable = offer.status === 'sent' && !endState;");
    expect(page).toContain('const canRespond = !isAdmin && isAvailable && !signRefusal(offer, civilToday(), formatDate(offer.expiryDate));');
    // The decline form shows on the same condition as the sign form.
    expect(page).toContain('{canRespond && (\n          <details class="op-panel op-decline">');
  });

  it('counts the expiry in civil days, as the clock does, not as midnight UTC against the server clock', () => {
    expect(page).toContain('const pageClock = offerClock(offer, civilToday());');
    expect(page).not.toContain('const diff = exp.getTime() - Date.now();');
    expect(page).toContain("daysLeft === 0 ? 'at the end of today'");
  });
});

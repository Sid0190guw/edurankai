// What the HR desk refuses on letters, warnings and HR documents (the owner, 2026-12-30), with no database.
import { describe, expect, it } from 'vitest';
import {
  DESK_LETTER_TYPE_KEYS, DESK_LETTER_KINDS, TO_VIEWER, addressedToViewer, deskLetterRef, deskLetterRefusal, deskPersonRefusal,
  isOwnPerson, othersOnly, type DeskPerson,
} from '@/lib/hr/letters-desk-rule';
import { LETTER_TYPES } from '@/lib/hr/letter-mail';

const VIEWER = { userId: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'desk.person@example.org', employeeId: 'eeeeeeee-0000-4000-8000-000000000001' };
const someone = (o: Partial<DeskPerson> = {}): DeskPerson => ({
  id: 'eeeeeeee-0000-4000-8000-000000000002', userId: 'bbbbbbbb-0000-4000-8000-000000000002', emails: ['someone@example.org'], ...o,
});

describe('the letters the desk sends', () => {
  it('are the three recommendation letters, each a real letter type, and nothing else', () => {
    expect([...DESK_LETTER_TYPE_KEYS]).toEqual(['recommendation:recommendation', 'recommendation:twmic', 'recommendation:completion']);
    for (const k of DESK_LETTER_TYPE_KEYS) expect(LETTER_TYPES[k]?.family, k).toBe('recommendation');
    expect(DESK_LETTER_KINDS.map((k) => k.key)).toEqual([...DESK_LETTER_TYPE_KEYS]);
    expect(DESK_LETTER_KINDS.map((k) => k.value)).toEqual(['recommendation', 'twmic', 'completion']);
  });
  it('never the offer letter, an offboarding document, a promotion letter or a certificate', () => {
    for (const k of Object.keys(LETTER_TYPES).filter((k) => !k.startsWith('recommendation:'))) {
      expect(deskLetterRefusal({ typeKey: k, person: someone(), recipientEmail: 'someone@example.org', viewer: VIEWER }), k).toMatch(/not one of them/);
    }
    expect(deskLetterRefusal({ typeKey: '', person: someone(), recipientEmail: 'someone@example.org', viewer: VIEWER })).toMatch(/not one of them/);
    expect(deskLetterRefusal({ typeKey: undefined, person: someone(), recipientEmail: 'someone@example.org', viewer: VIEWER })).toMatch(/not one of them/);
  });
});

describe('whose record it is', () => {
  it('is the viewer\'s by their own record, their account, or any address on it, in any case', () => {
    expect(isOwnPerson(someone({ id: VIEWER.employeeId.toUpperCase() }), VIEWER)).toBe(true);
    expect(isOwnPerson(someone({ userId: ' ' + VIEWER.userId.toUpperCase() + ' ' }), VIEWER)).toBe(true);
    expect(isOwnPerson(someone({ emails: ['work@example.org', 'Desk.Person@Example.org'] }), VIEWER)).toBe(true);
  });
  it('is somebody else\'s when nothing ties it to the viewer', () => {
    expect(isOwnPerson(someone(), VIEWER)).toBe(false);
    expect(isOwnPerson(someone({ userId: null, emails: [] }), VIEWER)).toBe(false);
    expect(isOwnPerson(someone({ emails: [null, undefined, ''] }), VIEWER)).toBe(false);
    // A viewer with no record of their own: only the account and the address tie a record to them.
    expect(isOwnPerson(someone({ id: '' }), { ...VIEWER, employeeId: null })).toBe(false);
  });
  it('counts as the viewer\'s when the viewer cannot be told', () => {
    expect(isOwnPerson(someone(), {})).toBe(true);
    expect(isOwnPerson(someone(), null)).toBe(true);
    expect(isOwnPerson(someone(), { employeeId: 'x' })).toBe(true);
  });
  it('the register offered on the desk leaves the viewer out, and keeps everybody else in order', () => {
    const a = someone({ id: 'a', userId: 'ua', emails: ['a@example.org'] });
    const mine = someone({ id: 'm', userId: VIEWER.userId, emails: [] });
    const b = someone({ id: 'b', userId: 'ub', emails: ['b@example.org'] });
    const alsoMine = someone({ id: 'n', userId: 'un', emails: ['DESK.PERSON@example.org'] });
    expect(othersOnly([a, mine, b, alsoMine], VIEWER).map((p) => p.id)).toEqual(['a', 'b']);
    expect(othersOnly([a, b], null)).toEqual([]);
  });
});

describe('who a letter may be about', () => {
  it('somebody on the register who is not the viewer', () => {
    expect(deskPersonRefusal(someone(), VIEWER)).toBeNull();
  });
  it('never nobody', () => {
    expect(deskPersonRefusal(null, VIEWER)).toMatch(/Choose the person from the register/);
    expect(deskPersonRefusal(someone({ id: '  ' }), VIEWER)).toMatch(/Choose the person from the register/);
  });
  it('never the viewer', () => {
    expect(deskPersonRefusal(someone({ userId: VIEWER.userId }), VIEWER)).toMatch(/your own record/);
    expect(deskPersonRefusal(someone(), {})).toMatch(/your own record/);
  });
});

describe('sending a letter from the desk', () => {
  const ok = { typeKey: 'recommendation:twmic', person: someone(), recipientEmail: 'someone@example.org', viewer: VIEWER };
  it('sends one of the three, about somebody else, to an address that is not the viewer\'s', () => {
    expect(deskLetterRefusal(ok)).toBeNull();
    expect(deskLetterRefusal({ ...ok, recipientEmail: 'their.new.employer@example.org' })).toBeNull();
  });
  it('refuses the viewer\'s own record before the address', () => {
    expect(deskLetterRefusal({ ...ok, person: someone({ emails: [VIEWER.email] }), recipientEmail: VIEWER.email })).toMatch(/your own record/);
  });
  it('refuses the viewer\'s own address, in any case', () => {
    expect(deskLetterRefusal({ ...ok, recipientEmail: ' DESK.Person@example.org ' })).toBe(TO_VIEWER);
    expect(addressedToViewer('desk.person@example.org', VIEWER)).toBe(true);
    expect(addressedToViewer('someone@example.org', VIEWER)).toBe(false);
    expect(addressedToViewer('', VIEWER)).toBe(false);
    expect(addressedToViewer('', { email: '' })).toBe(false);
  });
});

describe('a desk letter\'s reference', () => {
  it('is LTR, the year and six unambiguous characters from the bytes it is given', () => {
    const ref = deskLetterRef('2026-12-30', new Uint8Array([0, 1, 2, 3, 31, 32]));
    expect(ref).toBe('LTR-2026-ABCD9A');
    expect(deskLetterRef('not a date', new Uint8Array(6))).toBe('LTR-0000-AAAAAA');
    expect(deskLetterRef('2027-01-01', crypto.getRandomValues(new Uint8Array(6)))).toMatch(/^LTR-2027-[A-HJ-NP-Z2-9]{6}$/);
  });
});

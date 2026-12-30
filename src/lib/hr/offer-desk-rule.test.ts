// The HR desk's own refusals on offer letters (owner's decision of 2026-12-26), on their own.
import { describe, it, expect } from 'vitest';
import {
  DESK_EXTEND_ACTIONS, DESK_EXTEND_STAGE, DESK_OFFER_ACTIONS, DESK_OFFER_STAGE, deskCaseRefusal, deskLetterAddress, deskPostRefusal,
  isExtendStage, isOfferStage, isOwnOffer,
} from '@/lib/hr/offer-desk-rule';

const ME = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'desk.person@example.org' };
const app = (o: any = {}) => ({
  status: 'offer', applicantUserId: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'candidate@example.org', ...o,
});
const letter = (o: any = {}) => ({ status: 'sent', createdUserId: 'bbbbbbbb-0000-4000-8000-000000000002', candidateEmail: 'candidate@example.org', ...o });
const form = (o: Record<string, string>) => (k: string) => (k in o ? o[k] : null);

describe('the offer stage', () => {
  it('is applications.status = offer, read case-blind, and nothing else', () => {
    expect(DESK_OFFER_STAGE).toBe('offer');
    expect(isOfferStage(app())).toBe(true);
    expect(isOfferStage(app({ status: ' OFFER ' }))).toBe(true);
    for (const s of ['submitted', 'reviewing', 'task_sent', 'interview', 'hired', 'rejected', 'withdrawn', '', null]) {
      expect(isOfferStage(app({ status: s })), String(s)).toBe(false);
    }
    expect(isOfferStage(null)).toBe(false);
  });
  it('the stage the offer is extended from is applications.status = interview, read case-blind, and nothing else', () => {
    expect(DESK_EXTEND_STAGE).toBe('interview');
    expect(isExtendStage(app({ status: 'interview' }))).toBe(true);
    expect(isExtendStage(app({ status: ' Interview ' }))).toBe(true);
    for (const s of ['submitted', 'reviewing', 'task_sent', 'offer', 'hired', 'rejected', 'withdrawn', '', null]) {
      expect(isExtendStage(app({ status: s })), String(s)).toBe(false);
    }
    expect(isExtendStage(null)).toBe(false);
  });
});

describe('whose offer it is', () => {
  it('is the viewer\'s by the account on the application or on the letter', () => {
    expect(isOwnOffer({ app: app({ applicantUserId: ME.id }), actor: ME })).toBe(true);
    expect(isOwnOffer({ app: app(), offer: letter({ createdUserId: ME.id.toUpperCase() }), actor: ME })).toBe(true);
  });
  it('is the viewer\'s by their sign-in address on either, whatever the case', () => {
    expect(isOwnOffer({ app: app({ email: ' Desk.Person@Example.org ' }), actor: ME })).toBe(true);
    expect(isOwnOffer({ app: app(), offer: letter({ candidateEmail: 'DESK.PERSON@example.org' }), actor: ME })).toBe(true);
  });
  it('is somebody else\'s when nothing ties it to the viewer', () => {
    expect(isOwnOffer({ app: app(), offer: letter(), actor: ME })).toBe(false);
    expect(isOwnOffer({ app: app(), offer: null, actor: ME })).toBe(false);
  });
  it('counts as the viewer\'s when the viewer cannot be told', () => {
    expect(isOwnOffer({ app: app(), offer: letter(), actor: {} })).toBe(true);
    expect(isOwnOffer({ app: app(), offer: letter(), actor: null })).toBe(true);
  });
});

describe('opening a candidate on the desk', () => {
  it('opens somebody else\'s application at the offer stage', () => {
    expect(deskCaseRefusal({ app: app(), offer: letter(), actor: ME })).toBeNull();
    expect(deskCaseRefusal({ app: app(), offer: null, actor: ME })).toBeNull();
  });
  it('refuses a missing application', () => {
    expect(deskCaseRefusal({ app: null, offer: null, actor: ME })?.title).toBe('No such candidate');
  });
  it('refuses the viewer\'s own, at any stage', () => {
    expect(deskCaseRefusal({ app: app({ applicantUserId: ME.id }), offer: null, actor: ME })?.title).toBe('This is your own application');
    expect(deskCaseRefusal({ app: app({ applicantUserId: ME.id, status: 'interview' }), offer: null, actor: ME })?.title).toBe('This is your own application');
  });
  it('opens somebody else\'s application at the interview stage, to extend the offer', () => {
    expect(deskCaseRefusal({ app: app({ status: 'interview' }), offer: null, actor: ME })).toBeNull();
  });
  it('refuses every stage but the interview and offer stages, including a candidate who has been hired', () => {
    for (const s of ['submitted', 'reviewing', 'task_sent', 'hired', 'rejected', 'withdrawn', '']) {
      expect(deskCaseRefusal({ app: app({ status: s }), offer: null, actor: ME })?.title, s).toBe('Not at the interview or offer stage');
    }
  });
});

describe('what the desk takes on a POST', () => {
  it('at the offer stage takes writing, emailing and withdrawing a letter, and never a second extension', () => {
    expect([...DESK_OFFER_ACTIONS].sort()).toEqual(['email_offer', 'generate', 'waitlist_add', 'waitlist_leave', 'withdraw']);
    expect(deskPostRefusal({ action: 'extend_offer', get: form({ ack: '1' }), app: app(), offer: null })).toMatch(/already extended/);
    expect(deskPostRefusal({ action: '', get: form({}), app: app(), offer: null })).toMatch(/does not take that action/);
    expect(deskPostRefusal({ action: 'withdraw', get: form({}), app: app(), offer: letter() })).toBeNull();
  });

  it('at the interview stage takes extending the offer, confirmed, and nothing else', () => {
    expect([...DESK_EXTEND_ACTIONS]).toEqual(['extend_offer']);
    const interview = app({ status: 'interview' });
    expect(deskPostRefusal({ action: 'extend_offer', get: form({ ack: '1' }), app: interview, offer: null })).toBeNull();
    expect(deskPostRefusal({ action: 'extend_offer', get: form({}), app: interview, offer: null })).toMatch(/Tick the box/);
    expect(deskPostRefusal({ action: 'extend_offer', get: form({ ack: '' }), app: interview, offer: null })).toMatch(/Tick the box/);
    for (const action of ['generate', 'email_offer', 'withdraw', 'waitlist_add', 'waitlist_leave', '']) {
      expect(deskPostRefusal({ action, get: form({ ack: '1', candidateEmail: 'candidate@example.org' }), app: interview, offer: letter() }), action)
        .toMatch(/at the interview stage/);
    }
  });

  it('says so when there is no letter to withdraw, instead of answering with nothing', () => {
    expect(deskPostRefusal({ action: 'withdraw', get: form({}), app: app(), offer: null })).toMatch(/no offer letter on this application to withdraw/);
  });

  it('writes a letter only to the candidate\'s own address', () => {
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: 'candidate@example.org' }), app: app(), offer: null })).toBeNull();
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: ' Candidate@Example.org ' }), app: app(), offer: null })).toBeNull();
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: ME.email }), app: app(), offer: null })).toMatch(/only to the candidate's own address/);
    expect(deskPostRefusal({ action: 'generate', get: form({}), app: app(), offer: null })).toMatch(/only to the candidate's own address/);
  });

  it('once a letter exists, its address is the one that counts', () => {
    const corrected = letter({ candidateEmail: 'corrected@example.org' });
    expect(deskLetterAddress(app(), corrected)).toBe('corrected@example.org');
    expect(deskLetterAddress(app(), null)).toBe('candidate@example.org');
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: 'corrected@example.org' }), app: app(), offer: corrected })).toBeNull();
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: 'candidate@example.org' }), app: app(), offer: corrected })).toMatch(/own address/);
  });

  it('refuses to write a letter for an application with no address', () => {
    expect(deskPostRefusal({ action: 'generate', get: form({ candidateEmail: '' }), app: app({ email: '' }), offer: null })).toMatch(/no email address/);
  });

  it('emails a sent letter only to the address on it; an empty box means that address', () => {
    expect(deskPostRefusal({ action: 'email_offer', get: form({ recipientEmail: 'candidate@example.org' }), app: app(), offer: letter() })).toBeNull();
    expect(deskPostRefusal({ action: 'email_offer', get: form({ recipientEmail: '' }), app: app(), offer: letter() })).toBeNull();
    expect(deskPostRefusal({ action: 'email_offer', get: form({ recipientEmail: 'someone.else@example.org' }), app: app(), offer: letter() })).toMatch(/only to the address on the letter/);
  });
});

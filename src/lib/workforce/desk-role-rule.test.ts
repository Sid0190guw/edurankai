// When the HR desk role is given and taken back, decided with no database.
import { describe, expect, it } from 'vitest';
import {
  DESK_GRANT_OUTCOMES, decideDeskGrant, deskGrantSentence, isDeskGrantOutcome, recheckSentence, recheckVerdict,
  recordIsOpen, type DeskGrantFacts,
} from './desk-role-rule';

const PERSON = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const HR_ADMIN = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4';

/** A People & Talent hire who qualifies; each test changes one fact. */
const qualifies = (over: Partial<DeskGrantFacts> = {}): DeskGrantFacts => ({
  recordOpen: true,
  inHrDepartment: true,
  isIntern: false,
  accountId: PERSON,
  accountRole: 'applicant',
  accountActive: true,
  grantRecord: 'none',
  actorId: HR_ADMIN,
  ...over,
});

describe('decideDeskGrant', () => {
  it('gives the role to an open, non-intern People & Talent record whose account holds applicant', () => {
    expect(decideDeskGrant(qualifies())).toBe('grant');
  });

  it('says nothing about records outside People & Talent, or closed ones', () => {
    expect(decideDeskGrant(qualifies({ inHrDepartment: false }))).toBe('not-hr');
    expect(decideDeskGrant(qualifies({ recordOpen: false }))).toBe('closed');
    expect(deskGrantSentence('not-hr')).toBe('');
    expect(deskGrantSentence('closed')).toBe('');
  });

  it('never gives it to an internship', () => {
    expect(decideDeskGrant(qualifies({ isIntern: true }))).toBe('intern');
  });

  it('leaves every role other than applicant exactly as it is', () => {
    for (const role of ['hr', 'super_admin', 'editor', 'recruiter', 'department_head', 'partner', 'teacher']) {
      expect(decideDeskGrant(qualifies({ accountRole: role }))).toBe('other-role');
    }
    expect(decideDeskGrant(qualifies({ accountRole: 'hr_staff' }))).toBe('already');
    expect(decideDeskGrant(qualifies({ accountRole: 'APPLICANT' }))).toBe('grant');
  });

  it('is never given by the person it is for', () => {
    expect(decideDeskGrant(qualifies({ actorId: PERSON.toUpperCase() }))).toBe('self');
  });

  it('does not undo a person who took the role back by hand', () => {
    expect(decideDeskGrant(qualifies({ grantRecord: 'open' }))).toBe('taken-back');
    // A desk the HR lead took back on /portal/hr/access is a person's decision too: onboarding
    // completing again does not give it back.
    expect(decideDeskGrant(qualifies({ grantRecord: 'taken-back-on-desk' }))).toBe('taken-back');
    // And once a grant the owner moved by hand has ended, the register's mark keeps that decision.
    expect(decideDeskGrant(qualifies({ grantRecord: 'taken-back-by-hand' }))).toBe('taken-back');
  });

  it('needs a linked, switched-on account', () => {
    expect(decideDeskGrant(qualifies({ accountId: null }))).toBe('no-account');
    expect(decideDeskGrant(qualifies({ accountActive: false }))).toBe('inactive-account');
  });

  it('changes nothing on any read that did not answer', () => {
    expect(decideDeskGrant(qualifies({ recordOpen: null }))).toBe('unknown');
    expect(decideDeskGrant(qualifies({ inHrDepartment: null }))).toBe('unknown');
    expect(decideDeskGrant(qualifies({ isIntern: null }))).toBe('unknown');
    expect(decideDeskGrant(qualifies({ accountRole: null }))).toBe('unknown');
    expect(decideDeskGrant(qualifies({ accountActive: null }))).toBe('unknown');
    expect(decideDeskGrant(qualifies({ grantRecord: 'unreadable' }))).toBe('unknown');
  });

  it('says the database is not set up when the register does not exist', () => {
    expect(decideDeskGrant(qualifies({ grantRecord: 'not-installed' }))).toBe('not-installed');
  });

  it('answers a closed or non-HR record before asking about the account, so most records stay silent', () => {
    expect(decideDeskGrant(qualifies({ inHrDepartment: false, accountRole: null, grantRecord: 'unreadable' }))).toBe('not-hr');
    expect(decideDeskGrant(qualifies({ recordOpen: false, isIntern: null }))).toBe('closed');
  });
});

describe('recordIsOpen', () => {
  it('follows the workspace rule: is_active must be true, and inactive closes it', () => {
    expect(recordIsOpen(true, 'active')).toBe(true);
    expect(recordIsOpen(true, null)).toBe(true);
    expect(recordIsOpen(true, 'probation')).toBe(true);
    expect(recordIsOpen(true, 'Inactive')).toBe(false);
    expect(recordIsOpen(false, 'active')).toBe(false);
    expect(recordIsOpen(null, 'active')).toBe(false);
  });
});

describe('deskGrantSentence', () => {
  it('has a sentence for every outcome a person needs to hear, and none for an unknown word', () => {
    for (const o of DESK_GRANT_OUTCOMES) {
      if (o === 'closed' || o === 'not-hr') continue;
      expect(deskGrantSentence(o).length).toBeGreaterThan(10);
    }
    expect(deskGrantSentence('granted-everything')).toBe('');
    expect(deskGrantSentence(undefined)).toBe('');
    expect(isDeskGrantOutcome('granted')).toBe(true);
    expect(isDeskGrantOutcome('<script>')).toBe(false);
  });

  it('names the desk on a grant and says when it is taken back', () => {
    const s = deskGrantSentence('granted');
    expect(s).toContain('/portal/hr');
    expect(s).toContain('taken back automatically');
  });

  it('names the role it left alone, and the reason a write failed', () => {
    expect(deskGrantSentence('other-role', { role: 'hr' })).toContain('(hr)');
    expect(deskGrantSentence('failed', { error: 'deadlock detected' })).toContain('deadlock detected');
  });

  it('uses no arrows, no emoji and no angle brackets', () => {
    for (const o of DESK_GRANT_OUTCOMES) {
      expect(deskGrantSentence(o, { role: 'hr', error: 'x' })).not.toMatch(/[<>\u2190-\u21ff\u{1F300}-\u{1FAFF}]/u);
    }
  });
});

describe('recheckVerdict', () => {
  const open = { recordFound: true, recordOpen: true, inHrDepartment: true, isIntern: false };

  it('keeps a grant whose record still qualifies', () => {
    expect(recheckVerdict(open)).toBe('keeps');
  });

  it('ends it when the record is gone, closed, out of People & Talent or an internship', () => {
    expect(recheckVerdict({ ...open, recordFound: false })).toBe('record-removed');
    expect(recheckVerdict({ ...open, recordOpen: false })).toBe('record-closed');
    expect(recheckVerdict({ ...open, inHrDepartment: false })).toBe('left-hr');
    // A lead's grant is kept in its own two departments, and says so when it leaves them.
    expect(recheckVerdict({ ...open, inHrDepartment: false, source: 'lead' })).toBe('left-scope');
    expect(recheckVerdict({ ...open, inHrDepartment: false, source: 'onboarding' })).toBe('left-hr');
    expect(recheckVerdict({ ...open, source: 'lead' })).toBe('keeps');
    expect(recheckVerdict({ ...open, isIntern: true })).toBe('internship');
  });

  it('never ends one on a read that did not answer', () => {
    expect(recheckVerdict({ ...open, recordFound: null })).toBe('unknown');
    expect(recheckVerdict({ ...open, recordOpen: null })).toBe('unknown');
    expect(recheckVerdict({ ...open, inHrDepartment: null })).toBe('unknown');
    expect(recheckVerdict({ ...open, isIntern: null })).toBe('unknown');
  });
});

describe('recheckSentence', () => {
  it('is silent when the record had no grant', () => {
    expect(recheckSentence({ hadGrant: false, returned: 0, ended: 0, error: null })).toBe('');
    expect(recheckSentence(null)).toBe('');
  });

  it('says when the role went back, when it was left, and when the check failed', () => {
    expect(recheckSentence({ hadGrant: true, returned: 1, ended: 1, error: null })).toContain('back on the applicant role');
    expect(recheckSentence({ hadGrant: true, returned: 0, ended: 1, error: null })).toContain('left as it is');
    expect(recheckSentence({ hadGrant: true, returned: 0, ended: 0, error: 'timeout' })).toContain('daily check will try again');
  });
});

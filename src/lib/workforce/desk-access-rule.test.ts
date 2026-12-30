// Who the HR lead may give the HR desk to and take it back from, decided with no database.
import { describe, expect, it } from 'vitest';
import {
  LEAD_ROLE, ACCESS_SURFACE, LEAD_GRANT_DEPARTMENTS, REASON_MIN, REASON_MAX, cleanReason, inLeadGrantScope,
  decideLeadGrant, leadGrantSentence, decideLeadTakeBack, leadTakeBackSentence, holderSourceLabel, internshipOpensDesk,
  type LeadGrantFacts, type LeadGrantDecision, type LeadTakeBackDecision,
} from './desk-access-rule';
import { DESK_ROLE, PERSON_ROLE } from './desk-role-rule';
import { PERMS_BY_ROLE, ROLE_LABELS } from '@/lib/auth/permissions';
import { rolesHolding } from '@/lib/auth/capability';
import { BUILTIN_PERMISSIONS } from '@/lib/auth/registry';

const LEAD = '7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918';
const PERSON = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

/** An open People & Talent record, not an internship, whose switched-on account holds applicant. */
const qualifying = (over: Partial<LeadGrantFacts> = {}): LeadGrantFacts => ({
  actorUserId: LEAD,
  recordFound: true,
  recordOpen: true,
  departmentId: 'people',
  isIntern: false,
  accountId: PERSON,
  accountExists: true,
  accountRole: 'applicant',
  accountActive: true,
  grantRecord: 'none',
  ...over,
});

describe('what the power is', () => {
  it('gives only the HR desk role, from the applicant role, and never the role that holds the power', () => {
    expect(DESK_ROLE).toBe('hr_staff');
    expect(PERSON_ROLE).toBe('applicant');
    expect(LEAD_ROLE).toBe('hr_lead');
    expect(LEAD_ROLE).not.toBe(DESK_ROLE);
    expect(ACCESS_SURFACE).toBe('/portal/hr/access');
  });

  it('reaches two departments, by the ids the role catalogue gives them', () => {
    expect([...LEAD_GRANT_DEPARTMENTS]).toEqual(['people', 'executive-office']);
    expect(inLeadGrantScope('people')).toBe(true);
    expect(inLeadGrantScope(' Executive-Office ')).toBe(true);
    for (const d of ['engineering', 'operations', 'administration', '', null, undefined, '7d1f0c1e-1111-4222-8333-944455556666']) {
      expect(inLeadGrantScope(d), String(d)).toBe(false);
    }
  });

  it('is held by the HR lead and the founder only, and the HR lead holds the whole HR desk with it', () => {
    expect(rolesHolding('hr_desk.grant').sort()).toEqual(['hr_lead', 'super_admin']);
    expect([...PERMS_BY_ROLE.hr_lead].sort()).toEqual([...PERMS_BY_ROLE.hr_staff, 'hr_desk.grant'].sort());
  });

  it('opens no console, and no other way to change a role', () => {
    for (const key of ['admin.access', 'users.edit', 'access.manage'] as const) {
      expect(PERMS_BY_ROLE.hr_lead as string[]).not.toContain(key);
    }
    expect(ROLE_LABELS.hr_lead).toMatch(/no admin console/);
  });

  it('is described in the registry as a sensitive grant', () => {
    expect(BUILTIN_PERMISSIONS['hr_desk.grant'].sensitive).toBe(true);
    expect(BUILTIN_PERMISSIONS['hr_desk.grant'].group).toBe('Access');
  });
});

describe('the HR lead on an internship record (the owner, 2026-12-30)', () => {
  it('opens the desk for the HR lead role only, read case-blind', () => {
    expect(internshipOpensDesk('hr_lead')).toBe(true);
    expect(internshipOpensDesk(' HR_LEAD ')).toBe(true);
    for (const r of ['hr_staff', 'hr', 'super_admin', 'editor', 'applicant', 'ops_coordinator', 'hr_lead_x', '', null, undefined]) {
      expect(internshipOpensDesk(r), String(r)).toBe(false);
    }
  });

  it('is a role nothing in the code gives: the lead\'s own power gives only the desk role, never to an internship', () => {
    expect(LEAD_ROLE).toBe('hr_lead');
    expect(DESK_ROLE).not.toBe(LEAD_ROLE);
    expect(decideLeadGrant(qualifying({ isIntern: true }))).not.toBe('grant');
  });
});

describe('cleanReason', () => {
  it('needs a reason long enough to say why, and keeps no more than the limit', () => {
    expect(cleanReason('')).toBe('');
    expect(cleanReason(null)).toBe('');
    expect(cleanReason('x'.repeat(REASON_MIN - 1))).toBe('');
    expect(cleanReason('  Joined the   people\n team as recruiter ')).toBe('Joined the people team as recruiter');
    expect(cleanReason('y'.repeat(REASON_MAX + 50))).toHaveLength(REASON_MAX);
  });
});

describe('decideLeadGrant', () => {
  it('gives the desk to a qualifying record in either department', () => {
    expect(decideLeadGrant(qualifying())).toBe('grant');
    expect(decideLeadGrant(qualifying({ departmentId: 'executive-office' }))).toBe('grant');
  });

  it('gives it again after a lead took it back, but not after the owner moved it by hand', () => {
    expect(decideLeadGrant(qualifying({ grantRecord: 'taken-back-on-desk' }))).toBe('grant');
    expect(decideLeadGrant(qualifying({ grantRecord: 'open' }))).toBe('taken-back');
    // The owner's decision outlives the grant row: once it has closed, the register's mark says so.
    expect(decideLeadGrant(qualifying({ grantRecord: 'taken-back-by-hand' }))).toBe('taken-back');
  });

  it('refuses every record that does not qualify, with the first reason that applies', () => {
    const cases: [Partial<LeadGrantFacts>, LeadGrantDecision][] = [
      [{ recordFound: false }, 'no-record'],
      [{ recordOpen: false }, 'closed'],
      [{ departmentId: 'engineering' }, 'out-of-scope'],
      [{ departmentId: null }, 'out-of-scope'],
      [{ isIntern: true }, 'intern'],
      [{ accountId: null }, 'no-account'],
      [{ accountExists: false }, 'no-account'],
      [{ actorUserId: PERSON }, 'self'],
      [{ actorUserId: PERSON.toUpperCase() }, 'self'],
      [{ accountRole: 'hr_staff' }, 'already'],
      [{ accountRole: 'hr_lead' }, 'already'],
      [{ accountRole: 'hr' }, 'other-role'],
      [{ accountRole: 'super_admin' }, 'other-role'],
      [{ accountRole: 'editor' }, 'other-role'],
      [{ accountActive: false }, 'inactive-account'],
      [{ grantRecord: 'not-installed' }, 'not-installed'],
      // A closed record is closed before it is out of scope or an internship.
      [{ recordOpen: false, departmentId: 'engineering', isIntern: true }, 'closed'],
      // An internship in the executive office is still an internship.
      [{ departmentId: 'executive-office', isIntern: true }, 'intern'],
    ];
    for (const [over, want] of cases) expect(decideLeadGrant(qualifying(over)), JSON.stringify(over)).toBe(want);
  });

  it('never gives on a read that did not answer', () => {
    for (const over of [
      { recordFound: null }, { recordOpen: null }, { isIntern: null }, { accountExists: null },
      { accountRole: null }, { accountActive: null }, { grantRecord: 'unreadable' as const },
    ] as Partial<LeadGrantFacts>[]) {
      expect(decideLeadGrant(qualifying(over)), JSON.stringify(over)).toBe('unknown');
    }
  });

  it('says every refusal in a sentence that names nothing private', () => {
    const all: LeadGrantDecision[] = ['unknown', 'no-record', 'closed', 'out-of-scope', 'intern', 'no-account', 'self', 'already', 'other-role', 'inactive-account', 'taken-back', 'not-installed'];
    for (const d of all) {
      const s = leadGrantSentence(d, { name: 'A. Person', role: 'hr' });
      expect(s, d).not.toBe('');
      expect(s).not.toMatch(/@/);
    }
    expect(leadGrantSentence('grant')).toBe('');
    expect(leadGrantSentence('anything typed into an address bar')).toBe('');
    expect(leadGrantSentence('intern', { name: 'A. Person' })).toMatch(/promotions register/);
  });
});

describe('decideLeadTakeBack', () => {
  const base = { actorUserId: LEAD, installed: true, grantFound: true, grantUserId: PERSON, accountRole: 'hr_staff' };

  it('takes back a desk the register gave while the account still holds exactly the HR staff role', () => {
    expect(decideLeadTakeBack(base)).toBe('take-back');
  });

  it('refuses what the register did not give, the reader\'s own, and any account the owner has moved since', () => {
    const cases: [Record<string, unknown>, LeadTakeBackDecision][] = [
      [{ installed: false }, 'not-installed'],
      [{ grantFound: null }, 'unknown'],
      [{ grantFound: false }, 'no-grant'],
      [{ grantUserId: LEAD }, 'self'],
      [{ accountRole: null }, 'unknown'],
      [{ accountRole: 'hr_lead' }, 'other-role'],
      [{ accountRole: 'super_admin' }, 'other-role'],
      [{ accountRole: 'applicant' }, 'other-role'],
    ];
    for (const [over, want] of cases) expect(decideLeadTakeBack({ ...base, ...over } as any), JSON.stringify(over)).toBe(want);
  });

  it('says every refusal', () => {
    for (const d of ['unknown', 'not-installed', 'no-grant', 'self', 'other-role'] as LeadTakeBackDecision[]) {
      expect(leadTakeBackSentence(d, { name: 'A. Person', role: 'hr_lead' }), d).not.toBe('');
    }
    expect(leadTakeBackSentence('take-back')).toBe('');
  });
});

describe('holderSourceLabel', () => {
  it('names all three ways somebody comes to hold the desk', () => {
    expect(holderSourceLabel('onboarding')).toMatch(/onboarding/);
    expect(holderSourceLabel('lead')).toMatch(/lead/);
    expect(holderSourceLabel('by-hand')).toMatch(/owner/);
  });
});

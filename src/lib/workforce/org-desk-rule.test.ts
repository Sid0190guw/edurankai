// What an Operations coordinator may record about who leads whom, decided with no database.
import { describe, expect, it } from 'vitest';
import {
  ORG_ROLE, ORG_SURFACE, ORG_NOTE_PREFIX, decideHeadChange, headChangeSentence, decideLineChange, lineChangeSentence,
  type OrgPerson, type HeadChangeFacts, type HeadChangeDecision, type LineChangeFacts, type LineChangeDecision,
} from './org-desk-rule';
import { PERMS_BY_ROLE, ROLE_LABELS } from '@/lib/auth/permissions';
import { rolesHolding } from '@/lib/auth/capability';
import { BUILTIN_PERMISSIONS } from '@/lib/auth/registry';

const COORD = '8a7b6c5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d';
const HEAD = '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b';
const OLD_HEAD = '5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c';
const SUBJ_EMP = '6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d';
const SUBJ_USER = '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
const MGR_EMP = '8c9d0e1f-2a3b-4c4d-9e5f-6a7b8c9d0e1f';
const MGR_USER = '9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a';
const REASON = 'Leads the support rota from January';

/** An open, non-intern record with a switched-on sign-in that does not open the console. */
const person = (userId: string, over: Partial<OrgPerson> = {}): OrgPerson => ({
  found: true, open: true, isIntern: false, userId, accountActive: true, console: false, name: 'A. Person', ...over,
});

const headFacts = (over: Partial<HeadChangeFacts> = {}): HeadChangeFacts => ({
  actorUserId: COORD,
  reason: REASON,
  departmentKnown: true,
  currentHeadRead: true,
  currentHeadEmployeeId: null,
  currentHead: null,
  newHeadEmployeeId: HEAD,
  newHead: person('1f2a3b4c-5d6e-4f7a-8b9c-0d1e2f3a4b5c'),
  ...over,
});

const lineFacts = (over: Partial<LineChangeFacts> = {}): LineChangeFacts => ({
  actorUserId: COORD,
  reason: REASON,
  subjectEmployeeId: SUBJ_EMP,
  subject: person(SUBJ_USER, { name: 'The Subject' }),
  currentManagerRead: true,
  currentManagerEmployeeId: null,
  currentManagerUserId: null,
  currentManagerConsole: null,
  newManagerEmployeeId: MGR_EMP,
  newManager: person(MGR_USER, { name: 'The Manager' }),
  loops: false,
  ...over,
});

describe('what the power is', () => {
  it('is held by the Operations coordinator and the founder only, and the coordinator holds nothing else', () => {
    expect(ORG_ROLE).toBe('ops_coordinator');
    expect(rolesHolding('org.assign').sort()).toEqual(['ops_coordinator', 'super_admin']);
    expect([...PERMS_BY_ROLE.ops_coordinator]).toEqual(['org.assign']);
    for (const key of ['admin.access', 'employee.manage', 'users.edit', 'access.manage', 'hr_desk.grant'] as const) {
      expect(PERMS_BY_ROLE.ops_coordinator as string[]).not.toContain(key);
    }
    expect(ROLE_LABELS.ops_coordinator).toMatch(/no admin console/);
  });

  it('is described in the registry as a sensitive grant, and names its page on every edge', () => {
    expect(BUILTIN_PERMISSIONS['org.assign'].sensitive).toBe(true);
    expect(ORG_SURFACE).toBe('/portal/organization/assign');
    expect(ORG_NOTE_PREFIX).toBe('Operations desk (/portal/organization/assign): ');
  });
});

describe('decideHeadChange', () => {
  it('records a head, replaces one, and clears one', () => {
    expect(decideHeadChange(headFacts())).toBe('set');
    expect(decideHeadChange(headFacts({ currentHeadEmployeeId: OLD_HEAD, currentHead: person('2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d') }))).toBe('set');
    expect(decideHeadChange(headFacts({
      currentHeadEmployeeId: OLD_HEAD, currentHead: person('2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d'),
      newHeadEmployeeId: null, newHead: null,
    }))).toBe('clear');
  });

  it('refuses every change it must, with the first reason that applies', () => {
    const cases: [Partial<HeadChangeFacts>, HeadChangeDecision][] = [
      [{ reason: '' }, 'no-reason'],
      [{ departmentKnown: false }, 'no-department'],
      [{ newHeadEmployeeId: null, newHead: null }, 'nothing-to-clear'],
      [{ currentHeadEmployeeId: HEAD, currentHead: person('1f2a3b4c-5d6e-4f7a-8b9c-0d1e2f3a4b5c') }, 'same'],
      // The head being replaced: never the coordinator, never a console account.
      [{ currentHeadEmployeeId: OLD_HEAD, currentHead: person(COORD) }, 'current-self'],
      [{ currentHeadEmployeeId: OLD_HEAD, currentHead: person('2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', { console: true }) }, 'current-console'],
      // The new head.
      [{ newHead: person('x', { found: false }) }, 'new-not-found'],
      [{ newHead: person(COORD) }, 'new-self'],
      [{ newHead: person(COORD.toUpperCase()) }, 'new-self'],
      [{ newHead: person('x', { open: false }) }, 'new-closed'],
      [{ newHead: person('x', { isIntern: true }) }, 'new-intern'],
      [{ newHead: person('', { userId: null }) }, 'new-no-sign-in'],
      [{ newHead: person('x', { accountActive: false }) }, 'new-no-sign-in'],
      [{ newHead: person('x', { console: true }) }, 'new-console'],
    ];
    for (const [over, want] of cases) expect(decideHeadChange(headFacts(over)), JSON.stringify(over)).toBe(want);
  });

  it('never changes a headship on a read that did not answer', () => {
    const cases: Partial<HeadChangeFacts>[] = [
      { departmentKnown: null },
      { currentHeadRead: false },
      { currentHeadEmployeeId: OLD_HEAD, currentHead: person('y', { found: null }) },
      { currentHeadEmployeeId: OLD_HEAD, currentHead: person('y', { console: null }) },
      { newHead: person('x', { found: null }) },
      { newHead: person('x', { open: null }) },
      { newHead: person('x', { isIntern: null }) },
      { newHead: person('x', { accountActive: null }) },
      { newHead: person('x', { console: null }) },
    ];
    for (const over of cases) expect(decideHeadChange(headFacts(over)), JSON.stringify(over)).toBe('unknown');
  });

  it('says every refusal', () => {
    const all: HeadChangeDecision[] = ['no-reason', 'unknown', 'no-department', 'same', 'nothing-to-clear', 'current-console', 'current-self', 'new-not-found', 'new-self', 'new-closed', 'new-intern', 'new-no-sign-in', 'new-console'];
    for (const d of all) expect(headChangeSentence(d, { department: 'Support', current: 'B', head: 'C' }), d).not.toBe('');
    expect(headChangeSentence('set')).toBe('');
    expect(headChangeSentence('clear')).toBe('');
    expect(headChangeSentence('anything else')).toBe('');
  });
});

describe('what the sentences give away', () => {
  it('never say who holds the admin console: a refusal on a console account reads "only the owner"', () => {
    const heads: HeadChangeDecision[] = ['no-reason', 'unknown', 'no-department', 'same', 'nothing-to-clear', 'current-console', 'current-self', 'new-not-found', 'new-self', 'new-closed', 'new-intern', 'new-no-sign-in', 'new-console'];
    const lines: LineChangeDecision[] = ['no-reason', 'unknown', 'subject-not-found', 'subject-self', 'subject-closed', 'subject-console', 'current-manager-self', 'current-manager-console', 'same', 'manager-not-found', 'manager-is-subject', 'manager-self', 'manager-closed', 'manager-intern', 'manager-no-sign-in', 'manager-console', 'loop'];
    for (const d of heads) expect(headChangeSentence(d, { department: 'D', current: 'C', head: 'H' }), d).not.toMatch(/console|admin/i);
    for (const d of lines) expect(lineChangeSentence(d, { subject: 'S', manager: 'M', current: 'C' }), d).not.toMatch(/console|admin/i);
    expect(headChangeSentence('current-console', { department: 'Support', current: 'B' })).toBe('Only the owner changes who heads Support while B holds it. Nothing was changed.');
    expect(lineChangeSentence('current-manager-console', { subject: 'S', current: 'C' })).toBe('S reports to C, and only the owner moves somebody off that line. Nothing was changed.');
  });
});

describe('decideLineChange', () => {
  it('records a line and clears one', () => {
    expect(decideLineChange(lineFacts())).toBe('set');
    expect(decideLineChange(lineFacts({ newManagerEmployeeId: null, newManager: null, loops: null }))).toBe('clear');
  });

  it('gives an internship a manager, but never makes one a manager', () => {
    expect(decideLineChange(lineFacts({ subject: person(SUBJ_USER, { isIntern: true }) }))).toBe('set');
    expect(decideLineChange(lineFacts({ newManager: person(MGR_USER, { isIntern: true }) }))).toBe('manager-intern');
  });

  it('refuses every change it must, with the first reason that applies', () => {
    const cases: [Partial<LineChangeFacts>, LineChangeDecision][] = [
      [{ reason: '' }, 'no-reason'],
      [{ subject: person(SUBJ_USER, { found: false }) }, 'subject-not-found'],
      [{ subject: person(COORD) }, 'subject-self'],
      [{ subject: person(SUBJ_USER, { open: false }) }, 'subject-closed'],
      [{ subject: person(SUBJ_USER, { console: true }) }, 'subject-console'],
      // The line being changed: never one that runs to the coordinator or to a console account, and a
      // clear is a change.
      [{ currentManagerEmployeeId: OLD_HEAD, currentManagerUserId: COORD, currentManagerConsole: false }, 'current-manager-self'],
      [{ currentManagerEmployeeId: OLD_HEAD, currentManagerUserId: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', currentManagerConsole: true }, 'current-manager-console'],
      // The older field's line, with no graph edge, counts the same.
      [{ currentManagerUserId: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', currentManagerConsole: true }, 'current-manager-console'],
      [{ currentManagerUserId: COORD, currentManagerConsole: false, newManagerEmployeeId: null, newManager: null }, 'current-manager-self'],
      [{ currentManagerUserId: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', currentManagerConsole: true, newManagerEmployeeId: null, newManager: null }, 'current-manager-console'],
      [{ newManager: person(MGR_USER, { found: false }) }, 'manager-not-found'],
      [{ newManagerEmployeeId: SUBJ_EMP }, 'manager-is-subject'],
      // The same sign-in reached through a second record.
      [{ newManager: person(SUBJ_USER) }, 'manager-is-subject'],
      [{ newManager: person(COORD) }, 'manager-self'],
      [{ newManager: person(MGR_USER, { open: false }) }, 'manager-closed'],
      [{ newManager: person(MGR_USER, { userId: null }) }, 'manager-no-sign-in'],
      [{ newManager: person(MGR_USER, { accountActive: false }) }, 'manager-no-sign-in'],
      [{ newManager: person(MGR_USER, { console: true }) }, 'manager-console'],
      [{ currentManagerEmployeeId: MGR_EMP }, 'same'],
      [{ loops: true }, 'loop'],
    ];
    for (const [over, want] of cases) expect(decideLineChange(lineFacts(over)), JSON.stringify(over)).toBe(want);
  });

  it('never changes a line on a read that did not answer, the loop check included', () => {
    const cases: Partial<LineChangeFacts>[] = [
      { subject: person(SUBJ_USER, { found: null }) },
      { subject: person(SUBJ_USER, { open: null }) },
      { subject: person(SUBJ_USER, { console: null }) },
      { currentManagerRead: false },
      { currentManagerRead: false, newManagerEmployeeId: null, newManager: null },
      { currentManagerUserId: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', currentManagerConsole: null },
      { newManager: person(MGR_USER, { found: null }) },
      { newManager: person(MGR_USER, { open: null }) },
      { newManager: person(MGR_USER, { isIntern: null }) },
      { newManager: person(MGR_USER, { accountActive: null }) },
      { newManager: person(MGR_USER, { console: null }) },
      { loops: null },
    ];
    for (const over of cases) expect(decideLineChange(lineFacts(over)), JSON.stringify(over)).toBe('unknown');
  });

  it('says every refusal, in words with no arrows', () => {
    const all: LineChangeDecision[] = ['no-reason', 'unknown', 'subject-not-found', 'subject-self', 'subject-closed', 'subject-console', 'current-manager-self', 'current-manager-console', 'same', 'manager-not-found', 'manager-is-subject', 'manager-self', 'manager-closed', 'manager-intern', 'manager-no-sign-in', 'manager-console', 'loop'];
    for (const d of all) {
      const s = lineChangeSentence(d, { subject: 'S', manager: 'M', current: 'C' });
      expect(s, d).not.toBe('');
      expect(s).not.toMatch(/[<>\u2190-\u21ff]/);
    }
    expect(lineChangeSentence('set')).toBe('');
    expect(lineChangeSentence('clear')).toBe('');
  });
});

// src/lib/hr/partner-rule.test.ts — the HR partner register's rules (Directive XXIII slice J1), pure.
import { describe, it, expect } from 'vitest';
import {
  PARTNER_ROLES, PARTNER_SCOPES, COVERAGE_KINDS, MAX_TEAM_DEPTH, BACKDATE_DAYS, AHEAD_DAYS, NOTE_MAX, REASON_MAX,
  PARTNER_RESPONSIBILITIES,
  isUuid, isPartnerRole, isPartnerScope, isCoverageKind, normId,
  roleLabel, roleInSentence, roleShort, roleHint, scopeLabel, coverageLabel, coverageHint,
  isDay, addDays, dayBefore, dayWords,
  inForceOn, standsFrom, scheduledAfter,
  cleanAssignInput, assignProblems, planReplacement, scopeClash, endProblems, withdrawProblems, cleanReason,
  partnerStanding, standingSentence,
  scopeChain, indexInForce, resolvePartners, coverage, basisText,
  type PartnerAssignment, type TeamNode, type PartnerFacts,
} from './partner-rule';

// Synthetic ids only.
const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const PERSON = U(1);
const P1 = U(101);
const P2 = U(102);
const P3 = U(103);
const TEAM = U(201);
const PARENT = U(202);
const GRAND = U(203);
const TODAY = '2027-03-15';
const GOOD_REASON = 'Moving to the recruitment team from Monday';

let seq = 0;
function row(over: Partial<PartnerAssignment> = {}): PartnerAssignment {
  seq += 1;
  return {
    id: U(9000 + seq), scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1,
    coverage: 'shared', effectiveFrom: '2027-01-01', effectiveUntil: null, status: 'active', ...over,
  };
}

const teams = (...nodes: TeamNode[]): Map<string, TeamNode> => new Map(nodes.map((n) => [n.id, n]));

describe('vocabulary', () => {
  it('holds three roles, three scopes most specific first, and two kinds of coverage', () => {
    expect([...PARTNER_ROLES]).toEqual(['primary', 'secondary', 'escalation']);
    expect([...PARTNER_SCOPES]).toEqual(['person', 'team', 'department']);
    expect([...COVERAGE_KINDS]).toEqual(['shared', 'dedicated']);
    expect(MAX_TEAM_DEPTH).toBe(8);
    expect(BACKDATE_DAYS).toBe(366);
    expect(AHEAD_DAYS).toBe(366);
    expect(NOTE_MAX).toBe(500);
    expect(REASON_MAX).toBe(500);
  });

  it('lists the eighteen things an HR partner looks after, once each, and cannot be changed', () => {
    expect(PARTNER_RESPONSIBILITIES).toHaveLength(18);
    expect(new Set(PARTNER_RESPONSIBILITIES).size).toBe(18);
    expect(PARTNER_RESPONSIBILITIES[0]).toBe('Recruitment coordination');
    expect(PARTNER_RESPONSIBILITIES[17]).toBe('Alumni coordination');
    expect(Object.isFrozen(PARTNER_RESPONSIBILITIES)).toBe(true);
  });

  it('recognises its own words and nothing else', () => {
    for (const r of PARTNER_ROLES) expect(isPartnerRole(r)).toBe(true);
    for (const s of PARTNER_SCOPES) expect(isPartnerScope(s)).toBe(true);
    for (const k of COVERAGE_KINDS) expect(isCoverageKind(k)).toBe(true);
    for (const bad of ['', 'Primary', 'owner', null, undefined, 3, {}]) {
      expect(isPartnerRole(bad)).toBe(false);
      expect(isPartnerScope(bad)).toBe(false);
      expect(isCoverageKind(bad)).toBe(false);
    }
  });

  it('reads a uuid in either case and nothing shaped otherwise', () => {
    expect(isUuid(P1)).toBe(true);
    expect(isUuid(P1.toUpperCase())).toBe(true);
    expect(isUuid('engineering')).toBe(false);
    expect(isUuid(P1 + ' ')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it('compares ids trimmed and lower-cased', () => {
    expect(normId('  ' + P1.toUpperCase() + ' ')).toBe(P1);
    expect(normId('Engineering')).toBe('engineering');
    expect(normId(null)).toBe('');
    expect(normId(undefined)).toBe('');
  });

  it('words each role, scope and kind, with a plain fallback', () => {
    expect(PARTNER_ROLES.map(roleLabel)).toEqual(['Primary HR partner', 'Secondary HR partner', 'Escalation']);
    expect(PARTNER_ROLES.map(roleInSentence)).toEqual(['primary HR partner', 'secondary HR partner', 'escalation contact']);
    expect(PARTNER_ROLES.map(roleShort)).toEqual(['Primary', 'Secondary', 'Escalation']);
    for (const r of PARTNER_ROLES) expect(roleHint(r).length).toBeGreaterThan(10);
    expect([roleLabel('x'), roleInSentence('x'), roleShort('x'), roleHint('x')]).toEqual(['HR partner', 'HR partner', 'Partner', '']);
    expect(PARTNER_SCOPES.map(scopeLabel)).toEqual(['Person', 'Team', 'Department']);
    expect(scopeLabel('x')).toBe('Scope');
    expect(coverageLabel('dedicated')).toBe('Dedicated');
    expect(coverageLabel('shared')).toBe('Shared');
    expect(coverageLabel('anything')).toBe('Shared');
    expect(coverageHint('dedicated')).toMatch(/dedicated/);
    expect(coverageHint('shared')).toMatch(/alongside/);
  });
});

describe('days', () => {
  it('accepts only real calendar days written YYYY-MM-DD', () => {
    expect(isDay('2027-03-15')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('2027-02-30')).toBe(false);
    expect(isDay('2027-13-01')).toBe(false);
    expect(isDay('2027-3-15')).toBe(false);
    expect(isDay('2027-03-15T00:00:00Z')).toBe(false);
    expect(isDay('')).toBe(false);
    expect(isDay(20270315)).toBe(false);
  });

  it('counts days across months, years and a leap day', () => {
    expect(addDays('2027-03-15', 1)).toBe('2027-03-16');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2027-03-15', -366)).toBe('2026-03-14');
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
  });

  it('words a day for a sentence and leaves anything else as written', () => {
    expect(dayWords('2027-01-04')).toBe('4 Jan 2027');
    expect(dayWords('not a day')).toBe('not a day');
    expect(dayWords(null)).toBe('');
  });
});

describe('when an assignment counts', () => {
  it('counts from its first day to its last, both inclusive', () => {
    const a = row({ effectiveFrom: '2027-03-01', effectiveUntil: '2027-03-31' });
    expect(inForceOn(a, '2027-02-28')).toBe(false);
    expect(inForceOn(a, '2027-03-01')).toBe(true);
    expect(inForceOn(a, '2027-03-31')).toBe(true);
    expect(inForceOn(a, '2027-04-01')).toBe(false);
  });

  it('an open-ended row counts on every day from its first', () => {
    const a = row({ effectiveFrom: '2027-03-01' });
    expect(inForceOn(a, '2099-01-01')).toBe(true);
    expect(standsFrom(a, '2099-01-01')).toBe(true);
  });

  it('a withdrawn row counts on no day at all', () => {
    const a = row({ status: 'revoked', effectiveFrom: '2027-03-01' });
    expect(inForceOn(a, '2027-03-10')).toBe(false);
    expect(standsFrom(a, '2027-03-10')).toBe(false);
    expect(scheduledAfter(a, '2027-02-01')).toBe(false);
  });

  it('stands while in force or still to come, and is scheduled only when it starts after the day', () => {
    const later = row({ effectiveFrom: '2027-04-01' });
    expect(standsFrom(later, TODAY)).toBe(true);
    expect(scheduledAfter(later, TODAY)).toBe(true);
    expect(scheduledAfter(row({ effectiveFrom: TODAY }), TODAY)).toBe(false);
    expect(standsFrom(row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-03-14' }), TODAY)).toBe(false);
  });
});

describe('cleaning the form', () => {
  it('reads the combined scope field, lower-cases ids and defaults coverage to shared', () => {
    const i = cleanAssignInput({ scope: 'Department:Engineering', role: ' Primary ', partnerEmployeeId: P1.toUpperCase(), effectiveFrom: TODAY });
    expect(i).toEqual({ scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared', effectiveFrom: TODAY, note: '' });
  });

  it('reads separate scope fields when the combined one is absent or has no kind', () => {
    expect(cleanAssignInput({ scopeType: 'team', scopeId: TEAM }).scopeType).toBe('team');
    expect(cleanAssignInput({ scopeType: 'team', scopeId: TEAM }).scopeId).toBe(TEAM);
    expect(cleanAssignInput({ scope: ':' + TEAM, scopeType: 'person', scopeId: PERSON }).scopeType).toBe('person');
  });

  it('takes the id after the first colon only', () => {
    expect(cleanAssignInput({ scope: 'person:' + PERSON }).scopeId).toBe(PERSON);
    expect(cleanAssignInput({ scope: 'team: ' + TEAM + ' ' }).scopeId).toBe(TEAM);
  });

  it('removes NUL, flattens the note to one line and keeps one character past the limit', () => {
    const nul = String.fromCharCode(0);
    const i = cleanAssignInput({ note: 'line one\n\nline' + nul + ' two', role: 'pri' + nul + 'mary' });
    expect(i.note).toBe('line one line two');
    expect(i.role).toBe('primary');
    expect(cleanAssignInput({ note: 'x'.repeat(900) }).note).toHaveLength(NOTE_MAX + 1);
  });

  it('turns anything that is not text into empty, never into a guess', () => {
    const i = cleanAssignInput({ scope: 5, role: null, partnerEmployeeId: {}, coverage: [], effectiveFrom: 7, note: 3 } as any);
    expect(i).toEqual({ scopeType: '', scopeId: '', role: '', partnerEmployeeId: '', coverage: 'shared', effectiveFrom: '', note: '' });
  });
});

describe('what is wrong with a new assignment', () => {
  const ok = { scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1, coverage: 'shared', effectiveFrom: TODAY, note: '' };

  it('nothing, when everything is there', () => {
    expect(assignProblems(ok, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, scopeId: U(5) }, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, scopeType: 'team', scopeId: TEAM }, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, scopeType: 'person', scopeId: PERSON, coverage: 'dedicated', role: 'escalation' }, TODAY)).toEqual([]);
  });

  it('says each missing or wrong field, all at once', () => {
    const p = assignProblems({ scopeType: '', scopeId: '', role: 'boss', partnerEmployeeId: 'someone', coverage: 'half', effectiveFrom: '15/03/2027', note: '' }, TODAY);
    expect(p).toEqual([
      'Choose what the partner is for: a department, a team or one person.',
      'Choose the role: primary, secondary or escalation.',
      'Choose the HR partner.',
      'Choose whether the partner is shared with other areas or dedicated to this one.',
      'Give the first day they are the partner.',
    ]);
  });

  it('a team or a person is named by uuid; a department by slug or uuid', () => {
    expect(assignProblems({ ...ok, scopeType: 'team', scopeId: 'platform' }, TODAY)).toEqual(['Choose the team the partner is for.']);
    expect(assignProblems({ ...ok, scopeType: 'person', scopeId: '' }, TODAY)).toEqual(['Choose the person the partner is for.']);
    expect(assignProblems({ ...ok, scopeId: 'a b' }, TODAY)).toEqual(['Choose the department the partner is for.']);
    expect(assignProblems({ ...ok, scopeId: '' }, TODAY)).toEqual(['Choose the department the partner is for.']);
    expect(assignProblems({ ...ok, scopeId: 'people-ops_2' }, TODAY)).toEqual([]);
  });

  it('a first day up to a year back or a year ahead, and no further', () => {
    expect(assignProblems({ ...ok, effectiveFrom: addDays(TODAY, -BACKDATE_DAYS) }, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, effectiveFrom: addDays(TODAY, -BACKDATE_DAYS - 1) }, TODAY)).toEqual(['The first day is more than a year ago. Record what is true from a later day.']);
    expect(assignProblems({ ...ok, effectiveFrom: addDays(TODAY, AHEAD_DAYS) }, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, effectiveFrom: addDays(TODAY, AHEAD_DAYS + 1) }, TODAY)).toEqual(['The first day is more than a year ahead.']);
  });

  it('refuses an overlong note rather than cutting it', () => {
    expect(assignProblems({ ...ok, note: 'x'.repeat(NOTE_MAX) }, TODAY)).toEqual([]);
    expect(assignProblems({ ...ok, note: 'x'.repeat(NOTE_MAX + 1) }, TODAY)).toEqual(['The note is longer than 500 characters.']);
  });

  it('nobody is their own HR partner, whatever the case of the id', () => {
    expect(assignProblems({ ...ok, scopeType: 'person', scopeId: PERSON, partnerEmployeeId: PERSON }, TODAY)).toEqual(['A person cannot be their own HR partner.']);
    expect(assignProblems({ ...ok, scopeType: 'person', scopeId: PERSON.toUpperCase(), partnerEmployeeId: PERSON }, TODAY)).toEqual(['A person cannot be their own HR partner.']);
  });
});

describe('replacing whoever holds a scope and role', () => {
  it('ends a row that started earlier on the day before, and withdraws one that had not started', () => {
    const before = row({ effectiveFrom: '2027-01-01' });
    const after = row({ effectiveFrom: '2027-05-01' });
    const same = row({ effectiveFrom: '2027-04-01' });
    expect(planReplacement([before, after, same], '2027-04-01')).toEqual({
      close: [{ id: before.id, until: '2027-03-31' }],
      withdraw: [after.id, same.id],
    });
  });

  it('leaves alone a row already over before the new one starts, and a withdrawn one', () => {
    const over = row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-03-31' });
    const gone = row({ status: 'revoked', effectiveFrom: '2027-01-01' });
    expect(planReplacement([over, gone], '2027-04-01')).toEqual({ close: [], withdraw: [] });
  });

  it('shortens a row that would have run past the new first day', () => {
    const bounded = row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-06-30' });
    expect(planReplacement([bounded], '2027-04-01')).toEqual({ close: [{ id: bounded.id, until: '2027-03-31' }], withdraw: [] });
    const lastDayIsFrom = row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-04-01' });
    expect(planReplacement([lastDayIsFrom], '2027-04-01').close).toEqual([{ id: lastDayIsFrom.id, until: '2027-03-31' }]);
  });

  it('with nothing there, changes nothing', () => {
    expect(planReplacement([], '2027-04-01')).toEqual({ close: [], withdraw: [] });
  });
});

describe('one person, one role, per scope', () => {
  const names = { partner: 'Partner A', scope: 'the Engineering department' };

  it('naming the same person again in the same role changes nothing, and says so', () => {
    const a = row({ partnerEmployeeId: P1, role: 'primary', effectiveFrom: '2027-01-01' });
    expect(scopeClash([a], { role: 'primary', partnerEmployeeId: P1.toUpperCase(), effectiveFrom: TODAY }, names))
      .toBe('Partner A is already the primary HR partner for the Engineering department on 15 Mar 2027. Nothing was changed.');
  });

  it('the same person in another role, now or later, is refused', () => {
    const now = row({ partnerEmployeeId: P1, role: 'escalation', effectiveFrom: '2027-01-01' });
    expect(scopeClash([now], { role: 'primary', partnerEmployeeId: P1, effectiveFrom: TODAY }, names))
      .toBe('Partner A is the escalation contact for the Engineering department. One person holds one role for a scope: end that first, or choose somebody else. Nothing was changed.');
    const later = row({ partnerEmployeeId: P1, role: 'secondary', effectiveFrom: '2027-06-01' });
    expect(scopeClash([later], { role: 'primary', partnerEmployeeId: P1, effectiveFrom: TODAY }, names))
      .toBe('Partner A is the secondary HR partner for the Engineering department from 1 Jun 2027. One person holds one role for a scope: end that first, or choose somebody else. Nothing was changed.');
  });

  it('a role that ended before the new first day, a withdrawn row, or somebody else is no clash', () => {
    const ended = row({ partnerEmployeeId: P1, role: 'escalation', effectiveFrom: '2027-01-01', effectiveUntil: '2027-03-14' });
    const gone = row({ partnerEmployeeId: P1, role: 'escalation', status: 'revoked' });
    const other = row({ partnerEmployeeId: P2, role: 'primary' });
    expect(scopeClash([ended, gone, other], { role: 'primary', partnerEmployeeId: P1, effectiveFrom: TODAY }, names)).toBeNull();
  });

  it('the same person in the same role, only from later, is a move of their first day and not a clash', () => {
    const later = row({ partnerEmployeeId: P1, role: 'primary', effectiveFrom: '2027-06-01' });
    expect(scopeClash([later], { role: 'primary', partnerEmployeeId: P1, effectiveFrom: TODAY }, names)).toBeNull();
    expect(planReplacement([later], TODAY)).toEqual({ close: [], withdraw: [later.id] });
  });
});

describe('ending and withdrawing', () => {
  const standing = row({ effectiveFrom: '2027-01-01' });

  it('ends a standing row on a day it covers, with a reason', () => {
    expect(endProblems(standing, TODAY, GOOD_REASON, TODAY)).toEqual([]);
    expect(endProblems(standing, '2027-01-01', GOOD_REASON, TODAY)).toEqual([]);
    expect(endProblems(row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-06-30' }), '2027-06-29', GOOD_REASON, TODAY)).toEqual([]);
  });

  it('refuses a row that is not there, or was withdrawn', () => {
    expect(endProblems(null, TODAY, GOOD_REASON, TODAY)).toEqual(['That assignment could not be found. Nothing was changed.']);
    expect(endProblems(row({ status: 'revoked' }), TODAY, GOOD_REASON, TODAY)).toEqual(['That assignment was withdrawn already. Nothing was changed.']);
  });

  it('refuses a last day before the first, one that would not shorten it, and one over a year back', () => {
    expect(endProblems(row({ effectiveFrom: '2027-05-01' }), '2027-04-30', GOOD_REASON, TODAY))
      .toEqual(['It starts on 1 May 2027, so it cannot end before then. If it should never have been made, withdraw it.']);
    const bounded = row({ effectiveFrom: '2027-01-01', effectiveUntil: '2027-06-30' });
    expect(endProblems(bounded, '2027-06-30', GOOD_REASON, TODAY)).toEqual(['It already ends on 30 Jun 2027. To keep them on after that, name them again from the day after.']);
    expect(endProblems(bounded, '2027-07-31', GOOD_REASON, TODAY)).toHaveLength(1);
    const old = row({ effectiveFrom: '2025-01-01' });
    expect(endProblems(old, addDays(TODAY, -BACKDATE_DAYS - 1), GOOD_REASON, TODAY)).toEqual(['The last day is more than a year ago.']);
    expect(endProblems(old, addDays(TODAY, -BACKDATE_DAYS), GOOD_REASON, TODAY)).toEqual([]);
    expect(endProblems(standing, '31/03/2027', GOOD_REASON, TODAY)).toEqual(['Give the last day they are the partner.']);
  });

  it('wants a reason in a sentence, and not an overlong one', () => {
    expect(endProblems(standing, TODAY, 'moving', TODAY)).toEqual(['Say why it ends, in a sentence (at least 15 characters).']);
    expect(endProblems(standing, TODAY, 'aaaaaaaaaaaaaaaaaaaa', TODAY)).toEqual(['Say why it ends, in a sentence (at least 15 characters).']);
    expect(endProblems(standing, TODAY, 'word '.repeat(110).trim(), TODAY)).toEqual(['The reason is longer than 500 characters.']);
  });

  it('withdraws a standing row with a reason, and refuses a missing or withdrawn one', () => {
    expect(withdrawProblems(standing, 'Named for the wrong department')).toEqual([]);
    expect(withdrawProblems(null, 'Named for the wrong department')).toEqual(['That assignment could not be found. Nothing was changed.']);
    expect(withdrawProblems(row({ status: 'revoked' }), 'Named for the wrong department')).toEqual(['That assignment was withdrawn already. Nothing was changed.']);
    expect(withdrawProblems(standing, 'oops')).toEqual(['Say why it is withdrawn, in a sentence (at least 15 characters).']);
    expect(withdrawProblems(standing, 'word '.repeat(110).trim())).toEqual(['The reason is longer than 500 characters.']);
  });

  it('a reason is stored on one line with no NUL, at most one past the limit', () => {
    expect(cleanReason('  two\nlines' + String.fromCharCode(0) + ' here ')).toBe('two lines here');
    expect(cleanReason('x'.repeat(900))).toHaveLength(REASON_MAX + 1);
    expect(cleanReason(42)).toBe('');
  });
});

describe('whether a partner can act as one', () => {
  const fine: PartnerFacts = { recordFound: true, recordActive: true, employmentStatus: 'active', accountFound: true, accountActive: true, holdsDesk: true };

  it('usable only with an open record, a switched-on sign-in and the HR desk', () => {
    expect(partnerStanding(fine)).toBe('usable');
    expect(partnerStanding({ ...fine, recordActive: null, employmentStatus: null, accountActive: null })).toBe('usable');
  });

  it('names the first thing missing, record before account before desk', () => {
    expect(partnerStanding({ ...fine, recordFound: false, accountFound: false, holdsDesk: false })).toBe('no-record');
    expect(partnerStanding({ ...fine, recordActive: false, accountFound: false })).toBe('record-closed');
    for (const s of ['exited', 'Terminated', ' RESIGNED ', 'inactive']) expect(partnerStanding({ ...fine, employmentStatus: s })).toBe('record-closed');
    expect(partnerStanding({ ...fine, employmentStatus: 'on_notice' })).toBe('usable');
    expect(partnerStanding({ ...fine, accountFound: false, holdsDesk: false })).toBe('no-account');
    expect(partnerStanding({ ...fine, accountActive: false, holdsDesk: false })).toBe('account-off');
    expect(partnerStanding({ ...fine, holdsDesk: false })).toBe('not-on-desk');
  });

  it('says each in a sentence, and nothing for a usable partner', () => {
    expect(standingSentence('no-record', 'Partner A')).toBe('Partner A no longer has an employee record.');
    expect(standingSentence('record-closed', 'Partner A')).toBe('Partner A\'s employee record is closed.');
    expect(standingSentence('no-account', 'Partner A')).toBe('Partner A\'s employee record has no sign-in linked to it.');
    expect(standingSentence('account-off', 'Partner A')).toBe('Partner A\'s sign-in is switched off.');
    expect(standingSentence('not-on-desk', '')).toBe('This partner no longer holds the HR desk.');
    expect(standingSentence('usable', 'Partner A')).toBe('');
  });
});

describe('where a person\'s partner is looked for', () => {
  it('the person, their team and its parents, then their department', () => {
    const t = teams(
      { id: TEAM, parentTeamId: PARENT, departmentId: 'platform-dept' },
      { id: PARENT, parentTeamId: GRAND, departmentId: null },
      { id: GRAND, parentTeamId: null, departmentId: null },
    );
    expect(scopeChain({ employeeId: PERSON, departmentId: 'Engineering', teamId: TEAM }, t)).toEqual([
      { scopeType: 'person', scopeId: PERSON },
      { scopeType: 'team', scopeId: TEAM },
      { scopeType: 'team', scopeId: PARENT },
      { scopeType: 'team', scopeId: GRAND },
      { scopeType: 'department', scopeId: 'engineering' },
    ]);
  });

  it('with no department of their own, the nearest team\'s department', () => {
    const t = teams({ id: TEAM, parentTeamId: PARENT, departmentId: null }, { id: PARENT, parentTeamId: null, departmentId: 'Platform' });
    expect(scopeChain({ employeeId: PERSON, departmentId: null, teamId: TEAM }, t).pop()).toEqual({ scopeType: 'department', scopeId: 'platform' });
  });

  it('with neither, the person alone', () => {
    expect(scopeChain({ employeeId: PERSON, departmentId: null, teamId: null }, new Map())).toEqual([{ scopeType: 'person', scopeId: PERSON }]);
  });

  it('a team that cannot be found is looked at, and the search stops there', () => {
    expect(scopeChain({ employeeId: PERSON, departmentId: null, teamId: TEAM }, new Map())).toEqual([
      { scopeType: 'person', scopeId: PERSON },
      { scopeType: 'team', scopeId: TEAM },
    ]);
  });

  it('a loop in the teams stops at the repeat', () => {
    const t = teams({ id: TEAM, parentTeamId: PARENT, departmentId: null }, { id: PARENT, parentTeamId: TEAM, departmentId: null });
    expect(scopeChain({ employeeId: PERSON, departmentId: 'ops', teamId: TEAM }, t).map((s) => s.scopeId)).toEqual([PERSON, TEAM, PARENT, 'ops']);
  });

  it('goes no more than eight teams up', () => {
    const ids = Array.from({ length: 12 }, (_, k) => U(300 + k));
    const t = teams(...ids.map((id, k) => ({ id, parentTeamId: ids[k + 1] || null, departmentId: null })));
    const chain = scopeChain({ employeeId: PERSON, departmentId: null, teamId: ids[0] }, t);
    expect(chain.filter((s) => s.scopeType === 'team')).toHaveLength(MAX_TEAM_DEPTH);
  });
});

describe('a person\'s partners', () => {
  const t = teams({ id: TEAM, parentTeamId: PARENT, departmentId: 'engineering' }, { id: PARENT, parentTeamId: null, departmentId: 'engineering' });
  const placed = { employeeId: PERSON, departmentId: 'engineering', teamId: TEAM };

  it('the most specific scope wins, for each role on its own', () => {
    const dept = row({ scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1 });
    const deptEsc = row({ scopeType: 'department', scopeId: 'engineering', role: 'escalation', partnerEmployeeId: P3 });
    const team = row({ scopeType: 'team', scopeId: TEAM, role: 'primary', partnerEmployeeId: P2 });
    const r = resolvePartners(placed, indexInForce([dept, deptEsc, team], TODAY), t);
    expect(r.primary?.assignment.id).toBe(team.id);
    expect(r.primary?.via).toEqual({ scopeType: 'team', scopeId: TEAM });
    expect(r.escalation?.assignment.id).toBe(deptEsc.id);
    expect(r.secondary).toBeNull();
  });

  it('a partner named for the person beats their team and department', () => {
    const own = row({ scopeType: 'person', scopeId: PERSON, partnerEmployeeId: P3 });
    const team = row({ scopeType: 'team', scopeId: TEAM, partnerEmployeeId: P2 });
    const r = resolvePartners(placed, indexInForce([team, own], TODAY), t);
    expect(r.primary?.assignment.id).toBe(own.id);
  });

  it('a parent team\'s partner covers a team that has none', () => {
    const parent = row({ scopeType: 'team', scopeId: PARENT, partnerEmployeeId: P2 });
    const dept = row({ scopeType: 'department', scopeId: 'engineering', partnerEmployeeId: P1 });
    const r = resolvePartners(placed, indexInForce([dept, parent], TODAY), t);
    expect(r.primary?.via).toEqual({ scopeType: 'team', scopeId: PARENT });
  });

  it('passes over a partner who cannot act as one, and the person named as their own', () => {
    const team = row({ scopeType: 'team', scopeId: TEAM, partnerEmployeeId: P2 });
    const dept = row({ scopeType: 'department', scopeId: 'engineering', partnerEmployeeId: P1 });
    const r = resolvePartners(placed, indexInForce([team, dept], TODAY), t, (id) => id !== P2);
    expect(r.primary?.assignment.id).toBe(dept.id);
    const self = row({ scopeType: 'department', scopeId: 'engineering', partnerEmployeeId: PERSON });
    expect(resolvePartners(placed, indexInForce([self], TODAY), t).primary).toBeNull();
  });

  it('counts only rows in force on the day', () => {
    const later = row({ scopeType: 'department', scopeId: 'engineering', effectiveFrom: '2027-04-01' });
    const over = row({ scopeType: 'department', scopeId: 'engineering', effectiveFrom: '2027-01-01', effectiveUntil: '2027-03-14' });
    const gone = row({ scopeType: 'department', scopeId: 'engineering', status: 'revoked' });
    const idx = indexInForce([later, over, gone], TODAY);
    expect(idx.size).toBe(0);
    expect(resolvePartners(placed, idx, t).primary).toBeNull();
    expect(resolvePartners(placed, indexInForce([later], '2027-04-01'), t).primary?.assignment.id).toBe(later.id);
  });

  it('indexes by scope, id and role, with ids compared lower-cased', () => {
    const a = row({ scopeType: 'department', scopeId: 'Engineering', role: 'secondary' });
    expect([...indexInForce([a], TODAY).keys()]).toEqual(['department:engineering:secondary']);
  });
});

describe('coverage across everybody', () => {
  it('counts who has a primary partner, lists who has none in order, and counts each partner\'s people by role', () => {
    const t = teams({ id: TEAM, parentTeamId: null, departmentId: 'engineering' });
    const people = [
      { employeeId: U(1), departmentId: 'engineering', teamId: TEAM },
      { employeeId: U(2), departmentId: 'engineering', teamId: null },
      { employeeId: U(3), departmentId: 'sales', teamId: null },
      { employeeId: U(4), departmentId: null, teamId: null },
    ];
    const rows = [
      row({ scopeType: 'department', scopeId: 'engineering', role: 'primary', partnerEmployeeId: P1 }),
      row({ scopeType: 'team', scopeId: TEAM, role: 'primary', partnerEmployeeId: P2 }),
      row({ scopeType: 'department', scopeId: 'sales', role: 'secondary', partnerEmployeeId: P2 }),
      row({ scopeType: 'department', scopeId: 'engineering', role: 'escalation', partnerEmployeeId: P3 }),
    ];
    const c = coverage(people, rows, t, TODAY);
    expect(c.people).toBe(4);
    expect(c.withPrimary).toBe(2);
    expect(c.withoutPrimary).toEqual([U(3), U(4)]);
    expect(c.byPartner.get(P1)).toEqual({ primary: 1, secondary: 0, escalation: 0 });
    expect(c.byPartner.get(P2)).toEqual({ primary: 1, secondary: 1, escalation: 0 });
    expect(c.byPartner.get(P3)).toEqual({ primary: 0, secondary: 0, escalation: 2 });
  });

  it('a partner who cannot act as one covers nobody', () => {
    const rows = [row({ scopeType: 'department', scopeId: 'engineering', partnerEmployeeId: P1 })];
    const c = coverage([{ employeeId: U(1), departmentId: 'engineering', teamId: null }], rows, new Map(), TODAY, () => false);
    expect(c.withPrimary).toBe(0);
    expect(c.byPartner.size).toBe(0);
  });

  it('with nobody, counts nothing', () => {
    expect(coverage([], [], new Map(), TODAY)).toEqual({ people: 0, withPrimary: 0, withoutPrimary: [], byPartner: new Map() });
  });
});

describe('where a partner came from, in words', () => {
  it('to the person, and about them', () => {
    expect(basisText({ scopeType: 'person', scopeId: PERSON }, {}, true)).toBe('Named for you');
    expect(basisText({ scopeType: 'person', scopeId: PERSON }, {}, false)).toBe('Named for them');
    expect(basisText({ scopeType: 'team', scopeId: TEAM }, { team: 'Platform', ownTeamId: TEAM }, true)).toBe('For your team, Platform');
    expect(basisText({ scopeType: 'team', scopeId: TEAM }, { team: null, ownTeamId: TEAM }, false)).toBe('For their team');
    expect(basisText({ scopeType: 'team', scopeId: PARENT }, { team: 'Core', ownTeamId: TEAM }, true)).toBe('For the Core team, which your team is part of');
    expect(basisText({ scopeType: 'team', scopeId: PARENT }, { team: null, ownTeamId: TEAM.toUpperCase() }, false)).toBe('For a wider team, which their team is part of');
    expect(basisText({ scopeType: 'department', scopeId: 'engineering' }, { department: 'Engineering' }, true)).toBe('For your department, Engineering');
    expect(basisText({ scopeType: 'department', scopeId: 'engineering' }, {}, false)).toBe('For their department');
  });
});

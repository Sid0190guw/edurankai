// The absence switch's judgement (the owner, 2026-12-30): three working days in a row with nothing
// recorded, after a warning, and the sign-in goes off; the person's lead or above switches it back on.
// Pure: no database and no clock, so every rule is pinned against fixtures, never anybody's attendance.
import { describe, it, expect } from 'vitest';
import {
  ABSENCE_SWITCH_DAYS, ABSENCE_WARN_DAYS, SWITCH_TIME_MODELS, NEVER_SWITCHED_ROLES, RESTORE_ROLES, MIN_REASON, EARLIEST_COUNT_FROM,
  isIsoDay, dayAfter, longDay, dayList, firstCountingDay, countedDays, switchDecision, restoreRefusal, mayRestore,
  seesEverySwitchOff, switchSettingsProblems, warningNotice, switchOffNotice, restoredNotice, leadNotice, noticeHtml, noticeText,
  escapeHtml, type SwitchCandidate,
} from './absence-switch-rule';

// Monday 4 to Friday 8 January 2027, most recent first as the lapse module returns them.
const MON = '2027-01-04', TUE = '2027-01-05', WED = '2027-01-06', THU = '2027-01-07', FRI = '2027-01-08';
const FROM = '2027-01-01';

const C = (o: Partial<SwitchCandidate> = {}): SwitchCandidate => ({
  employeeId: 'eeeeeeee-0000-4000-8000-000000000001',
  dates: [WED, TUE, MON],
  skipped: null,
  userId: 'aaaaaaaa-0000-4000-8000-000000000001',
  accountActive: true,
  accountRole: 'hr_staff',
  timeModel: 'counted',
  coveredDays: [],
  lastRestoredDay: null,
  openSwitchOff: false,
  lastWarnedThrough: TUE,
  ...o,
});

describe('the numbers', () => {
  it('are the owner\u2019s: warn at two working days, switch off at three', () => {
    expect(ABSENCE_WARN_DAYS).toBe(2);
    expect(ABSENCE_SWITCH_DAYS).toBe(3);
    expect(SWITCH_TIME_MODELS).toEqual(['counted', 'scheduled']);
    expect(NEVER_SWITCHED_ROLES).toEqual(['super_admin']);
    expect(RESTORE_ROLES).toEqual(['super_admin', 'hr_lead']);
    expect(MIN_REASON).toBe(10);
    expect(EARLIEST_COUNT_FROM).toBe('2026-12-30');
  });
});

describe('days', () => {
  it('reads only real calendar days', () => {
    expect(isIsoDay('2027-01-04')).toBe(true);
    expect(isIsoDay('2027-02-30')).toBe(false);
    expect(isIsoDay('2027-1-4')).toBe(false);
    expect(isIsoDay(null)).toBe(false);
  });

  it('names days in full, oldest first', () => {
    expect(longDay(MON)).toBe('Monday 4 January 2027');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    expect(dayList([WED, TUE, MON])).toBe('Monday 4 January 2027, Tuesday 5 January 2027 and Wednesday 6 January 2027');
    expect(dayList([MON])).toBe('Monday 4 January 2027');
    expect(dayList([])).toBe('');
  });

  it('counts from the later of the switch-on day and the day after a sign-in was last switched back on', () => {
    expect(firstCountingDay(FROM, null)).toBe(FROM);
    expect(firstCountingDay(FROM, '2026-12-20')).toBe(FROM);
    expect(firstCountingDay(FROM, TUE)).toBe(WED);
  });

  it('counts back from the most recent day, and stops at the first one a leave request or a correction covers', () => {
    expect(countedDays(C(), FROM)).toEqual([WED, TUE, MON]);
    expect(countedDays(C({ coveredDays: [TUE] }), FROM)).toEqual([WED]);
    expect(countedDays(C({ coveredDays: [WED] }), FROM)).toEqual([]);
    // Nothing before the switch-on day, and nothing before the day after a switch back on.
    expect(countedDays(C(), TUE)).toEqual([WED, TUE]);
    expect(countedDays(C({ lastRestoredDay: MON }), FROM)).toEqual([WED, TUE]);
  });
});

describe('what the run does', () => {
  it('switches off at three days in a row once a warning went out for them', () => {
    const d = switchDecision(C(), FROM);
    expect(d.kind).toBe('switch_off');
    expect(d.dates).toEqual([WED, TUE, MON]);
  });

  it('warns at three days when no warning went out for them, so nobody loses a sign-in unannounced', () => {
    for (const lastWarnedThrough of [null, '2026-12-15']) {
      const d = switchDecision(C({ lastWarnedThrough }), FROM);
      expect(d.kind, String(lastWarnedThrough)).toBe('warn');
      expect(d.why).toMatch(/next one decides/);
    }
  });

  it('warns at two days, once for the same days', () => {
    expect(switchDecision(C({ dates: [TUE, MON], lastWarnedThrough: null }), FROM).kind).toBe('warn');
    expect(switchDecision(C({ dates: [TUE, MON], lastWarnedThrough: TUE }), FROM).kind).toBe('none');
    // An older warning, for an earlier run of days, does not count for this one.
    expect(switchDecision(C({ dates: [FRI, THU], lastWarnedThrough: TUE }), FROM).kind).toBe('warn');
  });

  it('does nothing at one day or none', () => {
    expect(switchDecision(C({ dates: [MON] }), FROM).kind).toBe('none');
    expect(switchDecision(C({ dates: [] }), FROM).kind).toBe('none');
  });

  it('a day covered by leave or a correction keeps the person below the line', () => {
    expect(switchDecision(C({ coveredDays: [MON] }), FROM).kind).toBe('warn');
    expect(switchDecision(C({ coveredDays: [TUE] }), FROM).kind).toBe('none');
  });

  it('days before the switch was turned on, or before a sign-in was switched back on, do not count', () => {
    expect(switchDecision(C(), WED).kind).toBe('none');
    expect(switchDecision(C({ lastRestoredDay: TUE }), FROM).kind).toBe('none');
  });

  const nothing: [string, Partial<SwitchCandidate>, RegExp][] = [
    ['an assessment that was skipped', { skipped: 'has never been recorded present' }, /Not assessed/],
    ['a record with no sign-in', { userId: null }, /no sign-in account/],
    ['a sign-in already off', { accountActive: false }, /already off/],
    ['the owner\u2019s account', { accountRole: 'super_admin' }, /owner/],
    ['somebody on core hours', { timeModel: 'core-hours' }, /core hours/],
    ['an officer', { timeModel: 'accountable' }, /no attendance component/],
    ['somebody already switched off', { openSwitchOff: true }, /not been switched back on/],
  ];
  for (const [what, o, why] of nothing) {
    it('never switches off ' + what, () => {
      const d = switchDecision(C(o), FROM);
      expect(d.kind).toBe('none');
      expect(d.why).toMatch(why);
    });
  }

  it('applies to interns, apprentices and anybody on a scheduled week', () => {
    expect(switchDecision(C({ timeModel: 'scheduled' }), FROM).kind).toBe('switch_off');
    expect(switchDecision(C({ timeModel: 'COUNTED' }), FROM).kind).toBe('switch_off');
  });

  it('counts nothing with no day to count from', () => {
    expect(switchDecision(C(), '').kind).toBe('none');
  });
});

describe('switching a sign-in back on', () => {
  const R = (o: any = {}) => ({
    actorUserId: 'bbbbbbbb-0000-4000-8000-000000000002', actorRole: 'hr_staff', relation: 'line' as const,
    subjectUserId: 'aaaaaaaa-0000-4000-8000-000000000001', reason: 'They were unwell and have applied for leave.', open: true, ...o,
  });

  it('is for somebody above them in the line, their department head, the HR lead or the owner', () => {
    expect(restoreRefusal(R())).toBeNull();
    expect(restoreRefusal(R({ relation: 'department' }))).toBeNull();
    expect(restoreRefusal(R({ relation: 'none', actorRole: 'hr_lead' }))).toBeNull();
    expect(restoreRefusal(R({ relation: 'none', actorRole: 'super_admin' }))).toBeNull();
    for (const actorRole of ['hr_staff', 'hr', 'department_head', 'recruiter', 'applicant', null]) {
      expect(restoreRefusal(R({ relation: 'none', actorRole })), String(actorRole)).toMatch(/reporting line/);
    }
  });

  it('is never for the person themselves, whatever their role', () => {
    expect(restoreRefusal(R({ actorUserId: 'AAAAAAAA-0000-4000-8000-000000000001', actorRole: 'super_admin' }))).toMatch(/not by you/);
  });

  it('needs a sentence, a signed-in person, and a switch-off still open', () => {
    expect(restoreRefusal(R({ reason: ' ok ' }))).toMatch(/Write a sentence/);
    expect(restoreRefusal(R({ actorUserId: '' }))).toMatch(/Sign in/);
    expect(restoreRefusal(R({ open: false }))).toMatch(/already switched back on/);
  });

  it('the HR lead and the owner see every switch-off; nobody else does', () => {
    expect(seesEverySwitchOff('hr_lead')).toBe(true);
    expect(seesEverySwitchOff('super_admin')).toBe(true);
    expect(seesEverySwitchOff('hr_staff')).toBe(false);
    expect(seesEverySwitchOff('hr')).toBe(false);
    expect(mayRestore('hr_staff', 'none')).toBe(false);
    expect(mayRestore('hr_staff', 'line')).toBe(true);
  });
});

describe('the owner\u2019s switch', () => {
  const S = (o: any = {}) => ({ on: true, countFrom: '2027-01-04', reason: 'Turning it on as agreed.', actorUserId: 'u', today: '2027-01-04', ...o });

  it('turns on with a day to count from, no earlier than the rule and no later than today', () => {
    expect(switchSettingsProblems(S())).toEqual([]);
    expect(switchSettingsProblems(S({ countFrom: null })).join(' ')).toMatch(/day the rule counts from/);
    expect(switchSettingsProblems(S({ countFrom: '2026-12-01' })).join(' ')).toMatch(/before Wednesday 30 December 2026/);
    expect(switchSettingsProblems(S({ countFrom: '2027-01-05' })).join(' ')).toMatch(/not come yet/);
  });

  it('turns off without a day, and always needs a reason and an account', () => {
    expect(switchSettingsProblems(S({ on: false, countFrom: null }))).toEqual([]);
    expect(switchSettingsProblems(S({ reason: 'x' })).join(' ')).toMatch(/Write a sentence/);
    expect(switchSettingsProblems(S({ actorUserId: '' })).join(' ')).toMatch(/could not be identified/);
  });
});

describe('what people are told', () => {
  it('the warning names the days, what happens next, and how to stop it', () => {
    const n = warningNotice('Some One', [TUE, MON]);
    const text = noticeText(n);
    expect(n.subject).toMatch(/One more unrecorded working day/);
    expect(text).toContain('Monday 4 January 2027 and Tuesday 5 January 2027');
    expect(text).toMatch(/switched off automatically/);
    expect(text).toMatch(/attendance correction/);
    expect(text).toMatch(/apply for leave/);
  });

  it('the switch-off says it is not a finding and who switches it back on', () => {
    const text = noticeText(switchOffNotice('Some One', [WED, TUE, MON]));
    expect(text).toMatch(/not a disciplinary finding/);
    expect(text).toMatch(/engagement has not changed/);
    expect(text).toMatch(/your lead/);
    expect(text).toMatch(/HR lead/);
    // The day it is switched back on does not count (firstCountingDay), so the count restarts the day after.
    expect(text).toMatch(/starts again from the next day/);
  });

  it('the lead is told where to switch it back on; the person is told when it is back', () => {
    expect(noticeText(leadNotice('Some One', [WED, TUE, MON]))).toMatch(/Sign-ins switched off/);
    expect(noticeText(restoredNotice('Some One'))).toMatch(/switched back on/);
  });

  it('a name never becomes markup', () => {
    const html = noticeHtml(switchOffNotice('<img src=x onerror=alert(1)>', [MON]));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(escapeHtml('a & "b"')).toBe('a &amp; &quot;b&quot;');
  });

  it('no notice has an emoji', () => {
    const all = [warningNotice('A', [MON]), switchOffNotice('A', [MON]), restoredNotice('A'), leadNotice('A', [MON])]
      .map((n) => n.subject + noticeText(n)).join(' ');
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(all)).toBe(false);
  });
});

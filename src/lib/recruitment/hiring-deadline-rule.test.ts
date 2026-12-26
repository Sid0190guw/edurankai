// The hiring clock's rule: windows, working days, when an application closes, and what people are told.
// Pure functions only; nothing here reads a clock or a database.
import { describe, expect, it } from 'vitest';
import {
  BANDS, PRIORITIES, DEFAULT_POLICY, MAX_EXTRA_DAYS, OPEN_STATUSES,
  bandForLevel, policyProblems, readPolicy, policyFromForm, policyField, clonePolicy,
  isIsoDate, weekdayOf, isWorkingDay, addWorkingDays, workingDaysAfter, formatDay,
  deadlineFor, deadlineState, decideClosing, threadNote, candidateEmail, deadlineLine, escapeHtml,
  type Deadline, type ClosingFacts,
} from './hiring-deadline-rule';

const NONE = new Set<string>();
const MON = '2026-12-28';

describe('the order of positions', () => {
  it('puts apprentice, intern, junior and mid in the first band, then senior, lead and C level', () => {
    expect(['Apprentice', 'Intern', 'Junior', 'Mid'].map(bandForLevel)).toEqual(['up-to-mid', 'up-to-mid', 'up-to-mid', 'up-to-mid']);
    expect(bandForLevel('Senior')).toBe('senior');
    expect(bandForLevel('Lead')).toBe('lead');
    expect(bandForLevel('C-Level')).toBe('c-level');
  });

  it('reads the level however it is written, and knows nothing else', () => {
    expect(bandForLevel(' c level ')).toBe('c-level');
    expect(bandForLevel('MID')).toBe('up-to-mid');
    expect(bandForLevel('Director')).toBeNull();
    expect(bandForLevel('')).toBeNull();
    expect(bandForLevel(null)).toBeNull();
  });
});

describe('the windows', () => {
  it('holds the owner\u2019s numbers in the Normal column: 15 up to mid level, 28 at C level', () => {
    expect(DEFAULT_POLICY['up-to-mid'].normal).toBe(15);
    expect(DEFAULT_POLICY['c-level'].normal).toBe(28);
    for (const b of BANDS) expect(DEFAULT_POLICY[b].normal).toBeLessThanOrEqual(28);
  });

  it('grows with the order of positions and never lets a higher priority wait longer', () => {
    expect(policyProblems(clonePolicy(DEFAULT_POLICY))).toEqual([]);
    const normals = BANDS.map((b) => DEFAULT_POLICY[b].normal);
    expect(normals).toEqual([...normals].sort((x, y) => x - y));
    for (const b of BANDS) {
      expect(DEFAULT_POLICY[b].urgent).toBeLessThanOrEqual(DEFAULT_POLICY[b].high);
      expect(DEFAULT_POLICY[b].high).toBeLessThanOrEqual(DEFAULT_POLICY[b].normal);
    }
  });

  it('refuses a cell out of range and a priority longer than the one below it', () => {
    const p = clonePolicy(DEFAULT_POLICY);
    p.senior.urgent = 0;
    p.lead.high = 30;
    const problems = policyProblems(p);
    expect(problems.some((x) => x.startsWith('Senior, Urgent'))).toBe(true);
    expect(problems).toContain('Lead: High cannot be longer than Normal.');
  });

  it('reads a stored policy cell by cell and keeps the default where a cell is damaged', () => {
    expect(readPolicy(null)).toEqual({ policy: clonePolicy(DEFAULT_POLICY), problems: [] });
    expect(readPolicy({})).toEqual({ policy: clonePolicy(DEFAULT_POLICY), problems: [] });
    const r = readPolicy({ 'up-to-mid': { normal: 12, high: 'x' } });
    expect(r.policy['up-to-mid'].normal).toBe(12);
    expect(r.policy['up-to-mid'].high).toBe(DEFAULT_POLICY['up-to-mid'].high);
    expect(r.problems).toEqual(['Up to mid level, High: the stored value is not usable, so the default applies.']);
    expect(readPolicy(JSON.stringify({ senior: { normal: 18 } })).policy.senior.normal).toBe(18);
  });

  it('does not use a stored policy that breaks the ordering at all', () => {
    const r = readPolicy({ 'c-level': { urgent: 40 } });
    expect(r.policy).toEqual(clonePolicy(DEFAULT_POLICY));
    expect(r.problems.join(' ')).toContain('C level: Urgent cannot be longer than High.');
    expect(r.problems.join(' ')).toContain('the defaults apply');
  });

  it('takes a whole table from the owner\u2019s form or none of it', () => {
    const form = new Map<string, string>();
    for (const b of BANDS) for (const p of PRIORITIES) form.set(policyField(b, p), String(DEFAULT_POLICY[b][p]));
    expect(policyFromForm((n) => form.get(n)).policy).toEqual(clonePolicy(DEFAULT_POLICY));
    form.set(policyField('senior', 'normal'), '12.5');
    const bad = policyFromForm((n) => form.get(n));
    expect(bad.policy).toBeNull();
    expect(bad.problems[0]).toContain('Senior, Normal');
    form.set(policyField('senior', 'normal'), '9');
    const order = policyFromForm((n) => form.get(n));
    expect(order.policy).toBeNull();
    expect(order.problems).toContain('Senior: High cannot be longer than Normal.');
  });
});

describe('working days', () => {
  it('counts Monday to Friday and skips a holiday', () => {
    expect(weekdayOf('2026-12-26')).toBe(6);
    expect(weekdayOf(MON)).toBe(1);
    expect(isWorkingDay('2027-01-01', NONE)).toBe(true);
    expect(isWorkingDay('2027-01-01', new Set(['2027-01-01']))).toBe(false);
    expect(isWorkingDay('2027-01-02', NONE)).toBe(false);
  });

  it('puts the 15th working day after a Monday three weeks later, and a holiday pushes it a day', () => {
    expect(addWorkingDays(MON, 15, NONE)).toBe('2027-01-18');
    expect(addWorkingDays(MON, 15, new Set(['2027-01-01']))).toBe('2027-01-19');
    expect(addWorkingDays('2027-01-01', 1, NONE)).toBe('2027-01-04');
    expect(addWorkingDays('2026-12-26', 15, NONE)).toBe('2027-01-15');
  });

  it('counts the working days between two days, excluding the first', () => {
    expect(workingDaysAfter(MON, '2027-01-18', NONE)).toBe(15);
    expect(workingDaysAfter('2027-01-18', MON, NONE)).toBe(0);
    expect(workingDaysAfter('2027-01-15', '2027-01-18', NONE)).toBe(1);
  });

  it('gives up rather than hang on a calendar with no working day in reach', () => {
    const every = new Set<string>();
    const start = Date.parse(MON + 'T00:00:00Z');
    for (let i = 0; i < 1200; i++) every.add(new Date(start + i * 86400000).toISOString().slice(0, 10));
    expect(addWorkingDays(MON, 1, every)).toBeNull();
    expect(deadlineFor({ ...base, holidays: every })).toEqual({ timed: false, reason: 'calendar-too-long' });
  });

  it('only accepts real dates', () => {
    expect(isIsoDate('2027-02-28')).toBe(true);
    expect(isIsoDate('2027-02-30')).toBe(false);
    expect(isIsoDate('28/02/2027')).toBe(false);
    expect(formatDay('2027-01-18')).toBe('Mon 18 Jan 2027');
  });
});

const base = { submittedOn: MON, countFrom: null, level: 'Mid', priority: 'normal', extraDays: 0, policy: clonePolicy(DEFAULT_POLICY), holidays: NONE };

describe('one application\u2019s deadline', () => {
  it('gives a mid-level application 15 working days from the day it was submitted', () => {
    expect(deadlineFor(base)).toEqual({ timed: true, band: 'up-to-mid', priority: 'normal', days: 15, extraDays: 0, startOn: MON, deadlineOn: '2027-01-18' });
  });

  it('reads 28 for C level as working days, not calendar days', () => {
    const d = deadlineFor({ ...base, level: 'C-Level' });
    expect(d.timed && d.deadlineOn).toBe('2027-02-04');
    expect(d.timed && workingDaysAfter(MON, d.deadlineOn, NONE)).toBe(28);
  });

  it('shortens the window for an urgent posting and lengthens it by an owner\u2019s extension', () => {
    const urgent = deadlineFor({ ...base, priority: 'urgent' });
    expect(urgent.timed && [urgent.days, urgent.deadlineOn]).toEqual([7, '2027-01-06']);
    const extended = deadlineFor({ ...base, extraDays: 5 });
    expect(extended.timed && [extended.extraDays, extended.deadlineOn]).toEqual([5, '2027-01-25']);
    const capped = deadlineFor({ ...base, extraDays: 99 });
    expect(capped.timed && capped.extraDays).toBe(MAX_EXTRA_DAYS);
  });

  it('starts an application already waiting on the day the clock counts from', () => {
    const d = deadlineFor({ ...base, submittedOn: '2026-11-02', countFrom: MON });
    expect(d.timed && [d.startOn, d.deadlineOn]).toEqual([MON, '2027-01-18']);
    const later = deadlineFor({ ...base, submittedOn: '2027-01-01', countFrom: MON });
    expect(later.timed && later.startOn).toBe('2027-01-01');
  });

  it('treats an unknown priority as Normal and has no deadline for an unknown level or date', () => {
    const d = deadlineFor({ ...base, priority: 'whenever' });
    expect(d.timed && d.priority).toBe('normal');
    expect(deadlineFor({ ...base, level: 'Director' })).toEqual({ timed: false, reason: 'level-unknown' });
    expect(deadlineFor({ ...base, submittedOn: null })).toEqual({ timed: false, reason: 'date-unknown' });
  });
});

describe('where today stands', () => {
  it('reads on track, due soon, the last day and past the deadline in working days', () => {
    expect(deadlineState('2027-01-11', '2027-01-18', NONE)).toEqual({ state: 'on-track', workingDaysLeft: 5, workingDaysOver: 0 });
    expect(deadlineState('2027-01-13', '2027-01-18', NONE)).toEqual({ state: 'due-soon', workingDaysLeft: 3, workingDaysOver: 0 });
    expect(deadlineState('2027-01-18', '2027-01-18', NONE).state).toBe('due-today');
    expect(deadlineState('2027-01-20', '2027-01-18', NONE)).toEqual({ state: 'overdue', workingDaysLeft: 0, workingDaysOver: 2 });
    expect(deadlineState('2027-01-23', '2027-01-22', NONE).workingDaysOver).toBe(1);
  });
});

describe('whether the clock closes it', () => {
  const timed: Deadline = { timed: true, band: 'up-to-mid', priority: 'normal', days: 15, extraDays: 0, startOn: MON, deadlineOn: '2027-01-18' };
  const facts: ClosingFacts = { settingsRead: true, autoClose: true, holidaysRead: true, status: 'reviewing', archived: false, deleted: false, closedBefore: false, deadline: timed, today: '2027-01-19' };

  it('closes an open application the day after its deadline when the clock is on', () => {
    expect(decideClosing(facts)).toBe('close');
  });

  it('never closes on the deadline day itself', () => {
    expect(decideClosing({ ...facts, today: '2027-01-18' })).toBe('not-due');
  });

  it('closes nothing when the switch or the holiday calendar could not be read', () => {
    expect(decideClosing({ ...facts, settingsRead: false })).toBe('unknown');
    expect(decideClosing({ ...facts, holidaysRead: false })).toBe('unknown');
    expect(decideClosing({ ...facts, today: 'tomorrow' })).toBe('unknown');
  });

  it('leaves an outcome, an archived or deleted application, and one a person reopened', () => {
    for (const st of ['offer', 'hired', 'rejected', 'withdrawn', 'pending_payment']) expect(decideClosing({ ...facts, status: st })).toBe('not-open');
    expect(decideClosing({ ...facts, archived: true })).toBe('not-open');
    expect(decideClosing({ ...facts, deleted: true })).toBe('not-open');
    expect(decideClosing({ ...facts, closedBefore: true })).toBe('reopened');
  });

  it('reports what it would close when the owner has not switched it on', () => {
    expect(decideClosing({ ...facts, autoClose: false })).toBe('switched-off');
    expect(decideClosing({ ...facts, autoClose: false, today: '2027-01-12' })).toBe('not-due');
  });

  it('has nothing to close for an application without a deadline', () => {
    expect(decideClosing({ ...facts, deadline: { timed: false, reason: 'level-unknown' } })).toBe('untimed');
  });

  it('counts every open status, and only those', () => {
    expect(OPEN_STATUSES).toEqual(['submitted', 'reviewing', 'task_sent', 'interview']);
    for (const st of OPEN_STATUSES) expect(decideClosing({ ...facts, status: st })).toBe('close');
  });
});

describe('what people are told', () => {
  const d = { days: 15, extraDays: 0, band: 'up-to-mid' as const, deadlineOn: '2027-01-18' };

  it('tells the candidate it closed for time, not on merit, and escapes everything from the database', () => {
    const m = candidateEmail({ ...d, firstName: '<b>Asha</b>', roleTitle: 'QA & Test "Intern"' });
    expect(m.subject).toBe('Your EduRankAI application has been closed');
    expect(m.bodyHtml).toContain('Hi &lt;b&gt;Asha&lt;/b&gt;,');
    expect(m.bodyHtml).toContain('QA &amp; Test &quot;Intern&quot;');
    expect(m.bodyHtml).toContain('This is not an assessment of your application or of you');
    expect(m.bodyHtml).toContain('15 working days');
    expect(m.bodyHtml).toContain('Mon 18 Jan 2027');
    expect(m.bodyHtml).not.toMatch(/<b>Asha/);
  });

  it('leaves the reason in the thread, where the candidate\u2019s tracker sends them', () => {
    const t = threadNote({ ...d, extraDays: 5, band: 'senior' });
    expect(t).toContain('closed automatically');
    expect(t).toContain('senior position within 20 working days');
    expect(t).toContain('Mon 18 Jan 2027');
    expect(t).toContain('reply here and a person will read it');
  });

  it('says on the admin screen when it must be decided, and what happens after', () => {
    const timed: Deadline = { timed: true, band: 'lead', priority: 'high', days: 18, extraDays: 0, startOn: MON, deadlineOn: '2027-01-21' };
    expect(deadlineLine(timed, { state: 'on-track', workingDaysLeft: 6, workingDaysOver: 0 }, true)).toBe('Decide by Thu 21 Jan 2027 (18 working days, Lead, High priority). 6 working days left.');
    expect(deadlineLine(timed, { state: 'overdue', workingDaysLeft: 0, workingDaysOver: 1 }, true)).toContain('The clock will close it unless an outcome is recorded first.');
    expect(deadlineLine(timed, { state: 'overdue', workingDaysLeft: 0, workingDaysOver: 2 }, false)).toContain('The clock is switched off, so nothing closes it.');
    expect(deadlineLine({ timed: false, reason: 'level-unknown' }, null, true)).toContain('Set the role');
  });

  it('writes no emoji and escapes every character that matters in HTML', () => {
    const all = JSON.stringify([candidateEmail({ ...d, firstName: 'A', roleTitle: 'B' }), threadNote(d)]);
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });
});

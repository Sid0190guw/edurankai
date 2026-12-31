// src/lib/task-time-request-rule.test.ts — asking for more time on a task, as rules. No database, no clock.
import { describe, it, expect } from 'vitest';
import {
  ASK_FIELDS,
  ASK_DUE_MAX_DAYS,
  APPROVED_CHANGE_REASON,
  addDays,
  askPhrases,
  askWords,
  baselineMatches,
  checkDecisionNote,
  checkTimeAsk,
  dayWords,
  isoDay,
  latestDueOn,
  readTimeAskForm,
  type AskBaseline,
} from './task-time-request-rule';
import { MAX_ALLOWED_US, TIME_UNITS, US_PER_HOUR, US_PER_DAY, US_PER_MINUTE } from './task-duration-rule';

const TODAY = '2027-01-04';
const B3H: AskBaseline = { us: 3 * US_PER_HOUR, exception: null, dueOn: '2027-01-05' };

/** A form getter over a plain object, '' for anything absent, as FormData reads through the pages. */
const form = (o: { [k: string]: string }) => (field: string): string => (field in o ? o[field] : '');

describe('days', () => {
  it('reads only real calendar days, written YYYY-MM-DD', () => {
    expect(isoDay('2027-01-05')).toBe('2027-01-05');
    expect(isoDay(' 2028-02-29 ')).toBe('2028-02-29');
    for (const bad of ['2027-02-29', '2027-13-01', '2027-1-5', '05/01/2027', '2027-01-05T00:00:00Z', '', 'tomorrow', null, undefined]) {
      expect(isoDay(bad as any), String(bad)).toBeNull();
    }
  });

  it('counts days across months and years, and writes a day in words', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(dayWords('2027-01-05')).toBe('5 January 2027');
    expect(dayWords('2027-12-31')).toBe('31 December 2027');
    expect(dayWords('not a day')).toBe('');
    expect(dayWords(null)).toBe('');
  });

  it('bounds a due date asked for by the later of the due date and today', () => {
    expect(latestDueOn('2027-01-05', TODAY)).toBe(addDays('2027-01-05', ASK_DUE_MAX_DAYS));
    // Already overdue: the bound runs from today, not from a date in the past.
    expect(latestDueOn('2026-12-01', TODAY)).toBe(addDays(TODAY, ASK_DUE_MAX_DAYS));
    expect(ASK_DUE_MAX_DAYS).toBe(365);
  });
});

describe('reading the form', () => {
  it('reads a longer time allowed from the time allowed\'s own fields, to the microsecond', () => {
    const fields: { [k: string]: string } = { [ASK_FIELDS.reason]: 'The review found two more cases.' };
    for (const u of TIME_UNITS) fields[u.field] = u.key === 'hours' ? '5' : (u.key === 'microseconds' ? '250' : '');
    const r = readTimeAskForm(form(fields));
    expect(r).toEqual({ ok: true, ask: { us: 5 * US_PER_HOUR + 250, dueOn: null, reason: 'The review found two more cases.' } });
  });

  it('reads a later due date alone, and parts holding only zeros as no longer time asked', () => {
    const r = readTimeAskForm(form({ time_hours: '0', time_minutes: '000', [ASK_FIELDS.dueOn]: '2027-01-12', [ASK_FIELDS.reason]: 'Waiting on access.' }));
    expect(r).toEqual({ ok: true, ask: { us: null, dueOn: '2027-01-12', reason: 'Waiting on access.' } });
  });

  it('reads both together', () => {
    const r = readTimeAskForm(form({ time_days: '1', [ASK_FIELDS.dueOn]: '2027-01-12', [ASK_FIELDS.reason]: 'Scope grew.' }));
    expect(r).toEqual({ ok: true, ask: { us: US_PER_DAY, dueOn: '2027-01-12', reason: 'Scope grew.' } });
  });

  it('refuses nothing asked, a part that is not a whole number, too long, a day that is not one, and a short reason', () => {
    expect(readTimeAskForm(form({ [ASK_FIELDS.reason]: 'Because of the audit.' }))).toEqual({
      ok: false, error: 'Say what you need: a longer time allowed, a later due date, or both.',
    });
    for (const bad of ['1.5', '-2', '1e3', 'three']) {
      const r = readTimeAskForm(form({ time_hours: bad, [ASK_FIELDS.reason]: 'Because of the audit.' }));
      expect(r.ok, bad).toBe(false);
      expect((r as any).error, bad).toMatch(/whole number/);
    }
    const long = readTimeAskForm(form({ time_days: '366', [ASK_FIELDS.reason]: 'Because of the audit.' }));
    expect(long).toEqual({ ok: false, error: expect.stringMatching(/at most 365 days/) });
    expect(readTimeAskForm(form({ [ASK_FIELDS.dueOn]: '2027-02-30', [ASK_FIELDS.reason]: 'Because of the audit.' }))).toEqual({
      ok: false, error: 'That due date is not a date. Pick one from the calendar.',
    });
    expect(readTimeAskForm(form({ time_hours: '5', [ASK_FIELDS.reason]: ' abc ' }))).toEqual({
      ok: false, error: 'Say why more time is needed, in a few words. The person who decides will read it.',
    });
  });

  it('cleans the reason as every reason about the time allowed is cleaned', () => {
    const nul = String.fromCharCode(0);
    const r = readTimeAskForm(form({ time_hours: '5', [ASK_FIELDS.reason]: '  Two more' + nul + ' cases.  ' }));
    expect(r).toEqual({ ok: true, ask: { us: 5 * US_PER_HOUR, dueOn: null, reason: 'Two more cases.' } });
    const huge = readTimeAskForm(form({ time_hours: '5', [ASK_FIELDS.reason]: 'x'.repeat(5000) }));
    expect(huge.ok && huge.ask.reason.length).toBe(2000);
  });
});

describe('judging a request against the task', () => {
  it('accepts more time than now, a later date, or both', () => {
    expect(checkTimeAsk({ us: 5 * US_PER_HOUR, reason: 'Scope grew.' }, B3H, TODAY)).toEqual({
      ok: true, ask: { us: 5 * US_PER_HOUR, dueOn: null, reason: 'Scope grew.' },
    });
    expect(checkTimeAsk({ dueOn: '2027-01-06', reason: 'Scope grew.' }, B3H, TODAY)).toEqual({
      ok: true, ask: { us: null, dueOn: '2027-01-06', reason: 'Scope grew.' },
    });
    expect(checkTimeAsk({ us: 3 * US_PER_HOUR + 1, dueOn: '2027-01-06', reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(true);
  });

  it('refuses the same time or less, by one microsecond, and more than the longest time allowed', () => {
    const same = checkTimeAsk({ us: 3 * US_PER_HOUR, reason: 'Scope grew.' }, B3H, TODAY);
    expect(same).toEqual({ ok: false, error: 'Ask for more than the time allowed now, which is 3 hours.' });
    expect(checkTimeAsk({ us: 3 * US_PER_HOUR - 1, reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(false);
    expect(checkTimeAsk({ us: MAX_ALLOWED_US, reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(true);
    expect(checkTimeAsk({ us: MAX_ALLOWED_US + 1, reason: 'Scope grew.' }, B3H, TODAY)).toEqual({
      ok: false, error: expect.stringMatching(/at most 365 days/),
    });
  });

  it('has no time allowed to extend on a task with no set time or with none set yet, and says which', () => {
    const none = checkTimeAsk({ us: 5 * US_PER_HOUR, reason: 'Scope grew.' }, { us: null, exception: null, dueOn: '2027-01-05' }, TODAY);
    expect(none.ok).toBe(false);
    expect((none as any).error).toMatch(/no time allowed set yet/);
    const exc = checkTimeAsk({ us: 5 * US_PER_HOUR, reason: 'Scope grew.' }, { us: null, exception: 'Ongoing cover', dueOn: '2027-01-05' }, TODAY);
    expect((exc as any).error).toMatch(/no set time/);
    // A later due date may still be asked for on either.
    expect(checkTimeAsk({ dueOn: '2027-01-06', reason: 'Scope grew.' }, { us: null, exception: 'Ongoing cover', dueOn: '2027-01-05' }, TODAY).ok).toBe(true);
  });

  it('moves a due date only where there is one, only later, never before today, and within the bound', () => {
    const noDue = checkTimeAsk({ dueOn: '2027-01-06', reason: 'Scope grew.' }, { us: 3 * US_PER_HOUR, exception: null, dueOn: null }, TODAY);
    expect(noDue).toEqual({ ok: false, error: 'This task has no due date, so there is none to move.' });
    expect(checkTimeAsk({ dueOn: '2027-01-05', reason: 'Scope grew.' }, B3H, TODAY)).toEqual({
      ok: false, error: 'Ask for a date after the one it is due now, 5 January 2027.',
    });
    expect(checkTimeAsk({ dueOn: '2027-01-04', reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(false);
    // Overdue since December: a date after the due date but before today is refused, today is accepted.
    const overdue: AskBaseline = { us: null, exception: null, dueOn: '2026-12-20' };
    expect(checkTimeAsk({ dueOn: '2027-01-03', reason: 'Scope grew.' }, overdue, TODAY)).toEqual({ ok: false, error: 'Ask for a date from today on.' });
    expect(checkTimeAsk({ dueOn: TODAY, reason: 'Scope grew.' }, overdue, TODAY).ok).toBe(true);
    const last = latestDueOn('2027-01-05', TODAY);
    expect(checkTimeAsk({ dueOn: last, reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(true);
    const past = checkTimeAsk({ dueOn: addDays(last, 1), reason: 'Scope grew.' }, B3H, TODAY);
    expect(past.ok).toBe(false);
    expect((past as any).error).toContain(dayWords(last));
  });

  it('holds a request from a caller other than the form to the same rules', () => {
    for (const us of ['18000000000', 1.5, -1, 0, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(checkTimeAsk({ us: us as any, reason: 'Scope grew.' }, B3H, TODAY), String(us)).toEqual({
        ok: false, error: 'Give the longer time allowed as a whole number of microseconds.',
      });
    }
    expect(checkTimeAsk({ dueOn: '2027-1-6', reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(false);
    expect(checkTimeAsk({ reason: 'Scope grew.' }, B3H, TODAY).ok).toBe(false);
    expect(checkTimeAsk(null, B3H, TODAY).ok).toBe(false);
    expect(checkTimeAsk({ us: 5 * US_PER_HOUR, reason: 'abc' }, B3H, TODAY).ok).toBe(false);
    expect(checkTimeAsk({ us: 5 * US_PER_HOUR }, B3H, TODAY).ok).toBe(false);
  });
});

describe('the task still carrying what was asked against', () => {
  it('matches only when the time allowed, the no-set-time reason and the due date are all the same', () => {
    expect(baselineMatches(B3H, { ...B3H })).toBe(true);
    expect(baselineMatches(B3H, { ...B3H, us: 3 * US_PER_HOUR + 1 })).toBe(false);
    expect(baselineMatches(B3H, { ...B3H, dueOn: '2027-01-06' })).toBe(false);
    expect(baselineMatches(B3H, { ...B3H, dueOn: null })).toBe(false);
    expect(baselineMatches({ us: null, exception: 'Cover', dueOn: null }, { us: null, exception: 'Cover', dueOn: null })).toBe(true);
    expect(baselineMatches({ us: null, exception: 'Cover', dueOn: null }, { us: null, exception: 'Other', dueOn: null })).toBe(false);
    expect(baselineMatches({ us: null, exception: null, dueOn: null }, { us: null, exception: 'Cover', dueOn: null })).toBe(false);
  });
});

describe('in words', () => {
  it('says what was asked against what it was', () => {
    expect(askPhrases({ us: 5 * US_PER_HOUR, dueOn: null }, B3H)).toEqual(['5 hours instead of 3 hours']);
    expect(askPhrases({ us: null, dueOn: '2027-01-10' }, B3H)).toEqual(['due 10 January 2027 instead of 5 January 2027']);
    expect(askWords({ us: 5 * US_PER_HOUR + 30 * US_PER_MINUTE, dueOn: '2027-01-10' }, B3H))
      .toBe('5 hours and 30 minutes instead of 3 hours, and due 10 January 2027 instead of 5 January 2027');
    // Nothing to say it was instead of: just what was asked.
    expect(askWords({ us: null, dueOn: '2027-01-10' }, { us: null, exception: null, dueOn: null })).toBe('due 10 January 2027');
    expect(askWords({ us: null, dueOn: null }, B3H)).toBe('');
  });
});

describe('a decider\'s note', () => {
  it('is needed to decline and optional to approve, and is cleaned', () => {
    expect(checkDecisionNote('decline', '')).toEqual({
      ok: false, error: 'Say why the request is declined, in a few words. The person who asked will read it.',
    });
    expect(checkDecisionNote('decline', ' no ')).toEqual({ ok: false, error: expect.any(String) });
    expect(checkDecisionNote('decline', 'Budget is fixed this quarter.')).toEqual({ ok: true, note: 'Budget is fixed this quarter.' });
    expect(checkDecisionNote('approve', '')).toEqual({ ok: true, note: null });
    expect(checkDecisionNote('approve', null)).toEqual({ ok: true, note: null });
    expect(checkDecisionNote('approve', ' ok ')).toEqual({ ok: true, note: 'ok' });
    expect(checkDecisionNote('approve', 'y'.repeat(3000))).toEqual({ ok: true, note: 'y'.repeat(2000) });
  });

  it('writes a fixed sentence into the record everyone on the task reads, never the asker\'s reason', () => {
    expect(APPROVED_CHANGE_REASON).toBe('A request for more time was approved.');
  });
});

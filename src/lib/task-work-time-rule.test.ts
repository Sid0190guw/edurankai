// The time worked on a task, as rules: no database and no clock. Who may record on which task, and what
// overlaps what, are the engine's (src/lib/employee-tasks-work-time.test.ts).
import { describe, it, expect } from 'vitest';
import {
  WORK_FIELDS,
  WORK_TIME_ZONE,
  WORK_ZONE_OFFSET,
  atWords,
  checkHandEntry,
  checkVoidReason,
  clockOf,
  dayOfInstant,
  hourMinute,
  indiaInstant,
  leftWords,
  readHandEntryForm,
  spanWords,
  timeLeft,
  workedWords,
} from './task-work-time-rule';
import { US_PER_DAY, US_PER_HOUR, US_PER_MINUTE, US_PER_SECOND } from './task-duration-rule';

const NUL = String.fromCharCode(0);
const NOW = { todayIso: '2027-01-04', nowHm: '15:30' };
const form = (o: Record<string, string>) => (f: string) => (o[f] === undefined ? '' : o[f]);

describe('the fields and the zone', () => {
  it('names every field once, and reads times in India, at a fixed offset', () => {
    const names = Object.values(WORK_FIELDS);
    expect(new Set(names).size).toBe(names.length);
    expect(WORK_FIELDS).toEqual({
      day: 'work_day', from: 'work_from', to: 'work_to', note: 'work_note', entryId: 'entry_id', voidReason: 'void_reason',
    });
    expect(WORK_TIME_ZONE).toBe('Asia/Kolkata');
    expect(WORK_ZONE_OFFSET).toBe('+05:30');
  });
});

describe('times of day', () => {
  it('reads HH:MM, and drops the :00 seconds a browser may add', () => {
    expect(hourMinute('09:30')).toBe('09:30');
    expect(hourMinute(' 00:00 ')).toBe('00:00');
    expect(hourMinute('23:59')).toBe('23:59');
    expect(hourMinute('09:30:00')).toBe('09:30');
  });

  it('refuses anything that is not a time of day', () => {
    for (const v of ['24:00', '9:30', '09:60', '09:30:15', '0930', '09.30', '', null, undefined, 930, 'noon', '-01:00']) {
      expect(hourMinute(v), String(v)).toBeNull();
    }
  });

  it('turns a day and a time in India into an instant at its offset, which is the same instant in UTC', () => {
    expect(indiaInstant('2027-01-04', '09:30')).toBe('2027-01-04T09:30:00+05:30');
    expect(new Date(indiaInstant('2027-01-04', '09:30')).toISOString()).toBe('2027-01-04T04:00:00.000Z');
    expect(new Date(indiaInstant('2027-01-04', '00:00')).toISOString()).toBe('2027-01-03T18:30:00.000Z');
  });

  it('says what time and day an instant is in India, whichever way the driver handed it back', () => {
    expect(clockOf('2027-01-04T04:00:00.000Z')).toBe('09:30');
    expect(clockOf('2027-01-04 04:00:00.123456+00')).toBe('09:30');
    expect(clockOf('2027-01-04 09:30:00+05:30')).toBe('09:30');
    expect(clockOf(new Date('2027-01-03T18:30:00Z'))).toBe('00:00');
    expect(dayOfInstant('2027-01-03T18:30:00Z')).toBe('2027-01-04');
    expect(dayOfInstant('2027-01-03 18:29:59+00')).toBe('2027-01-03');
    for (const v of ['', null, undefined, 'not a time']) {
      expect(clockOf(v)).toBe('');
      expect(dayOfInstant(v)).toBe('');
    }
  });
});

describe('when, in words', () => {
  const TODAY = '2027-01-04';

  it('says the time and the day in India: today, another day this year, or a day in another year', () => {
    expect(atWords('2027-01-04T04:00:00Z', TODAY)).toBe('09:30 today');
    expect(atWords('2027-01-03T18:30:00Z', TODAY)).toBe('00:00 today');
    expect(atWords('2027-01-03T18:29:00Z', TODAY)).toBe('23:59 on 3 Jan');
    expect(atWords('2027-12-31 04:00:00+00', TODAY)).toBe('09:30 on 31 Dec');
    expect(atWords('2026-12-31T04:00:00Z', TODAY)).toBe('09:30 on 31 Dec 2026');
    // Without a usable today nothing is "today", and every year is said.
    expect(atWords('2027-01-04T04:00:00Z', 'not a day')).toBe('09:30 on 4 Jan 2027');
    for (const v of ['', null, undefined, 'not a time']) expect(atWords(v, TODAY)).toBe('');
  });

  it('says a stretch on one day once, one that ran past midnight with both days, and a running one from its start', () => {
    expect(spanWords('2027-01-04T04:00:00Z', '2027-01-04T05:30:00Z', TODAY)).toBe('09:30 to 11:00 today');
    expect(spanWords('2027-01-02T04:00:00Z', '2027-01-02 05:30:00+00', TODAY)).toBe('09:30 to 11:00 on 2 Jan');
    expect(spanWords('2027-01-03T17:40:00Z', '2027-01-03T19:10:00Z', TODAY)).toBe('23:10 on 3 Jan to 00:40 today');
    expect(spanWords('2026-12-31T17:40:00Z', '2026-12-31T19:10:00Z', TODAY)).toBe('23:10 on 31 Dec 2026 to 00:40 on 1 Jan');
    expect(spanWords('2027-01-04T04:00:00Z', null, TODAY)).toBe('from 09:30 today');
    expect(spanWords('2027-01-04T04:00:00Z', '', TODAY)).toBe('from 09:30 today');
    expect(spanWords('', '2027-01-04T05:30:00Z', TODAY)).toBe('');
  });
});

describe('reading a hand entry from the form', () => {
  it('reads the day, the two times and the note by the rule\'s own field names', () => {
    const r = readHandEntryForm(form({ work_day: '2027-01-04', work_from: '09:30', work_to: '11:00:00', work_note: ' Notes ' }));
    expect(r).toEqual({ ok: true, entry: { day: '2027-01-04', from: '09:30', to: '11:00', note: ' Notes ' } });
  });

  it('refuses a day that is not one, and a time that is not one, in their own words', () => {
    const noDay = readHandEntryForm(form({ work_day: '2027-02-30', work_from: '09:30', work_to: '11:00' }));
    expect(noDay).toEqual({ ok: false, error: 'Pick the day the work was done from the calendar.' });
    const noTime = readHandEntryForm(form({ work_day: '2027-01-04', work_from: '09:30', work_to: '' }));
    expect(noTime).toEqual({ ok: false, error: 'Give the start and the end as times of day, such as 09:30 and 11:00.' });
    expect(readHandEntryForm(form({})).ok).toBe(false);
  });
});

describe('judging a hand entry', () => {
  const entry = (o: any = {}) => ({ day: '2027-01-03', from: '09:30', to: '11:00', note: '', ...o });

  it('accepts a span on an earlier day, as instants at the India offset, a whole number of minutes long', () => {
    const r = checkHandEntry(entry(), { ...NOW, createdDay: '2027-01-01' });
    expect(r).toEqual({
      ok: true,
      span: {
        day: '2027-01-03', from: '09:30', to: '11:00',
        startIso: '2027-01-03T09:30:00+05:30', endIso: '2027-01-03T11:00:00+05:30',
        us: 90 * US_PER_MINUTE, note: null,
      },
    });
    const one = checkHandEntry(entry({ from: '23:58', to: '23:59' }), NOW);
    expect(one.ok && one.span.us).toBe(US_PER_MINUTE);
    const longest = checkHandEntry(entry({ from: '00:00', to: '23:59' }), NOW);
    expect(longest.ok && longest.span.us).toBe(US_PER_DAY - US_PER_MINUTE);
  });

  it('needs the end after the start: the same minute, or an end before the start, is refused', () => {
    const msg = 'The end has to be after the start, on the same day. Work that ran past midnight is two entries, one for each day.';
    expect(checkHandEntry(entry({ from: '10:00', to: '10:00' }), NOW)).toEqual({ ok: false, error: msg });
    expect(checkHandEntry(entry({ from: '22:00', to: '01:00' }), NOW)).toEqual({ ok: false, error: msg });
  });

  it('takes nothing on a later day than today, and nothing today that ends later than now', () => {
    expect(checkHandEntry(entry({ day: '2027-01-05' }), NOW)).toEqual({
      ok: false, error: 'Time can be entered for today or an earlier day, once it has been worked.',
    });
    expect(checkHandEntry(entry({ day: '2027-01-04', from: '14:00', to: '15:31' }), NOW)).toEqual({
      ok: false, error: 'That ends later than now. Time can be entered once it has been worked.',
    });
    const upToNow = checkHandEntry(entry({ day: '2027-01-04', from: '14:00', to: '15:30' }), NOW);
    expect(upToNow.ok).toBe(true);
    // Without a usable today or time now, nothing is taken: the rule cannot tell what is in the future.
    expect(checkHandEntry(entry(), { todayIso: '', nowHm: '15:30' }).ok).toBe(false);
    expect(checkHandEntry(entry({ day: '2027-01-04', from: '09:00', to: '10:00' }), { todayIso: '2027-01-04', nowHm: '' }).ok).toBe(false);
  });

  it('takes nothing before the day the task was created, and says which day that was', () => {
    expect(checkHandEntry(entry({ day: '2026-12-31' }), { ...NOW, createdDay: '2027-01-01' })).toEqual({
      ok: false, error: 'This task was created on 1 January 2027. Time can be entered from that day on.',
    });
    expect(checkHandEntry(entry({ day: '2027-01-01' }), { ...NOW, createdDay: '2027-01-01' }).ok).toBe(true);
    // No creation day known: the database's own check is the only one.
    expect(checkHandEntry(entry({ day: '2020-01-01' }), { ...NOW, createdDay: null }).ok).toBe(true);
  });

  it('cleans the note as every note about time is, and keeps it optional', () => {
    const r = checkHandEntry(entry({ note: '  On the train' + NUL + ', no signal  ' }), NOW);
    expect(r.ok && r.span.note).toBe('On the train, no signal');
    const long = checkHandEntry(entry({ note: 'x'.repeat(2500) }), NOW);
    expect(long.ok && long.span.note!.length).toBe(2000);
    const blank = checkHandEntry(entry({ note: '   ' }), NOW);
    expect(blank.ok && blank.span.note).toBeNull();
  });

  it('holds an entry from a caller other than the form to the same rules', () => {
    expect(checkHandEntry(null, NOW).ok).toBe(false);
    expect(checkHandEntry({ day: '2027-01-03', from: 930, to: '11:00' }, NOW).ok).toBe(false);
    expect(checkHandEntry({ day: '03/01/2027', from: '09:30', to: '11:00' }, NOW).ok).toBe(false);
  });
});

describe('the time worked and the time left, in words', () => {
  it('says time worked to the minute, and anything under a minute as such', () => {
    expect(workedWords(80 * US_PER_MINUTE + 13 * US_PER_SECOND + 482_113)).toBe('1 hour and 20 minutes');
    expect(workedWords(2 * US_PER_DAY + 3 * US_PER_HOUR + 5 * US_PER_MINUTE)).toBe('2 days, 3 hours and 5 minutes');
    expect(workedWords(US_PER_MINUTE)).toBe('1 minute');
    expect(workedWords(US_PER_MINUTE - 1)).toBe('less than a minute');
    expect(workedWords(1)).toBe('less than a minute');
    for (const v of [0, -5, null, undefined, NaN]) expect(workedWords(v as any)).toBe('');
  });

  it('takes the time recorded from the time allowed, and says what is left, used up or over, plainly', () => {
    const allowed = 3 * US_PER_HOUR;
    expect(timeLeft(allowed, 0)).toEqual({ kind: 'left', us: allowed });
    expect(timeLeft(allowed, US_PER_HOUR)).toEqual({ kind: 'left', us: 2 * US_PER_HOUR });
    expect(timeLeft(allowed, allowed)).toEqual({ kind: 'used', us: 0 });
    expect(timeLeft(allowed, allowed + 25 * US_PER_MINUTE)).toEqual({ kind: 'over', us: 25 * US_PER_MINUTE });
    expect(leftWords(timeLeft(allowed, US_PER_HOUR)!)).toBe('2 hours left of the time allowed.');
    expect(leftWords(timeLeft(allowed, allowed)!)).toBe('All of the time allowed has been recorded.');
    expect(leftWords(timeLeft(allowed, allowed + 25 * US_PER_MINUTE)!)).toBe('More has been recorded than the time allowed, by 25 minutes.');
    // A sentence of its own on the page, so it starts with a capital whatever the length says.
    expect(leftWords(timeLeft(allowed, allowed - 1)!)).toBe('Less than a minute left of the time allowed.');
  });

  it('has nothing to count down from without a time allowed, and reads a total that is not one as nothing', () => {
    for (const v of [null, undefined, 0, -1, 1.5, NaN]) expect(timeLeft(v as any, 10)).toBeNull();
    expect(timeLeft(US_PER_HOUR, null)).toEqual({ kind: 'left', us: US_PER_HOUR });
    expect(timeLeft(US_PER_HOUR, -5)).toEqual({ kind: 'left', us: US_PER_HOUR });
    expect(timeLeft(US_PER_HOUR, 0.5)).toEqual({ kind: 'left', us: US_PER_HOUR });
  });
});

describe('voiding an entry', () => {
  it('needs a reason of five characters or more, cleaned', () => {
    expect(checkVoidReason('  Left it running' + NUL + ' over lunch ')).toEqual({ ok: true, reason: 'Left it running over lunch' });
    const msg = 'Say why this entry is being voided, in a few words. It stays in the record, struck through, with your reason.';
    expect(checkVoidReason('oops')).toEqual({ ok: false, error: msg });
    expect(checkVoidReason('')).toEqual({ ok: false, error: msg });
    expect(checkVoidReason(null)).toEqual({ ok: false, error: msg });
    expect(checkVoidReason('x'.repeat(3000))).toEqual({ ok: true, reason: 'x'.repeat(2000) });
  });
});

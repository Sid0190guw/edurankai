// src/lib/task-duration-rule.test.ts — the time allowed for a task as numbers and as words. No database.
import { describe, it, expect } from 'vitest';
import {
  MAX_ALLOWED_DAYS,
  MAX_ALLOWED_US,
  TIME_FIELDS,
  TIME_REASON_MAX,
  TIME_REASON_MIN,
  TIME_UNITS,
  US_PER_DAY,
  US_PER_HOUR,
  US_PER_MINUTE,
  US_PER_MS,
  US_PER_SECOND,
  changeReasonError,
  checkTimeChoice,
  cleanTimeReason,
  emptyTimeValues,
  formatTimeAllowed,
  parseStoredUs,
  partsToUs,
  readTimeChoice,
  sameTime,
  timeFormValues,
  timeIsSet,
  timeValuesFrom,
  usToParts,
} from './task-duration-rule';

/** A form, as the readers see one: a field's value, or '' when it is absent. */
const form = (fields: Record<string, string>) => (name: string) => (name in fields ? fields[name] : '');

// The directive's own example, I.4.2: "1 day, 3 hours, 15 minutes, 2 seconds and 250 microseconds."
const EXAMPLE_US = US_PER_DAY + 3 * US_PER_HOUR + 15 * US_PER_MINUTE + 2 * US_PER_SECOND + 250;

describe('the units', () => {
  it('are whole microseconds, largest first', () => {
    expect(US_PER_MS).toBe(1_000);
    expect(US_PER_SECOND).toBe(1_000_000);
    expect(US_PER_MINUTE).toBe(60_000_000);
    expect(US_PER_HOUR).toBe(3_600_000_000);
    expect(US_PER_DAY).toBe(86_400_000_000);
    expect(TIME_UNITS.map((u) => u.us)).toEqual([US_PER_DAY, US_PER_HOUR, US_PER_MINUTE, US_PER_SECOND, US_PER_MS, 1]);
    expect(TIME_UNITS.map((u) => u.field)).toEqual(['time_days', 'time_hours', 'time_minutes', 'time_seconds', 'time_ms', 'time_us']);
  });

  it('keep the longest time allowed exactly representable as a number', () => {
    expect(MAX_ALLOWED_DAYS).toBe(365);
    expect(MAX_ALLOWED_US).toBe(365 * 86_400_000_000);
    expect(Number.isSafeInteger(MAX_ALLOWED_US)).toBe(true);
    expect(MAX_ALLOWED_US).toBeLessThan(Number.MAX_SAFE_INTEGER / 100);
  });
});

describe('partsToUs', () => {
  it('reads the directive example to the microsecond', () => {
    expect(partsToUs({ days: '1', hours: '3', minutes: '15', seconds: '2', microseconds: '250' })).toEqual({ ok: true, us: EXAMPLE_US });
    expect(EXAMPLE_US).toBe(98_102_000_250);
  });

  it('reads empty parts as zero and trims spaces', () => {
    expect(partsToUs({ hours: ' 3 ' })).toEqual({ ok: true, us: 3 * US_PER_HOUR });
    expect(partsToUs({ days: '', hours: '', minutes: '90' })).toEqual({ ok: true, us: 90 * US_PER_MINUTE });
    expect(partsToUs({ milliseconds: '1500' })).toEqual({ ok: true, us: 1_500_000 });
    expect(partsToUs({ microseconds: '1' })).toEqual({ ok: true, us: 1 });
  });

  it('refuses nothing at all, and zero', () => {
    for (const parts of [{}, { hours: '' }, { hours: '0', minutes: '00' }]) {
      const r = partsToUs(parts);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/Give the time allowed/);
    }
  });

  it('refuses anything that is not a whole number, without guessing', () => {
    for (const bad of ['1.5', '-2', '+3', '3h', 'three', '1e3', '0x10', '1,000', '1 000']) {
      const r = partsToUs({ hours: bad });
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/whole number/);
    }
  });

  it('allows exactly the longest time and refuses one microsecond more', () => {
    expect(partsToUs({ days: '365' })).toEqual({ ok: true, us: MAX_ALLOWED_US });
    const over = partsToUs({ days: '365', microseconds: '1' });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toMatch(/at most 365 days/);
    expect(partsToUs({ hours: String(365 * 24 + 1) }).ok).toBe(false);
  });

  it('refuses a part typed with too many digits as too long, without losing precision or throwing', () => {
    const r = partsToUs({ microseconds: '9'.repeat(40) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/at most/);
    // Leading zeros are not digits that count.
    expect(partsToUs({ hours: '0'.repeat(30) + '2' })).toEqual({ ok: true, us: 2 * US_PER_HOUR });
  });
});

describe('usToParts and formatTimeAllowed', () => {
  it('write the directive example back in its own words', () => {
    expect(usToParts(EXAMPLE_US)).toEqual({ days: 1, hours: 3, minutes: 15, seconds: 2, milliseconds: 0, microseconds: 250 });
    expect(formatTimeAllowed(EXAMPLE_US)).toBe('1 day, 3 hours, 15 minutes, 2 seconds and 250 microseconds');
  });

  it('normalise what was typed into the largest units', () => {
    expect(formatTimeAllowed(90 * US_PER_MINUTE)).toBe('1 hour and 30 minutes');
    expect(formatTimeAllowed(3 * US_PER_HOUR)).toBe('3 hours');
    expect(formatTimeAllowed(US_PER_MINUTE)).toBe('1 minute');
    expect(formatTimeAllowed(1_500_000)).toBe('1 second and 500 milliseconds');
    expect(formatTimeAllowed(2 * US_PER_DAY + 1)).toBe('2 days and 1 microsecond');
    expect(formatTimeAllowed(MAX_ALLOWED_US)).toBe('365 days');
  });

  it('say nothing for a value that is not a positive whole number', () => {
    for (const v of [0, -1, 1.5, NaN, null, undefined, Infinity]) expect(formatTimeAllowed(v as any)).toBe('');
  });

  it('round-trip every unit', () => {
    for (const unit of TIME_UNITS) {
      const parts: any = {};
      parts[unit.key] = '7';
      const r = partsToUs(parts);
      expect(r).toEqual({ ok: true, us: 7 * unit.us });
      expect(formatTimeAllowed(7 * unit.us)).toBe('7 ' + unit.many);
    }
  });
});

describe('parseStoredUs', () => {
  it('reads a BIGINT however the driver hands it back', () => {
    expect(parseStoredUs('98102000250')).toBe(EXAMPLE_US);
    expect(parseStoredUs(98102000250)).toBe(EXAMPLE_US);
    expect(parseStoredUs(BigInt('98102000250'))).toBe(EXAMPLE_US);
  });

  it('reads anything else as nothing set', () => {
    for (const v of [null, undefined, '', '0', 0, -5, '-5', '1.5', 'abc', BigInt(0), BigInt('9007199254740993'), '9007199254740993', {}]) {
      expect(parseStoredUs(v as any)).toBeNull();
    }
  });
});

describe('cleanTimeReason', () => {
  it('trims, drops NUL characters a Postgres text value refuses, and stops at the limit', () => {
    expect(cleanTimeReason('  waiting on vendor  ')).toBe('waiting on vendor');
    expect(cleanTimeReason('a' + String.fromCharCode(0) + 'b')).toBe('ab');
    expect(cleanTimeReason('x'.repeat(TIME_REASON_MAX + 50))).toHaveLength(TIME_REASON_MAX);
    expect(cleanTimeReason(null)).toBe('');
    expect(cleanTimeReason(undefined)).toBe('');
  });
});

describe('readTimeChoice', () => {
  it('reads a duration from the parts when No set time is not chosen', () => {
    expect(readTimeChoice(form({ time_mode: 'set', time_hours: '3' }))).toEqual({ ok: true, choice: { kind: 'duration', us: 3 * US_PER_HOUR } });
    // No mode at all means the parts.
    expect(readTimeChoice(form({ time_days: '1', time_hours: '3', time_minutes: '15', time_seconds: '2', time_us: '250' })))
      .toEqual({ ok: true, choice: { kind: 'duration', us: EXAMPLE_US } });
  });

  it('ignores a reason typed into the other box when a duration is chosen', () => {
    expect(readTimeChoice(form({ time_mode: 'set', time_minutes: '45', time_exception: 'typed and abandoned' })))
      .toEqual({ ok: true, choice: { kind: 'duration', us: 45 * US_PER_MINUTE } });
  });

  it('reads No set time with its reason, and ignores the parts', () => {
    expect(readTimeChoice(form({ time_mode: 'none', time_hours: '3', time_exception: ' Ongoing cover ' })))
      .toEqual({ ok: true, choice: { kind: 'exception', reason: 'Ongoing cover' } });
    expect(readTimeChoice(form({ time_mode: 'NONE', time_exception: 'Ongoing cover' })).ok).toBe(true);
  });

  it('refuses No set time without a reason of at least the minimum length', () => {
    expect(TIME_REASON_MIN).toBe(5);
    for (const reason of ['', '   ', 'abcd']) {
      const r = readTimeChoice(form({ time_mode: 'none', time_exception: reason }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/Say why this task has no set time/);
    }
    expect(readTimeChoice(form({ time_mode: 'none', time_exception: 'abcde' })).ok).toBe(true);
  });

  it('refuses a duration form with nothing in it', () => {
    const r = readTimeChoice(form({ time_mode: 'set' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/or choose No set time/);
  });

  it('names its fields once', () => {
    expect(TIME_FIELDS).toEqual({ mode: 'time_mode', exception: 'time_exception', reason: 'time_reason' });
  });
});

describe('checkTimeChoice', () => {
  it('holds a choice that did not come from a form to the same rules', () => {
    expect(checkTimeChoice({ kind: 'duration', us: 5 })).toEqual({ ok: true, choice: { kind: 'duration', us: 5 } });
    expect(checkTimeChoice({ kind: 'exception', reason: ' Ongoing cover ' })).toEqual({ ok: true, choice: { kind: 'exception', reason: 'Ongoing cover' } });
    for (const bad of [
      null, undefined, {}, { kind: 'duration', us: 0 }, { kind: 'duration', us: -3 }, { kind: 'duration', us: 1.5 },
      { kind: 'duration', us: MAX_ALLOWED_US + 1 }, { kind: 'duration', us: '12' }, { kind: 'exception', reason: 'no' },
      { kind: 'other', us: 5 },
    ]) {
      expect(checkTimeChoice(bad as any).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(checkTimeChoice({ kind: 'duration', us: MAX_ALLOWED_US }).ok).toBe(true);
  });
});

describe('a change', () => {
  const none = { us: null, exception: null };
  const threeHours = { us: 3 * US_PER_HOUR, exception: null };
  const noSetTime = { us: null, exception: 'Ongoing cover' };

  it('is nothing when it leaves the task as it is', () => {
    expect(sameTime(threeHours, { kind: 'duration', us: 3 * US_PER_HOUR })).toBe(true);
    expect(sameTime(threeHours, { kind: 'duration', us: 3 * US_PER_HOUR + 1 })).toBe(false);
    expect(sameTime(noSetTime, { kind: 'exception', reason: ' Ongoing cover ' })).toBe(true);
    expect(sameTime(noSetTime, { kind: 'exception', reason: 'Something else' })).toBe(false);
    expect(sameTime(noSetTime, { kind: 'duration', us: 3 * US_PER_HOUR })).toBe(false);
    expect(sameTime(none, { kind: 'duration', us: 1 })).toBe(false);
    expect(sameTime(none, { kind: 'exception', reason: 'Ongoing cover' })).toBe(false);
  });

  it('is a change when a row carries both a duration and a reason, so saving the duration clears the reason', () => {
    // No writer here stores both, but a hand edit could. Choosing the duration it already shows must still
    // write, or the stale reason would stay on the task and in every read of it.
    const both = { us: 3 * US_PER_HOUR, exception: 'Left from an earlier setting' };
    expect(sameTime(both, { kind: 'duration', us: 3 * US_PER_HOUR })).toBe(false);
    expect(sameTime(both, { kind: 'exception', reason: 'Left from an earlier setting' })).toBe(false);
  });

  it('needs no reason the first time: that is the allocation, not a change to one', () => {
    expect(timeIsSet(none)).toBe(false);
    expect(changeReasonError(none, '')).toBeNull();
  });

  it('needs a reason once something is set, whether a duration or No set time', () => {
    for (const current of [threeHours, noSetTime]) {
      expect(timeIsSet(current)).toBe(true);
      expect(changeReasonError(current, '')).toMatch(/Say why the time allowed is changing/);
      expect(changeReasonError(current, 'abcd')).toMatch(/Say why/);
      expect(changeReasonError(current, 'Scope grew')).toBeNull();
    }
  });
});

describe('the form values', () => {
  it('start empty, on a duration', () => {
    const v = emptyTimeValues();
    expect(v.mode).toBe('set');
    expect(Object.values(v.parts).every((p) => p === '')).toBe(true);
  });

  it('echo back what was typed, without judging it', () => {
    const v = timeFormValues(form({ time_mode: 'set', time_hours: ' 1.5 ', time_exception: 'kept', time_reason: 'why' }));
    expect(v.mode).toBe('set');
    expect(v.parts.hours).toBe('1.5');
    expect(v.exception).toBe('kept');
    expect(v.reason).toBe('why');
    expect(timeFormValues(form({ time_mode: 'none' })).mode).toBe('none');
    expect(timeFormValues(form({ time_hours: 'x'.repeat(50) })).parts.hours).toHaveLength(20);
  });

  it('fill in the current setting, so a change starts from it', () => {
    const v = timeValuesFrom({ us: EXAMPLE_US, exception: null });
    expect(v.mode).toBe('set');
    expect(v.parts).toEqual({ days: '1', hours: '3', minutes: '15', seconds: '2', milliseconds: '', microseconds: '250' });
    const n = timeValuesFrom({ us: null, exception: 'Ongoing cover' });
    expect(n.mode).toBe('none');
    expect(n.exception).toBe('Ongoing cover');
    expect(timeValuesFrom({ us: null, exception: null })).toEqual(emptyTimeValues());
  });

  it('read back through readTimeChoice to the value they were filled from', () => {
    const v = timeValuesFrom({ us: EXAMPLE_US, exception: null });
    const fields: Record<string, string> = { time_mode: v.mode };
    for (const unit of TIME_UNITS) fields[unit.field] = v.parts[unit.key];
    expect(readTimeChoice(form(fields))).toEqual({ ok: true, choice: { kind: 'duration', us: EXAMPLE_US } });
  });
});

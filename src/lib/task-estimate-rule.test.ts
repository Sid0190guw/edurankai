// src/lib/task-estimate-rule.test.ts — the rules of a suggested time from finished work, with no database: how
// the history becomes a suggestion, how it is rounded, when a first time allowed needs a reason for leaving its
// range, what is stored with a setting, and every sentence a person reads about it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  ESTIMATE_FIELDS,
  ESTIMATE_METHOD,
  HISTORY_DAYS,
  HISTORY_LIMIT,
  MIN_HISTORY_TASKS,
  MIN_SUGGESTED_US,
  buildSuggestion,
  inSuggestedRange,
  needsOverrideReason,
  noSuggestionWords,
  overrideReasonError,
  overrideRefusal,
  prefillWithSuggestion,
  rangeWords,
  readOverrideReason,
  recordedSuggestionWords,
  roundToStep,
  stepUs,
  storedOverrideReason,
  suggestionBasis,
  suggestionHeadline,
  suggestionRangeRule,
  wantsSuggestion,
  type NoSuggestionReason,
  type TimeSuggestion,
} from './task-estimate-rule';
import {
  MAX_ALLOWED_US,
  TIME_FIELDS,
  TIME_REASON_MAX,
  TIME_REASON_MIN,
  US_PER_DAY,
  US_PER_HOUR,
  US_PER_MINUTE,
  emptyTimeValues,
  type CurrentTime,
  type TimeChoice,
} from './task-duration-rule';

const here = dirname(fileURLToPath(import.meta.url));
const MIN = US_PER_MINUTE;
const HOUR = US_PER_HOUR;
const DAY = US_PER_DAY;

const NOTHING: CurrentTime = { us: null, exception: null };
const SET: CurrentTime = { us: 2 * HOUR, exception: null };
const NONE_SET: CurrentTime = { us: null, exception: 'Ongoing support for the quarter' };
const dur = (us: number): TimeChoice => ({ kind: 'duration', us });
const none: TimeChoice = { kind: 'exception', reason: 'It depends on the vendor reply' };

/** Two hours suggested, most of the history from one hour to five hours, from twelve tasks. */
const S: TimeSuggestion = { us: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 12 };

describe('the method and its limits', () => {
  it('is named, so a later method can sit beside it, and reads a year of at most five hundred tasks', () => {
    expect(ESTIMATE_METHOD).toBe('finished-work-v1');
    expect(HISTORY_DAYS).toBe(365);
    expect(HISTORY_LIMIT).toBe(500);
    expect(MIN_HISTORY_TASKS).toBe(5);
    expect(MIN_SUGGESTED_US).toBe(5 * MIN);
  });

  it('adds two form fields of its own, neither of them one the time allowed already reads', () => {
    expect(ESTIMATE_FIELDS).toEqual({ override: 'time_override', suggest: 'time_suggest' });
    const taken = Object.values(TIME_FIELDS) as string[];
    for (const f of Object.values(ESTIMATE_FIELDS)) expect(taken).not.toContain(f);
  });
});

describe('rounding, so a person can type it', () => {
  it('steps by 5 minutes under an hour, by 15 minutes under a day, and by the hour beyond', () => {
    expect(stepUs(0)).toBe(5 * MIN);
    expect(stepUs(HOUR - 1)).toBe(5 * MIN);
    expect(stepUs(HOUR)).toBe(15 * MIN);
    expect(stepUs(DAY - 1)).toBe(15 * MIN);
    expect(stepUs(DAY)).toBe(HOUR);
    expect(stepUs(40 * DAY)).toBe(HOUR);
  });

  it('rounds to the nearest step, down or up, and leaves a whole step alone', () => {
    expect(roundToStep(7 * MIN, 'nearest')).toBe(5 * MIN);
    expect(roundToStep(8 * MIN, 'nearest')).toBe(10 * MIN);
    expect(roundToStep(7 * MIN + 30_000_000, 'nearest')).toBe(10 * MIN);
    expect(roundToStep(7 * MIN, 'down')).toBe(5 * MIN);
    expect(roundToStep(7 * MIN, 'up')).toBe(10 * MIN);
    expect(roundToStep(62 * MIN, 'nearest')).toBe(HOUR);
    expect(roundToStep(68 * MIN, 'nearest')).toBe(75 * MIN);
    expect(roundToStep(HOUR - 1, 'nearest')).toBe(HOUR);
    expect(roundToStep(25 * HOUR + 20 * MIN, 'nearest')).toBe(25 * HOUR);
    expect(roundToStep(25 * HOUR + 20 * MIN, 'down')).toBe(25 * HOUR);
    expect(roundToStep(25 * HOUR + 20 * MIN, 'up')).toBe(26 * HOUR);
    for (const how of ['nearest', 'down', 'up'] as const) {
      expect(roundToStep(2 * HOUR, how)).toBe(2 * HOUR);
      expect(roundToStep(45 * MIN, how)).toBe(45 * MIN);
    }
  });

  it('never suggests less than 5 minutes or more than the longest time allowed', () => {
    for (const how of ['nearest', 'down', 'up'] as const) {
      expect(roundToStep(0, how)).toBe(5 * MIN);
      expect(roundToStep(1, how)).toBe(5 * MIN);
      expect(roundToStep(-3 * HOUR, how)).toBe(5 * MIN);
      expect(roundToStep(Number.NaN, how)).toBe(5 * MIN);
      expect(roundToStep(MAX_ALLOWED_US + 3 * HOUR, how)).toBe(MAX_ALLOWED_US);
    }
  });
});

describe('the suggestion from what the history read returned', () => {
  it('is the median, with the 10th to the 90th percentile as its range, from postgres strings, numbers or bigints', () => {
    const want = { kind: 'ok', suggestion: { us: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 12 } };
    expect(buildSuggestion({ tasks: 12, p10: String(HOUR), p50: String(2 * HOUR), p90: String(5 * HOUR) })).toEqual(want);
    expect(buildSuggestion({ tasks: '12', p10: HOUR, p50: 2 * HOUR, p90: 5 * HOUR })).toEqual(want);
    expect(buildSuggestion({ tasks: 12, p10: BigInt(HOUR), p50: BigInt(2 * HOUR), p90: BigInt(5 * HOUR) })).toEqual(want);
  });

  it('rounds the middle to the nearest step and widens the range outwards, never inwards', () => {
    const b = buildSuggestion({ tasks: 9, p10: String(HOUR + 7 * MIN), p50: String(2 * HOUR + 7 * MIN), p90: String(4 * HOUR + 52 * MIN) });
    expect(b).toEqual({ kind: 'ok', suggestion: { us: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 9 } });
  });

  it('keeps the suggested time inside its own range whatever the rounding does', () => {
    const one = buildSuggestion({ tasks: 5, p10: String(68 * MIN), p50: String(68 * MIN), p90: String(68 * MIN) });
    expect(one).toEqual({ kind: 'ok', suggestion: { us: 75 * MIN, lowUs: HOUR, highUs: 75 * MIN, tasks: 5 } });
    const values = [1, 2 * MIN, 4 * MIN, 59 * MIN, HOUR, 61 * MIN, 7 * HOUR + 1, DAY - 1, DAY, DAY + 29 * MIN, 30 * DAY + 7];
    for (const a of values) for (const b of values) for (const c of values) {
      if (a > b || b > c) continue;
      const r = buildSuggestion({ tasks: 5, p10: a, p50: b, p90: c });
      expect(r.kind).toBe('ok');
      if (r.kind !== 'ok') continue;
      expect(r.suggestion.lowUs).toBeLessThanOrEqual(r.suggestion.us);
      expect(r.suggestion.us).toBeLessThanOrEqual(r.suggestion.highUs);
      expect(r.suggestion.lowUs).toBeGreaterThanOrEqual(MIN_SUGGESTED_US);
      expect(r.suggestion.highUs).toBeLessThanOrEqual(MAX_ALLOWED_US);
      expect(inSuggestedRange(r.suggestion.us, r.suggestion)).toBe(true);
    }
  });

  it('makes none from fewer than five tasks, and says how many there were', () => {
    for (const n of [0, 1, 4]) {
      expect(buildSuggestion({ tasks: n, p10: null, p50: null, p90: null })).toEqual({ kind: 'too-few', tasks: n });
    }
    expect(buildSuggestion({ tasks: '3', p10: String(HOUR), p50: String(HOUR), p90: String(HOUR) })).toEqual({ kind: 'too-few', tasks: 3 });
    expect(buildSuggestion({ tasks: BigInt(2), p10: null, p50: null, p90: null })).toEqual({ kind: 'too-few', tasks: 2 });
    expect(buildSuggestion({ tasks: 5, p10: String(HOUR), p50: String(HOUR), p90: String(HOUR) }).kind).toBe('ok');
  });

  it('guesses nothing from a count or a percentile that is not a whole positive number in order', () => {
    const good = { p10: String(HOUR), p50: String(2 * HOUR), p90: String(5 * HOUR) };
    for (const tasks of [-1, 1.5, 'many', null, undefined, '', ' ', '-2', '2.0', true, {}, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(buildSuggestion({ tasks, ...good })).toEqual({ kind: 'unreadable' });
    }
    for (const bad of [null, undefined, '0', 0, '-5', '1.5', 'abc', '']) {
      expect(buildSuggestion({ tasks: 6, ...good, p10: bad })).toEqual({ kind: 'unreadable' });
      expect(buildSuggestion({ tasks: 6, ...good, p50: bad })).toEqual({ kind: 'unreadable' });
      expect(buildSuggestion({ tasks: 6, ...good, p90: bad })).toEqual({ kind: 'unreadable' });
    }
    expect(buildSuggestion({ tasks: 6, p10: String(3 * HOUR), p50: String(2 * HOUR), p90: String(5 * HOUR) })).toEqual({ kind: 'unreadable' });
    expect(buildSuggestion({ tasks: 6, p10: String(HOUR), p50: String(6 * HOUR), p90: String(5 * HOUR) })).toEqual({ kind: 'unreadable' });
  });
});

describe('the override: a first time allowed outside the range needs a reason', () => {
  it('counts both ends of the range as inside it', () => {
    expect(inSuggestedRange(HOUR, S)).toBe(true);
    expect(inSuggestedRange(5 * HOUR, S)).toBe(true);
    expect(inSuggestedRange(HOUR - 1, S)).toBe(false);
    expect(inSuggestedRange(5 * HOUR + 1, S)).toBe(false);
  });

  it('asks only for a first duration outside the range, and only when there is a suggestion', () => {
    expect(needsOverrideReason(NOTHING, dur(30 * MIN), S)).toBe(true);
    expect(needsOverrideReason(NOTHING, dur(8 * HOUR), S)).toBe(true);
    expect(needsOverrideReason(NOTHING, dur(HOUR), S)).toBe(false);
    expect(needsOverrideReason(NOTHING, dur(3 * HOUR), S)).toBe(false);
    // A change already says why; No set time has its own reason; with no suggestion there is no range.
    expect(needsOverrideReason(SET, dur(30 * MIN), S)).toBe(false);
    expect(needsOverrideReason(NONE_SET, dur(30 * MIN), S)).toBe(false);
    expect(needsOverrideReason(NOTHING, none, S)).toBe(false);
    expect(needsOverrideReason(NOTHING, dur(30 * MIN), null)).toBe(false);
    expect(needsOverrideReason(NOTHING, dur(30 * MIN), undefined)).toBe(false);
  });

  it('refuses one without a reason of at least five characters, naming the range, the suggestion and the time chosen', () => {
    const refusal = 'Most tasks in that department that were approved or completed in the last year took from 1 hour to 5 hours, so 2 hours is suggested. Say why 30 minutes is right for this one, or choose a time in that range.';
    expect(overrideRefusal(S, 30 * MIN)).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, '')).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, undefined)).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, 'x'.repeat(TIME_REASON_MIN - 1))).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, '   abcd   ')).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, 'ab\u0000cd')).toBe(refusal);
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, 'x'.repeat(TIME_REASON_MIN))).toBeNull();
    expect(overrideReasonError(NOTHING, dur(30 * MIN), S, 'A two-line fix in one file')).toBeNull();
  });

  it('refuses nothing that needs no reason, whatever was typed', () => {
    expect(overrideReasonError(NOTHING, dur(2 * HOUR), S, '')).toBeNull();
    expect(overrideReasonError(SET, dur(30 * MIN), S, '')).toBeNull();
    expect(overrideReasonError(NOTHING, none, S, '')).toBeNull();
    expect(overrideReasonError(NOTHING, dur(30 * MIN), null, '')).toBeNull();
  });

  it('stores the reason only when the setting needed one, cleaned and capped, so a reason left behind is never saved', () => {
    expect(storedOverrideReason(NOTHING, dur(30 * MIN), S, '  A two-line fix in one file  ')).toBe('A two-line fix in one file');
    expect(storedOverrideReason(NOTHING, dur(30 * MIN), S, 'ab\u0000cdef')).toBe('abcdef');
    expect(storedOverrideReason(NOTHING, dur(30 * MIN), S, 'y'.repeat(TIME_REASON_MAX + 50))).toBe('y'.repeat(TIME_REASON_MAX));
    expect(storedOverrideReason(NOTHING, dur(30 * MIN), S, 'abcd')).toBeNull();
    expect(storedOverrideReason(NOTHING, dur(2 * HOUR), S, 'Typed, then a time in the range')).toBeNull();
    expect(storedOverrideReason(SET, dur(30 * MIN), S, 'A change says why in its own box')).toBeNull();
    expect(storedOverrideReason(NOTHING, none, S, 'No set time has its own reason')).toBeNull();
    expect(storedOverrideReason(NOTHING, dur(30 * MIN), null, 'There was no suggestion')).toBeNull();
  });
});

describe('what a person reads', () => {
  it('says the suggestion, where it comes from, and what it does not know', () => {
    expect(suggestionHeadline(S)).toBe('Suggested: 2 hours');
    expect(suggestionBasis(S, 'Engineering')).toBe('Worked out from the time recorded on 12 tasks in Engineering that were approved or completed in the last year, among the tasks you can see. Most of them took from 1 hour to 5 hours. It does not know how big this task is; you do.');
    expect(suggestionBasis(S, null)).toContain("12 tasks in this person's department that were");
    expect(suggestionBasis(S, '   ')).toContain("in this person's department");
  });

  it('says a range of one time as that time', () => {
    const flat: TimeSuggestion = { us: 45 * MIN, lowUs: 45 * MIN, highUs: 45 * MIN, tasks: 7 };
    expect(rangeWords(S)).toBe('from 1 hour to 5 hours');
    expect(rangeWords(flat)).toBe('45 minutes');
    expect(suggestionRangeRule(S)).toBe('A time shorter than 1 hour or longer than 5 hours needs a reason.');
    expect(suggestionRangeRule(flat)).toBe('A time other than 45 minutes needs a reason.');
  });

  it('says why there is no suggestion, for every reason the engine gives', () => {
    expect(noSuggestionWords('too-few', 0, 'Design')).toBe('No suggestion yet. One needs at least 5 tasks in Design that were approved or completed in the last year with time recorded on them, among the tasks you can see, and there are none yet.');
    expect(noSuggestionWords('too-few', 1, 'Design')).toMatch(/, and there is 1\.$/);
    expect(noSuggestionWords('too-few', 3, null)).toMatch(/^No suggestion yet\. One needs at least 5 tasks in this person's department that .*, and there are 3\.$/);
    expect(noSuggestionWords('too-few', null, null)).toMatch(/there are none yet\.$/);
    expect(noSuggestionWords('no-department', null, null)).toBe('No suggestion: this person has no department on record, so there is no finished work to compare with.');
    expect(noSuggestionWords('not-set-up', null, null)).toBe('A suggested time from finished work is not switched on yet.');
    expect(noSuggestionWords('not-available', null, null)).toBe('There is no suggestion for somebody you cannot assign work to.');
    expect(noSuggestionWords('not-visible', null, null)).toBe('That task is not available.');
    expect(noSuggestionWords('no-viewer', null, null)).toBe('Please sign in again to see a suggested time.');
    expect(noSuggestionWords('lookup-failed', null, null)).toBe('A suggested time could not be worked out just now. You can still set the time yourself.');
  });

  it('says what a setting was made with, and nothing when it was made with no suggestion', () => {
    expect(recordedSuggestionWords({ suggestedUs: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 12 }))
      .toBe('Suggested at the time: 2 hours, from 12 approved or completed tasks, most of which took from 1 hour to 5 hours.');
    expect(recordedSuggestionWords({ suggestedUs: null, lowUs: null, highUs: null, tasks: 3 })).toBe('');
    expect(recordedSuggestionWords({ suggestedUs: null, lowUs: null, highUs: null, tasks: null })).toBe('');
    expect(recordedSuggestionWords({ suggestedUs: 2 * HOUR, lowUs: HOUR, highUs: null, tasks: 12 })).toBe('');
    expect(recordedSuggestionWords({ suggestedUs: 2 * HOUR, lowUs: HOUR, highUs: 5 * HOUR, tasks: 0 })).toBe('');
  });

  it('writes every sentence in plain words: no arrows, no symbols for words, no emoji, nothing doubled', () => {
    const reasons: NoSuggestionReason[] = ['too-few', 'no-department', 'not-visible', 'not-available', 'not-set-up', 'no-viewer', 'lookup-failed'];
    const said = [
      suggestionHeadline(S),
      suggestionBasis(S, 'Engineering'),
      suggestionBasis(S, null),
      suggestionRangeRule(S),
      overrideRefusal(S, 30 * MIN),
      recordedSuggestionWords({ suggestedUs: S.us, lowUs: S.lowUs, highUs: S.highUs, tasks: S.tasks }),
      ...reasons.map((r) => noSuggestionWords(r, 2, 'Design')),
    ];
    for (const s of said) {
      expect(s, s).not.toMatch(/[\u2190-\u21FF\u2794\u27A1]|->|=>|\s&\s|\s\/\s|[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u);
      expect(s, s).not.toMatch(/\s{2}|\.\.|\s[.,;]/);
      expect(s.trim(), s).toBe(s);
    }
  });
});

describe('the form', () => {
  it('reads the reason box the way every reason here is read, and the Suggest button only as itself', () => {
    const form = (v: { [k: string]: string }) => (n: string) => v[n] || '';
    expect(readOverrideReason(form({ time_override: '  A two-line fix\u0000  ' }))).toBe('A two-line fix');
    expect(readOverrideReason(form({}))).toBe('');
    expect(wantsSuggestion(form({ time_suggest: '1' }))).toBe(true);
    expect(wantsSuggestion(form({ time_suggest: ' 1 ' }))).toBe(true);
    for (const v of ['', '0', 'yes', 'true', '11']) expect(wantsSuggestion(form({ time_suggest: v }))).toBe(false);
  });

  it('fills the suggestion in only where nothing was typed, and changes nothing else', () => {
    const blank = emptyTimeValues();
    blank.reason = 'kept';
    const filled = prefillWithSuggestion(blank, { ...S, us: 2 * HOUR + 30 * MIN });
    expect(filled.mode).toBe('set');
    expect(filled.parts).toEqual({ days: '', hours: '2', minutes: '30', seconds: '', milliseconds: '', microseconds: '' });
    expect(filled.reason).toBe('kept');
    expect(blank.parts.hours).toBe('');

    const typed = emptyTimeValues();
    typed.parts.minutes = '40';
    expect(prefillWithSuggestion(typed, S)).toBe(typed);

    const noSetTime = emptyTimeValues();
    noSetTime.mode = 'none';
    noSetTime.exception = 'Ongoing';
    expect(prefillWithSuggestion(noSetTime, S)).toBe(noSetTime);

    expect(prefillWithSuggestion(blank, null)).toBe(blank);
  });
});

describe('the module itself', () => {
  it('touches no database and imports only the time allowed rule', () => {
    const src = readFileSync(resolve(here, 'task-estimate-rule.ts'), 'utf8');
    const imports = [...src.matchAll(/^(?:import [^\n]*|\}) from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['@/lib/task-duration-rule']);
    expect(src).not.toMatch(/\bimport\(|\brequire\(/);
    expect(src).not.toMatch(/\bdb\b\.|drizzle|postgres|\bsql`/);
    // Every line of code is plain ASCII, so no sentence a person reads carries a curly quote or a symbol.
    const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l));
    for (const l of code) expect(/^[\x09\x20-\x7E]*$/.test(l), l).toBe(true);
  });
});

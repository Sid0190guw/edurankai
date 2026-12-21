// The times HR types on /admin/hr/attendance, and what is stored for them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { typedDay } from './attendance';

const page = readFileSync('src/pages/admin/hr/attendance/index.astro', 'utf8');

describe('a day HR types in by hand', () => {
  it('keeps the wall clock and works out the hours', () => {
    expect(typedDay('2026-12-21', '09:00', '18:30')).toEqual({
      ok: true, clockIn: '2026-12-21 09:00:00', clockOut: '2026-12-21 18:30:00', hours: 9.5,
    });
  });

  it('reads a check-out before the check-in as the next morning', () => {
    expect(typedDay('2026-12-31', '22:00', '06:00')).toEqual({
      ok: true, clockIn: '2026-12-31 22:00:00', clockOut: '2027-01-01 06:00:00', hours: 8,
    });
  });

  it('stores nought hours, never an empty value, when there are no times or only one', () => {
    expect(typedDay('2026-12-21', '', '')).toEqual({ ok: true, clockIn: null, clockOut: null, hours: 0 });
    expect(typedDay('2026-12-21', '09:00', null)).toEqual({
      ok: true, clockIn: '2026-12-21 09:00:00', clockOut: null, hours: 0,
    });
  });

  it('accepts a time sent with seconds and refuses one that is not a time', () => {
    expect(typedDay('2026-12-21', '09:00:00', '10:15:00')).toMatchObject({ ok: true, hours: 1.25 });
    expect(typedDay('2026-12-21', '25:00', '')).toMatchObject({ ok: false });
    expect(typedDay('2026-12-21', '', 'noon')).toMatchObject({ ok: false });
    expect(typedDay('2026-02-31', '09:00', '')).toMatchObject({ ok: false });
  });
});

describe('the HR attendance page', () => {
  it('converts both typed times from Indian time where it stores them', () => {
    const insert = page.slice(page.indexOf('INSERT INTO hr_attendance (employee_id, date, clock_in'));
    const values = insert.slice(0, insert.indexOf('ON CONFLICT'));
    expect(values).toContain('(${day.clockIn}::timestamp AT TIME ZONE ${ATTENDANCE_TIME_ZONE})');
    expect(values).toContain('(${day.clockOut}::timestamp AT TIME ZONE ${ATTENDANCE_TIME_ZONE})');
  });

  it('moves a check-out to the next day only when that makes a shift somebody could have worked', () => {
    const heal = page.slice(page.indexOf('UPDATE hr_attendance'));
    expect(heal.slice(0, heal.indexOf('`)'))).toContain("clock_out + INTERVAL '1 day' - clock_in <= INTERVAL '16 hours'");
  });
});

// The money helpers every payslip, loan, invoice and wallet figure goes through. The half-paisa
// cases are the reason the module exists: binary doubles put 1.005 * 100 just below 100.5, and the
// six copies this replaced all rounded those down, always against the employee.
import { describe, it, expect } from 'vitest';
import { round2, round4, numeric, toMinor, fromMinor, sumMoney } from './money';

describe('round2', () => {
  it('rounds a half paisa up, on the decimal value', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(8.475)).toBe(8.48);
  });
  it('rounds half away from zero for negatives', () => {
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(-2.675)).toBe(-2.68);
  });
  it('leaves exact amounts alone and reads strings', () => {
    expect(round2(7225.2)).toBe(7225.2);
    expect(round2('1234.565')).toBe(1234.57);
    expect(round2(0.1 + 0.2)).toBe(0.3);
  });
  it('answers 0 for missing or non-finite input', () => {
    expect(round2(null)).toBe(0);
    expect(round2(undefined)).toBe(0);
    expect(round2('abc')).toBe(0);
    expect(round2(Infinity)).toBe(0);
    expect(round2(NaN)).toBe(0);
    expect(Object.is(round2(-0), 0)).toBe(true);
  });
});

describe('round4', () => {
  it('keeps a rate at four places', () => {
    expect(round4(9.375)).toBe(9.375);
    expect(round4(1.00005)).toBe(1.0001);
    expect(round4(-1.00005)).toBe(-1.0001);
    expect(round4('x')).toBe(0);
  });
});

describe('numeric', () => {
  it('reads what Postgres returns for NUMERIC', () => {
    expect(numeric('1500.50')).toBe(1500.5);
    expect(numeric(1500.505)).toBe(1500.51);
    expect(numeric(null)).toBe(0);
    expect(numeric('')).toBe(0);
    expect(numeric('not a number')).toBe(0);
  });
});

describe('toMinor and fromMinor', () => {
  it('converts to whole paise without float drift', () => {
    expect(toMinor(7225.2)).toBe(722520);
    expect(toMinor(1.005)).toBe(101);
    expect(toMinor('0.29')).toBe(29);
    expect(toMinor(-12.345)).toBe(-1235);
    expect(toMinor(null)).toBe(0);
    expect(Number.isInteger(toMinor(19.99))).toBe(true);
  });
  it('compares balances exactly once converted', () => {
    const available = 5000.1 + 2225.1;         // 7225.200000000001 as a double
    expect(available === 7225.2).toBe(false);
    expect(toMinor(available)).toBe(toMinor(7225.2));
  });
  it('round-trips', () => {
    for (const v of [0, 0.01, 0.1, 1.23, 99.99, 7225.2, 123456.78]) expect(fromMinor(toMinor(v))).toBe(v);
    expect(fromMinor('12345')).toBe(123.45);
    expect(fromMinor(undefined)).toBe(0);
  });
});

describe('sumMoney', () => {
  it('totals to the sum of its printed parts', () => {
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(sumMoney(Array(10).fill(0.1))).toBe(1);
    expect(sumMoney(['100.10', 200.2, null, undefined, '0.05'])).toBe(300.35);
    expect(sumMoney([])).toBe(0);
  });
});

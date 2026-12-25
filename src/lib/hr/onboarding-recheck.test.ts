import { describe, it, expect } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { onboardingAfterSelfEdit, onboardingBefore, sentBackForCheck, RECHECK_COLUMNS, RECHECK_NOTE } from './onboarding-recheck';

const dialect = new PgDialect();
const render = (q: any) => dialect.sqlToQuery(q);

describe('onboardingAfterSelfEdit', () => {
  it('moves only a Checked record, and only when a written value differs from the old one', () => {
    const q = render(onboardingAfterSelfEdit([['bank_account_number', '123'], ['bank_ifsc', null]]));
    expect(q.sql).toBe(
      "CASE WHEN onboarding_status = 'verified' AND NOT (bank_account_number IS NOT DISTINCT FROM $1::text AND bank_ifsc IS NOT DISTINCT FROM $2::text) THEN 'submitted' ELSE onboarding_status END",
    );
    expect(q.params).toEqual(['123', null]);
  });

  it('leaves the state alone when nothing is written', () => {
    expect(render(onboardingAfterSelfEdit([])).sql).toBe('onboarding_status');
  });

  it('refuses a column that is not a joining detail, because the name is written into the SQL', () => {
    expect(() => onboardingAfterSelfEdit([['onboarding_status' as any, 'x']])).toThrow(/not a joining-detail column/);
    expect(() => onboardingAfterSelfEdit([['bank_name; DROP TABLE x' as any, 'x']])).toThrow();
  });

  it('covers every bank, identity and statutory column the self-service pages write', () => {
    expect([...RECHECK_COLUMNS].sort()).toEqual([
      'aadhaar_number', 'bank_account_number', 'bank_branch', 'bank_holder', 'bank_ifsc', 'bank_name',
      'esic_number', 'pan_number', 'pf_number', 'uan_number',
    ]);
  });
});

describe('onboardingBefore', () => {
  it('reads the row as it was through a subquery on the same id', () => {
    expect(render(onboardingBefore('e')).sql).toBe('(SELECT b.onboarding_status FROM hr_employees b WHERE b.id = e.id)');
  });
  it('refuses an alias that is not a plain name', () => {
    expect(() => onboardingBefore('e; --')).toThrow(/bad alias/);
  });
});

describe('sentBackForCheck', () => {
  it('is true only for Checked before and Submitted after', () => {
    expect(sentBackForCheck({ onboarding_before: 'verified', onboarding_status: 'submitted' })).toBe(true);
    expect(sentBackForCheck({ onboarding_before: 'verified', onboarding_status: 'verified' })).toBe(false);
    expect(sentBackForCheck({ onboarding_before: 'submitted', onboarding_status: 'submitted' })).toBe(false);
    expect(sentBackForCheck({ onboarding_before: 'complete', onboarding_status: 'complete' })).toBe(false);
    expect(sentBackForCheck(null)).toBe(false);
    expect(sentBackForCheck(undefined)).toBe(false);
  });
  it('tells the person in plain words', () => {
    expect(RECHECK_NOTE).toMatch(/check them again/);
  });
});

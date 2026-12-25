import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { onboardingChangeSentence } from './onboarding-flash';

const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');

describe('onboardingChangeSentence: what a person is told after moving somebody\'s onboarding', () => {
  it('Complete that opened the HR workbench says so, with the specialisation, and that they were told', () => {
    const s = onboardingChangeSentence('complete', 'Complete', {
      ok: true, told: true, audited: true,
      opened: { hrWorkbench: true, specialisation: 'R05 HR Operations' },
    });
    expect(s).toBe('Onboarding is now complete. They have been told. Their HR workbench is open from now on, starting with R05 HR Operations; nobody has to assign it.');
  });

  it('Complete outside People & Talent promises no workbench', () => {
    const s = onboardingChangeSentence('complete', 'Complete', {
      ok: true, told: true, audited: true, opened: { hrWorkbench: false, specialisation: null },
    });
    expect(s).toBe('Onboarding is now complete. They have been told.');
  });

  it('Complete whose opened features could not be read says nothing about features', () => {
    const s = onboardingChangeSentence('complete', 'Complete', { ok: true, told: true, audited: true, opened: null });
    expect(s).not.toMatch(/workbench/i);
  });

  it('Checked tells the person, and never mentions the workbench', () => {
    const s = onboardingChangeSentence('verified', 'Checked', {
      ok: true, told: true, audited: true, opened: { hrWorkbench: true, specialisation: 'R05 HR Operations' },
    });
    expect(s).toBe('Onboarding is now checked. They have been told.');
  });

  it('a state that is not settled says they have not been told', () => {
    const s = onboardingChangeSentence('submitted', 'Submitted', { ok: true, told: false, audited: true });
    expect(s).toBe('Onboarding is now submitted. They have NOT been told — nothing is settled yet from their side.');
  });

  it('no linked account, and a notification that failed, are told apart', () => {
    expect(onboardingChangeSentence('verified', 'Checked', { ok: true, told: false, noAccount: true, audited: true }))
      .toContain('no account is linked to this record yet, so tell them yourself');
    expect(onboardingChangeSentence('verified', 'Checked', { ok: true, told: false, noAccount: false, audited: true }))
      .toContain('The notification to them could not be written, so tell them yourself');
  });

  it('an audit row that was not written is said, never hidden', () => {
    expect(onboardingChangeSentence('complete', 'Complete', { ok: true, told: true, audited: false, opened: null }))
      .toContain('The audit row could not be written');
  });

  it('a refusal passes the library\'s own reason through, and claims nothing', () => {
    const s = onboardingChangeSentence('complete', 'Complete', {
      ok: false, refused: 'own', error: 'Nothing was changed: this is your own record. Somebody else on the people team finishes your onboarding.',
    });
    expect(s).toBe('Nothing was changed: this is your own record. Somebody else on the people team finishes your onboarding.');
    expect(onboardingChangeSentence('complete', 'Complete', { ok: false })).toBe('The status was not changed.');
  });
});

describe('the person\'s record moves onboarding behind both gates, with the closer guards', () => {
  const page = read('src/pages/admin/hr/employees/[id].astro');
  const post = page.indexOf("if (Astro.request.method === 'POST')");

  it('declares the gate before the POST handler (const is not hoisted)', () => {
    const gate = page.indexOf("const mayMoveOnboarding = mayWrite && can(user as any, 'employee.manage');");
    expect(gate).toBeGreaterThan(0);
    expect(post).toBeGreaterThan(gate);
  });

  it('refuses without the gate, and writes with from, requireOpen and notSelf', () => {
    const start = page.indexOf("} else if (action === 'set_onboarding') {");
    expect(start).toBeGreaterThan(post);
    const branch = page.slice(start, page.indexOf("} else if (action === 'update_personal')", start));
    expect(branch).toContain('if (!mayMoveOnboarding)');
    expect(branch.indexOf('if (!mayMoveOnboarding)')).toBeLessThan(branch.indexOf('setOnboardingStatus('));
    expect(branch).toContain('from: shownStatus || null');
    expect(branch).toContain("requireOpen: newStatus === 'verified' || newStatus === 'complete'");
    expect(branch).toContain('notSelf: true');
  });

  it('sits behind the page\'s own write gate as well', () => {
    const notWriter = page.indexOf('if (!mayWrite) {', post);
    const branch = page.indexOf("} else if (action === 'set_onboarding') {", post);
    expect(notWriter).toBeGreaterThan(post);
    expect(branch).toBeGreaterThan(notWriter);
  });

  it('offers no control once onboarding is complete, on a closed record, or on your own record', () => {
    expect(page).toContain("const showOnboardingForm = onboardingKey !== 'complete' && !onboardingWhyNot;");
    expect(page).toMatch(/emp\.is_active === false \? 'This record is closed/);
    expect(page).toMatch(/isOwnOnboarding \? 'This is your own record/);
    expect(page).toContain('<input type="hidden" name="from_status" value={onboardingKey} />');
  });

  it('the reconciliation list words the same write the same way', () => {
    const rec = read('src/pages/admin/hr/reconciliation.astro');
    expect(rec).toContain('onboardingChangeSentence(_newStatus, onboardingStatusLabel(_newStatus), r)');
  });
});

describe('onboardingChangeSentence: the HR desk role', () => {
  const base = { ok: true, told: true, audited: true, opened: { hrWorkbench: true, specialisation: null } };
  const desk = (outcome: any, extra: any = {}) => ({ outcome, accountRole: null, grantId: null, audited: null, error: null, ...extra });

  it('says the desk opened when the role was given', () => {
    const s = onboardingChangeSentence('complete', 'Complete', { ...base, deskRole: desk('granted', { audited: true }) });
    expect(s).toContain('Their account now holds the HR staff role, so the HR desk is open to them at /portal/hr.');
    expect(s).not.toContain('audit row for the role change');
  });

  it('says when the role change was not audited', () => {
    const s = onboardingChangeSentence('complete', 'Complete', { ...base, deskRole: desk('granted', { audited: false }) });
    expect(s).toContain('The audit row for the role change could not be written');
  });

  it('says nothing about the desk outside People & Talent, and says why for an internship', () => {
    expect(onboardingChangeSentence('complete', 'Complete', { ...base, deskRole: desk('not-hr') }))
      .toBe('Onboarding is now complete. They have been told. Their HR workbench is open from now on; nobody has to assign it.');
    expect(onboardingChangeSentence('complete', 'Complete', { ...base, deskRole: desk('intern') }))
      .toContain('The HR desk is not given to an internship');
  });

  it('says the step could not run when it threw, and that the role was not changed', () => {
    expect(onboardingChangeSentence('complete', 'Complete', { ...base, deskRole: null }))
      .toContain('their role was not changed');
  });

  it('never mentions the desk for Checked', () => {
    expect(onboardingChangeSentence('verified', 'Checked', { ...base, deskRole: desk('granted') })).not.toMatch(/HR desk|HR staff/);
  });
});

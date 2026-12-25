// WHAT A PERSON IS TOLD AFTER MOVING SOMEBODY'S ONBOARDING.
//
// Two admin screens move onboarding: the reconciliation list (/admin/hr/reconciliation), which shows the
// fifty people who have waited longest, and the person's own record (/admin/hr/employees/[id]), which
// reaches anybody. They must say the same thing about the same write, so the sentence is built here once
// from what setOnboardingStatus() reports, never from what the screen assumed would happen:
//   - whether the person was told (a record with no linked account has nobody to tell, and a
//     notification that could not be written has told nobody);
//   - what finishing opened (the HR workbench, for People & Talent);
//   - what happened to the HR desk role (given, kept, or why not);
//   - whether the audit row was written.
//
// Pure: no database, no import that opens one. The type import below is erased at build time, and
// desk-role-rule.ts is pure by its own contract.
import type { OnboardingResult } from '@/lib/hire-completion';
import { deskGrantSentence } from '@/lib/workforce/desk-role-rule';

/**
 * The sentence for one onboarding write.
 *
 * @param newStatus the key that was asked for ('pending' | 'submitted' | 'verified' | 'complete')
 * @param newLabel  its label as the screens show it ('Checked' for 'verified'), from onboardingStatusLabel()
 * @param r         what setOnboardingStatus() returned
 */
export function onboardingChangeSentence(newStatus: string, newLabel: string, r: OnboardingResult): string {
  if (!r.ok) return r.error || 'The status was not changed.';
  const settled = newStatus === 'verified' || newStatus === 'complete';
  // Finishing onboarding is what opens a position's features, so the sentence says what opened.
  const opened = newStatus === 'complete' && r.opened && r.opened.hrWorkbench
    ? ' Their HR workbench is open from now on'
      + (r.opened.specialisation ? ', starting with ' + r.opened.specialisation : '') + '; nobody has to assign it.'
    : '';
  const told = !settled ? ' They have NOT been told — nothing is settled yet from their side.'
    : r.told ? ' They have been told.'
    : r.noAccount ? ' Nobody has been told: no account is linked to this record yet, so tell them yourself.'
    : ' The notification to them could not be written, so tell them yourself.';
  const audit = r.audited === false ? ' The audit row could not be written; the failure is in the server log.' : '';
  return 'Onboarding is now ' + newLabel.toLowerCase() + '.' + told + opened + deskSentence(newStatus, r) + audit;
}

/** The HR desk role part, said only for 'complete' and only when there is something to say. */
function deskSentence(newStatus: string, r: OnboardingResult): string {
  if (newStatus !== 'complete' || r.deskRole === undefined) return '';
  if (r.deskRole === null) {
    return ' Whether the HR desk role applies could not be worked out just now, so their role was not changed.';
  }
  const words = deskGrantSentence(r.deskRole.outcome, { role: r.deskRole.accountRole, error: r.deskRole.error });
  const audit = r.deskRole.outcome === 'granted' && r.deskRole.audited === false
    ? ' The audit row for the role change could not be written; the failure is in the server log.'
    : '';
  return (words ? ' ' + words : '') + audit;
}

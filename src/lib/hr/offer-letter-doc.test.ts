import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildOfferDoc, offerLetterHtml, offerClauses, weeklyMinutesFromText, programmeHours, OFFER_TERMS_VERSION, OFFER_DOC_CSS,
} from '@/lib/hr/offer-letter-doc';
import {
  ENGAGEMENT_POLICIES, auditEngagementPolicies, hoursPerWeek, shortCommitment, hoursForEditing, weeksFromDuration, applyRoleOverrides,
} from '@/lib/engagement-policy';

const base = {
  termsVersion: OFFER_TERMS_VERSION, level: 'Intern', candidateName: 'Asha Example', candidateEmail: 'asha@example.org',
  roleTitle: 'Aerospace Research Intern', department: 'Aerospace', employmentType: 'Internship', workMode: 'On-Site',
  duration: '3 Months', compensation: 'Unpaid', joiningDate: '2027-01-04', offerDate: '2026-12-12', reportingTo: 'Head of Research',
};
const fact = (b: ReturnType<typeof buildOfferDoc>, label: string) => b.doc.facts.find((f) => f.label === label);
const text = (b: ReturnType<typeof buildOfferDoc>) => JSON.stringify(b.doc);

describe('internship hours', () => {
  it('are six a day by default, five of project work and one of well-being', () => {
    expect(hoursPerWeek(ENGAGEMENT_POLICIES.Intern)).toBe(36);
    expect(shortCommitment(ENGAGEMENT_POLICIES.Intern)).toContain('6 hours a day, 6 days a week');
    expect(auditEngagementPolicies()).toEqual([]);
  });
  it('a three-month and a six-month letter state different totals', () => {
    const three = buildOfferDoc({ content: base });
    const six = buildOfferDoc({ content: { ...base, duration: '6 Months' } });
    expect(fact(three, 'Working time')?.note).toBe('About 468 hours over 13 weeks');
    expect(fact(six, 'Working time')?.note).toBe('About 936 hours over 26 weeks');
    expect(fact(three, 'Ends')?.value).toBe('3 April 2027');
    expect(fact(six, 'Ends')?.value).toBe('3 July 2027');
  });
  it('hours somebody wrote down win, and the total follows them', () => {
    const b = buildOfferDoc({ content: { ...base, hoursCommitment: '4 hours a day, 5 days a week' } });
    expect(fact(b, 'Working time')).toMatchObject({ value: '4 hours a day, 5 days a week', note: 'About 260 hours over 13 weeks' });
    const vague = buildOfferDoc({ content: { ...base, hoursCommitment: 'Flexible' } });
    expect(fact(vague, 'Working time')?.note || '').toBe('');   // no number is invented for text that states none
  });
  it('reads common ways of writing hours and durations', () => {
    expect(weeklyMinutesFromText('20 hours per week')).toBe(1200);
    expect(weeklyMinutesFromText('6h 40m a day, 6 days a week')).toBe(2400);
    expect(weeklyMinutesFromText('Full-time')).toBeNull();
    expect([weeksFromDuration('3 Months'), weeksFromDuration('6-month'), weeksFromDuration('12 weeks'), weeksFromDuration('as agreed')]).toEqual([13, 26, 12, null]);
    expect(programmeHours(null, '3 months')).toBe('');
  });
  it('a form reopened on an old default offers the new one, and leaves typed hours alone', () => {
    const p = ENGAGEMENT_POLICIES.Intern;
    expect(hoursForEditing('6 days/week, ~40 h total engagement (5h project + 1h 40m well-being per day)', p)).toBe(shortCommitment(p));
    expect(hoursForEditing('20 hours per week', p)).toBe('20 hours per week');
  });
  it('a role stamped with the old default follows the new one; a role with its own figures keeps them', () => {
    const p = ENGAGEMENT_POLICIES.Intern;
    expect(hoursPerWeek(applyRoleOverrides(p, { daysPerWeek: 6, hoursPerWeek: 40, projectHoursPerDay: 5, wellbeingHoursPerDay: 1.67 }))).toBe(36);
    expect(hoursPerWeek(applyRoleOverrides(p, { daysPerWeek: 5, projectHoursPerDay: 4, wellbeingHoursPerDay: 1 }))).toBe(25);
  });
});

describe('letters already issued', () => {
  const old = { ...base, termsVersion: undefined, duration: '6 Months', hoursCommitment: '6 days/week, ~40 h total engagement (5h project + 1h 40m well-being per day)' };
  it('keep their hours and never gain the new clauses', () => {
    const b = buildOfferDoc({ content: old });
    expect(b.legacy).toBe(true);
    expect(fact(b, 'Working time')?.value).toBe(old.hoursCommitment);
    expect(text(b)).toContain('1 hour 40 minutes');
    expect(text(b)).not.toContain('Controlled and national-interest work');
    expect(text(b)).not.toContain('legally binding');
  });
  it('no longer print a twelve-week total on a six-month letter, and never a larger one', () => {
    expect(text(buildOfferDoc({ content: old }))).not.toMatch(/over 12 weeks|over 26 weeks/);
    expect(text(buildOfferDoc({ content: { ...old, duration: '12 weeks' } }))).toContain('480 hours over 12 weeks');
  });
});

describe('what the letter binds and what it must not', () => {
  const all = JSON.stringify(offerClauses('trainee'));
  it('covers confidentiality, publishing the letter, controlled work, ownership and breach', () => {
    for (const w of ['Confidentiality', 'Do not publish this letter', 'during your engagement and after it', 'nuclear and aerospace', 'belongs to EduRankAI', 'damages']) expect(all).toContain(w);
  });
  it('keeps the disclosures the law protects', () => {
    for (const w of ['legal or financial adviser', 'your university', 'reporting a crime']) expect(all).toContain(w);
  });
  it('gives each engagement its own notice', () => {
    expect(all).toContain('seven days');
    expect(JSON.stringify(offerClauses('staff'))).not.toContain('seven days');
  });
  it('tells the person to ask HR before signing, because signing binds', () => {
    expect(text(buildOfferDoc({ content: base }))).toMatch(/ask HR first and wait for the written answer\. Once you sign, this letter is legally binding/);
  });
  it('says an internship is unpaid, and never gives a senior role trainee words or hours', () => {
    expect(text(buildOfferDoc({ content: base }))).toContain('This internship is **unpaid**');
    const chief = text(buildOfferDoc({ content: { ...base, level: 'C-Level', roleTitle: 'Chief AI Officer', employmentType: 'Full-Time', compensation: 'As agreed', duration: '' } }));
    expect(chief).not.toMatch(/unpaid|internship|certificate of completion/i);
  });
});

describe('one document', () => {
  it('escapes every field and admits only an image as a signature', () => {
    const b = buildOfferDoc({ content: { ...base, candidateName: '<img src=x onerror=alert(1)>', customNote: '<script>1</script>' } });
    const html = offerLetterHtml(b.doc, { signature: { dataUrl: 'javascript:alert(1)', signedAt: 'now' } });
    expect(html).not.toMatch(/<script>|<img src=x|javascript:/);
  });
  it('the candidate page, the builder and the preview API all use it, and the old PDF script is gone', () => {
    const page = readFileSync('src/pages/portal/offer/[token].astro', 'utf8');
    const builder = readFileSync('src/pages/admin/offer/blank.astro', 'utf8');
    expect(page).toContain('offerLetterHtml(signedDoc || built.doc');
    expect(page).toContain('signedDoc: built.doc');
    expect(page).not.toContain('era-offer-pdf');
    expect(builder).toContain('/api/admin/hr/offer-preview');
    expect(builder).not.toContain('era-pdf');
    expect(readFileSync('src/pages/portal/applications/[id].astro', 'utf8')).not.toContain('href={"/admin/offer/blank');
  });
  it('the server refuses a signature until HR has been cleared, and a signed letter is never edited in place', () => {
    expect(readFileSync('src/pages/portal/offer/[token].astro', 'utf8')).toMatch(/if \(!hrCleared\) \{/);
    // The handler moved out of the admin page into the library both offer pages run.
    expect(readFileSync('src/lib/hr/offer-actions.ts', 'utf8')).toContain('} else if (wasSigned && !reissue) {');
  });
  it('prints on A4 with nothing but the letter', () => {
    expect(OFFER_DOC_CSS).toContain('size:A4');
    expect(OFFER_DOC_CSS).toContain(':not(:has(.ol-doc))');
  });
});

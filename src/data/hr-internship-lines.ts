// src/data/hr-internship-lines.ts — TWO LINES EVERY HR SPECIALISATION LISTING SHARES.
//
// The seventeen HR specialisation listings (templates R01 to R17, mapped to their slugs in
// src/lib/recruitment/internship-terms.ts) are written in two catalogue files: src/data/intern-catalog.ts
// and src/data/intern-catalog-phase4.ts. Both read these two lines, so the mentor line and the review
// line cannot drift apart between them.

/**
 * "Reports to" on the careers page (roles.reporting_to, VARCHAR(200)).
 *
 * It names no person and claims no appointment, because none exists yet: a supervisor is assigned when
 * somebody accountable records it on the listing's desk (the 'supervision' confirmation on
 * /admin/recruitment/seats/[id]). This line does not stand in for that confirmation, and the
 * publication gate still asks for it.
 */
export const HR_INTERN_MENTOR_LINE = 'An appointed mentor in People & Talent, named when you join';

/**
 * The first line of "How the work is judged" (roles.evaluation_criteria): the internship policy's own
 * measure, ENGAGEMENT_POLICIES.Intern.measuredBy in src/lib/engagement-policy.ts, first sentence. A
 * test keeps the two the same.
 */
export const HR_INTERN_REVIEW_LINE = 'Weekly mentor review against a published rubric, plus the completion of the recorded hours.';

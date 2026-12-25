// src/lib/recruitment/internship-terms.ts — WHETHER AN INTERNSHIP LISTING MAY BE PUBLISHED AS WRITTEN.
//
// The recruitment specification's internship terms, checked one listing at a time:
//   - three to six months;
//   - exactly 40 hours a week, training included;
//   - unpaid only where that is lawful and the engagement is appropriately classified;
//   - no experience requirement, no application fee, no deposit, no promise of employment;
//   - mentorship, learning goals, reviews, completion records, withdrawal and grievances provided.
// A listing that fails any of them is HELD for compliant revision. The check names each reason so the
// person revising it knows what to change; it never rewrites a listing itself.
//
// And the publication gate: an opening is published only when somebody accountable has confirmed that
// the work exists, that a supervisor is assigned, that the budget is approved and that the terms are
// compliant. Without all four it is shown as blocked, with the blockers listed. Nothing in code ever
// invents or confirms an opening.
//
// THE 40-HOUR RULE IS A PARAMETER. The internship week in src/lib/engagement-policy.ts is 36 hours
// (six days of six hours, set on 2026-12-04), and the specification asks for exactly 40. Until the
// owner decides which applies, callers pass the figure they are checking against and the screen says
// which one it used. This file does not change the policy.
import { weeksFromDuration } from '@/lib/engagement-policy';
import { statedExperienceMonths } from '@/lib/job-posting';
import { isPaidTrainee } from '@/lib/compensation-text';
import { HR_INTERN_MENTOR_LINE } from '@/data/hr-internship-lines';

export const MIN_WEEKS = 13;  // three months, as weeksFromDuration counts them (52 weeks to the year)
export const MAX_WEEKS = 26;  // six months
export const SPEC_HOURS_PER_WEEK = 40;

/** What the platform provides to every intern, wherever the listing is silent. Each is a real route. */
export const PLATFORM_PROVISIONS = Object.freeze({
  withdrawal: { label: 'Withdrawal at any stage', where: '/portal/applications' },
  grievance: { label: 'A grievance route', where: '/careers/hr-support' },
  appeals: { label: 'An appeal against a decision', where: '/portal/appeals' },
});

export interface InternshipListing {
  slug: string;
  title: string;
  duration: string | null;
  eligibility: string[];
  /** The listing's prose: about, responsibilities and perks, searched for promises it must not make. */
  prose: string[];
  /** Weekly hours stated for this listing, training included, or the policy's when it states none. */
  hoursPerWeek: number | null;
  /** The named mentor or supervisor (roles.reporting_to). */
  mentor: string | null;
  learningGoals: string[];
  /** How the intern's work is reviewed (roles.evaluation_criteria). */
  reviews: string[];
  /** A completion record is issued (the internship certificate). */
  completionRecord: boolean;
  applicationFee: number;
  deposit: number;
  /** A recorded statement of why an unpaid placement is lawful here, and who recorded it. */
  lawfulBasis: string | null;
}

export interface TermsCheck {
  compliant: boolean;
  /** Each reason the listing is held, as an instruction for its revision. */
  holds: string[];
  weeks: number | null;
  paid: boolean;
}

/**
 * Does the mentor line name somebody? The HR specialisation listings share HR_INTERN_MENTOR_LINE,
 * which says a mentor will be appointed and names nobody, honestly, for candidates. It is not a named
 * mentor, so it never clears the terms check's "Name the mentor" hold.
 */
export function mentorNamesSomebody(mentor: string | null | undefined): boolean {
  const m = String(mentor || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return !!m && m !== HR_INTERN_MENTOR_LINE.toLowerCase();
}

const GUARANTEE = /\b(?:guarantee[ds]?|assured|confirmed)\s+(?:an?\s+)?(?:job|jobs|employment|placement|full[- ]time (?:role|position|offer)|ppo|pre[- ]placement offer)\b|\b(?:job|employment|placement|ppo)\s+(?:is\s+)?guaranteed\b/i;

export function checkInternshipTerms(l: InternshipListing, requiredHoursPerWeek: number = SPEC_HOURS_PER_WEEK): TermsCheck {
  const holds: string[] = [];
  const weeks = weeksFromDuration(l.duration);
  if (weeks == null) holds.push('State the duration. An internship runs three to six months.');
  else if (weeks < MIN_WEEKS || weeks > MAX_WEEKS) holds.push('The duration "' + String(l.duration).trim() + '" is outside three to six months.');
  if (l.hoursPerWeek == null) holds.push('State the weekly hours, training included.');
  else if (l.hoursPerWeek !== requiredHoursPerWeek) holds.push(l.hoursPerWeek + ' hours a week; the requirement is exactly ' + requiredHoursPerWeek + ', training included.');
  const paid = isPaidTrainee(l.slug);
  if (!paid && !String(l.lawfulBasis || '').trim()) holds.push('Unpaid: record the lawful basis and classification for an unpaid placement before publishing.');
  const exp = statedExperienceMonths(l.eligibility);
  if (exp != null) holds.push('It asks for ' + Math.round(exp / 12) + ' year(s) of experience. An internship has no experience requirement.');
  if (l.applicationFee > 0) holds.push('It carries an application fee. Applying is free.');
  if (l.deposit > 0) holds.push('It asks for a deposit. No deposit is ever taken.');
  if (l.prose.some((p) => GUARANTEE.test(String(p || '')))) holds.push('It promises employment. An internship never guarantees a job.');
  if (!String(l.mentor || '').trim()) holds.push('Name the mentor or supervisor.');
  else if (!mentorNamesSomebody(l.mentor)) holds.push('Name the mentor or supervisor. The listing says one will be appointed, not who.');
  if (!l.learningGoals.some((g) => String(g || '').trim())) holds.push('State the learning goals.');
  if (!l.reviews.some((g) => String(g || '').trim())) holds.push('State how the work is reviewed.');
  if (!l.completionRecord) holds.push('A completion record must be issued.');
  return { compliant: holds.length === 0, holds, weeks, paid };
}

// ── publication ──────────────────────────────────────────────────────────────────────────────────

/** Somebody accountable confirmed a fact, when, and what they relied on. */
export interface Confirmation { by: string; at: string; note: string }

export interface PublicationInput {
  work: Confirmation | null;
  supervision: Confirmation | null;
  budget: Confirmation | null;
  compliance: Confirmation | null;
  headcount: number | null;
  /** For an internship, its terms check; null for any other engagement. */
  terms: TermsCheck | null;
}

const confirmed = (c: Confirmation | null) => !!c && !!String(c.by || '').trim() && !Number.isNaN(Date.parse(String(c.at || '')));

export function publicationGate(i: PublicationInput): { publishable: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (!confirmed(i.work)) blockers.push('Nobody has confirmed the work exists.');
  if (!confirmed(i.supervision)) blockers.push('Nobody has confirmed a supervisor is assigned.');
  if (!confirmed(i.budget)) blockers.push('Nobody has confirmed the budget.');
  if (!confirmed(i.compliance)) blockers.push('Nobody has confirmed the terms are compliant.');
  if (i.headcount == null || i.headcount < 1) blockers.push('No approved headcount.');
  if (i.terms && !i.terms.compliant) blockers.push(...i.terms.holds.map((h) => 'Terms: ' + h));
  return { publishable: blockers.length === 0, blockers };
}

// ── one listing per specialisation ───────────────────────────────────────────────────────────────

export const SEATS_PER_SPECIALISATION = 8;

export interface SpecialisationListing { slug: string; title: string; seats: number | null; published: boolean; blockers: string[] }

export interface SpecialisationLine {
  key: string;
  title: string;
  match: 'same' | 'close' | 'none';
  listing: SpecialisationListing | null;
  state: 'published' | 'blocked' | 'no listing';
  /** What has to happen for this specialisation to have its 8 seats published. */
  todo: string[];
}

/**
 * The seat plan for a set of required specialisations: one listing each with SEATS_PER_SPECIALISATION
 * seats. `mapping` names the listing each specialisation corresponds to, and how surely; it is data,
 * reviewed by a person, because guessing which listing "is" a specialisation is how two listings end
 * up advertising one job.
 */
export function specialisationPlan(
  required: { key: string; title: string }[],
  mapping: Readonly<Record<string, { slug: string; match: 'same' | 'close' } | null>>,
  listings: SpecialisationListing[],
): { lines: SpecialisationLine[]; seatsRequired: number; seatsPublished: number; published: number; blocked: number; missing: number } {
  const bySlug = new Map(listings.map((l) => [l.slug, l]));
  const lines: SpecialisationLine[] = required.map((r) => {
    const m = mapping[r.key] || null;
    const listing = m ? bySlug.get(m.slug) || null : null;
    const todo: string[] = [];
    if (!listing) {
      todo.push(m ? 'The mapped listing ' + m.slug + ' is not in the roles register.' : 'No listing exists for this specialisation. Create one as a draft for an authorised person to confirm.');
      return { key: r.key, title: r.title, match: m ? m.match : 'none', listing: null, state: 'no listing', todo };
    }
    if (m && m.match === 'close') todo.push('Confirm that ' + listing.title + ' is this specialisation, or create a separate listing.');
    if (listing.seats !== SEATS_PER_SPECIALISATION) todo.push('Set ' + SEATS_PER_SPECIALISATION + ' seats (now ' + (listing.seats == null ? 'none recorded' : listing.seats) + ').');
    todo.push(...listing.blockers);
    const state = listing.published && listing.blockers.length === 0 && listing.seats === SEATS_PER_SPECIALISATION && m!.match === 'same' ? 'published' : 'blocked';
    return { key: r.key, title: r.title, match: m!.match, listing, state, todo };
  });
  const published = lines.filter((l) => l.state === 'published').length;
  return {
    lines,
    seatsRequired: required.length * SEATS_PER_SPECIALISATION,
    seatsPublished: published * SEATS_PER_SPECIALISATION,
    published,
    blocked: lines.filter((l) => l.state === 'blocked').length,
    missing: lines.filter((l) => l.state === 'no listing').length,
  };
}

/**
 * The seventeen HR specialisations (catalogue templates R01 to R17) mapped to the live internship
 * listings that correspond to them. 'close' means a person must confirm the match; null means no
 * listing exists. Reviewed against the role catalogue on 2026-12-25, and reviewed again the same day
 * when R13 and R14 were given listings of their own (employee-relations-intern and
 * performance-management-intern, in src/data/intern-catalog.ts).
 *
 * R03 and R15 stay 'close' until the owner confirms them. The likely reading is that R03 Technical HR
 * is technical recruitment (technical-recruitment-intern) and R15 Compensation & Benefits is total
 * rewards (total-rewards-intern, whose keywords include 'Compensation and Benefits'), but deciding that
 * a listing IS a specialisation is the owner's call, not an inference from a description: a wrong
 * match gives a hire the wrong duty card. When it is confirmed, change 'close' to 'same' here and
 * /admin/recruitment/specialisations posts them with the rest.
 */
export const HR_SPECIALISATION_LISTINGS: Readonly<Record<string, { slug: string; match: 'same' | 'close' } | null>> = Object.freeze({
  R01: { slug: 'human-resources-intern', match: 'same' },
  R02: { slug: 'talent-acquisition-intern', match: 'same' },
  R03: { slug: 'technical-recruitment-intern', match: 'close' },
  R04: { slug: 'campus-recruitment-intern', match: 'same' },
  R05: { slug: 'hr-operations-intern', match: 'same' },
  R06: { slug: 'learning-development-intern', match: 'same' },
  R07: { slug: 'employee-engagement-intern', match: 'same' },
  R08: { slug: 'hr-analytics-intern', match: 'same' },
  R09: { slug: 'hr-technology-intern', match: 'same' },
  R10: { slug: 'employer-branding-intern', match: 'same' },
  R11: { slug: 'people-operations-intern', match: 'same' },
  R12: { slug: 'people-strategy-intern', match: 'same' },
  R13: { slug: 'employee-relations-intern', match: 'same' },
  R14: { slug: 'performance-management-intern', match: 'same' },
  R15: { slug: 'total-rewards-intern', match: 'close' },
  R16: { slug: 'workforce-planning-intern', match: 'same' },
  R17: { slug: 'organizational-development-intern', match: 'same' },
});

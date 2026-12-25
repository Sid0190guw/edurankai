// src/lib/recruitment/experience.ts — RELEVANT EXPERIENCE, COUNTED ONCE, AND WHAT IT QUALIFIES FOR.
//
// The rules, from the recruitment specification:
//   - An Assistant role PREFERS 18 months of relevant experience and has NO minimum.
//   - Associate and above REQUIRE at least 24 VERIFIED relevant months, plus the role's own approved
//     criteria.
//   - Levels are structured (the role's level column), never read from title keywords.
//   - Every kind of evidenced involvement counts: paid or unpaid internships, projects, research,
//     freelance work, running a business, employment, volunteering and anything else with evidence.
//   - Overlapping periods are merged, so two things done in the same month are one month.
//   - Hours are shown separately and never converted into months: ten hours a week for a year is a
//     year of involvement at ten hours a week, not three months.
//   - Anything uncertain goes to a reviewer. Nothing is silently counted or silently dropped.
//   - Direct entry: nobody has to have held a junior role here first. A licence the role requires is
//     never waived.
//
// Months are calendar months, counted inclusively: January to March is three months.

export type ExperienceKind = 'employment' | 'internship' | 'project' | 'research' | 'freelance' | 'business' | 'volunteer' | 'other';

export interface ExperienceItem {
  id: string;
  kind: ExperienceKind;
  title: string;
  /** YYYY-MM. */
  start: string | null;
  /** YYYY-MM, or null when ongoing. */
  end: string | null;
  paid: boolean | null;
  /** Relevant to the role being considered. Null until somebody decides. */
  relevant: boolean | null;
  /** Checked by a named reviewer against evidence. */
  verified: boolean;
  hoursPerWeek: number | null;
  /** A link or reference a reviewer can open. */
  evidence: string | null;
}

export interface ExperienceSummary {
  /** Distinct calendar months covered by relevant, verified items. */
  verifiedRelevantMonths: number;
  /** Distinct calendar months covered by relevant items, verified or not. */
  claimedRelevantMonths: number;
  /** Per item: months and stated hours, side by side and never combined. */
  items: { id: string; title: string; kind: ExperienceKind; months: number | null; hoursPerWeek: number | null; counted: 'verified' | 'claimed' | 'not counted' }[];
  /** Items a reviewer must look at, with the reason. */
  review: { id: string; title: string; reason: string }[];
}

const YM = /^(\d{4})-(0[1-9]|1[0-2])$/;
const monthIndex = (ym: string) => { const m = YM.exec(ym)!; return Number(m[1]) * 12 + Number(m[2]) - 1; };

export function summariseExperience(items: ExperienceItem[], asOf: string): ExperienceSummary {
  if (!YM.test(asOf)) throw new Error('asOf must be YYYY-MM.');
  const now = monthIndex(asOf);
  const verified = new Set<number>(), claimed = new Set<number>();
  const out: ExperienceSummary = { verifiedRelevantMonths: 0, claimedRelevantMonths: 0, items: [], review: [] };
  for (const it of items) {
    const flag = (reason: string) => out.review.push({ id: it.id, title: it.title, reason });
    let months: number | null = null;
    let range: [number, number] | null = null;
    if (!it.start || !YM.test(it.start)) flag('No start month, so it cannot be counted.');
    else if (it.end && !YM.test(it.end)) flag('The end month is not a month (YYYY-MM).');
    else {
      const s = monthIndex(it.start), e = Math.min(it.end ? monthIndex(it.end) : now, now);
      if (s > now) flag('It starts in the future.');
      else if (e < s) flag('It ends before it starts.');
      else { range = [s, e]; months = e - s + 1; }
    }
    if (it.relevant === null) flag('Nobody has decided whether it is relevant to this role.');
    if (it.relevant && !it.evidence) flag('There is no evidence to check it against.');
    if (it.relevant && it.evidence && !it.verified) flag('Evidence is given but not yet verified.');
    if (it.hoursPerWeek != null && (!(it.hoursPerWeek > 0) || it.hoursPerWeek > 80)) flag('The weekly hours look wrong.');
    let counted: 'verified' | 'claimed' | 'not counted' = 'not counted';
    if (range && it.relevant) {
      for (let m = range[0]; m <= range[1]; m++) { claimed.add(m); if (it.verified) verified.add(m); }
      counted = it.verified ? 'verified' : 'claimed';
    }
    out.items.push({ id: it.id, title: it.title, kind: it.kind, months, hoursPerWeek: it.hoursPerWeek, counted });
  }
  out.verifiedRelevantMonths = verified.size;
  out.claimedRelevantMonths = claimed.size;
  return out;
}

// ── levels ───────────────────────────────────────────────────────────────────────────────────────

export type Level = 'intern' | 'apprentice' | 'assistant' | 'associate' | 'senior' | 'lead' | 'executive';

/**
 * The structured level column (roles.level) to the specification's ladder. Junior is the Assistant
 * tier and Mid the Associate tier. This is data so that it can be reviewed in one place; a role's
 * TITLE is never consulted.
 */
export const LEVEL_FROM_ROLE: Readonly<Record<string, Level>> = Object.freeze({
  Intern: 'intern', Apprentice: 'apprentice', Junior: 'assistant', Mid: 'associate', Senior: 'senior', Lead: 'lead', 'C-Level': 'executive',
});

export function levelFromRole(level: string | null | undefined): Level | null {
  return LEVEL_FROM_ROLE[String(level || '').trim()] || null;
}

export const ASSISTANT_PREFERRED_MONTHS = 18;
export const ASSOCIATE_MINIMUM_MONTHS = 24;

export interface Eligibility {
  /** 'review' when the answer depends on verification or on criteria nobody has assessed yet. */
  outcome: 'eligible' | 'not yet' | 'review';
  reasons: string[];
}

/**
 * What the counted experience qualifies for at a level. A recommendation to a human reviewer: the
 * decision, and any exception, is theirs.
 */
export function eligibilityFor(level: Level, s: ExperienceSummary, o: { approvedCriteriaMet: boolean | null; requiredLicences: string[]; heldLicences: string[] }): Eligibility {
  const reasons: string[] = [];
  const held = new Set(o.heldLicences.map((l) => l.trim().toLowerCase()));
  const missingLicences = o.requiredLicences.filter((l) => l.trim() && !held.has(l.trim().toLowerCase()));
  if (missingLicences.length) reasons.push('Required licence not held: ' + missingLicences.join(', ') + '. A required licence is never waived.');
  if (level === 'intern' || level === 'apprentice') {
    reasons.push('No experience is required for this level.');
    return { outcome: missingLicences.length ? 'not yet' : 'eligible', reasons };
  }
  if (level === 'assistant') {
    reasons.push(s.verifiedRelevantMonths >= ASSISTANT_PREFERRED_MONTHS
      ? 'Meets the preferred ' + ASSISTANT_PREFERRED_MONTHS + ' months.'
      : 'Below the preferred ' + ASSISTANT_PREFERRED_MONTHS + ' months, which is a preference and not a minimum.');
    return { outcome: missingLicences.length ? 'not yet' : 'eligible', reasons };
  }
  reasons.push('Direct entry: no earlier role here is needed.');
  let outcome: Eligibility['outcome'] = 'eligible';
  if (s.verifiedRelevantMonths < ASSOCIATE_MINIMUM_MONTHS) {
    if (s.claimedRelevantMonths >= ASSOCIATE_MINIMUM_MONTHS) {
      outcome = 'review';
      reasons.push(s.verifiedRelevantMonths + ' verified relevant months; ' + s.claimedRelevantMonths + ' once the rest is verified. Verify before deciding.');
    } else {
      outcome = 'not yet';
      reasons.push(s.verifiedRelevantMonths + ' verified relevant months; this level needs at least ' + ASSOCIATE_MINIMUM_MONTHS + '.');
    }
  } else {
    reasons.push(s.verifiedRelevantMonths + ' verified relevant months, at least the ' + ASSOCIATE_MINIMUM_MONTHS + ' required.');
  }
  if (o.approvedCriteriaMet === null) { if (outcome === 'eligible') outcome = 'review'; reasons.push('The role\'s approved criteria have not been assessed yet.'); }
  else if (!o.approvedCriteriaMet) { outcome = 'not yet'; reasons.push('The role\'s approved criteria are not met.'); }
  if (missingLicences.length) outcome = 'not yet';
  return { outcome, reasons };
}

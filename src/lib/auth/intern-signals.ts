// src/lib/auth/intern-signals.ts — the ONE ordered answer to "is this person an intern?".
//
// WHY THIS FILE EXISTS. Two modules asked that question, and both asked it the same wrong way.
// src/lib/auth/workspace-access.ts GIVES an intern their own screen; src/lib/auth/intern-guard.ts
// BLOCKS an intern out of /admin and demotes the account. Each tested, in its own copy, whether
// employment_type or designation CONTAINED the letters i-n-t-e-r-n. "Internal Auditor" contains
// them. Those two are the same decision seen from opposite sides — the door that opens and the door
// that closes — and two copies of one rule disagree the moment either is touched. So there is one
// rule, here, and both import it.
//
// THE ORDER IS THE FIX, and it needs no new schema. Structured values from closed vocabularies are
// asked FIRST; the substring test survives only as the last arm, because for a record HR added by
// hand it is the only signal that exists at all.
//
//   1. hr_employees.classification = 'intern'            — the compliance register said so.
//   2. an APPLIED conversion out of the internship       — settles it as NOT an internship
//      (/admin/hr/promotions, employment type Full-time, Part-time or Contract), provided the
//      record's own text no longer names one.
//   3. roles.level in ('Intern','Apprentice')            — the job role they were hired into.
//   4. a REVIEWED classification naming something else   — settles it as NOT an internship.
//   5. otherwise: the free text on employment_type / designation  (today's whole test).
//
// WHY ARM 2 EXISTS (2026-12-26). Arm 3 reads the role somebody was HIRED into, through
// hr_employees.application_id, and that link never changes. So an intern who graduated into a new
// role stayed an intern for good: the HR desk refused them, the automatic desk grant refused them and
// a lead appointment refused them, although HR had recorded the move. The move IS recorded, in one
// deliberate place: a designation change on /admin/hr/promotions that sets the employment type after
// the change. It is raised by somebody holding employee.manage, decided by the approval chain and
// applied by syncMoves(), with the reason and the previous values kept on the row. That is a
// statement by people, approved, and it is newer than the hire; the hired role is history.
//
// IT IS NOT THE CLASSIFICATION REVIEW, deliberately. /admin/hr/classification pre-selects each
// person's current value, which is the column default 'permanent' for every hire, so pressing Save to
// record somebody's country stamps a "reviewed permanent" on an intern. Letting that outrank the hired
// role would un-intern real interns by accident. A conversion cannot be made by accident: it names
// the employment type it changes to.
//
// AND IT YIELDS TO THE RECORD'S OWN TEXT. A conversion whose designation still names an internship,
// or an employment type edited back to 'Internship' afterwards, is read as an internship: two
// statements disagree, and the strict answer is the safe one.
//
// WHY ARM 4 DEMANDS THE REVIEW STAMP, and why this is the load-bearing line in the file.
// `classification` was added by `ALTER TABLE hr_employees ADD COLUMN ... DEFAULT 'permanent'`
// (src/lib/hr-classification.ts:15), so EVERY pre-existing row reads 'permanent' whether or not a
// human ever looked at it. Letting that default answer "not an intern" would un-intern every intern
// nobody has classified yet — which is to say it would hand the admin console back to exactly the
// people the 2026 promotion incident handed it to. `classification_reviewed_at` is stamped by the
// one writer that sets the value (/admin/hr/classification, index.astro:22), so its PRESENCE is the
// difference between a default and a statement. Arm 4 fires only on a statement.
//
// The vocabulary is read from CLASSIFICATIONS rather than restated, so there is one list of what a
// classification may be. A value outside it — that page performs no server-side validation, so a
// crafted POST can store any string — is NOT a settled answer and falls through to arm 5, which is
// today's behaviour and the safe direction.
//
// ARM 5 IS BORROWED, NOT WRITTEN AGAIN. src/lib/auth/admin-access.ts — the gate on the /admin door —
// already tightened the free-text test to `\bintern(?!al)` and its comment asks, by name, for these
// two callers to adopt it when they are fixed. This is that commit. There was a THIRD copy of the
// rule and now there is one expression: the door, the guard and the workspace gate all judge the
// free-text columns identically, so an "Internal Auditor" can no longer be waved through one and
// demoted by another.
import { CLASSIFICATIONS, INTERNSHIP_CLASSIFICATIONS } from '@/lib/hr-classification';
import { isInternshipRecord } from '@/lib/auth/admin-access';

/**
 * Everything the rule may look at. Every field is optional and a caller supplies only what its
 * query could actually answer: a missing signal must degrade to the arm below it, never to a
 * confident "no". Both readers fetch the structured columns best-effort for that reason.
 */
export interface InternSignals {
  /** hr_employees.classification. */
  classification?: string | null;
  /** hr_employees.classification_reviewed_at. Only its PRESENCE is read — never its value. */
  classificationReviewedAt?: unknown;
  /** roles.level, reached through hr_employees.application_id -> applications.role_id. */
  seniority?: string | null;
  /** hr_employees.employment_type. Free text, written inconsistently ('Internship' vs 'full_time'). */
  employmentType?: string | null;
  /** hr_employees.designation. Free text. */
  designation?: string | null;
  /**
   * The employment type set by the most recent APPLIED designation change that set one
   * (hr_promotions.to_employment_type, /admin/hr/promotions). Null when there is none, or when it
   * could not be read — and a read that did not answer is never taken as a conversion.
   * src/lib/auth/intern-conversion.ts reads it, and only when needsConversionSignal() says it could
   * change the answer.
   */
  convertedToEmploymentType?: string | null;
}

const norm = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/** role_level values that ARE an internship. The enum is at src/lib/db/schema.ts:18-20. */
const INTERN_LEVELS: ReadonlySet<string> = new Set(['intern', 'apprentice']);

/**
 * The employment types a designation change can convert an internship INTO. They are the three
 * values /admin/hr/promotions offers besides 'Intern' (src/lib/hr-lifecycle.ts requestPromotion
 * accepts exactly 'Intern', 'Full-time', 'Part-time' and 'Contract'). 'Intern' is a further
 * internship term and converts nothing. Compared lower-cased.
 */
export const CONVERSION_EMPLOYMENT_TYPES: readonly string[] = Object.freeze(['full-time', 'part-time', 'contract']);
const CONVERSION_SET: ReadonlySet<string> = new Set(CONVERSION_EMPLOYMENT_TYPES);

/** Is this the employment type of a conversion out of an internship? */
export function isConversionType(v: unknown): boolean {
  return CONVERSION_SET.has(norm(v));
}

/**
 * COULD A CONVERSION CHANGE THE ANSWER FOR THIS RECORD? Only then is it worth a read.
 *
 * True exactly when arm 1 does not decide (the register does not say intern), arm 3 would decide
 * "intern" (the hired role is an Intern or Apprentice level), and the record's own text does not name
 * an internship (so arm 2 could fire). In every other case the answer is the same with or without
 * the conversion, so the readers skip the query: most people on the portal are not intern-level hires
 * and pay nothing for this.
 */
export function needsConversionSignal(signals: InternSignals | null | undefined): boolean {
  if (!signals) return false;
  if (INTERNSHIP_CLASSIFICATIONS.has(norm(signals.classification))) return false;
  if (!INTERN_LEVELS.has(norm(signals.seniority))) return false;
  return !isInternshipRecord(signals.employmentType, signals.designation);
}

/**
 * Every classification that is not an internship, derived from the single vocabulary so a value
 * added there cannot be missed here. Declared before the function that reads it: `const` is not
 * hoisted, and a reader reaching a later declaration has taken pages down on this project.
 *
 * IT SUBTRACTS A SET, NOT A STRING, AND THAT IS THE WHOLE POINT. This read `k !== 'intern'` while
 * 'intern' was the only internship key in the spine. The moment `intern_unpaid` and `apprentice`
 * were added to CLASSIFICATIONS, that expression would have called a REVIEWED unpaid intern a
 * settled non-intern — quietly handing the trainee population whatever an ordinary employee can
 * reach, through a line nobody would have thought to look at. INTERNSHIP_CLASSIFICATIONS is
 * declared in the same file as the vocabulary it partitions, so adding a key forces the decision to
 * be made there rather than being made by accident here.
 */
const SETTLED_NON_INTERN: ReadonlySet<string> = new Set(
  Object.keys(CLASSIFICATIONS)
    .filter((k) => !INTERNSHIP_CLASSIFICATIONS.has(k))
    .map((k) => k.toLowerCase()),
);

/**
 * Is this engagement an internship? First match wins, top to bottom.
 *
 * Issues no query and reads no session: it decides over a row already in hand, and the callers do
 * all the reading. (The module's imports do reach src/lib/db transitively — both of them are ordinary
 * application modules — so "pure" describes this function, not the import graph.)
 *
 * This is the only thing that decides. Anything that needs the answer calls it rather than repeating
 * the test, which is the entire point of the file.
 */
export function resolveIsIntern(signals: InternSignals | null | undefined): boolean {
  if (!signals) return false;

  const classification = norm(signals.classification);
  const seniority = norm(signals.seniority);

  // 1 — the register. A person the register calls an intern is one, whatever else was recorded.
  if (INTERNSHIP_CLASSIFICATIONS.has(classification)) return true;

  // 2 — an applied conversion out of the internship, which the record's own text agrees with. The
  // only arm that outranks the hired role, and the reason it needs a deliberate, approved act.
  if (isConversionType(signals.convertedToEmploymentType)
    && !isInternshipRecord(signals.employmentType, signals.designation)) return false;

  // 3 — the role they were hired into. Only ever ADDS an intern: somebody hired into an
  // Intern/Apprentice role is one however their designation was typed, until arm 2 says otherwise.
  if (INTERN_LEVELS.has(seniority)) return true;

  // 4 — a reviewed classification, which needs evidence of a human.
  const reviewed = signals.classificationReviewedAt !== null
    && signals.classificationReviewedAt !== undefined
    && String(signals.classificationReviewedAt).trim() !== '';
  if (reviewed && SETTLED_NON_INTERN.has(classification)) return false;

  // 5 — the free text, and the only signal a hand-added record carries at all.
  return isInternshipRecord(signals.employmentType, signals.designation);
}

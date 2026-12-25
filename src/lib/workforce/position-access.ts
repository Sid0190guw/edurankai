// src/lib/workforce/position-access.ts — WHAT A POSITION OPENS FOR THE PERSON HIRED INTO IT, and when.
// Pure: every function here takes facts that were already read and returns a decision. No database.
//
// THE OWNER'S RULE. "As we onboard the hired candidate they should get their features from there, with
// no manual assigning; the operations people do the onboarding carefully." The Enterprise OS directive
// says the same thing from the other side (section 8): "Creating or publishing a job must not
// automatically grant access to applicants. Access shall activate only after verified appointment,
// onboarding, identity linking and appropriate authorisation." So the trigger is the one act the people
// team already performs for every joiner — marking onboarding complete — and nothing else:
//
//   hired          the employee record exists (the hire created it)
//   onboarded      hr_employees.onboarding_status = 'complete', set by HR on /admin/hr/reconciliation or
//                  on the HR desk, after the joining details were checked
//   linked         the person signed in is the one the record belongs to (requireEmployee)
//   open           the record is active; closing it closes everything below on the next request
//
// HR DEPARTMENT FIRST. The People & Talent department (catalogue id 'people') is the first department
// with a position bundle: its people get the HR workbench (src/lib/hrms/hr-workbench.ts), their
// specialisation's calculators and duty card. It reads and writes no record, so it is safe for an
// internship, which is what nearly every HR hire is. The HR DESK (live employee records, company-wide
// leave decisions) is NOT opened by this file: it is a sensitive authority that the platform grants one
// person at a time (src/lib/talent/access.ts states the rule), and it still comes from the account's role.
//
// DERIVED, NOT STORED. Nothing here writes a grant. The decision is recomputed on every request from the
// record as it stands, so a closed record, a department move or an onboarding status moved back takes
// the workbench away on the next page load without anybody remembering to revoke it. That is why the
// record's OWN department decides whenever it holds one (inHrDepartment): the role somebody was hired
// into never changes, so letting it outrank a transfer would keep the workbench open after a move out.
import { specialisationForSlug, specialisationCard, toolKeysFor, type SpecialisationCard } from '@/lib/hrms/hr-workbench';
import { resolveIsIntern } from '@/lib/auth/intern-signals';
import { isInternshipRecord } from '@/lib/auth/admin-access';

/**
 * The departments whose people get the HR workbench. The only department literal in the workforce
 * layer, kept here so the widget registry stays free of literals (src/lib/workforce/widgets.ts rule 1).
 * 'people' is the id the role catalogue gives People & Talent (src/data/role-catalog.ts) and the id the
 * catalogue import writes to departments and roles; the main hire path copies the role's department
 * onto the employee record (src/lib/hr/sync.ts).
 */
export const HR_DEPARTMENT_IDS: readonly string[] = Object.freeze(['people']);

/** Compared as trimmed text: departments.id is a slug in one schema file and a UUID in another. */
export function isHrDepartment(id: unknown): boolean {
  const s = String(id ?? '').trim().toLowerCase();
  return !!s && HR_DEPARTMENT_IDS.includes(s);
}

/** The onboarding status that opens a position's features. One word, so it cannot drift. */
export const ONBOARDED = 'complete';

export function isOnboarded(status: unknown): boolean {
  return String(status ?? '').trim().toLowerCase() === ONBOARDED;
}

// ---------------------------------------------------------------------------------------------
// The workbench decision
// ---------------------------------------------------------------------------------------------

export type RecordState = 'ok' | 'none' | 'inactive' | 'ambiguous' | 'failed' | 'not-signed-in';

export interface HiredRole {
  slug: string | null;
  title: string | null;
  departmentId: string | null;
}

export interface WorkbenchFacts {
  /** holdsCapability(user, 'employee.manage') — the compiled matrix, as every HR gate asks. */
  holdsEmployeeManage: boolean;
  record: RecordState;
  isIntern: boolean;
  onboardingStatus: string | null;
  recordDepartmentId: string | null;
  designation: string | null;
  /** The role the record was hired into, through hr_employees.application_id. */
  hiredRole: HiredRole | null;
  /** 'failed' means the read did not answer: never treated as "not in HR". */
  hiredRoleRead: 'ok' | 'none' | 'failed';
  /** requireEmployee's own sentence, for the record states that refuse. */
  denial?: { title: string; reason: string } | null;
}

export type WorkbenchView = 'staff' | 'intern' | 'employee';

export interface WorkbenchOpen {
  ok: true;
  view: WorkbenchView;
  /** The specialisation the person was hired into, when the listing maps to R01-R17. */
  specialisation: SpecialisationCard | null;
  /** 'close' when a person still has to confirm the listing is that specialisation. */
  match: 'same' | 'close' | null;
  /** The tool keys to start with. Empty means "all of them". */
  toolKeys: string[];
  /** The hired role's title, or the record's designation. */
  roleTitle: string | null;
}

export type WorkbenchDecision =
  | WorkbenchOpen
  | { ok: false; kind: 'redirect'; to: string }
  | { ok: false; kind: 'waiting'; title: string; reason: string; onboardingStatus: string; specialisation: SpecialisationCard | null; roleTitle: string | null }
  | { ok: false; kind: 'refused'; title: string; reason: string };

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Does the record's own department answer the question by itself? It does when it is a readable
 * catalogue id ('people', 'engineering'). It does not when it is empty, or a uuid that cannot be
 * compared with a catalogue id; then the role the person was hired into answers instead. Used also to
 * decide whether a failed hired-role read leaves the answer unknown.
 */
export function departmentDecides(recordDepartmentId: string | null | undefined): boolean {
  const own = String(recordDepartmentId ?? '').trim();
  return own !== '' && !UUID_TEXT.test(own);
}

/**
 * Is this record in the HR department?
 *
 * THE RECORD'S OWN DEPARTMENT DECIDES whenever it holds a department this layer can read (a slug such
 * as 'people'). A transfer rewrites it (src/lib/hr-lifecycle.ts) and leaves the application alone, so
 * the role somebody was hired into is history, not a current fact: a person moved out of People &
 * Talent stops being HR on the next request.
 *
 * Only when the record has no department, or holds a UUID this layer cannot name (departments.id is a
 * UUID in db/hr-schema.sql and a slug in src/lib/db/schema.ts), does the role they were hired into
 * answer instead: one of the R01-R17 listings, or a role filed under People & Talent.
 */
export function inHrDepartment(f: Pick<WorkbenchFacts, 'hiredRole' | 'recordDepartmentId'>): boolean {
  if (departmentDecides(f.recordDepartmentId)) return isHrDepartment(f.recordDepartmentId);
  if (f.hiredRole && specialisationForSlug(f.hiredRole.slug)) return true;
  return !!f.hiredRole && isHrDepartment(f.hiredRole.departmentId);
}

const STATUS_WORDS: Readonly<Record<string, string>> = Object.freeze({
  pending: 'not started',
  submitted: 'submitted, waiting for HR to check your details',
  verified: 'checked by HR, waiting to be marked complete',
});

/**
 * MAY THIS PERSON OPEN THE HR WORKBENCH, AND WHAT DO THEY SEE?
 *
 * In order:
 *   1. not signed in: sign in.
 *   2. a closed record: refused. Somebody who has left keeps nothing because an account still exists.
 *   3. HR staff by capability (employee.manage) with no record, or an open record that is not an
 *      internship: every tool, their specialisation first when the hired role maps to one.
 *   4. an open record in the HR department: their specialisation's tools once onboarding is complete;
 *      before that, a page saying what is outstanding and who completes it.
 *   5. an open record where the hired role could not be read and the record's own department is not
 *      HR: refused as "could not confirm", never as "not in HR" — a failed read is not a fact.
 *   6. anybody else: refused, with where their own workspace is.
 */
export function decideWorkbench(f: WorkbenchFacts, next: string): WorkbenchDecision {
  if (f.record === 'not-signed-in') {
    return { ok: false, kind: 'redirect', to: '/portal/login?next=' + encodeURIComponent(next) };
  }
  if (f.record === 'inactive') {
    return { ok: false, kind: 'refused', title: 'Your employee record is closed',
      reason: 'The HR workbench belongs to people currently working in HR. Your record is no longer active, so it stays closed. If that is not right, ask the people desk to check your record.' };
  }
  if (f.record === 'failed' || f.record === 'ambiguous') {
    return { ok: false, kind: 'refused',
      title: f.denial?.title || 'We could not confirm your record just now',
      reason: f.denial?.reason || 'The workbench checks your own employee record before it opens. That check did not answer. Nothing has changed; reload in a moment.' };
  }

  const matched = f.hiredRole ? specialisationForSlug(f.hiredRole.slug) : null;
  const card = matched ? specialisationCard(matched.key) : null;
  const roleTitle = (f.hiredRole && f.hiredRole.title) || f.designation || null;

  // 3. HR staff by capability.
  if (f.holdsEmployeeManage && (f.record === 'none' || (f.record === 'ok' && !f.isIntern))) {
    return { ok: true, view: 'staff', specialisation: card, match: matched ? matched.match : null,
      toolKeys: card ? toolKeysFor(card.key) : [], roleTitle };
  }

  if (f.record === 'none') {
    return { ok: false, kind: 'refused',
      title: f.denial?.title || 'No employee record is linked to this account',
      reason: f.denial?.reason || 'The HR workbench opens for people working in HR once their employee record exists and onboarding is complete. If you have joined, ask the people desk to link your record to this account.' };
  }

  // record === 'ok' from here.
  if (inHrDepartment(f)) {
    if (!isOnboarded(f.onboardingStatus)) {
      const s = String(f.onboardingStatus || 'pending').trim().toLowerCase();
      // One sentence: where they are. The page's step list carries the process, so it is not told twice.
      return { ok: false, kind: 'waiting',
        title: 'Your HR workbench opens when onboarding is complete',
        reason: 'Your onboarding is ' + (STATUS_WORDS[s] || s.replace(/_/g, ' ')) + '. Nobody has to give you anything else.',
        onboardingStatus: s, specialisation: card, roleTitle };
    }
    return { ok: true, view: f.isIntern ? 'intern' : 'employee', specialisation: card,
      match: matched ? matched.match : null, toolKeys: card ? toolKeysFor(card.key) : [], roleTitle };
  }

  // A failed role read leaves the answer unknown only when the record's own department could not give it.
  if (f.hiredRoleRead === 'failed' && !departmentDecides(f.recordDepartmentId)) {
    return { ok: false, kind: 'refused', title: 'We could not confirm your role just now',
      reason: 'The workbench checks which role you were hired into before it opens. That check did not answer. Nothing has changed; reload in a moment.' };
  }
  return { ok: false, kind: 'refused', title: 'The HR workbench is for People & Talent',
    reason: 'It opens for people hired into the HR department. Your own workspace, with everything your role includes, is at /portal/employee.' };
}

// ---------------------------------------------------------------------------------------------
// The door on the workspace
// ---------------------------------------------------------------------------------------------

export type WorkbenchDoor = 'open' | 'waiting' | null;

/**
 * Whether the workspace shows a door to the workbench, from facts the composer already holds (no
 * query). Never wider than decideWorkbench(): it admits on the record's own department and on the
 * HR-staff capability only, both of which the page admits too. A person the page admits through the
 * hired role alone (a record with no department, or one this layer cannot name) sees the door on their
 * track portal, and the link in the notification that onboarding is complete, instead.
 */
export function workbenchDoor(f: {
  hasRecord: boolean;
  recordActive: boolean;
  isIntern: boolean;
  holdsEmployeeManage: boolean;
  recordDepartmentId: string | null;
  onboardingStatus: string | null;
}): WorkbenchDoor {
  if (f.hasRecord && !f.recordActive) return null;
  if (f.holdsEmployeeManage && (!f.hasRecord || !f.isIntern)) return 'open';
  if (f.hasRecord && isHrDepartment(f.recordDepartmentId)) return isOnboarded(f.onboardingStatus) ? 'open' : 'waiting';
  return null;
}

// ---------------------------------------------------------------------------------------------
// The permission preview (directive section 8)
// ---------------------------------------------------------------------------------------------

export interface PreviewLine {
  /** What the person gets, in a few words. */
  label: string;
  /** Where it lives, when it is a page. */
  href: string | null;
  /** What it contains and when it opens. */
  detail: string;
}

export interface PositionPreview {
  /**
   * The person hired into it will be treated as an intern: the HR desk and the internship pages decide
   * with resolveIsIntern() over the record the hire writes (its level, and its title as designation).
   */
  internship: boolean;
  /** The admin console's own internship test (isInternshipRecord, on the title) would also recognise them. */
  consoleSeesInternship: boolean;
  /**
   * The role SAYS internship somewhere (engagement type, level or title) but the platform will not treat
   * the hire as one. Said to the editor, because that is where it can be fixed.
   */
  mismatch: string | null;
  hrDepartment: boolean;
  specialisation: SpecialisationCard | null;
  match: 'same' | 'close' | null;
  /** What opens for the person hired into it, and when. */
  opens: PreviewLine[];
  /** What it never opens, said plainly. */
  never: string[];
  /** What publishing the listing grants to applicants: nothing. */
  publishing: string;
}

/** The words that make a role READ as an internship to a person. Used only to spot a mismatch. */
const SAYS_INTERNSHIP = /\b(intern|internship|apprentice|apprenticeship|trainee)\b/i;

/**
 * WHAT THE PERSON HIRED INTO THIS ROLE WILL GET — shown to whoever creates or edits the role, before it
 * is published, so the access a position carries is visible where the position is defined.
 *
 * IT USES THE GATES' OWN RULES, NOT A GUESS. The hire path writes the record as employment_type
 * 'full_time' with the role title as designation (src/lib/hr/sync.ts) and reaches the role's level
 * through the application, so the preview asks resolveIsIntern() (the HR desk and the internship pages)
 * and isInternshipRecord() (the admin console) about exactly that record. A preview that promised a
 * refusal the gate does not make would be a false assurance to the person deciding the role.
 */
export function previewPositionAccess(role: {
  slug: string | null;
  title: string | null;
  departmentId: string | null;
  level: string | null;
  engagementType: string | null;
}): PositionPreview {
  const internship = resolveIsIntern({ seniority: role.level, employmentType: 'full_time', designation: role.title });
  const consoleSeesInternship = isInternshipRecord('full_time', role.title);
  const saysInternship = SAYS_INTERNSHIP.test(String(role.level || '')) || SAYS_INTERNSHIP.test(String(role.engagementType || ''))
    || SAYS_INTERNSHIP.test(String(role.title || ''));
  const mismatch = saysInternship && !internship
    ? 'This role reads as an internship, but the person hired into it will be treated as an employee: the platform '
      + 'recognises an internship by the level (Intern or Apprentice) or by "Intern" in the title. Set the level to '
      + 'Intern or Apprentice if it is one.'
    : null;
  const matched = specialisationForSlug(role.slug);
  const card = matched ? specialisationCard(matched.key) : null;
  // The hire copies the role's department onto the record (src/lib/hr/sync.ts), so the record the
  // person will have is asked the same question the workbench asks of it.
  const hr = inHrDepartment({
    hiredRole: { slug: role.slug, title: role.title, departmentId: role.departmentId },
    recordDepartmentId: role.departmentId,
  });

  const opens: PreviewLine[] = [
    { label: 'Their own workspace', href: '/portal/employee',
      detail: 'From the day the hire creates their employee record: tasks, attendance, leave, the daily report, documents and messages'
        + (internship ? ', plus the internship pages (weekly schedule, credits, evidence, completion).' : '.') },
  ];
  if (hr) {
    const tools = card ? toolKeysFor(card.key).length : 0;
    opens.push({ label: 'HR workbench', href: '/portal/employee/workbench',
      detail: (card
        ? 'Specialisation ' + card.key + ' ' + card.name + ': the duty card (' + card.skill.toLowerCase() + ') and ' + tools + ' calculator' + (tools === 1 ? '' : 's') + ' to start with, out of 27.'
        : 'All 27 HR and recruitment calculators.')
        + ' Opens by itself when HR marks onboarding complete, and closes when the record closes. It reads and stores no record.' });
  }
  const never: string[] = [];
  if (internship) {
    never.push(consoleSeesInternship
      ? 'The HR desk and the admin console: an internship record is refused both, whatever role the account carries.'
      : 'The HR desk: an internship record is refused it, whatever role the account carries. The admin console is not '
        + 'opened by the position either; it opens only if somebody gives the account an admin role on /admin/users, '
        + 'and its own internship check reads the title, which here does not say Intern.');
    never.push('Live employee or applicant records. The workbench uses fictional or anonymised cases.');
  } else if (hr) {
    never.push('The HR desk is not opened by the position. Live records and company-wide leave decisions are given one person at a time, by the owner, as the HR staff role on /admin/users.');
  } else {
    never.push('Any console or desk: those come from a role given one person at a time, never from the position.');
  }
  never.push('Pay, bank or identity details of anybody else.');

  return {
    internship,
    consoleSeesInternship,
    mismatch,
    hrDepartment: hr,
    specialisation: card,
    match: matched ? matched.match : null,
    opens,
    never,
    publishing: 'Publishing this role gives applicants nothing. Access starts only when a hire creates the employee record.',
  };
}

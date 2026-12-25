// src/lib/recruitment/specialisation-plan.ts — WHAT APPLY WOULD DO TO EACH HR SPECIALISATION LISTING.
//
// The owner asked for the seventeen HR internship specialisations (templates R01 to R17, mapped to
// their listings in ./internship-terms.ts) to be posted where they do not exist, eight seats each.
// /admin/recruitment/specialisations shows every line as it stands and, before anything is written,
// the exact steps Apply would take. This file computes those steps. It is pure: no database, no clock,
// no permission lookup. ./specialisation-post.ts runs them.
//
// IT SIMULATES WITH THE DESK'S OWN ENGINES. Each step is applied to a copy of the role, and the copy is
// measured again with assessVacancy() before the next step, so a seat change or a publication is
// decided by planDeskChange(), the function the desk at /admin/recruitment/seats/[id] calls. "The desk
// would refuse this" on the dry run is the desk's own sentence, not a second opinion on the lifecycle,
// and the publication gate (the site switch recruitmentPublicationGate) applies exactly as it does
// there: on, a blocked listing is refused; off, it goes live and its blockers are written into its
// history.
//
// THE STEPS, IN THE ORDER APPLY RUNS THEM:
//   create     a missing listing is made from the role catalogue as a DRAFT, which is not public
//   mentor     the mentor line (roles.reporting_to), only where the listing has none
//   reviews    how the work is judged (roles.evaluation_criteria), only where the listing has none
//   seats      eight approved seats, through the desk's resize, with the approver and the reason
//   positions  eight positions on the careers page (roles.no_of_interns), once the seats are eight
//   publish    made live through the desk: publish a draft, resume a paused listing, reopen a closed
//              one. Never a held, an archived or a filled one: each needs a person first.
//
// A LINE IS LEFT ALONE, with the reason, when a person has to decide first: a listing on compliance
// hold (nothing on it changes until the hold is released on its desk), one that is archived, one whose
// seats come from an approved requisition for a number other than eight (changed on the requisition,
// never here), and one that people have already joined (eight seats for a new intake is a new cohort,
// opened on its desk with its dates; resizing here would leave fewer than eight for the intake, or
// mark the listing filled and take it off the site).
// The mentor line and the criteria come before publication so that the gate measures the listing as it
// will be published. Positions follow the seats so the careers page never shows more positions than
// the vacancy has.
//
// NOTHING IS INVENTED. A specialisation with no mapped listing, or only a close match, is left alone
// with the reason. A listing is created only from its own catalogue entry, and never when another role
// already carries the same title (the catalogue import's own duplicate rule).
import type { CatalogRole } from '@/data/role-catalog';
import { assessVacancy, type RegisterRole, type HolderRow, type LinkedRequisition, type VacancyAssessment } from './vacancy-register';
import type { StoredConfirmation } from './store';
import { planDeskChange, deskState, parseDeskAction, INTENT_LABEL, type DeskIntent } from './desk';
import { SEATS_PER_SPECIALISATION } from './internship-terms';
import { STATUS_LABEL, type VacancyStatus } from './seats';

export type PostStepKind = 'line' | 'create' | 'mentor' | 'reviews' | 'seats' | 'positions' | 'publish';

export const STEP_LABEL: Readonly<Record<PostStepKind, string>> = Object.freeze({
  line: 'This specialisation',
  create: 'Create the listing',
  mentor: 'Mentor line',
  reviews: 'How the work is judged',
  seats: 'Approved seats',
  positions: 'Positions shown',
  publish: 'Publication',
});

export interface PostStep {
  kind: PostStepKind;
  /** do: Apply makes this change. skip: nothing to do here, or a person acts first. refused: the desk would refuse it. */
  outcome: 'do' | 'skip' | 'refused';
  /** One sentence: what Apply does, or why it does nothing here. */
  text: string;
  /** For seats and publish: the desk action Apply takes. */
  intent?: DeskIntent;
  /**
   * A skip that holds only because the listing is created on this line from its catalogue entry (the
   * mentor line, the review criteria, the positions). Apply reads the new row back and reports what is
   * actually on it, never this sentence on trust.
   */
  assumesCreate?: boolean;
}

export type ListingState = 'missing' | 'live' | 'unlisted' | 'draft' | 'paused' | 'closed' | 'filled' | 'held' | 'archived';

export const LISTING_STATE_LABEL: Readonly<Record<ListingState, string>> = Object.freeze({
  missing: 'No listing',
  live: 'Live',
  unlisted: 'Open, not listed today',
  draft: 'Draft',
  paused: 'Paused',
  closed: 'Closed',
  filled: 'Filled',
  held: 'On compliance hold',
  archived: 'Archived',
});

const isArchived = (r: Pick<RegisterRole, 'jobStatus'>): boolean => String(r.jobStatus || '').trim().toUpperCase() === 'ARCHIVED';

/** A listing's state in the words of the existing readers: statusFromRole() and the careers gate. */
export function listingState(a: VacancyAssessment | null): ListingState {
  if (!a) return 'missing';
  if (isArchived(a.role)) return 'archived';
  switch (a.status) {
    case 'open': return a.liveToday ? 'live' : 'unlisted';
    case 'draft': return 'draft';
    case 'paused': return 'paused';
    case 'closed': return 'closed';
    case 'filled': return 'filled';
    case 'held': return 'held';
  }
}

export interface ListingFacts {
  state: ListingState;
  /** The approved seats, and where they come from (an approved requisition, the role, or nowhere). */
  seats: number | null;
  seatSource: 'requisition' | 'role' | 'none';
  /** roles.no_of_interns: the "Positions" the careers page shows. */
  positions: number | null;
  mentor: boolean;
  reviews: boolean;
  /** The publication blockers assessVacancy() reports. */
  blockers: string[];
}

function factsOf(a: VacancyAssessment | null): ListingFacts {
  if (!a) return { state: 'missing', seats: null, seatSource: 'none', positions: null, mentor: false, reviews: false, blockers: [] };
  return {
    state: listingState(a),
    seats: a.seats.total,
    seatSource: a.seats.source,
    positions: a.role.noOfInterns,
    mentor: !!String(a.role.reportingTo || '').trim(),
    reviews: a.role.evaluationCriteria.length > 0,
    blockers: [...a.gate.blockers],
  };
}

const cleanList = (xs: readonly unknown[] | undefined): string[] => (xs || []).map((x) => String(x ?? '').trim()).filter(Boolean);
const positive = (n: unknown): number | null => (typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null);

/**
 * The register row a catalogue role becomes when the specialisations page creates it: what
 * insertCatalogRole() writes in draft mode (src/lib/role-catalog-insert.ts). A draft, not public; no
 * seats, because they are set on the desk afterwards; the AICTE fields, the mentor line and the review
 * criteria from the catalogue.
 */
export function catalogueDraft(c: CatalogRole, todayIso: string): RegisterRole {
  return {
    id: 'new:' + c.slug,
    slug: c.slug,
    title: c.title,
    level: c.level,
    engagementType: c.engagementType,
    duration: String(c.duration || '').trim() || null,
    departmentId: c.departmentId,
    department: null,
    isOpen: false,
    jobStatus: 'DRAFT',
    deadline: null,
    deadlinePassed: false,
    postedOn: todayIso,
    openings: null,
    noOfInterns: positive(c.noOfInterns),
    about: c.about,
    salary: c.salary,
    responsibilities: cleanList(c.responsibilities),
    skills: cleanList(c.skills),
    eligibility: cleanList(c.eligibility),
    perks: cleanList(c.perks),
    tools: [],
    deliverables: [],
    learningOutcomes: cleanList(c.learningOutcomes),
    evaluationCriteria: cleanList(c.evaluationCriteria),
    collaboratesWith: [],
    reportingTo: String(c.reportingTo || '').trim() || null,
    hoursPerWeekStated: c.hoursPerWeek ?? null,
    workingDaysPerWeek: c.workingDaysPerWeek ?? null,
    projectHoursPerDay: c.projectHoursPerDay ?? null,
    wellbeingHoursPerDay: c.wellbeingHoursPerDay ?? null,
    applicationFee: null,
  };
}

/** What applyVacancyChange() writes, applied to a copy: job_status with is_open, and the openings. */
function withDeskSet(r: RegisterRole, set: { jobStatus?: string; openings?: number | null }): RegisterRole {
  let next: RegisterRole = { ...r };
  if (set.jobStatus !== undefined) next = { ...next, jobStatus: set.jobStatus, isOpen: set.jobStatus === 'PUBLISHED' };
  if (set.openings !== undefined) next = { ...next, openings: set.openings != null && set.openings > 0 ? set.openings : null };
  return next;
}

/** The desk action that makes a listing in this status live, or null when there is none to take here. */
export function publishIntent(status: VacancyStatus): 'publish' | 'resume' | 'reopen' | null {
  switch (status) {
    case 'draft': return 'publish';
    case 'paused': return 'resume';
    case 'closed': case 'filled': return 'reopen';
    case 'open': case 'held': return null;
  }
}

export interface PlanLineInput {
  key: string;
  /** The specialisation's name in the template (Human Resources, Employee Relations, ...). */
  specialisation: string;
  mapping: { slug: string; match: 'same' | 'close' } | null;
  /** The role catalogue's entry for the mapped slug, if it has one. */
  catalogue: CatalogRole | null;
  /** The role in the register with the mapped slug, if there is one. */
  role: RegisterRole | null;
  /** Another role whose title is the catalogue title by the import's rule (normTitle): creating would duplicate it. */
  titleClash: { slug: string; title: string } | null;
  holders: HolderRow[];
  reqs: LinkedRequisition[];
  confirmations: StoredConfirmation[];
}

export interface PlanContext {
  todayIso: string;
  /** The week the internship terms are checked against: the desk's, SPEC_HOURS_PER_WEEK. */
  hoursRequired: number;
  gateEnforced: boolean;
  /**
   * Who applies it. The dry run passes authorised: true so it shows what the desk would do for a person
   * who may change it; Apply passes the real answer from can(user, 'roles.edit').
   */
  actor: { id: string; name: string; authorised: boolean };
  /** What the person types at Apply. On the dry run, any non-blank placeholder: no step depends on the words. */
  approvedBy: string;
  reason: string;
}

export interface PlanLine {
  key: string;
  specialisation: string;
  slug: string | null;
  match: 'same' | 'close' | 'none';
  /** The listing's own title, or the catalogue's when it does not exist yet. */
  title: string;
  roleId: string | null;
  exists: boolean;
  now: ListingFacts;
  steps: PostStep[];
  /** The listing as it would be after Apply, measured the same way. */
  after: ListingFacts;
  /** How many steps would change something. */
  changes: number;
}

const seatsText = (n: number | null): string => (n == null ? 'none recorded' : String(n));

/** The plan for one specialisation. Pure. */
export function planSpecialisationLine(input: PlanLineInput, ctx: PlanContext): PlanLine {
  const SEATS = SEATS_PER_SPECIALISATION;
  const assess = (r: RegisterRole): VacancyAssessment =>
    assessVacancy(r, input.holders, input.reqs, { todayIso: ctx.todayIso, hoursRequired: ctx.hoursRequired }, { confirmations: input.confirmations });
  const current = input.role ? assess(input.role) : null;
  const steps: PostStep[] = [];
  const base = {
    key: input.key,
    specialisation: input.specialisation,
    slug: input.mapping ? input.mapping.slug : null,
    match: (input.mapping ? input.mapping.match : 'none') as PlanLine['match'],
    title: input.role ? input.role.title : input.catalogue ? input.catalogue.title : '',
    roleId: input.role ? input.role.id : null,
    exists: !!input.role,
    now: factsOf(current),
  };
  const finish = (after: VacancyAssessment | null): PlanLine => ({ ...base, steps, after: factsOf(after), changes: steps.filter((s) => s.outcome === 'do').length });
  const leaveLine = (text: string): PlanLine => {
    steps.push({ kind: 'line', outcome: 'skip', text });
    return finish(current);
  };

  // ── which listing, if any ─────────────────────────────────────────────────────────────────────
  if (!input.mapping) {
    return leaveLine('No listing is mapped to this specialisation in src/lib/recruitment/internship-terms.ts, so there is nothing to post. A person adds the mapping, after review.');
  }
  if (input.mapping.match === 'close') {
    return leaveLine('The mapped listing (' + input.mapping.slug + ') is only a close match, so it is not posted from here until somebody confirms that it is this specialisation. The confirmed match is recorded in src/lib/recruitment/internship-terms.ts, so that two listings never advertise one job.');
  }
  const c = input.catalogue;
  let role = input.role;
  const creating = !role;
  if (!role) {
    if (!c) {
      return leaveLine('No role has the slug ' + input.mapping.slug + ', and the role catalogue has no entry for it, so there is nothing to create it from.');
    }
    if (input.titleClash) {
      return leaveLine('No role has the slug ' + input.mapping.slug + ', but "' + input.titleClash.title + '" (' + input.titleClash.slug + ') has the same title. Creating another would advertise one job twice: map the specialisation to that listing, or rename one of them, first.');
    }
    steps.push({ kind: 'create', outcome: 'do', text: 'Create "' + c.title + '" from the role catalogue as a draft, with its terms, learning outcomes, mentor line and review criteria. A draft is not public.' });
    role = catalogueDraft(c, ctx.todayIso);
  }
  if (isArchived(role)) {
    return leaveLine('Archived, so taken off the site entirely. Restore it on the role editor (Set DRAFT) first; nothing on this line is changed until then.');
  }
  if (current && current.status === 'held') {
    return leaveLine('On compliance hold. While a hold is in force nothing on this line is changed from here, not the mentor line, the criteria, the seats or the positions. Release the hold on its desk with a reason first; a listing released from a hold it was open in goes back to draft, and Apply then publishes it.');
  }

  // ── the mentor line and the review criteria ──────────────────────────────────────────────────
  const fromCatalogue = 'Written from the catalogue when the listing is created.';
  const mentorWanted = String(c?.reportingTo || '').trim();
  if (String(role.reportingTo || '').trim()) {
    steps.push({ kind: 'mentor', outcome: 'skip', text: creating ? fromCatalogue : 'Already set ("' + role.reportingTo + '"). Left as it is.', ...(creating ? { assumesCreate: true } : {}) });
  } else if (!mentorWanted) {
    steps.push({ kind: 'mentor', outcome: 'skip', text: 'The listing has no mentor line and the catalogue has none for it either. Add one on the role editor.' });
  } else {
    steps.push({ kind: 'mentor', outcome: 'do', text: 'Write the mentor line "' + mentorWanted + '". The listing has none.' });
    role = { ...role, reportingTo: mentorWanted };
  }
  const criteriaWanted = cleanList(c?.evaluationCriteria);
  if (role.evaluationCriteria.length) {
    steps.push({ kind: 'reviews', outcome: 'skip', text: creating ? fromCatalogue : 'Already set (' + role.evaluationCriteria.length + ' line(s)). Left as they are.', ...(creating ? { assumesCreate: true } : {}) });
  } else if (!criteriaWanted.length) {
    steps.push({ kind: 'reviews', outcome: 'skip', text: 'The listing does not say how the work is judged and the catalogue has nothing for it either. Add it on the role editor.' });
  } else {
    steps.push({ kind: 'reviews', outcome: 'do', text: 'Write how the work is judged (' + criteriaWanted.length + ' lines from the catalogue). The listing has none.' });
    role = { ...role, evaluationCriteria: criteriaWanted };
  }

  // ── seats, through the desk ──────────────────────────────────────────────────────────────────
  let a = assess(role);
  let seatsAreEight = false;
  let seatsRefused = false;
  let positionsBlockedBy = '';
  if (a.seats.source === 'requisition') {
    if (a.seats.total === SEATS) {
      steps.push({ kind: 'seats', outcome: 'skip', intent: 'resize', text: 'Already ' + SEATS + ' approved seats, from an approved requisition.' });
      seatsAreEight = true;
    } else {
      // Not eight, and not changeable here: the listing is not published from this page with another
      // number. Its desk can still publish it, by a person's decision.
      steps.push({ kind: 'seats', outcome: 'skip', intent: 'resize', text: 'The seats come from an approved requisition (' + seatsText(a.seats.total) + '), so they are changed on the requisition, never here.' });
      positionsBlockedBy = 'the seats come from a requisition for ' + seatsText(a.seats.total);
      seatsRefused = true;
    }
  } else if (a.seats.total === SEATS) {
    steps.push({ kind: 'seats', outcome: 'skip', intent: 'resize', text: 'Already ' + SEATS + ' approved seats.' });
    seatsAreEight = true;
  } else if (a.counts.joined > 0) {
    steps.push({
      kind: 'seats', outcome: 'refused', intent: 'resize',
      text: a.counts.joined + ' person(s) have already joined on this listing, so its seats are not changed here: setting ' + SEATS
        + ' would leave ' + Math.max(0, SEATS - a.counts.joined) + ' for a new intake, not ' + SEATS + '. ' + SEATS
        + ' seats for a new intake is a new cohort, opened on its desk with the start date and the approver.',
    });
    positionsBlockedBy = 'people have already joined on it';
    seatsRefused = true;
  } else {
    const parsed = parseDeskAction('resize', { seats: String(SEATS), approvedBy: ctx.approvedBy, reason: ctx.reason });
    if (!parsed.ok) {
      steps.push({ kind: 'seats', outcome: 'refused', intent: 'resize', text: parsed.error });
      positionsBlockedBy = 'the seats are not ' + SEATS;
      seatsRefused = true;
    } else {
      const p = planDeskChange({ assessment: a, state: deskState(a, { beforeHold: null, cohorts: 0 }), action: parsed.action, actor: ctx.actor, gateEnforced: ctx.gateEnforced });
      if (!p.ok) {
        steps.push({ kind: 'seats', outcome: 'refused', intent: 'resize', text: 'The desk would refuse this: ' + p.reason });
        positionsBlockedBy = 'the seats are not ' + SEATS;
        seatsRefused = true;
      } else if (p.plan.next.status === 'filled' || p.plan.next.status === 'closed') {
        // Never from here: a seat change that takes a listing off the site is a person's decision.
        steps.push({ kind: 'seats', outcome: 'refused', intent: 'resize', text: 'Setting ' + SEATS + ' seats would make it ' + STATUS_LABEL[p.plan.next.status].toLowerCase() + ', which takes it off the site, so it is not done from here. Decide it on its desk.' });
        positionsBlockedBy = 'the seats are not ' + SEATS;
        seatsRefused = true;
      } else {
        const moved = p.plan.next.status !== a.status;
        steps.push({
          kind: 'seats', outcome: 'do', intent: 'resize',
          text: 'Set the approved seats to ' + SEATS + ' (now ' + seatsText(a.seats.total) + ') through the desk, with the approver and the reason you give.'
            + (moved ? ' This also makes it ' + STATUS_LABEL[p.plan.next.status].toLowerCase() + '.' : '')
            + (p.plan.unenforcedBlockers.length ? ' It goes live with ' + p.plan.unenforcedBlockers.length + ' publication blocker(s) written into its history, because the publication gate is off.' : ''),
        });
        role = withDeskSet(role, p.plan.set);
        seatsAreEight = true;
      }
    }
  }

  // ── positions on the careers page ────────────────────────────────────────────────────────────
  // They follow the seats: written only when the vacancy has exactly eight approved seats once the
  // seat step is done, whichever way it got them.
  const seatsAfter = seatsAreEight ? SEATS : assess(role).seats.total;
  if (seatsAfter !== SEATS) {
    steps.push({ kind: 'positions', outcome: 'skip', text: 'Left at ' + seatsText(role.noOfInterns) + ': ' + (positionsBlockedBy || 'the vacancy does not have ' + SEATS + ' approved seats') + ', and the careers page should not show a number of positions the vacancy does not have.' });
  } else if (role.noOfInterns === SEATS) {
    steps.push({ kind: 'positions', outcome: 'skip', text: creating ? fromCatalogue : 'Already ' + SEATS + '.', ...(creating ? { assumesCreate: true } : {}) });
  } else {
    steps.push({ kind: 'positions', outcome: 'do', text: 'Show ' + SEATS + ' positions on the careers page (now ' + seatsText(role.noOfInterns) + ').' });
    role = { ...role, noOfInterns: SEATS };
  }

  // ── publication, through the desk ────────────────────────────────────────────────────────────
  a = assess(role);
  const intent = publishIntent(a.status);
  if (a.status === 'open') {
    steps.push({
      kind: 'publish', outcome: 'skip',
      text: a.liveToday ? 'Already live.' : 'Already open, but not listed today: its closing date has passed. Set a new date or remove it on the role editor; Apply does not move it.',
    });
  } else if (a.status === 'filled') {
    steps.push({ kind: 'publish', outcome: 'skip', text: 'Filled: every seat has been taken. Reopening it, or opening a new intake, is decided on its desk, not here.' });
  } else if (seatsRefused) {
    // The owner asked for eight seats a listing. One whose seats cannot be set to eight is not made
    // live from here with some other number; its desk can still publish it, by a person's decision.
    steps.push({ kind: 'publish', outcome: 'skip', intent: intent || undefined, text: 'Not published from here: its seats cannot be set to ' + SEATS + ' (above). Its desk can still publish it with the seats it has, if a person decides to.' });
  } else if (intent) {
    const parsed = parseDeskAction(intent, { reason: ctx.reason });
    if (!parsed.ok) {
      steps.push({ kind: 'publish', outcome: 'refused', intent, text: parsed.error });
    } else {
      const p = planDeskChange({ assessment: a, state: deskState(a, { beforeHold: null, cohorts: 0 }), action: parsed.action, actor: ctx.actor, gateEnforced: ctx.gateEnforced });
      if (!p.ok) {
        steps.push({ kind: 'publish', outcome: 'refused', intent, text: 'The desk would refuse this: ' + p.reason });
      } else {
        role = withDeskSet(role, p.plan.set);
        const after = assess(role);
        const live = p.plan.next.status === 'open';
        steps.push({
          kind: 'publish', outcome: 'do', intent,
          text: INTENT_LABEL[intent] + ' through the desk: '
            + (live ? 'it goes live' : 'it becomes ' + STATUS_LABEL[p.plan.next.status].toLowerCase())
            + (p.plan.unenforcedBlockers.length
              ? ' with ' + p.plan.unenforcedBlockers.length + ' publication blocker(s) written into its history, because the publication gate is off.'
              : live ? ', passing the publication gate.' : '.')
            + (live && !after.liveToday ? ' Its closing date has passed, so the careers gate will not list it until the date is changed on the role editor.' : ''),
        });
      }
    }
  }
  return finish(assess(role));
}

/** What the register reads gave: every role, and the offers, requisitions and confirmations against them. */
export interface SpecialisationReads {
  roles: readonly RegisterRole[];
  holders: readonly HolderRow[];
  reqs: readonly LinkedRequisition[];
  confirmations: readonly StoredConfirmation[];
}

/**
 * One input per specialisation, from the reads. `titleKey` is the catalogue import's duplicate rule
 * (normTitle in src/lib/role-catalog-insert.ts), passed in so this file stays free of database code.
 */
export function specialisationInputs(
  required: readonly { key: string; title: string }[],
  mapping: Readonly<Record<string, { slug: string; match: 'same' | 'close' } | null>>,
  catalogue: readonly CatalogRole[],
  reads: SpecialisationReads,
  titleKey: (title: string) => string,
): PlanLineInput[] {
  const bySlug = new Map(reads.roles.map((r) => [r.slug, r]));
  const catalogueBySlug = new Map(catalogue.map((c) => [c.slug, c]));
  return required.map((s) => {
    const m = mapping[s.key] || null;
    const role = m ? bySlug.get(m.slug) || null : null;
    const c = m ? catalogueBySlug.get(m.slug) || null : null;
    const key = c ? titleKey(c.title) : '';
    const clash = !role && c && key ? reads.roles.find((r) => r.slug !== c.slug && titleKey(r.title) === key) || null : null;
    const mine = <T extends { roleId: string }>(rows: readonly T[]): T[] => (role ? rows.filter((x) => x.roleId === role.id) : []);
    return {
      key: s.key,
      specialisation: s.title,
      mapping: m,
      catalogue: c,
      role,
      titleClash: clash ? { slug: clash.slug, title: clash.title } : null,
      holders: mine(reads.holders),
      reqs: mine(reads.reqs),
      confirmations: mine(reads.confirmations),
    };
  });
}

/** Every line's plan. Pure. */
export function planSpecialisations(inputs: readonly PlanLineInput[], ctx: PlanContext): PlanLine[] {
  return inputs.map((i) => planSpecialisationLine(i, ctx));
}

/**
 * Has the requisitions read failed only because the table was never created? That is no requisition,
 * not an unknown: hiring_requisitions is made by Create module tables on /admin/setup.
 */
export function requisitionsAbsent(read: { readable: boolean; reason: string | null }): boolean {
  return !read.readable && /relation "?hiring_requisitions"? does not exist/i.test(String(read.reason || ''));
}

/**
 * A short fingerprint of a plan, sent with the Apply form and checked against the plan computed again
 * when it arrives. If anything that decides a step changed in between (another person's change, the
 * gate switched, a seat taken), the two differ and nothing is applied: the person is shown the new plan
 * to read. FNV-1a over the steps as text; it detects change, it is not a security token.
 */
export function planFingerprint(lines: readonly PlanLine[]): string {
  const text = JSON.stringify(lines.map((l) => [l.key, l.roleId, l.slug, l.steps.map((s) => [s.kind, s.outcome, s.intent || '', s.text])]));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0') + '.' + text.length.toString(36);
}

export interface PlanSummary {
  lines: number;
  exist: number;
  live: number;
  withEightSeats: number;
  changes: number;
  linesWithChanges: number;
  refused: number;
  liveAfter: number;
}

export function summarisePlan(lines: readonly PlanLine[]): PlanSummary {
  return {
    lines: lines.length,
    exist: lines.filter((l) => l.exists).length,
    live: lines.filter((l) => l.now.state === 'live').length,
    withEightSeats: lines.filter((l) => l.now.seats === SEATS_PER_SPECIALISATION).length,
    changes: lines.reduce((n, l) => n + l.changes, 0),
    linesWithChanges: lines.filter((l) => l.changes > 0).length,
    refused: lines.reduce((n, l) => n + l.steps.filter((s) => s.outcome === 'refused').length, 0),
    liveAfter: lines.filter((l) => l.after.state === 'live').length,
  };
}

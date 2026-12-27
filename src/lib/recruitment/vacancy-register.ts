// src/lib/recruitment/vacancy-register.ts — THE LIVE ROLE REGISTER, READ FOR THE SEAT AND COVERAGE SCREENS.
//
// Reads the roles table, the offers and joiners against each role and the requisitions linked to a
// role, and turns them into what seats.ts, internship-terms.ts and coverage.ts take. It writes nothing
// and decides nothing: /admin/recruitment/seats and /admin/recruitment/coverage show what it finds.
//
// ONLY CERTAIN COLUMNS ARE NAMED. Columns declared in src/lib/db/schema.ts are named directly. Every
// column some databases have and others lack (openings, no_of_interns, job_status, hours_per_week,
// reporting_to, learning_outcomes and the rest, added at runtime by ensure calls that are off in
// production) is read through to_jsonb(r), so a missing column reads as absent instead of failing the
// query and taking every count on the page with it.
//
// THE SEAT COUNT IS roles.openings, the number an admin sets on /admin/roles/[id], unless an approved
// requisition is linked to the role, in which case it is the headcount that requisition approved.
// no_of_interns, a figure on the AICTE form, is shown beside it and is never read as an approval. A
// role with neither has no seats, which is a blocker, not zero.
//
// SEATS COME FROM FACTS. For each application to a role: its latest offer letter, and the HR register
// row made when the person joined (hr_employees.application_id). Somebody who joined and then
// resigned, was terminated or otherwise left before finishing has LEFT EARLY, and their seat is to
// fill again; somebody who completed, concluded or became an alumnus FINISHED and still counts as
// having joined. No cohort boundary is stored yet, so every earlier intake counts as well, and the
// screen says so wherever that could matter.
//
// NO PERSON IS READ. The holder query selects ids, statuses and dates: no name, email or phone. The
// screens built on it show counts per role.
import { db } from '@/lib/db';
import { sql, type SQL } from 'drizzle-orm';
import { uuidIn } from '@/lib/pg-array';
import { CLOSED_EMPLOYMENT_STATUSES } from '@/lib/workforce/people-under';
import { resolveEngagementPolicy, applyRoleOverrides, withAgreedDuration, isInternshipPolicy, hoursPerWeek, INTERN_WORD } from '@/lib/engagement-policy';
import { resolveApplicationFeeChf } from '@/lib/application-fee';
import { isTraineeRole, isPaidTrainee, declaresUnpaid } from '@/lib/compensation-text';
import { normaliseJobStatus } from '@/lib/xscale/taxonomy';
import { seatCounts, statusFromRole, distribution, canReserve, autoStatus, type SeatOffer, type SeatCounts, type VacancyStatus, type VacancyEvent, type Distribution } from './seats';
import { checkInternshipTerms, publicationGate, type InternshipListing, type TermsCheck, type Confirmation } from './internship-terms';
import { disclosureBeforeApply } from './compensation';
import type { RoleForCoverage } from './coverage';
import { confirmationsForGate, readConfirmations, type StoredConfirmation, type StoreRead } from './store';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);

/**
 * The statement failed because a table it names does not exist (42P01). For the HR register and the
 * requisitions that is a fact about the data, not a failed read: no table, no rows. Any other failure
 * (a missing column, a timeout, a dropped connection) leaves the count unknown.
 */
export function isMissingRelation(e: any): boolean {
  return String(e?.cause?.code || e?.code || '') === '42P01' || /relation "[^"]+" does not exist/i.test(reasonOf(e));
}

/** Text values out of a jsonb array, a Postgres array or a JSON string of either. Blank items dropped. */
export function textList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (x == null ? '' : String(x).trim())).filter(Boolean);
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try { return textList(JSON.parse(s)); } catch { return [s]; }
    }
    return [s];
  }
  return [];
}

/** A finite number, or null. Accepts the numeric strings NUMERIC columns arrive as. */
export function numberOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.trim()) : NaN;
  return Number.isFinite(n) ? n : null;
}

const positiveWhole = (v: unknown): number | null => {
  const n = numberOrNull(v);
  return n != null && Number.isInteger(n) && n > 0 ? n : null;
};
/**
 * roles.openings as the seats set on a role: a positive whole number, else none. Exported so the careers
 * pages read the stored value exactly as the register does (src/lib/recruitment/public-seats.ts).
 */
export const seatsOnRole = (v: unknown): number | null => positiveWhole(v);
const text = (v: unknown): string | null => (v == null ? null : String(v).trim() || null);
/**
 * The stored status with only the six ASCII spaces trimmed, as the public rule trims it
 * (normaliseJobStatus in src/lib/xscale/taxonomy.ts and its SQL twin). String.trim() would also take a
 * non-breaking space or a byte-order mark off, so a status the careers pages read as unknown, and so
 * closed, would read here as on offer.
 */
const statusText = (v: unknown): string | null => (v == null ? null : String(v).replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, '') || null);

// ── the role ─────────────────────────────────────────────────────────────────────────────────────

export interface RegisterRole {
  id: string;
  slug: string;
  title: string;
  level: string;
  engagementType: string;
  duration: string | null;
  departmentId: string;
  department: string | null;
  isOpen: boolean;
  jobStatus: string | null;
  /** The closing date as a civil date in India, when one is set. */
  deadline: string | null;
  /** The closing instant has passed (compared by the database against NOW(), as the careers gate does). */
  deadlinePassed: boolean;
  postedOn: string | null;
  /** roles.openings: the seats an admin set on the role. Null when unset or not a positive whole number. */
  openings: number | null;
  /** roles.no_of_interns from the AICTE form. Shown, never read as an approval. */
  noOfInterns: number | null;
  about: string;
  /** roles.salary as stored. Read only to tell a paid role from an unpaid one; never published from here. */
  salary: string;
  responsibilities: string[];
  skills: string[];
  eligibility: string[];
  perks: string[];
  tools: string[];
  deliverables: string[];
  learningOutcomes: string[];
  evaluationCriteria: string[];
  collaboratesWith: string[];
  reportingTo: string | null;
  hoursPerWeekStated: number | null;
  workingDaysPerWeek: number | null;
  projectHoursPerDay: number | null;
  wellbeingHoursPerDay: number | null;
  applicationFee: unknown;
}

/** One row of the roles query, normalised. Pure, so the page and the tests read rows the same way. */
export function roleFromRow(x: any): RegisterRole {
  return {
    id: String(x.id),
    slug: String(x.slug || ''),
    title: String(x.title || ''),
    level: String(x.level || ''),
    engagementType: String(x.engagement_type || ''),
    duration: text(x.duration),
    departmentId: String(x.department_id || ''),
    department: text(x.department_name),
    isOpen: x.is_open === true || x.is_open === 't',
    jobStatus: statusText(x.job_status),
    deadline: text(x.deadline_on),
    deadlinePassed: x.deadline_passed === true || x.deadline_passed === 't',
    postedOn: text(x.created_on),
    openings: positiveWhole(x.openings),
    noOfInterns: positiveWhole(x.no_of_interns),
    about: String(x.about || ''),
    salary: String(x.salary || ''),
    responsibilities: textList(x.responsibilities),
    skills: textList(x.skills),
    eligibility: textList(x.eligibility),
    perks: textList(x.perks),
    tools: textList(x.tools),
    deliverables: textList(x.deliverables),
    learningOutcomes: textList(x.learning_outcomes),
    evaluationCriteria: textList(x.evaluation_criteria),
    collaboratesWith: textList(x.collaborates_with),
    reportingTo: text(x.reporting_to),
    hoursPerWeekStated: numberOrNull(x.hours_per_week),
    workingDaysPerWeek: numberOrNull(x.working_days_per_week),
    projectHoursPerDay: numberOrNull(x.project_hours_per_day),
    wellbeingHoursPerDay: numberOrNull(x.wellbeing_hours_per_day),
    applicationFee: x.application_fee_amount ?? null,
  };
}

/** The register as coverage.ts reads it. Licences, training, access and progression have no column. */
export function coverageRole(r: RegisterRole): RoleForCoverage {
  return {
    id: r.id, slug: r.slug, title: r.title, departmentId: r.departmentId, level: r.level, isOpen: r.isOpen,
    responsibilities: r.responsibilities, skills: r.skills, tools: r.tools, deliverables: r.deliverables,
    evaluationCriteria: r.evaluationCriteria, learningOutcomes: r.learningOutcomes,
    reportingTo: r.reportingTo, collaboratesWith: r.collaboratesWith,
  };
}

/**
 * Is this role an internship, and what week does the careers page state for it? The same resolution
 * /careers/[slug] performs (resolveEngagementPolicy, then the role's own figures, then its duration),
 * so the check reads the week a candidate is shown rather than a week of its own.
 */
export function internshipWeek(r: RegisterRole): { internship: boolean; hoursPerWeek: number | null; schedule: string } {
  const policy = withAgreedDuration(applyRoleOverrides(resolveEngagementPolicy({ level: r.level, engagementType: r.engagementType, roleTitle: r.title }), {
    daysPerWeek: r.workingDaysPerWeek, hoursPerWeek: r.hoursPerWeekStated,
    projectHoursPerDay: r.projectHoursPerDay, wellbeingHoursPerDay: r.wellbeingHoursPerDay,
  }), r.duration);
  const named = r.level.toLowerCase() === 'intern' || INTERN_WORD.test(r.engagementType) || INTERN_WORD.test(r.title);
  const internship = isInternshipPolicy(policy) && named;
  return { internship, hoursPerWeek: internship ? hoursPerWeek(policy) : null, schedule: policy.headline };
}

/** The listing as internship-terms.ts reads it. The completion record is the completion engine's certificate. */
export function internshipListing(r: RegisterRole, hours: number | null, lawfulBasis: string | null): InternshipListing {
  return {
    slug: r.slug, title: r.title, duration: r.duration, eligibility: r.eligibility,
    prose: [r.about, ...r.responsibilities, ...r.perks],
    hoursPerWeek: hours,
    mentor: r.reportingTo,
    learningGoals: r.learningOutcomes,
    reviews: r.evaluationCriteria,
    // /admin/hr/completions issues a verifiable completion certificate for every internship engagement
    // (src/lib/hr/completion-engine.ts), whatever the listing says.
    completionRecord: true,
    applicationFee: resolveApplicationFeeChf({ roleFee: r.applicationFee as any, level: r.level, engagementType: r.engagementType }),
    deposit: 0,
    lawfulBasis,
  };
}

/**
 * Is this role paid? The house rule, never the salary text alone: a trainee role is unpaid unless its
 * slug is the one paid programme (src/lib/compensation-text.ts), and any role whose stored pay string
 * declares itself unpaid is unpaid.
 */
export function isPaidRole(r: RegisterRole): boolean {
  if (isTraineeRole({ level: r.level, engagementType: r.engagementType, title: r.title, slug: r.slug })) return isPaidTrainee(r.slug);
  return !declaresUnpaid(r.salary);
}

// ── the people holding seats ─────────────────────────────────────────────────────────────────────

export interface HolderRow {
  roleId: string;
  applicationId: string;
  offerId: string | null;
  offerStatus: string | null;
  expiresOn: string | null;
  signedOn: string | null;
  withdrawnOn: string | null;
  declinedOn: string | null;
  joinedOn: string | null;
  employmentStatus: string | null;
  exitOn: string | null;
  /** A register row exists for this application. */
  employed: boolean;
}

/**
 * offer_letters.expiry_date is text. Only an ISO date is read as one, as src/lib/offer-clock.ts does:
 * comparing '05/01/2027' with a date as strings would expire or keep an offer at random.
 */
const isoDay = (v: unknown): string | null => {
  const s = text(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

export function holderFromRow(x: any): HolderRow {
  return {
    roleId: String(x.role_id), applicationId: String(x.application_id),
    offerId: text(x.offer_id), offerStatus: text(x.offer_status), expiresOn: isoDay(x.expiry_date),
    signedOn: text(x.signed_on), withdrawnOn: text(x.withdrawn_on), declinedOn: text(x.declined_on),
    joinedOn: text(x.joining_date), employmentStatus: text(x.employment_status), exitOn: text(x.exit_date),
    employed: x.employed === true || x.employed === 't',
  };
}

/** Statuses that end an engagement having finished it. The rest of the closed statuses left early. */
export const FINISHED_STATUSES: readonly string[] = Object.freeze(['completed', 'concluded', 'alumni']);
const LEFT_EARLY = new Set(CLOSED_EMPLOYMENT_STATUSES.filter((s) => !FINISHED_STATUSES.includes(s)));
const employmentWord = (h: HolderRow): string => String(h.employmentStatus || '').trim().toLowerCase();

/**
 * One holder as a seat. A register row whose joining date is today or earlier (or unrecorded, since
 * the row is only made at joining) has joined; a future joining date has not yet, so the offer behind
 * it is still a reservation. A closed status other than a finishing one is an early departure.
 */
export function seatOffer(h: HolderRow, todayIso: string): SeatOffer {
  const status = employmentWord(h);
  const joined = h.employed && (!h.joinedOn || h.joinedOn.slice(0, 10) <= todayIso);
  const leftEarly = joined && LEFT_EARLY.has(status);
  return {
    id: h.offerId || h.applicationId,
    // A register row with no offer letter (a direct hire) has no offer to read: treat it as signed.
    status: h.offerId ? h.offerStatus : (h.employed ? 'signed' : null),
    expiresOn: h.expiresOn,
    signedAt: h.signedOn,
    withdrawnAt: h.withdrawnOn,
    declinedAt: h.declinedOn,
    joinedAt: joined ? (h.joinedOn || todayIso) : null,
    leftEarlyAt: leftEarly ? (h.exitOn || todayIso) : null,
  };
}

/**
 * How many of the joiners counted against the seats have FINISHED their engagement (completed,
 * concluded, alumni). They still hold their seat, because no cohort boundary is stored, so on a role
 * that recruits again they may be an earlier intake. Pure.
 */
export function finishedJoinerCount(holders: HolderRow[], todayIso: string): number {
  return holders.filter((h) => !!seatOffer(h, todayIso).joinedAt && FINISHED_STATUSES.includes(employmentWord(h))).length;
}

// ── requisitions ─────────────────────────────────────────────────────────────────────────────────

export interface LinkedRequisition {
  id: string;
  roleId: string;
  status: string;
  headcount: number | null;
  financeApprovedOn: string | null;
  financeApprover: string | null;
  leadershipApprovedOn: string | null;
  leadershipApprover: string | null;
}

export function requisitionFromRow(x: any): LinkedRequisition {
  return {
    id: String(x.id), roleId: String(x.opened_role_id), status: String(x.status || ''),
    headcount: positiveWhole(x.headcount),
    financeApprovedOn: text(x.finance_on), financeApprover: text(x.finance_by),
    leadershipApprovedOn: text(x.leadership_on), leadershipApprover: text(x.leadership_by),
  };
}

/**
 * Approved requisitions count only with two different approvers. Today any account that can open the
 * requisitions console can record both stages (see the note on decideRequisition), so one person
 * approving both is not the two approvals the workflow describes.
 */
export function approvedRequisitions(reqs: LinkedRequisition[]): LinkedRequisition[] {
  return reqs.filter((q) => q.status === 'approved' && q.headcount != null
    && !!q.financeApprover && !!q.leadershipApprover && q.financeApprover !== q.leadershipApprover);
}

export type SeatSource = 'requisition' | 'role' | 'none';

/**
 * A role's seats: the headcount its approved requisitions set, when any is linked; else the number set
 * on the role (roles.openings, already read through seatsOnRole); else none, which is a blocker, not
 * zero. ONE RULE for every reader, the desks, the offer gate and the careers pages alike, so no two
 * of them can print different seats for one role. Pure.
 */
export function seatTotal(openings: number | null, reqs: LinkedRequisition[]): { total: number | null; source: SeatSource } {
  const approved = approvedRequisitions(reqs);
  if (approved.length) return { total: approved.reduce((a, q) => a + (q.headcount || 0), 0), source: 'requisition' };
  if (openings != null) return { total: openings, source: 'role' };
  return { total: null, source: 'none' };
}

// ── one vacancy ──────────────────────────────────────────────────────────────────────────────────

export interface VacancyAssessment {
  role: RegisterRole;
  status: VacancyStatus;
  /**
   * What the careers pages do today: is_open, job_status PUBLISHED or unmarked (read as the public rule
   * reads it, src/lib/xscale/public-role.ts) and the closing time not yet come.
   */
  liveToday: boolean;
  seats: { total: number | null; source: SeatSource };
  counts: SeatCounts;
  /** What the specification's single decision would do on every surface. */
  distribution: Distribution;
  /** Where today's careers gate and the specification disagree. */
  disagreements: string[];
  /** What the lifecycle would do on its own (filled, or reopened on an approved shortfall). */
  wouldMove: VacancyStatus | null;
  /** The event the lifecycle would record for that move, or null when it would not move. */
  autoEvent: VacancyEvent | null;
  /** Joiners counted against the seats who have finished (finishedJoinerCount). */
  finishedJoiners: number;
  offer: { ok: boolean; reason: string | null; waitlist: boolean };
  internship: boolean;
  hoursPerWeek: number | null;
  terms: TermsCheck | null;
  paid: boolean;
  /** What a candidate must be shown before Apply, and what of it the role lacks. */
  disclosure: { complete: boolean; missing: string[] };
  gate: { publishable: boolean; blockers: string[] };
  /** The confirmations the gate found, for display. */
  confirmations: { work: Confirmation | null; supervision: Confirmation | null; budget: Confirmation | null; compliance: Confirmation | null };
  /** Where each confirmation came from: recorded on the desk, a requisition approval, or nothing. */
  confirmationSource: { work: ConfirmationSource; supervision: ConfirmationSource; budget: ConfirmationSource; compliance: ConfirmationSource };
  /** The recorded reason an unpaid placement is lawful here. Only an unpaid internship needs one. */
  lawfulBasis: Confirmation | null;
  /** This role needs a lawful basis recorded: an internship that is not paid. */
  needsLawfulBasis: boolean;
}

export type ConfirmationSource = 'recorded' | 'requisition' | 'none';

/**
 * Open for applications, with the status PUBLISHED or unmarked: on offer as far as the status goes,
 * read exactly as the public rule reads it (normaliseJobStatus in src/lib/xscale/taxonomy.ts, the JS
 * twin of jobStatusSql in src/lib/xscale/public-role.ts). The closing date is apart: deadlinePassed.
 */
export function onOfferByStatus(r: Pick<RegisterRole, 'isOpen' | 'jobStatus'>): boolean {
  const s = normaliseJobStatus(r.jobStatus);
  return r.isOpen && (s === null || s === 'PUBLISHED');
}

/**
 * One vacancy, measured. `stored` is what people recorded on the recruitment desk
 * (src/lib/recruitment/store.ts): a recorded confirmation outranks one inferred from a requisition,
 * because it is the newer, explicit statement, and the lawful basis it records is what the internship
 * terms check reads. Without `stored` the gate sees requisition approvals only.
 */
export function assessVacancy(
  role: RegisterRole,
  holders: HolderRow[],
  reqs: LinkedRequisition[],
  ctx: { todayIso: string; hoursRequired: number },
  stored: { confirmations?: StoredConfirmation[] } = {},
): VacancyAssessment {
  const approved = approvedRequisitions(reqs);
  const seats = seatTotal(role.openings, reqs);
  const offers = holders.map((h) => seatOffer(h, ctx.todayIso));
  const counts = seatCounts(seats.total, offers, ctx.todayIso);
  const status = statusFromRole({ isOpen: role.isOpen, jobStatus: role.jobStatus });
  const liveToday = onOfferByStatus(role) && !role.deadlinePassed;
  const state = { status, headcount: seats.total, beforeHold: null, cohort: 1, cohortStartsOn: null };
  const finishedJoiners = finishedJoinerCount(holders, ctx.todayIso);
  const dist = distribution(state, counts, { publishedAt: role.postedOn, deadline: role.deadline }, ctx.todayIso, finishedJoiners);
  const disagreements: string[] = [];
  if (status === 'open' && role.deadlinePassed && (counts.toFill == null || counts.toFill > 0)) {
    disagreements.push('The careers gate closed this when its closing date passed. Under the specification time never closes hiring: it stays open, without a closing date, until the seats have joined or an authorised admin closes it.');
  }
  const auto = autoStatus(state, counts, approved.length > 0);
  if (liveToday && auto.status === 'filled') disagreements.push('Listed on the site today although every approved seat has joined. Under the specification it is filled and leaves active distribution.');
  const reserve = canReserve(status, counts);
  const week = internshipWeek(role);
  const paid = isPaidRole(role);
  const recorded = confirmationsForGate((stored.confirmations || []).filter((c) => c.roleId === role.id));
  const plain = (c: (Confirmation & { id: string }) | undefined): Confirmation | null => (c ? { by: c.by, at: c.at, note: c.note } : null);
  const lawfulBasis = plain(recorded['lawful-basis']);
  const needsLawfulBasis = week.internship && !paid;
  const terms = week.internship ? checkInternshipTerms(internshipListing(role, week.hoursPerWeek, lawfulBasis ? lawfulBasis.note : null), ctx.hoursRequired) : null;
  const latestApproved = approved[approved.length - 1] || null;
  // A requisition's leadership approval is somebody accountable confirming the work is needed; its
  // finance approval confirms the budget. Supervision and compliance come only from the desk.
  const fromReq = {
    work: latestApproved && latestApproved.leadershipApprovedOn ? { by: String(latestApproved.leadershipApprover), at: latestApproved.leadershipApprovedOn, note: 'Leadership approval of requisition ' + latestApproved.id } : null,
    budget: latestApproved && latestApproved.financeApprovedOn ? { by: String(latestApproved.financeApprover), at: latestApproved.financeApprovedOn, note: 'Finance approval of requisition ' + latestApproved.id } : null,
  };
  const pick = (k: 'work' | 'supervision' | 'budget' | 'compliance'): { c: Confirmation | null; src: ConfirmationSource } => {
    const r = plain(recorded[k]);
    if (r) return { c: r, src: 'recorded' };
    const q = k === 'work' ? fromReq.work : k === 'budget' ? fromReq.budget : null;
    return q ? { c: q, src: 'requisition' } : { c: null, src: 'none' };
  };
  const w = pick('work'), sv = pick('supervision'), b = pick('budget'), cm = pick('compliance');
  const confirmations = { work: w.c, supervision: sv.c, budget: b.c, compliance: cm.c };
  const confirmationSource = { work: w.src, supervision: sv.src, budget: b.src, compliance: cm.src };
  // Before Apply: responsibilities, the schedule (the engagement week the careers page states), how the
  // work is judged, and for a paid role an approved pay range. No role stores a structured, approved
  // range yet, so every paid role lacks one until the pay sources are stored (Recruitment C).
  const disclosure = disclosureBeforeApply({
    responsibilities: role.responsibilities, schedule: week.schedule, acceptanceCriteria: role.evaluationCriteria, paid, pay: null,
  }, ctx.todayIso);
  const gated = publicationGate({ ...confirmations, headcount: seats.total, terms });
  const gate = { publishable: gated.publishable && disclosure.complete, blockers: [...gated.blockers, ...disclosure.missing.map((m) => 'Before Apply: ' + m + '.')] };
  return {
    role, status, liveToday, seats, counts, distribution: dist, disagreements,
    wouldMove: auto.event ? auto.status : null,
    autoEvent: auto.event,
    finishedJoiners,
    offer: reserve.ok ? { ok: true, reason: null, waitlist: false } : { ok: false, reason: reserve.reason, waitlist: reserve.waitlist },
    internship: week.internship, hoursPerWeek: week.hoursPerWeek, terms, paid, disclosure, gate, confirmations,
    confirmationSource, lawfulBasis, needsLawfulBasis,
  };
}

export interface RegisterSummary {
  roles: number;
  liveToday: number;
  withSeats: number;
  seats: number;
  joined: number;
  reserved: number;
  available: number;
  toFill: number;
  overbooked: number;
  waitlist: number;
  publishable: number;
  blocked: number;
  internships: number;
  internshipsCompliant: number;
  disagreements: number;
  attention: number;
}

export function summarise(list: VacancyAssessment[]): RegisterSummary {
  const sum = (f: (v: VacancyAssessment) => number) => list.reduce((a, v) => a + f(v), 0);
  return {
    roles: list.length,
    liveToday: sum((v) => (v.liveToday ? 1 : 0)),
    withSeats: sum((v) => (v.counts.total != null ? 1 : 0)),
    seats: sum((v) => v.counts.total || 0),
    joined: sum((v) => v.counts.joined),
    reserved: sum((v) => v.counts.reserved),
    available: sum((v) => v.counts.available || 0),
    toFill: sum((v) => v.counts.toFill || 0),
    overbooked: sum((v) => (v.counts.overbooked ? 1 : 0)),
    waitlist: sum((v) => (v.distribution.accepting === 'waitlist' ? 1 : 0)),
    publishable: sum((v) => (v.gate.publishable ? 1 : 0)),
    blocked: sum((v) => (v.gate.publishable ? 0 : 1)),
    internships: sum((v) => (v.internship ? 1 : 0)),
    internshipsCompliant: sum((v) => (v.terms && v.terms.compliant ? 1 : 0)),
    disagreements: sum((v) => (v.disagreements.length ? 1 : 0)),
    attention: sum((v) => (v.distribution.attention.length ? 1 : 0)),
  };
}

// ── the reads ────────────────────────────────────────────────────────────────────────────────────

export interface Read<T> { readable: boolean; rows: T[]; reason: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A role filter that is either absent or a valid id. A malformed id reads nothing rather than failing. */
const badRoleId = (roleId?: string) => roleId != null && !UUID.test(roleId);

/**
 * The role register statement, for one role or every role. Exported so the seat lock
 * (src/lib/recruitment/seat-guard.ts) reads the role inside its transaction with the SAME columns the
 * screens read. A fresh fragment per call: one fragment shared between statements can mis-bind.
 */
export function roleRegisterQuery(roleId?: string) {
  return sql`
      SELECT r.id::text AS id, r.slug, r.title, r.level::text AS level, r.engagement_type::text AS engagement_type,
             r.duration, r.department_id, d.name AS department_name, r.is_open,
             to_char(r.application_deadline AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS deadline_on,
             (r.application_deadline IS NOT NULL AND r.application_deadline <= NOW()) AS deadline_passed,
             to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS created_on,
             r.about, r.salary, r.responsibilities, r.skills, r.eligibility,
             j.x->>'job_status' AS job_status,
             j.x->'openings' AS openings,
             j.x->'no_of_interns' AS no_of_interns,
             j.x->'perks' AS perks,
             j.x->'tools' AS tools,
             j.x->'deliverables' AS deliverables,
             j.x->'learning_outcomes' AS learning_outcomes,
             j.x->'evaluation_criteria' AS evaluation_criteria,
             j.x->'collaborates_with' AS collaborates_with,
             j.x->>'reporting_to' AS reporting_to,
             j.x->'hours_per_week' AS hours_per_week,
             j.x->'working_days_per_week' AS working_days_per_week,
             j.x->'project_hours_per_day' AS project_hours_per_day,
             j.x->'wellbeing_hours_per_day' AS wellbeing_hours_per_day,
             j.x->'application_fee_amount' AS application_fee_amount
        FROM roles r
        LEFT JOIN departments d ON d.id = r.department_id
        CROSS JOIN LATERAL (SELECT to_jsonb(r) AS x) j
       ${roleId != null ? sql`WHERE r.id = ${roleId}::uuid` : sql``}
       ORDER BY d.sort_order NULLS LAST, d.name NULLS LAST, r.sort_order, r.title`;
}

/** Every role (or one), with the optional columns through to_jsonb. Departments are certain to exist. */
export async function readRoleRegister(roleId?: string): Promise<Read<RegisterRole>> {
  if (badRoleId(roleId)) return { readable: true, rows: [], reason: null };
  try {
    const r = await db.execute(roleRegisterQuery(roleId));
    return { readable: true, rows: rowsOf(r).map(roleFromRow), reason: null };
  } catch (e: any) {
    console.error('[recruitment/vacancy-register] roles', reasonOf(e));
    return { readable: false, rows: [], reason: reasonOf(e) };
  }
}

/**
 * The seat holder statement: the latest offer and the register row for every application to a role
 * (or to the one named). `withJoiners` false reads the offers alone, for a database whose HR register
 * cannot be read. Exported for the seat lock, like roleRegisterQuery(). Fresh fragments every call.
 */
export function seatHoldersQuery(roleId: string | undefined, withJoiners: boolean) {
  const forRole = () => (roleId != null ? sql`AND a.role_id = ${roleId}::uuid` : sql``);
  const offerCte = () => sql`
    latest_offer AS (
      SELECT DISTINCT ON (ol.application_id) ol.application_id, ol.id, ol.status, ol.expiry_date,
             to_char(ol.signed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS signed_on,
             to_char(ol.withdrawn_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS withdrawn_on,
             to_char(ol.declined_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS declined_on
        FROM offer_letters ol
       ORDER BY ol.application_id, ol.created_at DESC
    )`;
  if (withJoiners) {
    return sql`
      WITH ${offerCte()},
      emp AS (
        SELECT DISTINCT ON (he.application_id) he.application_id, he.joining_date::text AS joining_date,
               he.employment_status, he.exit_date::text AS exit_date
          FROM hr_employees he
         WHERE he.application_id IS NOT NULL
         ORDER BY he.application_id, he.created_at DESC
      ),
      ids AS (SELECT application_id FROM latest_offer UNION SELECT application_id FROM emp)
      SELECT a.role_id::text AS role_id, a.id::text AS application_id,
             lo.id::text AS offer_id, lo.status AS offer_status, lo.expiry_date, lo.signed_on, lo.withdrawn_on, lo.declined_on,
             emp.joining_date, emp.employment_status, emp.exit_date, (emp.application_id IS NOT NULL) AS employed
        FROM ids
        JOIN applications a ON a.id = ids.application_id
        LEFT JOIN latest_offer lo ON lo.application_id = ids.application_id
        LEFT JOIN emp ON emp.application_id = ids.application_id
       WHERE a.role_id IS NOT NULL ${forRole()}`;
  }
  return sql`
        WITH ${offerCte()}
        SELECT a.role_id::text AS role_id, a.id::text AS application_id,
               lo.id::text AS offer_id, lo.status AS offer_status, lo.expiry_date, lo.signed_on, lo.withdrawn_on, lo.declined_on,
               NULL AS joining_date, NULL AS employment_status, NULL AS exit_date, FALSE AS employed
          FROM latest_offer lo
          JOIN applications a ON a.id = lo.application_id
         WHERE a.role_id IS NOT NULL ${forRole()}`;
}

/**
 * The latest offer and the register row for every application that has either. When the HR register
 * cannot be read, the offers are read alone and `joinersReadable` says so: reservations without
 * joiners undercount joined seats, and the screen must not present that as a fact.
 *
 * `joinersAbsent` is set when the register read failed only because a table does not exist and the
 * offers alone were then read. The offers statement names every table but hr_employees, so that table
 * is the one missing: nobody has a register row, and the offers alone are the whole count.
 */
export async function readSeatHolders(roleId?: string): Promise<Read<HolderRow> & { joinersReadable: boolean; joinersAbsent?: boolean }> {
  if (badRoleId(roleId)) return { readable: true, joinersReadable: true, joinersAbsent: false, rows: [], reason: null };
  try {
    const r = await db.execute(seatHoldersQuery(roleId, true));
    return { readable: true, joinersReadable: true, joinersAbsent: false, rows: rowsOf(r).map(holderFromRow), reason: null };
  } catch (e: any) {
    console.error('[recruitment/vacancy-register] holders', reasonOf(e));
    try {
      const r = await db.execute(seatHoldersQuery(roleId, false));
      return { readable: true, joinersReadable: false, joinersAbsent: isMissingRelation(e), rows: rowsOf(r).map(holderFromRow), reason: reasonOf(e) };
    } catch (e2: any) {
      console.error('[recruitment/vacancy-register] offers', reasonOf(e2));
      return { readable: false, joinersReadable: false, joinersAbsent: false, rows: [], reason: reasonOf(e2) };
    }
  }
}

/** The requisition columns requisitionFromRow() reads, with the filter a caller adds. Fresh every call. */
function requisitionSelect(filter: SQL) {
  return sql`
      SELECT id::text AS id, opened_role_id::text AS opened_role_id, status, headcount,
             to_char(finance_approved_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS finance_on, finance_approved_by::text AS finance_by,
             to_char(leadership_approved_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS leadership_on, leadership_approved_by::text AS leadership_by
        FROM hiring_requisitions
       WHERE opened_role_id IS NOT NULL ${filter}
       ORDER BY created_at`;
}

/** The requisition statement for a role (or every role). Exported for the seat lock. */
export function requisitionsQuery(roleId?: string) {
  return requisitionSelect(roleId != null ? sql`AND opened_role_id = ${roleId}::uuid` : sql``);
}

/**
 * The same statement for a list of roles, for the careers pages (src/lib/recruitment/public-seats.ts):
 * one statement however many roles a list shows. The caller guards the empty list, which `IN ()` would
 * make a syntax error.
 */
export function requisitionsForRolesQuery(roleIds: readonly string[]) {
  return requisitionSelect(sql`AND opened_role_id IN ${uuidIn(roleIds)}`);
}

/**
 * Requisitions linked to a role (or to the one named). The table exists only once the bootstrap has
 * created it; `tableMissing` says the read failed for that reason alone, so there are none.
 */
export async function readLinkedRequisitions(roleId?: string): Promise<Read<LinkedRequisition> & { tableMissing?: boolean }> {
  if (badRoleId(roleId)) return { readable: true, tableMissing: false, rows: [], reason: null };
  try {
    const r = await db.execute(requisitionsQuery(roleId));
    return { readable: true, tableMissing: false, rows: rowsOf(r).map(requisitionFromRow), reason: null };
  } catch (e: any) {
    console.error('[recruitment/vacancy-register] requisitions', reasonOf(e));
    return { readable: false, tableMissing: isMissingRelation(e), rows: [], reason: reasonOf(e) };
  }
}

/** Group rows by role id. */
export function byRole<T extends { roleId: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.roleId, [...(m.get(r.roleId) || []), r]);
  return m;
}

/**
 * One vacancy with everything its desk shows, read one statement after another. `role` is null when
 * no role has that id. Each part says whether it was read, so a screen never shows an unread count
 * as a real one; the gate fails closed on its own when confirmations cannot be read, because a
 * missing confirmation is a blocker.
 */
export interface OneVacancy {
  readable: boolean;
  reason: string | null;
  assessment: VacancyAssessment | null;
  /** joinersAbsent: the HR register table does not exist, so nobody has joined (readSeatHolders). */
  holders: { readable: boolean; joinersReadable: boolean; joinersAbsent?: boolean };
  requisitionsReadable: boolean;
  /** The requisitions table does not exist, so the seats are the number set on the role. */
  requisitionsAbsent?: boolean;
  confirmations: StoreRead<StoredConfirmation>;
}

export async function readOneVacancy(roleId: string, ctx: { todayIso: string; hoursRequired: number }): Promise<OneVacancy> {
  const none: StoreRead<StoredConfirmation> = { readable: false, tableMissing: false, rows: [], reason: null };
  const role = await readRoleRegister(roleId);
  if (!role.readable) return { readable: false, reason: role.reason, assessment: null, holders: { readable: false, joinersReadable: false }, requisitionsReadable: false, confirmations: none };
  const r = role.rows[0];
  if (!r) return { readable: true, reason: null, assessment: null, holders: { readable: true, joinersReadable: true }, requisitionsReadable: true, confirmations: { ...none, readable: true } };
  const holders = await readSeatHolders(roleId);
  const reqs = await readLinkedRequisitions(roleId);
  const confirmations = await readConfirmations(roleId);
  return {
    readable: true, reason: null,
    assessment: assessVacancy(r, holders.rows, reqs.rows, ctx, { confirmations: confirmations.rows }),
    holders: { readable: holders.readable, joinersReadable: holders.joinersReadable, joinersAbsent: !!holders.joinersAbsent },
    requisitionsReadable: reqs.readable,
    requisitionsAbsent: !!reqs.tableMissing,
    confirmations,
  };
}

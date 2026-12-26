// src/lib/recruitment/auto-status.ts — A VACANCY WHOSE EVERY SEAT HAS JOINED IS MARKED FILLED, ON ITS OWN.
//
// The lifecycle in seats.ts lets two things happen without a person (autoStatus): an open vacancy whose
// every approved seat has a joiner is filled, and a filled one with an approved seat empty again reopens.
// This file decides the first for every vacancy, says what it decided in words for the seats page and
// both desks, and runs it once a day (/api/cron/vacancy-lifecycle). A filled vacancy leaves the careers
// pages, the jobs feed and the sitemaps, because the public rule reads FILLED as not on offer
// (src/lib/xscale/public-role.ts), and its own page says every seat has been filled.
//
// THE SWITCH is recruitmentAutoStatus on /admin/feature-flags, off until the owner turns it on, and read
// strictly (featureSwitchState): a switch that cannot be read is not on, so nothing is written. Off, the
// seats page and the daily run say what would be filled, and nothing moves.
//
// ONE DECISION PER VACANCY, decideAutoStatus(), the same for the page, the desks and the run:
//   move             every approved seat has a joiner, nothing below holds it back, and the switch is on
//   switched-off     the same, with the switch off or unreadable: counted, never written
//   not-live         not on offer by its status (closed, paused, filled, a draft, held, or "Open for
//                    applications" unticked), so there is nothing to fill
//   partial-read     the offers, the HR register or the requisitions could not be read, so the count could
//                    be wrong either way: never written
//   unchanged        a seat is still to fill, or no seats are recorded
//   deadline-passed  every seat has joined, but the closing date has passed. The careers pages already show
//                    it closed for that reason; which rule wins is the owner's call (V3)
//   overbooked       every seat has joined, and more people hold seats than there are: a person resolves it
//   earlier-intake   every seat has joined, but somebody counted has finished (completed, concluded,
//                    alumni). No cohort boundary is stored, so they may be an earlier intake of a role that
//                    recruits again, and filling it would close that role wrongly
// The last three are full but LEFT FOR A PERSON: /admin/recruitment/seats lists them.
//
// REOPENING ON ITS OWN STAYS DORMANT. autoStatus() reopens a filled vacancy only for an approved
// requisition linked to it, nothing writes that link (hiring_requisitions.opened_role_id), and this file
// never reopens anything. A person reopens a vacancy on its desk.
//
// THE WRITE. Before each vacancy is written it is read again on its own (the role, its offers and
// joiners, its requisitions) and the switch is asked again. If the decision is no longer 'move', the
// vacancy is left alone and counted as raced, not failed. The write is applyVacancyChange() in store.ts,
// the desk's own writer: job_status FILLED with is_open false, guarded on the status and is_open exactly
// as stored, and the line in its history by "Vacancy lifecycle", in one transaction. Then an audit row
// with no user, recruitment.vacancy.auto-filled. At most FILL_LIMIT a run; the rest wait for the next.
// The seats themselves are not re-checked by the write: a joiner recorded in the moment between the
// read and the write is not seen, and the history line says what was counted.
//
// NO PERSON IS READ. The counts come from ids, statuses and dates (vacancy-register.ts).
import { db } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { featureSwitchState } from '@/lib/feature-flags';
import { civilToday } from '@/lib/page-safety';
import { jobStatusFor } from './seats';
import {
  assessVacancy, roleFromRow, onOfferByStatus, readRoleRegister, readSeatHolders, readLinkedRequisitions, byRole,
  roleRegisterQuery, type VacancyAssessment,
} from './vacancy-register';
import { applyVacancyChange, type Actor } from './store';
import { SPEC_HOURS_PER_WEEK } from './internship-terms';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** How many vacancies one run fills at most. Each one leaves the careers pages, so a first run is small. */
export const FILL_LIMIT = 20;
/** The daily run. */
export const AUTO_STATUS_CRON = '/api/cron/vacancy-lifecycle';
/** Who the history names for an automatic change. No user id: nobody signed in made it. */
export const LIFECYCLE_ACTOR: Readonly<Actor> = Object.freeze({ userId: '', name: 'Vacancy lifecycle' });

export type AutoDecision =
  | 'move' | 'switched-off' | 'not-live' | 'partial-read' | 'unchanged'
  | 'deadline-passed' | 'overbooked' | 'earlier-intake';

export const AUTO_DECISIONS: readonly AutoDecision[] = Object.freeze([
  'move', 'switched-off', 'not-live', 'partial-read', 'unchanged', 'deadline-passed', 'overbooked', 'earlier-intake',
]);

/** The switch: true is on, false is off, null could not be read. Only true writes. */
export type SwitchState = boolean | null;

/** Which parts of the count were read. A table that does not exist holds nothing, which is complete. */
export interface AutoReads { holders: boolean; joiners: boolean; requisitions: boolean }

/**
 * The reads a count rests on. No HR register table means nobody has joined, and no requisitions table
 * means the seats are the role's own, so both are complete; any other failure is not. Pure.
 */
export function autoReads(
  holders: { readable: boolean; joinersReadable: boolean; joinersAbsent?: boolean },
  reqs: { readable: boolean; tableMissing?: boolean },
): AutoReads {
  return {
    holders: holders.readable,
    joiners: holders.readable && (holders.joinersReadable || holders.joinersAbsent === true),
    requisitions: reqs.readable || reqs.tableMissing === true,
  };
}

const complete = (r: AutoReads): boolean => r.holders && r.joiners && r.requisitions;

/** The one decision for one vacancy. Pure; see the header for each answer. */
export function decideAutoStatus(
  a: Pick<VacancyAssessment, 'role' | 'counts' | 'wouldMove' | 'finishedJoiners'>,
  reads: AutoReads,
  switchOn: SwitchState,
): AutoDecision {
  if (!onOfferByStatus(a.role)) return 'not-live';
  if (!complete(reads)) return 'partial-read';
  if (a.wouldMove !== 'filled') return 'unchanged';
  if (a.role.deadlinePassed) return 'deadline-passed';
  if (a.counts.overbooked) return 'overbooked';
  if (a.finishedJoiners > 0) return 'earlier-intake';
  return switchOn === true ? 'move' : 'switched-off';
}

/** Full, and filled on its own (move) or would be (switched-off). */
export const fillsOnItsOwn = (d: AutoDecision): boolean => d === 'move' || d === 'switched-off';
/** Full, but left for a person. */
export const leftForAPerson = (d: AutoDecision): boolean => d === 'deadline-passed' || d === 'overbooked' || d === 'earlier-intake';

/**
 * What the decision means, in one or two sentences, for the seats page and both desks. Empty when there
 * is nothing to say. Pure.
 */
export function autoStatusSentence(
  d: AutoDecision,
  a: Pick<VacancyAssessment, 'finishedJoiners' | 'wouldMove'>,
  switchOn: SwitchState,
): string {
  const full = 'Every approved seat has a joiner';
  switch (d) {
    case 'move':
      return full + ', so the daily run marks it filled on its own, which takes it off the careers pages, the jobs feed and the sitemap.';
    case 'switched-off':
      return full + ', so it would be marked filled on its own. '
        + (switchOn === null ? 'The switch for that could not be read just now, so nothing moves it.' : 'That is switched off, so nothing moves it.');
    case 'deadline-passed':
      return full + ', but its closing date has passed, so it is left for a person. The careers pages already show it closed for that reason.';
    case 'overbooked':
      return full + ', but more people hold seats than there are seats, so it is left for a person to resolve.';
    case 'earlier-intake': {
      const n = a.finishedJoiners;
      return full + ', but ' + (n === 1 ? 'one of them has' : n + ' of them have') + ' finished (completed, concluded or alumni). '
        + 'No cohort boundary is stored, so they may be an earlier intake of a role that recruits again; it is left for a person.';
    }
    case 'partial-read':
      return 'The seats could not be counted completely just now, so whether every seat has a joiner is unknown, and nothing moves it on its own.';
    case 'not-live':
      return a.wouldMove === 'open'
        ? 'An approved seat is empty again and its approval stands. Vacancies are never reopened on their own: a person reopens it on its desk.'
        : '';
    case 'unchanged':
      return '';
  }
}

export type AutoSummary = Record<AutoDecision, number>;

/** How many vacancies took each decision. Pure. */
export function summariseAutoStatus(decisions: readonly AutoDecision[]): AutoSummary {
  const out = Object.fromEntries(AUTO_DECISIONS.map((k) => [k, 0])) as AutoSummary;
  for (const d of decisions) out[d]++;
  return out;
}

// ── the daily run ────────────────────────────────────────────────────────────────────────────────

export interface AutoStatusReport {
  ok: boolean;
  dryRun: boolean;
  today: string;
  switchState: 'on' | 'off' | 'unread';
  /** Vacancies read. */
  examined: number;
  /** On offer by their status. */
  live: number;
  /** Full, with the switch off or unreadable; in a dry run, also every one a run would fill. */
  wouldFill: number;
  filled: number;
  /** Changed after the first read, so left alone. */
  raced: number;
  failed: number;
  /** Full and left for the next run, because of FILL_LIMIT or because the run stopped. */
  remaining: number;
  deadlinePassed: number;
  overbooked: number;
  earlierIntake: number;
  partialRead: number;
  /** The vacancy history is not set up, so no change can be written with its reason. */
  notSetUp: boolean;
  errors: string[];
}

type FillResult =
  | { outcome: 'filled'; audited: boolean }
  | { outcome: 'raced' }
  | { outcome: 'stopped'; why: string; unread: boolean }
  | { outcome: 'failed'; error: string; tableMissing: boolean };

/**
 * Fill one vacancy, after reading it again on its own and asking the switch again. Never throws: every
 * reader it calls reports its own failure.
 */
export async function fillOne(roleId: string, todayIso: string): Promise<FillResult> {
  if (!UUID.test(String(roleId || ''))) return { outcome: 'failed', error: 'not a role id', tableMissing: false };
  let row: any;
  try {
    row = rowsOf(await db.execute(roleRegisterQuery(roleId)))[0];
  } catch (e: any) {
    console.error('[recruitment/auto-status] read again', reasonOf(e));
    return { outcome: 'failed', error: 'the vacancy could not be read again: ' + reasonOf(e).slice(0, 200), tableMissing: false };
  }
  if (!row) return { outcome: 'raced' };
  const role = roleFromRow(row);
  // The status exactly as stored, for the guard: the register trims it for reading, and a guard on the
  // trimmed value would never match a stored value with a space around it.
  const stored = row.job_status == null ? null : String(row.job_status);
  const holders = await readSeatHolders(roleId);
  const reqs = await readLinkedRequisitions(roleId);
  const reads = autoReads(holders, reqs);
  if (!complete(reads)) {
    return { outcome: 'failed', error: 'its seats could not be counted again: ' + String(holders.reason || reqs.reason || 'unknown reason').slice(0, 200), tableMissing: false };
  }
  const a = assessVacancy(role, holders.rows, reqs.rows, { todayIso, hoursRequired: SPEC_HOURS_PER_WEEK });
  const switchOn = await featureSwitchState('recruitmentAutoStatus');
  if (switchOn !== true) {
    return switchOn === null
      ? { outcome: 'stopped', why: 'the switch could not be read during the run, so the rest were left', unread: true }
      : { outcome: 'stopped', why: 'the switch was turned off during the run, so the rest were left', unread: false };
  }
  if (decideAutoStatus(a, reads, switchOn) !== 'move') return { outcome: 'raced' };
  // 'move' means the lifecycle fills it, so its event is there; the engine words it, not this file.
  const ev = a.autoEvent!;
  const reason = ev.reason + ' ' + a.counts.joined + ' joined, ' + a.seats.total + ' approved seat' + (a.seats.total === 1 ? '' : 's') + '.';
  const jobStatus = jobStatusFor(ev.to);
  const w = await applyVacancyChange({
    roleId,
    expect: { jobStatus: stored, isOpen: role.isOpen, openings: role.openings },
    set: { jobStatus },
    event: { roleId, kind: ev.kind, reason, actor: LIFECYCLE_ACTOR, from: ev.from, to: ev.to, headcountFrom: ev.headcountFrom, headcountTo: ev.headcountTo },
  });
  if (!w.ok) return w.stale ? { outcome: 'raced' } : { outcome: 'failed', error: w.error, tableMissing: w.tableMissing === true };
  const au = await logAudit({
    userId: null, action: 'recruitment.vacancy.' + ev.kind, entity: 'role', entityId: roleId,
    diff: {
      from: ev.from, to: ev.to, headcountFrom: ev.headcountFrom, headcountTo: ev.headcountTo, jobStatus, reason,
      joined: a.counts.joined, reserved: a.counts.reserved, seatSource: a.seats.source, surface: 'vacancy-lifecycle',
    },
  });
  return { outcome: 'filled', audited: au.ok };
}

/**
 * The daily run: read every vacancy, decide each, and with the switch on fill at most FILL_LIMIT of
 * those that are full, oldest posting first. A dry run returns before any write, even with the switch on.
 */
export async function runAutoStatusSweep(opts: { today?: string; dryRun?: boolean; limit?: number } = {}): Promise<AutoStatusReport> {
  const today = opts.today && ISO_DAY.test(opts.today) ? opts.today : civilToday();
  const dryRun = opts.dryRun === true;
  const limit = Number.isInteger(opts.limit) && (opts.limit as number) > 0 ? Math.min(opts.limit as number, FILL_LIMIT) : FILL_LIMIT;
  const report: AutoStatusReport = {
    ok: true, dryRun, today, switchState: 'off', examined: 0, live: 0, wouldFill: 0, filled: 0, raced: 0, failed: 0,
    remaining: 0, deadlinePassed: 0, overbooked: 0, earlierIntake: 0, partialRead: 0, notSetUp: false, errors: [],
  };
  const switchOn = await featureSwitchState('recruitmentAutoStatus');
  report.switchState = switchOn === true ? 'on' : switchOn === false ? 'off' : 'unread';
  if (switchOn === null) { report.ok = false; report.errors.push('the switch could not be read, so nothing was filled'); }

  const roles = await readRoleRegister();
  if (!roles.readable) {
    report.ok = false;
    report.errors.push('the role register could not be read: ' + String(roles.reason || 'unknown reason').slice(0, 200));
    return report;
  }
  const holders = await readSeatHolders();
  const reqs = await readLinkedRequisitions();
  const reads = autoReads(holders, reqs);
  if (!reads.holders) report.errors.push('offers and joiners could not be read, so nothing was filled: ' + String(holders.reason || 'unknown reason').slice(0, 200));
  else if (!reads.joiners) report.errors.push('the HR register could not be read, so nothing was filled: ' + String(holders.reason || 'unknown reason').slice(0, 200));
  if (!reads.requisitions) report.errors.push('the requisitions could not be read, so nothing was filled: ' + String(reqs.reason || 'unknown reason').slice(0, 200));
  if (!complete(reads)) report.ok = false;

  const holdersByRole = byRole(holders.rows);
  const reqsByRole = byRole(reqs.rows);
  const ctx = { todayIso: today, hoursRequired: SPEC_HOURS_PER_WEEK };
  const decided = roles.rows.map((r) => {
    const a = assessVacancy(r, holdersByRole.get(r.id) || [], reqsByRole.get(r.id) || [], ctx);
    return { a, d: decideAutoStatus(a, reads, switchOn) };
  });
  const s = summariseAutoStatus(decided.map((x) => x.d));
  report.examined = decided.length;
  report.live = decided.length - s['not-live'];
  report.wouldFill = s['switched-off'];
  report.deadlinePassed = s['deadline-passed'];
  report.overbooked = s.overbooked;
  report.earlierIntake = s['earlier-intake'];
  report.partialRead = s['partial-read'];

  const toFill = decided.filter((x) => x.d === 'move')
    .sort((x, y) => (x.a.role.postedOn || '9999-12-31').localeCompare(y.a.role.postedOn || '9999-12-31') || x.a.role.id.localeCompare(y.a.role.id));
  if (dryRun) { report.wouldFill += toFill.length; return report; }

  const batch = toFill.slice(0, limit);
  report.remaining = toFill.length - batch.length;
  for (let i = 0; i < batch.length; i++) {
    const id = batch[i].a.role.id;
    const r = await fillOne(id, today);
    if (r.outcome === 'filled') {
      report.filled++;
      // The fill and its history line stand; the audit log is missing it, so the run is not a clean one.
      if (!r.audited) { report.ok = false; report.errors.push(id + ': filled, but its audit row was not written'); }
    } else if (r.outcome === 'raced') {
      report.raced++;
    } else if (r.outcome === 'stopped') {
      // Turned off is the owner's choice and the run did what it was asked; unreadable is not known.
      if (r.unread) report.ok = false;
      report.errors.push(r.why);
      report.remaining += batch.length - i;
      break;
    } else {
      report.failed++;
      report.errors.push(id + ': ' + r.error);
      if (r.tableMissing) {
        report.notSetUp = true;
        report.remaining += batch.length - i - 1;
        break;
      }
    }
  }
  if (report.failed > 0) report.ok = false;
  if (report.filled > 0) await tellAdmins(report.filled);
  return report;
}

/**
 * Admins hear what moved on its own: a count, with the vacancies on the page behind the link. Whether
 * the notice reached anybody is not reported: notifyAllAdmins() logs its own failure and says nothing.
 */
async function tellAdmins(filled: number): Promise<void> {
  try {
    const { notifyAllAdmins } = await import('@/lib/notify');
    await notifyAllAdmins({
      title: filled === 1 ? '1 vacancy was marked filled on its own' : filled + ' vacancies were marked filled on their own',
      body: 'Every approved seat of each had a joiner, so each has left the careers pages. Each has a line in its history; a person can reopen one on its desk.',
      type: 'application', audience: 'new_application', actionUrl: '/admin/recruitment/seats?show=filled', entityType: 'vacancy_lifecycle',
    });
  } catch (e: any) {
    console.error('[recruitment/auto-status] tell admins', reasonOf(e));
  }
}

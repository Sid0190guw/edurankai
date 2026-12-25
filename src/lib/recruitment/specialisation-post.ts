// src/lib/recruitment/specialisation-post.ts — APPLY THE PLAN FOR THE HR SPECIALISATION LISTINGS.
//
// /admin/recruitment/specialisations shows, for each of the seventeen HR specialisations, the steps
// ./specialisation-plan.ts computed. When a person with roles.edit presses Apply (with the approver's
// name, a reason and an explicit confirmation), this file runs those steps and says what happened to
// each one: done, skipped with the reason, refused by the desk, or failed with the database's reason.
//
// HOW EACH STEP IS WRITTEN:
//   create     insertCatalogRole() in draft mode (src/lib/role-catalog-insert.ts): the catalogue
//              import's own insert, but is_open FALSE and job_status DRAFT in one transaction, so the
//              row is never public before the publish step.
//   mentor     fillReportingTo(), reviews fillEvaluationCriteria(), positions setNoOfInterns(): one
//              column of one role each, and the first two only where the row has nothing.
//   seats      the desk's resize, and publish the desk's publish, resume or reopen: the vacancy is read
//              again just before the step, the change is planned by planDeskChange() exactly as the
//              desk at /admin/recruitment/seats/[id] plans it, and applyVacancyChange() writes the
//              role and its line in the vacancy history in one transaction, refused if the role
//              changed since it was read.
// Every change is also written to the audit log, as recruitment.specialisation_post.<step>.
//
// ONE AT A TIME. Lines run one after another and steps one after another, each in its own try, so a
// failure stops only what depends on it: nothing is published on a line where an earlier step did
// not go as planned, and positions are not changed where the seats were not.
//
// IT NEVER REPORTS SUCCESS IT DID NOT SEE. Each write returns whether a row changed (RETURNING, or a
// count from the same statement), and only that is reported as done. A step that was not attempted
// because something before it did not go as planned is 'blocked', never 'skipped': skipped means there
// was nothing to do, blocked means something is still to do, and the page counts it as a problem. On a
// line that creates its listing, the steps the plan expected the catalogue to fill (the mentor line,
// the criteria, the positions) are checked against the new row as read back, not taken on trust.
import type { CatalogRole } from '@/data/role-catalog';
import { logAudit } from '@/lib/audit';
import { getProductOptions } from '@/lib/role-products';
import { insertCatalogRole, ensureCatalogDepartment, fillReportingTo, fillEvaluationCriteria, setNoOfInterns, type NarrowWrite } from '@/lib/role-catalog-insert';
import { readRoleRegister, readSeatHolders, readLinkedRequisitions, assessVacancy, type VacancyAssessment, type RegisterRole, type HolderRow, type LinkedRequisition } from './vacancy-register';
import { readConfirmations, readVacancyEvents, statusBeforeHold, applyVacancyChange, type Actor, type StoredEvent, type StoredConfirmation } from './store';
import { parseDeskAction, planDeskChange, deskState, INTENT_LABEL } from './desk';
import { STATUS_LABEL } from './seats';
import { SEATS_PER_SPECIALISATION } from './internship-terms';
import { publishIntent, requisitionsAbsent, type PlanLine, type PostStepKind, type SpecialisationReads } from './specialisation-plan';

const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || e);

// ── the reads, for the page and for Apply ────────────────────────────────────────────────────────

export interface SpecialisationState {
  roles: { readable: boolean; reason: string | null };
  holders: { readable: boolean; joinersReadable: boolean; reason: string | null };
  requisitions: { readable: boolean; absent: boolean; reason: string | null };
  confirmations: { readable: boolean; tableMissing: boolean; reason: string | null };
  events: { readable: boolean; tableMissing: boolean; reason: string | null };
  reads: SpecialisationReads;
  /** The recruitment tables (confirmations, vacancy history) are not on this database yet. */
  tablesMissing: boolean;
  /** Why Apply may not run on what was read, in a sentence, or null when it may. */
  writeBlocked: string | null;
}

/**
 * Everything the plan reads, one statement after another (five, not a fan-out). A read that fails
 * says so: the page shows it, and Apply refuses to write on anything it could not read, because a
 * seat change measured against unread offers, or a publication measured against unread confirmations,
 * would be a decision made blind.
 */
export async function readSpecialisationState(): Promise<SpecialisationState> {
  const roles = await readRoleRegister();
  const empty = { roles: [] as RegisterRole[], holders: [] as HolderRow[], reqs: [] as LinkedRequisition[], confirmations: [] as StoredConfirmation[] };
  if (!roles.readable) {
    return {
      roles: { readable: false, reason: roles.reason },
      holders: { readable: false, joinersReadable: false, reason: null },
      requisitions: { readable: false, absent: false, reason: null },
      confirmations: { readable: false, tableMissing: false, reason: null },
      events: { readable: false, tableMissing: false, reason: null },
      reads: empty, tablesMissing: false,
      writeBlocked: 'The role register could not be read, so nothing can be applied: ' + String(roles.reason || 'unknown error').slice(0, 200),
    };
  }
  const holders = await readSeatHolders();
  const reqs = await readLinkedRequisitions();
  const confirmations = await readConfirmations();
  const events = await readVacancyEvents(undefined, 1);
  const absent = requisitionsAbsent(reqs);
  const tablesMissing = confirmations.tableMissing || events.tableMissing;
  const writeBlocked = tablesMissing
    ? 'The confirmations and the vacancy history are not set up on this database yet, and no vacancy is changed without its logged reason. Press Create module tables on /admin/setup (or run db/recruitment-schema.sql), then come back.'
    : !holders.readable ? 'Offers could not be read, so the seats already held are unknown and nothing can be applied: ' + String(holders.reason || '').slice(0, 200)
    : !holders.joinersReadable ? 'The HR register could not be read, so the seats already joined are unknown and nothing can be applied: ' + String(holders.reason || '').slice(0, 200)
    : !reqs.readable && !absent ? 'Requisitions could not be read, so where each listing\'s seats come from is unknown and nothing can be applied: ' + String(reqs.reason || '').slice(0, 200)
    : !confirmations.readable ? 'The recorded confirmations could not be read, so the publication gate cannot be measured and nothing can be applied: ' + String(confirmations.reason || '').slice(0, 200)
    : !events.readable ? 'The vacancy history could not be read, so nothing can be applied: ' + String(events.reason || '').slice(0, 200)
    : null;
  return {
    roles: { readable: true, reason: null },
    holders: { readable: holders.readable, joinersReadable: holders.joinersReadable, reason: holders.reason },
    requisitions: { readable: reqs.readable, absent, reason: reqs.reason },
    confirmations: { readable: confirmations.readable, tableMissing: confirmations.tableMissing, reason: confirmations.reason },
    events: { readable: events.readable, tableMissing: events.tableMissing, reason: events.reason },
    reads: { roles: roles.rows, holders: holders.rows, reqs: reqs.readable ? reqs.rows : [], confirmations: confirmations.rows },
    tablesMissing,
    writeBlocked,
  };
}

/** One vacancy read again just before a desk step, with every part it depends on, or why it could not be. */
async function readVacancyNow(roleId: string, ctx: { todayIso: string; hoursRequired: number }): Promise<{ ok: true; a: VacancyAssessment; events: StoredEvent[] } | { ok: false; reason: string }> {
  const role = await readRoleRegister(roleId);
  if (!role.readable) return { ok: false, reason: 'The listing could not be read again before this step, so nothing was changed: ' + String(role.reason || '').slice(0, 200) };
  const r = role.rows[0];
  if (!r) return { ok: false, reason: 'No role has this id any more, so nothing was changed.' };
  const holders = await readSeatHolders(roleId);
  if (!holders.readable || !holders.joinersReadable) return { ok: false, reason: 'Offers and joiners could not be read again, so the seats already held are unknown and nothing was changed: ' + String(holders.reason || '').slice(0, 200) };
  const reqs = await readLinkedRequisitions(roleId);
  if (!reqs.readable && !requisitionsAbsent(reqs)) return { ok: false, reason: 'Requisitions could not be read again, so where the seats come from is unknown and nothing was changed: ' + String(reqs.reason || '').slice(0, 200) };
  const confirmations = await readConfirmations(roleId);
  if (!confirmations.readable) return { ok: false, reason: 'The confirmations could not be read again, so the publication gate cannot be measured and nothing was changed: ' + String(confirmations.reason || '').slice(0, 200) };
  const events = await readVacancyEvents(roleId, 100);
  if (!events.readable) return { ok: false, reason: 'The vacancy history could not be read again, so nothing was changed: ' + String(events.reason || '').slice(0, 200) };
  return { ok: true, a: assessVacancy(r, holders.rows, reqs.readable ? reqs.rows : [], ctx, { confirmations: confirmations.rows }), events: events.rows };
}

// ── apply ────────────────────────────────────────────────────────────────────────────────────────

export type StepOutcome = 'done' | 'skipped' | 'blocked' | 'refused' | 'failed' | 'not-started';

export interface StepResult { kind: PostStepKind; outcome: StepOutcome; text: string }

export interface LineResult {
  key: string;
  title: string;
  slug: string | null;
  roleId: string | null;
  steps: StepResult[];
}

export interface ApplyInput {
  /** The plan computed for this request from a fresh read, already checked against the one the person read. */
  lines: readonly PlanLine[];
  catalogue: readonly CatalogRole[];
  actor: Actor;
  /** can(user, 'roles.edit'). The desk refuses every change without it. */
  authorised: boolean;
  approvedBy: string;
  reason: string;
  gateEnforced: boolean;
  ctx: { todayIso: string; hoursRequired: number };
  ipAddress?: string;
  /** Lines not started by this moment (Date.now() milliseconds) are reported as not started. */
  deadline: number;
  now?: () => number;
}

export interface ApplySummary { done: number; skipped: number; blocked: number; refused: number; failed: number; notStarted: number }

export function summariseResults(results: readonly LineResult[]): ApplySummary {
  const all = results.flatMap((l) => l.steps);
  const n = (o: StepOutcome) => all.filter((s) => s.outcome === o).length;
  return { done: n('done'), skipped: n('skipped'), blocked: n('blocked'), refused: n('refused'), failed: n('failed'), notStarted: n('not-started') };
}

/** Did anything on these lines not go as planned? Blocked, refused, failed or not started. */
export function applyHadProblems(s: ApplySummary): boolean {
  return s.blocked + s.refused + s.failed + s.notStarted > 0;
}

/**
 * The sentence for a step the plan expected the new row to carry from its catalogue entry, from the
 * row as read back after the create. Null row: the read-back failed, which is said, not assumed.
 */
export function createdFieldResult(kind: PostStepKind, row: RegisterRole | null, readReason: string | null): StepResult {
  if (!row) return { kind, outcome: 'failed', text: 'The new listing could not be read back to confirm this, so it is not reported as written' + (readReason ? ': ' + readReason.slice(0, 200) : '.') };
  if (kind === 'mentor') {
    const m = String(row.reportingTo || '').trim();
    return m ? { kind, outcome: 'skipped', text: 'Written from the catalogue when the listing was created: "' + m + '".' }
      : { kind, outcome: 'failed', text: 'The new listing has no mentor line: it was not written when the listing was created. Add it on the role editor, or press Apply again.' };
  }
  if (kind === 'reviews') {
    const n = row.evaluationCriteria.length;
    return n ? { kind, outcome: 'skipped', text: 'Written from the catalogue when the listing was created (' + n + ' line(s)).' }
      : { kind, outcome: 'failed', text: 'The new listing does not say how the work is judged: it was not written when the listing was created. Add it on the role editor, or press Apply again.' };
  }
  if (kind === 'positions') {
    return row.noOfInterns === SEATS_PER_SPECIALISATION
      ? { kind, outcome: 'skipped', text: 'Written from the catalogue when the listing was created: ' + SEATS_PER_SPECIALISATION + ' positions.' }
      : { kind, outcome: 'failed', text: 'The new listing shows ' + (row.noOfInterns == null ? 'no' : row.noOfInterns) + ' positions, not ' + SEATS_PER_SPECIALISATION + ': they were not written when the listing was created. Press Apply again.' };
  }
  return { kind, outcome: 'skipped', text: 'Nothing to do.' };
}

const PAGE = '/admin/recruitment/specialisations';
const auditNote = (a: { ok: boolean }, desk: boolean): string =>
  a.ok ? '' : desk ? ' The audit entry was not written; the vacancy history has the change.' : ' The audit entry was not written.';

/** A narrow write, as a step result. Only a changed row is done. */
function narrowResult(kind: PostStepKind, w: NarrowWrite, done: string, already: string): { result: StepResult; changed: boolean } {
  if (!w.ok) return { result: { kind, outcome: 'failed', text: 'Not written: ' + (w.reason || 'unknown error') }, changed: false };
  if (!w.found) return { result: { kind, outcome: 'failed', text: 'No role has this id any more, so nothing was written.' }, changed: false };
  if (!w.changed) return { result: { kind, outcome: 'skipped', text: already }, changed: false };
  return { result: { kind, outcome: 'done', text: done }, changed: true };
}

/**
 * Run the plan, one line and one step at a time. Never throws: every failure becomes a step result
 * with its reason, and the lines after it still run.
 */
export async function applySpecialisationPlan(input: ApplyInput): Promise<LineResult[]> {
  const now = input.now || Date.now;
  const results: LineResult[] = [];
  const catalogueBySlug = new Map(input.catalogue.map((c) => [c.slug, c]));
  for (const line of input.lines) {
    if (now() >= input.deadline) {
      results.push({
        key: line.key, title: line.title, slug: line.slug, roleId: line.roleId,
        steps: [{ kind: 'line', outcome: 'not-started', text: 'Not started: this request ran out of time. Read the plan again and press Apply; what is finished shows nothing left to do.' }],
      });
      continue;
    }
    try {
      results.push(await applyLine(line, input, catalogueBySlug.get(String(line.slug || '')) || null));
    } catch (e: any) {
      // applyLine catches each step; this is the last guard, so one line can never stop the rest.
      console.error('[recruitment/specialisation-post] line', line.key, reasonOf(e));
      results.push({ key: line.key, title: line.title, slug: line.slug, roleId: line.roleId, steps: [{ kind: 'line', outcome: 'failed', text: 'This line stopped with an error, and nothing after it on the line was attempted: ' + reasonOf(e).slice(0, 200) }] });
    }
  }
  return results;
}

async function applyLine(line: PlanLine, input: ApplyInput, c: CatalogRole | null): Promise<LineResult> {
  const out: StepResult[] = [];
  const res: LineResult = { key: line.key, title: line.title, slug: line.slug, roleId: line.roleId, steps: out };
  const SEATS = SEATS_PER_SPECIALISATION;
  const where = ' [' + PAGE + ', ' + line.key + ']';
  const deskActor = { id: input.actor.userId, name: input.actor.name, authorised: input.authorised };
  let roleId = line.roleId;
  // The row as read back after this line created it, or why it could not be read.
  let created: { row: RegisterRole | null; reason: string | null } | null = null;
  // Something on this line did not go as the plan said: nothing is published after it.
  let deviated = false;
  // The seats did not end where the plan said: positions follow the seats, so they are left alone.
  let seatsDeviated = false;

  for (const step of line.steps) {
    // Before the plan's own words: "written when the listing is created" is not true of a listing
    // that was not created.
    if (!roleId && step.kind !== 'create' && step.kind !== 'line') {
      out.push({ kind: step.kind, outcome: 'blocked', text: 'Not attempted: the listing was not created.' });
      deviated = true;
      continue;
    }
    if (step.outcome === 'skip' && step.assumesCreate) {
      // The plan said the catalogue fills this on create. Say what the new row actually carries.
      if (!created) {
        out.push({ kind: step.kind, outcome: 'blocked', text: 'Not checked: this line did not create the listing as planned.' });
        deviated = true;
        continue;
      }
      const r = createdFieldResult(step.kind, created.row, created.reason);
      if (r.outcome !== 'skipped') { deviated = true; if (step.kind === 'positions') seatsDeviated = true; }
      out.push(r);
      continue;
    }
    if (step.outcome === 'skip') { out.push({ kind: step.kind, outcome: 'skipped', text: step.text }); continue; }
    if (step.outcome === 'refused') {
      out.push({ kind: step.kind, outcome: 'refused', text: step.text });
      if (step.kind === 'seats') seatsDeviated = true;
      continue;
    }
    try {
      switch (step.kind) {
        case 'line':
          out.push({ kind: 'line', outcome: 'skipped', text: step.text });
          break;

        case 'create': {
          if (!c) { out.push({ kind: 'create', outcome: 'failed', text: 'The role catalogue has no entry for ' + line.slug + ', so nothing was created.' }); deviated = true; break; }
          const dep = await ensureCatalogDepartment(c.departmentId);
          if (!dep.ok) { out.push({ kind: 'create', outcome: 'failed', text: 'The department "' + c.departmentId + '" could not be checked or added, so the listing was not created: ' + dep.reason }); deviated = true; break; }
          const productOptions = c.productMatch ? await getProductOptions() : [];
          const r = await insertCatalogRole(c, { draft: true, writeOpenings: false, productOptions });
          if (!r.ok) { out.push({ kind: 'create', outcome: 'failed', text: 'Not created: ' + r.reason }); deviated = true; break; }
          roleId = r.id;
          res.roleId = r.id;
          if (r.problems.length) deviated = true;
          // Read the new row back once, for the steps the plan expected the catalogue to fill.
          try {
            const back = await readRoleRegister(r.id);
            created = back.readable
              ? { row: back.rows[0] || null, reason: back.rows[0] ? null : 'the new row was not found' }
              : { row: null, reason: String(back.reason || 'unknown error') };
          } catch (e: any) {
            created = { row: null, reason: reasonOf(e) };
          }
          const au = await logAudit({
            userId: input.actor.userId, action: 'recruitment.specialisation_post.create', entity: 'role', entityId: r.id,
            diff: { key: line.key, slug: c.slug, title: c.title, jobStatus: 'DRAFT', isOpen: false, problems: r.problems, reason: input.reason },
            ipAddress: input.ipAddress,
          });
          out.push({
            kind: 'create', outcome: 'done',
            text: 'Created "' + c.title + '" as a draft, not public.'
              + (r.problems.length ? ' But: ' + r.problems.join(' ') + ' It is not published until that is put right; press Apply again afterwards.' : '')
              + auditNote(au, false),
          });
          break;
        }

        case 'mentor': {
          const want = String(c?.reportingTo || '').trim();
          const w = await fillReportingTo(String(roleId), want);
          const n = narrowResult('mentor', w, 'Mentor line written: "' + want + '".', 'It has a mentor line now, written since the plan was made. Left as it is.');
          if (n.result.outcome === 'failed') deviated = true;
          if (n.changed) {
            const au = await logAudit({ userId: input.actor.userId, action: 'recruitment.specialisation_post.mentor', entity: 'role', entityId: String(roleId), diff: { key: line.key, slug: line.slug, reportingTo: want, reason: input.reason }, ipAddress: input.ipAddress });
            n.result.text += auditNote(au, false);
          }
          out.push(n.result);
          break;
        }

        case 'reviews': {
          const want = (c?.evaluationCriteria || []).map((x) => String(x || '').trim()).filter(Boolean);
          const w = await fillEvaluationCriteria(String(roleId), want);
          const n = narrowResult('reviews', w, 'How the work is judged written (' + want.length + ' lines).', 'It says how the work is judged now, written since the plan was made. Left as it is.');
          if (n.result.outcome === 'failed') deviated = true;
          if (n.changed) {
            const au = await logAudit({ userId: input.actor.userId, action: 'recruitment.specialisation_post.reviews', entity: 'role', entityId: String(roleId), diff: { key: line.key, slug: line.slug, evaluationCriteria: want, reason: input.reason }, ipAddress: input.ipAddress });
            n.result.text += auditNote(au, false);
          }
          out.push(n.result);
          break;
        }

        case 'seats': {
          const v = await readVacancyNow(String(roleId), input.ctx);
          if (!v.ok) { out.push({ kind: 'seats', outcome: 'failed', text: v.reason }); deviated = true; seatsDeviated = true; break; }
          const a = v.a;
          if (a.status === 'held') { out.push({ kind: 'seats', outcome: 'blocked', text: 'It was put on compliance hold after the plan was made, so nothing was changed.' }); deviated = true; seatsDeviated = true; break; }
          if (a.seats.total === SEATS) { out.push({ kind: 'seats', outcome: 'skipped', text: 'It has ' + SEATS + ' approved seats already.' }); break; }
          if (a.seats.source === 'requisition') { out.push({ kind: 'seats', outcome: 'blocked', text: 'An approved requisition now sets its seats (' + a.seats.total + '), so they are changed on the requisition, not here.' }); deviated = true; seatsDeviated = true; break; }
          if (a.counts.joined > 0) { out.push({ kind: 'seats', outcome: 'refused', text: a.counts.joined + ' person(s) have joined on it since the plan was made, so its seats are not changed here. A new intake is a new cohort, opened on its desk.' }); deviated = true; seatsDeviated = true; break; }
          const parsed = parseDeskAction('resize', { seats: String(SEATS), approvedBy: input.approvedBy, reason: input.reason });
          if (!parsed.ok) { out.push({ kind: 'seats', outcome: 'refused', text: parsed.error }); deviated = true; seatsDeviated = true; break; }
          const state = deskState(a, { beforeHold: statusBeforeHold(v.events), cohorts: v.events.filter((e) => e.kind === 'new-cohort').length });
          const planned = planDeskChange({ assessment: a, state, action: parsed.action, actor: deskActor, gateEnforced: input.gateEnforced });
          if (!planned.ok) { out.push({ kind: 'seats', outcome: 'refused', text: 'The desk refused this: ' + planned.reason }); deviated = true; seatsDeviated = true; break; }
          const p = planned.plan;
          if (p.next.status === 'filled' || p.next.status === 'closed') {
            out.push({ kind: 'seats', outcome: 'refused', text: 'Setting ' + SEATS + ' seats would now make it ' + STATUS_LABEL[p.next.status].toLowerCase() + ', which takes it off the site, so nothing was changed. Decide it on its desk.' });
            deviated = true; seatsDeviated = true; break;
          }
          const w = await applyVacancyChange({
            roleId: String(roleId),
            expect: { jobStatus: a.role.jobStatus, isOpen: a.role.isOpen, openings: a.role.openings },
            set: p.set,
            event: { roleId: String(roleId), kind: p.event.kind, reason: p.event.reason + where, actor: input.actor, from: p.event.from, to: p.event.to, headcountFrom: p.event.headcountFrom, headcountTo: p.event.headcountTo },
          });
          if (!w.ok) { out.push({ kind: 'seats', outcome: 'failed', text: w.error }); deviated = true; seatsDeviated = true; break; }
          const au = await logAudit({
            userId: input.actor.userId, action: 'recruitment.specialisation_post.seats', entity: 'role', entityId: String(roleId),
            diff: { key: line.key, slug: line.slug, from: p.event.from, to: p.event.to, headcountFrom: p.event.headcountFrom, headcountTo: p.event.headcountTo, jobStatus: p.set.jobStatus ?? null, reason: p.event.reason, gateEnforced: input.gateEnforced, blockersOutstanding: p.unenforcedBlockers.length },
            ipAddress: input.ipAddress,
          });
          out.push({
            kind: 'seats', outcome: 'done',
            text: 'Approved seats set to ' + SEATS + ' (were ' + (a.seats.total == null ? 'none recorded' : a.seats.total) + '), with the approver and the reason, in the vacancy history.'
              + (p.next.status !== state.status ? ' It is now ' + STATUS_LABEL[p.next.status].toLowerCase() + '.' : '')
              + (p.unenforcedBlockers.length ? ' It went live with ' + p.unenforcedBlockers.length + ' publication blocker(s) outstanding, because the gate is not switched on; they are written into the history.' : '')
              + auditNote(au, true),
          });
          break;
        }

        case 'positions': {
          if (seatsDeviated) { out.push({ kind: 'positions', outcome: 'blocked', text: 'Not attempted: the seats did not change as planned, and the careers page should not show positions the vacancy does not have.' }); deviated = true; break; }
          const before = line.now.positions;
          const w = await setNoOfInterns(String(roleId), SEATS);
          const n = narrowResult('positions', w, 'The careers page shows ' + SEATS + ' positions (was ' + (before == null ? 'none' : before) + ').', 'It shows ' + SEATS + ' positions already.');
          if (n.result.outcome === 'failed') deviated = true;
          if (n.changed) {
            const au = await logAudit({ userId: input.actor.userId, action: 'recruitment.specialisation_post.positions', entity: 'role', entityId: String(roleId), diff: { key: line.key, slug: line.slug, from: before, to: SEATS, reason: input.reason }, ipAddress: input.ipAddress });
            n.result.text += auditNote(au, false);
          }
          out.push(n.result);
          break;
        }

        case 'publish': {
          if (deviated) { out.push({ kind: 'publish', outcome: 'blocked', text: 'Not attempted: an earlier step on this line did not go as planned (above). Put that right and press Apply again; nothing is published with a step missing.' }); break; }
          const v = await readVacancyNow(String(roleId), input.ctx);
          if (!v.ok) { out.push({ kind: 'publish', outcome: 'failed', text: v.reason }); break; }
          const a = v.a;
          const intent = publishIntent(a.status);
          if (a.status === 'open') { out.push({ kind: 'publish', outcome: 'skipped', text: a.liveToday ? 'It is live already.' : 'It is open already, but not listed today because its closing date has passed. Change the date on the role editor.' }); break; }
          if (a.status === 'filled' || !intent || intent !== step.intent) {
            out.push({ kind: 'publish', outcome: 'blocked', text: 'It changed after the plan was made (it is now ' + STATUS_LABEL[a.status].toLowerCase() + '), so nothing was done. Read the plan again.' });
            break;
          }
          const parsed = parseDeskAction(intent, { reason: input.reason });
          if (!parsed.ok) { out.push({ kind: 'publish', outcome: 'refused', text: parsed.error }); break; }
          const state = deskState(a, { beforeHold: statusBeforeHold(v.events), cohorts: v.events.filter((e) => e.kind === 'new-cohort').length });
          const planned = planDeskChange({ assessment: a, state, action: parsed.action, actor: deskActor, gateEnforced: input.gateEnforced });
          if (!planned.ok) { out.push({ kind: 'publish', outcome: 'refused', text: 'The desk refused this: ' + planned.reason }); break; }
          const p = planned.plan;
          // Publish and resume carry no reason of their own on the desk; the one given here is kept with them.
          const said = intent === 'reopen' ? '' : ' Reason given: ' + input.reason;
          const w = await applyVacancyChange({
            roleId: String(roleId),
            expect: { jobStatus: a.role.jobStatus, isOpen: a.role.isOpen, openings: a.role.openings },
            set: p.set,
            event: { roleId: String(roleId), kind: p.event.kind, reason: p.event.reason + said + where, actor: input.actor, from: p.event.from, to: p.event.to, headcountFrom: p.event.headcountFrom, headcountTo: p.event.headcountTo },
          });
          if (!w.ok) { out.push({ kind: 'publish', outcome: 'failed', text: w.error }); break; }
          const au = await logAudit({
            userId: input.actor.userId, action: 'recruitment.specialisation_post.publish', entity: 'role', entityId: String(roleId),
            diff: { key: line.key, slug: line.slug, intent, from: p.event.from, to: p.event.to, jobStatus: p.set.jobStatus ?? null, reason: p.event.reason + said, gateEnforced: input.gateEnforced, blockersOutstanding: p.unenforcedBlockers.length },
            ipAddress: input.ipAddress,
          });
          out.push({
            kind: 'publish', outcome: 'done',
            text: INTENT_LABEL[intent] + ': done. It is now ' + STATUS_LABEL[p.next.status].toLowerCase() + '.'
              + (p.unenforcedBlockers.length ? ' It went live with ' + p.unenforcedBlockers.length + ' publication blocker(s) outstanding, because the gate is not switched on; they are written into the history.' : '')
              + auditNote(au, true),
          });
          break;
        }
      }
    } catch (e: any) {
      console.error('[recruitment/specialisation-post] step', line.key, step.kind, reasonOf(e));
      out.push({ kind: step.kind, outcome: 'failed', text: 'This step failed, and is not reported as done: ' + reasonOf(e).slice(0, 200) });
      deviated = true;
      if (step.kind === 'seats') seatsDeviated = true;
    }
  }
  return res;
}

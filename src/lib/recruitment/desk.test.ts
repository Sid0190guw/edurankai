// Tests for the recruitment desk: the form parser and the plan in desk.ts, the transaction in
// store.ts that writes a plan with its event, and the publication gate reading recorded
// confirmations in vacancy-register.ts. The database is a recorder: no query reaches Postgres.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  queries: [] as { sql: string; params: unknown[] }[],
  updateRows: [{ id: 'x' }] as unknown[],
  failInsert: null as unknown,
  transactions: 0,
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const exec = async (q: any) => {
    const { sql, params } = dialect.sqlToQuery(q);
    world.queries.push({ sql, params });
    if (/^\s*UPDATE roles/i.test(sql)) return world.updateRows;
    if (/INSERT INTO recruit_vacancy_events/i.test(sql) && world.failInsert) throw world.failInsert;
    return [];
  };
  return { db: { execute: exec, transaction: async (fn: (tx: unknown) => Promise<unknown>) => { world.transactions++; return fn({ execute: exec }); } } };
});
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async (_k: string, fn: () => Promise<void>) => fn() }));

import { availableIntents, parseDeskAction, planDeskChange, deskState, eventLabel, goesLive } from './desk';
import { applyVacancyChange, confirmationsForGate, statusBeforeHold, type StoredConfirmation, type StoredEvent } from './store';
import { assessVacancy, roleFromRow, type VacancyAssessment } from './vacancy-register';
import { seatCounts, type VacancyState } from './seats';

const ROLE = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const TODAY = '2026-12-25';
const actor = { id: USER, name: 'A. Recruiter', authorised: true };

beforeEach(() => {
  world.queries = [];
  world.updateRows = [{ id: 'x' }];
  world.failInsert = null;
  world.transactions = 0;
});

function row(over: Record<string, unknown> = {}): any {
  return {
    id: ROLE, slug: 'hr-analytics-intern', title: 'HR Analytics Intern', level: 'Intern', engagement_type: 'Internship',
    duration: '3 Months', department_id: 'people', department_name: 'People', is_open: false,
    deadline_on: null, deadline_passed: false, created_on: '2026-10-01',
    about: 'Work on hiring analytics with the HR team.', responsibilities: ['Reconcile dashboard totals'], skills: ['SQL'],
    eligibility: ['Students in any year'], salary: 'Unpaid', job_status: 'DRAFT', openings: 8, no_of_interns: null,
    perks: ['Certificate'], tools: ['Spreadsheets'], deliverables: [], learning_outcomes: ['Reconcile a dashboard'],
    evaluation_criteria: ['Weekly review by the mentor'], collaborates_with: [], reporting_to: 'HR Analytics Lead',
    hours_per_week: 40, working_days_per_week: 5, project_hours_per_day: 7, wellbeing_hours_per_day: 1,
    application_fee_amount: null,
    ...over,
  };
}

const conf = (kind: StoredConfirmation['kind'], over: Partial<StoredConfirmation> = {}): StoredConfirmation => ({
  id: 'c-' + kind, roleId: ROLE, kind, note: 'Checked against the approved plan for this quarter.', byUserId: USER, byName: 'A. Recruiter', at: '2026-12-20T10:00:00Z', ...over,
});
const allFour = () => [conf('work'), conf('supervision'), conf('budget'), conf('compliance')];

const assess = (over: Record<string, unknown> = {}, confirmations: StoredConfirmation[] = []): VacancyAssessment =>
  assessVacancy(roleFromRow(row(over)), [], [], { todayIso: TODAY, hoursRequired: 40 }, { confirmations });

const stateOf = (a: VacancyAssessment, over: Partial<VacancyState> = {}): VacancyState => ({ ...deskState(a, { beforeHold: null, cohorts: 0 }), ...over });

describe('the form', () => {
  it('needs a reason wherever the lifecycle logs one', () => {
    expect(parseDeskAction('pause', { reason: '' })).toMatchObject({ ok: false });
    expect(parseDeskAction('close', { reason: 'ok' })).toMatchObject({ ok: false });
    expect(parseDeskAction('close', { reason: 'The programme was cancelled by the board.' })).toEqual({ ok: true, action: { kind: 'close', reason: 'The programme was cancelled by the board.' } });
    expect(parseDeskAction('publish', {})).toEqual({ ok: true, action: { kind: 'publish' } });
  });

  it('reads seats as a whole number and a cohort start as a date', () => {
    expect(parseDeskAction('resize', { seats: '2.5', reason: 'Budget approved for more.', approvedBy: 'Finance' })).toMatchObject({ ok: false });
    expect(parseDeskAction('resize', { seats: '10', reason: 'Budget approved for more.', approvedBy: 'Finance' })).toMatchObject({ ok: true, action: { kind: 'resize', to: 10 } });
    expect(parseDeskAction('new-cohort', { seats: '8', startsOn: 'soon', reason: 'Spring intake approved.', approvedBy: 'Finance' })).toMatchObject({ ok: false });
    expect(parseDeskAction('new-cohort', { seats: '8', startsOn: '2027-03-01', reason: 'Spring intake approved.', approvedBy: 'Finance' })).toMatchObject({ ok: true, action: { kind: 'new-cohort', seats: 8, startsOn: '2027-03-01' } });
  });

  it('refuses an intent it does not know', () => {
    expect(parseDeskAction('delete', {})).toMatchObject({ ok: false });
  });
});

describe('the plan', () => {
  it('publishes a blocked draft when the gate is off, carrying the blockers into the event', () => {
    const a = assess();
    expect(a.gate.publishable).toBe(false);
    const p = planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'publish' }, actor, gateEnforced: false });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.plan.set).toEqual({ jobStatus: 'PUBLISHED' });
    expect(p.plan.unenforcedBlockers.length).toBeGreaterThan(0);
    expect(p.plan.event.reason).toMatch(/publication blocker\(s\) outstanding; the gate is not enforced/);
  });

  it('refuses the same publish when the gate is on', () => {
    const a = assess();
    const p = planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'publish' }, actor, gateEnforced: true });
    expect(p).toMatchObject({ ok: false });
    if (p.ok) return;
    expect(p.reason).toMatch(/publication gate is on/);
  });

  it('publishes when every confirmation and the lawful basis are recorded, gate on', () => {
    const a = assess({}, [...allFour(), conf('lawful-basis', { note: 'Classified as an educational placement under the partner agreement.' })]);
    expect(a.gate.blockers).toEqual([]);
    const p = planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'publish' }, actor, gateEnforced: true });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.plan.unenforcedBlockers).toEqual([]);
    expect(p.plan.event.reason).toBe('Published');
  });

  it('pauses and closes without the gate, and a hold hides the vacancy', () => {
    const a = assess({ job_status: 'PUBLISHED', is_open: true });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'pause', reason: 'Supervisor on leave.' }, actor, gateEnforced: true }))
      .toMatchObject({ ok: true, plan: { set: { jobStatus: 'PAUSED' } } });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'hold', reason: 'Terms under review.' }, actor, gateEnforced: true }))
      .toMatchObject({ ok: true, plan: { set: { jobStatus: 'HELD' }, next: { beforeHold: 'open' } } });
  });

  it('releases a hold on a vacancy that was open back to draft', () => {
    const a = assess({ job_status: 'HELD', is_open: false });
    const state = deskState(a, { beforeHold: 'open', cohorts: 0 });
    expect(state.beforeHold).toBe('open');
    expect(planDeskChange({ assessment: a, state, action: { kind: 'release-hold', reason: 'Terms corrected and reviewed.' }, actor, gateEnforced: false }))
      .toMatchObject({ ok: true, plan: { set: { jobStatus: 'DRAFT' } } });
    expect(planDeskChange({ assessment: a, state, action: { kind: 'close', reason: 'No longer needed here.' }, actor, gateEnforced: false }))
      .toMatchObject({ ok: false });
  });

  it('changes seats only when they are set on the role, never to zero or to the same number', () => {
    const a = assess({ job_status: 'PUBLISHED', is_open: true });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'resize', to: 10, reason: 'Budget approved.', approvedBy: 'Finance' }, actor, gateEnforced: true }))
      .toMatchObject({ ok: true, plan: { set: { openings: 10 } } });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'resize', to: 0, reason: 'Stop it.', approvedBy: 'Finance' }, actor, gateEnforced: false })).toMatchObject({ ok: false });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'resize', to: 8, reason: 'Same again.', approvedBy: 'Finance' }, actor, gateEnforced: false })).toMatchObject({ ok: false });
    const fromReq = { ...a, seats: { total: 8, source: 'requisition' as const } };
    const r = planDeskChange({ assessment: fromReq, state: stateOf(fromReq), action: { kind: 'resize', to: 10, reason: 'Budget approved.', approvedBy: 'Finance' }, actor, gateEnforced: false });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.reason).toMatch(/requisition/);
  });

  it('a resize that reopens a filled vacancy is a change that makes it live, so the gate applies', () => {
    const a = assess({ job_status: 'FILLED', is_open: false, openings: 2 });
    const filled = { ...a, counts: seatCounts(2, [
      { id: 'o1', status: 'signed', expiresOn: null, signedAt: '2026-09-01', withdrawnAt: null, declinedAt: null, joinedAt: '2026-09-15', leftEarlyAt: null },
      { id: 'o2', status: 'signed', expiresOn: null, signedAt: '2026-09-01', withdrawnAt: null, declinedAt: null, joinedAt: '2026-09-15', leftEarlyAt: null },
    ], TODAY) };
    expect(goesLive('filled', 'open')).toBe(true);
    const r = planDeskChange({ assessment: filled, state: stateOf(filled), action: { kind: 'resize', to: 4, reason: 'Two more approved.', approvedBy: 'Finance' }, actor, gateEnforced: true });
    expect(r).toMatchObject({ ok: false });
    const off = planDeskChange({ assessment: filled, state: stateOf(filled), action: { kind: 'resize', to: 4, reason: 'Two more approved.', approvedBy: 'Finance' }, actor, gateEnforced: false });
    expect(off).toMatchObject({ ok: true, plan: { set: { jobStatus: 'PUBLISHED', openings: 4 } } });
  });

  it('refuses an archived role, and anybody not authorised', () => {
    const archived = assess({ job_status: 'ARCHIVED', is_open: false });
    expect(availableIntents(archived.status, true)).toEqual([]);
    expect(planDeskChange({ assessment: archived, state: stateOf(archived), action: { kind: 'reopen', reason: 'Bring it back now.' }, actor, gateEnforced: false })).toMatchObject({ ok: false });
    const a = assess({ job_status: 'PUBLISHED', is_open: true });
    expect(planDeskChange({ assessment: a, state: stateOf(a), action: { kind: 'pause', reason: 'Supervisor on leave.' }, actor: { ...actor, authorised: false }, gateEnforced: false })).toMatchObject({ ok: false });
  });

  it('offers only the release on a held vacancy, and counts cohorts from the history', () => {
    expect(availableIntents('held', false)).toEqual(['release-hold']);
    expect(availableIntents('open', false)).not.toContain('publish');
    const a = assess();
    expect(deskState(a, { beforeHold: 'open', cohorts: 2 })).toMatchObject({ beforeHold: null, cohort: 3 });
  });

  it('names every history line, and shows an unknown kind as stored', () => {
    expect(eventLabel('confirmed:supervision')).toBe('Confirmed: a supervisor is assigned');
    expect(eventLabel('revoked:lawful-basis')).toBe('Withdrew the confirmation: unpaid placement is lawful here');
    expect(eventLabel('release-hold')).toBe('Release the hold');
    expect(eventLabel('something-new')).toBe('something-new');
  });
});

describe('the gate reads recorded confirmations', () => {
  it('a recorded confirmation outranks none and is attributed to the desk', () => {
    const a = assess({}, allFour());
    expect(a.confirmationSource).toEqual({ work: 'recorded', supervision: 'recorded', budget: 'recorded', compliance: 'recorded' });
    expect(a.gate.blockers.some((b) => /supervisor/.test(b))).toBe(false);
  });

  it('an unpaid internship is held by its terms until a lawful basis is recorded', () => {
    const without = assess({}, allFour());
    expect(without.needsLawfulBasis).toBe(true);
    expect(without.gate.blockers.some((b) => /lawful basis/.test(b))).toBe(true);
    const withBasis = assess({}, [...allFour(), conf('lawful-basis')]);
    expect(withBasis.gate.blockers.some((b) => /lawful basis/.test(b))).toBe(false);
  });

  it('ignores another role\'s confirmations', () => {
    const a = assess({}, allFour().map((c) => ({ ...c, roleId: '33333333-3333-4333-8333-333333333333' })));
    expect(a.confirmationSource.work).toBe('none');
  });

  it('the newest confirmation of a kind is the one in force', () => {
    const g = confirmationsForGate([conf('work', { id: 'old', at: '2026-01-01T00:00:00Z' }), conf('work', { id: 'new', at: '2026-12-01T00:00:00Z' })]);
    expect(g.work!.id).toBe('new');
  });

  it('the status before a hold comes from the newest hold event', () => {
    const ev = (kind: string, at: string, from: string): StoredEvent => ({ id: at, roleId: ROLE, kind, reason: null, actorName: null, from, to: 'held', headcountFrom: null, headcountTo: null, at });
    expect(statusBeforeHold([ev('hold', '2026-01-01T00:00:00Z', 'paused'), ev('hold', '2026-06-01T00:00:00Z', 'open'), ev('pause', '2026-07-01T00:00:00Z', 'open')])).toBe('open');
    expect(statusBeforeHold([])).toBeNull();
  });
});

describe('writing a change with its event', () => {
  const change = (over: Record<string, unknown> = {}) => ({
    roleId: ROLE,
    expect: { jobStatus: 'DRAFT', isOpen: false, openings: 8 },
    set: { jobStatus: 'PUBLISHED' },
    event: { roleId: ROLE, kind: 'publish', reason: 'Published', actor: { userId: USER, name: 'A. Recruiter' }, from: 'draft', to: 'open', headcountFrom: 8, headcountTo: 8 },
    ...over,
  });

  it('updates the role and inserts the event in one transaction, guarded by what the page read', async () => {
    const r = await applyVacancyChange(change() as any);
    expect(r).toEqual({ ok: true });
    expect(world.transactions).toBe(1);
    const [upd, ins] = world.queries;
    expect(upd.sql).toMatch(/UPDATE roles SET job_status = \$1, is_open = \$2, updated_at = NOW\(\)/);
    expect(upd.sql).toMatch(/AND is_open = \$\d+/);
    expect(upd.sql).toMatch(/AND job_status IS NOT DISTINCT FROM \$\d+/);
    expect(upd.sql).not.toMatch(/openings/);
    expect(upd.params).toEqual(['PUBLISHED', true, ROLE, false, 'DRAFT']);
    expect(ins.sql).toMatch(/INSERT INTO recruit_vacancy_events/);
    expect(ins.params).toContain('publish');
  });

  it('a stale page changes nothing and writes no event', async () => {
    world.updateRows = [];
    const r = await applyVacancyChange(change() as any);
    expect(r).toMatchObject({ ok: false, stale: true });
    expect(world.queries.some((q) => /INSERT INTO recruit_vacancy_events/.test(q.sql))).toBe(false);
  });

  it('a missing history table refuses the change instead of making it unlogged', async () => {
    world.failInsert = Object.assign(new Error('insert failed'), { cause: { code: '42P01', message: 'relation "recruit_vacancy_events" does not exist' } });
    const r = await applyVacancyChange(change() as any);
    expect(r).toMatchObject({ ok: false, tableMissing: true });
    if (!r.ok) expect(r.error).toMatch(/nothing was changed/);
  });

  it('a seat change guards on the headcount the page read and never writes zero', async () => {
    await applyVacancyChange(change({ set: { openings: 10 } }) as any);
    expect(world.queries[0].sql).toMatch(/SET openings = \$1, updated_at = NOW\(\)/);
    expect(world.queries[0].sql).toMatch(/\(CASE WHEN openings > 0 THEN openings END\) IS NOT DISTINCT FROM \$\d+::int/);
    expect(world.queries[0].sql).not.toMatch(/job_status/);
    world.queries = [];
    await applyVacancyChange(change({ set: { openings: 0 } }) as any);
    expect(world.queries[0].params[0]).toBeNull();
  });

  it('refuses a malformed id, an event for another role, and a change that changes nothing', async () => {
    expect(await applyVacancyChange(change({ roleId: 'r1' }) as any)).toMatchObject({ ok: false });
    expect(await applyVacancyChange(change({ event: { ...change().event, roleId: '33333333-3333-4333-8333-333333333333' } }) as any)).toMatchObject({ ok: false });
    expect(await applyVacancyChange(change({ set: {} }) as any)).toMatchObject({ ok: false });
    expect(world.transactions).toBe(0);
  });
});

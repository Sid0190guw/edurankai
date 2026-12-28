// The AI boundary's guards on the decision registry (src/lib/ai-boundary.ts, Directive XXII slice B2).
//
// The registry's writer is stood in for by a ledger that keeps its rows in memory and asks the REAL
// rules (src/lib/decisions/registry-rule.ts) of every row against the decision's latest one, as
// recordDecisionEvent() does, so a row this module builds that the rules would refuse is refused here
// too. The boundary's own statements (the person, the recommendation, the older table) go to a
// stand-in database that records each one. Nothing connects anywhere.
//
// What is pinned: each of the six is recorded under its category, opened as proposed and settled by
// the same person under one correlation id; what the registry needs is asked for both rows before
// either is written; a departure from the recommendation needs a reason and a review date; the guard
// acts only after the decision is recorded and records whether the change happened; a decision is
// carried out once; the readers show both stores and say when one could not be read; and nothing
// writes ai_human_decisions.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: any[] }[],
  users: null as null | any[],
  recommendation: null as null | any,
  older: [] as any[],
  catalogueFails: false,
  olderTablePresent: true,
  olderReadFails: false,
  switchState: true as boolean | null,
  events: [] as any[],
  failWrite: null as null | ((ev: any, step: number) => string | null),
  auditRecorded: true,
  historyUnreadable: false,
  registryUnreadable: false,
  registryInstalled: true,
  audit: [] as any[],
  clock: 0,
}));

// The columns ensureBoundarySchema() looks for (REQUIRED_TABLES in src/lib/ai-boundary.ts).
const COLUMNS: Record<string, string[]> = vi.hoisted(() => ({
  ai_recommendations: [
    'id', 'decision_kind', 'subject_employee_id', 'subject_application_id', 'subject_user_id',
    'produced_by', 'conclusion', 'reasoning', 'evidence', 'assumptions', 'uncertainty', 'inputs',
    'overridable', 'assertion', 'created_at', 'created_by_user_id',
  ],
  ai_human_decisions: [
    'id', 'decision_kind', 'subject_employee_id', 'subject_application_id', 'subject_user_id',
    'recommendation_id', 'recommendation_seen', 'decision', 'followed_recommendation',
    'override_reason', 'decided_by_user_id', 'decided_at', 'record_ref', 'source_module', 'note',
  ],
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  return {
    db: {
      execute: async (q: any) => {
        const { sql: text, params } = dialect.sqlToQuery(q);
        const flat = text.replace(/\s+/g, ' ').trim();
        world.sent.push({ text: flat, params });
        if (/FROM users WHERE id/.test(flat)) {
          return world.users ?? [{ id: params[0], is_active: true }];
        }
        if (/information_schema\.columns/.test(flat)) {
          if (world.catalogueFails) {
            const e: any = new Error('Failed query');
            e.cause = { message: 'canceling statement due to statement timeout' };
            throw e;
          }
          const out: any[] = [];
          for (const [table, cols] of Object.entries(COLUMNS)) {
            if (table === 'ai_human_decisions' && !world.olderTablePresent) continue;
            for (const c of cols) out.push({ table_name: table, column_name: c });
          }
          return out;
        }
        if (/^SELECT \* FROM ai_recommendations WHERE id/.test(flat)) return world.recommendation ? [world.recommendation] : [];
        if (/^SELECT \* FROM ai_human_decisions/.test(flat)) {
          if (world.olderReadFails) {
            const e: any = new Error('Failed query');
            e.cause = { message: 'could not read block 7 in file base/1/2' };
            throw e;
          }
          if (/WHERE id = /.test(flat)) return world.older.filter((r) => r.id === params[0]);
          return world.older;
        }
        return [];
      },
    },
  };
});

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (a: any) => { world.audit.push(a); return { ok: true }; }),
}));

// The registry's writer and readers, in memory, under the real rules.
vi.mock('@/lib/horizon/governance/ledger', async () => {
  const rules = await vi.importActual<typeof import('@/lib/decisions/registry-rule')>('@/lib/decisions/registry-rule');
  const tailOf = (key: string) => {
    const mine = world.events.filter((e) => e.decisionKey === key);
    return mine.length ? mine[mine.length - 1] : null;
  };
  return {
    recordDecisionEvent: async (input: any) => {
      if (world.switchState === null) return { ok: false, error: 'The decision registry switch could not be read, so nothing was recorded.' };
      if (world.switchState !== true) return { ok: false, error: 'The decision registry is switched off, so nothing was recorded.' };
      const key = input.decisionKey || 'dec_' + String(world.events.length + 1).padStart(4, '0');
      const t = input.decisionKey ? tailOf(key) : null;
      const tail = t ? {
        step: t.step, state: t.state, category: t.category, subjectKind: t.subject.kind, subjectId: t.subject.id,
        organisationId: t.subject.organisationId,
      } : null;
      const check = rules.checkDecisionEvent({ ...input, decisionKey: key }, tail);
      if (!check.ok) return { ok: false, error: check.refusals.join(' ') };
      const ev = check.event;
      const step = tail ? tail.step + 1 : 1;
      const failed = world.failWrite ? world.failWrite(ev, step) : null;
      if (failed) return { ok: false, error: 'The decision was not recorded: ' + failed };
      world.clock += 1;
      const row = {
        id: 'row-' + (world.events.length + 1), decisionKey: key, step, fromState: tail ? tail.state : null, state: ev.state,
        category: ev.category, title: ev.title, description: ev.description,
        subject: { kind: ev.subjectKind, id: ev.subjectId, idScheme: ev.subjectScheme, organisationId: ev.organisationId },
        decidedBy: ev.decidedBy, decidedByName: 'A Person', actedVia: ev.actedVia, authorityRef: ev.authorityRef,
        rationale: ev.rationale, recommendationRef: ev.recommendationRef, agreedWithSystem: ev.agreedWithSystem, impact: ev.impact,
        overrideOf: ev.overrideOf, correlationId: ev.correlationId || 'corr-' + key, recordRef: ev.recordRef,
        workflowInstanceId: ev.workflowInstanceId, evidence: ev.evidence, details: ev.details,
        effectiveAt: ev.effectiveAt, reviewDueAt: ev.reviewDueAt,
        decidedAt: new Date(Date.UTC(2026, 11, 28, 10, 0, world.clock)).toISOString(), chainSeq: world.events.length + 1,
        actor: input.actor,
      };
      world.events.push(row);
      return {
        ok: true,
        data: {
          id: row.id, decisionKey: key, step, chainSeq: row.chainSeq, chainHash: 'h', correlationId: row.correlationId,
          auditRecorded: world.auditRecorded, ...(world.auditRecorded ? {} : { auditError: 'audit_log refused the row' }),
        },
      };
    },
    decisionHistory: async (key: string) => {
      if (world.historyUnreadable) return { readable: false, reason: 'canceling statement due to statement timeout' };
      return { readable: true, events: world.events.filter((e) => e.decisionKey === key) };
    },
    registryDecisionsAbout: async (q: any) => {
      if (world.registryUnreadable) return { readable: false, reason: 'canceling statement due to statement timeout' };
      if (!world.registryInstalled) return { readable: true, installed: false, decisions: [] };
      const states = q.states?.length ? q.states : ['approved', 'conditionally_approved', 'rejected', 'deferred'];
      const keys = Array.from(new Set(world.events.map((e) => e.decisionKey)));
      const out: any[] = [];
      for (const k of keys) {
        const mine = world.events.filter((e) => e.decisionKey === k);
        const settled = [...mine].reverse().find((e) => states.includes(e.state));
        if (!settled || !q.categories.includes(settled.category)) continue;
        if (q.subjectIds !== null && !q.subjectIds.includes(settled.subject.id)) continue;
        if (q.agreedWithSystem === false && settled.agreedWithSystem !== false) continue;
        out.push({ ...settled, currentState: mine[mine.length - 1].state });
      }
      out.sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : -1));
      return { readable: true, installed: true, decisions: out.slice(0, q.limit) };
    },
  };
});

import {
  CONSEQUENTIAL_CATEGORY, CONSEQUENTIAL_DECISIONS, boundarySchemaState, consequentialKindOf, decisionInWords, decisionsFor,
  overrides, recordConsequentialDecision, recordDecisionOutcome, requireHumanDecision, withHumanAuthority,
  type HumanDecisionInput,
} from './ai-boundary';
import { decisionCategory } from '@/lib/decisions/registry-rule';
import * as boundary from './ai-boundary';
import * as ledger from '@/lib/horizon/governance/ledger';

const PERSON = 'aaaaaaaa-0000-4000-8000-000000000001';
const SENDER = 'aaaaaaaa-0000-4000-8000-000000000009';
const EMP = 'bbbbbbbb-0000-4000-8000-000000000002';
const APP = 'cccccccc-0000-4000-8000-000000000003';
const USER = 'dddddddd-0000-4000-8000-000000000004';
const OTHER = 'eeeeeeee-0000-4000-8000-000000000005';
const REC = 'ffffffff-0000-4000-8000-000000000006';
const REASON = 'The panel read the work sample and agreed it meets the bar for the role.';

const decide = (o: Partial<HumanDecisionInput> = {}): HumanDecisionInput => ({
  decisionKind: 'hiring', subject: { applicationId: APP }, decidedByUserId: PERSON,
  decision: 'Offer the role after the panel round.', reason: REASON, actedVia: 'self',
  sourceModule: 'admin/applications/[id]', ...o,
});
const recommendation = (o: any = {}) => ({
  id: REC, decision_kind: 'hiring', subject_employee_id: null, subject_application_id: APP, subject_user_id: null,
  produced_by: 'screening-v1', conclusion: 'Proceed.', reasoning: 'The work sample is strong.', evidence: [],
  assumptions: 'None.', uncertainty: 'Some.', inputs: [], created_at: '2026-12-27T09:00:00.000Z', ...o,
});
const writesOlderTable = () => world.sent.filter((s) => /(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+ai_human_decisions/i.test(s.text));
const pgError = (message: string) => { const e: any = new Error('Failed query: UPDATE applications ...'); e.cause = { message }; return e; };

beforeEach(async () => {
  Object.assign(world, {
    sent: [], users: null, recommendation: null, older: [], catalogueFails: false, olderTablePresent: true,
    olderReadFails: false, switchState: true, events: [], failWrite: null, auditRecorded: true,
    historyUnreadable: false, registryUnreadable: false, registryInstalled: true, audit: [], clock: 0,
  });
  await boundarySchemaState();
  world.sent = [];
});

describe('the six, in the registry', () => {
  it('each is recorded under a category of its own, settled by a person and always reasoned', () => {
    const cats = CONSEQUENTIAL_DECISIONS.map((k) => CONSEQUENTIAL_CATEGORY[k]);
    expect(new Set(cats).size).toBe(6);
    for (const k of CONSEQUENTIAL_DECISIONS) {
      const c = decisionCategory(CONSEQUENTIAL_CATEGORY[k])!;
      expect(c, k).toBeTruthy();
      expect([c.humanOnly, c.consequential, c.aboutPerson], k).toEqual([true, true, true]);
      expect(consequentialKindOf(CONSEQUENTIAL_CATEGORY[k])).toBe(k);
    }
    expect(consequentialKindOf('strategic')).toBe(null);
  });

  it('the older writer is gone: no function here is exported as recordHumanDecision', () => {
    expect('recordHumanDecision' in boundary).toBe(false);
  });
});

describe('recordConsequentialDecision', () => {
  it('opens the decision as proposed and settles it: two rows, one person, one correlation id', async () => {
    const r = await recordConsequentialDecision(decide({ note: 'Second panel agreed.', actorUserId: SENDER, ip: '203.0.113.7' }));
    expect(r.ok).toBe(true);
    expect(world.events.map((e) => [e.decisionKey, e.step, e.state])).toEqual([['dec_0001', 1, 'proposed'], ['dec_0001', 2, 'approved']]);
    const [opened, settled] = world.events;
    expect(r).toMatchObject({ id: 'dec_0001', decisionKey: 'dec_0001', correlationId: settled.correlationId });
    expect(opened.correlationId).toBe(settled.correlationId);
    for (const e of world.events) {
      expect(e).toMatchObject({
        category: 'applicant_selection', title: 'Hiring somebody', description: 'Offer the role after the panel round.', impact: 'high',
        subject: { kind: 'applicant', id: APP, idScheme: 'application', organisationId: 'org_edurankai' },
        decidedBy: PERSON, actedVia: 'self', rationale: REASON, agreedWithSystem: null,
        details: { boundaryKind: 'hiring', sourceModule: 'admin/applications/[id]', note: 'Second panel agreed.' },
        actor: { id: SENDER, ip: '203.0.113.7' },
      });
    }
    expect(writesOlderTable()).toEqual([]);
  });

  it('names one subject, the id the decision is most about, and none of the person\'s other ids', async () => {
    const both = { applicationId: APP, employeeId: EMP, userId: USER };
    await recordConsequentialDecision(decide({ subject: both }));
    await recordConsequentialDecision(decide({ decisionKind: 'promotion', subject: both, effectiveAt: '2027-04-01' }));
    await recordConsequentialDecision(decide({ decisionKind: 'rejection', subject: { userId: USER } }));
    const settled = world.events.filter((e) => e.step === 2);
    expect(settled.map((e) => [e.category, e.subject.kind, e.subject.id, e.subject.idScheme])).toEqual([
      ['applicant_selection', 'applicant', APP, 'application'],
      ['promotion', 'employee', EMP, 'hr_employee'],
      ['applicant_rejection', 'user', USER, 'user'],
    ]);
    const text = JSON.stringify(world.events.map((e) => [e.details, e.evidence]));
    for (const id of [EMP, USER]) expect(text).not.toContain(id);
  });

  it('a recommendation shown is cited by id on both rows, and the agreement is on the settling row only', async () => {
    world.recommendation = recommendation();
    const r = await recordConsequentialDecision(decide({ recommendationId: REC.toUpperCase(), followedRecommendation: true }));
    expect(r.ok).toBe(true);
    expect(world.events.map((e) => [e.recommendationRef, e.agreedWithSystem])).toEqual([
      ['ai_recommendations:' + REC, null], ['ai_recommendations:' + REC, true],
    ]);
  });

  it('departing from it needs a reason and a review date, and is recorded as an override', async () => {
    world.recommendation = recommendation();
    const depart = { recommendationId: REC, followedRecommendation: false };
    let r = await recordConsequentialDecision(decide({ ...depart, reason: null }));
    expect(r.error).toMatch(/Deciding differently from the recommendation is entirely allowed/);
    r = await recordConsequentialDecision(decide({ ...depart }));
    expect(r.error).toMatch(/give the date it is reviewed/);
    expect(world.events).toEqual([]);
    // The older field is still taken as the reason.
    r = await recordConsequentialDecision(decide({ ...depart, reason: null, overrideReason: REASON, reviewDueAt: '2027-03-01' }));
    expect(r.ok).toBe(true);
    expect(world.events[1]).toMatchObject({ agreedWithSystem: false, rationale: REASON, reviewDueAt: '2027-03-01T00:00:00.000Z' });
  });

  it('a recommendation about another decision or another person, one it cannot read, or an id that is not one, is refused', async () => {
    world.recommendation = recommendation({ decision_kind: 'promotion' });
    expect((await recordConsequentialDecision(decide({ recommendationId: REC, followedRecommendation: true }))).error).toMatch(/is about Promoting somebody, not Hiring somebody/);
    world.recommendation = recommendation({ subject_application_id: OTHER });
    expect((await recordConsequentialDecision(decide({ recommendationId: REC, followedRecommendation: true }))).error).toMatch(/different person/);
    world.recommendation = null;
    expect((await recordConsequentialDecision(decide({ recommendationId: REC, followedRecommendation: true }))).error).toMatch(/could not be read/);
    world.recommendation = recommendation();
    expect((await recordConsequentialDecision(decide({ recommendationId: REC }))).error).toMatch(/Say whether you went with/);
    expect((await recordConsequentialDecision(decide({ recommendationId: 'rec-12' }))).error).toMatch(/not the id of a stored recommendation/);
    expect(world.events).toEqual([]);
  });

  it('what the registry needs is asked for both rows before either is written', async () => {
    const cases: [Partial<HumanDecisionInput>, RegExp][] = [
      [{ decisionKind: 'promotion', subject: { employeeId: EMP } }, /Promotion, once approved, needs the date it takes effect/],
      [{ decisionKind: 'compensation', subject: { employeeId: EMP } }, /once approved, needs the date it takes effect/],
      [{ decisionKind: 'termination', subject: { employeeId: EMP } }, /once approved, needs the date it takes effect/],
      [{ decisionKind: 'discipline', subject: { employeeId: EMP } }, /once approved, needs the record it concerns/],
      [{ reason: '' }, /Record why/],
      [{ reason: 'ok fine' }, /Record why/],
      [{ actedVia: 'capability' }, /permission named/],
      [{ actedVia: 'routed' }, /workflow instance/],
      [{ recordRef: 'not a pointer' }, /kind:id/],
      [{ reason: REASON + ' ' + 'x'.repeat(8000) }, /The reason is longer than/],
    ];
    for (const [o, msg] of cases) {
      const r = await recordConsequentialDecision(decide(o));
      expect(r.ok, JSON.stringify(o).slice(0, 80)).toBe(false);
      expect(r.error, JSON.stringify(o).slice(0, 80)).toMatch(msg);
      expect(r.error).toMatch(/Nothing was recorded\.$/);
    }
    expect(world.events).toEqual([]);
    // With what they need, the same decisions are recorded.
    expect((await recordConsequentialDecision(decide({ decisionKind: 'promotion', subject: { employeeId: EMP }, effectiveAt: '2027-04-01' }))).ok).toBe(true);
    expect((await recordConsequentialDecision(decide({ decisionKind: 'discipline', subject: { employeeId: EMP }, recordRef: 'hr_disciplinary:9' }))).ok).toBe(true);
    expect((await recordConsequentialDecision(decide({ actedVia: 'capability', authorityRef: 'permission:applications.decide' }))).ok).toBe(true);
  });

  it('its own refusals record nothing', async () => {
    const cases: [any, RegExp][] = [
      [{ decisionKind: 'vibes' }, /not one of the six/],
      [{ subject: {} }, /has to be about somebody/],
      [{ subject: { employeeId: 'e-1' } }, /has to be about somebody/],
      [{ decision: '   ' }, /Write down what was decided/],
      [{ decision: 'x'.repeat(4001) }, /What was decided is longer than the 4000 characters/],
      [{ note: 'n'.repeat(4001) }, /The note is longer than the 4000 characters/],
      [{ sourceModule: '' }, /has to name itself/],
      [{ sourceModule: 'm'.repeat(121) }, /longer than 120 characters/],
      [{ outcome: 'maybe' }, /not how a decision is settled here/],
      [{ actedVia: 'automation' }, /under which authority/],
      [{ actedVia: undefined }, /under which authority/],
      [{ decidedByUserId: 'cron' }, /needs a person/],
    ];
    for (const [o, msg] of cases) {
      const r = await recordConsequentialDecision(decide(o));
      expect(r.ok, JSON.stringify(o).slice(0, 60)).toBe(false);
      expect(r.error, JSON.stringify(o).slice(0, 60)).toMatch(msg);
    }
    expect(world.events).toEqual([]);
  });

  it('a record pointer that names the person themselves is refused: the subject names them, and only it is anonymised', async () => {
    const both = { applicationId: APP, userId: USER };
    for (const ref of ['applications:' + APP, 'users:' + USER.toUpperCase(), 'users: ' + USER]) {
      const r = await recordConsequentialDecision(decide({ subject: both, recordRef: ref }));
      expect(r.error, ref).toMatch(/^The record named is the person this decision is about/);
    }
    const out = await recordDecisionOutcome('dec_0001', decide({ subject: both, recordRef: 'applications:' + APP }));
    expect(out.error).toMatch(/^The record named is the person this decision is about/);
    expect(world.events).toEqual([]);
    // A record about the decision, or one about somebody else, is a pointer like any other.
    expect((await recordConsequentialDecision(decide({ subject: both, recordRef: 'offers:' + OTHER }))).ok).toBe(true);
    expect(world.events[1].recordRef).toBe('offers:' + OTHER);
  });

  it('a person not on the system, or whose account is closed, decides nothing', async () => {
    world.users = [];
    expect((await recordConsequentialDecision(decide())).error).toMatch(/no account on this system/);
    world.users = [{ id: PERSON, is_active: false }];
    expect((await recordConsequentialDecision(decide())).error).toMatch(/account is closed/);
    expect(world.events).toEqual([]);
  });

  it('a decision already open is settled with one row, checked against where it stands', async () => {
    // Opened elsewhere (a request routed to this person), as proposed.
    const opened = await ledger.recordDecisionEvent({
      category: 'applicant_selection', state: 'proposed', title: 'Hiring somebody',
      subject: { kind: 'applicant', id: APP, idScheme: 'application' }, decidedBy: SENDER, actedVia: 'self',
      rationale: 'The hiring lead asked for this candidate to be decided on this week.', actor: { id: SENDER, ip: null },
    });
    if (!opened.ok || !opened.data) throw new Error(opened.ok ? 'no row' : opened.error);
    const key = opened.data.decisionKey;
    const r = await recordConsequentialDecision(decide({ decisionKey: key }));
    expect(r).toMatchObject({ ok: true, id: key, decisionKey: key });
    expect(world.events.map((e) => [e.decisionKey, e.step, e.state])).toEqual([[key, 1, 'proposed'], [key, 2, 'approved']]);
    // Settled once. The same again, or a row about someone else, is refused by the registry's rules.
    expect((await recordConsequentialDecision(decide({ decisionKey: key }))).error).toBe('The decision is already approved.');
    expect((await recordConsequentialDecision(decide({ decisionKey: key, subject: { applicationId: OTHER } }))).error)
      .toMatch(/about a different subject/);
    // A deferred decision goes back to its proposer before anyone approves it.
    const later = await recordConsequentialDecision(decide({ outcome: 'deferred' }));
    expect(later.ok).toBe(true);
    expect((await recordConsequentialDecision(decide({ decisionKey: later.id }))).error).toMatch(/^Deferred does not move to approved\./);
    expect(world.events).toHaveLength(4);
  });

  it('while the registry is switched off, or its switch cannot be read, nothing is recorded', async () => {
    world.switchState = false;
    expect((await recordConsequentialDecision(decide())).error).toBe('The decision registry is switched off, so nothing was recorded.');
    world.switchState = null;
    expect((await recordConsequentialDecision(decide())).error).toMatch(/switch could not be read/);
    expect(world.events).toEqual([]);
  });

  it('when the settling row fails after the proposal, it says the decision stands as a proposal', async () => {
    world.failWrite = (_ev, step) => (step === 2 ? 'connection reset by peer' : null);
    const r = await recordConsequentialDecision(decide());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/opened in the registry as dec_0001 \(proposed\).*stands as a proposal.*connection reset by peer/);
    expect(world.events.map((e) => e.state)).toEqual(['proposed']);
  });

  it('an action-log row that was not written is reported beside a recorded decision', async () => {
    world.auditRecorded = false;
    const r = await recordConsequentialDecision(decide());
    expect(r.ok).toBe(true);
    expect(r.auditErrors).toEqual(['audit_log refused the row', 'audit_log refused the row']);
  });
});

describe('withHumanAuthority', () => {
  it('records the decision, then acts, then records that the change was made', async () => {
    const seen: string[] = [];
    const g = await withHumanAuthority(decide(), async (id) => { seen.push(id); seen.push(String(world.events.length)); return 'stage moved'; });
    expect(g).toEqual({ ok: true, decisionId: 'dec_0001', result: 'stage moved' });
    expect(seen).toEqual(['dec_0001', '2']);
    expect(world.events.map((e) => e.state)).toEqual(['proposed', 'approved', 'implemented']);
    expect(new Set(world.events.map((e) => e.correlationId)).size).toBe(1);
    expect(world.events[2].rationale).toBe('The change this decision called for was made, through admin/applications/[id].');
    expect(writesOlderTable()).toEqual([]);
  });

  it('a change that fails is recorded as failed, with the database\'s own reason', async () => {
    const g = await withHumanAuthority(decide(), async () => { throw pgError('new row violates check constraint "stage_ok"'); });
    expect(g.ok).toBe(false);
    expect(g.decisionId).toBe('dec_0001');
    expect(g.error).toBe('The decision is on record, but the change it was meant to make did not happen: new row violates check constraint "stage_ok"');
    expect(world.events.map((e) => e.state)).toEqual(['proposed', 'approved', 'implementation_failed']);
    expect(world.events[2].rationale).toBe('The change this decision called for did not happen: new row violates check constraint "stage_ok"');
    expect(world.audit).toEqual([]);
  });

  it('the failure is kept as one bounded sentence the registry can store: no NUL, no line breaks, at most 2000 characters', async () => {
    const NUL = String.fromCharCode(0);
    const long = 'line one' + String.fromCharCode(10, 10) + 'line' + NUL + 'two ' + 'z'.repeat(3000);
    const g = await withHumanAuthority(decide(), async () => { throw pgError(long); });
    expect(g.decisionId).toBe('dec_0001');
    const said = ('line one line two ' + 'z'.repeat(3000)).slice(0, 2000);
    expect(world.events[2]).toMatchObject({ state: 'implementation_failed', rationale: 'The change this decision called for did not happen: ' + said });
    expect(world.audit).toEqual([]);
    // Nothing left once cleaned is still a recorded failure, with that said.
    const other = await recordConsequentialDecision(decide());
    expect((await recordDecisionOutcome(other.id!, decide(), { failure: NUL + ' ' })).ok).toBe(true);
    expect(world.events[world.events.length - 1].rationale).toBe('The change this decision called for did not happen: no reason was given');
  });

  it('a failure the registry cannot record either goes to the action log, and both are said', async () => {
    world.failWrite = (ev) => (ev.state === 'implementation_failed' ? 'connection reset by peer' : null);
    const g = await withHumanAuthority(decide(), async () => { throw pgError('deadlock detected'); });
    expect(g.error).toMatch(/did not happen: deadlock detected The registry could not record that either: .*connection reset by peer/);
    expect(world.audit).toHaveLength(1);
    expect(world.audit[0]).toMatchObject({
      userId: PERSON, action: 'ai.human_decision.action_failed', entity: 'hgov_decision_log', entityId: 'dec_0001',
      diff: { decisionKind: 'hiring', reason: 'deadlock detected' },
    });
  });

  it('a change made but not recorded as made still stands, with a warning', async () => {
    world.failWrite = (ev) => (ev.state === 'implemented' ? 'connection reset by peer' : null);
    const g = await withHumanAuthority(decide(), async () => 'done');
    expect(g).toMatchObject({ ok: true, decisionId: 'dec_0001', result: 'done' });
    expect(g.warning).toMatch(/The change was made, but the registry did not record that it was: .*connection reset by peer/);
  });

  it('a decision that says no, or not yet, carries nothing out and is not recorded here', async () => {
    for (const outcome of ['rejected', 'deferred'] as const) {
      const act = vi.fn(async () => 'x');
      const g = await withHumanAuthority(decide({ outcome }), act);
      expect(g.ok).toBe(false);
      expect(g.error).toMatch(/carries no change out/);
      expect(act).not.toHaveBeenCalled();
    }
    expect(world.events).toEqual([]);
  });

  it('nothing recorded, nothing done', async () => {
    world.switchState = false;
    const act = vi.fn(async () => 'x');
    const g = await withHumanAuthority(decide(), act);
    expect(g).toEqual({ ok: false, decisionId: null, error: 'The decision registry is switched off, so nothing was recorded.' });
    expect(act).not.toHaveBeenCalled();
  });
});

describe('requireHumanDecision', () => {
  it('a registry decision that stands is confirmed, with how it was settled and where it stands', async () => {
    const r = await recordConsequentialDecision(decide());
    const c = await requireHumanDecision(r.id!, { decisionKind: 'hiring', subject: { applicationId: APP } });
    expect(c.ok).toBe(true);
    expect(c.decision).toMatchObject({
      id: 'dec_0001', decisionKind: 'hiring', store: 'decision_registry', outcome: 'approved', state: 'approved',
      subject: { applicationId: APP, employeeId: null, userId: null }, reason: REASON, decidedByName: 'A Person',
    });
  });

  it('refuses one already carried out, one that said no or not yet, another kind, another person, and an unknown key', async () => {
    const expectHiring = { decisionKind: 'hiring' as const, subject: { applicationId: APP } };
    const g = await withHumanAuthority(decide(), async () => 'done');
    expect((await requireHumanDecision(g.decisionId!, expectHiring)).error).toMatch(/already been carried out/);
    const no = await recordConsequentialDecision(decide({ outcome: 'rejected' }));
    expect((await requireHumanDecision(no.id!, expectHiring)).error).toMatch(/That decision is rejected, so there is nothing to carry out/);
    const yes = await recordConsequentialDecision(decide());
    expect((await requireHumanDecision(yes.id!, { decisionKind: 'rejection', subject: { applicationId: APP } })).error).toMatch(/was about Hiring somebody, not this/);
    expect((await requireHumanDecision(yes.id!, { decisionKind: 'hiring', subject: { applicationId: OTHER } })).error).toMatch(/different person/);
    expect((await requireHumanDecision('dec_nope', expectHiring)).error).toMatch(/not on record/);
    expect((await requireHumanDecision('', expectHiring)).error).toMatch(/No human decision was cited/);
  });

  it('a failed attempt still stands to be carried out; a decision not yet taken does not', async () => {
    const expectHiring = { decisionKind: 'hiring' as const, subject: { applicationId: APP } };
    const g = await withHumanAuthority(decide(), async () => { throw pgError('lock timeout'); });
    expect((await requireHumanDecision(g.decisionId!, expectHiring)).ok).toBe(true);
    // Carried out on the second screen, then recorded: it no longer stands.
    expect((await recordDecisionOutcome(g.decisionId!, decide())).ok).toBe(true);
    expect((await requireHumanDecision(g.decisionId!, expectHiring)).error).toMatch(/already been carried out/);
    world.failWrite = (_ev, step) => (step === 2 ? 'connection reset by peer' : null);
    const half = await recordConsequentialDecision(decide());
    expect(half.ok).toBe(false);
    world.failWrite = null;
    const key = world.events[world.events.length - 1].decisionKey;
    expect((await requireHumanDecision(key, expectHiring)).error).toMatch(/That decision is proposed, so there is nothing to carry out/);
  });

  it('an unreadable registry is said, not taken as no decision', async () => {
    world.historyUnreadable = true;
    expect((await requireHumanDecision('dec_0001', { decisionKind: 'hiring', subject: { applicationId: APP } })).error)
      .toBe('The decision could not be read, so nothing was changed: canceling statement due to statement timeout');
  });

  it('the id of an older ai_human_decisions row is read as before', async () => {
    world.older = [{
      id: REC, decision_kind: 'hiring', subject_application_id: APP, decided_by_user_id: PERSON, decision: 'Hire.',
      recommendation_seen: false, followed_recommendation: null, source_module: 'old', decided_at: '2026-01-01T00:00:00Z',
    }];
    const c = await requireHumanDecision(REC, { decisionKind: 'hiring', subject: { applicationId: APP } });
    expect(c.ok).toBe(true);
    expect(c.decision).toMatchObject({ id: REC, store: 'ai_human_decisions', outcome: null, state: null });
  });
});

describe('the readers', () => {
  const older = (o: any = {}) => ({
    id: OTHER, decision_kind: 'promotion', subject_employee_id: EMP, decided_by_user_id: PERSON, decision: 'Promote.',
    recommendation_id: REC, recommendation_seen: true, followed_recommendation: false, override_reason: 'The panel disagreed with it.',
    source_module: 'old-desk', decided_at: '2026-12-28T09:00:00Z', ...o,
  });

  it('decisionsFor reads both stores, newest first, and finds a registry decision by the one subject it names', async () => {
    world.recommendation = recommendation({ decision_kind: 'promotion', subject_application_id: null, subject_employee_id: EMP });
    await recordConsequentialDecision(decide({
      decisionKind: 'promotion', subject: { employeeId: EMP }, effectiveAt: '2027-04-01', recommendationId: REC,
      followedRecommendation: false, reviewDueAt: '2027-03-01',
    }));
    await recordConsequentialDecision(decide());   // about the application, not the employee
    world.older = [older()];
    const list = await decisionsFor({ employeeId: EMP });
    expect(list.map((d) => [d.store, d.decisionKind, d.id])).toEqual([
      ['decision_registry', 'promotion', 'dec_0001'], ['ai_human_decisions', 'promotion', OTHER],
    ]);
    expect(list[0]).toMatchObject({
      subject: { employeeId: EMP, applicationId: null, userId: null }, recommendationId: REC, recommendationSeen: true,
      followedRecommendation: false, overrideReason: REASON, reason: REASON, outcome: 'approved', state: 'approved',
      sourceModule: 'admin/applications/[id]', decidedByName: 'A Person', decision: 'Offer the role after the panel round.',
    });
    expect(list[1]).toMatchObject({ reason: null, outcome: null, state: null, decidedByName: null, overrideReason: 'The panel disagreed with it.' });
    // The older read asks for this person by each id it has, and nothing else.
    const read = world.sent.find((s) => /^SELECT \* FROM ai_human_decisions WHERE/.test(s.text))!;
    expect(read.params).toEqual([EMP, EMP, null, null, null, null, 50]);
    expect(writesOlderTable()).toEqual([]);
  });

  it('decisionsFor throws when either store cannot be read, and a store that is not there holds none', async () => {
    await recordConsequentialDecision(decide());
    world.registryUnreadable = true;
    await expect(decisionsFor({ applicationId: APP })).rejects.toThrow(/The decision registry could not be read: canceling statement/);
    world.registryUnreadable = false;
    world.olderReadFails = true;
    await expect(decisionsFor({ applicationId: APP })).rejects.toThrow(/recorded before the registry could not be read: could not read block/);
    world.olderReadFails = false;
    world.catalogueFails = true;
    await boundarySchemaState();
    await expect(decisionsFor({ applicationId: APP })).rejects.toThrow(/recorded before the registry could not be read: The database could not be asked/);
    world.catalogueFails = false;
    world.olderTablePresent = false;
    await boundarySchemaState();
    expect((await decisionsFor({ applicationId: APP })).map((d) => d.store)).toEqual(['decision_registry']);
    world.olderTablePresent = true;
    await boundarySchemaState();
    world.registryInstalled = false;
    world.older = [older({ decision_kind: 'hiring', subject_employee_id: null, subject_application_id: APP })];
    expect((await decisionsFor({ applicationId: APP })).map((d) => d.store)).toEqual(['ai_human_decisions']);
    expect(await decisionsFor({})).toEqual([]);
  });

  it('overrides lists every departure from the machine, in both stores', async () => {
    world.recommendation = recommendation();
    await recordConsequentialDecision(decide({ recommendationId: REC, followedRecommendation: true }));
    await recordConsequentialDecision(decide({ recommendationId: REC, followedRecommendation: false, reviewDueAt: '2027-03-01' }));
    world.older = [older()];
    const list = await overrides();
    expect(list.map((d) => [d.store, d.followedRecommendation])).toEqual([['decision_registry', false], ['ai_human_decisions', false]]);
    const read = world.sent.find((s) => /^SELECT \* FROM ai_human_decisions WHERE/.test(s.text))!;
    expect(read.text).toMatch(/WHERE followed_recommendation = FALSE/);
  });
});

describe('decisionInWords', () => {
  it('says how a registry decision was settled when it was not a plain yes, and where it stands when that moved on', () => {
    const d = { store: 'decision_registry', decision: 'Promote to lead.', outcome: 'approved', state: 'approved' } as any;
    expect(decisionInWords(d)).toBe('Promote to lead.');
    expect(decisionInWords({ ...d, state: 'implemented' })).toBe('Promote to lead. (now implemented)');
    expect(decisionInWords({ ...d, outcome: 'rejected', state: 'rejected' })).toBe('Rejected: Promote to lead.');
    expect(decisionInWords({ ...d, outcome: 'deferred', state: 'proposed' })).toBe('Deferred: Promote to lead. (now proposed)');
    expect(decisionInWords({ ...d, outcome: 'conditionally_approved', state: 'implementation_failed' }))
      .toBe('Conditionally approved: Promote to lead. (now implementation failed)');
  });

  it('an older row keeps its own words', () => {
    expect(decisionInWords({ store: 'ai_human_decisions', decision: 'Hire.', outcome: null, state: null } as any)).toBe('Hire.');
  });
});

describe('nothing writes ai_human_decisions any more', () => {
  it('no file under src writes it', () => {
    const root = join(__dirname, '..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!/\.(ts|astro|js|mjs)$/.test(name) || /\.test\.ts$/.test(name)) continue;
        const text = readFileSync(p, 'utf8');
        if (/(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(\s+TABLE)?|COPY)\s+ai_human_decisions\b/i.test(text)) offenders.push(p);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it('a decision recorded, carried out, confirmed and read back sends no statement that writes it', async () => {
    world.recommendation = recommendation();
    const g = await withHumanAuthority(decide({ recommendationId: REC, followedRecommendation: false, reviewDueAt: '2027-03-01' }), async () => 'ok');
    expect(g.ok).toBe(true);
    await requireHumanDecision(g.decisionId!, { decisionKind: 'hiring', subject: { applicationId: APP } });
    await decisionsFor({ applicationId: APP });
    await overrides();
    expect(world.sent.length).toBeGreaterThan(0);
    expect(writesOlderTable()).toEqual([]);
  });
});

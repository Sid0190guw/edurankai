// The decision registry's writer and readers (src/lib/horizon/governance/ledger.ts, slice B1), against
// a stand-in for the database that records every statement and its parameters. Nothing connects
// anywhere. What is pinned: nothing is sent while the switch is off or unreadable; a refusal sends no
// INSERT; the row is hashed over exactly what is inserted; a lost race is tried again from the read;
// the audit row carries the decision's correlation id and its failure is reported; the older readers
// tell registry rows apart; retention's anonymisation runs inside a transaction that set the flag.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: any[]; tx: boolean }[],
  respond: null as null | ((text: string, params: any[]) => any),
  switchState: true as boolean | null,
  audit: [] as any[],
  auditResult: { ok: true } as any,
  auditThrows: false,
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const run = (tx: boolean) => async (q: any) => {
    const { sql: text, params } = dialect.sqlToQuery(q);
    const flat = text.replace(/\s+/g, ' ').trim();
    world.sent.push({ text: flat, params, tx });
    const out = world.respond ? world.respond(flat, params) : [];
    return out instanceof Error ? Promise.reject(out) : out;
  };
  return {
    db: {
      execute: run(false),
      transaction: async (fn: any) => fn({ execute: run(true) }),
    },
  };
});
vi.mock('@/lib/ensure-once', () => ({ ensureBatch: vi.fn(async () => {}), ensureOnce: vi.fn(async () => {}) }));
vi.mock('@/lib/feature-flags', () => ({ featureSwitchState: vi.fn(async () => world.switchState) }));
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (a: any) => {
    world.audit.push(a);
    if (world.auditThrows) throw new Error('audit_log refused the row');
    return world.auditResult;
  }),
}));
vi.mock('@/lib/logger', () => ({ logEvent: vi.fn(), trackError: vi.fn() }));

import {
  VERIFY_CEILING, VERIFY_PAGE, agreementRate, auditAnswer, decisionHistory, decisionsFor, recordDecisionEvent,
  registryDecisionsAbout, verifyDecisionRegistry,
} from './ledger';
import { applyRetention } from './retention';
import { GENESIS_HASH, chainHash, decisionContentHash, type DecisionRowContent } from '@/lib/decisions/registry-rule';

const PERSON = 'aaaaaaaa-0000-4000-8000-000000000001';
const ACTOR = { id: PERSON, ip: '203.0.113.9' };
const REASON = 'The panel read the work sample and agreed it meets the bar.';
const input = (o: any = {}) => ({
  category: 'strategic', state: 'proposed', title: 'Open an office in Pune',
  subject: { kind: 'organisation', id: 'org_edurankai' }, decidedBy: PERSON, actedVia: 'self',
  rationale: REASON, actor: ACTOR, ...o,
});

const dupErr = (index: string) => {
  const e: any = new Error('insert failed');
  e.cause = { code: '23505', message: 'duplicate key value violates unique constraint "' + index + '"' };
  return e;
};
const pgErr = (code: string, message: string) => {
  const e: any = new Error('Failed query: SELECT ...');
  e.cause = { code, message };
  return e;
};

type Script = { users?: any[]; tails?: any[][]; inserts?: (any[] | Error)[] };
function script(s: Script) {
  const tails = [...(s.tails || [])];
  const inserts = [...(s.inserts || [])];
  world.respond = (text) => {
    if (/FROM users WHERE id/.test(text)) return s.users ?? [{ id: PERSON, name: 'A Person', is_active: true }];
    if (/^SELECT step, state, category/.test(text)) return tails.length ? tails.shift() : [];
    if (/^WITH tail AS .* INSERT INTO hgov_decision_log/.test(text)) {
      const next = inserts.length ? inserts.shift() : [{ id: 'x', chain_seq: 1, chain_hash: 'h' }];
      return next;
    }
    return [];
  };
}

const inserts = () => world.sent.filter((s) => /INSERT INTO hgov_decision_log/.test(s.text));
const INSERT_COLUMNS = [
  'id', 'organisationId', 'decisionKey', 'step', 'fromState', 'state', 'decision', 'category', 'title', 'description',
  'subjectKind', 'subjectId', 'subjectScheme', 'decidedBy', 'decidedByName', 'actedVia', 'authorityRef', 'rationale',
  'recommendationRef',
];

/** Rebuild the hashed content from an INSERT's parameters, in the order the statement binds them. */
function contentFromInsert(params: any[], o: { resultId?: boolean; agreed?: boolean; effective?: boolean; review?: boolean } = {}): DecisionRowContent {
  let i = 0;
  const take = () => params[i++];
  const c: any = {};
  for (const k of INSERT_COLUMNS) c[k] = take();
  c.resultId = o.resultId ? take() : null;
  c.agreedWithSystem = o.agreed !== undefined ? take() : null;
  c.overrideOf = take(); c.engineVersion = take(); c.policyVersion = take(); c.impact = take();
  c.actionTaken = null;
  c.correlationId = take(); c.recordRef = take(); c.workflowInstanceId = take(); c.previousStateRef = take();
  c.proposedStateRef = take(); c.finalStateRef = take(); c.evidenceRefs = JSON.parse(take()); c.details = JSON.parse(take());
  c.effectiveAt = o.effective ? take() : null; c.reviewDueAt = o.review ? take() : null;
  c.decidedAt = take(); c.ipAddress = take();
  c.contentHash = take();
  return c;
}

beforeEach(() => {
  world.sent = [];
  world.respond = null;
  world.switchState = true;
  world.audit = [];
  world.auditResult = { ok: true };
  world.auditThrows = false;
});

describe('recordDecisionEvent: nothing is sent unless the switch is a plain yes', () => {
  it('switched off: refused, and not one statement reaches the database', async () => {
    world.switchState = false;
    const r = await recordDecisionEvent(input());
    expect(r).toEqual({ ok: false, error: 'The decision registry is switched off, so nothing was recorded.' });
    expect(world.sent).toEqual([]);
  });

  it('a switch that cannot be read is not a yes', async () => {
    world.switchState = null;
    const r = await recordDecisionEvent(input());
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/could not be read/);
    expect(world.sent).toEqual([]);
  });
});

describe('recordDecisionEvent: refusals change nothing', () => {
  it('a sensitive attribute in the details is refused before any statement', async () => {
    const r = await recordDecisionEvent(input({ details: { health_note: 'x' } }));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/health/);
    expect(world.sent).toEqual([]);
  });

  it('a malformed new decision costs no round trip', async () => {
    const r = await recordDecisionEvent(input({ state: 'approved', rationale: 'ok' }));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/starts as proposed/);
    expect((r as any).error).toMatch(/Record why/);
    expect(world.sent).toEqual([]);
  });

  it('a person who is not on the system, or whose account is closed, decides nothing', async () => {
    script({ users: [] });
    expect((await recordDecisionEvent(input())).ok).toBe(false);
    expect(inserts()).toEqual([]);
    world.sent = [];
    script({ users: [{ id: PERSON, name: 'A Person', is_active: false }] });
    const r = await recordDecisionEvent(input());
    expect((r as any).error).toMatch(/deactivated/);
    expect(inserts()).toEqual([]);
  });

  it('a move the decision cannot make from where it stands is refused, and nothing is inserted', async () => {
    script({ tails: [[{ step: 2, state: 'closed', category: 'strategic', subject_kind: 'organisation', subject_id: 'org_edurankai', organisation_id: 'org_edurankai' }]] });
    const r = await recordDecisionEvent(input({ decisionKey: 'dec_known', state: 'approved' }));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/Closed does not move to approved/);
    expect(inserts()).toEqual([]);
  });
});

describe('recordDecisionEvent: the row', () => {
  it('opens a decision at step 1, hashed over exactly what it inserts, linked to the chain tail inside the insert', async () => {
    script({ inserts: [[{ id: 'row-1', chain_seq: 7, chain_hash: 'abc' }]] });
    const r = await recordDecisionEvent(input({ details: { department: 'Research' } }));
    expect(r.ok).toBe(true);
    const ins = inserts();
    expect(ins).toHaveLength(1);
    const text = ins[0].text;
    expect(text).toMatch(/^WITH tail AS \( SELECT chain_seq, chain_hash FROM hgov_decision_log WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1 \)/);
    expect(text).toContain("encode(sha256(convert_to(COALESCE((SELECT chain_hash FROM tail),");
    expect(text).toContain('COALESCE((SELECT chain_seq FROM tail), 0) + 1');
    const c = contentFromInsert(ins[0].params);
    expect(c.step).toBe(1);
    expect(c.fromState).toBeNull();
    expect(c.decision).toBe('proposed');
    expect(c.decisionKey).toMatch(/^dec_/);
    expect(c.decidedByName).toBe('A Person');
    expect(c.ipAddress).toBe('203.0.113.9');
    expect((c as any).contentHash).toBe(decisionContentHash(c));
    // The genesis is the predecessor when the chain is empty.
    expect(ins[0].params).toContain(GENESIS_HASH);
    const data = (r as any).data;
    expect(data).toMatchObject({ id: 'row-1', step: 1, chainSeq: 7, chainHash: 'abc', auditRecorded: true });
    expect(data.correlationId).toBe(c.correlationId);
  });

  it('the action log row carries the same correlation id, and its failure is reported beside the result', async () => {
    script({});
    world.auditResult = { ok: false, error: 'audit_log is not there' };
    const r = await recordDecisionEvent(input({ correlationId: 'corr-123' }));
    expect(r.ok).toBe(true);
    expect(world.audit[0]).toMatchObject({ userId: PERSON, action: 'decision.proposed', entity: 'hgov_decision_log' });
    expect(world.audit[0].diff.correlationId).toBe('corr-123');
    expect((r as any).data).toMatchObject({ auditRecorded: false, auditError: 'audit_log is not there', correlationId: 'corr-123' });
  });

  it('the action log row names whoever sent the request, with the decider beside it', async () => {
    script({});
    const OTHER = 'dddddddd-0000-4000-8000-000000000004';
    const r = await recordDecisionEvent(input({ actor: { id: OTHER, ip: '203.0.113.10' } }));
    expect(r.ok).toBe(true);
    expect(world.audit[0].userId).toBe(OTHER);
    expect(world.audit[0].diff.decidedBy).toBe(PERSON);
    expect(contentFromInsert(inserts()[0].params).decidedBy).toBe(PERSON);
  });

  it('an action log that throws is reported beside a decision that was recorded, not as a failure', async () => {
    script({ inserts: [[{ id: 'kept', chain_seq: 4, chain_hash: 'h4' }]] });
    world.auditThrows = true;
    const r = await recordDecisionEvent(input());
    expect(r.ok).toBe(true);
    expect((r as any).data).toMatchObject({ id: 'kept', auditRecorded: false, auditError: 'audit_log refused the row' });
    expect(inserts()).toHaveLength(1);
  });

  it('an exception is written on the row, inside what is hashed', async () => {
    script({});
    const r = await recordDecisionEvent(input({ category: 'product', exception: true, details: { team: 'Platform' } }));
    expect(r.ok).toBe(true);
    const c = contentFromInsert(inserts()[0].params);
    expect(c.details).toEqual({ team: 'Platform', exception: true });
    expect((c as any).contentHash).toBe(decisionContentHash(c));
  });

  it('moves a decision on from its latest row: the next step, from that state', async () => {
    script({ tails: [[{ step: 1, state: 'proposed', category: 'strategic', subject_kind: 'organisation', subject_id: 'org_edurankai', organisation_id: 'org_edurankai' }]] });
    const r = await recordDecisionEvent(input({ decisionKey: 'dec_known', state: 'under_review' }));
    expect(r.ok).toBe(true);
    const c = contentFromInsert(inserts()[0].params);
    expect([c.decisionKey, c.step, c.fromState, c.state]).toEqual(['dec_known', 2, 'proposed', 'under_review']);
  });

  it('binds a recommendation, an agreement and the dates in their places, and still hashes what it inserts', async () => {
    script({});
    const r = await recordDecisionEvent(input({
      category: 'ai_recommendation', recommendationRef: 'ai_recommendations:9', agreedWithSystem: false,
      reviewDueAt: '2027-02-01', effectiveAt: '2027-01-15T09:30:00Z', resultId: 'CCCCCCCC-0000-4000-8000-000000000003',
    }));
    expect(r.ok).toBe(true);
    const c = contentFromInsert(inserts()[0].params, { resultId: true, agreed: false, effective: true, review: true });
    expect(c.resultId).toBe('cccccccc-0000-4000-8000-000000000003');
    expect(c.agreedWithSystem).toBe(false);
    expect([c.effectiveAt, c.reviewDueAt]).toEqual(['2027-01-15T09:30:00.000Z', '2027-02-01T00:00:00.000Z']);
    expect((c as any).contentHash).toBe(decisionContentHash(c));
  });
});

describe('recordDecisionEvent: races', () => {
  it('another transition got there first: read again, check against the row that won, and append after it', async () => {
    const t = (step: number, state: string) => [{ step, state, category: 'strategic', subject_kind: 'organisation', subject_id: 'org_edurankai', organisation_id: 'org_edurankai' }];
    script({ tails: [t(1, 'proposed'), t(2, 'under_review')], inserts: [dupErr('hgov_decision_step_uidx'), [{ id: 'won', chain_seq: 3, chain_hash: 'h3' }]] });
    const r = await recordDecisionEvent(input({ decisionKey: 'dec_known', state: 'approved' }));
    expect(r.ok).toBe(true);
    const ins = inserts();
    expect(ins).toHaveLength(2);
    const second = contentFromInsert(ins[1].params);
    expect([second.step, second.fromState]).toEqual([3, 'under_review']);
  });

  it('when the row that won makes the move impossible, the second request is refused rather than forked', async () => {
    const t = (step: number, state: string) => [{ step, state, category: 'strategic', subject_kind: 'organisation', subject_id: 'org_edurankai', organisation_id: 'org_edurankai' }];
    script({ tails: [t(1, 'awaiting_approval'), t(2, 'rejected')], inserts: [dupErr('hgov_decision_step_uidx')] });
    const r = await recordDecisionEvent(input({ decisionKey: 'dec_known', state: 'approved' }));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/Rejected does not move to approved/);
    expect(inserts()).toHaveLength(1);
  });

  it('a lost race for the chain tail is tried again; five lost in a row is reported, not hidden', async () => {
    script({ inserts: [dupErr('hgov_decision_chain_prev_uidx'), [{ id: 'ok', chain_seq: 2, chain_hash: 'h' }]] });
    expect((await recordDecisionEvent(input())).ok).toBe(true);
    expect(inserts()).toHaveLength(2);
    world.sent = [];
    script({ inserts: Array.from({ length: 5 }, () => dupErr('hgov_decision_chain_seq_uidx')) });
    const r = await recordDecisionEvent(input());
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/busy .* 5 tries/);
    expect(inserts()).toHaveLength(5);
  });

  it('a database the registry has not reached says how to set it up', async () => {
    world.respond = (text) => (/^SELECT step, state, category/.test(text)
      ? pgErr('42703', 'column "decision_key" does not exist')
      : /FROM users/.test(text) ? [{ id: PERSON, name: 'A', is_active: true }] : []);
    const r = await recordDecisionEvent(input());
    expect((r as any).error).toMatch(/not set up on this database yet.*Create module tables/);
    expect(inserts()).toEqual([]);
  });

  it('any other failure reports the real reason, from e.cause', async () => {
    script({ inserts: [pgErr('42501', 'permission denied for table hgov_decision_log')] });
    const r = await recordDecisionEvent(input());
    expect((r as any).error).toBe('The decision was not recorded: permission denied for table hgov_decision_log');
  });
});

// -------------------------------------------------------------------------------------------------
// Reading back
// -------------------------------------------------------------------------------------------------

function storedRows(n: number, tamper?: (r: any, i: number) => void): any[] {
  const out: any[] = [];
  let prev = GENESIS_HASH;
  for (let i = 1; i <= n; i++) {
    const c: DecisionRowContent = {
      id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), organisationId: 'org_edurankai',
      decisionKey: 'dec_1', step: i, fromState: i === 1 ? null : 'proposed', state: i === 1 ? 'proposed' : 'under_review',
      decision: i === 1 ? 'proposed' : 'under_review', category: 'strategic', title: 'T', description: null,
      subjectKind: 'organisation', subjectId: 'org_edurankai', subjectScheme: 'employee', decidedBy: PERSON,
      decidedByName: 'A Person', actedVia: 'self', authorityRef: null, rationale: REASON, recommendationRef: null,
      resultId: null, agreedWithSystem: null, overrideOf: null, engineVersion: null, policyVersion: null,
      impact: 'advisory', actionTaken: null, correlationId: 'c', recordRef: null, workflowInstanceId: null,
      previousStateRef: null, proposedStateRef: null, finalStateRef: null, evidenceRefs: [], details: {},
      effectiveAt: null, reviewDueAt: null, decidedAt: '2026-12-27T10:00:00.000Z', ipAddress: null,
    };
    const ch = decisionContentHash(c);
    const h = chainHash(prev, ch);
    const row: any = {
      id: c.id, organisation_id: c.organisationId, decision_key: c.decisionKey, step: String(c.step), from_state: c.fromState,
      state: c.state, decision: c.decision, category: c.category, title: c.title, description: null,
      subject_kind: c.subjectKind, subject_id: c.subjectId, subject_scheme: c.subjectScheme, decided_by: c.decidedBy,
      decided_by_name: c.decidedByName, acted_via: c.actedVia, authority_ref: null, rationale: c.rationale,
      recommendation_ref: null, result_id: null, agreed_with_system: null, override_of: null, engine_version: null,
      policy_version: null, impact: c.impact, action_taken: null, correlation_id: c.correlationId, record_ref: null,
      workflow_instance_id: null, previous_state_ref: null, proposed_state_ref: null, final_state_ref: null,
      evidence_refs: [], details: {}, ip_address: null, content_hash: ch, prev_hash: prev, chain_hash: h,
      chain_seq: String(i), decided_at_iso: c.decidedAt, effective_at_iso: null, review_due_at_iso: null,
    };
    if (tamper) tamper(row, i);
    out.push(row);
    prev = h;
  }
  return out;
}

describe('verifyDecisionRegistry', () => {
  it('reads the chain from its first row and recomputes every content hash', async () => {
    world.respond = (text) => (/COUNT\(\*\) FILTER/.test(text) ? [{ unchained: 0, older: 2 }] : storedRows(3));
    const v = await verifyDecisionRegistry();
    expect(v.readable).toBe(true);
    if (!v.readable) return;
    expect(v.verdict.ok).toBe(true);
    expect(v.verdict.contentChecked).toBe(3);
    expect(v.olderRows).toBe(2);
    expect(v.stoppedShort).toBe(false);
    const read = world.sent.find((s) => /WHERE chain_seq > \$1::bigint ORDER BY chain_seq ASC LIMIT \$2$/.test(s.text))!;
    expect(read.params).toEqual([0, VERIFY_PAGE]);
    expect(read.text).toContain(`to_char(decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS decided_at_iso`);
  });

  it('a reason rewritten in place is reported at its row', async () => {
    world.respond = (text) => (/COUNT\(\*\) FILTER/.test(text) ? [{ unchained: 0, older: 0 }]
      : storedRows(3, (r, i) => { if (i === 2) r.rationale = 'Rewritten afterwards to look better.'; }));
    const v = await verifyDecisionRegistry();
    expect(v.readable && v.verdict.ok).toBe(false);
    expect(v.readable && v.verdict.contentMismatchAtSeq).toBe(2);
  });

  /** A fake that pages as Postgres would: rows after the first parameter, at most the second. */
  const paging = (all: any[]) => (text: string, params: any[]) => {
    if (/COUNT\(\*\) FILTER/.test(text)) return [{ unchained: 0, older: 0 }];
    const after = Number(params[0]);
    if (/^SELECT 1 AS more/.test(text)) return all.filter((r) => Number(r.chain_seq) > after).slice(0, 1).map(() => ({ more: 1 }));
    return all.filter((r) => Number(r.chain_seq) > after).slice(0, Number(params[1]));
  };

  it('a chain longer than a page is read page by page, each page linked to the one before', async () => {
    const all = storedRows(VERIFY_PAGE * 2 + 500);
    world.respond = paging(all);
    const v = await verifyDecisionRegistry();
    expect(v.readable && v.verdict).toMatchObject({ ok: true, checked: all.length, contentChecked: all.length, gaps: [] });
    expect(v.readable && v.verdict.headHash).toBe(all[all.length - 1].chain_hash);
    const pages = world.sent.filter((s) => /^SELECT id, organisation_id/.test(s.text));
    expect(pages.map((s) => s.params[0])).toEqual([0, VERIFY_PAGE, VERIFY_PAGE * 2]);
  });

  it('a row changed on a later page, or removed at a page boundary, is found where it is', async () => {
    const changed = storedRows(VERIFY_PAGE + 600, (r, i) => { if (i === VERIFY_PAGE + 300) r.rationale = 'Rewritten afterwards to look better.'; });
    world.respond = paging(changed);
    const a = await verifyDecisionRegistry();
    expect(a.readable && a.verdict).toMatchObject({ ok: false, contentMismatchAtSeq: VERIFY_PAGE + 300 });

    const removed = storedRows(VERIFY_PAGE + 10).filter((r) => Number(r.chain_seq) !== VERIFY_PAGE + 1);
    world.sent = [];
    world.respond = paging(removed);
    const b = await verifyDecisionRegistry();
    expect(b.readable && b.verdict.ok).toBe(false);
    expect(b.readable && b.verdict.brokenAtSeq).toBe(VERIFY_PAGE + 2);
    expect(b.readable && b.verdict.gaps).toEqual([{ afterSeq: VERIFY_PAGE, beforeSeq: VERIFY_PAGE + 2 }]);
  });

  it('a chain past the ceiling is checked up to it, and the answer says it stopped short', async () => {
    const all = storedRows(VERIFY_CEILING + 1);
    world.respond = paging(all);
    const v = await verifyDecisionRegistry();
    expect(v.readable && v.verdict).toMatchObject({ ok: true, checked: VERIFY_CEILING });
    expect(v.readable && v.stoppedShort).toBe(true);
  }, 30000);

  it('a database the registry has not reached is unreadable, not empty', async () => {
    world.respond = () => pgErr('42703', 'column "chain_seq" does not exist');
    const v = await verifyDecisionRegistry();
    expect(v).toEqual({ readable: false, reason: 'The decision registry is not set up on this database yet.' });
  });
});

describe('decisionHistory', () => {
  it('reads one decision in step order, and a failed read is not "no history"', async () => {
    world.respond = () => storedRows(2);
    const h = await decisionHistory('dec_1');
    expect(h.readable && h.events.map((e) => [e.step, e.state])).toEqual([[1, 'proposed'], [2, 'under_review']]);
    expect(world.sent[0].text).toMatch(/WHERE decision_key = \$1 ORDER BY step ASC/);
    world.respond = () => pgErr('57014', 'canceling statement due to statement timeout');
    expect(await decisionHistory('dec_1')).toEqual({ readable: false, reason: 'canceling statement due to statement timeout' });
    expect(await decisionHistory('')).toEqual({ readable: false, reason: 'No decision was named.' });
  });
});

describe('registryDecisionsAbout (the AI boundary\'s reader, slice B2)', () => {
  const settled = (o: any = {}) => ({
    ...storedRows(1)[0], decision_key: 'dec_2', step: '2', from_state: 'proposed', state: 'approved', decision: 'approved',
    category: 'promotion', subject_kind: 'employee', subject_id: 'b1', subject_scheme: 'hr_employee',
    agreed_with_system: false, recommendation_ref: 'ai_recommendations:r1', review_due_at_iso: '2027-03-01T00:00:00.000Z',
    current_state: 'implemented', ...o,
  });

  it('reads, for each decision about these subjects, the latest row that settled it and where it stands now', async () => {
    world.respond = () => [settled(), settled({ decision_key: 'dec_3', state: 'rejected', current_state: null })];
    const r = await registryDecisionsAbout({
      subjectIds: ['b1', 'b1', ' b2 ', ''], categories: ['promotion', 'offboarding'], organisationId: 'org_edurankai', limit: 20,
    });
    expect(r.readable && r.installed).toBe(true);
    expect(r.readable && r.decisions.map((d) => [d.decisionKey, d.state, d.currentState, d.subject.id, d.agreedWithSystem, d.reviewDueAt]))
      .toEqual([
        ['dec_2', 'approved', 'implemented', 'b1', false, '2027-03-01T00:00:00.000Z'],
        ['dec_3', 'rejected', 'rejected', 'b1', false, '2027-03-01T00:00:00.000Z'],
      ]);
    expect(world.sent).toHaveLength(1);
    const q = world.sent[0];
    expect(q.text).toMatch(/^SELECT d\.\*, \(SELECT l\.state FROM hgov_decision_log l WHERE l\.decision_key = d\.decision_key ORDER BY l\.step DESC LIMIT 1\) AS current_state FROM \(SELECT DISTINCT ON \(decision_key\) id, organisation_id, /);
    expect(q.text).toMatch(/, decided_at AS settled_at FROM hgov_decision_log WHERE decision_key IS NOT NULL AND organisation_id = \$1 AND category IN \(\$2, \$3\) AND state IN \(\$4, \$5, \$6, \$7\) AND subject_id IN \(\$8, \$9\) ORDER BY decision_key, step DESC\) d WHERE TRUE ORDER BY d\.settled_at DESC LIMIT \$10$/);
    expect(q.params).toEqual(['org_edurankai', 'promotion', 'offboarding', 'approved', 'conditionally_approved', 'rejected', 'deferred', 'b1', 'b2', 20]);
  });

  it('departures are filtered on that settling row once it is picked, never on an earlier one', async () => {
    world.respond = () => [];
    await registryDecisionsAbout({ subjectIds: null, categories: ['promotion'], agreedWithSystem: false });
    const q = world.sent[0];
    const inner = q.text.slice(q.text.indexOf('FROM (SELECT DISTINCT ON'), q.text.indexOf(') d WHERE'));
    expect(inner).toMatch(/AND TRUE ORDER BY decision_key, step DESC$/);
    expect(inner).not.toMatch(/agreed_with_system =/);
    expect(q.text).toMatch(/\) d WHERE d\.agreed_with_system = FALSE ORDER BY d\.settled_at DESC LIMIT \$7$/);
    expect(q.params).toEqual(['org_edurankai', 'promotion', 'approved', 'conditionally_approved', 'rejected', 'deferred', 50]);
    world.sent = [];
    await registryDecisionsAbout({ subjectIds: null, categories: ['promotion'], agreedWithSystem: true, states: ['implemented'], limit: 10000 });
    expect(world.sent[0].text).toMatch(/\) d WHERE d\.agreed_with_system = TRUE ORDER BY/);
    expect(world.sent[0].params).toEqual(['org_edurankai', 'promotion', 'implemented', 500]);
  });

  it('no subjects, or no categories, reads nothing and sends nothing', async () => {
    const none = { readable: true, installed: true, decisions: [] };
    expect(await registryDecisionsAbout({ subjectIds: [], categories: ['promotion'] })).toEqual(none);
    expect(await registryDecisionsAbout({ subjectIds: ['  ', ''], categories: ['promotion'] })).toEqual(none);
    expect(await registryDecisionsAbout({ subjectIds: null, categories: [] })).toEqual(none);
    expect(world.sent).toEqual([]);
  });

  it('a database the registry has not reached holds none; any other failure is unreadable, not none', async () => {
    const ask = () => registryDecisionsAbout({ subjectIds: ['b1'], categories: ['promotion'] });
    world.respond = () => pgErr('42703', 'column "decision_key" does not exist');
    expect(await ask()).toEqual({ readable: true, installed: false, decisions: [] });
    world.respond = () => pgErr('42P01', 'relation "hgov_decision_log" does not exist');
    expect(await ask()).toEqual({ readable: true, installed: false, decisions: [] });
    world.respond = () => pgErr('57014', 'canceling statement due to statement timeout');
    expect(await ask()).toEqual({ readable: false, reason: 'canceling statement due to statement timeout' });
  });
});

describe('the older readers, beside registry rows', () => {
  it('agreementRate counts only decisions a recommendation preceded', async () => {
    world.respond = () => [{ decisions: 4, departed: 1 }];
    await agreementRate(30);
    expect(world.sent[0].text).toMatch(/AND agreed_with_system IS NOT NULL/);
  });

  it('decisionsFor leaves registry rows out, and still answers on a database without them', async () => {
    let calls = 0;
    world.respond = () => (calls++ === 0 ? pgErr('42703', 'column "decision_key" does not exist') : []);
    await decisionsFor({ kind: 'employee', id: 'e-1', idScheme: 'hr_employee', organisationId: 'org_edurankai' } as any);
    expect(world.sent[0].text).toMatch(/AND decision_key IS NULL/);
    expect(world.sent[1].text).not.toMatch(/decision_key/);
  });

  it('the audit answer names a registry row by its title and state, and says when no recommendation preceded it', async () => {
    world.respond = (text) => {
      if (/FROM hgov_decision_log/.test(text)) {
        return [
          { id: 'r1', decision_key: 'dec_1', title: 'Promote to lead', category: 'promotion', state: 'approved', from_state: 'awaiting_approval',
            decided_by: PERSON, decided_by_name: 'A Person', acted_via: 'routed', authority_ref: null, rationale: REASON,
            agreed_with_system: null, decided_at: '2026-12-27T10:00:00Z', decision: 'approved' },
          { id: 'r2', decision_key: null, decided_by: PERSON, decided_by_name: 'B Person', rationale: REASON,
            agreed_with_system: false, decided_at: '2026-12-26T10:00:00Z', decision: 'rejected', recommendation_ref: 'rec-1' },
        ];
      }
      return [];
    };
    const a = await auditAnswer({ kind: 'employee', id: 'e-1', idScheme: 'hr_employee', organisationId: 'org_edurankai' } as any, new Date('2026-01-01'));
    const reg = a.entries.find((e) => e.sourceId === 'r1')!;
    expect(reg.what).toBe('Promote to lead (Promotion)');
    expect(reg.changed).toBe('moved from awaiting approval to approved');
    expect(reg.humanAction).toBe('No recommendation preceded it.');
    expect(reg.permission).toBe('acted routed');
    const older = a.entries.find((e) => e.sourceId === 'r2')!;
    expect(older.humanAction).toBe('Departed from the system.');
    expect(older.permission).toBe('horizon.recommendation.decide');
  });
});

describe('retention anonymisation and the append-only trigger', () => {
  it('runs the anonymising UPDATE inside a transaction that first set hgov.anonymise', async () => {
    world.respond = (text) => {
      if (/SELECT \* FROM hgov_retention_policy/.test(text)) {
        return [{ record_class: 'decision_log', owner_module: 'horizon.governance', data_class: 'operational',
          retain_days: 30, action: 'anonymise', basis: 'x', overridden_by: PERSON, updated_at: '2026-01-01' }];
      }
      if (/^UPDATE hgov_decision_log SET subject_id = 'anonymised'/.test(text)) return [{ id: 'a' }, { id: 'b' }];
      return [];
    };
    const report = await applyRetention({ id: PERSON } as any, { dryRun: false });
    const row = report.find((r) => r.recordClass === 'decision_log')!;
    expect(row).toMatchObject({ action: 'anonymise', affected: 2 });
    const inTx = world.sent.filter((s) => s.tx).map((s) => s.text);
    expect(inTx[0]).toBe("SELECT set_config('hgov.anonymise', 'on', true)");
    expect(inTx[1]).toMatch(/^UPDATE hgov_decision_log SET subject_id = 'anonymised' WHERE decided_at </);
    // Nothing outside the transaction sets the flag or anonymises.
    expect(world.sent.filter((s) => !s.tx && /set_config|^UPDATE hgov_decision_log/.test(s.text))).toEqual([]);
  });
});

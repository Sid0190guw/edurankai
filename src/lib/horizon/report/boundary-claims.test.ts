// Section 6 of a HORIZON report: a decision the AI boundary holds, as a claim (boundaryDecisionClaim()
// in engine.ts, slice B2). A registry decision says how it was settled and where it stands, names the
// decider as the registry recorded them, and names the store it came from; an older ai_human_decisions
// row keeps its own words. Each claim passes the report's own validation. Nothing connects anywhere.
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: { execute: vi.fn(async () => []) } }));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async () => ({ ok: true })) }));

import { boundaryDecisionClaim } from './engine';
import { engineStamp, validateClaim } from './provenance';
import type { RecordedDecision } from '@/lib/ai-boundary';

const PERSON = 'aaaaaaaa-0000-4000-8000-000000000001';
const EMP = 'bbbbbbbb-0000-4000-8000-000000000002';
const REC = 'ffffffff-0000-4000-8000-000000000006';
const NOW = '2026-12-28T10:00:00.000Z';
const REASON = 'The panel saw leadership the summary did not read.';

const decision = (o: Partial<RecordedDecision> = {}): RecordedDecision => ({
  id: 'dec_0001', decisionKind: 'promotion', subject: { employeeId: EMP, applicationId: null, userId: null },
  decidedByUserId: PERSON, decision: 'Promote to team lead.', recommendationId: REC, recommendationSeen: true,
  followedRecommendation: false, overrideReason: REASON, recordRef: null, sourceModule: 'admin/people/[id]',
  note: null, decidedAt: '2026-12-27T10:00:00.000Z', store: 'decision_registry', reason: REASON,
  outcome: 'rejected', state: 'reversed', decidedByName: 'A Person', ...o,
});

describe('boundaryDecisionClaim', () => {
  it('a registry decision: how it was settled and where it stands, the recorded name, the registry as its source', () => {
    const c = boundaryDecisionClaim(decision(), NOW, engineStamp());
    expect(c.statement).toBe('A Person decided: Rejected: Promote to team lead. (now reversed)');
    expect(c).toMatchObject({
      kind: 'human_decision', decidedByUserId: PERSON, decidedByName: 'A Person', decisionKind: 'promotion',
      followedRecommendation: false, overrideReason: REASON, recommendationId: REC, decidedAt: '2026-12-27T10:00:00.000Z',
    });
    expect(c.provenance.sources).toEqual([expect.objectContaining({
      provider: 'ai_boundary', system: 'ai_boundary', table: 'hgov_decision_log',
      ownedBy: 'src/lib/horizon/governance/ledger.ts', recordId: 'dec_0001',
    })]);
    expect(c.provenance.evidence).toEqual([expect.objectContaining({ kind: 'human_decision', ref: 'dec_0001', label: 'Decision recorded in admin/people/[id]' })]);
    expect(validateClaim(c)).toBe(null);
  });

  it('an approved registry decision not yet carried out reads as what was put', () => {
    const c = boundaryDecisionClaim(decision({ outcome: 'approved', state: 'approved', followedRecommendation: true, overrideReason: null }), NOW, engineStamp());
    expect(c.statement).toBe('A Person decided: Promote to team lead.');
    expect(validateClaim(c)).toBe(null);
  });

  it('an older row keeps its words, names the decider by id, and names its own table', () => {
    const c = boundaryDecisionClaim(decision({
      id: REC, store: 'ai_human_decisions', decision: 'Promote to lead.', outcome: null, state: null, decidedByName: null, reason: null,
    }), NOW, engineStamp());
    expect(c.statement).toBe('User aaaaaaaa decided: Promote to lead.');
    expect(c.provenance.sources).toEqual([expect.objectContaining({ table: 'ai_human_decisions', ownedBy: 'src/lib/ai-boundary.ts', recordId: REC })]);
    expect(validateClaim(c)).toBe(null);
  });
});

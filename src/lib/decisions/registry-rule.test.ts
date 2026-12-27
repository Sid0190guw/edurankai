// The decision registry's rules (src/lib/decisions/registry-rule.ts): every transition and refusal,
// the reason and override rules, what each category needs, and the chain verdict against rows that
// were tampered with in each of the ways a hash chain exists to catch.
import { describe, it, expect } from 'vitest';
import {
  ACTED_VIA, CAPTURED_OPENING_STATES, DECIDING_STATES, DECISION_CATEGORIES, DECISION_STATES, GENESIS_HASH,
  MIN_REASON, REASONED_STATES, canDecisionTransition, chainHash, checkDecisionEvent, decisionCategory,
  decisionContentHash, isReason, newDecisionKey, registryAnchor, verifyDecisionRows,
  type DecisionEventInput, type DecisionRowContent, type DecisionTail, type StoredDecisionRow,
} from './registry-rule';

const PERSON = 'aaaaaaaa-0000-4000-8000-000000000001';
const WF = 'bbbbbbbb-0000-4000-8000-000000000002';
const REASON = 'The panel read the work sample and agreed it meets the bar.';

const base = (o: Partial<DecisionEventInput> = {}): DecisionEventInput => ({
  category: 'strategic', state: 'proposed', title: 'Open an office in Pune',
  subject: { kind: 'organisation', id: 'org_edurankai' }, decidedBy: PERSON, actedVia: 'self',
  rationale: REASON, ...o,
});
const tail = (o: Partial<DecisionTail> = {}): DecisionTail => ({
  step: 1, state: 'proposed', category: 'strategic', subjectKind: 'organisation', subjectId: 'org_edurankai',
  organisationId: 'org_edurankai', ...o,
});
const refusals = (r: ReturnType<typeof checkDecisionEvent>): string[] => (r.ok ? [] : r.refusals);

describe('the lifecycle (XXII-24)', () => {
  it('has the eighteen states of the directive', () => {
    expect(DECISION_STATES).toHaveLength(18);
  });

  it('answers every pair, refusing a move to the same state and every move the map leaves out', () => {
    let allowed = 0;
    for (const from of DECISION_STATES) {
      for (const to of DECISION_STATES) {
        const r = canDecisionTransition(from, to);
        if (from === to) { expect(r.ok, from).toBe(false); continue; }
        expect(r.ok).toBe(r.allowed.indexOf(to) >= 0);
        if (!r.ok) expect(r.reason).toBeTruthy();
        if (r.ok) allowed += 1;
      }
    }
    expect(allowed).toBe(115);
  });

  it('nothing leaves superseded; closed moves only to superseded; reversed only to closed', () => {
    expect(canDecisionTransition('superseded', 'closed').ok).toBe(false);
    expect(canDecisionTransition('superseded', 'proposed').reason).toMatch(/final/);
    expect(canDecisionTransition('closed', 'superseded').ok).toBe(true);
    expect(canDecisionTransition('closed', 'approved').ok).toBe(false);
    expect(canDecisionTransition('reversed', 'closed').ok).toBe(true);
    expect(canDecisionTransition('reversed', 'approved').ok).toBe(false);
  });

  it('a decision is approved only after it was proposed, reviewed, escalated or conditionally approved', () => {
    const into = DECISION_STATES.filter((s) => canDecisionTransition(s, 'approved').ok).sort();
    expect(into).toEqual(['awaiting_approval', 'conditionally_approved', 'escalated', 'proposed', 'under_review', 'under_verification']);
  });

  it('refuses an unknown state on either side', () => {
    expect(canDecisionTransition('nope', 'approved').ok).toBe(false);
    expect(canDecisionTransition('proposed', 'nope').reason).toMatch(/not a state/);
  });
});

describe('the categories (XXII-22)', () => {
  it('lists the forty-two categories of the directive once each, every one human-settled unless it says why not', () => {
    expect(DECISION_CATEGORIES).toHaveLength(42);
    const keys = DECISION_CATEGORIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    const automatable = DECISION_CATEGORIES.filter((c) => !c.humanOnly).map((c) => c.key).sort();
    expect(automatable).toEqual(['certificate_issuance', 'deadline_modification', 'job_publication', 'onboarding',
      'security', 'system_configuration', 'task_allocation', 'task_duration_estimation']);
  });

  it('the six decisions the AI boundary reserves for a person are all human-settled and need a reason', () => {
    for (const k of ['applicant_selection', 'applicant_rejection', 'offboarding', 'promotion', 'compensation_approval', 'warning_issuance']) {
      const c = decisionCategory(k)!;
      expect(c.humanOnly, k).toBe(true);
      expect(c.consequential, k).toBe(true);
    }
  });

  it('refuses a category it does not know, and "other" without its own label', () => {
    expect(refusals(checkDecisionEvent(base({ category: 'vibes' }), null)).join(' ')).toMatch(/not a decision category/);
    expect(refusals(checkDecisionEvent(base({ category: 'other' }), null)).join(' ')).toMatch(/categoryLabel/);
    expect(checkDecisionEvent(base({ category: 'other', details: { categoryLabel: 'Venue choice' } }), null).ok).toBe(true);
  });

  it('a category about a person refuses a subject that is not one', () => {
    const r = checkDecisionEvent(base({ category: 'promotion', subject: { kind: 'organisation', id: 'org_edurankai' } }), null);
    expect(refusals(r).join(' ')).toMatch(/about a person/);
    expect(checkDecisionEvent(base({ category: 'promotion', subject: { kind: 'employee', id: 'e-1' } }), null).ok).toBe(true);
  });

  it('what a category needs on every row, and once approved', () => {
    expect(refusals(checkDecisionEvent(base({ category: 'ai_recommendation' }), null)).join(' ')).toMatch(/recommendation it decides on/);
    expect(refusals(checkDecisionEvent(base({ category: 'manual_override' }), null)).join(' ')).toMatch(/what it overrides/);
    const promo = { category: 'promotion', subject: { kind: 'employee', id: 'e-1' } };
    const t = tail({ category: 'promotion', subjectKind: 'employee', subjectId: 'e-1', state: 'awaiting_approval' });
    for (const state of ['approved', 'conditionally_approved']) {
      expect(refusals(checkDecisionEvent(base({ ...promo, state }), t)).join(' '), state).toMatch(/once approved, needs the date it takes effect/);
      expect(checkDecisionEvent(base({ ...promo, state, effectiveAt: '2027-01-01T00:00:00Z' }), t).ok, state).toBe(true);
    }
    // Not needed before approval.
    expect(checkDecisionEvent(base({ ...promo, state: 'proposed' }), null).ok).toBe(true);
  });
});

describe('opening and moving a decision', () => {
  it('a decision opened here starts as proposed', () => {
    expect(checkDecisionEvent(base(), null).ok).toBe(true);
    expect(refusals(checkDecisionEvent(base({ state: 'approved' }), null)).join(' ')).toMatch(/starts as proposed/);
  });

  it('one taken from a record may start where that record stands, but never reversed, superseded or under outcome review', () => {
    expect(checkDecisionEvent(base({ state: 'approved', recordRef: 'hiring_decisions:1' }), null).ok).toBe(true);
    expect(checkDecisionEvent(base({ state: 'approved', workflowInstanceId: WF, actedVia: 'routed' }), null).ok).toBe(true);
    for (const s of ['reversed', 'superseded', 'under_outcome_review']) {
      expect(CAPTURED_OPENING_STATES).not.toContain(s);
      expect(checkDecisionEvent(base({ state: s, recordRef: 'x:1' }), null).ok, s).toBe(false);
    }
  });

  it('a continuation is checked against the latest row: its move, its category, its subject and its organisation', () => {
    expect(checkDecisionEvent(base({ state: 'under_review' }), tail()).ok).toBe(true);
    expect(refusals(checkDecisionEvent(base({ state: 'proposed' }), tail())).join(' ')).toMatch(/already proposed/);
    expect(refusals(checkDecisionEvent(base({ state: 'implemented' }), tail())).join(' ')).toMatch(/does not move to implemented/);
    expect(refusals(checkDecisionEvent(base({ state: 'under_review', category: 'product' }), tail())).join(' ')).toMatch(/category does not change/);
    expect(refusals(checkDecisionEvent(base({ state: 'under_review', subject: { kind: 'organisation', id: 'other' } }), tail())).join(' ')).toMatch(/subject does not change/);
    expect(refusals(checkDecisionEvent(base({ state: 'under_review', subject: { kind: 'organisation', id: 'org_edurankai', organisationId: 'org_x' } }), tail())).join(' ')).toMatch(/another organisation/);
  });
});

describe('the reason (XXII-26) and the override (XXII-28)', () => {
  it('a reason is words, at least fifteen characters of them', () => {
    expect(MIN_REASON).toBe(15);
    for (const bad of ['ok', 'approved', 'yes yes yes yes', '...............', 'aaaaaaaaaaaaaaaaaaaa', '1234567890123456', 'agreed with it',
      // fewer than eight letters; one word; two words
      'a1 b2 c3 d4 5555555', 'Unsatisfactoriness', 'Insufficient experience']) {
      expect(isReason(bad), bad).toBe(false);
    }
    expect(isReason(REASON)).toBe(true);
    expect(isReason('Budget is approved for one hire.')).toBe(true);
  });

  it('a consequential category needs one on every row; a routine one only on the states that say no', () => {
    expect(refusals(checkDecisionEvent(base({ rationale: '' }), null)).join(' ')).toMatch(/Record why/);
    const routine = base({ category: 'task_allocation', subject: { kind: 'task', id: 't-1' }, rationale: '' });
    expect(checkDecisionEvent(routine, null).ok).toBe(true);
    const t = tail({ category: 'task_allocation', subjectKind: 'task', subjectId: 't-1' });
    for (const s of REASONED_STATES) {
      if (!canDecisionTransition('proposed', s).ok) continue;
      expect(checkDecisionEvent({ ...routine, state: s }, t).ok, s).toBe(false);
    }
    expect(checkDecisionEvent({ ...routine, state: 'approved' }, t).ok).toBe(true);
  });

  it('an exception needs a reason whatever the category', () => {
    const routine = base({ category: 'task_allocation', subject: { kind: 'task', id: 't-1' }, rationale: '', exception: true });
    expect(refusals(checkDecisionEvent(routine, null)).join(' ')).toMatch(/override or an exception/);
  });

  it('an override names what it overrides, says why, and is reviewed again', () => {
    const o = base({ category: 'ai_recommendation', recommendationRef: 'ai_recommendations:9', agreedWithSystem: false, rationale: '' });
    const r = refusals(checkDecisionEvent(o, null)).join(' ');
    expect(r).toMatch(/override or an exception is recorded with why/);
    expect(r).toMatch(/give the date it is reviewed/);
    expect(checkDecisionEvent({ ...o, rationale: REASON, reviewDueAt: '2027-02-01' }, null).ok).toBe(true);
    // Agreeing or departing needs the recommendation.
    expect(refusals(checkDecisionEvent(base({ agreedWithSystem: true }), null)).join(' ')).toMatch(/recommendation it was shown/);
  });

  it('an override needs its reason even where the category and the state need none', () => {
    const routine = { category: 'research', rationale: '', reviewDueAt: '2027-02-01' };
    expect(checkDecisionEvent(base(routine), null).ok).toBe(true);
    for (const o of [{ overrideOf: 'policy:research-ethics-v2' }, { recommendationRef: 'ai_recommendations:9', agreedWithSystem: false }]) {
      expect(refusals(checkDecisionEvent(base({ ...routine, ...o }), null)).join(' '), JSON.stringify(o)).toMatch(/override or an exception is recorded with why/);
      expect(checkDecisionEvent(base({ ...routine, ...o, rationale: REASON }), null).ok, JSON.stringify(o)).toBe(true);
    }
  });

  it('agreed_with_system is empty unless a recommendation preceded the decision', () => {
    const r = checkDecisionEvent(base(), null);
    expect(r.ok && r.event.agreedWithSystem).toBe(null);
  });
});

describe('authority (acted_via)', () => {
  it('has the five ways of acting', () => {
    expect([...ACTED_VIA]).toEqual(['routed', 'delegate', 'capability', 'self', 'automation']);
  });

  it('each claimed authority must be checkable', () => {
    expect(refusals(checkDecisionEvent(base({ actedVia: 'routed' }), null)).join(' ')).toMatch(/workflow instance/);
    expect(refusals(checkDecisionEvent(base({ actedVia: 'delegate' }), null)).join(' ')).toMatch(/delegation it rests on/);
    expect(refusals(checkDecisionEvent(base({ actedVia: 'capability' }), null)).join(' ')).toMatch(/permission named/);
    expect(refusals(checkDecisionEvent(base({ actedVia: 'nobody' }), null)).join(' ')).toMatch(/under which authority/);
    expect(checkDecisionEvent(base({ actedVia: 'capability', authorityRef: 'permission:leave.approve' }), null).ok).toBe(true);
    expect(refusals(checkDecisionEvent(base({ actedVia: 'capability', authorityRef: 'not a ref' }), null)).join(' ')).toMatch(/kind:id/);
  });

  it('automation names its engine and its switch, and never settles a human-only decision', () => {
    const auto = { actedVia: 'automation', authorityRef: 'feature_flag:recruitmentAutoStatus', details: { engine: 'vacancy-lifecycle' } };
    expect(refusals(checkDecisionEvent(base({ actedVia: 'automation' }), null)).join(' ')).toMatch(/switch or policy/);
    expect(refusals(checkDecisionEvent(base({ actedVia: 'automation', authorityRef: 'x:1' }), null)).join(' ')).toMatch(/details\.engine/);
    const t = tail();
    for (const s of DECIDING_STATES) {
      if (!canDecisionTransition('proposed', s).ok) continue;
      expect(refusals(checkDecisionEvent(base({ ...auto, state: s }), t)).join(' '), s).toMatch(/settled by a person/);
    }
    // It may carry a human-only decision forward.
    expect(checkDecisionEvent(base({ ...auto, state: 'escalated' }), t).ok).toBe(true);
    // And it may settle an automatable one.
    const jt = tail({ category: 'job_publication', subjectKind: 'role', subjectId: 'r-1' });
    expect(checkDecisionEvent(base({ ...auto, category: 'job_publication', subject: { kind: 'role', id: 'r-1' }, state: 'approved', recordRef: 'roles:r-1' }), jt).ok).toBe(true);
  });

  it('the person is named by id', () => {
    expect(refusals(checkDecisionEvent(base({ decidedBy: 'someone' }), null)).join(' ')).toMatch(/name the person/);
    const r = checkDecisionEvent(base({ decidedBy: PERSON.toUpperCase() }), null);
    expect(r.ok && r.event.decidedBy).toBe(PERSON);
  });
});

describe('the shape of what is stored', () => {
  it('evidence is a list of pointers with a kind, a place and a label', () => {
    expect(refusals(checkDecisionEvent(base({ evidence: [{ kind: 'Doc!', ref: 'x', label: 'y' }] as any }), null)).join(' ')).toMatch(/Each piece of evidence/);
    expect(refusals(checkDecisionEvent(base({ evidence: 'a file' as any }), null)).join(' ')).toMatch(/list of records/);
    expect(refusals(checkDecisionEvent(base({ evidence: Array.from({ length: 51 }, () => ({ kind: 'doc', ref: 'r', label: 'l' })) }), null)).join(' ')).toMatch(/At most 50/);
    const ok = checkDecisionEvent(base({ evidence: [{ kind: 'document', ref: 'hr_issued_documents:1', label: 'Offer' }] }), null);
    expect(ok.ok).toBe(true);
  });

  it('details are plain data, and dates in them become text', () => {
    const r = checkDecisionEvent(base({ details: { when: new Date('2027-01-01T00:00:00Z'), gone: undefined, n: 2 } }), null);
    expect(r.ok && r.event.details).toEqual({ when: '2027-01-01T00:00:00.000Z', n: 2 });
    expect(refusals(checkDecisionEvent(base({ details: ['a'] as any }), null)).join(' ')).toMatch(/object of named fields/);
    expect(refusals(checkDecisionEvent(base({ details: { big: 'x'.repeat(17000) } }), null)).join(' ')).toMatch(/too long/);
  });

  it('dates are stored as ISO with milliseconds, and a date that is not one is refused', () => {
    const r = checkDecisionEvent(base({ effectiveAt: '2027-03-01', reviewDueAt: new Date('2027-04-01T10:00:00Z') }), null);
    expect(r.ok && [r.event.effectiveAt, r.event.reviewDueAt]).toEqual(['2027-03-01T00:00:00.000Z', '2027-04-01T10:00:00.000Z']);
    expect(refusals(checkDecisionEvent(base({ effectiveAt: 'soon' }), null)).join(' ')).toMatch(/effective date is not a date/);
  });

  it('a reason keeps its paragraphs; a title does not', () => {
    const r = checkDecisionEvent(base({ title: '  Open\n an   office ', rationale: 'First paragraph of the reason.\r\n\r\nSecond one.' }), null);
    expect(r.ok && r.event.title).toBe('Open an office');
    expect(r.ok && r.event.rationale).toBe('First paragraph of the reason.\n\nSecond one.');
  });

  it('a NUL character, which the database cannot store, is refused in words wherever it is', () => {
    const nul = String.fromCharCode(0);
    for (const o of [
      { rationale: REASON + nul }, { title: 'Open' + nul + ' an office' }, { details: { note: 'a' + nul } },
      { details: { ['k' + nul]: 1 } }, { evidence: [{ kind: 'document', ref: 'drive:a', label: 'x' + nul }] },
    ]) {
      expect(refusals(checkDecisionEvent(base(o as any), null)).join(' '), JSON.stringify(Object.keys(o))).toMatch(/invisible NUL character/);
    }
    // Six typed characters that spell an escape are not a NUL.
    const typed = String.fromCharCode(92) + 'u0000';
    expect(checkDecisionEvent(base({ rationale: REASON + ' ' + typed }), null).ok).toBe(true);
  });

  it('a value longer than its place is refused, never cut short', () => {
    const at = (n: number) => 'a'.repeat(n);
    for (const [o, what] of [
      [{ title: 'T' + at(200) }, 'The title'], [{ rationale: REASON + ' ' + at(8000) }, 'The reason'],
      [{ description: at(4001) }, 'The description'], [{ subject: { kind: 'organisation', id: 'o' + at(200) } }, "The subject's id"],
      [{ subject: { kind: 'a' + at(40), id: 'x' } }, "The subject's kind"], [{ decisionKey: 'dec_' + at(117) }, 'The decision key'],
      [{ correlationId: 'c' + at(120) }, 'The correlation id'], [{ recordRef: 'record:' + at(354) }, 'The record'],
      [{ overrideOf: 'o' + at(200) }, 'What it overrides'], [{ recommendationRef: 'r' + at(200) }, 'The recommendation'],
    ] as [Partial<DecisionEventInput>, string][]) {
      const r = refusals(checkDecisionEvent(base(o), null)).join(' ');
      expect(r, what).toContain(what + ' is longer than the');
    }
    expect(refusals(checkDecisionEvent(base({ evidence: [{ kind: 'document', ref: 'drive:' + at(300), label: 'x' }] }), null)).join(' '))
      .toMatch(/piece of evidence is longer/);
    // At the limit, it is kept whole.
    const whole = checkDecisionEvent(base({ title: at(200), decisionKey: 'dec_' + at(116), recordRef: 'k' + at(58) + ':' + at(300) }), null);
    expect(whole.ok && [whole.event.title.length, whole.event.decisionKey?.length, whole.event.recordRef?.length]).toEqual([200, 120, 360]);
    // Spaces that are stored as one are counted as one.
    expect(checkDecisionEvent(base({ title: 'Open' + ' '.repeat(300) + 'an office' }), null).ok).toBe(true);
  });

  it('an exception is recorded on the row, and a row that says it is one needs its reason', () => {
    const r = checkDecisionEvent(base({ category: 'product', exception: true, details: { team: 'Platform' } }), null);
    expect(r.ok && r.event.details).toEqual({ team: 'Platform', exception: true });
    expect(refusals(checkDecisionEvent(base({ category: 'product', rationale: '', details: { exception: true } }), null)).join(' '))
      .toMatch(/An override or an exception is recorded with why/);
    expect(checkDecisionEvent(base({ category: 'product', rationale: '' }), null).ok).toBe(true);
  });

  it('a correlation id is a key: letters, digits and . _ : -, three characters or more', () => {
    for (const bad of ['has a space', 'ab', 'semi;colon', 'slash/ed']) {
      expect(refusals(checkDecisionEvent(base({ correlationId: bad }), null)).join(' '), bad).toMatch(/correlation id may hold only/);
    }
    const r = checkDecisionEvent(base({ correlationId: 'req:2026-12-27.a_b-c' }), null);
    expect(r.ok && r.event.correlationId).toBe('req:2026-12-27.a_b-c');
  });

  it('returns every refusal at once', () => {
    const r = checkDecisionEvent({ category: 'x', state: 'y', title: '', subject: { kind: '', id: '' }, decidedBy: '', actedVia: '' } as any, null);
    expect(refusals(r).length).toBeGreaterThanOrEqual(5);
  });

  it('a new key is opaque and unique', () => {
    const a = newDecisionKey();
    expect(a).toMatch(/^dec_[0-9a-f-]{36}$/);
    expect(newDecisionKey()).not.toBe(a);
  });
});

// -------------------------------------------------------------------------------------------------
// The chain (XXII-29)
// -------------------------------------------------------------------------------------------------

const content = (i: number, o: Partial<DecisionRowContent> = {}): DecisionRowContent => ({
  id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), organisationId: 'org_edurankai',
  decisionKey: 'dec_' + i, step: 1, fromState: null, state: 'proposed', decision: 'proposed',
  category: 'strategic', title: 'Decision ' + i, description: null, subjectKind: 'organisation',
  subjectId: 'org_edurankai', subjectScheme: 'employee', decidedBy: PERSON, decidedByName: 'A Person',
  actedVia: 'self', authorityRef: null, rationale: REASON, recommendationRef: null, resultId: null,
  agreedWithSystem: null, overrideOf: null, engineVersion: null, policyVersion: null, impact: 'advisory',
  actionTaken: null, correlationId: 'c-' + i, recordRef: null, workflowInstanceId: null, previousStateRef: null,
  proposedStateRef: null, finalStateRef: null, evidenceRefs: [], details: { b: 1, a: [1, 2] },
  effectiveAt: null, reviewDueAt: null, decidedAt: '2026-12-27T10:00:0' + (i % 10) + '.000Z', ipAddress: null, ...o,
});

function chain(n: number): StoredDecisionRow[] {
  const out: StoredDecisionRow[] = [];
  let prev = GENESIS_HASH;
  for (let i = 1; i <= n; i++) {
    const c = content(i);
    const ch = decisionContentHash(c);
    const h = chainHash(prev, ch);
    out.push({ ...c, chainSeq: i, contentHash: ch, prevHash: prev, chainHash: h });
    prev = h;
  }
  return out;
}

describe('the content hash', () => {
  it('is the same for the same facts, whatever order the JSON keys came in', () => {
    expect(decisionContentHash(content(1, { details: { a: [1, 2], b: 1 } }))).toBe(decisionContentHash(content(1)));
  });

  it('changes when any covered field changes, and tells null from empty and one field boundary from another', () => {
    const h = decisionContentHash(content(1));
    expect(decisionContentHash(content(1, { rationale: REASON + '.' }))).not.toBe(h);
    expect(decisionContentHash(content(1, { description: '' }))).not.toBe(h);
    expect(decisionContentHash(content(1, { agreedWithSystem: false }))).not.toBe(h);
    expect(decisionContentHash(content(1, { step: 2 }))).not.toBe(h);
    expect(decisionContentHash(content(1, { title: 'ab', description: 'c' })))
      .not.toBe(decisionContentHash(content(1, { title: 'a', description: 'bc' })));
  });

  it('covers every stored field: a change to any one of them, the time included, changes the hash', () => {
    const c0 = content(1);
    const h = decisionContentHash(c0);
    const keys = Object.keys(c0) as (keyof DecisionRowContent)[];
    expect(keys).toHaveLength(38);
    const other = (k: keyof DecisionRowContent, v: unknown): unknown =>
      k === 'agreedWithSystem' ? true
        : typeof v === 'number' ? v + 1
          : typeof v === 'string' ? v + 'x'
            : v === null ? 'x'
              : Array.isArray(v) ? [...v, { kind: 'document', ref: 'drive:a', label: 'A' }]
                : { ...(v as object), added: 1 };
    for (const k of keys) {
      expect(decisionContentHash({ ...c0, [k]: other(k, c0[k]) } as DecisionRowContent), k).not.toBe(h);
    }
  });
});

describe('verifying the chain', () => {
  it('an intact chain from the genesis is intact, and its head is the anchor', () => {
    const rows = chain(5);
    const v = verifyDecisionRows(rows);
    expect(v.ok).toBe(true);
    expect(v.checked).toBe(5);
    expect(v.contentChecked).toBe(5);
    expect(v.headHash).toBe(rows[4].chainHash);
    expect(registryAnchor({ seq: 5, hash: v.headHash! }, '2026-12-27')).toContain('seq=5 hash=' + rows[4].chainHash);
    expect(registryAnchor(null, '2026-12-27')).toContain('chain empty');
    expect(verifyDecisionRows([]).ok).toBe(true);
  });

  it('a field edited in place, with every hash left alone, is caught by the content check', () => {
    const rows = chain(5);
    rows[2] = { ...rows[2], rationale: 'A different reason, written afterwards.' };
    const v = verifyDecisionRows(rows);
    expect(v.ok).toBe(false);
    expect(v.contentMismatchAtSeq).toBe(3);
    expect(v.reason).toMatch(/Entry 3 no longer matches/);
  });

  it('a field edited and its content hash recomputed is caught by the link', () => {
    const rows = chain(5);
    const edited = { ...rows[2], rationale: 'A different reason, written afterwards.' };
    rows[2] = { ...edited, contentHash: decisionContentHash(edited) };
    const v = verifyDecisionRows(rows);
    expect(v.ok).toBe(false);
    expect(v.brokenAtSeq).toBe(3);
  });

  it('a row removed from the middle breaks the link across the gap', () => {
    const rows = chain(5);
    rows.splice(2, 1);
    const v = verifyDecisionRows(rows);
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/was removed/);
  });

  it('rows removed from the start break the link to the genesis; a window checked without it says nothing about them', () => {
    const rows = chain(5).slice(2);
    expect(verifyDecisionRows(rows).ok).toBe(false);
    expect(verifyDecisionRows(rows, null).ok).toBe(true);
  });

  it('an anonymised row is linked and counted, not called tampered', () => {
    const rows = chain(4);
    rows[1] = { ...rows[1], subjectId: 'anonymised' };
    const v = verifyDecisionRows(rows);
    expect(v.ok).toBe(true);
    expect(v.anonymised).toBe(1);
    expect(v.contentChecked).toBe(3);
  });
});

// src/lib/needs/requirement-rule.test.ts — the requirement registry's rules, as data (Directive XXIII
// slice N1). Pure: no database, no mocks.
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_DEFS, REQUIREMENT_CATEGORIES, ROUTE_LEGS, categoryDef, isCategory, categoryLabel, needKindLabel, legLabel, legDomain,
  REQUIREMENT_LEVELS, USABLE_LEVELS, isLevel, isUsableLevel, levelLabel, levelNotYet, ENTERPRISE_ID,
  ORIGINS, isOrigin, originLabel, allowedOrigins, URGENCIES, isUrgency, urgencyLabel, reviewDaysFor,
  REQUIREMENT_STATES, isState, stateLabel, SETTLED_STATES, isActiveState, nextStates, canMove,
  MOVE_ACTIONS, isMoveAction, targetOf, actionLabel, DECISION_ACTIONS, REASONED_ACTIONS,
  OUTCOME_KINDS, isOutcomeKind, outcomeLabel, outcomeFits,
  isUuid, normId, isDay, addDays, dayWords, cleanText, cleanLine, refLabel,
  cleanRaiseInput, parseDuration, parseCost, unitIdProblem, raiseProblems, reviewDayProblems, firstReviewOn,
  mayView, mayTake, cleanMoveInput, moveProblems, reviewAfter, isOverdue,
  dedupeRoute, firstAccountable, onRoute, readRoute, decisionStateOf,
  LINK_KINDS, isLinkKind, linkLabel, linkTable, linkProblems,
  REVIEW_AHEAD_DAYS, TITLE_MAX, TEXT_MAX, SHORT_MAX, APPROVALS_MAX, REASON_MAX, DURATION_MAX_DAYS,
  isReason, MIN_REASON, PASSED_OVER_NOTE, type ActorFacts, type ResolvedLeg, type RaiseInput,
  BEFORE_APPROVAL_STATES, isBeforeApproval, detailsFrozen, routeHasApprover, NO_APPROVER,
  SUBJECT_DECIDES_NOT, INTERN_DECIDES_NOT, OWN_APPROVAL, ONLY_ROUTE_DECIDES, ONLY_ACCOUNTABLE, ONLY_ACCOUNTABLE_OR_ASSIGNEE,
  ONLY_ACCOUNTABLE_CLOSES, ONLY_ACCOUNTABLE_CHANGES, REVIEW_NOT_YOURS, HANDOVER_NOT_YOURS, LINK_NOT_YOURS, UNLINK_NOT_YOURS,
  REROUTE_NOT_YOURS, ACCOUNTABLE_UNREAD,
} from './requirement-rule';
import { DECISION_CATEGORIES, MIN_REASON as REGISTRY_MIN_REASON } from '@/lib/decisions/registry-rule';

const U = (n: number): string => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const TODAY = '2027-03-15';
const REASON = 'The team has doubled and nobody can cover the night shift';

const NOBODY: ActorFacts = { isRaiser: false, isSubject: false, isAccountable: false, isAssignee: false, onRoute: false, accountableCanAct: true, isIntern: false };
const as = (o: Partial<ActorFacts>): ActorFacts => ({ ...NOBODY, ...o });

/** A raise the rules accept, changed as told. */
function raise(over: Partial<RaiseInput> = {}): RaiseInput {
  return {
    category: 'workforce', level: 'team', unitId: U(201), origin: 'employee', title: 'Two more support engineers',
    situation: 'Tickets wait three days for a first answer.', desiredOutcome: 'A first answer within a day.',
    urgency: 'high', evidence: '', expectedImpact: '', recommendedAction: '', alternatives: '', requiredResources: '',
    requiredApprovals: '', durationDays: '', cost: '', currency: '', reviewOn: '', ...over,
  };
}
const ctx = { today: TODAY, origins: ['employee'] as readonly string[] };

describe('categories (XXIII-16)', () => {
  it('are the twenty-two of the directive, in its order, each once', () => {
    expect(REQUIREMENT_CATEGORIES).toEqual([
      'workforce', 'leadership', 'new_position', 'competencies', 'training', 'mentorship', 'recognition', 'resources',
      'infrastructure', 'financial_allocation', 'operational_capacity', 'research', 'professional_assistance', 'succession',
      'restructuring', 'process_improvement', 'security', 'compliance', 'customer_demand', 'technology', 'automation',
      'professional_development',
    ]);
    expect(new Set(REQUIREMENT_CATEGORIES).size).toBe(22);
  });

  it('each goes to at least one kind of authority, each kind real, none twice', () => {
    for (const c of CATEGORY_DEFS) {
      expect(c.legs.length, c.key).toBeGreaterThan(0);
      expect(new Set(c.legs).size, c.key).toBe(c.legs.length);
      for (const l of c.legs) expect((ROUTE_LEGS as readonly string[]).indexOf(l), c.key + ' ' + l).toBeGreaterThanOrEqual(0);
      expect(c.label.length).toBeGreaterThan(2);
      expect(c.hint.endsWith('.')).toBe(true);
    }
  });

  it('maps every one to a category the decision registry records, naming its own label under "other"', () => {
    const known = new Set(DECISION_CATEGORIES.map((d) => d.key));
    for (const c of CATEGORY_DEFS) {
      expect(known.has(c.registryCategory), c.key).toBe(true);
      const reg = DECISION_CATEGORIES.find((d) => d.key === c.registryCategory)!;
      // A requirement's subject is the requirement, never a person.
      expect(reg.aboutPerson, c.key).toBe(false);
      if (c.registryCategory === 'other') expect(c.registryLabel).toBe(c.label + ' requirement');
      else expect(c.registryLabel).toBeNull();
    }
  });

  it('routes the ones that name a desk to it', () => {
    expect(categoryDef('workforce')!.legs).toEqual(['unit_authority', 'hr_desk']);
    expect(categoryDef('new_position')!.legs).toEqual(['unit_authority', 'senior_authority', 'hr_desk']);
    expect(categoryDef('infrastructure')!.legs).toEqual(['technical', 'procurement']);
    expect(categoryDef('financial_allocation')!.legs).toEqual(['finance', 'senior_authority']);
    expect(categoryDef('security')!.legs).toEqual(['security']);
    expect(categoryDef('compliance')!.legs).toEqual(['compliance', 'senior_authority']);
    expect(categoryDef('training')!.legs).toEqual(['unit_authority', 'learning']);
    expect(categoryDef('recognition')!.legs).toEqual(['unit_authority', 'recognition']);
  });

  it('tells a person\'s needs from the organisation\'s (XXIII-17), and says which in words', () => {
    const individual = CATEGORY_DEFS.filter((c) => c.individualNeed).map((c) => c.key);
    expect(individual).toEqual(['competencies', 'training', 'mentorship', 'recognition', 'professional_assistance', 'professional_development']);
    for (const c of CATEGORY_DEFS) expect(needKindLabel(c.key), c.key).toBe(c.individualNeed ? 'An individual need' : 'An organisational requirement');
    expect(needKindLabel('payroll')).toBe('Not known');
  });

  it('answers for what is not a category', () => {
    expect(categoryDef('payroll')).toBeNull();
    expect(categoryDef(7)).toBeNull();
    expect(isCategory('training')).toBe(true);
    expect(isCategory('')).toBe(false);
    expect(categoryLabel('training')).toBe('Training');
    expect(categoryLabel('nope')).toBe('Requirement');
  });

  it('names every kind of authority, and the approval domain each desk is read from', () => {
    for (const l of ROUTE_LEGS) expect(legLabel(l)).not.toBe('Authority');
    expect(legLabel('x')).toBe('Authority');
    expect(legDomain('hr_desk')).toBe('helpdesk.hr');
    expect(legDomain('technical')).toBe('helpdesk.it');
    expect(legDomain('finance')).toBe('helpdesk.finance');
    expect(legDomain('procurement')).toBe('procurement');
    expect(legDomain('learning')).toBe('requirements.learning');
    expect(legDomain('recognition')).toBe('requirements.recognition');
    expect(legDomain('security')).toBe('requirements.security');
    expect(legDomain('compliance')).toBe('requirements.compliance');
    expect(legDomain('senior_authority')).toBe('requirements.executive');
    expect(legDomain('unit_authority')).toBeNull();
  });
});

describe('levels (XXIII-17)', () => {
  it('names all ten, and allows the six the organisation holds a unit for', () => {
    expect(REQUIREMENT_LEVELS).toHaveLength(10);
    expect(USABLE_LEVELS).toEqual(['individual', 'position', 'team', 'project', 'department', 'enterprise']);
    for (const l of REQUIREMENT_LEVELS) {
      expect(isLevel(l)).toBe(true);
      expect(levelLabel(l)).not.toBe('A unit');
    }
    expect(isLevel('galaxy')).toBe(false);
    expect(isUsableLevel('domain')).toBe(false);
  });

  it('says why a domain, subdomain, business or legal entity cannot be named yet', () => {
    for (const l of ['domain', 'subdomain', 'business', 'legal_entity']) {
      expect(levelNotYet(l)).toMatch(/added once the owner names them/);
    }
    for (const l of USABLE_LEVELS) expect(levelNotYet(l)).toBeNull();
    expect(levelNotYet('galaxy')).toBe('That is not a level a requirement can be about.');
  });
});

describe('origins and urgency', () => {
  it('never lets a person raise one as the recommendation engine', () => {
    const every = allowedOrigins({ hrDesk: true, hasReports: true, leadsSubject: true, headsDepartment: true });
    expect(every).toEqual(['employee', 'reporting_lead', 'manager', 'senior_authority', 'hr']);
    expect(every).not.toContain('engine');
    expect(allowedOrigins({ hrDesk: false, hasReports: false, leadsSubject: false, headsDepartment: false })).toEqual(['employee']);
    expect(allowedOrigins({ hrDesk: false, hasReports: true, leadsSubject: false, headsDepartment: false })).toEqual(['employee', 'manager']);
    expect(ORIGINS).toContain('engine');
    expect(isOrigin('engine')).toBe(true);
    for (const o of ORIGINS) expect(originLabel(o)).not.toBe('Someone');
  });

  it('looks again sooner the more urgent it is', () => {
    expect(URGENCIES.map(reviewDaysFor)).toEqual([30, 14, 7, 3]);
    expect(reviewDaysFor('unknown')).toBe(30);
    expect(isUrgency('critical')).toBe(true);
    expect(isUrgency('urgent')).toBe(false);
    expect(urgencyLabel('x')).toBe('Not set');
  });
});

describe('the lifecycle (XXIII-20)', () => {
  it('has the fourteen states, each with a label, each with a way on', () => {
    expect(REQUIREMENT_STATES).toHaveLength(14);
    for (const s of REQUIREMENT_STATES) {
      expect(stateLabel(s)).not.toBe('Unknown');
      expect(nextStates(s).length, s).toBeGreaterThan(0);
    }
    expect(nextStates('nope')).toEqual([]);
  });

  it('never goes back to detected, and only a detected one becomes proposed', () => {
    for (const s of REQUIREMENT_STATES) {
      expect(canMove(s, 'detected'), s).toBe(false);
      expect(canMove(s, 'proposed'), s).toBe(s === 'detected');
    }
  });

  it('only reopens a closed requirement', () => {
    expect(nextStates('closed')).toEqual(['reopened']);
  });

  it('moves only as its table says, every state pinned: a change to the lifecycle is made here on purpose', () => {
    const table: { [k: string]: readonly string[] } = {};
    for (const s of REQUIREMENT_STATES) table[s] = nextStates(s);
    expect(table).toEqual({
      detected: ['proposed', 'under_verification', 'rejected', 'closed'],
      proposed: ['under_verification', 'under_review', 'rejected', 'deferred', 'closed'],
      under_verification: ['under_review', 'rejected', 'deferred', 'closed'],
      under_review: ['under_verification', 'approved', 'rejected', 'deferred'],
      approved: ['assigned', 'in_progress', 'deferred'],
      rejected: ['reopened', 'closed'],
      deferred: ['under_review', 'rejected', 'closed'],
      assigned: ['in_progress', 'deferred'],
      in_progress: ['partially_fulfilled', 'fulfilled', 'deferred'],
      partially_fulfilled: ['in_progress', 'fulfilled', 'outcome_review'],
      fulfilled: ['outcome_review', 'reopened'],
      outcome_review: ['closed', 'reopened'],
      reopened: ['under_review', 'closed'],
      closed: ['reopened'],
    });
    // A rejection is approved only by being reopened and reviewed again, with a reason each time.
    expect(canMove('rejected', 'approved')).toBe(false);
    expect(REQUIREMENT_STATES.filter((s) => canMove(s, 'approved'))).toEqual(['under_review']);
  });

  it('never reaches the work without an approval: every way into it passes through approved', () => {
    const WORK = ['assigned', 'in_progress', 'partially_fulfilled', 'fulfilled', 'outcome_review'];
    // Every way into the work, from outside it, starts at approved.
    for (const s of REQUIREMENT_STATES) {
      if (WORK.indexOf(s) >= 0) continue;
      for (const n of nextStates(s)) if (WORK.indexOf(n) >= 0) expect(s, s + ' to ' + n).toBe('approved');
    }
    // And from a new, a rejected or a reopened requirement, nothing reaches the work without passing approved.
    const reachAvoiding = (from: string): Set<string> => {
      const seen = new Set<string>([from]);
      const queue = [from];
      while (queue.length) {
        for (const n of nextStates(queue.shift()!)) {
          if (n === 'approved' || seen.has(n)) continue;
          seen.add(n);
          queue.push(n);
        }
      }
      return seen;
    };
    for (const from of ['detected', 'proposed', 'rejected', 'reopened', 'deferred', 'closed']) {
      const r = reachAvoiding(from);
      for (const w of WORK) expect(r.has(w), from + ' reaches ' + w).toBe(false);
    }
  });

  it('counts the states before an approval as the ones its details can change in', () => {
    expect(BEFORE_APPROVAL_STATES).toEqual(['detected', 'proposed', 'under_verification', 'under_review', 'deferred', 'reopened']);
    for (const s of REQUIREMENT_STATES) expect(isBeforeApproval(s), s).toBe(BEFORE_APPROVAL_STATES.indexOf(s as any) >= 0);
    expect(isBeforeApproval('nope')).toBe(false);
    // None of them is a state of the work, or settled.
    for (const s of BEFORE_APPROVAL_STATES) {
      expect(isActiveState(s)).toBe(true);
      expect(['approved', 'assigned', 'in_progress', 'partially_fulfilled', 'fulfilled', 'outcome_review'].indexOf(s)).toBe(-1);
    }
  });

  it('reaches fulfilled only from work in hand', () => {
    const into = REQUIREMENT_STATES.filter((s) => canMove(s, 'fulfilled'));
    expect(into).toEqual(['in_progress', 'partially_fulfilled']);
  });

  it('can be closed, with an outcome, from wherever it stands: nothing disappears without a closure', () => {
    const reach = (from: string): Set<string> => {
      const seen = new Set<string>([from]);
      const queue = [from];
      while (queue.length) for (const n of nextStates(queue.shift()!)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
      return seen;
    };
    for (const s of REQUIREMENT_STATES) expect(reach(s).has('closed'), s).toBe(true);
    // And every state is reachable from a new requirement.
    const fromProposed = reach('proposed');
    for (const s of REQUIREMENT_STATES.filter((x) => x !== 'detected' && x !== 'proposed')) expect(fromProposed.has(s), s).toBe(true);
  });

  it('counts a rejected or closed requirement as settled, and every other as active', () => {
    expect(SETTLED_STATES).toEqual(['rejected', 'closed']);
    for (const s of REQUIREMENT_STATES) expect(isActiveState(s)).toBe(s !== 'rejected' && s !== 'closed');
    expect(isActiveState('nope')).toBe(false);
  });

  it('moves each action to its own state, and labels each', () => {
    const to: { [k: string]: string } = {};
    for (const a of MOVE_ACTIONS) {
      to[a] = targetOf(a);
      expect(isState(targetOf(a))).toBe(true);
      expect(actionLabel(a)).not.toBe('Change');
    }
    expect(to).toEqual({
      propose: 'proposed', verify: 'under_verification', review: 'under_review', approve: 'approved', reject: 'rejected',
      defer: 'deferred', assign: 'assigned', start: 'in_progress', partial: 'partially_fulfilled', fulfil: 'fulfilled',
      outcome_review: 'outcome_review', close: 'closed', reopen: 'reopened',
    });
    for (const a of ['raise', 'handover', 'review_date', 'update', 'note', 'link', 'unlink', 'reroute']) expect(actionLabel(a)).not.toBe('Change');
    expect(isMoveAction('delete')).toBe(false);
  });

  it('treats approving, rejecting and deferring as the decisions, and asks a reason for them and for reopening', () => {
    expect(DECISION_ACTIONS).toEqual(['approve', 'reject', 'defer']);
    expect(REASONED_ACTIONS).toEqual(['approve', 'reject', 'defer', 'reopen']);
    expect(decisionStateOf('approve')).toBe('approved');
    expect(decisionStateOf('reject')).toBe('rejected');
    expect(decisionStateOf('defer')).toBe('deferred');
    expect(decisionStateOf('close')).toBeNull();
  });
});

describe('outcomes', () => {
  it('closes as fulfilled only after the outcome has been reviewed', () => {
    expect(outcomeFits('fulfilled', 'outcome_review')).toBe(true);
    expect(outcomeFits('partially_fulfilled', 'outcome_review')).toBe(true);
    expect(outcomeFits('fulfilled', 'proposed')).toBe(false);
    expect(outcomeFits('fulfilled', 'reopened')).toBe(false);
    expect(outcomeFits('withdrawn', 'proposed')).toBe(true);
    expect(outcomeFits('duplicate', 'rejected')).toBe(true);
    // Not from a state that cannot close at all.
    expect(outcomeFits('withdrawn', 'in_progress')).toBe(false);
    expect(outcomeFits('nope', 'proposed')).toBe(false);
    for (const k of OUTCOME_KINDS) {
      expect(isOutcomeKind(k)).toBe(true);
      expect(outcomeLabel(k)).not.toBe('Closed');
    }
  });
});

describe('text, days and ids', () => {
  it('tells a uuid and a real day', () => {
    expect(isUuid(U(1))).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(normId('  ABC  ')).toBe('abc');
    expect(normId(null)).toBe('');
    expect(isDay('2027-02-28')).toBe(true);
    expect(isDay('2027-02-30')).toBe(false);
    expect(isDay('27-02-01')).toBe(false);
    expect(addDays('2027-12-30', 3)).toBe('2028-01-02');
    expect(dayWords('2027-01-04')).toMatch(/4 Jan 2027/);
    expect(dayWords('garbage')).toBe('garbage');
  });

  it('cleans text without cutting it: one past the limit is kept, so it is refused', () => {
    expect(cleanText('a' + String.fromCharCode(0) + 'b\r\nc\n\n\n\nd ', 100)).toBe('ab\nc\n\nd');
    expect(cleanText('x'.repeat(20), 10)).toHaveLength(11);
    expect(cleanText(42, 10)).toBe('');
    expect(cleanLine('  two\n  lines\tand  tabs ', 100)).toBe('two lines and tabs');
  });

  it('writes a reference as REQ- and six digits', () => {
    expect(refLabel(7)).toBe('REQ-000007');
    expect(refLabel('1234567')).toBe('REQ-1234567');
    expect(refLabel(0)).toBe('REQ-?');
    expect(refLabel('x')).toBe('REQ-?');
  });

  it('uses the decision registry\'s own test of a reason', () => {
    expect(MIN_REASON).toBe(REGISTRY_MIN_REASON);
    expect(isReason(REASON)).toBe(true);
    expect(isReason('ok')).toBe(false);
    expect(isReason('..................')).toBe(false);
  });
});

describe('raising one', () => {
  it('reads one "unit" field as level and id, keeping a department\'s key as written', () => {
    expect(cleanRaiseInput({ unit: 'team:' + U(201).toUpperCase() })).toMatchObject({ level: 'team', unitId: U(201) });
    // An id pasted in capitals is the same unit: every id but a department's key is lower-cased.
    const caps = 'ABCDEF01-0000-4000-8000-0000000000AB';
    expect(cleanRaiseInput({ unit: 'team:' + caps }).unitId).toBe(caps.toLowerCase());
    expect(cleanRaiseInput({ level: 'individual', unitId: caps }).unitId).toBe(caps.toLowerCase());
    expect(cleanRaiseInput({ unit: 'department:ENG-Core' })).toMatchObject({ level: 'department', unitId: 'ENG-Core' });
    expect(cleanRaiseInput({ unit: 'enterprise:anything' })).toMatchObject({ level: 'enterprise', unitId: ENTERPRISE_ID });
    expect(cleanRaiseInput({ level: 'project', unitId: U(301) })).toMatchObject({ level: 'project', unitId: U(301) });
    expect(cleanRaiseInput({}).origin).toBe('employee');
    expect(cleanRaiseInput({ cost: '1,50,000.50', currency: 'inr' })).toMatchObject({ cost: '150000.50', currency: 'INR' });
  });

  it('reads a duration and a cost, and tells a wrong one from a missing one', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('30')).toBe(30);
    expect(parseDuration('3.5')).toBeNaN();
    expect(parseCost('')).toBeNull();
    expect(parseCost('1500.25')).toBe(1500.25);
    expect(parseCost('1500.255')).toBeNaN();
    expect(parseCost('-5')).toBeNaN();
  });

  it('checks the unit id for its level', () => {
    expect(unitIdProblem('enterprise', ENTERPRISE_ID)).toBeNull();
    expect(unitIdProblem('enterprise', 'x')).not.toBeNull();
    expect(unitIdProblem('team', '')).toBe('Choose the team it is about.');
    expect(unitIdProblem('individual', '')).toBe('Choose the person it is about.');
    expect(unitIdProblem('department', 'eng')).toBeNull();
    expect(unitIdProblem('department', U(9))).toBeNull();
    expect(unitIdProblem('department', 'a b')).toBe('That is not a department.');
    expect(unitIdProblem('position', 'eng')).toBe('That is not a position of the organisation.');
  });

  it('accepts a complete raise', () => {
    expect(raiseProblems(raise(), ctx)).toEqual([]);
  });

  it('refuses each missing or wrong part, all at once', () => {
    const p = raiseProblems(raise({ category: 'payroll', level: '', title: '', situation: '', desiredOutcome: '', urgency: '' }), ctx);
    expect(p).toEqual([
      'Choose what kind of requirement it is.',
      'Choose what it is about: a person, a position, a team, a project, a department or the whole organisation.',
      'Give it a short title.',
      'Say what the situation is now.',
      'Say what would be right instead.',
      'Choose how urgent it is.',
    ]);
  });

  it('refuses a level that is not a unit yet, rather than storing a word', () => {
    expect(raiseProblems(raise({ level: 'domain', unitId: 'ai' }), ctx)[0]).toMatch(/added once the owner names them/);
  });

  it('refuses an origin the raiser does not hold, and the engine always', () => {
    expect(raiseProblems(raise({ origin: 'hr' }), ctx)).toEqual(['You cannot raise it as that. Choose how you are raising it from the list.']);
    expect(raiseProblems(raise({ origin: 'engine' }), { today: TODAY, origins: ['employee', 'engine'] })).toEqual([
      'Only a detector records a requirement as coming from a recommendation engine.',
    ]);
    expect(raiseProblems(raise({ origin: 'hr' }), { today: TODAY, origins: ['employee', 'hr'] })).toEqual([]);
    // Raising it as a reporting lead is about one person who reports to them directly: said so when it is not.
    expect(raiseProblems(raise({ origin: 'reporting_lead', level: 'individual', unitId: U(9) }), ctx)).toEqual([
      'You raise it as their reporting lead only about one person who reports to you directly. Choose that person, or another way of raising it.',
    ]);
    expect(raiseProblems(raise({ origin: 'reporting_lead', level: 'individual', unitId: U(9) }), { today: TODAY, origins: ['employee', 'reporting_lead'] })).toEqual([]);
  });

  it('refuses an overlong text instead of cutting it', () => {
    const long = raiseProblems(raise({
      title: 'x'.repeat(TITLE_MAX + 1), situation: 'x'.repeat(TEXT_MAX + 1), expectedImpact: 'x'.repeat(SHORT_MAX + 1),
      requiredApprovals: 'x'.repeat(APPROVALS_MAX + 1),
    }), ctx);
    expect(long).toEqual([
      'The title is longer than ' + TITLE_MAX + ' characters.',
      'The situation is longer than ' + TEXT_MAX + ' characters.',
      'The expected impact is longer than ' + SHORT_MAX + ' characters.',
      'The required approvals are longer than ' + APPROVALS_MAX + ' characters.',
    ]);
  });

  it('checks the estimates', () => {
    expect(raiseProblems(raise({ durationDays: '0' }), ctx)).toEqual(['The estimated duration is a whole number of days, from 1 to ' + DURATION_MAX_DAYS + '.']);
    expect(raiseProblems(raise({ durationDays: String(DURATION_MAX_DAYS + 1) }), ctx)).toHaveLength(1);
    expect(raiseProblems(raise({ cost: '12.345', currency: 'INR' }), ctx)).toEqual(['The estimated cost is an amount, with at most two decimals.']);
    expect(raiseProblems(raise({ cost: '1200', currency: '' }), ctx)).toEqual(['Give the currency of the estimated cost as its three-letter code.']);
    expect(raiseProblems(raise({ cost: '', currency: 'RUPEES' }), ctx)).toEqual(['That is not a currency code.']);
    expect(raiseProblems(raise({ cost: '1200', currency: 'INR', durationDays: '45' }), ctx)).toEqual([]);
  });

  it('keeps the first review between today and a year ahead', () => {
    expect(reviewDayProblems('2027-03-14', TODAY)).toEqual(['The review date has already passed.']);
    expect(reviewDayProblems(TODAY, TODAY)).toEqual([]);
    expect(reviewDayProblems(addDays(TODAY, REVIEW_AHEAD_DAYS), TODAY)).toEqual([]);
    expect(reviewDayProblems(addDays(TODAY, REVIEW_AHEAD_DAYS + 1), TODAY)).toEqual(['A review can be put off by a year at most.']);
    expect(reviewDayProblems('2027-02-30', TODAY)).toEqual(['The review date is not a date.']);
    expect(raiseProblems(raise({ reviewOn: '2027-01-01' }), ctx)).toEqual(['The review date has already passed.']);
  });

  it('starts the first review on the day given, or by urgency', () => {
    expect(firstReviewOn(raise({ reviewOn: '2027-04-01' }), TODAY)).toBe('2027-04-01');
    expect(firstReviewOn(raise({ urgency: 'critical' }), TODAY)).toBe('2027-03-18');
    expect(firstReviewOn(raise({ urgency: 'low' }), TODAY)).toBe('2027-04-14');
  });
});

describe('who sees and does what', () => {
  it('shows it to the people named on it and to nobody else', () => {
    expect(mayView(NOBODY)).toBe(false);
    for (const k of ['isRaiser', 'isSubject', 'isAccountable', 'isAssignee', 'onRoute'] as const) expect(mayView(as({ [k]: true }))).toBe(true);
    expect(mayTake('note', 'proposed', NOBODY)).toEqual({ ok: false, reason: 'You are not named on this requirement.' });
  });

  it('lets the person accountable make every move the state allows, except a decision', () => {
    for (const a of MOVE_ACTIONS) {
      for (const s of REQUIREMENT_STATES) {
        const r = mayTake(a, s, as({ isAccountable: true }));
        const decision = (DECISION_ACTIONS as readonly string[]).indexOf(a) >= 0;
        expect(r.ok, a + ' from ' + s).toBe(!decision && canMove(s, targetOf(a)));
        if (decision && canMove(s, targetOf(a))) expect(r, a + ' from ' + s).toEqual({ ok: false, reason: ONLY_ROUTE_DECIDES });
      }
    }
  });

  it('lets only the route decide: being accountable, or having raised it, is not enough', () => {
    for (const a of ['approve', 'reject', 'defer']) {
      expect(mayTake(a, 'under_review', as({ isAccountable: true }))).toEqual({ ok: false, reason: ONLY_ROUTE_DECIDES });
      expect(mayTake(a, 'under_review', as({ isAccountable: true, onRoute: true }))).toEqual({ ok: true, as: 'route' });
    }
    expect(mayTake('reject', 'under_review', as({ isRaiser: true }))).toEqual({ ok: false, reason: ONLY_ROUTE_DECIDES });
    expect(mayTake('defer', 'in_progress', as({ isAccountable: true }))).toEqual({ ok: false, reason: ONLY_ROUTE_DECIDES });
    expect(mayTake('defer', 'in_progress', as({ onRoute: true }))).toEqual({ ok: true, as: 'route' });
    // The words name who does decide, and do not tell a person accountable that they do.
    expect(ONLY_ROUTE_DECIDES).toMatch(/route named/);
  });

  it('never lets the raiser approve their own, even when it is routed to them', () => {
    expect(OWN_APPROVAL).toBe('You raised this, so somebody else on its route approves it.');
    expect(mayTake('approve', 'under_review', as({ isRaiser: true, isAccountable: true }))).toEqual({ ok: false, reason: OWN_APPROVAL });
    expect(mayTake('approve', 'under_review', as({ isRaiser: true, onRoute: true }))).toEqual({ ok: false, reason: OWN_APPROVAL });
    // Rejecting or deferring one's own is open to a raiser on its route, and not to a raiser who only holds it.
    expect(mayTake('reject', 'under_review', as({ isRaiser: true, onRoute: true }))).toEqual({ ok: true, as: 'route' });
    expect(mayTake('reject', 'under_review', as({ isRaiser: true, isAccountable: true }))).toEqual({ ok: false, reason: ONLY_ROUTE_DECIDES });
  });

  it('cannot be decided by whoever it was handed to: a raiser who hands it to somebody off its route gains nobody to approve it', () => {
    // The raiser hands it to somebody who reports to them; that person is accountable and not on its route.
    const holder = as({ isAccountable: true });
    for (const a of ['approve', 'reject', 'defer']) expect(mayTake(a, 'under_review', holder).ok, a).toBe(false);
    // The raiser, still named on it as the raiser, cannot approve it either.
    expect(mayTake('approve', 'under_review', as({ isRaiser: true })).ok).toBe(false);
  });

  it('lets the people on its route take the decisions, and nothing else of the lifecycle', () => {
    const r = as({ onRoute: true });
    expect(mayTake('approve', 'under_review', r)).toEqual({ ok: true, as: 'route' });
    expect(mayTake('reject', 'proposed', r)).toEqual({ ok: true, as: 'route' });
    expect(mayTake('defer', 'under_verification', r)).toEqual({ ok: true, as: 'route' });
    for (const a of ['propose', 'verify', 'review', 'assign', 'start', 'partial', 'fulfil', 'outcome_review', 'close', 'reopen']) {
      for (const s of REQUIREMENT_STATES) expect(mayTake(a, s, r).ok, a + ' from ' + s).toBe(false);
    }
  });

  it('lets the person carrying it out start it, report progress and fulfil it', () => {
    const w = as({ isAssignee: true });
    expect(mayTake('start', 'assigned', w)).toEqual({ ok: true, as: 'assignee' });
    expect(mayTake('partial', 'in_progress', w)).toEqual({ ok: true, as: 'assignee' });
    expect(mayTake('fulfil', 'in_progress', w)).toEqual({ ok: true, as: 'assignee' });
    expect(mayTake('approve', 'under_review', w).ok).toBe(false);
    expect(mayTake('close', 'outcome_review', w).ok).toBe(false);
  });

  it('lets the raiser withdraw it only before anybody has started looking at it', () => {
    const r = as({ isRaiser: true });
    expect(mayTake('close', 'proposed', r)).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('close', 'under_verification', r)).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('close', 'rejected', r).ok).toBe(false);
    expect(mayTake('close', 'deferred', r).ok).toBe(false);
  });

  it('never lets the person it is about decide it, wherever they stand on it', () => {
    for (const a of ['approve', 'reject', 'defer']) {
      expect(mayTake(a, 'under_review', as({ isSubject: true, isAccountable: true }))).toEqual({ ok: false, reason: SUBJECT_DECIDES_NOT });
      expect(mayTake(a, 'under_review', as({ isSubject: true, onRoute: true }))).toEqual({ ok: false, reason: SUBJECT_DECIDES_NOT });
    }
    // The other steps stay with them when they are accountable: only a decision is somebody else's.
    expect(mayTake('verify', 'proposed', as({ isSubject: true, isAccountable: true }))).toEqual({ ok: true, as: 'accountable' });
    // A state the decision cannot be taken from says so first.
    expect(mayTake('approve', 'closed', as({ isSubject: true, isAccountable: true })).ok).toBe(false);
  });

  it('never lets an internship decide a requirement, even one it is accountable for or routed to', () => {
    for (const a of ['approve', 'reject', 'defer']) {
      expect(mayTake(a, 'under_review', as({ isIntern: true, isAccountable: true }))).toEqual({ ok: false, reason: INTERN_DECIDES_NOT });
      expect(mayTake(a, 'under_review', as({ isIntern: true, onRoute: true }))).toEqual({ ok: false, reason: INTERN_DECIDES_NOT });
    }
    expect(mayTake('note', 'under_review', as({ isIntern: true, onRoute: true }))).toEqual({ ok: true, as: 'route' });
    expect(mayTake('start', 'assigned', as({ isIntern: true, isAssignee: true }))).toEqual({ ok: true, as: 'assignee' });
  });

  it('lets anybody named on it add a note, in the capacity they hold', () => {
    expect(mayTake('note', 'closed', as({ isSubject: true }))).toEqual({ ok: true, as: 'subject' });
    expect(mayTake('note', 'closed', as({ isSubject: true, isRaiser: true }))).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('note', 'proposed', as({ isAssignee: true }))).toEqual({ ok: true, as: 'assignee' });
    expect(mayTake('note', 'proposed', as({ onRoute: true }))).toEqual({ ok: true, as: 'route' });
    expect(mayTake('note', 'proposed', as({ isAccountable: true, onRoute: true }))).toEqual({ ok: true, as: 'accountable' });
  });

  it('lets the details change only before it is approved: by the accountable, or by the raiser while it is proposed', () => {
    for (const s of ['detected', 'proposed', 'under_verification', 'under_review', 'deferred', 'reopened']) {
      expect(mayTake('update', s, as({ isAccountable: true })), s).toEqual({ ok: true, as: 'accountable' });
    }
    expect(mayTake('update', 'proposed', as({ isRaiser: true }))).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('update', 'detected', as({ isRaiser: true }))).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('update', 'under_review', as({ isRaiser: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE_CHANGES });
    expect(mayTake('update', 'proposed', as({ onRoute: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE_CHANGES });
    expect(mayTake('update', 'closed', as({ isAccountable: true }))).toEqual({ ok: false, reason: 'A requirement that is closed is not changed; reopen it first.' });
    // After an approval, what was approved stands, for everybody named on it.
    for (const s of ['approved', 'assigned', 'in_progress', 'partially_fulfilled', 'fulfilled', 'outcome_review']) {
      expect(mayTake('update', s, as({ isAccountable: true })), s).toEqual({ ok: false, reason: detailsFrozen(s) });
      expect(mayTake('update', s, as({ isAccountable: true, isRaiser: true, onRoute: true })).ok, s).toBe(false);
    }
  });

  it('says how details frozen by an approval can change, by a way the lifecycle has', () => {
    expect(detailsFrozen('in_progress')).toBe('It was approved with the details it has, so they are not changed while it is in progress. To change them, it is deferred and reviewed again.');
    expect(detailsFrozen('fulfilled')).toMatch(/To change them, it is reopened and reviewed again\.$/);
    expect(detailsFrozen('outcome_review')).toMatch(/it is reopened/);
    expect(detailsFrozen('partially_fulfilled')).toMatch(/the work goes back in progress, and it is deferred/);
    // Each way it names is a move the lifecycle allows from that state, and leads back before an approval.
    expect(canMove('in_progress', 'deferred') && canMove('approved', 'deferred') && canMove('assigned', 'deferred')).toBe(true);
    expect(canMove('fulfilled', 'reopened') && canMove('outcome_review', 'reopened')).toBe(true);
    expect(canMove('partially_fulfilled', 'in_progress') && !canMove('partially_fulfilled', 'deferred')).toBe(true);
    expect(isBeforeApproval('deferred') && isBeforeApproval('reopened')).toBe(true);
  });

  it('says, for each step refused, who does take it', () => {
    expect(mayTake('verify', 'proposed', as({ onRoute: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE });
    expect(mayTake('start', 'assigned', as({ onRoute: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE_OR_ASSIGNEE });
    expect(mayTake('close', 'deferred', as({ isRaiser: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE_CLOSES });
    expect(mayTake('close', 'outcome_review', as({ onRoute: true }))).toEqual({ ok: false, reason: ONLY_ACCOUNTABLE });
    expect(mayTake('review_date', 'proposed', as({ onRoute: true }))).toEqual({ ok: false, reason: REVIEW_NOT_YOURS });
    expect(mayTake('handover', 'proposed', as({ onRoute: true }))).toEqual({ ok: false, reason: HANDOVER_NOT_YOURS });
    expect(mayTake('link', 'proposed', as({ isRaiser: true }))).toEqual({ ok: false, reason: LINK_NOT_YOURS });
    expect(mayTake('unlink', 'proposed', as({ onRoute: true }))).toEqual({ ok: false, reason: UNLINK_NOT_YOURS });
    expect(mayTake('reroute', 'proposed', as({ isRaiser: true }))).toEqual({ ok: false, reason: REROUTE_NOT_YOURS });
  });

  it('refuses a takeover or a reroute that depends on the person accountable when whether they can act was not read', () => {
    const unread = { accountableCanAct: true, accountableUnread: true };
    expect(mayTake('handover', 'proposed', as({ onRoute: true, ...unread }))).toEqual({ ok: false, reason: ACCOUNTABLE_UNREAD });
    expect(mayTake('reroute', 'proposed', as({ isRaiser: true, ...unread }))).toEqual({ ok: false, reason: ACCOUNTABLE_UNREAD });
    expect(mayTake('reroute', 'proposed', as({ isSubject: true, ...unread }))).toEqual({ ok: false, reason: ACCOUNTABLE_UNREAD });
    // What does not depend on them goes on: the person accountable and the route are not refused for it.
    expect(mayTake('handover', 'proposed', as({ isAccountable: true, ...unread }))).toEqual({ ok: true, as: 'accountable' });
    expect(mayTake('reroute', 'proposed', as({ onRoute: true, ...unread }))).toEqual({ ok: true, as: 'route' });
    expect(mayTake('approve', 'under_review', as({ onRoute: true, ...unread }))).toEqual({ ok: true, as: 'route' });
    // Somebody with no claim to it is refused as before, never told it could not be checked.
    expect(mayTake('handover', 'proposed', as({ isRaiser: true, ...unread }))).toEqual({ ok: false, reason: HANDOVER_NOT_YOURS });
  });

  it('lets the route hand it on only when the person accountable can no longer act, in any state', () => {
    expect(mayTake('handover', 'proposed', as({ onRoute: true })).ok).toBe(false);
    expect(mayTake('handover', 'proposed', as({ onRoute: true, accountableCanAct: false }))).toEqual({ ok: true, as: 'route' });
    expect(mayTake('handover', 'proposed', as({ isAccountable: true }))).toEqual({ ok: true, as: 'accountable' });
    // A rejected or closed requirement still waits for somebody accountable to close or reopen it.
    for (const st of ['rejected', 'closed']) {
      expect(mayTake('handover', st, as({ isAccountable: true }))).toEqual({ ok: true, as: 'accountable' });
      expect(mayTake('handover', st, as({ onRoute: true, accountableCanAct: false }))).toEqual({ ok: true, as: 'route' });
    }
    expect(mayTake('handover', 'proposed', as({ isRaiser: true, accountableCanAct: false })).ok).toBe(false);
    expect(mayTake('handover', 'proposed', as({ isAssignee: true, accountableCanAct: false })).ok).toBe(false);
  });

  it('lets the route link records and find the route again; only the accountable unlinks or moves the review', () => {
    const r = as({ onRoute: true });
    expect(mayTake('link', 'closed', r)).toEqual({ ok: true, as: 'route' });
    expect(mayTake('link', 'proposed', as({ isRaiser: true })).ok).toBe(false);
    expect(mayTake('link', 'proposed', as({ isAssignee: true })).ok).toBe(false);
    expect(mayTake('reroute', 'proposed', r)).toEqual({ ok: true, as: 'route' });
    expect(mayTake('reroute', 'closed', r)).toEqual({ ok: true, as: 'route' });
    expect(mayTake('unlink', 'proposed', r).ok).toBe(false);
    expect(mayTake('review_date', 'proposed', r).ok).toBe(false);
    expect(mayTake('unlink', 'closed', as({ isAccountable: true }))).toEqual({ ok: true, as: 'accountable' });
    expect(mayTake('review_date', 'closed', as({ isAccountable: true }))).toEqual({ ok: false, reason: 'A requirement that is closed has no review to move.' });
    expect(mayTake('review_date', 'rejected', as({ isAccountable: true })).ok).toBe(false);
    expect(mayTake('erase', 'proposed', as({ isAccountable: true }))).toEqual({ ok: false, reason: 'That is not something a requirement can do.' });
  });

  it('knows whether its route names anybody who could approve it', () => {
    const legs = (ids: (string | null)[]): ResolvedLeg[] => ids.map((e, i) => ({ leg: i === 0 ? 'unit_authority' : 'hr_desk', employeeId: e, userId: null, name: e ? 'Someone' : null, why: e ? null : 'Nobody.' } as ResolvedLeg));
    expect(routeHasApprover(legs([U(1), U(2)]), U(1), null)).toBe(true);
    expect(routeHasApprover(legs([U(1)]), U(1), null)).toBe(false);
    expect(routeHasApprover(legs([U(1), U(9)]), U(1).toUpperCase(), U(9))).toBe(false);
    expect(routeHasApprover(legs([null, null]), U(1), null)).toBe(false);
    expect(routeHasApprover([], U(1), null)).toBe(false);
    expect(routeHasApprover(legs(['not-a-uuid']), U(1), null)).toBe(false);
    expect(NO_APPROVER).toMatch(/^Nobody on its route can approve it yet/);
  });

  it('lets anybody named on it find the route again once the person accountable can no longer act, so it is never stranded', () => {
    expect(mayTake('reroute', 'proposed', as({ isRaiser: true })).ok).toBe(false);
    expect(mayTake('reroute', 'proposed', as({ isRaiser: true, accountableCanAct: false }))).toEqual({ ok: true, as: 'raiser' });
    expect(mayTake('reroute', 'rejected', as({ isAssignee: true, isRaiser: true, accountableCanAct: false }))).toEqual({ ok: true, as: 'assignee' });
    expect(mayTake('reroute', 'proposed', as({ isSubject: true, accountableCanAct: false }))).toEqual({ ok: true, as: 'subject' });
    expect(mayTake('reroute', 'proposed', as({ accountableCanAct: false })).ok).toBe(false);
  });
});

describe('a move and what it needs', () => {
  const row = { status: 'under_review', accountableEmployeeId: U(5), nextReviewOn: '2027-03-20' };
  const move = (over: { [k: string]: unknown }) => cleanMoveInput({ action: 'approve', note: REASON, ...over });

  it('accepts a decision with its reason', () => {
    expect(moveProblems(move({}), row, TODAY)).toEqual([]);
  });

  it('asks a reason for every decision and for reopening, and not for the other steps', () => {
    for (const a of ['approve', 'reject', 'defer']) {
      expect(moveProblems(move({ action: a, note: 'ok', reviewOn: '2027-04-01' }), row, TODAY)).toContain('Say why, in a sentence: a decision on a requirement is recorded with its reason.');
    }
    expect(moveProblems(move({ action: 'reopen', note: '' }), { ...row, status: 'closed' }, TODAY)).toContain('Say why it is being reopened, in a sentence.');
    expect(moveProblems(move({ action: 'verify', note: '' }), row, TODAY)).toEqual([]);
  });

  it('asks when to look again before deferring', () => {
    expect(moveProblems(move({ action: 'defer' }), row, TODAY)).toEqual(['Say when to look at it again.']);
    expect(moveProblems(move({ action: 'defer', reviewOn: '2027-05-01' }), row, TODAY)).toEqual([]);
    expect(moveProblems(move({ action: 'defer', reviewOn: '2027-03-01' }), row, TODAY)).toEqual(['The review date has already passed.']);
  });

  it('asks who carries it out before assigning', () => {
    const approved = { ...row, status: 'approved' };
    expect(moveProblems(move({ action: 'assign', note: '' }), approved, TODAY)).toEqual(['Choose who will carry it out.']);
    expect(moveProblems(move({ action: 'assign', note: '', assigneeId: U(7).toUpperCase() }), approved, TODAY)).toEqual([]);
  });

  it('closes only with an outcome that fits and is written down', () => {
    const p = { ...row, status: 'proposed' };
    expect(moveProblems(move({ action: 'close', note: '' }), p, TODAY)).toEqual([
      'Say how it ended.',
      'Write down the outcome, in a sentence: a requirement closes only with a recorded outcome.',
    ]);
    expect(moveProblems(move({ action: 'close', outcomeKind: 'fulfilled' }), p, TODAY)).toEqual([
      'Only a requirement whose outcome has been reviewed can close as fulfilled.',
    ]);
    expect(moveProblems(move({ action: 'close', outcomeKind: 'withdrawn' }), p, TODAY)).toEqual([]);
    expect(moveProblems(move({ action: 'close', outcomeKind: 'fulfilled' }), { ...row, status: 'outcome_review' }, TODAY)).toEqual([]);
  });

  it('refuses a move the state does not allow, and nothing else is said', () => {
    expect(moveProblems(move({ action: 'fulfil' }), row, TODAY)).toEqual(['A requirement that is under review cannot be moved to fulfilled.']);
    expect(moveProblems(move({ action: 'teleport' }), row, TODAY)).toEqual(['That is not something a requirement can do.']);
  });

  it('keeps an active requirement with somebody accountable and a review date (XXIII-20)', () => {
    expect(moveProblems(move({}), { ...row, accountableEmployeeId: null }, TODAY)).toEqual(['Nobody is accountable for it. Hand it to someone first.']);
    expect(moveProblems(move({ action: 'reopen' }), { status: 'rejected', accountableEmployeeId: U(5), nextReviewOn: null }, TODAY)).toEqual(['Give it a next review date.']);
    expect(moveProblems(move({ action: 'reopen', reviewOn: '2027-04-01' }), { status: 'rejected', accountableEmployeeId: U(5), nextReviewOn: null }, TODAY)).toEqual([]);
    // Settling it needs no review date.
    expect(moveProblems(move({ action: 'reject' }), { ...row, nextReviewOn: null }, TODAY)).toEqual([]);
  });

  it('refuses an overlong reason', () => {
    expect(moveProblems(cleanMoveInput({ action: 'approve', note: REASON + ' ' + 'y'.repeat(REASON_MAX) }), row, TODAY)).toContain('That is longer than ' + REASON_MAX + ' characters.');
  });

  it('leaves the review date given, or the one it had, and none once settled', () => {
    expect(reviewAfter(move({ reviewOn: '2027-04-02' }), row)).toBe('2027-04-02');
    expect(reviewAfter(move({}), row)).toBe('2027-03-20');
    expect(reviewAfter(move({ action: 'reject' }), row)).toBeNull();
    expect(reviewAfter(move({ action: 'close' }), row)).toBeNull();
  });

  it('calls an active requirement past its review date overdue, and a settled one never', () => {
    expect(isOverdue({ status: 'proposed', nextReviewOn: '2027-03-14' }, TODAY)).toBe(true);
    expect(isOverdue({ status: 'proposed', nextReviewOn: TODAY }, TODAY)).toBe(false);
    expect(isOverdue({ status: 'closed', nextReviewOn: '2027-01-01' }, TODAY)).toBe(false);
    expect(isOverdue({ status: 'proposed', nextReviewOn: null }, TODAY)).toBe(false);
  });
});

describe('the route', () => {
  const leg = (l: string, id: string | null, why: string | null = null): ResolvedLeg => ({ leg: l as any, employeeId: id, userId: null, name: id ? 'Person ' + id.slice(-2) : null, why });

  it('keeps each person once, at the first kind that found them, and keeps the kinds that found nobody', () => {
    const r = dedupeRoute([leg('unit_authority', U(5)), leg('hr_desk', U(5).toUpperCase()), leg('learning', null, 'No owner is recorded.'), leg('compliance', 'nope')]);
    expect(r.map((x) => [x.leg, x.employeeId])).toEqual([['unit_authority', U(5)], ['learning', null], ['compliance', null]]);
  });

  it('makes the first person found accountable, or the raiser with the reason', () => {
    expect(firstAccountable([leg('unit_authority', null, 'No reporting manager is recorded for them.'), leg('hr_desk', U(8))], U(1))).toEqual({ employeeId: U(8), viaRoute: true, note: null });
    const none = firstAccountable([leg('unit_authority', null, 'No reporting manager is recorded for them.')], U(1).toUpperCase());
    expect(none.employeeId).toBe(U(1));
    expect(none.viaRoute).toBe(false);
    expect(none.note).toContain('the person who raised it is accountable');
    // Holding it decides nothing: the note says nobody decides it until its route names somebody.
    expect(none.note).toContain('nobody can decide it until the people it goes to are recorded');
    expect(none.note).toContain('Unit authority: No reporting manager is recorded for them.');
  });

  it('passes over somebody on the route who cannot be made accountable, and says so', () => {
    const legs = [leg('unit_authority', U(5)), leg('senior_authority', U(6)), leg('hr_desk', U(7))];
    expect(firstAccountable(legs, U(1), new Set([U(5)]))).toEqual({ employeeId: U(6), viaRoute: true, note: PASSED_OVER_NOTE });
    expect(firstAccountable(legs, U(1), new Set([U(5), U(6)]))).toEqual({ employeeId: U(7), viaRoute: true, note: PASSED_OVER_NOTE });
    expect(firstAccountable(legs, U(1))).toEqual({ employeeId: U(5), viaRoute: true, note: null });
    const all = firstAccountable(legs, U(1), new Set([U(5), U(6), U(7)]));
    expect(all.employeeId).toBe(U(1));
    expect(all.viaRoute).toBe(false);
    expect(all.note).toContain('Nobody on its route could be found who can be made accountable for it');
    expect(all.note).toContain('Unit authority: the person it names cannot be made accountable for it.');
  });

  it('tells who is on it', () => {
    const r = [leg('unit_authority', U(5))];
    expect(onRoute(r, U(5).toUpperCase())).toBe(true);
    expect(onRoute(r, U(6))).toBe(false);
    expect(onRoute(r, null)).toBe(false);
    // A kind that found nobody names nobody: somebody with no id is never on it.
    const gap = [leg('learning', null, 'No owner is recorded.'), leg('hr_desk', U(5))];
    for (const blank of [null, undefined, '', '   ']) expect(onRoute(gap, blank), String(blank)).toBe(false);
  });

  it('reads a stored route back defensively', () => {
    expect(readRoute('[{"leg":"hr_desk","employeeId":"' + U(5) + '","name":"Desk"}]')).toEqual([{ leg: 'hr_desk', employeeId: U(5), userId: null, name: 'Desk', why: null }]);
    expect(readRoute('not json')).toEqual([]);
    expect(readRoute({ leg: 'hr_desk' })).toEqual([]);
    expect(readRoute([{ leg: 'galaxy' }, null, 7, { leg: 'finance', employeeId: 'x', why: 'Nobody.' }])).toEqual([{ leg: 'finance', employeeId: null, userId: null, name: null, why: 'Nobody.' }]);
  });
});

describe('links', () => {
  it('knows the four registers a need may already be held in, and their tables', () => {
    expect(LINK_KINDS).toEqual(['hiring_requisition', 'procurement_request', 'helpdesk_ticket', 'development_plan']);
    expect(LINK_KINDS.map(linkTable)).toEqual(['hiring_requisitions', 'procurement_requests', 'helpdesk_tickets', 'hri_development_plans']);
    for (const k of LINK_KINDS) expect(linkLabel(k)).not.toBe('Record');
    expect(isLinkKind('payslip')).toBe(false);
  });

  it('refuses an unknown kind or an id that is not one', () => {
    expect(linkProblems('payslip', 'x')).toEqual(['Choose what kind of record it is.', 'Give the record by its id.']);
    expect(linkProblems('helpdesk_ticket', U(4).toUpperCase())).toEqual([]);
  });
});

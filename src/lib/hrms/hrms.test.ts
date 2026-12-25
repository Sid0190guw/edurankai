// The HRMS engines against the worked examples in the operating procedures (Books 1 and 2). Every
// number asserted here is printed in those books; if one of these fails, the engine is wrong.
import { describe, expect, it } from 'vitest';
import { SEED_ROWS } from './catalogue-seed';
import { buildCatalogue, catalogueErrors, accessDiff, findRole, TITLES_REQUIRING_VALIDATION } from './catalogue';
import { clock, totalSeconds, responseTimes, formatDuration, reconcileReplan, checkTargets, DEFAULT_TARGETS, mergeIntervals } from './time';
import { weekTotals, exampleWeek, panelEffort, panelProblems, reviewerCapacity, pairPanelCapacity, planSlots } from './capacity';
import { weightedSeniority, disagreements, SENIORITY_DIMENSIONS } from './assessment';
import { inclusiveQuartiles, compaRatio, checkAgainstBand, timePay, applyLedger, rupees, type BenchmarkSource } from './pay';
import { checkPreparation, classifyFailure, deadlineEscalation, activePlan, type DeadlineFailure } from './accountability';
import { milestones, statusAt, statusSplitFromMilestones, rate, compareCohorts, waitSummary, dedupeEvents, type StageEvent } from './hiring-analytics';

describe('the starter catalogue', () => {
  const cat = buildCatalogue();
  it('holds 22 roles, skills, duties and features with stable keys and no broken links', () => {
    expect(SEED_ROWS).toHaveLength(22);
    expect(cat.roles.size).toBe(22);
    expect(cat.skills.size).toBe(22);
    expect(cat.duties.size).toBe(22);
    expect(cat.features.size).toBe(22);
    expect(catalogueErrors(cat)).toEqual([]);
  });
  it('is proposed, request-only and unverified: a template is never an entitlement', () => {
    for (const r of cat.roles.values()) { expect(r.status).toBe('proposed'); expect(r.titleCheck).toBe('unverified'); }
    for (const f of cat.features.values()) expect(f.defaultAccess).toBe('request_only');
    expect(TITLES_REQUIRING_VALIDATION).toEqual(['R13', 'R14', 'R15', 'R16', 'R17']);
  });
  it('maps R11 People Operations to the Shift board and R08 HR Analytics to the Dashboard builder', () => {
    const r11 = findRole(cat, 'People Operations')!;
    const r08 = findRole(cat, 'r08')!;
    expect(r11.key).toBe('R11');
    expect(cat.features.get(cat.duties.get(r11.dutyKeys[0])!.featureKeys[0])!.name).toBe('Shift board');
    expect(cat.features.get(cat.duties.get(r08.dutyKeys[0])!.featureKeys[0])!.name).toBe('Dashboard builder');
  });
  it('reports a duty pointing at a feature the catalogue lacks, and a feature that grants by default', () => {
    const broken = buildCatalogue();
    broken.duties.get('D01')!.featureKeys.push('F99');
    broken.features.get('F02')!.defaultAccess = 'granted' as any;
    const errs = catalogueErrors(broken);
    expect(errs.some((e) => e.includes('F99'))).toBe(true);
    expect(errs.some((e) => e.includes('F02'))).toBe(true);
  });
});

describe('the access diff', () => {
  const cat = buildCatalogue();
  const now = '2026-12-25T10:00:00Z';
  it('a duty alone never grants access', () => {
    const [line] = accessDiff(cat, ['D11'], [], [], now);
    expect(line.state).toBe('Request access');
    expect(line.becauseOf).toEqual(['D11']);
  });
  it('shows pending, available, expiring and missing, and ignores revoked or unapproved grants', () => {
    const ok = { featureKey: 'F11', approvedBy: 'Named Approver', purpose: 'Shift cover', validFrom: '2026-12-01T00:00:00Z', validUntil: null, revokedAt: null };
    expect(accessDiff(cat, ['D11'], [], [{ featureKey: 'F11', requestedAt: now, decidedAt: null }], now)[0].state).toBe('Pending approval');
    expect(accessDiff(cat, ['D11'], [ok], [], now)[0].state).toBe('Available');
    expect(accessDiff(cat, ['D11'], [{ ...ok, validUntil: '2026-12-28T00:00:00Z' }], [], now)[0].state).toBe('Expiring');
    expect(accessDiff(cat, ['D11'], [{ ...ok, revokedAt: '2026-12-20T00:00:00Z' }], [], now)[0].state).toBe('Request access');
    expect(accessDiff(cat, ['D11'], [{ ...ok, approvedBy: null }], [], now)[0].state).toBe('Request access');
    expect(accessDiff(cat, ['D11'], [{ ...ok, validUntil: '2026-12-24T00:00:00Z' }], [], now)[0].state).toBe('Request access');
    const c2 = buildCatalogue();
    c2.duties.get('D11')!.featureKeys.push('F77');
    expect(accessDiff(c2, ['D11'], [ok], [], now).find((l) => l.featureKey === 'F77')!.state).toBe('Missing');
  });
});

describe('time, to the second (Book 2 pp. 4, 9, 17)', () => {
  it('separates the elapsed wait from the in-shift response: 21m 20s and 3m 20s', () => {
    const r = responseTimes(clock('11.42.00'), clock('12.03.20'), clock('12.00.00'));
    expect(r.elapsed).toBe(21 * 60 + 20);
    expect(r.inShift).toBe(3 * 60 + 20);
    expect(formatDuration(r.elapsed)).toBe('21m 20s');
    expect(formatDuration(r.inShift)).toBe('3m 20s');
  });
  it('totals 09.00-10.15.30 and 10.30-11.14.30 as 7,200 seconds, and merges overlaps once', () => {
    expect(totalSeconds([{ start: clock('09.00'), end: clock('10.15.30') }, { start: clock('10.30'), end: clock('11.14.30') }])).toBe(7200);
    expect(mergeIntervals([{ start: 0, end: 100 }, { start: 50, end: 150 }])).toEqual([{ start: 0, end: 150 }]);
  });
  it('replans a paused task: 15 + 45 onboarding and 20 cover is 80 minutes, with no missed deadline', () => {
    const r = reconcileReplan([
      { task: 'onboarding', start: clock('14.30'), end: clock('14.45') },
      { task: 'coverage', start: clock('14.45'), end: clock('15.05') },
      { task: 'onboarding', start: clock('15.05'), end: clock('15.50') },
    ], 'onboarding', clock('15.50'), { original: clock('15.30'), revised: clock('15.50'), approvedBy: 'Duty lead' });
    expect(r.byTask.onboarding).toBe(60 * 60);
    expect(r.byTask.coverage).toBe(20 * 60);
    expect(r.active).toBe(80 * 60);
    expect(r.missedDeadline).toBe(false);
    expect(r.originalDue).toBe(clock('15.30'));
    expect(r.revisedDue).toBe(clock('15.50'));
    expect(r.approvedBy).toBe('Duty lead');
  });
  it('an unapproved revision does not move the deadline', () => {
    const r = reconcileReplan([{ task: 'x', start: 0, end: 10 }], 'x', clock('15.50'), { original: clock('15.30'), revised: clock('15.50'), approvedBy: null });
    expect(r.revisedDue).toBeNull();
    expect(r.missedDeadline).toBe(true);
  });
  it('response targets are advisory and measured from shift start', () => {
    expect(DEFAULT_TARGETS.critical).toEqual({ acknowledge: 30, act: 120 });
    expect(DEFAULT_TARGETS.routine).toEqual({ acknowledge: 900, act: 3600 });
    const late = checkTargets('urgent', { receivedAt: clock('11.00'), acknowledgedAt: clock('12.01'), shiftStart: clock('12.00') });
    expect(late.metAcknowledge).toBe(true);
    const miss = checkTargets('critical', { receivedAt: clock('12.10'), acknowledgedAt: clock('12.11'), shiftStart: clock('12.00') });
    expect(miss.metAcknowledge).toBe(false);
    expect(miss.note).toContain('no penalty');
  });
});

describe('capacity (Book 1 pp. 5, 45; Book 2 pp. 5, 19)', () => {
  it('the example week is 12 + 21 + 3 = 36 practical hours and 4 meeting hours', () => {
    const t = weekTotals(exampleWeek());
    expect([t.hiring, t.specialist, t.close, t.practical, t.meetings, t.total].map((m) => m / 60)).toEqual([12, 21, 3, 36, 4, 40]);
  });
  it('panel effort is 50 and 55 person-minutes, 105 in total, never charged to one person', () => {
    const e = panelEffort([{ role: 'HR', prepare: 12, live: 30, score: 8 }, { role: 'Domain expert', prepare: 15, live: 30, score: 10 }]);
    expect(e.perPerson.map((p) => p.minutes)).toEqual([50, 55]);
    expect(e.total).toBe(105);
    expect(e.perPerson.every((p) => p.minutes < e.total)).toBe(true);
    expect(panelEffort([{ role: 'HR', prepare: 20, live: 30, score: 5 }]).perPerson[0].overPreparation).toBe(true);
  });
  it('a panel needs two or three people, a trained HR lead and a subject expert', () => {
    expect(panelProblems([{ role: 'hr' }, { role: 'expert' }])).toEqual([]);
    expect(panelProblems([{ role: 'hr' }, { role: 'other' }]).length).toBe(1);
    expect(panelProblems([{ role: 'hr' }]).length).toBe(2);
  });
  it('two reviewers cover eight; demand of ten leaves two (60 minutes); one absent leaves six; pairs fit four', () => {
    const both = reviewerCapacity({ reviewers: 2, minutesEach: 120, interview: 25, notes: 5, demand: 10 });
    expect([both.perReviewer, both.capacity, both.uncovered, both.shortfallMinutes]).toEqual([4, 8, 2, 60]);
    expect(reviewerCapacity({ reviewers: 1, minutesEach: 120, interview: 25, notes: 5, demand: 10 }).uncovered).toBe(6);
    expect(pairPanelCapacity({ minutesByReviewer: [120, 120], interview: 25, notes: 5 })).toBe(4);
  });
  it('seven 55-minute slots need 385 minutes; 240 fit four complete slots and leave three outstanding', () => {
    const p = planSlots({ count: 7, prepare: 15, live: 30, score: 10, available: 240 });
    expect([p.needed, p.slotMinutes, p.complete, p.outstanding, p.unusedMinutes]).toEqual([385, 55, 4, 3, 20]);
  });
});

describe('evidence-weighted seniority (Book 2 pp. 6-7)', () => {
  const keys = SENIORITY_DIMENSIONS.map((d) => d.key);
  const ratings = Object.fromEntries(keys.map((k, i) => [k, [3, 3, 2, 3, 4, 3, 2, 2, 3][i]])) as any;
  it('ratings 3, 3, 2, 3, 4, 3, 2, 2, 3 give 2.85 out of 4', () => {
    expect(weightedSeniority(ratings)).toEqual({ complete: true, score: 2.85, scoreText: '2.85' });
  });
  it('missing evidence is a follow-up, not a zero', () => {
    const r = weightedSeniority({ ...ratings, depth: 'unverified' });
    expect(r.complete).toBe(false);
    if (!r.complete) { expect(r.unverified).toEqual(['depth']); expect(r.reason).toContain('instead of assigning zero'); }
  });
  it('a two-point difference sends both reviewers back to the evidence', () => {
    expect(disagreements({ depth: 1, impact: 3 }, { depth: 3, impact: 4 })).toEqual(['depth']);
  });
});

describe('benchmarks and pay (Book 2 pp. 8-10, fictional INR)', () => {
  const src = (value: number): BenchmarkSource => ({ url: 'https://example.org/' + value, observedOn: '2026-10-01', currency: 'INR', period: 'hour', sampleSize: 40, confidence: 'medium', value });
  it('400, 450, 500, 550, 600: median 500, middle half 450-550, 380 needs review, 525/500 = 1.05', () => {
    expect(inclusiveQuartiles([400, 450, 500, 550, 600])).toEqual({ q1: 450, median: 500, q3: 550 });
    const c = checkAgainstBand(380, [400, 450, 500, 550, 600].map(src), '2026-12-25');
    expect(c.belowRange).toBe(true);
    expect(c.needsReview).toBe(true);
    expect(checkAgainstBand(500, [400, 450, 500, 550, 600].map(src), '2026-12-25').needsReview).toBe(false);
    expect(compaRatio(525, 500)).toBe(1.05);
  });
  it('refuses a band from too few, mixed or unlinked sources, and flags stale ones', () => {
    expect(() => checkAgainstBand(500, [src(400), src(500)], '2026-12-25')).toThrow();
    expect(() => checkAgainstBand(500, [src(400), src(500), { ...src(600), currency: 'USD' }], '2026-12-25')).toThrow();
    expect(checkAgainstBand(500, [src(400), src(500), { ...src(600), observedOn: '2024-01-01' }], '2026-12-25').stale).toHaveLength(1);
  });
  it('7,200 seconds at INR 480 an hour is INR 960, exactly', () => {
    const t = timePay(7200, 48000);
    expect(t).toEqual({ seconds: 7200, paise: 96000, remainder: 0, exact: true });
    expect(rupees(t.paise)).toBe('INR 960.00');
    expect(timePay(7201, 48000).exact).toBe(false);
  });
  it('960 + 300 award = 1,260; a second T7 nomination adds zero; a 150 wellbeing expense makes 1,410', () => {
    const r = applyLedger([
      { kind: 'time', worker: 'w1', period: '2026-12', basis: 'intervals', category: 'time', paise: 96000 },
      { kind: 'award', worker: 'w1', period: '2026-12', basis: 'T7', category: 'delivery', paise: 30000 },
      { kind: 'award', worker: 'w1', period: '2026-12', basis: 'T7', category: 'delivery', paise: 30000 },
      { kind: 'wellbeing', worker: 'w1', period: '2026-12', basis: 'receipt-1', category: 'allowance', paise: 15000 },
    ]);
    expect(r.duplicates).toHaveLength(1);
    expect(r.totals).toEqual({ time: 96000, award: 30000, wellbeing: 15000 });
    expect(r.totals.time + r.totals.award).toBe(126000);
    expect(r.combined).toBe(141000);
    expect(rupees(r.combined)).toBe('INR 1,410.00');
  });
});

describe('preparation and accountability (Book 2 pp. 23-25)', () => {
  const full = {
    kind: 'blocker' as const, decision: 'Panel for the 15.30 interview; recruiter asked; due 15.10; chair has authority.',
    evidence: ['Both rosters checked 14.45'], attempts: ['Asked the designated backup'], constraints: 'Case access and remaining shift time',
    alternatives: ['Approved cross-product expert'], fallback: 'Cross-product expert', fallbackTrigger: 'No confirmation by 15.05',
    secondFallback: 'Recruiter offers two alternative times', nextOwner: 'Recruiter', nextUpdateAt: '2026-12-25T15:20:00+05:30',
  };
  it('accepts a complete record and returns each gap as a correction', () => {
    expect(checkPreparation(full)).toEqual({ accepted: true, missing: [], completeAfterwards: [] });
    const r = checkPreparation({ ...full, alternatives: [], secondFallback: '' });
    expect(r.accepted).toBe(false);
    expect(r.missing).toHaveLength(2);
  });
  it('a reasoned no-safe-alternative answer is acceptable', () => {
    expect(checkPreparation({ ...full, alternatives: [], noSafeAlternativeReason: 'Only one qualified assessor exists for this level.' }).accepted).toBe(true);
  });
  it('an urgent report is never blocked; the record is completed afterwards', () => {
    const r = checkPreparation({ kind: 'urgent-report' });
    expect(r.accepted).toBe(true);
    expect(r.completeAfterwards.length).toBeGreaterThan(0);
  });
  it('one avoidable failure, one genuine blocker: classified for a human, never sanctioned', () => {
    const base = { hadInstructions: true, hadAccess: true, hadCapacity: true, hadAuthority: true, externalCause: false, reportedInTime: false, preparationUnmet: true };
    const avoidable = classifyFailure(base);
    expect(avoidable.finding).toBe('avoidable-failure');
    expect(avoidable.reviewerNote).toContain('No automatic warning');
    const blocker = classifyFailure({ ...base, hadAccess: false, reportedInTime: true });
    expect(blocker.finding).toBe('genuine-blocker');
    expect(blocker.reviewerNote).toContain('Protected');
  });
  it('the fourth verified unjustified failure triggers a review only inside an approved window', () => {
    const f = (id: string, day: number, extra: Partial<DeadlineFailure> = {}): DeadlineFailure => ({ id, at: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, verified: true, unjustified: true, kind: 'deadline', ...extra });
    const list = [f('a', 2), f('b', 5), f('c', 9), f('d', 12)];
    const window = { from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:59:59Z', approvedBy: 'Head of People' };
    expect(deadlineEscalation(list.slice(0, 3), window).managementReview).toBe(false);
    expect(deadlineEscalation(list, window).managementReview).toBe(true);
    expect(deadlineEscalation(list, null).managementReview).toBe(false);
    expect(deadlineEscalation(list, { ...window, approvedBy: null }).reason).toContain('never assumed');
    expect(deadlineEscalation([...list.slice(0, 3), f('d', 12, { relatedTo: 'c' })], window).counted).toBe(3);
    expect(deadlineEscalation([...list.slice(0, 3), f('d', 12, { kind: 'preparation-gap' })], window).managementReview).toBe(false);
    expect(deadlineEscalation([...list.slice(0, 3), f('d', 12, { unjustified: false })], window).managementReview).toBe(false);
  });
  it('Plan A until 15.00, Plan B until 15.10, then Plan C', () => {
    const steps = [{ name: 'A' as const, deadline: clock('15.00'), action: 'Backup' }, { name: 'B' as const, deadline: clock('15.10'), action: 'Cross-product' }, { name: 'C' as const, deadline: null, action: 'Reschedule' }];
    expect(activePlan(steps, clock('14.50'), null)).toBe('A');
    expect(activePlan(steps, clock('15.05'), null)).toBe('B');
    expect(activePlan(steps, clock('15.11'), null)).toBe('C');
    expect(activePlan(steps, clock('15.11'), 'B')).toBe('done');
  });
});

describe('HR analytics (Book 1 pp. 43-46)', () => {
  it('100 / 60 / 30 / 12 / 9 / 6: 50% screen-to-interview, 75% acceptance, 6% starts; split 40/30/18/3/3/6', () => {
    expect(rate(30, 60).percent).toBe(50);
    expect(rate(9, 12).percent).toBe(75);
    expect(rate(6, 100).percent).toBe(6);
    const split = statusSplitFromMilestones([100, 60, 30, 12, 9, 6]);
    expect(split).toEqual([40, 30, 18, 3, 3, 6]);
    expect(split.reduce((a, b) => a + b, 0)).toBe(100);
    expect(rate(0, 0)).toEqual({ numerator: 0, denominator: 0, percent: null, note: 'no eligible cases' });
  });
  it('cohorts A 80/40/20 and B 120/60/18: screening holds at 50%, interviews fall 50% to 30%', () => {
    const c = compareCohorts({ applications: 80, screened: 40, interviewed: 20 }, { applications: 120, screened: 60, interviewed: 18 });
    expect([c.screenA.percent, c.screenB.percent, c.interviewA.percent, c.interviewB.percent, c.interviewChangePoints]).toEqual([50, 50, 50, 30, -20]);
  });
  it('at a 10.30 cut-off, A is scheduled and B received; C is outside', () => {
    const ev: StageEvent[] = [
      { eventId: 1, appId: 'A', stage: 'received', at: clock('09.00') },
      { eventId: 2, appId: 'A', stage: 'screened', at: clock('10.00') },
      { eventId: 3, appId: 'A', stage: 'interviewed', at: clock('10.00') },
      { eventId: 4, appId: 'B', stage: 'received', at: clock('09.30') },
      { eventId: 5, appId: 'C', stage: 'received', at: clock('11.00') },
      { eventId: 3, appId: 'A', stage: 'interviewed', at: clock('10.00') },
    ];
    const s = statusAt(ev, clock('10.30'));
    expect([...s.keys()].sort()).toEqual(['A', 'B']);
    expect(s.get('A')).toBe('interviewed');
    expect(s.get('B')).toBe('received');
    expect(milestones(ev).received).toBe(3);
    expect(dedupeEvents([...ev, { eventId: 4, appId: 'B', stage: 'screened', at: 1 }]).conflicts).toEqual([4]);
  });
  it('waits of 1, 2, 2, 3 and 12 days: mean 4, median 2', () => {
    expect(waitSummary([1, 2, 2, 3, 12])).toEqual({ mean: 4, median: 2 });
  });
});

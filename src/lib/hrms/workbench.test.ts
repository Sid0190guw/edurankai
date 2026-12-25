// The operating tools page runs these. Each test types what a person would type and expects the
// procedures' worked figure back, or a sentence saying what to fix.
import { describe, expect, it } from 'vitest';
import { TOOLS, runTool, toolInput } from './workbench';

const run = (key: string, values: Record<string, string>) => runTool(key, toolInput(values));
const value = (r: ReturnType<typeof run>, label: string) => r.lines.find((l) => l.label.startsWith(label))?.value;

describe('the operating tools', () => {
  it('every tool has a unique key, a source and at least one field', () => {
    const keys = TOOLS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of TOOLS) { expect(t.source).toMatch(/Book [12]/); expect(t.fields.length).toBeGreaterThan(0); }
  });

  it('response time: 21m 20s waited, 3m 20s in shift', () => {
    const r = run('response', { received: '11.42.00', shift: '12.00.00', ack: '12.03.20', priority: 'urgent' });
    expect(r.ok).toBe(true);
    expect(value(r, 'Waited')).toBe('21m 20s');
    expect(value(r, 'In-shift')).toBe('3m 20s');
  });

  it('a paused task: 1h onboarding, 20m cover, 1h 20m in all, no missed deadline once approved', () => {
    const r = run('replan', { segments: 'onboarding | 14.30 | 14.45\ncoverage | 14.45 | 15.05\nonboarding | 15.05 | 15.50', task: 'onboarding', done: '15.50', due: '15.30', revised: '15.50', approver: 'Duty lead' });
    expect(value(r, 'Active time on onboarding')).toBe('1h');
    expect(value(r, 'Active time on coverage')).toBe('20m');
    expect(value(r, 'All active time')).toBe('1h 20m');
    expect(value(r, 'Missed deadline')).toBe('No');
    const unapproved = run('replan', { segments: 'onboarding | 14.30 | 15.50', task: 'onboarding', done: '15.50', due: '15.30', revised: '15.50' });
    expect(value(unapproved, 'Missed deadline')).toBe('Yes');
    expect(unapproved.notes.join(' ')).toContain('no approver');
  });

  it('slots: 385 minutes needed, 4 complete, 3 outstanding', () => {
    const r = run('slots', { count: '7', prepare: '15', live: '30', score: '10', available: '240' });
    expect(value(r, 'Minutes needed')).toBe('385');
    expect(value(r, 'Complete slots')).toBe('4');
    expect(value(r, 'Outstanding')).toBe('3');
  });

  it('reviewers: capacity 8, 2 uncovered, 60 minutes short, 4 in pairs', () => {
    const r = run('reviewers', { reviewers: '2', minutes: '120', interview: '25', notes: '5', demand: '10' });
    expect([value(r, 'Capacity, single'), value(r, 'Uncovered'), value(r, 'Qualified minutes short'), value(r, 'Capacity when')]).toEqual(['8', '2', '60', '4']);
  });

  it('panel: 50 and 55 minutes, 105 for the organisation, composition meets the standard', () => {
    const r = run('panel', { panel: 'hr | 12 | 30 | 8 | yes | no\nexpert | 15 | 30 | 10 | yes | no' });
    expect(value(r, 'Panellist 1')).toBe('50 minutes');
    expect(value(r, 'Panellist 2')).toBe('55 minutes');
    expect(value(r, 'Organisation cost')).toBe('105 person-minutes');
    expect(value(r, 'Panel composition')).toBe('Meets the standard');
  });

  it('seniority: 2.85 out of 4, and an unverified essential dimension is incomplete', () => {
    const keys = ['depth', 'judgement', 'autonomy', 'impact', 'reliability', 'risk', 'communication', 'mentoring', 'strategy'];
    const ratings = [3, 3, 2, 3, 4, 3, 2, 2, 3];
    const a = Object.fromEntries(keys.map((k, i) => ['a_' + k, String(ratings[i])]));
    expect(value(run('seniority', a), 'Reviewer A')).toBe('2.85 out of 4');
    expect(value(run('seniority', { ...a, a_depth: 'unverified' }), 'Reviewer A')).toContain('Incomplete');
    const b = Object.fromEntries(keys.map((k, i) => ['b_' + k, String(i === 0 ? 1 : ratings[i])]));
    expect(value(run('seniority', { ...a, ...b }), 'Two or more points apart')).toBe('Technical or functional depth');
  });

  it('band: 380 against 400-600 needs a reviewed reason; two sources are refused', () => {
    const src = [400, 450, 500, 550, 600].map((v, i) => `https://example.org/s${i} | 2026-10-01 | INR | hour | ${v}`).join('\n');
    const r = run('band', { sources: src, proposal: '380', today: '2026-12-25' });
    expect([value(r, 'Lower quartile'), value(r, 'Median'), value(r, 'Upper quartile')]).toEqual(['450', '500', '550']);
    expect(value(r, 'Proposal')).toBe('Below the middle half');
    expect(value(r, 'Needs a reviewed reason')).toBe('Yes');
    expect(value(run('band', { sources: src, proposal: '525', today: '2026-12-25' }), 'Compa-ratio')).toBe('1.05');
    const two = run('band', { sources: src.split('\n').slice(0, 2).join('\n'), proposal: '500', today: '2026-12-25' });
    expect(two.ok).toBe(false);
    expect(two.error).toContain('three');
  });

  it('time pay: 7,200 seconds at INR 480 is INR 960.00, exactly; overlaps count once', () => {
    const r = run('timepay', { intervals: '09.00 | 10.15.30\n10.30 | 11.14.30', rate: '480' });
    expect(value(r, 'Time pay')).toBe('INR 960.00');
    expect(value(r, 'Exact')).toBe('Yes');
    const overlap = run('timepay', { intervals: '09.00 | 10.00\n09.30 | 10.00', rate: '480' });
    expect(value(overlap, 'Time pay')).toBe('INR 480.00');
  });

  it('ledger: the second T7 award is refused; combined INR 1,410.00', () => {
    const r = run('ledger', { lines: 'time | intervals | time | 960\naward | T7 | delivery | 300\naward | T7 | delivery | 300\nwellbeing | receipt 1 | allowance | 150' });
    expect(value(r, 'Refused')).toBe('T7');
    expect(value(r, 'Combined')).toBe('INR 1,410.00');
  });

  it('preparation: an urgent report always goes forward', () => {
    expect(value(run('preparation', { kind: 'urgent-report' }), 'Ready')).toBe('Yes');
    expect(value(run('preparation', { kind: 'blocker' }), 'Ready')).toBe('Not yet');
  });

  it('failure: no access is a genuine blocker; everything present and unreported is for a reviewer', () => {
    const all = { instructions: 'on', access: 'on', capacity: 'on', authority: 'on', unmet: 'on' };
    expect(value(run('failure', { instructions: 'on', capacity: 'on', authority: 'on', reported: 'on' }), 'For the reviewer')).toBe('A genuine blocker');
    const r = run('failure', all);
    expect(value(r, 'For the reviewer')).toBe('Possibly avoidable');
    expect(r.notes.join(' ')).toContain('No automatic warning');
  });

  it('escalation: four verified failures need an approved window before anything is due', () => {
    const failures = ['a | 2026-12-02', 'b | 2026-12-05', 'c | 2026-12-09', 'd | 2026-12-12'].map((l) => l + ' | yes | yes | deadline').join('\n');
    expect(value(run('escalation', { failures, from: '2026-12-01', to: '2026-12-31', approver: 'Head of People' }), 'Management review due')).toBe('Yes');
    expect(value(run('escalation', { failures, from: '2026-12-01', to: '2026-12-31' }), 'Management review due')).toBe('No');
  });

  it('ladder, funnel, cohorts and waits', () => {
    expect(value(run('ladder', { a: '15.00', b: '15.10', now: '15.05' }), 'Active')).toBe('Plan B');
    const f = run('funnel', { received: '100', screened: '60', interviewed: '30', offered: '12', accepted: '9', joined: '6' });
    expect(value(f, 'screened to interviewed')).toBe('50% (30 of 60)');
    expect(value(f, 'offered to accepted')).toBe('75% (9 of 12)');
    expect(value(f, 'Received to joined')).toBe('6% (6 of 100)');
    expect(value(f, 'Where everybody is now')).toBe('received 40, screened 30, interviewed 18, offered 3, accepted 3, joined 6');
    const c = run('cohorts', { a_apps: '80', a_screened: '40', a_interviewed: '20', b_apps: '120', b_screened: '60', b_interviewed: '18' });
    expect(value(c, 'Interview change')).toBe('-20 points');
    const w = run('waits', { days: '1, 2, 2, 3, 12' });
    expect([value(w, 'Mean'), value(w, 'Median')]).toEqual(['4 days', '2 days']);
  });

  it('a typo comes back as a sentence, never an exception', () => {
    const r = run('slots', { count: 'seven', prepare: '15', live: '30', score: '10', available: '240' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('whole number');
    expect(run('response', { received: '25.00', shift: '12.00', ack: '12.03' }).error).toContain('not a time');
    expect(run('nope', {}).error).toBe('That tool does not exist.');
  });
});

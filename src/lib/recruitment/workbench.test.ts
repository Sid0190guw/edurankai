// The recruitment tools page runs these: what a recruiter types, and what comes back.
import { describe, expect, it } from 'vitest';
import { TOOLS, runTool } from './workbench';
import { toolInput } from '@/lib/hrms/workbench';

const run = (key: string, v: Record<string, string>) => runTool(key, toolInput(v));
const val = (r: ReturnType<typeof run>, label: string) => r.lines.find((l) => l.label.startsWith(label))?.value;

describe('recruitment tools', () => {
  it('every tool has a unique key and fields', () => {
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length);
    for (const t of TOOLS) expect(t.fields.length).toBeGreaterThan(0);
  });
  it('experience: overlaps merged, 24 verified months meets Associate with criteria met', () => {
    const r = run('experience', {
      items: 'internship | A | 2025-01 | 2025-12 | yes | yes | 40 | https://e.org/a\nproject | B | 2025-06 | 2026-12 | yes | yes | 8 | https://e.org/b',
      level: 'associate', criteria: 'met', asof: '2026-12',
    });
    expect(val(r, 'Verified relevant months')).toBe('24');
    expect(val(r, 'For a reviewer')).toBe('Meets the requirement');
    expect(val(r, 'B')).toBe('19 month(s), 8 h a week, verified');
  });
  it('availability: 37h 30m after breaks, and a mismatch is named', () => {
    const slots = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => d + ' | 09:00 | 17:00').join('\n');
    const breaks = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => d + ' | 13:00 | 13:30').join('\n');
    const base = { joining: '2099-01-11', tz: 'Asia/Kolkata', slots, breaks, commitments: 'None', contribution: 'Reporting and data cleaning from week one.' };
    expect(val(run('availability', { ...base, declared: '37.5' }), 'Each week')).toBe('37h 30m');
    expect(run('availability', { ...base, declared: '40', exact: '40' }).notes.join(' ')).toContain('exactly 40 hours');
  });
  it('package: unpaid is a word; a paid range without sources is held', () => {
    expect(val(run('package', { unpaid: 'on' }), 'Shown first')).toBe('Unpaid');
    const r = run('package', { currency: 'INR', period: 'month', fmin: '45000', fmax: '55000', approver: 'Finance', approved: '2026-12-01' });
    expect(val(r, 'Ready to show')).toBe('Not yet');
    expect(r.notes.join(' ')).toContain('three');
    const src = (v: number, c: string) => 'https://example.org/' + v + ' | 2026-11-01 | INR | month | ' + v + ' | ' + c;
    const sourced = { currency: 'INR', period: 'month', fmin: '45000', fmax: '55000', approver: 'Finance', approved: '2026-12-01', review: '2099-06-01' };
    const ok = run('package', { ...sourced, sources: [src(45000, 'high'), src(50000, 'medium'), src(55000, 'high')].join('\n') });
    expect(val(ok, 'Ready to show')).toBe('Yes');
    expect(val(ok, 'Sources')).toBe('3: 2 high, 1 medium, 0 low confidence');
    const low = run('package', { ...sourced, sources: [src(45000, 'low'), src(50000, 'medium'), src(55000, 'high')].join('\n') });
    expect(val(low, 'Ready to show')).toBe('Not yet');
    expect(run('package', { ...sourced, sources: 'https://example.org/1 | 2026-11-01 | INR | month | 45000' }).error).toContain('confidence');
  });
  it('incentive: a plan written after the period started is refused; a valid one pays to the paisa', () => {
    const tasks = 't1 | Report | 60 | Accepted | 2099-01-15 | Lead | none | Rubric\nt2 | Outreach | 40 | Logged | 2099-01-20 | Lead | proportional | Verified';
    expect(val(run('incentive', { defined: '2099-01-05', start: '2099-01-01', pool: '10000', rule: 'Next run', tasks }), 'The plan')).toBe('Not complete');
    const r = run('incentive', { defined: '2098-12-25', start: '2099-01-01', pool: '10000', rule: 'Next run', tasks,
      deliveries: 't1 | 100 | yes | 2099-01-17 | 3 | yes | yes\nt2 | 50 | yes | 2099-01-19 | 0 | no | yes' });
    expect(val(r, 'Variable pay')).toBe('INR 8,000.00');
  });
  it('contract, competency, scenarios, portfolio and acknowledgements', () => {
    expect(val(run('contract', { milestones: 'Design | 50000 | Signed off | 2 | 2099-01-31', settle: '15', independent: 'on' }), 'Ready to offer')).toBe('Yes');
    const c = run('competency', { skills: 'SQL\nStakeholder communication', evidence: 'resume | yes | SQL reports' });
    expect(val(c, 'SQL')).toBe('Verified');
    expect(c.notes.join(' ')).toContain('Tell us about a time');
    expect(run('scenarios', { title: 'Procurement Intern' }).lines[0].value).toContain('three quotes');
    expect(val(run('portfolio-request', { item: 'Repo', reason: 'Review', mode: 'read-only-share', deadline: '2099-01-05', message: 'Send your GitHub password' }), 'Ready to send')).toBe('Not yet');
    const s = run('portfolio-status', { item: 'Case', mandatory: 'on', deadline: '2020-01-01', history: '2019-12-01 | requested | | Recruiter\n2019-12-05 | technical-issue | link 404 | system' });
    expect(val(s, 'A person may reject')).toBe('No');
    expect(run('acknowledgements', {}).lines).toHaveLength(5);
    expect(run('acknowledgements', { variable: 'on' }).lines).toHaveLength(6);
  });
  it('a typo is a sentence, not an exception', () => {
    expect(run('experience', { items: 'job | x | 2020-01 | 2021-01 | yes | yes' }).error).toContain('kind');
  });
});

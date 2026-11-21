import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));

import { leaveAdjustedEnd, awayWeight, isInternType } from '@/lib/hr/completion-rules';
import { additionalRoleProblems, additionalRoleLine, ADDITIONAL_ROLES_DDL, MAX_OPEN_ADDITIONAL } from '@/lib/hr/additional-roles';
import { ACTIVE_STATUSES, activeElsewhereReason } from '@/lib/reapply-eligibility';

describe('internship end moves forward for leave and absence (interns only)', () => {
  it('counts only interns', () => {
    expect(isInternType('Intern')).toBe(true);
    expect(isInternType('Summer internship')).toBe(true);
    expect(isInternType('Full-time')).toBe(false);
    expect(isInternType('International contract')).toBe(false);
  });
  it('adds one day per day away, half a day per half day, rounded up', () => {
    expect(awayWeight('authorised-leave')).toBe(1);
    expect(awayWeight('unauthorised-leave')).toBe(1);
    expect(awayWeight('half-day')).toBe(0.5);
    expect(awayWeight('present')).toBe(0);
    expect(awayWeight('holiday')).toBe(0);
    const r = leaveAdjustedEnd('2026-01-01', '2026-03-31', [
      { date: '2026-01-10', status: 'authorised-leave' },
      { date: '2026-02-03', status: 'unauthorised-leave' },
      { date: '2026-02-04', status: 'half-day' },
      { date: '2025-12-30', status: 'authorised-leave' }, // before the start: not counted
      { date: '2026-01-11', status: 'present' },
    ]);
    expect(r.awayDays).toBe(2.5);
    expect(r.extraDays).toBe(3);
    expect(r.end).toBe('2026-04-03');
  });
  it('counts leave taken inside the extended period, until the end stops moving', () => {
    const r = leaveAdjustedEnd('2026-01-01', '2026-03-31', [
      { date: '2026-03-15', status: 'authorised-leave' },
      { date: '2026-04-01', status: 'authorised-leave' }, // only inside the window once it has moved
      { date: '2026-04-30', status: 'authorised-leave' }, // never inside the window
    ]);
    expect(r.extraDays).toBe(2);
    expect(r.end).toBe('2026-04-02');
  });
  it('leaves the end alone when nobody was away', () => {
    expect(leaveAdjustedEnd('2026-01-01', '2026-03-31', [{ date: '2026-02-01', status: 'present' }])).toEqual({ end: '2026-03-31', extraDays: 0, awayDays: 0 });
  });
  it('is applied by the completion engine to computed intern ends only, never to an end set by hand', () => {
    const src = readFileSync('src/lib/hr/completion-engine.ts', 'utf8');
    expect(src).toMatch(/e\.endSource === 'offer' && !!e\.startDate && !!e\.endDate && isInternType\(e\.employmentType\)/);
    expect(src).toContain('await shiftInternEndsForLeave(list, today)');
  });
});

describe('one active application per person, across all roles', () => {
  it('treats only undecided applications as active', () => {
    expect([...ACTIVE_STATUSES].sort()).toEqual(['interview', 'offer', 'reviewing', 'submitted', 'task_sent']);
    for (const done of ['hired', 'rejected', 'withdrawn']) expect(ACTIVE_STATUSES).not.toContain(done);
  });
  it('tells the applicant which application blocks them and what to do', () => {
    const msg = activeElsewhereReason({ id: 'x', number: 'ERA202600042', roleId: 'r', roleTitle: 'HR Intern', status: 'reviewing', createdAt: '2026-11-01T10:00:00Z' });
    expect(msg).toContain('HR Intern');
    expect(msg).toContain('ERA202600042');
    expect(msg).toMatch(/Only one application can be active at a time/);
    expect(msg).toMatch(/withdraw/);
  });
  it('is enforced on every path that creates an application', () => {
    expect(readFileSync('src/lib/reapply-eligibility.ts', 'utf8')).toMatch(/kind: 'active_elsewhere'/);
    expect(readFileSync('src/pages/apply/step-1.astro', 'utf8')).toContain("Astro.redirect('/apply/active')");
    expect(readFileSync('src/pages/apply/step-6.astro', 'utf8')).toContain('checkReapply');
    expect(readFileSync('src/lib/payment-effects.ts', 'utf8')).toContain('activeApplicationFor');
    expect(readFileSync('src/lib/fee-waiver.ts', 'utf8')).toContain('activeApplicationFor');
    expect(readFileSync('src/pages/admin/applications/new.astro', 'utf8')).toContain('activeApplicationFor');
    expect(readFileSync('src/pages/api/forms/submit.ts', 'utf8')).toMatch(/status::text IN \('submitted', 'reviewing', 'task_sent', 'interview', 'offer'\)/);
  });
});

describe('promotion after an internship', () => {
  const src = readFileSync('src/lib/hr-lifecycle.ts', 'utf8');
  it('lets a finished intern be promoted, and only a finished intern among closed records', () => {
    expect(src).toContain('if (reopens && !/\\bintern(ship)?s?\\b/i.test(');
    expect(src).toContain('Only a finished internship can be promoted into a new role.');
  });
  it('requires the new employment type and checks the new end date', () => {
    expect(src).toContain('Say what this person becomes after the internship');
    expect(src).toContain('The new role cannot end before it takes effect.');
  });
  it('reopens the record and starts a new term when applied', () => {
    expect(src).toMatch(/is_active = CASE WHEN \$\{p\.reopensRecord\} THEN true ELSE is_active END/);
    expect(src).toContain('startNewTerm(p.employeeId, p.newEndDate, actorUserId)');
  });
  it('adds the after-internship columns additively', () => {
    expect(src).toContain('ADD COLUMN IF NOT EXISTS to_employment_type TEXT');
    expect(src).toContain('ADD COLUMN IF NOT EXISTS new_end_date DATE');
    expect(src).toContain('ADD COLUMN IF NOT EXISTS reopens_record BOOLEAN');
  });
});

describe('additional roles (more than one area of contribution)', () => {
  const ok = { employeeId: '00000000-0000-0000-0000-000000000001', title: 'Full-stack Intern', team: 'Engineering', startDate: '2026-09-01', endDate: '', note: '' };
  it('validates the role', () => {
    expect(additionalRoleProblems(ok)).toEqual([]);
    expect(additionalRoleProblems({ ...ok, title: '' }).length).toBe(1);
    expect(additionalRoleProblems({ ...ok, endDate: '2026-08-01' }).join(' ')).toMatch(/cannot end before it starts/);
    expect(MAX_OPEN_ADDITIONAL).toBeGreaterThanOrEqual(2);
  });
  it('writes the experience-letter line with its dates', () => {
    expect(additionalRoleLine({ title: 'Full-stack Intern', team: 'Engineering', startDate: '2026-09-01', endDate: '2026-11-30' }))
      .toBe('Also contributed as Full-stack Intern in the Engineering team, from 1 September 2026 to 30 November 2026');
    expect(additionalRoleLine({ title: 'Design Intern', team: '', startDate: '2026-09-01', endDate: '' })).toBe('Also contributed as Design Intern, since 1 September 2026');
  });
  it('keeps the hand-run SQL identical to the code', () => {
    expect(readFileSync('db/hr-additional-roles-schema.sql', 'utf8')).toContain(ADDITIONAL_ROLES_DDL.trim());
  });
});

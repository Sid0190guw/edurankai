import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/db', () => ({ db: { execute: async () => [] } }));
import { noticeProblems, mayAppeal, appealClosesOn, noticeState, noticeHtml, CONDUCT_DDL, type Notice } from '@/lib/hr/conduct-notices';
import { FLAGS_DDL, BREACH_TYPES } from '@/lib/hr-flags';
import { readFileSync } from 'node:fs';

const ID = '11111111-2222-3333-4444-555555555555';
const good = { employeeId: ID, kind: 'written', breachType: 'late_deliverable', subject: 'Reports not filed', whatHappened: 'No daily report was filed from 1 to 9 December, after a reminder on 3 December.', whatMustChange: 'File a report every working day.', changeBy: '', issuerTitle: 'People Operations' };

describe('a warning must be specific before it can be issued', () => {
  it('accepts a complete one and names what a vague one lacks', () => {
    expect(noticeProblems(good, '2026-12-12')).toEqual([]);
    const p = noticeProblems({ ...good, whatHappened: 'late', breachType: 'made_up', changeBy: '2026-12-01' }, '2026-12-12');
    expect(p.join(' ')).toMatch(/what happened/);
    expect(p.join(' ')).toMatch(/which standard/);
    expect(p.join(' ')).toMatch(/today or later/);
  });
  it('covers publishing an offer letter and controlled-work disclosure', () => {
    expect(BREACH_TYPES.publicised_letter.level).toBe(2);
    expect(BREACH_TYPES.controlled_disclosure.level).toBe(3);
  });
});

describe('the right to appeal', () => {
  const n = { status: 'issued', kind: 'written', appealedAt: '', issuedOn: '2026-12-01', readAt: '2026-12-04T10:00:00Z' } as const;
  it('runs for seven days from opening the notice', () => {
    expect(appealClosesOn(n)).toBe('2026-12-11');
    expect(mayAppeal(n, '2026-12-11')).toBe(true);
    expect(mayAppeal(n, '2026-12-12')).toBe(false);
  });
  it('has not started for a notice nobody has opened', () => {
    expect(mayAppeal({ ...n, readAt: '' }, '2027-02-01')).toBe(true);
  });
  it('does not apply to an advisory note, a withdrawn notice or one already appealed', () => {
    expect(mayAppeal({ ...n, kind: 'advisory' }, '2026-12-05')).toBe(false);
    expect(mayAppeal({ ...n, status: 'withdrawn' }, '2026-12-05')).toBe(false);
    expect(mayAppeal({ ...n, appealedAt: '2026-12-05T00:00:00Z' }, '2026-12-05')).toBe(false);
  });
  it('says where a notice stands', () => {
    expect(noticeState({ status: 'issued', appealOutcome: '', appealedAt: 'x', acknowledgedAt: 'x', readAt: 'x' }).label).toBe('Appeal to decide');
    expect(noticeState({ status: 'issued', appealOutcome: 'overturned', appealedAt: 'x', acknowledgedAt: '', readAt: '' }).label).toBe('Cancelled on appeal');
    expect(noticeState({ status: 'issued', appealOutcome: '', appealedAt: '', acknowledgedAt: '', readAt: '' }).label).toBe('Not opened');
  });
});

describe('the letter and the tables', () => {
  it('escapes what HR typed and tells the person their rights', () => {
    const html = noticeHtml({ ...good, id: ID, ref: 'ERA-WN-2026-AAAAAA', employeeName: '<b>x</b>', subject: '<script>x</script>', status: 'issued', issuedOn: '2026-12-12', issuedByName: 'HR', breachLabel: 'Late', breachLevel: 1, appealOutcome: '', readAt: '' } as unknown as Notice);
    expect(html).not.toMatch(/<script>|<b>x<\/b>/);
    expect(html).toContain('Confirming is not agreeing');
    expect(html).toContain('appeal within 7 days');
  });
  it('the setup button and the hand-run script create both tables', () => {
    const sqlFile = readFileSync('db/hr-conduct-schema.sql', 'utf8');
    expect(sqlFile).toContain(FLAGS_DDL.trim());
    expect(sqlFile).toContain(CONDUCT_DDL.trim());
    expect(readFileSync('src/lib/bootstrap-modules.ts', 'utf8')).toContain("name: 'hr-conduct'");
  });
  it('the person’s pages read and write only their own notices', () => {
    const page = readFileSync('src/pages/portal/employee/conduct/[id].astro', 'utf8');
    expect(page).toContain('got.value.employeeId === ws.employeeId');
    expect(page).toContain('respond(id, ws.employeeId');
  });
});

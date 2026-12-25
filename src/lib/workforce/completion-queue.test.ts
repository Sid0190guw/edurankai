// src/lib/workforce/completion-queue.test.ts — where each internship's or fixed term's completion
// stands on the HR desk, and who may decide it.
import { describe, expect, it } from 'vitest';
import {
  completionQueue, completionState, completionStateText, completionReviewAccess, completionReviewHref, endsText,
  COMPLETION_HORIZON_DAYS, type CompletionState,
} from './completion-queue';
import type { Engagement } from '@/lib/hr/completion-engine';

const EMP = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const OTHER = '7d1e2f3a-4b5c-4d6e-8f70-112233445566';

const eng = (over: Partial<Engagement> = {}): Engagement => ({
  employeeId: EMP, fullName: 'A Person', email: 'a@example.test', designation: 'Talent Acquisition Intern',
  employmentType: 'internship', startDate: '2026-09-01', durationText: '4 months', endDate: '2026-12-31',
  endSource: 'offer', leaveDaysAdded: 0, plannedEndDate: '2026-12-31', daysLeft: 6, leadNotifiedAt: null,
  leadDecision: null, leadNote: null, lorSerial: null, outcome: null, outcomeAt: null, outcomeNote: null,
  certificateSerial: null, criteria: null, ...over,
});

describe('where a completion stands', () => {
  it('reads every state off the engine\'s own fields, outcome first', () => {
    expect(completionState(eng())).toBe('not-asked');
    expect(completionState(eng({ leadNotifiedAt: '2026-12-24' }))).toBe('waiting-lead');
    expect(completionState(eng({ leadNotifiedAt: '2026-12-24', leadDecision: 'approved' }))).toBe('approved');
    expect(completionState(eng({ leadDecision: 'held' }))).toBe('held-by-lead');
    expect(completionState(eng({ leadDecision: 'approved', outcome: 'held' }))).toBe('held-by-hr');
    expect(completionState(eng({ leadDecision: 'held', outcome: 'certificate_issued' }))).toBe('issued');
  });
  it('has a sentence for every state, with no emoji', () => {
    const states: CompletionState[] = ['held-by-hr', 'held-by-lead', 'waiting-lead', 'not-asked', 'approved', 'issued'];
    for (const s of states) {
      expect(completionStateText(s).length).toBeGreaterThan(10);
      expect(/\p{Extended_Pictographic}/u.test(completionStateText(s))).toBe(false);
    }
  });
});

describe('the completion queue on the desk', () => {
  it('lists ends inside the horizon and ones already past, and leaves later ones off', () => {
    const q = completionQueue([
      eng({ employeeId: 'a', fullName: 'Soon', daysLeft: 6 }),
      eng({ employeeId: 'b', fullName: 'Past', daysLeft: -3, endDate: '2026-12-22' }),
      eng({ employeeId: 'c', fullName: 'Later', daysLeft: COMPLETION_HORIZON_DAYS + 1 }),
      eng({ employeeId: 'd', fullName: 'Undated', daysLeft: null, endDate: null }),
    ]);
    expect(q.map((x) => x.fullName).sort()).toEqual(['Past', 'Soon']);
  });
  it('keeps a held completion on the list whatever its date', () => {
    const q = completionQueue([
      eng({ employeeId: 'a', daysLeft: 200, leadDecision: 'held' }),
      eng({ employeeId: 'b', daysLeft: null, endDate: null, outcome: 'held' }),
    ]);
    expect(q.map((x) => x.state)).toEqual(expect.arrayContaining(['held-by-lead', 'held-by-hr']));
    expect(q.every((x) => x.needsSomeone)).toBe(true);
  });
  it('says somebody is needed for a hold, a review due within a week, or an approval past its end with no certificate', () => {
    const q = completionQueue([
      eng({ employeeId: 'a', fullName: 'Due', daysLeft: 5 }),
      eng({ employeeId: 'b', fullName: 'Not yet', daysLeft: 20 }),
      eng({ employeeId: 'c', fullName: 'Approved, past', daysLeft: -2, leadDecision: 'approved' }),
      eng({ employeeId: 'd', fullName: 'Approved, ahead', daysLeft: 3, leadDecision: 'approved' }),
      eng({ employeeId: 'e', fullName: 'Issued', daysLeft: -1, outcome: 'certificate_issued', certificateSerial: 'ERA-C-1' }),
    ]);
    const need = Object.fromEntries(q.map((x) => [x.fullName, x.needsSomeone]));
    expect(need).toEqual({ 'Due': true, 'Not yet': false, 'Approved, past': true, 'Approved, ahead': false, 'Issued': false });
    const past = q.find((x) => x.fullName === 'Approved, past')!;
    expect(past.stateText).toContain('criterion');
  });
  it('orders what needs someone first, issued last, then by end date', () => {
    const q = completionQueue([
      eng({ employeeId: 'a', fullName: 'Issued', daysLeft: -5, outcome: 'certificate_issued' }),
      eng({ employeeId: 'b', fullName: 'Later', daysLeft: 25 }),
      eng({ employeeId: 'c', fullName: 'Sooner', daysLeft: 12 }),
      eng({ employeeId: 'd', fullName: 'Held', daysLeft: 28, leadDecision: 'held' }),
      eng({ employeeId: 'e', fullName: 'Due', daysLeft: 2 }),
    ]);
    expect(q.map((x) => x.fullName)).toEqual(['Due', 'Held', 'Sooner', 'Later', 'Issued']);
  });
  it('carries the serials so the desk can show what was issued', () => {
    const [x] = completionQueue([eng({ outcome: 'certificate_issued', certificateSerial: 'ERA-C-1', lorSerial: 'ERA-L-2' })]);
    expect(x.certificateSerial).toBe('ERA-C-1');
    expect(x.lorSerial).toBe('ERA-L-2');
  });
  it('survives an empty or ragged list', () => {
    expect(completionQueue([])).toEqual([]);
    expect(completionQueue([null as any, eng({ employeeId: '' })])).toEqual([]);
  });
});

describe('the words for an end date', () => {
  it('counts forward, today and back', () => {
    expect(endsText({ endDate: '2026-12-31', daysLeft: 6 })).toBe('Ends in 6 days (2026-12-31)');
    expect(endsText({ endDate: '2026-12-26', daysLeft: 1 })).toBe('Ends in 1 day (2026-12-26)');
    expect(endsText({ endDate: '2026-12-25', daysLeft: 0 })).toBe('Ends today (2026-12-25)');
    expect(endsText({ endDate: '2026-12-22', daysLeft: -3 })).toBe('Ended 3 days ago (2026-12-22)');
    expect(endsText({ endDate: null, daysLeft: null })).toBe('No end date recorded');
  });
  it('links the review page by a lower-cased id', () => {
    expect(completionReviewHref(EMP.toUpperCase())).toBe('/portal/manager/completion/' + EMP);
  });
});

describe('who may review a completion', () => {
  it('lets the lead or the people desk review somebody else\'s', () => {
    for (const [hr, lead] of [[true, false], [false, true], [true, true]] as const) {
      const a = completionReviewAccess({ holdsEmployeeManage: hr, isLead: lead, targetEmployeeId: EMP, self: { kind: 'record', employeeId: OTHER } });
      expect(a).toEqual({ view: true, decide: true, refusal: null });
    }
    const none = completionReviewAccess({ holdsEmployeeManage: true, isLead: false, targetEmployeeId: EMP, self: { kind: 'none' } });
    expect(none.decide).toBe(true);
  });
  it('refuses anybody else', () => {
    const a = completionReviewAccess({ holdsEmployeeManage: false, isLead: false, targetEmployeeId: EMP, self: { kind: 'record', employeeId: OTHER } });
    expect(a.view).toBe(false);
    expect(a.decide).toBe(false);
  });
  it('never lets anybody review their own completion, whatever the case of the id', () => {
    const a = completionReviewAccess({ holdsEmployeeManage: true, isLead: false, targetEmployeeId: EMP.toUpperCase(), self: { kind: 'record', employeeId: EMP } });
    expect(a.view).toBe(false);
    expect(a.decide).toBe(false);
    expect(a.refusal).toContain('your own record');
  });
  it('lets an unconfirmed viewer read but not decide', () => {
    const a = completionReviewAccess({ holdsEmployeeManage: true, isLead: false, targetEmployeeId: EMP, self: { kind: 'unknown' } });
    expect(a.view).toBe(true);
    expect(a.decide).toBe(false);
    expect(a.refusal).toContain('could not be confirmed');
  });
});

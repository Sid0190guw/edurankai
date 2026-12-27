// Tests for the pure half of src/lib/recruitment/vacancy-register.ts: how a row becomes a role, how a
// holder becomes a seat, which requisitions count, and what one vacancy's assessment says. No query
// runs here; the reads are exercised by the pages over a real database.
import { describe, expect, it } from 'vitest';
import { ROLE_CATALOG } from '@/data/role-catalog';
import { HR_SPECIALISATION_LISTINGS } from './internship-terms';
import {
  roleFromRow, holderFromRow, seatOffer, approvedRequisitions, requisitionFromRow, assessVacancy, summarise,
  internshipWeek, coverageRole, textList, numberOrNull, byRole, isPaidRole, type HolderRow, type RegisterRole,
} from './vacancy-register';

const TODAY = '2026-12-25';

function row(over: Record<string, unknown> = {}): any {
  return {
    id: 'r1', slug: 'hr-analytics-intern', title: 'HR Analytics Intern', level: 'Intern', engagement_type: 'Internship',
    duration: '3 Months', department_id: 'people', department_name: 'People', is_open: true,
    deadline_on: null, deadline_passed: false, created_on: '2026-10-01',
    about: 'Work on hiring analytics with the HR team.', responsibilities: ['Reconcile dashboard totals'], skills: ['SQL'],
    eligibility: ['Students in any year'], salary: 'Unpaid', job_status: 'PUBLISHED', openings: 8, no_of_interns: null,
    perks: ['Certificate'], tools: ['Spreadsheets'], deliverables: [], learning_outcomes: ['Reconcile a dashboard'],
    evaluation_criteria: ['Weekly review by the mentor'], collaborates_with: [], reporting_to: 'HR Analytics Lead',
    hours_per_week: null, working_days_per_week: null, project_hours_per_day: null, wellbeing_hours_per_day: null,
    application_fee_amount: null,
    ...over,
  };
}

function holder(over: Partial<HolderRow> = {}): HolderRow {
  return {
    roleId: 'r1', applicationId: 'a' + Math.random().toString(36).slice(2, 8), offerId: 'o1', offerStatus: 'sent',
    expiresOn: null, signedOn: null, withdrawnOn: null, declinedOn: null,
    joinedOn: null, employmentStatus: null, exitOn: null, employed: false,
    ...over,
  };
}

const joined = (over: Partial<HolderRow> = {}) => holder({ offerStatus: 'signed', signedOn: '2026-09-01', employed: true, joinedOn: '2026-09-15', employmentStatus: 'active', ...over });

describe('reading rows', () => {
  it('normalises lists, numbers and the optional columns', () => {
    expect(textList(['a', ' ', null, 'b'])).toEqual(['a', 'b']);
    expect(textList('["x","y"]')).toEqual(['x', 'y']);
    expect(textList('plain')).toEqual(['plain']);
    expect(textList(null)).toEqual([]);
    expect(numberOrNull('40.00')).toBe(40);
    expect(numberOrNull('')).toBeNull();
    const r = roleFromRow(row({ openings: '8', no_of_interns: 0, is_open: 't' }));
    expect(r.openings).toBe(8);
    expect(r.noOfInterns).toBeNull();
    expect(r.isOpen).toBe(true);
    expect(roleFromRow(row({ openings: 2.5 })).openings).toBeNull();
    expect(roleFromRow(row({ openings: null })).openings).toBeNull();
  });

  it('gives coverage only the fields the register has', () => {
    const c = coverageRole(roleFromRow(row()));
    expect(c.reportingTo).toBe('HR Analytics Lead');
    expect(c.licences).toBeUndefined();
  });

  it('groups by role', () => {
    const m = byRole([holder({ roleId: 'x' }), holder({ roleId: 'y' }), holder({ roleId: 'x' })]);
    expect(m.get('x')!.length).toBe(2);
  });
});

describe('a holder as a seat', () => {
  it('joined, not yet joined, left early and finished', () => {
    expect(seatOffer(joined(), TODAY).joinedAt).toBe('2026-09-15');
    const future = seatOffer(joined({ joinedOn: '2027-01-10' }), TODAY);
    expect(future.joinedAt).toBeNull();
    expect(future.status).toBe('signed');
    const resigned = seatOffer(joined({ employmentStatus: 'Resigned', exitOn: '2026-11-01' }), TODAY);
    expect(resigned.leftEarlyAt).toBe('2026-11-01');
    const completed = seatOffer(joined({ employmentStatus: 'completed', exitOn: '2026-12-15' }), TODAY);
    expect(completed.leftEarlyAt).toBeNull();
    expect(completed.joinedAt).toBe('2026-09-15');
  });

  it('a direct hire with no offer letter still holds a seat', () => {
    const s = seatOffer(holder({ offerId: null, offerStatus: null, employed: true, joinedOn: null, employmentStatus: 'active' }), TODAY);
    expect(s.joinedAt).toBe(TODAY);
    expect(s.status).toBe('signed');
  });

  it('reads the query row shape', () => {
    const h = holderFromRow({ role_id: 'r1', application_id: 'a1', offer_id: null, employed: 't', joining_date: '2026-01-02' });
    expect(h.employed).toBe(true);
    expect(h.offerId).toBeNull();
    expect(holderFromRow({ role_id: 'r1', application_id: 'a1', expiry_date: '2027-01-05' }).expiresOn).toBe('2027-01-05');
    expect(holderFromRow({ role_id: 'r1', application_id: 'a1', expiry_date: '05/01/2027' }).expiresOn).toBeNull();
  });
});

describe('requisitions', () => {
  const q = (over: Record<string, unknown> = {}) => requisitionFromRow({
    id: 'q1', opened_role_id: 'r1', status: 'approved', headcount: 8,
    finance_on: '2026-10-01', finance_by: 'u-finance', leadership_on: '2026-10-02', leadership_by: 'u-lead', ...over,
  });
  it('count only when approved by two different people', () => {
    expect(approvedRequisitions([q()]).length).toBe(1);
    expect(approvedRequisitions([q({ leadership_by: 'u-finance' })]).length).toBe(0);
    expect(approvedRequisitions([q({ status: 'pending_leadership' })]).length).toBe(0);
    expect(approvedRequisitions([q({ headcount: 0 })]).length).toBe(0);
  });
  it('an approved requisition sets the seats and confirms work and budget', () => {
    const v = assessVacancy(roleFromRow(row({ openings: null })), [], [q({ headcount: 6 })], { todayIso: TODAY, hoursRequired: 40 });
    expect(v.seats).toEqual({ total: 6, source: 'requisition' });
    expect(v.confirmations.work).not.toBeNull();
    expect(v.confirmations.budget).not.toBeNull();
    expect(v.gate.blockers).toContain('Nobody has confirmed a supervisor is assigned.');
    expect(v.gate.blockers).not.toContain('Nobody has confirmed the budget.');
  });
});

describe('one vacancy', () => {
  const ctx = { todayIso: TODAY, hoursRequired: 40 };
  it('8 seats and 3 joined leave 5 to fill, whatever else is true', () => {
    const v = assessVacancy(roleFromRow(row()), [joined(), joined(), joined(), holder(), holder({ offerStatus: 'withdrawn' })], [], ctx);
    expect(v.seats).toEqual({ total: 8, source: 'role' });
    expect(v.counts.joined).toBe(3);
    expect(v.counts.reserved).toBe(1);
    expect(v.counts.available).toBe(4);
    expect(v.counts.toFill).toBe(5);
    expect(v.counts.released.withdrawn).toBe(1);
    expect(v.distribution.accepting).toBe('applications');
    expect(v.wouldMove).toBeNull();
  });

  it('no seats recorded is a blocker, not zero', () => {
    const v = assessVacancy(roleFromRow(row({ openings: null })), [], [], ctx);
    expect(v.seats.source).toBe('none');
    expect(v.counts.toFill).toBeNull();
    expect(v.gate.blockers).toContain('No approved headcount.');
    expect(v.offer.ok).toBe(false);
    expect(v.offer.waitlist).toBe(false);
  });

  it('fully reserved goes to the waitlist; every seat joined would fill', () => {
    const r = roleFromRow(row({ openings: 2 }));
    const wait = assessVacancy(r, [joined(), holder()], [], ctx);
    expect(wait.distribution.accepting).toBe('waitlist');
    expect(wait.offer).toEqual(expect.objectContaining({ ok: false, waitlist: true }));
    const full = assessVacancy(r, [joined(), joined()], [], ctx);
    expect(full.wouldMove).toBe('filled');
    expect(full.disagreements.join(' ')).toMatch(/every approved seat has joined/);
    // Every seat joined takes the waitlist too, as the offer pages and Apply do.
    expect(full.distribution.accepting).toBe('waitlist');
  });

  it('with a joiner who finished, the desks say applications, as Apply does', () => {
    const r = roleFromRow(row({ openings: 2 }));
    const v = assessVacancy(r, [joined({ employmentStatus: 'completed', exitOn: '2026-12-15' }), joined()], [], ctx);
    expect(v.counts.available).toBe(0);
    expect(v.finishedJoiners).toBe(1);
    // The assessment passes its count of finished joiners to the desks' line, which then trusts no
    // "every seat held": the joiner may be from an earlier intake, so a person decides.
    expect(v.distribution.accepting).toBe('applications');
    expect(v.distribution.reason).toMatch(/joiner who finished may be from an earlier intake/);
    // The offer page still offers the waitlist, for that person to decide.
    expect(v.offer).toEqual(expect.objectContaining({ ok: false, waitlist: true }));
  });

  it('a passed closing date is where the careers gate and the specification disagree', () => {
    const v = assessVacancy(roleFromRow(row({ deadline_on: '2026-12-01', deadline_passed: true })), [], [], ctx);
    expect(v.liveToday).toBe(false);
    expect(v.status).toBe('open');
    expect(v.distribution.listed).toBe(true);
    expect(v.distribution.validThrough).toBeNull();
    expect(v.disagreements.length).toBe(1);
    expect(v.distribution.attention.join(' ')).toMatch(/closing date has passed/);
  });

  it('checks an internship against the hours it is given, and holds an unpaid one without a lawful basis', () => {
    const r = roleFromRow(row());
    expect(internshipWeek(r).internship).toBe(true);
    const hrs = internshipWeek(r).hoursPerWeek;
    expect(typeof hrs).toBe('number');
    const at40 = assessVacancy(r, [], [], { todayIso: TODAY, hoursRequired: 40 });
    const atPolicy = assessVacancy(r, [], [], { todayIso: TODAY, hoursRequired: hrs! });
    expect(at40.terms!.holds.some((h) => /hours a week/.test(h))).toBe(hrs !== 40);
    expect(atPolicy.terms!.holds.some((h) => /hours a week/.test(h))).toBe(false);
    expect(atPolicy.terms!.holds.some((h) => /lawful basis/.test(h))).toBe(true);
    expect(atPolicy.gate.publishable).toBe(false);
  });

  it('a permanent role carries no internship terms', () => {
    const v = assessVacancy(roleFromRow(row({ slug: 'hr-manager', title: 'HR Manager', level: 'Mid', engagement_type: 'Full-Time' })), [], [], ctx);
    expect(v.internship).toBe(false);
    expect(v.terms).toBeNull();
  });

  it('a paused role is out of distribution and takes no offers', () => {
    const v = assessVacancy(roleFromRow(row({ job_status: 'PAUSED' })), [], [], ctx);
    expect(v.distribution.listed).toBe(false);
    expect(v.offer.ok).toBe(false);
  });

  it('sums a register', () => {
    const list = [
      assessVacancy(roleFromRow(row()), [joined()], [], ctx),
      assessVacancy(roleFromRow(row({ id: 'r2', openings: null })), [], [], ctx),
    ];
    const s = summarise(list);
    expect(s.roles).toBe(2);
    expect(s.withSeats).toBe(1);
    expect(s.seats).toBe(8);
    expect(s.joined).toBe(1);
    expect(s.toFill).toBe(7);
    expect(s.publishable).toBe(0);
    expect(s.blocked).toBe(2);
  });
});

// Narrow helpers the page uses.
describe('the role type stays the reader\'s', () => {
  it('has every field the screens read', () => {
    const r: RegisterRole = roleFromRow(row());
    for (const k of ['openings', 'noOfInterns', 'deadline', 'deadlinePassed', 'jobStatus', 'reportingTo', 'learningOutcomes', 'evaluationCriteria'] as const) {
      expect(k in r).toBe(true);
    }
  });
});

describe('before Apply', () => {
  const ctx = { todayIso: TODAY, hoursRequired: 40 };
  it('an unpaid internship needs responsibilities, a schedule and how the work is judged', () => {
    const v = assessVacancy(roleFromRow(row()), [], [], ctx);
    expect(v.paid).toBe(false);
    expect(v.disclosure.complete).toBe(true);
    const bare = assessVacancy(roleFromRow(row({ evaluation_criteria: [] })), [], [], ctx);
    expect(bare.disclosure.missing.join(' ')).toMatch(/Acceptance criteria/);
    expect(bare.gate.blockers.some((b) => b.startsWith('Before Apply: Acceptance criteria'))).toBe(true);
  });
  it('a paid role needs an approved pay range, which no role stores yet', () => {
    const paidIntern = roleFromRow(row({ slug: 'llm-engineering-intern', title: 'LLM Engineering Intern' }));
    expect(isPaidRole(paidIntern)).toBe(true);
    expect(assessVacancy(paidIntern, [], [], ctx).disclosure.missing).toContain('An approved pay range');
    const salaried = roleFromRow(row({ slug: 'hr-manager', title: 'HR Manager', level: 'Mid', engagement_type: 'Full-Time', salary: 'INR 8 to 12 LPA' }));
    expect(isPaidRole(salaried)).toBe(true);
    const volunteer = roleFromRow(row({ slug: 'community-volunteer', title: 'Community Volunteer', level: 'Junior', engagement_type: 'Volunteer', salary: 'Unpaid: volunteer role' }));
    expect(isPaidRole(volunteer)).toBe(false);
    expect(isPaidRole(roleFromRow(row({ salary: 'INR 20,000 a month' })))).toBe(false);
  });
});

describe('the HR specialisation mapping against the repository catalogue', () => {
  // The catalogue is what /admin/roles imports into the live register (slug kept, never overwritten),
  // so a mapped slug missing from it would point the seat plan at a listing that cannot exist.
  it('every mapped listing is an internship in the people department', () => {
    const bySlug = new Map(ROLE_CATALOG.map((r) => [r.slug, r]));
    for (const [key, m] of Object.entries(HR_SPECIALISATION_LISTINGS)) {
      if (!m) continue;
      const r = bySlug.get(m.slug);
      expect(r, key + ' ' + m.slug).toBeTruthy();
      expect(r!.departmentId, key).toBe('people');
      expect(r!.level, key).toBe('Intern');
    }
  });
  it('the catalogue states 3 to 6 months for each mapped listing', () => {
    const bySlug = new Map(ROLE_CATALOG.map((r) => [r.slug, r]));
    for (const m of Object.values(HR_SPECIALISATION_LISTINGS)) {
      if (!m) continue;
      const v = assessVacancy(roleFromRow(row({ slug: m.slug, title: bySlug.get(m.slug)!.title, duration: bySlug.get(m.slug)!.duration })), [], [], { todayIso: TODAY, hoursRequired: 40 });
      expect(v.terms!.holds.some((h) => /outside three to six months|State the duration/.test(h)), m.slug).toBe(false);
    }
  });
});

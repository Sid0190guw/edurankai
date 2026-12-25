// Tests for the plan /admin/recruitment/specialisations shows before it writes anything: every
// branch of planSpecialisationLine(), the inputs built from the register, and the fingerprint that
// stops a stale plan from being applied. Pure: the database module is replaced so nothing can reach it.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

import { ROLE_CATALOG, type CatalogRole } from '@/data/role-catalog';
import { normTitle } from '@/lib/role-catalog-insert';
import { HR_SPECIALISATION_LISTINGS, SEATS_PER_SPECIALISATION, SPEC_HOURS_PER_WEEK } from './internship-terms';
import { internshipWeek, type RegisterRole, type HolderRow, type LinkedRequisition } from './vacancy-register';
import type { StoredConfirmation } from './store';
import {
  planSpecialisationLine, planSpecialisations, specialisationInputs, catalogueDraft, listingState, planFingerprint,
  summarisePlan, requisitionsAbsent, publishIntent, type PlanLineInput, type PlanContext, type PlanLine,
} from './specialisation-plan';

const TODAY = '2026-12-25';
const RID = '11111111-1111-4111-8111-111111111111';
const cat = (slug: string): CatalogRole => {
  const c = ROLE_CATALOG.find((x) => x.slug === slug);
  if (!c) throw new Error('no catalogue entry ' + slug);
  return c;
};
const ER = cat('employee-relations-intern');
const ctx = (o: Partial<PlanContext> = {}): PlanContext => ({
  todayIso: TODAY, hoursRequired: SPEC_HOURS_PER_WEEK, gateEnforced: false,
  actor: { id: 'u1', name: 'Recruitment lead', authorised: true },
  approvedBy: 'Head of People', reason: 'The owner asked for eight seats per HR specialisation.', ...o,
});
/** A listing that exists: the catalogue's own row, with whatever a test changes. */
const existing = (o: Partial<RegisterRole> = {}, c: CatalogRole = ER): RegisterRole => ({ ...catalogueDraft(c, TODAY), id: RID, department: 'People & Talent', ...o });
const input = (o: Partial<PlanLineInput> = {}): PlanLineInput => ({
  key: 'R13', specialisation: 'Employee Relations', mapping: { slug: ER.slug, match: 'same' }, catalogue: ER,
  role: null, titleClash: null, holders: [], reqs: [], confirmations: [], ...o,
});
const shape = (l: PlanLine) => l.steps.map((s) => s.kind + ':' + s.outcome);
const step = (l: PlanLine, kind: string) => {
  const s = l.steps.find((x) => x.kind === kind);
  if (!s) throw new Error('no step ' + kind);
  return s;
};
const holder = (n: number, o: Partial<HolderRow> = {}): HolderRow => ({
  roleId: RID, applicationId: 'app-' + n, offerId: 'offer-' + n, offerStatus: 'signed', expiresOn: null, signedOn: '2026-10-01',
  withdrawnOn: null, declinedOn: null, joinedOn: '2026-10-15', employmentStatus: 'active', exitOn: null, employed: true, ...o,
});
const reserved = (n: number): HolderRow => holder(n, { offerStatus: 'sent', signedOn: null, joinedOn: null, employmentStatus: null, employed: false, expiresOn: '2027-01-31' });
const confirmation = (kind: StoredConfirmation['kind'], roleId = RID): StoredConfirmation => ({
  id: 'c-' + kind, roleId, kind, note: 'Checked against the approved brief for this listing.', byUserId: 'u2', byName: 'Head of People', at: '2026-12-20T10:00:00Z',
});

describe('a listing that does not exist', () => {
  it('is created as a draft from the catalogue, given eight seats through the desk, and published', () => {
    const l = planSpecialisationLine(input(), ctx());
    expect(shape(l)).toEqual(['create:do', 'mentor:skip', 'reviews:skip', 'seats:do', 'positions:skip', 'publish:do']);
    expect(l.exists).toBe(false);
    expect(l.now.state).toBe('missing');
    expect(step(l, 'create').text).toMatch(/as a draft/);
    expect(step(l, 'mentor').text).toMatch(/Written from the catalogue/);
    // Apply reads the new row back for these three instead of repeating this sentence.
    expect(['mentor', 'reviews', 'positions'].map((k) => !!step(l, k).assumesCreate)).toEqual([true, true, true]);
    expect(step(l, 'seats').intent).toBe('resize');
    expect(step(l, 'publish').intent).toBe('publish');
    // The gate is off: it goes live, and the blockers are named as going into its history.
    expect(step(l, 'publish').text).toMatch(/publication blocker\(s\) written into its history/);
    expect([l.after.state, l.after.seats, l.after.positions, l.after.mentor, l.after.reviews]).toEqual(['live', SEATS_PER_SPECIALISATION, 8, true, true]);
    expect(l.changes).toBe(3);
  });

  it('is never created when another role already has its title', () => {
    const l = planSpecialisationLine(input({ titleClash: { slug: 'employee-relations', title: 'Employee Relations Intern' } }), ctx());
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.steps[0].text).toMatch(/has the same title/);
    expect(l.changes).toBe(0);
  });

  it('is not created when the catalogue has no entry to create it from', () => {
    const l = planSpecialisationLine(input({ catalogue: null }), ctx());
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.steps[0].text).toMatch(/nothing to create it from/);
  });
});

describe('a specialisation without a confirmed listing', () => {
  it('is left alone when nothing is mapped', () => {
    const l = planSpecialisationLine(input({ mapping: null, catalogue: null }), ctx());
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.match).toBe('none');
  });
  it('is left alone when the mapping is only a close match', () => {
    const l = planSpecialisationLine(input({ mapping: { slug: ER.slug, match: 'close' }, role: existing() }), ctx());
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.steps[0].text).toMatch(/close match/);
    expect(l.steps[0].text).toMatch(/until somebody confirms/);
  });
});

describe('a listing that exists', () => {
  it('a draft with nothing filled in: mentor, criteria, seats, positions, then published', () => {
    const l = planSpecialisationLine(input({ role: existing({ reportingTo: null, evaluationCriteria: [], noOfInterns: 10 }) }), ctx());
    expect(shape(l)).toEqual(['mentor:do', 'reviews:do', 'seats:do', 'positions:do', 'publish:do']);
    expect(step(l, 'positions').text).toMatch(/now 10/);
    expect(l.now.state).toBe('draft');
    expect(l.after.state).toBe('live');
  });

  it('never replaces a mentor line or criteria an editor wrote', () => {
    const l = planSpecialisationLine(input({ role: existing({ reportingTo: 'A named mentor', evaluationCriteria: ['Weekly review.'], openings: 8, noOfInterns: 8 }) }), ctx());
    expect(shape(l)).toEqual(['mentor:skip', 'reviews:skip', 'seats:skip', 'positions:skip', 'publish:do']);
    expect(step(l, 'mentor').text).toMatch(/Already set/);
  });

  it('a paused listing is resumed', () => {
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'PAUSED', openings: 8, noOfInterns: 8 }) }), ctx());
    expect(l.now.state).toBe('paused');
    expect(step(l, 'publish')).toMatchObject({ outcome: 'do', intent: 'resume' });
    expect(l.after.state).toBe('live');
  });

  it('a closed listing is reopened, whether closed by status or by the old open switch', () => {
    for (const r of [existing({ jobStatus: 'CLOSED', openings: 8, noOfInterns: 8 }), existing({ jobStatus: null, isOpen: false, openings: 8, noOfInterns: 8 })]) {
      const l = planSpecialisationLine(input({ role: r }), ctx());
      expect(l.now.state).toBe('closed');
      expect(step(l, 'publish')).toMatchObject({ outcome: 'do', intent: 'reopen' });
    }
  });

  it('a filled listing people have joined is not resized or reopened here: a new intake is a new cohort', () => {
    const holders = [1, 2, 3, 4, 5].map((n) => holder(n));
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'FILLED', openings: 5, noOfInterns: 8 }), holders }), ctx());
    expect(l.now.state).toBe('filled');
    expect(step(l, 'seats').outcome).toBe('refused');
    expect(step(l, 'seats').text).toMatch(/^5 person\(s\) have already joined/);
    expect(step(l, 'seats').text).toMatch(/leave 3 for a new intake, not 8/);
    expect(step(l, 'seats').text).toMatch(/new cohort/);
    expect(step(l, 'positions').outcome).toBe('skip');
    expect(step(l, 'publish').outcome).toBe('skip');
    expect(l.after.state).toBe('filled');
    expect(l.changes).toBe(0);
  });

  it('an open listing with past joiners is not resized either, so it is never marked filled from here', () => {
    const holders = [1, 2].map((n) => holder(n));
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'PUBLISHED', isOpen: true, openings: 3, noOfInterns: 3 }), holders }), ctx());
    expect(l.now.state).toBe('live');
    expect(step(l, 'seats').outcome).toBe('refused');
    expect(step(l, 'publish').text).toBe('Already live.');
    expect(l.after.state).toBe('live');
  });

  it('a filled listing that already has eight seats is not reopened from here', () => {
    const holders = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => holder(n));
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'FILLED', openings: 8, noOfInterns: 8 }), holders }), ctx());
    expect(l.now.state).toBe('filled');
    expect(step(l, 'seats').outcome).toBe('skip');
    expect(step(l, 'publish')).toMatchObject({ outcome: 'skip' });
    expect(step(l, 'publish').text).toMatch(/^Filled/);
    expect(l.changes).toBe(0);
  });

  it('a live listing with eight seats has nothing to do', () => {
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'PUBLISHED', isOpen: true, openings: 8, noOfInterns: 8 }) }), ctx());
    expect(shape(l)).toEqual(['mentor:skip', 'reviews:skip', 'seats:skip', 'positions:skip', 'publish:skip']);
    expect(l.changes).toBe(0);
    expect(l.now.state).toBe('live');
  });

  it('an open listing past its closing date is not moved, and says so', () => {
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'PUBLISHED', isOpen: true, openings: 8, noOfInterns: 8, deadline: '2026-12-01', deadlinePassed: true }) }), ctx());
    expect(l.now.state).toBe('unlisted');
    expect(step(l, 'publish').text).toMatch(/closing date has passed/);
    expect(l.changes).toBe(0);
  });

  it('a held listing: nothing on the line changes, not even the mentor line or the criteria', () => {
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'HELD', isOpen: false, openings: 3, noOfInterns: 3, reportingTo: null, evaluationCriteria: [] }) }), ctx());
    expect(l.now.state).toBe('held');
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.steps[0].text).toMatch(/compliance hold/);
    expect(l.steps[0].text).toMatch(/Release the hold/);
    expect(l.changes).toBe(0);
  });

  it('an archived listing is left for a person to restore', () => {
    const l = planSpecialisationLine(input({ role: existing({ jobStatus: 'ARCHIVED', isOpen: false, openings: 8 }) }), ctx());
    expect(shape(l)).toEqual(['line:skip']);
    expect(l.now.state).toBe('archived');
    expect(l.steps[0].text).toMatch(/Restore it on the role editor/);
  });

  it('seats from an approved requisition are never changed here', () => {
    const reqs: LinkedRequisition[] = [{ id: 'q1', roleId: RID, status: 'approved', headcount: 6, financeApprovedOn: '2026-12-01', financeApprover: 'f1', leadershipApprovedOn: '2026-12-02', leadershipApprover: 'l1' }];
    const l = planSpecialisationLine(input({ role: existing({ openings: 8, noOfInterns: 8 }), reqs }), ctx());
    expect(l.now.seatSource).toBe('requisition');
    expect(step(l, 'seats').outcome).toBe('skip');
    expect(step(l, 'seats').text).toMatch(/approved requisition \(6\)/);
    // The careers page would show more positions than the requisition approved: left alone.
    expect(step(l, 'positions').outcome).toBe('skip');
    // And it is not published from here with six: the owner asked for eight.
    expect(step(l, 'publish').outcome).toBe('skip');
    expect(step(l, 'publish').text).toMatch(/Not published from here/);
    expect(l.after.state).toBe('draft');
  });

  it('eight seats from a requisition still let positions follow them', () => {
    const reqs: LinkedRequisition[] = [{ id: 'q1', roleId: RID, status: 'approved', headcount: 8, financeApprovedOn: '2026-12-01', financeApprover: 'f1', leadershipApprovedOn: '2026-12-02', leadershipApprover: 'l1' }];
    const l = planSpecialisationLine(input({ role: existing({ noOfInterns: 4 }), reqs }), ctx());
    expect(step(l, 'seats').outcome).toBe('skip');
    expect(step(l, 'seats').text).toMatch(/from an approved requisition/);
    expect(step(l, 'positions').outcome).toBe('do');
    expect(step(l, 'publish')).toMatchObject({ outcome: 'do', intent: 'publish' });
  });

  it('fewer seats than are already held is refused as the desk refuses it, and nothing is published', () => {
    const holders = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => reserved(n));
    const l = planSpecialisationLine(input({ role: existing({ openings: 12, noOfInterns: 12 }), holders }), ctx());
    expect(step(l, 'seats').outcome).toBe('refused');
    expect(step(l, 'seats').text).toMatch(/^The desk would refuse this: That is fewer seats than are already joined or reserved \(9\)/);
    expect(step(l, 'positions').outcome).toBe('skip');
    expect(step(l, 'publish').outcome).toBe('skip');
    expect(step(l, 'publish').text).toMatch(/Not published from here/);
    expect(summarisePlan([l]).refused).toBe(1);
  });

  it('a person without the permission is refused by the desk itself', () => {
    const l = planSpecialisationLine(input({ role: existing() }), ctx({ actor: { id: 'u1', name: 'Viewer', authorised: false } }));
    expect(step(l, 'seats').outcome).toBe('refused');
    expect(step(l, 'seats').text).toMatch(/Only an authorised admin/);
  });
});

describe('the publication gate', () => {
  it('switched on and not passed: the publication is refused and the listing stays a draft', () => {
    const l = planSpecialisationLine(input({ role: existing({ openings: 8, noOfInterns: 8 }) }), ctx({ gateEnforced: true }));
    expect(step(l, 'publish').outcome).toBe('refused');
    expect(step(l, 'publish').text).toMatch(/^The desk would refuse this: The publication gate is on/);
    expect(l.after.state).toBe('draft');
  });

  it('switched on, every confirmation recorded, but the mentor only promised: still refused, and says why', () => {
    const role = existing({ openings: 8, noOfInterns: 8 });
    const week = internshipWeek(role);
    const confirmations = (['work', 'supervision', 'budget', 'compliance', 'lawful-basis'] as const).map((k) => confirmation(k));
    const l = planSpecialisationLine(input({ role, confirmations }), ctx({ gateEnforced: true, hoursRequired: week.hoursPerWeek || 0 }));
    expect(l.now.blockers).toEqual(['Terms: Name the mentor or supervisor. The listing says one will be appointed, not who.']);
    expect(step(l, 'publish').outcome).toBe('refused');
    expect(l.after.state).toBe('draft');
  });

  it('switched on and passed: it goes live with nothing outstanding', () => {
    const role = existing({ openings: 8, noOfInterns: 8, reportingTo: 'A named mentor in People and Talent' });
    const week = internshipWeek(role);
    expect(week.internship).toBe(true);
    const confirmations = (['work', 'supervision', 'budget', 'compliance', 'lawful-basis'] as const).map((k) => confirmation(k));
    const l = planSpecialisationLine(input({ role, confirmations }), ctx({ gateEnforced: true, hoursRequired: week.hoursPerWeek || 0 }));
    expect(l.now.blockers).toEqual([]);
    expect(step(l, 'publish')).toMatchObject({ outcome: 'do', intent: 'publish' });
    expect(step(l, 'publish').text).toMatch(/passing the publication gate/);
    expect(l.after.state).toBe('live');
  });

  it('switched off with blockers: it goes live and the blockers are named', () => {
    const l = planSpecialisationLine(input({ role: existing({ openings: 8, noOfInterns: 8 }) }), ctx({ gateEnforced: false }));
    expect(l.now.blockers.length).toBeGreaterThan(0);
    expect(step(l, 'publish').outcome).toBe('do');
    expect(step(l, 'publish').text).toContain(l.now.blockers.length + ' publication blocker(s)');
    expect(l.after.blockers.length).toBeGreaterThan(0);
  });
});

describe('the seventeen lines, built from the register', () => {
  const required = Object.keys(HR_SPECIALISATION_LISTINGS).map((key) => ({ key, title: key }));
  const live = (slug: string, i: number): RegisterRole => ({
    ...catalogueDraft(cat(slug), TODAY), id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), jobStatus: 'PUBLISHED', isOpen: true, openings: 8,
  });

  it('every mapped listing that is live with eight seats has nothing left to do; the missing ones are created', () => {
    const slugs = Object.values(HR_SPECIALISATION_LISTINGS).map((m) => m!.slug).filter((s) => s !== 'employee-relations-intern' && s !== 'performance-management-intern');
    const roles = slugs.map((s, i) => live(s, i + 1));
    const inputs = specialisationInputs(required, HR_SPECIALISATION_LISTINGS, ROLE_CATALOG, { roles, holders: [], reqs: [], confirmations: [] }, normTitle);
    const lines = planSpecialisations(inputs, ctx());
    expect(lines).toHaveLength(17);
    const created = lines.filter((l) => l.steps.some((s) => s.kind === 'create'));
    expect(created.map((l) => l.key)).toEqual(['R13', 'R14']);
    for (const l of lines.filter((x) => x.exists)) expect(l.changes).toBe(0);
    // R03 and R15 are close matches: left alone with the reason until the owner confirms them.
    for (const k of ['R03', 'R15']) expect(shape(lines.find((l) => l.key === k)!)).toEqual(['line:skip']);
    const s = summarisePlan(lines);
    expect([s.lines, s.exist, s.live, s.liveAfter]).toEqual([17, 15, 15, 17]);
  });

  it('a role holding the catalogue title under another slug is a clash, by the import\'s own title rule', () => {
    const other: RegisterRole = { ...live('human-resources-intern', 99), slug: 'employee-relations', title: 'Employee Relations Interns' };
    const [l] = specialisationInputs([{ key: 'R13', title: 'Employee Relations' }], HR_SPECIALISATION_LISTINGS, ROLE_CATALOG, { roles: [other], holders: [], reqs: [], confirmations: [] }, normTitle);
    expect(l.role).toBeNull();
    expect(l.titleClash).toEqual({ slug: 'employee-relations', title: 'Employee Relations Interns' });
  });

  it('offers, requisitions and confirmations are given to their own listing only', () => {
    const role = live('human-resources-intern', 1);
    const elsewhere = { ...holder(1), roleId: 'another-role' };
    const [l] = specialisationInputs([{ key: 'R01', title: 'Human Resources' }], HR_SPECIALISATION_LISTINGS, ROLE_CATALOG, {
      roles: [role], holders: [{ ...holder(2), roleId: role.id }, elsewhere], reqs: [], confirmations: [confirmation('work', role.id), confirmation('budget', 'another-role')],
    }, normTitle);
    expect(l.holders.map((h) => h.applicationId)).toEqual(['app-2']);
    expect(l.confirmations.map((c) => c.kind)).toEqual(['work']);
  });
});

describe('the fingerprint', () => {
  it('does not depend on the words typed at Apply, so the plan read is the plan applied', () => {
    const a = planSpecialisationLine(input({ role: existing() }), ctx({ approvedBy: 'the approver named at Apply', reason: 'the reason given at Apply' }));
    const b = planSpecialisationLine(input({ role: existing() }), ctx({ approvedBy: 'Head of People', reason: 'Posting all seventeen listings.' }));
    expect(planFingerprint([a])).toBe(planFingerprint([b]));
  });
  it('changes when anything that decides a step changes', () => {
    const base = planFingerprint([planSpecialisationLine(input({ role: existing({ openings: 7 }) }), ctx())]);
    expect(planFingerprint([planSpecialisationLine(input({ role: existing({ openings: 6 }) }), ctx())])).not.toBe(base);
    expect(planFingerprint([planSpecialisationLine(input({ role: existing({ openings: 7 }) }), ctx({ gateEnforced: true }))])).not.toBe(base);
    expect(planFingerprint([planSpecialisationLine(input({ role: existing({ openings: 7, jobStatus: 'PAUSED' }) }), ctx())])).not.toBe(base);
  });
});

describe('small rules', () => {
  it('names every state the readers know', () => {
    expect(listingState(null)).toBe('missing');
    expect(publishIntent('draft')).toBe('publish');
    expect(publishIntent('paused')).toBe('resume');
    expect(publishIntent('closed')).toBe('reopen');
    expect(publishIntent('filled')).toBe('reopen');
    expect(publishIntent('held')).toBeNull();
    expect(publishIntent('open')).toBeNull();
  });
  it('a requisitions table that was never created is no requisition, not an unknown', () => {
    expect(requisitionsAbsent({ readable: false, reason: 'relation "hiring_requisitions" does not exist' })).toBe(true);
    expect(requisitionsAbsent({ readable: false, reason: 'canceling statement due to statement timeout' })).toBe(false);
    expect(requisitionsAbsent({ readable: true, reason: null })).toBe(false);
  });
  it('the draft a catalogue role becomes is not public and has no seats until the desk sets them', () => {
    const d = catalogueDraft(ER, TODAY);
    expect([d.isOpen, d.jobStatus, d.openings, d.noOfInterns]).toEqual([false, 'DRAFT', null, 8]);
    expect(d.reportingTo).toBeTruthy();
    expect(d.evaluationCriteria.length).toBeGreaterThanOrEqual(2);
  });
});

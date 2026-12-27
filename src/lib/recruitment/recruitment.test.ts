// The recruitment engines against the specification's own rules and figures.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seatCounts, offerState, canReserve, applyAction, autoStatus, distribution, statusFromRole, type SeatOffer, type VacancyState, type Actor } from './seats';
import { summariseExperience, eligibilityFor, levelFromRole, type ExperienceItem } from './experience';
import { checkInternshipTerms, publicationGate, specialisationPlan, HR_SPECIALISATION_LISTINGS, PLATFORM_PROVISIONS, SEATS_PER_SPECIALISATION, type InternshipListing } from './internship-terms';
import { packageProblems, disclosureBeforeApply, planProblems, incentivePayout, contractProblems, payHeadline, type PayPackage, type IncentivePlan } from './compensation';
import { checkAvailability, isTimeZone } from './availability';
import { checkAcknowledgements, requiredTopics, ACK_TEXTS } from './acknowledgements';
import { competenciesFromSkills, matchCompetencies, scenariosFor, alternativeVacancies } from './competency';
import { requestProblems, portfolioStatus } from './portfolio';
import { coverageReport, workTitle, type RoleForCoverage } from './coverage';
import { availableIntents, goesLive } from './desk';

const TODAY = '2026-12-25';
const offer = (id: string, o: Partial<SeatOffer> = {}): SeatOffer => ({ id, status: 'sent', expiresOn: '2027-01-10', signedAt: null, withdrawnAt: null, declinedAt: null, joinedAt: null, leftEarlyAt: null, ...o });
const admin: Actor = { id: 'u1', name: 'Recruitment lead', authorised: true };
const open = (headcount: number): VacancyState => ({ status: 'open', headcount, beforeHold: null, cohort: 1, cohortStartsOn: null });

describe('seats', () => {
  it('8 seats with 3 joined leaves 5 to fill', () => {
    const offers = [1, 2, 3].map((i) => offer('j' + i, { status: 'signed', signedAt: '2026-11-01', joinedAt: '2026-12-01' }));
    const c = seatCounts(8, offers, TODAY);
    expect([c.total, c.joined, c.reserved, c.available, c.toFill]).toEqual([8, 3, 0, 5, 5]);
  });
  it('live and signed offers reserve; drafts do not; expired, withdrawn and declined release', () => {
    const c = seatCounts(8, [
      offer('a'), offer('b', { status: 'signed', signedAt: '2026-12-20' }), offer('c', { status: 'draft' }),
      offer('d', { expiresOn: '2026-12-01' }), offer('e', { withdrawnAt: '2026-12-02' }), offer('f', { status: 'declined' }),
    ], TODAY);
    expect([c.reserved, c.available]).toEqual([2, 6]);
    expect(c.released).toEqual({ expired: 1, withdrawn: 1, declined: 1 });
    expect(offerState(offer('x', { expiresOn: '2026-12-25' }), TODAY)).toBe('sent');
  });
  it('a leaver frees their seat; a completed joiner keeps it', () => {
    const c = seatCounts(2, [offer('a', { joinedAt: '2026-10-01', leftEarlyAt: '2026-11-01' }), offer('b', { joinedAt: '2026-10-01' })], TODAY);
    expect([c.joined, c.toFill]).toEqual([1, 1]);
  });
  it('the last seat can be reserved once; the next candidate is offered the waitlist', () => {
    const one = seatCounts(1, [], TODAY);
    expect(canReserve('open', one).ok).toBe(true);
    const taken = seatCounts(1, [offer('a')], TODAY);
    const r = canReserve('open', taken);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.waitlist).toBe(true);
    expect(taken.fullyReserved).toBe(true);
    const none = canReserve('open', seatCounts(null, [], TODAY));
    expect(none.ok).toBe(false);
    expect(canReserve('paused', one).ok).toBe(false);
  });
  it('a double booking is shown, never silently resolved', () => {
    expect(seatCounts(1, [offer('a'), offer('b')], TODAY).overbooked).toBe(true);
  });
});

describe('the vacancy lifecycle', () => {
  const counts = (h: number, joined = 0, reserved = 0) => seatCounts(h, [
    ...Array.from({ length: joined }, (_, i) => offer('j' + i, { joinedAt: '2026-12-01' })),
    ...Array.from({ length: reserved }, (_, i) => offer('r' + i)),
  ], TODAY);
  it('only an authorised admin with a reason closes; the reason is logged', () => {
    expect(applyAction(open(8), { kind: 'close', reason: 'Budget withdrawn' }, { ...admin, authorised: false }, counts(8)).ok).toBe(false);
    expect(applyAction(open(8), { kind: 'close', reason: ' ' }, admin, counts(8)).ok).toBe(false);
    const r = applyAction(open(8), { kind: 'close', reason: 'Budget withdrawn' }, admin, counts(8));
    expect(r.ok && r.event.reason).toBe('Budget withdrawn');
    expect(r.ok && r.next.status).toBe('closed');
  });
  it('time, applications, shortlists and offers never fill or close it; only joiners fill it', () => {
    expect(autoStatus(open(2), counts(2, 0, 2), true).status).toBe('open');
    expect(autoStatus(open(2), counts(2, 1, 1), true).status).toBe('open');
    expect(autoStatus(open(2), counts(2, 2), true).status).toBe('filled');
  });
  it('reopens automatically only for an active approved shortfall, never over a manual closure or a hold', () => {
    const filled = { ...open(2), status: 'filled' as const };
    expect(autoStatus(filled, counts(2, 1), true).status).toBe('open');
    expect(autoStatus(filled, counts(2, 1), false).status).toBe('filled');
    expect(autoStatus({ ...filled, status: 'closed' }, counts(2, 1), true).status).toBe('closed');
    expect(autoStatus({ ...filled, status: 'held' }, counts(2, 1), true).status).toBe('held');
  });
  it('pause and resume; resize never drops below joined plus reserved and needs an approver', () => {
    const p = applyAction(open(4), { kind: 'pause', reason: 'Mentor on leave' }, admin, counts(4));
    expect(p.ok && p.next.status).toBe('paused');
    const r = applyAction({ ...open(4), status: 'paused' }, { kind: 'resume' }, admin, counts(4));
    expect(r.ok && r.next.status).toBe('open');
    expect(applyAction(open(4), { kind: 'resize', to: 1, reason: 'smaller', approvedBy: 'Finance' }, admin, counts(4, 1, 1)).ok).toBe(false);
    expect(applyAction(open(4), { kind: 'resize', to: 6, reason: 'more work', approvedBy: '' }, admin, counts(4)).ok).toBe(false);
    const g = applyAction({ ...open(2), status: 'filled' }, { kind: 'resize', to: 4, reason: 'second team', approvedBy: 'Finance' }, admin, counts(2, 2));
    expect(g.ok && [g.next.status, g.next.headcount]).toEqual(['open', 4]);
  });
  it('a compliance hold outranks everything until released, and release returns an open vacancy to draft', () => {
    const h = applyAction(open(8), { kind: 'hold', reason: 'Terms under revision' }, admin, counts(8));
    expect(h.ok && h.next.status).toBe('held');
    if (!h.ok) return;
    expect(applyAction(h.next, { kind: 'close', reason: 'x' }, admin, counts(8)).ok).toBe(false);
    const rel = applyAction(h.next, { kind: 'release-hold', reason: 'Terms revised' }, admin, counts(8));
    expect(rel.ok && rel.next.status).toBe('draft');
  });
  it('a new cohort adds approved seats and reopens', () => {
    const c = applyAction({ ...open(8), status: 'filled' }, { kind: 'new-cohort', seats: 8, startsOn: '2027-04-01', reason: 'Spring cohort', approvedBy: 'Head of People' }, admin, counts(8, 8));
    expect(c.ok && [c.next.status, c.next.headcount, c.next.cohort]).toEqual(['open', 16, 2]);
  });
  it('manual reopening needs a shortfall', () => {
    expect(applyAction({ ...open(2), status: 'closed' }, { kind: 'reopen', reason: 'Work resumed' }, admin, counts(2, 1)).ok).toBe(true);
    expect(applyAction({ ...open(2), status: 'filled' }, { kind: 'reopen', reason: 'x' }, admin, counts(2, 2)).ok).toBe(false);
  });
});

describe('distribution', () => {
  it('a closed, paused, filled or held vacancy leaves every active surface', () => {
    for (const status of ['closed', 'paused', 'filled', 'held', 'draft'] as const) {
      const d = distribution({ ...open(8), status }, seatCounts(8, [], TODAY), { publishedAt: '2026-11-01', deadline: null }, TODAY);
      expect([d.listed, d.syndicated, d.accepting]).toEqual([false, false, 'none']);
    }
  });
  it('fully reserved stays listed and takes waitlist entries', () => {
    const d = distribution(open(1), seatCounts(1, [offer('a')], TODAY), { publishedAt: '2026-11-01', deadline: null }, TODAY);
    expect([d.listed, d.accepting]).toEqual([true, 'waitlist']);
  });
  it('an open vacancy whose every seat has joined takes waitlist entries too, until it is marked filled', () => {
    const joinedBoth = seatCounts(2, [offer('a', { joinedAt: '2026-12-01' }), offer('b', { joinedAt: '2026-12-01' })], TODAY);
    expect(joinedBoth.fullyReserved).toBe(false);
    const d = distribution(open(2), joinedBoth, { publishedAt: '2026-11-01', deadline: null }, TODAY);
    expect([d.listed, d.accepting]).toEqual([true, 'waitlist']);
    expect(d.reason).toBe('Open; every seat has joined, so new candidates join the waitlist until the vacancy is marked filled.');
    expect(d.reason).not.toMatch(/available/);
    // The offer pages offer the waitlist for the same counts.
    expect(canReserve('open', joinedBoth)).toMatchObject({ ok: false, waitlist: true });
    // More joiners than seats: still the waitlist, and the double booking is flagged for a person.
    const over = seatCounts(1, [offer('a', { joinedAt: '2026-12-01' }), offer('b', { joinedAt: '2026-12-01' })], TODAY);
    const o = distribution(open(1), over, { publishedAt: '2026-11-01', deadline: null }, TODAY);
    expect(o.accepting).toBe('waitlist');
    expect(o.attention.join(' ')).toMatch(/More people hold seats than there are seats/);
    // One seat still free: applications, as before.
    const one = distribution(open(2), seatCounts(2, [offer('a', { joinedAt: '2026-12-01' })], TODAY), { publishedAt: '2026-11-01', deadline: null }, TODAY);
    expect([one.accepting, one.reason]).toEqual(['applications', 'Open with seats available.']);
  });
  it('with a joiner who finished, every seat counted as held is not trusted: applications are stored as usual, as Apply does', () => {
    const joinedBoth = seatCounts(2, [offer('a', { joinedAt: '2026-12-01' }), offer('b', { joinedAt: '2026-12-01' })], TODAY);
    const d = distribution(open(2), joinedBoth, { publishedAt: '2026-11-01', deadline: null }, TODAY, 1);
    expect([d.listed, d.accepting]).toEqual([true, 'applications']);
    expect(d.reason).toBe('Open; every seat is counted as held, but a joiner who finished may be from an earlier intake, so new applications are stored as usual and a person decides whether a seat is free.');
    // The same for every seat held by a joiner and a live offer.
    const mixed = seatCounts(2, [offer('a', { joinedAt: '2026-12-01' }), offer('b')], TODAY);
    expect(mixed.fullyReserved).toBe(true);
    expect(distribution(open(2), mixed, { publishedAt: '2026-11-01', deadline: null }, TODAY, 1).accepting).toBe('applications');
    expect(distribution(open(2), mixed, { publishedAt: '2026-11-01', deadline: null }, TODAY).accepting).toBe('waitlist');
    // A seat still free is applications whatever has finished.
    const free = seatCounts(3, [offer('a', { joinedAt: '2026-12-01' })], TODAY);
    expect(distribution(open(3), free, { publishedAt: '2026-11-01', deadline: null }, TODAY, 1).reason).toBe('Open with seats available.');
  });
  it('never says seats are available where none are recorded', () => {
    const d = distribution(open(0), seatCounts(null, [], TODAY), { publishedAt: '2026-11-01', deadline: null }, TODAY);
    expect(d.accepting).toBe('applications');
    expect(d.reason).toBe('Open; no seats are recorded, so applications are stored as usual and no seat can be reserved.');
    expect(d.attention).toContain('No approved headcount is recorded.');
  });
  it('a closing date passed: the advice names only what a screen offers, and never the removal of a full vacancy\'s date', () => {
    const NO_SCREEN = 'no screen sets the date yet, and it is never moved automatically.';
    const MARK_FILLED = 'pause it and then resume it to mark it filled (resuming a vacancy whose every seat has joined fills it), or close it';
    const joinedBoth = seatCounts(2, [offer('a', { joinedAt: '2026-12-01' }), offer('b', { joinedAt: '2026-12-01' })], TODAY);
    const d = distribution(open(2), joinedBoth, { publishedAt: '2026-11-01', deadline: '2026-12-01' }, TODAY);
    expect(d.attention).toEqual(['The closing date has passed and every seat has joined; it is not filled on its own while the date has passed. To finish it, ' + MARK_FILLED + '. Another intake needs more seats and a new date, set in the database: ' + NO_SCREEN]);
    // Removing the date would list a full vacancy again, and no single action is "Mark it filled".
    expect(d.attention.join(' ')).not.toMatch(/still to fill|remove|set a new/i);
    expect(d.attention.join(' ')).not.toContain('Mark it filled');
    // The reason on the same card says the waitlist runs until the vacancy is marked filled: the advice says how.
    expect(d.reason).toMatch(/until the vacancy is marked filled/);
    // With a joiner who finished, every seat counted as joined may include an earlier intake: a person decides.
    const finished = distribution(open(2), joinedBoth, { publishedAt: '2026-11-01', deadline: '2026-12-01' }, TODAY, 1);
    expect(finished.attention).toEqual(['The closing date has passed, and every seat is counted as joined, but a joiner who finished may be from an earlier intake, so a person decides whether a seat is free. If none is, ' + MARK_FILLED + '. If one is, add the seats and have the date changed in the database: ' + NO_SCREEN]);
    // It never states as fact that every seat has joined, nor that the date alone holds it back.
    expect(finished.attention.join(' ')).not.toMatch(/passed and every seat has joined|not filled on its own while the date/);
    // With seats still to fill: close it, or the date changed in the database.
    const none = distribution(open(2), seatCounts(2, [], TODAY), { publishedAt: '2026-11-01', deadline: '2026-12-01' }, TODAY);
    expect(none.attention).toEqual(['The closing date has passed while seats are still to fill, so the careers pages no longer list it. Close it, or have the date changed or removed in the database: ' + NO_SCREEN]);
    // With no seats recorded it never says seats are still to fill.
    const unrecorded = distribution(open(0), seatCounts(null, [], TODAY), { publishedAt: '2026-11-01', deadline: '2026-12-01' }, TODAY);
    expect(unrecorded.attention).toEqual(['The closing date has passed, so the careers pages no longer list it. Close it, or have the date changed or removed in the database: ' + NO_SCREEN, 'No approved headcount is recorded.']);
    // Not open: no advice about the date at all.
    expect(distribution({ ...open(2), status: 'paused' }, joinedBoth, { publishedAt: '2026-11-01', deadline: '2026-12-01' }, TODAY).attention).toEqual([]);
  });
  it('the actions that advice names are the ones the desk offers', () => {
    // An open vacancy can be paused and closed; a paused one resumed.
    expect(availableIntents('open', false)).toEqual(expect.arrayContaining(['pause', 'close', 'resize', 'new-cohort']));
    expect(availableIntents('paused', false)).toContain('resume');
    // Resuming a paused vacancy whose every seat has joined fills it, and passes no publication gate.
    const joinedBoth = seatCounts(2, [offer('a', { joinedAt: '2026-12-01' }), offer('b', { joinedAt: '2026-12-01' })], TODAY);
    const paused = applyAction(open(2), { kind: 'pause', reason: 'Every seat has joined' }, admin, joinedBoth);
    expect(paused.ok && paused.next.status).toBe('paused');
    const resumed = applyAction({ ...open(2), status: 'paused' }, { kind: 'resume' }, admin, joinedBoth);
    expect(resumed.ok && resumed.next.status).toBe('filled');
    expect(goesLive('paused', 'filled')).toBe(false);
  });
  it('nothing in the source writes the closing date the careers pages read, as the desks\' advice says', () => {
    // If a screen starts writing roles.application_deadline, the advice "no screen sets the date yet"
    // (distribution() in seats.ts) must change with it.
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = dir + '/' + name;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|astro|mjs|js)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(100);
    const writers = files.filter((p) => {
      const src = readFileSync(p, 'utf8');
      return /application_deadline\s*=(?!=)/i.test(src)
        || /INSERT INTO\s+roles\b[^;]*?application_deadline/is.test(src)
        || /\.(set|values)\(\s*\{[^}]*\bapplicationDeadline\b/s.test(src);
    });
    expect(writers).toEqual([]);
  });
  it('never fakes freshness: the posted date is the record\'s, and a passed deadline is dropped and flagged, not moved', () => {
    const d = distribution(open(8), seatCounts(8, [], TODAY), { publishedAt: '2026-10-02T09:00:00Z', deadline: '2026-12-01' }, TODAY);
    expect(d.datePosted).toBe('2026-10-02');
    expect(d.validThrough).toBeNull();
    expect(d.listed).toBe(true);
    expect(d.attention.join(' ')).toContain('never moved automatically');
  });
  it('reads a status from the live columns', () => {
    expect(statusFromRole({ isOpen: true, jobStatus: 'PUBLISHED' })).toBe('open');
    expect(statusFromRole({ isOpen: true, jobStatus: 'DRAFT' })).toBe('draft');
    expect(statusFromRole({ isOpen: true, jobStatus: 'PENDING_APPROVAL' })).toBe('draft');
    expect(statusFromRole({ isOpen: false })).toBe('closed');
  });
});

describe('experience', () => {
  const item = (id: string, start: string, end: string | null, o: Partial<ExperienceItem> = {}): ExperienceItem => ({
    id, kind: 'internship', title: id, start, end, paid: false, relevant: true, verified: true, hoursPerWeek: 40, evidence: 'https://example.org/' + id, ...o,
  });
  it('merges overlapping months and counts each once', () => {
    const s = summariseExperience([item('a', '2024-01', '2024-12'), item('b', '2024-06', '2025-03', { kind: 'project' })], '2026-12');
    expect(s.verifiedRelevantMonths).toBe(15);
  });
  it('counts unpaid, project, research, freelance and business work alike, and keeps hours separate', () => {
    const s = summariseExperience([
      item('f', '2023-01', '2023-06', { kind: 'freelance', paid: true, hoursPerWeek: 10 }),
      item('r', '2023-07', '2023-12', { kind: 'research', hoursPerWeek: 15 }),
      item('b', '2024-01', '2024-12', { kind: 'business', hoursPerWeek: null }),
    ], '2026-12');
    expect(s.verifiedRelevantMonths).toBe(24);
    expect(s.items.find((i) => i.id === 'f')).toMatchObject({ months: 6, hoursPerWeek: 10 });
  });
  it('routes uncertainty to review instead of counting or dropping it', () => {
    const s = summariseExperience([item('u', '2024-01', '2024-12', { relevant: null }), item('n', '', null), item('v', '2025-01', '2025-12', { verified: false })], '2026-12');
    expect(s.review.map((r) => r.id).sort()).toEqual(['n', 'u', 'v']);
    expect(s.verifiedRelevantMonths).toBe(0);
    expect(s.claimedRelevantMonths).toBe(12);
  });
  it('Assistant prefers 18 months with no minimum; Associate needs 24 verified months and approved criteria', () => {
    const ten = summariseExperience([item('a', '2026-03', '2026-12')], '2026-12');
    expect(eligibilityFor('assistant', ten, { approvedCriteriaMet: null, requiredLicences: [], heldLicences: [] }).outcome).toBe('eligible');
    expect(eligibilityFor('associate', ten, { approvedCriteriaMet: true, requiredLicences: [], heldLicences: [] }).outcome).toBe('not yet');
    const two = summariseExperience([item('a', '2025-01', '2026-12')], '2026-12');
    expect(two.verifiedRelevantMonths).toBe(24);
    expect(eligibilityFor('associate', two, { approvedCriteriaMet: true, requiredLicences: [], heldLicences: [] }).outcome).toBe('eligible');
    expect(eligibilityFor('associate', two, { approvedCriteriaMet: null, requiredLicences: [], heldLicences: [] }).outcome).toBe('review');
    const claimed = summariseExperience([item('a', '2025-01', '2026-12', { verified: false })], '2026-12');
    expect(eligibilityFor('senior', claimed, { approvedCriteriaMet: true, requiredLicences: [], heldLicences: [] }).outcome).toBe('review');
  });
  it('a required licence is never waived; levels come from the level column, not the title', () => {
    const two = summariseExperience([item('a', '2025-01', '2026-12')], '2026-12');
    expect(eligibilityFor('associate', two, { approvedCriteriaMet: true, requiredLicences: ['Registered nurse'], heldLicences: [] }).outcome).toBe('not yet');
    expect(levelFromRole('Junior')).toBe('assistant');
    expect(levelFromRole('Mid')).toBe('associate');
    expect(levelFromRole('Senior Manager')).toBeNull();
    expect(eligibilityFor('intern', summariseExperience([], '2026-12'), { approvedCriteriaMet: null, requiredLicences: [], heldLicences: [] }).outcome).toBe('eligible');
  });
});

describe('internship terms and publication', () => {
  const good: InternshipListing = {
    slug: 'hr-analytics-intern', title: 'HR Analytics Intern', duration: '3 Months', eligibility: ['Students and recent graduates'],
    prose: ['A certificate of completion is issued.'], hoursPerWeek: 40, mentor: 'HR Analytics lead', learningGoals: ['Build a funnel report'],
    reviews: ['Weekly mentor review'], completionRecord: true, applicationFee: 0, deposit: 0, lawfulBasis: 'Credit-bearing academic internship; recorded by Legal on 2026-12-20',
  };
  it('a compliant listing passes', () => { expect(checkInternshipTerms(good)).toMatchObject({ compliant: true, holds: [], weeks: 13 }); });
  it('holds each incompatible term with an instruction', () => {
    const bad = checkInternshipTerms({ ...good, duration: '8 Months', hoursPerWeek: 36, eligibility: ['2+ years of experience in HR'], prose: ['A full-time job is guaranteed on completion.'], mentor: null, learningGoals: [], applicationFee: 500, deposit: 1000, lawfulBasis: null });
    expect(bad.compliant).toBe(false);
    expect(bad.holds).toHaveLength(9);
    expect(bad.holds.join(' ')).toContain('36 hours a week; the requirement is exactly 40');
  });
  it('the weekly figure is a parameter while the owner decides between 36 and 40', () => {
    expect(checkInternshipTerms({ ...good, hoursPerWeek: 36 }, 36).compliant).toBe(true);
  });
  it('three months and six months are both inside the window', () => {
    expect(checkInternshipTerms({ ...good, duration: '6 months' }).compliant).toBe(true);
    expect(checkInternshipTerms({ ...good, duration: '12 weeks' }).compliant).toBe(false);
  });
  it('the platform provisions point at real pages', () => {
    for (const p of Object.values(PLATFORM_PROVISIONS)) {
      const page = (suffix: string) => existsSync(fileURLToPath(new URL('../../pages' + p.where + suffix, import.meta.url)));
      expect(page('.astro') || page('/index.astro')).toBe(true);
    }
  });
  it('publishes only with work, supervision, budget and compliance confirmed by somebody', () => {
    const c = { by: 'Head of People', at: '2026-12-20', note: '' };
    expect(publicationGate({ work: c, supervision: c, budget: c, compliance: c, headcount: 8, terms: checkInternshipTerms(good) }).publishable).toBe(true);
    const g = publicationGate({ work: null, supervision: c, budget: { ...c, by: '' }, compliance: c, headcount: null, terms: null });
    expect(g.publishable).toBe(false);
    expect(g.blockers).toHaveLength(3);
  });
  it('seventeen HR specialisations mean 136 seats; unmatched and unconfirmed ones are blocked, never invented', () => {
    const required = Array.from({ length: 17 }, (_, i) => ({ key: 'R' + String(i + 1).padStart(2, '0'), title: 'Specialisation ' + (i + 1) }));
    const listings = Object.values(HR_SPECIALISATION_LISTINGS).filter(Boolean).map((m) => ({ slug: m!.slug, title: m!.slug, seats: 8, published: true, blockers: [] }));
    const plan = specialisationPlan(required, HR_SPECIALISATION_LISTINGS, listings);
    expect(plan.seatsRequired).toBe(17 * SEATS_PER_SPECIALISATION);
    expect(plan.seatsRequired).toBe(136);
    // Every specialisation maps to a listing since R13 and R14 got their own (2026-12-25). R03 and R15
    // stay close matches until the owner confirms them, so they are blocked, never published by inference.
    expect(plan.missing).toBe(0);
    expect(plan.blocked).toBe(2);
    expect(plan.published).toBe(15);
    expect(plan.seatsPublished).toBe(120);
    expect(plan.lines.find((l) => l.key === 'R03')!.todo.join(' ')).toMatch(/Confirm that/);
    expect(plan.lines.find((l) => l.key === 'R15')!.todo.join(' ')).toMatch(/Confirm that/);
    const fewer = specialisationPlan(required, HR_SPECIALISATION_LISTINGS, listings.map((l) => ({ ...l, seats: 4 })));
    expect(fewer.published).toBe(0);
    // Once confirmed, all seventeen are published with 136 seats.
    const confirmed = specialisationPlan(required, { ...HR_SPECIALISATION_LISTINGS, R03: { slug: 'technical-recruitment-intern', match: 'same' }, R15: { slug: 'total-rewards-intern', match: 'same' } }, listings);
    expect([confirmed.missing, confirmed.blocked, confirmed.published, confirmed.seatsPublished]).toEqual([0, 0, 17, 136]);
    // An unmapped specialisation is still never given a listing.
    const unsure = specialisationPlan(required, { ...HR_SPECIALISATION_LISTINGS, R13: null }, listings);
    expect([unsure.missing, unsure.blocked, unsure.published, unsure.seatsPublished]).toEqual([1, 2, 14, 112]);
    expect(unsure.lines.find((l) => l.key === 'R13')!.listing).toBeNull();
  });
});

describe('compensation', () => {
  const src = (v: number, observedOn = '2026-10-01') => ({ url: 'https://example.org/' + v, observedOn, currency: 'INR', period: 'month' as const, sampleSize: 30, confidence: 'medium' as const, value: v });
  const paid: PayPackage = {
    unpaid: false, currency: 'INR', period: 'month', fixed: { min: 45000, max: 55000 }, variable: { min: 0, max: 10000 }, commission: null,
    benefits: ['Health cover'], target: 60000, attainableMax: 65000, approvedBy: 'Finance lead', approvedOn: '2026-12-01', reviewBy: '2027-06-01',
    sources: [src(40000), src(45000), src(50000), src(55000), src(60000)],
  };
  it('a complete package with approved, current sources may be shown, with the zero shown', () => {
    expect(packageProblems(paid, TODAY)).toEqual([]);
    expect(payHeadline(paid)).toContain('(can be zero)');
    expect(payHeadline({ ...paid, unpaid: true })).toBe('Unpaid');
  });
  it('holds unsupported, stale, unapproved and inconsistent figures', () => {
    expect(packageProblems({ ...paid, sources: paid.sources.slice(0, 2) }, TODAY).join(' ')).toContain('three');
    expect(packageProblems({ ...paid, sources: paid.sources.map((s) => ({ ...s, observedOn: '2024-06-01' })) }, TODAY).join(' ')).toContain('stale');
    expect(packageProblems({ ...paid, approvedBy: null }, TODAY).join(' ')).toContain('approved');
    expect(packageProblems({ ...paid, attainableMax: 70000 }, TODAY).join(' ')).toContain('attainable maximum');
    expect(packageProblems({ ...paid, reviewBy: '2026-12-01' }, TODAY).join(' ')).toContain('due for review');
  });
  it('before Apply: responsibilities, schedule, acceptance criteria and an approved range for a paid role', () => {
    expect(disclosureBeforeApply({ responsibilities: ['x'], schedule: 'Mon to Sat', acceptanceCriteria: ['y'], paid: true, pay: paid }, TODAY).complete).toBe(true);
    const d = disclosureBeforeApply({ responsibilities: [], schedule: null, acceptanceCriteria: [], paid: true, pay: null }, TODAY);
    expect(d.missing).toHaveLength(4);
  });
  const plan: IncentivePlan = {
    definedOn: '2026-11-25', periodStart: '2026-12-01', poolPaise: 1000000, payoutRule: 'Paid with the next pay run after review.',
    tasks: [
      { key: 't1', title: 'Report', weight: 60, evidence: 'Report accepted', deadline: '2026-12-15', reviewer: 'Lead', partialCredit: 'none', qualityRule: 'Meets the rubric.' },
      { key: 't2', title: 'Outreach', weight: 40, evidence: 'Logged contacts', deadline: '2026-12-20', reviewer: 'Lead', partialCredit: 'proportional', qualityRule: 'Each contact verified.' },
    ],
  };
  it('a plan is set in advance with weights, evidence, deadlines, reviewer and rules', () => {
    expect(planProblems(plan)).toEqual([]);
    expect(planProblems({ ...plan, definedOn: '2026-12-05' }).join(' ')).toContain('in advance');
    expect(planProblems({ ...plan, tasks: [{ ...plan.tasks[0], weight: 50, reviewer: '' }] }).length).toBe(2);
  });
  it('zero qualifying delivery means zero variable pay; partial credit and external delay follow the plan', () => {
    expect(incentivePayout(plan, []).totalPaise).toBe(0);
    const p = incentivePayout(plan, [
      { taskKey: 't1', deliveredPercent: 100, qualityMet: true, deliveredOn: '2026-12-18', externalDelayDays: 3, offSlotResponse: true, reviewerAccepted: true },
      { taskKey: 't2', deliveredPercent: 50, qualityMet: true, deliveredOn: '2026-12-19', externalDelayDays: 0, offSlotResponse: false, reviewerAccepted: true },
    ]);
    expect(p.perTask.map((t) => t.paise)).toEqual([600000, 200000]);
    expect(p.totalPaise).toBe(800000);
    expect(p.perTask[0].reason).toContain('did not reduce anything');
    const late = incentivePayout(plan, [{ taskKey: 't1', deliveredPercent: 100, qualityMet: true, deliveredOn: '2026-12-19', externalDelayDays: 3, offSlotResponse: false, reviewerAccepted: true }]);
    expect(late.perTask[0].paise).toBe(0);
    const pending = incentivePayout(plan, [{ taskKey: 't1', deliveredPercent: 100, qualityMet: true, deliveredOn: '2026-12-10', externalDelayDays: 0, offSlotResponse: false, reviewerAccepted: null }]);
    expect(pending.perTask[0].status).toBe('awaiting review');
  });
  it('an independent contract discloses milestones, acceptance, revisions and settlement', () => {
    expect(contractProblems({ milestones: [{ name: 'Design', feePaise: 5000000, acceptanceCriteria: 'Signed off by the lead', revisionsIncluded: 2, dueOn: '2027-01-31' }], settlementDays: 15, currency: 'INR', controlsOwnHoursAndTools: true })).toEqual([]);
    expect(contractProblems({ milestones: [], settlementDays: null, currency: 'INR', controlsOwnHoursAndTools: false })).toHaveLength(3);
  });
});

describe('availability and acknowledgements', () => {
  const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
  const base = {
    joiningDate: '2027-01-11', timezone: 'Asia/Kolkata',
    slots: week.map((day) => ({ day, start: '09:00', end: '17:00' })),
    breaks: week.map((day) => ({ day, start: '13:00', end: '13:30' })),
    commitments: 'Evening classes on Tuesdays after 18:00.', contribution: 'I can take on reporting and data cleaning from the first week.', declaredHoursPerWeek: 37.5,
  };
  it('totals add up after breaks', () => {
    const r = checkAvailability(base, { todayIso: TODAY, exactHoursPerWeek: 37.5 });
    expect(r).toMatchObject({ ok: true, netMinutesPerWeek: 2250, breakMinutesPerWeek: 150 });
  });
  it('reports mismatches, overlaps, breaks outside slots, a bad zone and a past date', () => {
    const r = checkAvailability({ ...base, joiningDate: '2026-01-01', timezone: 'Mars/Olympus', declaredHoursPerWeek: 40,
      slots: [...base.slots, { day: 'Mon', start: '16:00', end: '18:00' }], breaks: [{ day: 'Sat', start: '10:00', end: '10:30' }] }, { todayIso: TODAY, exactHoursPerWeek: 40 });
    expect(r.ok).toBe(false);
    const all = r.problems.join(' ');
    for (const s of ['past', 'time zone', 'overlap', 'outside your slots', 'You said 40']) expect(all).toContain(s);
    expect(isTimeZone('Europe/Zurich')).toBe(true);
  });
  it('acknowledgements: separate, versioned, ticked on this form, and no blanket consent', () => {
    const shown = '2026-12-25T10:00:00Z';
    const all = requiredTopics({ variablePay: true }).map((t) => ({ topic: t, version: ACK_TEXTS[t].version, acknowledgedAt: '2026-12-25T10:05:00Z' }));
    expect(checkAcknowledgements(all, { variablePay: true }, shown).complete).toBe(true);
    expect(requiredTopics({ variablePay: false })).not.toContain('zero-incentive');
    expect(checkAcknowledgements([{ topic: 'all', version: '1', acknowledgedAt: '2026-12-25T10:05:00Z' }], { variablePay: false }, shown).problems.join(' ')).toContain('no blanket consent');
    const pre = checkAcknowledgements(all.map((a) => ({ ...a, acknowledgedAt: '2026-12-25T09:00:00Z' })), { variablePay: true }, shown);
    expect(pre.complete).toBe(false);
    const old = checkAcknowledgements(all.map((a) => (a.topic === 'duties' ? { ...a, version: 'old' } : a)), { variablePay: true }, shown);
    expect(old.outdated).toEqual(['duties']);
  });
});

describe('competencies, scenarios and alternatives', () => {
  const required = competenciesFromSkills(['SQL', 'Data visualisation', 'Stakeholder communication']);
  it('verified, claimed and missing, with a targeted question for the gap', () => {
    const m = matchCompetencies(required, [
      { id: 'e1', text: 'Built SQL reports for a college fest', source: 'resume', verified: true },
      { id: 'e2', text: 'Data visualisation dashboards in my project', source: 'answer', verified: false },
    ]);
    expect(m.map((x) => x.status)).toEqual(['verified', 'claimed', 'missing']);
    expect(m[2].followUp).toContain('stakeholder communication');
  });
  it('procurement gets the specification\'s scenario; every other role gets four lenses on its own work', () => {
    const p = scenariosFor({ title: 'Procurement Intern', responsibilities: [] });
    expect(p.map((s) => s.prompt).join(' ')).toMatch(/three quotes[\s\S]*supplier is genuine[\s\S]*delivery fails/);
    const o = scenariosFor({ title: 'HR Analytics Intern', responsibilities: ['Build the monthly funnel report.', 'Clean candidate data.', 'Present findings to the HR lead.'] });
    expect(o.map((s) => s.lens)).toEqual(['preparation', 'alternatives', 'contingency', 'escalation']);
    expect(o[0].prompt).toContain('Build the monthly funnel report');
    expect(o.every((s) => s.rubric.length === 4)).toBe(true);
  });
  it('alternative vacancies are explained, never applied, and leave the original alone', () => {
    const alt = alternativeVacancies([{ id: 'e1', text: 'SQL and data visualisation', source: 'resume', verified: true }], [
      { id: 'orig', title: 'Original', skills: ['SQL'], open: true },
      { id: 'b', title: 'Data Analyst Intern', skills: ['SQL', 'Data visualisation', 'Python'], open: true },
      { id: 'c', title: 'Closed role', skills: ['SQL'], open: false },
    ], 'orig');
    expect(alt.map((a) => a.id)).toEqual(['b']);
    expect(alt[0].optedIn).toBe(false);
    expect(alt[0].why).toContain('2 of the 3');
  });
});

describe('portfolio requests', () => {
  it('never asks for a password or any credential', () => {
    const r = requestProblems({ item: 'Analytics dashboard', reason: 'To see the model', mode: 'read-only-share', deadline: '2027-01-05', message: 'Please send your login password so we can look.' }, TODAY);
    expect(r.join(' ')).toContain('Never ask');
    expect(requestProblems({ item: 'Dashboard', reason: 'To see it', mode: 'private-demo', deadline: '2027-01-05', message: 'Could you walk us through it on a call?' }, TODAY)).toEqual([]);
  });
  it('a broken link is a technical issue, never a rejection; a person may reject mandatory evidence only after a correction chance and the deadline', () => {
    const base = { id: 'p1', item: 'Case study', mandatory: true, deadline: '2026-12-20', history: [{ at: '2026-12-10', event: 'requested' as const, note: '', by: 'Recruiter' }] };
    expect(portfolioStatus({ ...base, history: [...base.history, { at: '2026-12-12', event: 'technical-issue', note: 'Link 404', by: 'system' }] }, TODAY).humanMayReject).toBe(false);
    expect(portfolioStatus(base, TODAY).humanMayReject).toBe(false);
    const returned = { ...base, history: [...base.history, { at: '2026-12-12', event: 'returned' as const, note: 'Page 3 missing', by: 'Recruiter' }] };
    expect(portfolioStatus({ ...returned, deadline: '2027-01-05' }, TODAY)).toMatchObject({ humanMayReject: false, remindOn: '2027-01-03' });
    expect(portfolioStatus(returned, TODAY).humanMayReject).toBe(true);
    expect(portfolioStatus({ ...returned, mandatory: false }, TODAY).humanMayReject).toBe(false);
  });
});

describe('coverage', () => {
  const role = (id: string, title: string, o: Partial<RoleForCoverage> = {}): RoleForCoverage => ({
    id, slug: id, title, departmentId: 'people', level: 'Intern', isOpen: true, responsibilities: ['x'], skills: ['y'], tools: [], deliverables: ['d'],
    evaluationCriteria: [], learningOutcomes: [], reportingTo: null, collaboratesWith: [], ...o,
  });
  it('reports each field\'s gaps, and says when the register has nowhere to record a field', () => {
    const r = coverageReport([role('a', 'HR Analytics Intern'), role('b', 'People Ops Intern', { reportingTo: 'Lead', tools: ['Sheets'] })]);
    expect(r.fields.find((f) => f.key === 'supervisor')!.missing).toBe(1);
    expect(r.fields.find((f) => f.key === 'licences')!.missing).toBeNull();
    expect(r.perRole[0].id).toBe('a');
  });
  it('finds the same work at the same level in one department', () => {
    expect(workTitle('Senior HR Analytics Intern (Remote)')).toBe('hr analytics');
    const r = coverageReport([role('a', 'HR Analytics Intern'), role('b', 'HR Analytics Intern (Hybrid)'), role('c', 'HR Analytics Intern', { level: 'Junior' })]);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0].roles.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

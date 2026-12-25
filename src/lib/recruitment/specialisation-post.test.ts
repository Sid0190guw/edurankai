// Tests for Apply on /admin/recruitment/specialisations: the order the steps run in, what each one
// writes through, and that a step that did not go as planned stops what depends on it. The writers
// and readers are replaced with recorders; the planner and the desk's engines are the real ones.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const w = vi.hoisted(() => ({
  roles: new Map<string, any[]>(),
  calls: [] as string[],
  changes: [] as any[],
  audits: [] as any[],
  inserted: [] as any[],
  changeResult: { ok: true } as any,
  mentorResult: null as any,
}));

vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { w.audits.push(a); return { ok: true }; } }));
vi.mock('@/lib/role-products', () => ({ getProductOptions: async () => [] }));
vi.mock('@/lib/role-catalog-insert', async (orig) => {
  const real: any = await orig();
  const ok = (changed = true) => ({ ok: true, found: true, changed, columnMissing: false, reason: null });
  return {
    ...real,
    ensureCatalogDepartment: async () => { w.calls.push('department'); return { ok: true, reason: null }; },
    insertCatalogRole: async (c: any, o: any) => { w.calls.push('insert'); w.inserted.push({ slug: c.slug, o }); return { ok: true, id: NEW_ID, problems: [] }; },
    fillReportingTo: async () => { w.calls.push('mentor'); return w.mentorResult || ok(); },
    fillEvaluationCriteria: async () => { w.calls.push('reviews'); return ok(); },
    setNoOfInterns: async () => { w.calls.push('positions'); return ok(); },
  };
});
vi.mock('./vacancy-register', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    // Each read returns the next state queued for that role, or the last one.
    readRoleRegister: async (id?: string) => {
      w.calls.push('read');
      const q = w.roles.get(String(id)) || [];
      const r = q.length > 1 ? q.shift() : q[0];
      return { readable: true, rows: r ? [r] : [], reason: null };
    },
    readSeatHolders: async () => ({ readable: true, joinersReadable: true, rows: [], reason: null }),
    readLinkedRequisitions: async () => ({ readable: false, rows: [], reason: 'relation "hiring_requisitions" does not exist' }),
  };
});
vi.mock('./store', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    readConfirmations: async () => ({ readable: true, tableMissing: false, rows: [], reason: null }),
    readVacancyEvents: async () => ({ readable: true, tableMissing: false, rows: [], reason: null }),
    applyVacancyChange: async (c: any) => { w.calls.push('desk:' + c.event.kind); w.changes.push(c); return w.changeResult; },
  };
});

import { ROLE_CATALOG } from '@/data/role-catalog';
import { SPEC_HOURS_PER_WEEK } from './internship-terms';
import { catalogueDraft, planSpecialisationLine, type PlanLineInput, type PlanContext } from './specialisation-plan';
import { applySpecialisationPlan, summariseResults, type ApplyInput } from './specialisation-post';
import type { RegisterRole } from './vacancy-register';

const NEW_ID = '33333333-3333-4333-8333-333333333333';
const OLD_ID = '44444444-4444-4444-8444-444444444444';
const TODAY = '2026-12-25';
const ER = ROLE_CATALOG.find((c) => c.slug === 'employee-relations-intern')!;
const HR = ROLE_CATALOG.find((c) => c.slug === 'human-resources-intern')!;
const actor = { userId: '22222222-2222-4222-8222-222222222222', name: 'A. Recruiter' };
const planCtx = (o: Partial<PlanContext> = {}): PlanContext => ({
  todayIso: TODAY, hoursRequired: SPEC_HOURS_PER_WEEK, gateEnforced: false, actor: { id: actor.userId, name: actor.name, authorised: true },
  approvedBy: 'Head of People', reason: 'Posting the HR specialisations, eight seats each.', ...o,
});
const lineFor = (o: Partial<PlanLineInput>, ctx = planCtx()) => planSpecialisationLine({
  key: 'R13', specialisation: 'Employee Relations', mapping: { slug: ER.slug, match: 'same' }, catalogue: ER,
  role: null, titleClash: null, holders: [], reqs: [], confirmations: [], ...o,
}, ctx);
const role = (c: typeof ER, id: string, o: Partial<RegisterRole> = {}): RegisterRole => ({ ...catalogueDraft(c, TODAY), id, ...o });
const run = (lines: any[], o: Partial<ApplyInput> = {}) => applySpecialisationPlan({
  lines, catalogue: ROLE_CATALOG, actor, authorised: true, approvedBy: 'Head of People', reason: 'Posting the HR specialisations, eight seats each.',
  gateEnforced: false, ctx: { todayIso: TODAY, hoursRequired: SPEC_HOURS_PER_WEEK }, deadline: Date.now() + 60_000, ...o,
});
const outcomes = (r: { steps: { kind: string; outcome: string }[] }) => r.steps.map((s) => s.kind + ':' + s.outcome);

beforeEach(() => {
  w.roles = new Map();
  w.calls = [];
  w.changes = [];
  w.audits = [];
  w.inserted = [];
  w.changeResult = { ok: true };
  w.mentorResult = null;
});

describe('apply, for a listing that does not exist', () => {
  it('creates a draft, sets eight seats and publishes through the desk, each change audited', async () => {
    const plan = lineFor({});
    // What the role looks like when read before the seat step, then before the publish step.
    w.roles.set(NEW_ID, [role(ER, NEW_ID), role(ER, NEW_ID, { openings: 8 })]);
    const [r] = await run([plan]);
    expect(outcomes(r)).toEqual(['create:done', 'mentor:skipped', 'reviews:skipped', 'seats:done', 'positions:skipped', 'publish:done']);
    expect(r.roleId).toBe(NEW_ID);
    // Created as a draft, its seats left for the desk.
    expect(w.inserted).toEqual([{ slug: ER.slug, o: { draft: true, writeOpenings: false, productOptions: [] } }]);
    expect(w.calls.filter((c) => !c.startsWith('read'))).toEqual(['department', 'insert', 'desk:resize', 'desk:publish']);
    const [seats, publish] = w.changes;
    expect(seats).toMatchObject({ roleId: NEW_ID, expect: { jobStatus: 'DRAFT', isOpen: false, openings: null }, set: { openings: 8 } });
    expect(seats.event.reason).toMatch(/approved by Head of People/);
    expect(seats.event.reason).toContain('[/admin/recruitment/specialisations, R13]');
    expect(publish).toMatchObject({ roleId: NEW_ID, expect: { jobStatus: 'DRAFT', isOpen: false, openings: 8 }, set: { jobStatus: 'PUBLISHED' } });
    expect(publish.event.reason).toMatch(/^Published \[made live with \d+ publication blocker\(s\) outstanding; the gate is not enforced\] Reason given: Posting/);
    expect(w.audits.map((a) => a.action)).toEqual([
      'recruitment.specialisation_post.create', 'recruitment.specialisation_post.seats', 'recruitment.specialisation_post.publish',
    ]);
    expect(w.audits.every((a) => a.entity === 'role' && a.entityId === NEW_ID && a.userId === actor.userId)).toBe(true);
    expect(summariseResults([r])).toEqual({ done: 3, skipped: 3, refused: 0, failed: 0, notStarted: 0 });
  });
});

describe('apply, when a step does not go as planned', () => {
  it('a failed mentor write stops the publication on that line only', async () => {
    const draft = role(HR, OLD_ID, { reportingTo: null, evaluationCriteria: [] });
    const plan = lineFor({ key: 'R01', specialisation: 'Human Resources', mapping: { slug: HR.slug, match: 'same' }, catalogue: HR, role: draft });
    const other = lineFor({});
    w.roles.set(OLD_ID, [draft, { ...draft, openings: 8 }]);
    w.roles.set(NEW_ID, [role(ER, NEW_ID), role(ER, NEW_ID, { openings: 8 })]);
    w.mentorResult = { ok: false, found: false, changed: false, columnMissing: true, reason: 'column missing, run db/xscale-schema.sql or press Create module tables (column "reporting_to" does not exist)' };
    const [a, b] = await run([plan, other]);
    expect(outcomes(a)).toEqual(['mentor:failed', 'reviews:done', 'seats:done', 'positions:skipped', 'publish:skipped']);
    expect(a.steps[0].text).toMatch(/column missing, run db\/xscale-schema.sql/);
    expect(a.steps[4].text).toMatch(/^Not attempted: an earlier step/);
    // The next line still ran, all the way to publication.
    expect(outcomes(b)).toEqual(['create:done', 'mentor:skipped', 'reviews:skipped', 'seats:done', 'positions:skipped', 'publish:done']);
  });

  it('a seat change refused as stale leaves the positions alone and publishes nothing', async () => {
    const draft = role(HR, OLD_ID, { noOfInterns: 10 });
    const plan = lineFor({ key: 'R01', specialisation: 'Human Resources', mapping: { slug: HR.slug, match: 'same' }, catalogue: HR, role: draft });
    expect(plan.steps.map((s) => s.kind + ':' + s.outcome)).toEqual(['mentor:skip', 'reviews:skip', 'seats:do', 'positions:do', 'publish:do']);
    w.roles.set(OLD_ID, [draft]);
    w.changeResult = { ok: false, stale: true, error: 'This vacancy changed after you opened the page, so nothing was changed. Reload it, check what is there now, and try again.' };
    const [r] = await run([plan]);
    expect(outcomes(r)).toEqual(['mentor:skipped', 'reviews:skipped', 'seats:failed', 'positions:skipped', 'publish:skipped']);
    expect(r.steps[2].text).toMatch(/changed after you opened the page/);
    expect(w.calls).not.toContain('positions');
    expect(w.audits).toEqual([]);
  });

  it('a narrow write that found the field already filled is not reported as done', async () => {
    const draft = role(HR, OLD_ID, { reportingTo: null, openings: 8 });
    const plan = lineFor({ key: 'R01', specialisation: 'Human Resources', mapping: { slug: HR.slug, match: 'same' }, catalogue: HR, role: draft });
    w.roles.set(OLD_ID, [draft]);
    w.mentorResult = { ok: true, found: true, changed: false, columnMissing: false, reason: null };
    const [r] = await run([plan]);
    expect(r.steps[0]).toMatchObject({ kind: 'mentor', outcome: 'skipped' });
    expect(r.steps[0].text).toMatch(/written since the plan was made/);
    expect(w.audits.map((a) => a.action)).not.toContain('recruitment.specialisation_post.mentor');
  });

  it('without the permission the desk refuses, and nothing reaches the vacancy', async () => {
    const draft = role(HR, OLD_ID);
    const plan = lineFor({ key: 'R01', specialisation: 'Human Resources', mapping: { slug: HR.slug, match: 'same' }, catalogue: HR, role: draft });
    w.roles.set(OLD_ID, [draft]);
    const [r] = await run([plan], { authorised: false });
    expect(r.steps.find((s) => s.kind === 'seats')).toMatchObject({ outcome: 'refused' });
    expect(r.steps.find((s) => s.kind === 'seats')!.text).toMatch(/Only an authorised admin/);
    expect(w.changes).toEqual([]);
  });

  it('a listing published by somebody else in the meantime is not published again', async () => {
    const draft = role(HR, OLD_ID, { openings: 8 });
    const plan = lineFor({ key: 'R01', specialisation: 'Human Resources', mapping: { slug: HR.slug, match: 'same' }, catalogue: HR, role: draft });
    w.roles.set(OLD_ID, [{ ...draft, jobStatus: 'PUBLISHED', isOpen: true }]);
    const [r] = await run([plan]);
    expect(r.steps.find((s) => s.kind === 'publish')).toMatchObject({ outcome: 'skipped', text: 'It is live already.' });
    expect(w.changes).toEqual([]);
  });

  it('lines it has no time left for are reported as not started, never as done', async () => {
    const results = await run([lineFor({}), lineFor({ key: 'R14' })], { deadline: 0 });
    expect(results.map((r) => outcomes(r))).toEqual([['line:not-started'], ['line:not-started']]);
    expect(w.calls).toEqual([]);
    expect(summariseResults(results).notStarted).toBe(2);
  });
});

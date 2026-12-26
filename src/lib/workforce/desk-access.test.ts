// The HR lead's desk-access page, against a fake database that records each statement and answers by
// what the statement asks. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string };

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  routes: [] as { match: RegExp; answer: any }[],
  deskOk: true,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      const hit = world.routes.find((x) => x.match.test(text));
      const answer = hit ? hit.answer : [];
      if (!Array.isArray(answer)) {
        const err: any = new Error('Failed query: ' + text);
        err.cause = { code: answer.code, message: answer.message };
        throw err;
      }
      return answer;
    },
  },
}));

// The HR desk's own gate is tested in hr-desk.test.ts; here it answers as told.
vi.mock('@/lib/workforce/hr-desk', () => ({
  requireHrDesk: async (user: any) => (world.deskOk && user?.id
    ? { ok: true, workspace: null, decidesLeave: true, title: null, reason: null, redirect: null }
    : { ok: false, workspace: null, decidesLeave: false, title: 'The HR desk is for the people team', reason: 'Refused by the desk gate.', redirect: null }),
}));

import {
  requireDeskAccess, giveDeskRole, takeBackDeskRole, readDeskHolders, readGrantCandidates, crossSitePost,
} from './desk-access';

const LEAD = '7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918';
const PERSON = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const REC = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OWN_REC = '2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d';
const lead = { id: LEAD, role: 'hr_lead', isActive: true };
const staff = { id: LEAD, role: 'hr_staff', isActive: true };
const REASON = 'Recruiter in the people team since December';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });
const wrote = (start: string) => world.queries.some((q) => q.text.startsWith(start));

/** An open People & Talent record, not an internship, whose switched-on account holds applicant. */
function qualifyingWorld(over: Record<string, unknown> = {}) {
  route(/SELECT is_active, employment_status, user_id::text AS user_id/, [{
    is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'full_time',
    designation: 'Talent Partner', department_id: 'people', full_name: 'A. Person', ...over,
  }]);
  route(/SELECT e\.classification, e\.classification_reviewed_at, ro\.level AS seniority/, [
    { classification: null, classification_reviewed_at: null, seniority: 'associate' },
  ]);
  route(/SELECT role::text AS role, is_active FROM users/, [{ role: 'applicant', is_active: true }]);
  route(/SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants WHERE user_id/, [{ open: false, last_revoke_surface: null }]);
  route(/^WITH flipped AS/, [{ grant_id: 'grant-1', audited: 1 }]);
}

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.deskOk = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('requireDeskAccess', () => {
  it('admits the HR lead and the founder, and refuses the HR staff role by name', async () => {
    expect((await requireDeskAccess(lead)).ok).toBe(true);
    expect((await requireDeskAccess({ ...lead, role: 'super_admin' })).ok).toBe(true);
    const g = await requireDeskAccess(staff);
    expect(g.ok).toBe(false);
    expect(g.title).toBe('Desk access is for the HR lead');
  });

  it('refuses whatever the HR desk itself refuses, before the capability is even asked', async () => {
    world.deskOk = false;
    const g = await requireDeskAccess(lead);
    expect(g.ok).toBe(false);
    expect(g.reason).toBe('Refused by the desk gate.');
  });
});

describe('giveDeskRole', () => {
  it('moves the account to hr_staff, records the lead\'s grant and audits it, in one statement', async () => {
    qualifyingWorld();
    const r = await giveDeskRole({ user: lead, employeeId: REC, reason: REASON });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/A\. Person now has the HR desk/);
    const writes = world.queries.filter((q) => /^WITH /.test(q.text));
    expect(writes).toHaveLength(1);
    const w = writes[0];
    expect(w.text).toContain("UPDATE users SET role = 'hr_staff'");
    expect(w.text).toContain("AND role = 'applicant'");
    expect(w.text).toContain('AND is_active = true');
    expect(w.text).toContain('NOT EXISTS ( SELECT 1 FROM hr_desk_role_grants g');
    // The record is asked again inside the write: still open, still this account's, still in scope.
    expect(w.text).toContain('SELECT 1 FROM hr_employees e WHERE e.id = ');
    expect(w.text).toContain('AND e.user_id = ');
    expect(w.text).toMatch(/lower\(trim\(e\.department_id::text\)\) IN \(\$\d+, \$\d+\)/);
    expect(w.text).toContain('INSERT INTO hr_desk_role_grants (user_id, employee_id, granted_by, grant_surface, grant_source, grant_reason)');
    expect(w.text).toContain('INSERT INTO audit_log (user_id, action, entity, entity_id, diff)');
    expect(w.text).toContain("'user.role_change'");
    expect(w.params).toEqual(expect.arrayContaining([PERSON, REC, LEAD, '/portal/hr/access', 'lead', REASON, 'people', 'executive-office']));
  });

  it('refuses a reader without hr_desk.grant, and reads nothing about the person', async () => {
    qualifyingWorld();
    const r = await giveDeskRole({ user: staff, employeeId: REC, reason: REASON });
    expect(r.ok).toBe(false);
    expect(world.queries).toHaveLength(0);
  });

  it('needs a reason', async () => {
    qualifyingWorld();
    const r = await giveDeskRole({ user: lead, employeeId: REC, reason: 'because' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/at least 15 characters/);
    expect(world.queries).toHaveLength(0);
  });

  it('writes nothing outside the two departments, for an internship, for the lead themself, or over another role', async () => {
    qualifyingWorld({ department_id: 'engineering' });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/not yours to give/);

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT e\.classification/, answer: [{ classification: 'intern', classification_reviewed_at: null, seniority: null }] });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/internship/);

    world.routes = [];
    qualifyingWorld({ user_id: LEAD });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/never given by the person it is for/);

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /FROM users/, answer: [{ role: 'hr', is_active: true }] });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/another role \(hr\)/);

    expect(wrote('WITH flipped AS')).toBe(false);
  });

  it('gives the executive office the desk as well', async () => {
    qualifyingWorld({ department_id: 'executive-office', designation: 'Executive Assistant' });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).ok).toBe(true);
  });

  it('does not undo the owner moving somebody off the desk by hand', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: [{ open: true }] });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/moved off the HR desk by hand/);
    expect(wrote('WITH flipped AS')).toBe(false);
  });

  it('does not undo it after that grant has closed either: the register keeps the mark', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: [{ open: false, last_revoke_surface: '/admin/users' }] });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/moved off the HR desk by hand/);
    expect(wrote('WITH flipped AS')).toBe(false);
  });

  it('says the database is not set up when the register or the label is missing, and a race as a race', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /^WITH flipped AS/, answer: { code: '22P02', message: 'invalid input value for enum user_role: "hr_staff"' } });
    expect((await giveDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/Create module tables/);

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /^WITH flipped AS/, answer: [{ grant_id: null, audited: 0 }] });
    const raced = await giveDeskRole({ user: lead, employeeId: REC, reason: REASON });
    expect(raced.ok).toBe(false);
    expect(raced.message).toMatch(/changed while this was being decided/);
  });

  it('refuses an id that is not a record id without asking the database about anybody', async () => {
    const r = await giveDeskRole({ user: lead, employeeId: "x' OR 1=1 --", reason: REASON });
    expect(r.ok).toBe(false);
    expect(world.queries).toHaveLength(0);
  });
});

describe('takeBackDeskRole', () => {
  const openGrant = (userId = PERSON) => route(/SELECT g\.user_id::text AS user_id, e\.full_name FROM hr_desk_role_grants g/, [{ user_id: userId, full_name: 'A. Person' }]);

  it('ends the register row with this page and the reason, and moves the role back only while it reads hr_staff', async () => {
    openGrant();
    route(/SELECT role::text AS role, is_active FROM users/, [{ role: 'hr_staff', is_active: true }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, audited: 1 }]);
    const r = await takeBackDeskRole({ user: lead, employeeId: REC, reason: REASON });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/taken back/);
    const w = world.queries.find((q) => q.text.startsWith('WITH ended AS'))!;
    expect(w.text).toContain('revoke_surface = ');
    expect(w.text).toContain("UPDATE users u SET role = 'applicant'");
    expect(w.text).toContain("u.role::text = 'hr_staff'");
    expect(w.text).toContain('INSERT INTO audit_log (user_id, action, entity, entity_id, diff)');
    expect(w.params).toEqual(expect.arrayContaining([LEAD, REC, PERSON, '/portal/hr/access', 'Taken back on the HR desk: ' + REASON]));
  });

  it('refuses a desk the register did not give, the lead\'s own, and an account the owner has moved since', async () => {
    route(/SELECT g\.user_id::text AS user_id, e\.full_name FROM hr_desk_role_grants g/, []);
    expect((await takeBackDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/not given from the register/);

    world.routes = [];
    openGrant(LEAD);
    route(/FROM users/, [{ role: 'hr_staff', is_active: true }]);
    expect((await takeBackDeskRole({ user: lead, employeeId: OWN_REC, reason: REASON })).message).toMatch(/Your own HR desk/);

    world.routes = [];
    openGrant();
    route(/FROM users/, [{ role: 'hr_lead', is_active: true }]);
    expect((await takeBackDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/another role \(hr_lead\)/);

    expect(wrote('WITH ended AS')).toBe(false);
  });

  it('refuses a reader without hr_desk.grant, and needs a reason', async () => {
    openGrant();
    expect((await takeBackDeskRole({ user: staff, employeeId: REC, reason: REASON })).ok).toBe(false);
    expect((await takeBackDeskRole({ user: lead, employeeId: REC, reason: 'short' })).ok).toBe(false);
    expect(world.queries).toHaveLength(0);
  });

  it('says a database without the register is not set up', async () => {
    route(/FROM hr_desk_role_grants/, { code: '42P01', message: 'relation "hr_desk_role_grants" does not exist' });
    expect((await takeBackDeskRole({ user: lead, employeeId: REC, reason: REASON })).message).toMatch(/not set up/);
  });
});

describe('readDeskHolders', () => {
  const holders = () => route(/SELECT u\.id::text AS user_id, u\.name AS account_name/, [
    { user_id: PERSON, account_name: 'acct', role: 'hr_staff', full_name: 'A. Person', designation: 'Talent Partner', department_name: 'People & Talent' },
    { user_id: LEAD, account_name: 'lead', role: 'hr_lead', full_name: 'The Lead', designation: 'Lead, Talent Acquisition', department_name: 'People & Talent' },
  ]);

  it('says how each holder came to hold the desk, and offers a take-back only where this page may make one', async () => {
    holders();
    route(/FROM hr_desk_role_grants g LEFT JOIN users gb/, [
      { user_id: PERSON, employee_id: REC, grant_source: 'lead', grant_reason: REASON, granted_on: '2026-12-26', granted_by_name: 'The Lead' },
    ]);
    const r = await readDeskHolders(LEAD);
    expect(r.ok).toBe(true);
    const [p, l] = r.rows;
    expect(p).toMatchObject({ source: 'lead', reason: REASON, grantEmployeeId: REC, mayTakeBack: true, own: false });
    expect(l).toMatchObject({ source: 'by-hand', own: true, mayTakeBack: false, role: 'hr_lead' });
    // Names, titles and departments only.
    const read = world.queries[0].text;
    expect(read).not.toMatch(/\bemail\b/);
    expect(read).toContain("u.role::text IN ($1, $2)");
  });

  it('reads a register made before grant_source as automatic grants, and a missing register as not set up', async () => {
    holders();
    route(/g\.grant_source, g\.grant_reason/, { code: '42703', message: 'column g.grant_source does not exist' });
    route(/FROM hr_desk_role_grants g LEFT JOIN users gb/, [{ user_id: PERSON, employee_id: REC, granted_on: '2026-08-01', granted_by_name: null }]);
    const r = await readDeskHolders(LEAD);
    expect(r.rows[0]).toMatchObject({ source: 'onboarding', mayTakeBack: true });

    world.routes = [];
    holders();
    route(/FROM hr_desk_role_grants/, { code: '42P01', message: 'relation "hr_desk_role_grants" does not exist' });
    const none = await readDeskHolders(LEAD);
    expect(none.installed).toBe(false);
    expect(none.rows.every((h) => h.source === 'by-hand' && !h.mayTakeBack)).toBe(true);
  });

  it('says a failed read, never an empty list', async () => {
    route(/SELECT u\.id::text AS user_id/, { code: '57014', message: 'canceling statement due to statement timeout' });
    const r = await readDeskHolders(LEAD);
    expect(r).toMatchObject({ ok: false, reason: 'canceling statement due to statement timeout', rows: [] });
  });
});

describe('readGrantCandidates', () => {
  it('lists the two departments\' applicant accounts, marks internships and the lead\'s own record, and reads conversions once', async () => {
    route(/SELECT e\.id::text AS employee_id, e\.full_name/, [
      { employee_id: REC, full_name: 'A. Person', designation: 'Talent Partner', employment_type: 'full_time', department_name: 'People & Talent', user_id: PERSON, classification: null, classification_reviewed_at: null, seniority: 'associate' },
      { employee_id: OWN_REC, full_name: 'The Lead', designation: 'Recruiter', employment_type: 'full_time', department_name: 'People & Talent', user_id: LEAD, classification: null, classification_reviewed_at: null, seniority: 'associate' },
      { employee_id: '3c4d5e6f-7081-4b9c-8d1e-2f3a4b5c6d7e', full_name: 'B. Intern', designation: 'Executive Assistant Intern', employment_type: 'Internship', department_name: 'Executive Office', user_id: '5d6e7f80-9192-4a3b-8c4d-5e6f7a8b9c0d', classification: 'intern', classification_reviewed_at: null, seniority: 'intern' },
      { employee_id: '4d5e6f70-8192-4a3b-9c4d-5e6f7a8b9c0e', full_name: 'C. Graduate', designation: 'Operations Associate', employment_type: 'full_time', department_name: 'Executive Office', user_id: '6e7f8091-a2b3-4c4d-8e5f-6a7b8c9d0e1f', classification: null, classification_reviewed_at: null, seniority: 'intern' },
    ]);
    route(/FROM hr_promotions p/, [{ employee_id: '4d5e6f70-8192-4a3b-9c4d-5e6f7a8b9c0e', to_employment_type: 'Full-time', applied_on: '2026-12-01' }]);
    const r = await readGrantCandidates(LEAD);
    expect(r.ok).toBe(true);
    const by = new Map(r.rows.map((c) => [c.name, c]));
    expect(by.get('A. Person')).toMatchObject({ isIntern: false, own: false });
    expect(by.get('The Lead')).toMatchObject({ own: true });
    expect(by.get('B. Intern')).toMatchObject({ isIntern: true });
    // Hired at an intern level and since converted on the promotions register: not an intern.
    expect(by.get('C. Graduate')).toMatchObject({ isIntern: false });
    expect(world.queries.filter((q) => /FROM hr_promotions/.test(q.text))).toHaveLength(1);
    const read = world.queries[0].text;
    expect(read).toContain("u.role::text = $3");
    expect(read).toMatch(/lower\(trim\(e\.department_id::text\)\) IN \(\$1, \$2\)/);
  });

  it('answers from the record\'s own text on a database without the classification column', async () => {
    route(/e\.classification, e\.classification_reviewed_at, ro\.level AS seniority FROM/, { code: '42703', message: 'column e.classification does not exist' });
    route(/SELECT e\.id::text AS employee_id, e\.full_name/, [
      { employee_id: REC, full_name: 'B. Intern', designation: 'HR Intern', employment_type: 'Internship', department_name: 'People & Talent', user_id: PERSON },
    ]);
    const r = await readGrantCandidates(LEAD);
    expect(r.rows[0]).toMatchObject({ isIntern: true });
  });
});

describe('crossSitePost', () => {
  const req = (site: string | null) => new Request('https://example.test/portal/hr/access', { method: 'POST', headers: site === null ? {} : { 'sec-fetch-site': site } });
  it('refuses a form another site sent, and leaves an older browser to the cookie rule', () => {
    expect(crossSitePost(req('cross-site'))).toBe(true);
    expect(crossSitePost(req('same-site'))).toBe(true);
    expect(crossSitePost(req('same-origin'))).toBe(false);
    expect(crossSitePost(req('none'))).toBe(false);
    expect(crossSitePost(req(null))).toBe(false);
  });
});

describe('the page', () => {
  const ROOT = resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
  const page = read('src/pages/portal/hr/access.astro');

  it('runs the whole gate before any read or change, and changes only through the library', () => {
    const iGate = page.indexOf('const gate = await requireDeskAccess(user, PAGE);');
    const iPost = page.indexOf("if (gate.ok && Astro.request.method === 'POST') {");
    const iCross = page.indexOf('if (crossSitePost(Astro.request)) {');
    const iGive = page.indexOf('await giveDeskRole(args)');
    const iHolders = page.indexOf('await readDeskHolders(viewerId)');
    expect(iGate).toBeGreaterThan(0);
    expect(iPost).toBeGreaterThan(iGate);
    expect(iCross).toBeGreaterThan(iPost);
    expect(iGive).toBeGreaterThan(iCross);
    expect(iHolders).toBeGreaterThan(iGive);
    expect(page).not.toMatch(/db\.execute|from '@\/lib\/db'/);
  });

  it('posts exactly two actions, each with a reason, and shows no email address', () => {
    const actions = [...page.matchAll(/name="action" value="([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(actions).toEqual(['give', 'take_back']);
    expect((page.match(/name="reason"/g) || []).length).toBe(2);
    expect(page).not.toMatch(/\.email\b/);
  });

  it('shows the tab and the tile only to a holder of hr_desk.grant', () => {
    expect(read('src/components/workforce/HrDeskFrame.astro')).toContain("can(Astro.locals.user as any, 'hr_desk.grant')");
    expect(read('src/pages/portal/hr/index.astro')).toContain("const mayGrant = gate.ok && can(user, 'hr_desk.grant');");
  });

  it('no /api route asks for hr_desk.grant, so the role opens no endpoint by it', () => {
    let out = '';
    try { out = String(execSync('git grep -l "hr_desk.grant" -- src/pages/api', { cwd: ROOT })); } catch { out = ''; }
    expect(out.trim()).toBe('');
  });
});

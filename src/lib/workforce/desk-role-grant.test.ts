// Giving and taking back the HR desk role, against a fake database that records each statement and
// answers by what the statement asks. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

type Answer = any[] | { code: string; message: string };

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  routes: [] as { match: RegExp; answer: any }[],
  audits: [] as any[],
  inHr: true as boolean | null,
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

vi.mock('@/lib/audit', () => ({
  logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; },
}));

vi.mock('@/lib/workforce/hr-workbench-gate', () => ({
  featuresOpenedBy: async () => (world.inHr === null ? null : { hrWorkbench: world.inHr, specialisation: null }),
}));

import { grantDeskRoleOnCompletion, recheckDeskGrant, sweepDeskGrants, DESK_GRANT_DDL } from './desk-role-grant';

const REC = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const PERSON = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const HR_ADMIN = '9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4';

const route = (match: RegExp, answer: Answer) => world.routes.push({ match, answer });

/** An open People & Talent record, not an internship, whose account holds applicant. */
function qualifyingWorld() {
  route(/SELECT is_active, employment_status, user_id::text AS user_id/, [
    { is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'full_time', designation: 'People Operations Associate' },
  ]);
  route(/SELECT e\.classification, e\.classification_reviewed_at, ro\.level AS seniority/, [
    { classification: null, classification_reviewed_at: null, seniority: 'associate' },
  ]);
  route(/SELECT role::text AS role, is_active FROM users/, [{ role: 'applicant', is_active: true }]);
  route(/SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants WHERE user_id/, [{ open: false }]);
  route(/^WITH flipped AS/, [{ id: 'grant-1' }]);
}

const grant = () => grantDeskRoleOnCompletion({ employeeId: REC, actorUserId: HR_ADMIN, surface: '/admin/hr/employees', inHrDepartment: world.inHr });

beforeEach(() => {
  world.queries = [];
  world.routes = [];
  world.audits = [];
  world.inHr = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('grantDeskRoleOnCompletion', () => {
  it('moves the account to hr_staff and records the grant in one statement', async () => {
    qualifyingWorld();
    const r = await grant();
    expect(r.outcome).toBe('granted');
    expect(r.grantId).toBe('grant-1');
    const write = world.queries.find((q) => q.text.startsWith('WITH flipped AS'))!;
    // The role and the row together, and every condition asked again inside the write.
    expect(write.text).toContain("UPDATE users SET role = 'hr_staff'");
    expect(write.text).toContain("AND role = 'applicant'");
    expect(write.text).toContain('AND is_active = true');
    expect(write.text).toContain('NOT EXISTS ( SELECT 1 FROM hr_desk_role_grants g');
    expect(write.text).toContain('INSERT INTO hr_desk_role_grants');
    expect(write.params).toEqual(expect.arrayContaining([PERSON, REC, HR_ADMIN, '/admin/hr/employees']));
    // Audited as the same kind of entry a role change on /admin/users writes.
    expect(world.audits).toHaveLength(1);
    expect(world.audits[0]).toMatchObject({ action: 'user.role_change', entity: 'user', entityId: PERSON, userId: HR_ADMIN });
    expect(world.audits[0].diff).toMatchObject({ role: 'hr_staff', from: 'applicant', automatic: 'hr-desk-grant', employeeId: REC });
    expect(r.audited).toBe(true);
  });

  it('writes nothing for a record outside People & Talent', async () => {
    qualifyingWorld();
    world.inHr = false;
    expect((await grant()).outcome).toBe('not-hr');
    expect(world.queries.some((q) => q.text.startsWith('WITH flipped AS'))).toBe(false);
    expect(world.audits).toHaveLength(0);
  });

  it('writes nothing for an internship, a closed record, or an account with another role', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT e\.classification/, answer: [{ classification: 'intern', classification_reviewed_at: null, seniority: null }] });
    expect((await grant()).outcome).toBe('intern');

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT is_active, employment_status/, answer: [{ is_active: false, employment_status: 'exited', user_id: PERSON }] });
    expect((await grant()).outcome).toBe('closed');

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /FROM users/, answer: [{ role: 'hr', is_active: true }] });
    const other = await grant();
    expect(other.outcome).toBe('other-role');
    expect(other.accountRole).toBe('hr');
    expect(world.queries.some((q) => q.text.startsWith('WITH flipped AS'))).toBe(false);
  });

  it('reads an intern from the record text when this database has no classification column', async () => {
    qualifyingWorld();
    world.routes.unshift(
      { match: /SELECT e\.classification/, answer: { code: '42703', message: 'column e.classification does not exist' } },
      { match: /SELECT is_active, employment_status/, answer: [{ is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'Internship', designation: 'HR Intern' }] },
    );
    expect((await grant()).outcome).toBe('intern');
  });

  it('gives nothing when the intern signals could not be read for any other reason', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT e\.classification/, answer: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect((await grant()).outcome).toBe('unknown');
    expect(world.queries.some((q) => q.text.startsWith('WITH flipped AS'))).toBe(false);
  });

  it('says the database is not set up when the register or the label is missing, and changes nothing', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: { code: '42P01', message: 'relation "hr_desk_role_grants" does not exist' } });
    expect((await grant()).outcome).toBe('not-installed');
    expect(world.queries.some((q) => q.text.startsWith('WITH flipped AS'))).toBe(false);

    world.routes = [];
    qualifyingWorld();
    world.routes.unshift({ match: /^WITH flipped AS/, answer: { code: '22P02', message: 'invalid input value for enum user_role: "hr_staff"' } });
    const r = await grant();
    expect(r.outcome).toBe('not-installed');
    expect(world.audits).toHaveLength(0);
  });

  it('reports a write that matched nothing as a race, not a grant', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /^WITH flipped AS/, answer: [] });
    const r = await grant();
    expect(r.outcome).toBe('raced');
    expect(world.audits).toHaveLength(0);
  });

  it('does not undo a role taken back by hand', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: [{ open: true }] });
    expect((await grant()).outcome).toBe('taken-back');
  });

  it('does not undo it once that grant has closed, by the register\'s mark', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: [{ open: false, last_revoke_surface: '/admin/users' }] });
    expect((await grant()).outcome).toBe('taken-back');
    // Any other surface on a closed row (a recheck, the daily check) is no decision about the desk.
    world.routes.unshift({ match: /SELECT EXISTS \( SELECT 1 FROM hr_desk_role_grants/, answer: [{ open: false, last_revoke_surface: 'daily check' }] });
    expect((await grant()).outcome).toBe('granted');
  });

  it('is never given by the person it is for', async () => {
    qualifyingWorld();
    const r = await grantDeskRoleOnCompletion({ employeeId: REC, actorUserId: PERSON, inHrDepartment: true });
    expect(r.outcome).toBe('self');
  });

  it('treats an account id with no account behind it as no account', async () => {
    qualifyingWorld();
    world.routes.unshift({ match: /FROM users/, answer: [] });
    expect((await grant()).outcome).toBe('no-account');
  });
});

describe('recheckDeskGrant', () => {
  it('costs one read and changes nothing when the record has no grant', async () => {
    route(/FROM hr_desk_role_grants WHERE employee_id = \$1::uuid AND revoked_at IS NULL LIMIT 1/, []);
    const r = await recheckDeskGrant(REC);
    expect(r).toMatchObject({ installed: true, hadGrant: false, ended: 0, returned: 0 });
    expect(world.queries).toHaveLength(1);
  });

  it('is a no-op on a database without the register', async () => {
    route(/FROM hr_desk_role_grants/, { code: '42P01', message: 'relation "hr_desk_role_grants" does not exist' });
    expect(await recheckDeskGrant(REC, { closed: true })).toMatchObject({ installed: false, hadGrant: false, error: null });
  });

  it('ends the grant at once for a caller that just closed the record, without reading it back', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, user_id: PERSON }]);
    const r = await recheckDeskGrant(REC, { actorUserId: HR_ADMIN, closed: true, reason: 'relieved', surface: 'test' });
    expect(r).toMatchObject({ hadGrant: true, verdict: 'record-closed', ended: 1, returned: 1 });
    expect(world.queries.some((q) => /SELECT is_active, employment_status/.test(q.text))).toBe(false);
    const end = world.queries.find((q) => q.text.startsWith('WITH ended AS'))!;
    // The role goes back only while it still reads hr_staff, and only if no other open grant carries it.
    expect(end.text).toContain("UPDATE users u SET role = 'applicant'");
    expect(end.text).toContain("u.role::text = 'hr_staff'");
    expect(end.text).toContain('o.employee_id <> ');
    expect(end.params).toContain('relieved');
    expect(world.audits[0]).toMatchObject({ action: 'user.role_change', entityId: PERSON });
    expect(world.audits[0].diff).toMatchObject({ role: 'applicant', from: 'hr_staff', automatic: 'hr-desk-grant-ended' });
    // A row that ends to find the role already moved off hr_staff is marked as taken back by hand,
    // judged on the role as it was before this statement moved anything.
    expect(end.text).toContain("revoke_surface = CASE WHEN EXISTS (SELECT 1 FROM users h WHERE h.id = g.user_id AND h.role::text = 'hr_staff') THEN NULL ELSE $");
    expect(end.params).toContain('/admin/users');
  });

  it('marks a grant that ended after the role was moved by hand, and says so in the audit row', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 0, by_hand: 1, user_id: PERSON }]);
    const r = await recheckDeskGrant(REC, { actorUserId: HR_ADMIN, closed: true, reason: 'relieved', surface: 'test' });
    expect(r).toMatchObject({ ended: 1, returned: 0 });
    expect(world.audits[0]).toMatchObject({ action: 'hr.desk_grant.ended' });
    expect(world.audits[0].diff).toMatchObject({ roleMoved: false, takenBackByHand: true });
  });

  it('ends a grant on a register made before revoke_surface existed, without the mark', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/^WITH ended AS.*revoke_surface = CASE/, { code: '42703', message: 'column "revoke_surface" of relation "hr_desk_role_grants" does not exist' });
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, by_hand: 0, user_id: PERSON }]);
    const r = await recheckDeskGrant(REC, { closed: true });
    expect(r).toMatchObject({ ended: 1, returned: 1, error: null });
    const runs = world.queries.filter((q) => q.text.startsWith('WITH ended AS'));
    expect(runs).toHaveLength(2);
    expect(runs[1].text).not.toContain('revoke_surface = CASE');
    expect(runs[1].text).toContain('NULL::text AS revoke_surface');
  });

  it('ends a grant whose record left People & Talent, with that reason', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/SELECT is_active, employment_status/, [{ is_active: true, employment_status: 'active', user_id: PERSON }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, user_id: PERSON }]);
    world.inHr = false;
    const r = await recheckDeskGrant(REC);
    expect(r.verdict).toBe('left-hr');
    const end = world.queries.find((q) => q.text.startsWith('WITH ended AS'))!;
    expect(end.params).toContain('the employee record left People & Talent');
  });

  it('keeps a grant whose record still qualifies, and one whose record could not be read', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/SELECT is_active, employment_status/, [{ is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'full_time', designation: 'People Partner' }]);
    route(/SELECT e\.classification/, [{ classification: null, classification_reviewed_at: null, seniority: 'mid' }]);
    expect((await recheckDeskGrant(REC)).verdict).toBe('keeps');
    world.inHr = null;
    expect((await recheckDeskGrant(REC)).verdict).toBe('unknown');
    expect(world.queries.some((q) => q.text.startsWith('WITH ended AS'))).toBe(false);
  });

  it('reads a register made before grant_source existed as automatic grants only', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, { code: '42703', message: 'column "grant_source" does not exist' });
    route(/SELECT 1 AS hit FROM hr_desk_role_grants/, [{ hit: 1 }]);
    route(/SELECT is_active, employment_status/, [{ is_active: true, employment_status: 'active', user_id: PERSON }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, user_id: PERSON }]);
    world.inHr = false;
    const r = await recheckDeskGrant(REC);
    expect(r.verdict).toBe('left-hr');
  });

  it('keeps a lead\'s grant by the record\'s own department: the executive office stays, anywhere else ends it', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'lead' }]);
    route(/SELECT is_active, employment_status/, [{ is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'full_time', designation: 'Executive Assistant', department_id: 'executive-office' }]);
    route(/SELECT e\.classification/, [{ classification: null, classification_reviewed_at: null, seniority: 'mid' }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, user_id: PERSON }]);
    // Not in People & Talent by the workbench's rule, and that rule is not the one a lead's grant keeps by.
    world.inHr = false;
    expect((await recheckDeskGrant(REC)).verdict).toBe('keeps');
    expect(world.queries.some((q) => q.text.startsWith('WITH ended AS'))).toBe(false);

    world.routes.unshift({ match: /SELECT is_active, employment_status/, answer: [{ is_active: true, employment_status: 'active', user_id: PERSON, employment_type: 'full_time', designation: 'Executive Assistant', department_id: 'operations' }] });
    const moved = await recheckDeskGrant(REC);
    expect(moved.verdict).toBe('left-scope');
    const end = world.queries.find((q) => q.text.startsWith('WITH ended AS'))!;
    expect(end.params).toContain('the employee record left People & Talent and the Founder\u2019s & Executive Office');
  });

  it('never throws when ending fails; the error is in the result for the daily check', async () => {
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/^WITH ended AS/, { code: '40P01', message: 'deadlock detected' });
    const r = await recheckDeskGrant(REC, { closed: true });
    expect(r.error).toBe('deadlock detected');
    expect(r.ended).toBe(0);
  });
});

describe('sweepDeskGrants', () => {
  it('rechecks every open grant and counts what it took back', async () => {
    const OTHER = '2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d';
    route(/SELECT DISTINCT employee_id::text AS employee_id FROM hr_desk_role_grants/, [{ employee_id: REC }, { employee_id: OTHER }]);
    route(/SELECT grant_source FROM hr_desk_role_grants/, [{ grant_source: 'onboarding' }]);
    route(/SELECT is_active, employment_status/, [{ is_active: false, employment_status: 'exited', user_id: PERSON }]);
    route(/^WITH ended AS/, [{ ended: 1, returned: 1, user_id: PERSON }]);
    const r = await sweepDeskGrants();
    expect(r).toMatchObject({ installed: true, checked: 2, ended: 2, returned: 2, unknown: 0 });
  });

  it('reports a database without the register as not set up, not as a failure', async () => {
    route(/FROM hr_desk_role_grants/, { code: '42P01', message: 'relation "hr_desk_role_grants" does not exist' });
    expect(await sweepDeskGrants()).toMatchObject({ installed: false, checked: 0, errors: [] });
  });
});

describe('the register DDL', () => {
  it('is additive, and allows one open grant per record', () => {
    const all = DESK_GRANT_DDL.join('\n');
    expect(all).not.toMatch(/\b(DROP|TRUNCATE|DELETE|RENAME|REFERENCES)\b/i);
    expect(all).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS hr_desk_role_grants_open_record\s+ON hr_desk_role_grants \(employee_id\) WHERE revoked_at IS NULL/);
  });

  it('is the same table the hand-run file creates', () => {
    const file = readFileSync(resolve(__dirname, '../../../db/hr-desk-grants.sql'), 'utf8');
    for (const col of ['user_id', 'employee_id', 'granted_at', 'granted_by', 'grant_surface', 'revoked_at', 'revoked_by', 'revoke_reason']) {
      expect(DESK_GRANT_DDL[0]).toContain(col);
      expect(file).toContain(col);
    }
    // The columns added for the lead's grants, in both, and only ever added.
    for (const col of ['grant_source', 'grant_reason', 'revoke_surface']) {
      const stmt = 'ALTER TABLE hr_desk_role_grants ADD COLUMN IF NOT EXISTS ' + col;
      expect(DESK_GRANT_DDL.some((d) => d.startsWith(stmt))).toBe(true);
      expect(file).toContain(stmt);
    }
  });
});

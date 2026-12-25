// src/lib/admin-search-scope.test.ts — what each search endpoint will look up, and for whom.
//
// Both search endpoints used to answer every caller the same way. The palette (/api/search) asked
// only whether somebody was signed in, so an applicant could read other people's names and email
// addresses through it; the admin search box (/api/admin/search) searched all fifteen sources for
// anybody who could open the console, so a marketing account typing a name got applicants and
// payment orders back. Neither is visible from a type-check or a build. These tests run the real
// handlers against a recording stand-in for the database and assert which statements are SENT,
// because a statement that is never sent is the only result that cannot leak.
//
// NO DATABASE. `@/lib/db` is replaced below; the stand-in records each statement's text and returns
// made-up rows. The names in those rows are invented and belong to nobody.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const dialect = new PgDialect();
const sent: { sql: string; params: unknown[]; table: string }[] = [];
let failTable: string | null = null;

const FAKE_ROWS: Record<string, any[]> = {
  users: [{ id: 'u-1', name: 'Test Person', email: 'test.person@example.invalid', role: 'applicant' }],
  applications: [{
    id: 'a-1', application_number: 'APP-TEST-1', first_name: 'Test', last_name: 'Person',
    email: 'test.person@example.invalid', status: 'submitted', role_title_snapshot: 'Test role',
  }],
  training_courses: [{ id: 'c-1', slug: 'test-course', title: 'Test course', instructor_name: 'Test Teacher' }],
  hei_institutions: [{ id: 'h-1', name: 'Test Institute' }],
};

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (statement: any) => {
      const q = dialect.sqlToQuery(statement);
      const table = (/\bfrom\s+([a-z_]+)/i.exec(q.sql)?.[1] || '?').toLowerCase();
      sent.push({ sql: q.sql, params: q.params, table });
      if (failTable && table === failTable) throw new Error('relation "' + table + '" does not exist');
      return FAKE_ROWS[table] || [];
    },
  },
}));

const canOpenAdmin = vi.fn();
vi.mock('@/lib/auth/admin-access', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  canOpenAdmin: (...args: any[]) => canOpenAdmin(...args),
}));

const getViewableSectionKeys = vi.fn();
vi.mock('@/lib/auth/permissions', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getViewableSectionKeys: (...args: any[]) => getViewableSectionKeys(...args),
}));

import { GET as paletteGET } from '@/pages/api/search';
import { GET as adminGET } from '@/pages/api/admin/search';
import { defaultSectionKeysForRole } from '@/lib/auth/permissions';
import { flattenNav, ADMIN_NAV } from '@/lib/admin-nav';

const USER = { id: 'test-user', role: 'hr', isActive: true };
const ALLOWED = { allowed: true, reason: 'ok', role: 'hr', department: null };
const SECTION_OF = new Map(flattenNav(ADMIN_NAV).map((i) => [i.href, i.section]));

async function call(handler: any, path: string, user: any = USER) {
  const res: Response = await handler({ request: new Request('http://localhost' + path), locals: { user } } as any);
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
}

beforeEach(() => {
  sent.length = 0;
  failTable = null;
  canOpenAdmin.mockReset();
  getViewableSectionKeys.mockReset();
  canOpenAdmin.mockResolvedValue(ALLOWED);
});

describe('/api/search (the command palette)', () => {
  it('refuses a signed-out caller with 401 and sends nothing', async () => {
    canOpenAdmin.mockResolvedValue({ allowed: false, reason: 'not-signed-in', role: null, department: null });
    const r = await call(paletteGET, '/api/search?q=test', null);
    expect(r.status).toBe(401);
    expect(r.body.results).toEqual([]);
    expect(sent).toEqual([]);
    expect(getViewableSectionKeys).not.toHaveBeenCalled();
  });

  it('refuses an account that cannot open the console (an applicant) with 403', async () => {
    canOpenAdmin.mockResolvedValue({ allowed: false, reason: 'role-not-admin-capable', role: 'applicant', department: null });
    const r = await call(paletteGET, '/api/search?q=test', { id: 'x', role: 'applicant', isActive: true });
    expect(r.status).toBe(403);
    expect(sent).toEqual([]);
  });

  it('answers 503, not an empty list, when the door check cannot reach the database', async () => {
    const down = new Error('database is not answering'); down.name = 'DbCircuitOpenError';
    canOpenAdmin.mockRejectedValue(down);
    const r = await call(paletteGET, '/api/search?q=test');
    expect(r.status).toBe(503);
    expect(r.body.ok).toBe(false);
    expect(sent).toEqual([]);
  });

  it('answers 503, not "cannot use admin search", when the door check reports its lookup failed', async () => {
    canOpenAdmin.mockResolvedValue({ allowed: false, reason: 'lookup-failed', role: 'hr', department: null });
    const r = await call(paletteGET, '/api/search?q=test');
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ ok: false, error: 'unavailable', results: [] });
    expect(sent).toEqual([]);
  });

  it('gives super_admin pages first, then all four kinds of record, and is never cached', async () => {
    getViewableSectionKeys.mockResolvedValue(null);
    const r = await call(paletteGET, '/api/search?q=test');
    expect(r.status).toBe(200);
    expect(r.cache).toMatch(/no-store/);
    expect(sent.map((s) => s.table)).toEqual(['users', 'applications', 'training_courses', 'hei_institutions']);
    const types = r.body.results.map((x: any) => x.type);
    expect(types).toEqual(expect.arrayContaining(['user', 'application', 'course', 'institution']));
    // Pages, when there are any, come before every record.
    const pages = await call(paletteGET, '/api/search?q=leave');
    const firstRecord = pages.body.results.findIndex((x: any) => x.type !== 'page');
    const lastPage = pages.body.results.map((x: any) => x.type).lastIndexOf('page');
    expect(lastPage).toBeGreaterThanOrEqual(0);
    if (firstRecord !== -1) expect(lastPage).toBeLessThan(firstRecord);
    expect(pages.body.results[0]).toMatchObject({ type: 'page', title: 'Leave', url: '/admin/hr/leave' });
    expect(r.body.partial).toBe(false);
  });

  it('searches only the records whose admin page the person may open', async () => {
    // hr holds applications and training, and not users or hei_institutions.
    getViewableSectionKeys.mockResolvedValue(defaultSectionKeysForRole('hr'));
    await call(paletteGET, '/api/search?q=test');
    expect(sent.map((s) => s.table)).toEqual(['applications', 'training_courses']);

    sent.length = 0;
    // marketing holds hei_institutions only, of the four.
    getViewableSectionKeys.mockResolvedValue(defaultSectionKeysForRole('marketing'));
    const r = await call(paletteGET, '/api/search?q=test');
    expect(sent.map((s) => s.table)).toEqual(['hei_institutions']);
    expect(r.body.results.some((x: any) => x.type === 'user' || x.type === 'application')).toBe(false);
  });

  it('offers no page the sidebar would hide', async () => {
    const keys = defaultSectionKeysForRole('recruiter')!;
    getViewableSectionKeys.mockResolvedValue(keys);
    for (const q of ['settings', 'payroll', 'mail', 'audit', 'finance', 'leave']) {
      const r = await call(paletteGET, '/api/search?q=' + q);
      for (const page of r.body.results.filter((x: any) => x.type === 'page')) {
        const section = SECTION_OF.get(page.url);
        const universal = ['/admin', '/admin/mail', '/admin/notifications'].includes(page.url);
        expect(universal || keys.has(String(section)), q + ' offered ' + page.url).toBe(true);
      }
    }
  });

  it('an unreadable permission set searches no records, lists only the universal pages, and says so', async () => {
    getViewableSectionKeys.mockRejectedValue(new Error('registry unreadable'));
    const r = await call(paletteGET, '/api/search?q=mail');
    expect(r.status).toBe(200);
    expect(sent).toEqual([]);
    expect(r.body.partial).toBe(true);
    expect(String(r.body.notice)).toMatch(/permissions could not be read/);
    expect(r.body.results.map((x: any) => x.url)).toEqual(['/admin/mail']);
  });

  it('a record source that fails is reported as partial while the others still answer', async () => {
    getViewableSectionKeys.mockResolvedValue(null);
    failTable = 'hei_institutions';
    const r = await call(paletteGET, '/api/search?q=test');
    expect(r.body.partial).toBe(true);
    expect(String(r.body.notice)).toMatch(/could not be searched/);
    expect(r.body.results.some((x: any) => x.type === 'user')).toBe(true);
  });

  it('escapes the typed term, so % cannot match every row', async () => {
    getViewableSectionKeys.mockResolvedValue(null);
    await call(paletteGET, '/api/search?q=' + encodeURIComponent('a%b'));
    expect(sent.length).toBe(4);
    for (const s of sent) {
      for (const p of s.params) expect(p).toBe('%a\\%b%');
    }
  });

  it('sends nothing for a one-character query', async () => {
    const r = await call(paletteGET, '/api/search?q=a');
    expect(r.body.results).toEqual([]);
    expect(sent).toEqual([]);
    expect(getViewableSectionKeys).not.toHaveBeenCalled();
  });
});

describe('/api/admin/search (the search box above every admin page)', () => {
  it('super_admin searches all fifteen sources', async () => {
    getViewableSectionKeys.mockResolvedValue(null);
    const r = await call(adminGET, '/api/admin/search?q=test');
    expect(r.status).toBe(200);
    expect(sent.length).toBe(15);
    expect(r.body.partial).toBe(false);
    expect(r.cache).toMatch(/no-store/);
  });

  it('a holder of applications alone searches applications and unpaid intents, and nothing else', async () => {
    getViewableSectionKeys.mockResolvedValue(new Set(['dashboard', 'applications']));
    const r = await call(adminGET, '/api/admin/search?q=test');
    expect(sent.map((s) => s.table)).toEqual(['applications', 'application_intents']);
    expect(r.body.partial).toBe(false);
  });

  it('a reviewer is never sent employees, users, payments or the research desk', async () => {
    getViewableSectionKeys.mockResolvedValue(defaultSectionKeysForRole('reviewer'));
    await call(adminGET, '/api/admin/search?q=test');
    const tables = sent.map((s) => s.table);
    expect(tables).toEqual(['applications', 'application_intents', 'tests', 'ai_interview_templates', 'ai_interview_sessions', 'manual_interviews']);
    for (const t of ['hr_employees', 'users', 'payments', 'visvambhara_access_requests']) expect(tables).not.toContain(t);
  });

  it('marketing is sent events and forms, and no person at all', async () => {
    getViewableSectionKeys.mockResolvedValue(defaultSectionKeysForRole('marketing'));
    await call(adminGET, '/api/admin/search?q=test');
    expect(sent.map((s) => s.table)).toEqual(['events', 'forms']);
  });

  it('an unreadable permission set searches nothing and says the answer is partial', async () => {
    getViewableSectionKeys.mockRejectedValue(new Error('registry unreadable'));
    const r = await call(adminGET, '/api/admin/search?q=test');
    expect(r.status).toBe(200);
    expect(sent).toEqual([]);
    expect(r.body).toMatchObject({ ok: true, results: [], partial: true });
  });

  it('still refuses before anything else when the door says no', async () => {
    canOpenAdmin.mockResolvedValue({ allowed: false, reason: 'role-not-admin-capable', role: 'teacher', department: null });
    const r = await call(adminGET, '/api/admin/search?q=test');
    expect(r.status).toBe(403);
    expect(sent).toEqual([]);
    expect(getViewableSectionKeys).not.toHaveBeenCalled();
  });
});

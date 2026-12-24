// The admin, form and API exports: HEAD reads nothing and records nothing, a GET records what left
// after it has been read, and a cut at the cap is said in the file and on the record.
//
// Astro answers HEAD on an endpoint with no HEAD handler by running its GET and dropping the body,
// so each of these used to read the whole data set and write an export row for a download that
// delivered nothing. The admin exports also wrote their row before reading, so a read that failed
// was recorded as an export, and two of them sent the failed query's text back to the browser.
//
// This file sits in src/lib on purpose: Astro builds every .ts file under src/pages into a route.
// Every dependency that reaches a database is a fake. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  audits: [] as any[],
  queries: [] as { text: string; params: unknown[] }[],
  answer: (text: string, params: unknown[]): any[] => [],
  fail: null as null | Error,
  exportRows: [] as Record<string, unknown>[],
  exportAsked: [] as { filter: any; cap: number }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      if (world.fail) throw world.fail;
      return world.answer(text, r.params);
    },
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async (row: any) => { world.audits.push(row); return { ok: true }; } }));
vi.mock('@/lib/auth/permissions', () => ({ canAccessSection: async () => true }));
vi.mock('@/lib/auth/api-guard', () => ({ denyAdminApi: async () => null }));
vi.mock('@/lib/forms/form-schema', () => ({
  normalizeFormFields: () => [{ key: 'q1', label: 'Question one' }],
}));
vi.mock('@/lib/mailapi/route', () => ({
  OPTIONS: async () => new Response(null, { status: 204 }),
  apiRoute: (_opts: any, handler: (ctx: any) => Promise<Response>) => async ({ request }: any) => handler({
    request, url: new URL(request.url), auth: { keyId: 'key-1', orgId: 'org-1' }, requestId: 'req-1',
    headers: { 'X-Request-Id': 'req-1' }, params: {},
    json: (data: any, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
  }),
}));
vi.mock('@/lib/mail-contacts', () => ({
  exportRows: async (filter: any, cap: number) => { world.exportAsked.push({ filter, cap }); return world.exportRows.slice(0, cap); },
  exportColumns: () => ['email'],
  isUuid: (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || '')),
}));

import { GET as applicationsExport } from '@/pages/api/export/applications';
import { GET as employeesExport } from '@/pages/api/export/employees';
import { GET as usersExport } from '@/pages/api/export/users';
import { GET as formExport } from '@/pages/api/forms/export/[id]';
import { GET as apiContactsExport } from '@/pages/api/v1/contacts/export';

const USER = { id: 'a0000000-0000-4000-8000-000000000001', role: 'admin' };
const FORM = 'f0000000-0000-4000-8000-000000000006';
const LIST = 'b0000000-0000-4000-8000-000000000002';

const ctx = (href: string, method = 'GET', extra: Record<string, unknown> = {}): any => ({
  url: new URL(href), request: new Request(href, { method }), locals: { user: USER }, params: {}, ...extra,
});
const many = (n: number, make: (i: number) => Record<string, unknown>) => Array.from({ length: n }, (_, i) => make(i));

beforeEach(() => {
  world.audits = [];
  world.queries = [];
  world.answer = () => [];
  world.fail = null;
  world.exportRows = [];
  world.exportAsked = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const ADMIN_EXPORTS = [
  { name: 'applications', get: () => applicationsExport, href: 'https://edurankai.test/api/export/applications', action: 'export.applications', row: (i: number) => ({ 'Application Number': 'A' + i, Email: 'a' + i + '@example.org' }) },
  { name: 'employees', get: () => employeesExport, href: 'https://edurankai.test/api/export/employees', action: 'export.employees', row: (i: number) => ({ Code: 'E' + i, Email: 'e' + i + '@example.org' }) },
  { name: 'users', get: () => usersExport, href: 'https://edurankai.test/api/export/users', action: 'export.users', row: (i: number) => ({ Name: 'U' + i, Email: 'u' + i + '@example.org' }) },
];

for (const ex of ADMIN_EXPORTS) {
  describe('the ' + ex.name + ' export', () => {
    it('answers HEAD with the download headers alone: nothing read, nothing recorded', async () => {
      const res = await ex.get()(ctx(ex.href, 'HEAD'));
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('Content-Disposition')).toMatch(new RegExp('^attachment; filename="' + ex.name + '-\\d{4}-\\d{2}-\\d{2}\\.csv"$'));
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).toBe('');
      expect(world.queries).toEqual([]);
      expect(world.audits).toEqual([]);
    });

    it('records how many rows left, after reading them', async () => {
      world.answer = () => many(3, ex.row);
      const res = await ex.get()(ctx(ex.href));
      expect(res.status).toBe(200);
      expect(world.audits).toHaveLength(1);
      expect(world.audits[0]).toMatchObject({ userId: USER.id, action: ex.action, diff: { rows: 3, truncated: false } });
      expect(world.queries[0].params[world.queries[0].params.length - 1]).toBe(5001);
    });

    it('says in the file and on the record when the cap cut it short', async () => {
      world.answer = () => many(5001, ex.row);
      const res = await ex.get()(ctx(ex.href));
      const lines = (await res.text()).split('\n');
      expect(lines.filter((l) => l.includes('@example.org'))).toHaveLength(5000);
      expect(lines[lines.length - 1]).toMatch(/^# This export stopped at 5,000 [a-z]+ and is INCOMPLETE\./);
      expect(world.audits[0].diff).toMatchObject({ rows: 5000, truncated: true });
    });

    it('records nothing when the read fails, and tells the browser nothing about the query', async () => {
      world.fail = Object.assign(new Error('select employee_code, base_salary from hr_employees ...'), { cause: { message: 'connection terminated' } });
      const res = await ex.get()(ctx(ex.href));
      expect(res.status).toBe(500);
      const body = await res.text();
      expect(body).toBe('The export could not be made just now. Nothing was changed; please try again in a minute.');
      expect(world.audits).toEqual([]);
    });
  });
}

describe('the applications export record', () => {
  it('names the filter that chose the rows', async () => {
    world.answer = () => many(2, (i) => ({ Email: 'a' + i + '@example.org' }));
    await applicationsExport(ctx('https://edurankai.test/api/export/applications?status=shortlisted&search=asha'));
    expect(world.audits[0].diff).toEqual({ rows: 2, truncated: false, filter: { status: 'shortlisted', search: 'asha' } });
  });
});

describe('the form responses export', () => {
  const href = 'https://edurankai.test/api/forms/export/' + FORM;

  it('answers HEAD with the download headers alone: nothing read, nothing recorded', async () => {
    const res = await formExport(ctx(href, 'HEAD', { params: { id: FORM } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="form-responses.csv"');
    expect(await res.text()).toBe('');
    expect(world.queries).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('records how many responses left', async () => {
    world.answer = (text) => text.startsWith('SELECT slug, fields FROM forms')
      ? [{ slug: 'open-day', fields: [] }]
      : many(4, (i) => ({ created_at: '2026-12-01', respondent_email: 'r' + i + '@example.org', data: {} }));
    const res = await formExport(ctx(href, 'GET', { params: { id: FORM } }));
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="open-day-responses.csv"');
    expect(world.audits[0]).toMatchObject({ action: 'export.form_responses', entityId: FORM, diff: { rows: 4, format: 'csv' } });
  });
});

describe('the contacts export over the API', () => {
  const href = (query: string) => 'https://edurankai.test/api/v1/contacts/export?' + query;

  it('answers HEAD with headers alone: nothing read, nothing recorded', async () => {
    const res = await apiContactsExport(ctx(href('format=csv'), 'HEAD'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('X-Request-Id')).toBe('req-1');
    expect(await res.text()).toBe('');
    expect(world.exportAsked).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('records the filter it applied, not the one it was sent', async () => {
    world.exportRows = many(2, (i) => ({ email: 'c' + i + '@example.org' }));
    await apiContactsExport(ctx(href('q=%20%20&status=any&list_id=not-a-uuid&tag=alumni')));
    const filter = { tag: 'alumni' };
    expect(JSON.parse(JSON.stringify(world.audits[0].diff.filter))).toEqual(filter);
    expect(world.exportAsked[0].filter).toMatchObject({ ...filter, orderBy: 'created_at', direction: 'desc' });

    await apiContactsExport(ctx(href('q=ann&status=subscribed&list_id=' + LIST)));
    expect(JSON.parse(JSON.stringify(world.audits[1].diff.filter))).toEqual({ q: 'ann', status: 'subscribed', listId: LIST });
  });

  it('knows whether the limit cut it short, by reading one past it', async () => {
    world.exportRows = many(10, (i) => ({ email: 'c' + i + '@example.org' }));
    const exact = await (await apiContactsExport(ctx(href('format=json&limit=10')))).json();
    expect(exact).toMatchObject({ count: 10, truncated: false });
    expect(world.exportAsked[0].cap).toBe(11);

    world.exportRows = many(11, (i) => ({ email: 'c' + i + '@example.org' }));
    const cut = await apiContactsExport(ctx(href('format=csv&limit=10')));
    expect(cut.headers.get('X-Contact-Count')).toBe('10');
    expect(cut.headers.get('X-Export-Truncated')).toBe('yes');
    expect(world.audits[1].diff).toMatchObject({ rows: 10, truncated: true, limit: 10 });
  });
});

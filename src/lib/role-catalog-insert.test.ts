// Tests for the catalogue insert shared by the import on /admin/roles and the specialisations page,
// and for the three narrow writers. The database is a recorder: no query reaches Postgres.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const w = vi.hoisted(() => ({
  queries: [] as { sql: string; params: unknown[] }[],
  inserted: [] as any[],
  result: [{ found: 1, changed: 1 }] as unknown,
  fail: null as unknown,
  failTx: null as unknown,
  calls: [] as string[],
  aicteFails: false,
}));

vi.mock('@/lib/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const record = (q: any) => { const { sql, params } = dialect.sqlToQuery(q); w.queries.push({ sql, params }); return sql; };
  const insert = () => ({
    values: (v: any) => { w.inserted.push(v); return { returning: async () => [{ id: '55555555-5555-4555-8555-555555555555' }], onConflictDoNothing: async () => [] }; },
  });
  return {
    db: {
      insert,
      execute: async (q: any) => { record(q); if (w.fail) throw w.fail; return w.result; },
      transaction: async (fn: (tx: any) => Promise<any>) => fn({
        insert,
        execute: async (q: any) => { const s = record(q); if (w.failTx) throw w.failTx; return /job_status = 'DRAFT'/.test(s) ? [{ id: 'x' }] : []; },
      }),
    },
  };
});
vi.mock('@/lib/role-products', () => ({
  setRoleProducts: async () => { w.calls.push('products'); },
  setRoleOpenings: async (_id: string, n: number) => { w.calls.push('openings:' + n); },
}));
vi.mock('@/lib/role-aicte', () => ({
  setRoleAicte: async () => { w.calls.push('aicte'); if (w.aicteFails) throw Object.assign(new Error('Failed query'), { cause: { message: 'value too long' } }); },
}));
vi.mock('@/lib/role-security', () => ({ setRoleSecurity: async () => { w.calls.push('security'); } }));

import { ROLE_CATALOG } from '@/data/role-catalog';
import {
  insertCatalogRole, fillReportingTo, fillEvaluationCriteria, setNoOfInterns, isMissingColumn, normTitle,
  COLUMN_MISSING_XSCALE, COLUMN_MISSING_AICTE,
} from './role-catalog-insert';

const ID = '11111111-1111-4111-8111-111111111111';
const ER = ROLE_CATALOG.find((c) => c.slug === 'employee-relations-intern')!;
const missingColumn = (col: string) => Object.assign(new Error('Failed query: UPDATE roles ...'), { cause: { code: '42703', message: 'column "' + col + '" does not exist' } });

beforeEach(() => {
  w.queries = [];
  w.inserted = [];
  w.result = [{ found: 1, changed: 1 }];
  w.fail = null;
  w.failTx = null;
  w.calls = [];
  w.aicteFails = false;
});

describe('the narrow writers', () => {
  it('the mentor line is written only where the role has none, in one statement that reports what it found', async () => {
    expect(await fillReportingTo(ID, '  An appointed   mentor ')).toEqual({ ok: true, found: true, changed: true, columnMissing: false, reason: null });
    expect(w.queries).toHaveLength(1);
    const q = w.queries[0];
    expect(q.sql).toMatch(/UPDATE roles SET reporting_to = \$\d+, updated_at = NOW\(\)/);
    expect(q.sql).toContain("(reporting_to IS NULL OR btrim(reporting_to) = '')");
    expect(q.params).toContain('An appointed mentor');
    w.result = [{ found: 1, changed: 0 }];
    expect(await fillReportingTo(ID, 'Another')).toMatchObject({ ok: true, found: true, changed: false });
    w.result = [{ found: 0, changed: 0 }];
    expect(await fillReportingTo(ID, 'Another')).toMatchObject({ ok: true, found: false, changed: false });
  });

  it('a mentor line longer than the column holds is refused, never cut, and nothing is sent', async () => {
    expect(await fillReportingTo(ID, 'x'.repeat(201))).toMatchObject({ ok: false, changed: false });
    expect(await fillReportingTo('not-an-id', 'Line')).toMatchObject({ ok: false });
    expect(await fillReportingTo(ID, '   ')).toMatchObject({ ok: false });
    expect(w.queries).toHaveLength(0);
  });

  it('the criteria are written as a text array only where none is set, blank items counting as none', async () => {
    expect(await fillEvaluationCriteria(ID, ['One.', ' ', 'Two.'])).toMatchObject({ ok: true, changed: true });
    const q = w.queries[0];
    expect(q.sql).toContain('jsonb_array_elements_text');
    expect(q.sql).toContain("NOT EXISTS (SELECT 1 FROM unnest(evaluation_criteria) AS c(x) WHERE btrim(c.x) <> '')");
    expect(q.params).toContain(JSON.stringify(['One.', 'Two.']));
    expect(q.sql).not.toMatch(/::text\[\]\s*,\s*updated_at/);
    expect(await fillEvaluationCriteria(ID, [' '])).toMatchObject({ ok: false });
  });

  it('the positions change only one column, and only when the number differs', async () => {
    expect(await setNoOfInterns(ID, 8)).toMatchObject({ ok: true, changed: true });
    const q = w.queries[0];
    expect(q.sql).toMatch(/UPDATE roles SET no_of_interns = \$\d+, updated_at = NOW\(\)/);
    expect(q.sql).toMatch(/no_of_interns IS DISTINCT FROM \$\d+::int/);
    expect(q.sql).not.toMatch(/keywords|perks|hours_per_week/);
    expect(await setNoOfInterns(ID, 0)).toMatchObject({ ok: false });
    expect(await setNoOfInterns(ID, 2.5)).toMatchObject({ ok: false });
  });

  it('a column this database lacks is reported with the script that adds it, never thrown', async () => {
    w.fail = missingColumn('reporting_to');
    const a = await fillReportingTo(ID, 'Line');
    expect(a).toMatchObject({ ok: false, found: false, changed: false, columnMissing: true });
    expect(a.reason!.startsWith(COLUMN_MISSING_XSCALE)).toBe(true);
    w.fail = missingColumn('no_of_interns');
    const b = await setNoOfInterns(ID, 8);
    expect(b.reason!.startsWith(COLUMN_MISSING_AICTE)).toBe(true);
    w.fail = Object.assign(new Error('Failed query'), { cause: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect(await fillEvaluationCriteria(ID, ['One.'])).toEqual({ ok: false, found: false, changed: false, columnMissing: false, reason: 'canceling statement due to statement timeout' });
  });

  it('recognises a missing column by its code or its message', () => {
    expect(isMissingColumn({ cause: { code: '42703' } })).toBe(true);
    expect(isMissingColumn(new Error('column "job_status" of relation "roles" does not exist'))).toBe(true);
    expect(isMissingColumn(new Error('relation "roles" does not exist'))).toBe(false);
  });
});

describe('the catalogue insert', () => {
  it('for the import, unchanged: published on insert, then openings, AICTE fields and the mentor and review lines', async () => {
    const r = await insertCatalogRole(ER, { draft: false, writeOpenings: true, productOptions: [] });
    expect(r).toEqual({ ok: true, id: '55555555-5555-4555-8555-555555555555', problems: [] });
    expect(w.inserted[0]).toMatchObject({ slug: ER.slug, isOpen: true, sortOrder: 50, level: 'Intern', departmentId: 'people' });
    expect(w.queries.some((q) => /job_status/.test(q.sql))).toBe(false);
    expect(w.calls).toEqual(['openings:8', 'aicte']);
    expect(w.queries.map((q) => (/reporting_to =/.test(q.sql) ? 'mentor' : /evaluation_criteria =/.test(q.sql) ? 'reviews' : 'other'))).toEqual(['mentor', 'reviews']);
  });

  it('for the specialisations page: a draft in one transaction, and no seats', async () => {
    const r = await insertCatalogRole(ER, { draft: true, writeOpenings: false, productOptions: [] });
    expect(r.ok).toBe(true);
    expect(w.inserted[0]).toMatchObject({ isOpen: false });
    expect(w.queries[0].sql).toMatch(/UPDATE roles SET job_status = 'DRAFT' WHERE id = \$1::uuid RETURNING id/);
    expect(w.calls).toEqual(['aicte']);
  });

  it('a draft that cannot be marked as one is not created at all', async () => {
    w.failTx = missingColumn('job_status');
    const r = await insertCatalogRole(ER, { draft: true, writeOpenings: false, productOptions: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.columnMissing).toBe(true);
    expect(r.reason.startsWith(COLUMN_MISSING_XSCALE)).toBe(true);
    expect(w.calls).toEqual([]);
  });

  it('one optional part failing never skips the others, and is reported', async () => {
    w.aicteFails = true;
    const r = await insertCatalogRole(ER, { draft: true, writeOpenings: false, productOptions: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.problems).toEqual(['created, but AICTE fields failed: value too long']);
    expect(w.queries.filter((q) => /reporting_to =|evaluation_criteria =/.test(q.sql))).toHaveLength(2);
  });

  it('a failed mentor or review write is reported as such', async () => {
    w.result = [];
    w.fail = missingColumn('reporting_to');
    const r = await insertCatalogRole(ER, { draft: false, writeOpenings: true, productOptions: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0].startsWith('created, but the mentor/review fields failed: ' + COLUMN_MISSING_XSCALE)).toBe(true);
  });

  it('the import inserts every HR specialisation listing as a draft with no seats, and every other role as before', async () => {
    const { catalogImportMode } = await import('./role-catalog-insert');
    const { HR_SPECIALISATION_LISTINGS } = await import('./recruitment/internship-terms');
    const slugs = Object.values(HR_SPECIALISATION_LISTINGS).filter(Boolean).map((m) => m!.slug);
    expect(slugs).toHaveLength(17);
    for (const slug of slugs) expect(catalogImportMode(slug), slug).toEqual({ draft: true, writeOpenings: false });
    expect(catalogImportMode('llm-engineering-intern')).toEqual({ draft: false, writeOpenings: true });
    expect(catalogImportMode('some-other-role')).toEqual({ draft: false, writeOpenings: true });
  });

  it('the title key is the import\'s: case, punctuation and a plural s do not make a new role', () => {
    expect(normTitle('Employee Relations Interns')).toBe(normTitle('employee relations intern'));
    expect(normTitle('HR Analytics Intern')).not.toBe(normTitle('HR Operations Intern'));
  });
});

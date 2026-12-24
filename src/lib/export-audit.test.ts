// An export's audit row has to answer "what left": which records, chosen how, and how many.
//
// PR #48 gave every bulk export an audit row, but three of them could not answer that. The gradebook
// row named no course, the mail contacts row named neither the filter nor the count it had just sent
// as X-Export-Rows, and the streamed contacts export wrote its only row before the body ran, so an
// export that failed part-way read as a finished one.
//
// This file sits in src/lib on purpose. Astro builds every .ts file under src/pages into a route, a
// test file included, so a test beside these handlers would ship as an endpoint.
//
// Every dependency that reaches a database is a fake. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  audits: [] as any[],
  events: [] as string[],
  matrix: { assignments: [] as any[], students: [] as any[] },
  exportRows: [] as Record<string, unknown>[],
  pages: [] as Array<() => Promise<any>>,
  finished: null as null | ((row: any) => void),
}));

vi.mock('@/lib/db', () => ({ db: { execute: async () => [{ slug: 'intro-to-ml' }] } }));
vi.mock('@/lib/audit', () => ({
  logAudit: async (row: any) => {
    world.audits.push(row);
    world.events.push('audit:' + String(row?.diff?.state || row?.action));
    if (row?.diff?.state && row.diff.state !== 'started' && world.finished) world.finished(row);
    return { ok: true };
  },
}));
vi.mock('@/lib/lms/access', () => ({ teachClaim: async () => ({ canGrade: true }) }));
vi.mock('@/lib/lms/gradebook', () => ({ gradebookMatrix: async () => world.matrix }));
vi.mock('@/lib/auth/api-guard', () => ({ denyAdminApi: async () => null }));
vi.mock('@/lib/mail-contacts', () => ({
  exportRows: async () => world.exportRows,
  exportColumns: () => ['email'],
  isUuid: (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  dbReason: (e: any) => String(e?.cause?.message || e?.message || e),
}));
vi.mock('@/lib/auth/mail-access', () => ({ denyMailApi: async () => null }));
vi.mock('@/lib/mail-product/schema', () => ({ ensureMailProductSchema: async () => {}, CONTACT_STATUSES: ['subscribed'] }));
vi.mock('@/lib/mail-product/contacts', () => ({
  listContacts: async () => {
    world.events.push('page');
    const next = world.pages.shift();
    return next ? next() : { rows: [], nextCursor: null, total: null };
  },
  upsertContact: async () => ({ error: 'not used here' }),
  addToList: async () => 0,
}));

import { GET as gradebookExport } from '@/pages/api/aquintutor/lms/export';
import { GET as contactsExport } from '@/pages/api/mail/contacts-export';
import { GET as productContactsExport } from '@/pages/api/mail/product/contacts-io';

const USER = 'a0000000-0000-4000-8000-000000000001';
const LIST = 'b0000000-0000-4000-8000-000000000002';
const COURSE = 'c0000000-0000-4000-8000-000000000003';
const SECTION = 'd0000000-0000-4000-8000-000000000004';

const ctx = (href: string): any => ({ url: new URL(href), request: new Request(href), locals: { user: { id: USER } } });

const contact = (n: number) => ({
  email: 'person' + n + '@example.org', first_name: 'P' + n, last_name: 'Q', status: 'subscribed',
  tags: [], source: 'csv-import', created_at: '2026-12-01T00:00:00.000Z',
});
const page = (from: number, count: number, nextCursor: string | null) => async () => ({
  rows: Array.from({ length: count }, (_, i) => contact(from + i)), nextCursor, total: null,
});
const dataLines = (body: string) => body.split('\n').filter((l) => l.includes('@example.org'));

beforeEach(() => {
  world.audits = [];
  world.events = [];
  world.pages = [];
  world.finished = null;
  world.matrix = {
    assignments: [{ id: 'a1', title: 'Essay', points: 10 }],
    students: [
      { name: 'Asha', email: 'asha@example.org', cells: [{ assignmentId: 'a1', points: 8 }], total: { pct: 80, letter: 'B' } },
      { name: 'Ravi', email: 'ravi@example.org', cells: [{ assignmentId: 'a1', points: 9 }], total: { pct: 90, letter: 'A' } },
    ],
  };
  world.exportRows = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the gradebook export', () => {
  it('names the course, the section and how many students left', async () => {
    const res = await gradebookExport(ctx('https://edurankai.test/api/aquintutor/lms/export?course=' + COURSE + '&section=' + SECTION));
    expect(res.status).toBe(200);
    expect(world.audits).toEqual([{
      userId: USER, action: 'export.gradebook', entity: 'lms', entityId: COURSE,
      diff: { sectionId: SECTION, rows: 2 },
    }]);
  });

  it('records a whole-course export as having no section', async () => {
    await gradebookExport(ctx('https://edurankai.test/api/aquintutor/lms/export?course=' + COURSE));
    expect(world.audits[0].diff).toEqual({ sectionId: null, rows: 2 });
  });
});

describe('the mail contacts export', () => {
  it('records the rows it sent and the filter that chose them', async () => {
    world.exportRows = [{ email: 'a@example.org' }, { email: 'b@example.org' }, { email: 'c@example.org' }];
    const res = await contactsExport(ctx('https://edurankai.test/api/mail/contacts-export?q=ann&status=subscribed&tag=alumni&list=' + LIST));
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Export-Rows')).toBe('3');
    expect(world.audits).toHaveLength(1);
    expect(world.audits[0]).toMatchObject({ userId: USER, action: 'export.mail_contacts', entity: 'mail_contacts' });
    expect(world.audits[0].diff).toEqual({
      rows: 3, truncated: false,
      filter: { q: 'ann', status: 'subscribed', tag: 'alumni', listId: LIST, segment: null },
    });
  });
});

describe('the streamed contacts export', () => {
  const href = (query: string) => 'https://edurankai.test/api/mail/product/contacts-io?format=csv&' + query;

  it('says it started before reading a row, and how it ended once the stream stops', async () => {
    world.pages = [page(1, 2, 'next'), page(3, 1, null)];
    const res = await productContactsExport(ctx(href('q=ann')));
    const body = await res.text();

    expect(dataLines(body)).toHaveLength(3);
    expect(world.events).toEqual(['audit:started', 'page', 'page', 'audit:complete']);
    const filter = { q: 'ann', status: 'all', listId: null, segmentId: null };
    expect(world.audits[0].diff).toEqual({ state: 'started', cap: 200000, filter });
    expect(world.audits[1].diff).toEqual({ state: 'complete', rows: 3, cap: 200000, filter });
  });

  it('marks the file and the record when the cap falls inside the last page', async () => {
    // The case that used to drop the rest of the page with no note: five rows, one page, a cap of 3.
    world.pages = [page(1, 5, null)];
    const res = await productContactsExport(ctx(href('max=3')));
    const body = await res.text();

    expect(dataLines(body)).toHaveLength(3);
    expect(body).toContain('INCOMPLETE');
    expect(world.audits[1].diff).toMatchObject({ state: 'truncated', rows: 3, cap: 3 });
  });

  it('does not read past the cap when more pages remain', async () => {
    world.pages = [page(1, 2, 'next'), page(3, 2, null)];
    const res = await productContactsExport(ctx(href('max=2')));
    const body = await res.text();

    expect(dataLines(body)).toHaveLength(2);
    expect(body).toContain('INCOMPLETE');
    expect(world.events).toEqual(['audit:started', 'page', 'audit:truncated']);
  });

  it('records a run that failed part-way as failed, with the rows it got to', async () => {
    world.pages = [page(1, 2, 'next'), async () => { throw new Error('the read timed out'); }];
    const res = await productContactsExport(ctx(href('')));
    const body = await res.text();

    expect(dataLines(body)).toHaveLength(2);
    expect(body).toContain('# The export FAILED part-way and this file is incomplete: the read timed out');
    expect(world.audits[1].diff).toMatchObject({ state: 'failed', rows: 2 });
  });

  it('still writes the second row when the download is abandoned, and says why it could not finish', async () => {
    let release: () => void = () => {};
    let asked: () => void = () => {};
    const secondPageAsked = new Promise<void>((r) => { asked = r; });
    const finished = new Promise<any>((r) => { world.finished = r; });
    world.pages = [
      page(1, 2, 'next'),
      () => { asked(); return new Promise((r) => { release = () => r(page(3, 2, null)()); }); },
    ];

    const res = await productContactsExport(ctx(href('')));
    await secondPageAsked;
    await res.body!.cancel();
    release();
    const row = await finished;
    // close() runs after the row is written, so give it its turn before reading the log.
    await new Promise((r) => setTimeout(r, 0));

    expect(row.diff).toMatchObject({ state: 'failed', rows: 2 });
    const logged = (console.error as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(logged).toContain('[api/mail/product/contacts-io] could not mark the file incomplete:');
    expect(logged).toContain('[api/mail/product/contacts-io] close:');
  });
});

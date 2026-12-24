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
  matrix: { assignments: [] as any[], students: [] as any[], truncated: false, failed: false },
  exportRows: [] as Record<string, unknown>[],
  pages: [] as Array<() => Promise<any>>,
  finished: null as null | ((row: any) => void),
  // What each fake was asked for, so a test can say that a request read nothing.
  reads: { db: 0, matrix: 0, section: 0, exportRows: 0 },
  listed: [] as any[],
  sectionAsked: [] as string[][],
  sectionCheck: (async () => true) as () => Promise<boolean>,
  segments: {} as Record<string, unknown>,
  segmentRead: null as null | Error,
  segmentAsked: [] as string[],
}));

vi.mock('@/lib/db', () => ({ db: { execute: async () => { world.reads.db++; return [{ slug: 'intro-to-ml' }]; } } }));
vi.mock('@/lib/audit', () => ({
  logAudit: async (row: any) => {
    world.audits.push(row);
    world.events.push('audit:' + String(row?.diff?.state || row?.action));
    if (row?.diff?.state && row.diff.state !== 'started' && world.finished) world.finished(row);
    return { ok: true };
  },
}));
vi.mock('@/lib/lms/access', () => ({ teachClaim: async () => ({ canGrade: true }) }));
vi.mock('@/lib/lms/gradebook', () => ({
  COURSE_ROSTER_LIMIT: 500,
  gradebookMatrix: async () => { world.reads.matrix++; return world.matrix; },
  sectionInCourse: async (courseId: string, sectionId: string) => {
    world.reads.section++;
    world.sectionAsked.push([courseId, sectionId]);
    return world.sectionCheck();
  },
}));
vi.mock('@/lib/auth/api-guard', () => ({ denyAdminApi: async () => null }));
vi.mock('@/lib/mail-contacts', () => ({
  // As the real one does: no more rows than the cap it is given.
  exportRows: async (_f: any, cap: number) => { world.reads.exportRows++; return world.exportRows.slice(0, cap); },
  exportColumns: () => ['email'],
  isUuid: (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  dbReason: (e: any) => String(e?.cause?.message || e?.message || e),
}));
vi.mock('@/lib/auth/mail-access', () => ({ denyMailApi: async () => null }));
vi.mock('@/lib/mail-product/schema', () => ({ ensureMailProductSchema: async () => {}, CONTACT_STATUSES: ['subscribed'] }));
vi.mock('@/lib/mail-product/contacts', () => ({
  listContacts: async (f: any) => {
    world.events.push('page');
    world.listed.push(f);
    const next = world.pages.shift();
    return next ? next() : { rows: [], nextCursor: null, total: null };
  },
  upsertContact: async () => ({ error: 'not used here' }),
  addToList: async () => 0,
  segmentRulesById: async (id: string) => {
    world.segmentAsked.push(id);
    if (world.segmentRead) throw world.segmentRead;
    return Object.prototype.hasOwnProperty.call(world.segments, id) ? world.segments[id] : null;
  },
}));

import { GET as gradebookExport } from '@/pages/api/aquintutor/lms/export';
import { GET as contactsExport } from '@/pages/api/mail/contacts-export';
import { GET as productContactsExport } from '@/pages/api/mail/product/contacts-io';

const USER = 'a0000000-0000-4000-8000-000000000001';
const LIST = 'b0000000-0000-4000-8000-000000000002';
const SEGMENT = 'e0000000-0000-4000-8000-000000000005';
const COURSE = 'c0000000-0000-4000-8000-000000000003';
const SECTION = 'd0000000-0000-4000-8000-000000000004';

const FOREIGN_SECTION = 'd0000000-0000-4000-8000-0000000000bb';
const GRADES = 'https://edurankai.test/api/aquintutor/lms/export?';
const CONTACTS = 'https://edurankai.test/api/mail/contacts-export?';
const STREAMED = 'https://edurankai.test/api/mail/product/contacts-io?format=csv&';

const ctx = (href: string, method = 'GET'): any => ({ url: new URL(href), request: new Request(href, { method }), locals: { user: { id: USER } } });
/** A value as the jsonb column holds it: a key JSON leaves out is not on the record. */
const stored = (v: unknown) => JSON.parse(JSON.stringify(v));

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
    truncated: false,
    failed: false,
  };
  world.exportRows = [];
  world.reads = { db: 0, matrix: 0, section: 0, exportRows: 0 };
  world.listed = [];
  world.sectionAsked = [];
  world.sectionCheck = async () => true;
  world.segments = {};
  world.segmentRead = null;
  world.segmentAsked = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the gradebook export', () => {
  it('names the course, the section and how many students left', async () => {
    const res = await gradebookExport(ctx('https://edurankai.test/api/aquintutor/lms/export?course=' + COURSE + '&section=' + SECTION));
    expect(res.status).toBe(200);
    expect(world.audits).toEqual([{
      userId: USER, action: 'export.gradebook', entity: 'lms', entityId: COURSE,
      diff: { sectionId: SECTION, rows: 2, truncated: false },
    }]);
  });

  it('records a whole-course export as having no section', async () => {
    await gradebookExport(ctx('https://edurankai.test/api/aquintutor/lms/export?course=' + COURSE));
    expect(world.audits[0].diff).toEqual({ sectionId: null, rows: 2, truncated: false });
  });

  it('asks whether the section is the course own before reading a grade', async () => {
    await gradebookExport(ctx(GRADES + 'course=' + COURSE + '&section=' + SECTION));
    expect(world.sectionAsked).toEqual([[COURSE, SECTION]]);

    // A whole-course export names no section, so there is nothing to ask.
    world.sectionAsked = [];
    await gradebookExport(ctx(GRADES + 'course=' + COURSE));
    expect(world.sectionAsked).toEqual([]);
  });

  it('refuses a section of another course with 404, before any grade is read or row written', async () => {
    world.sectionCheck = async () => false;
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE + '&section=' + FOREIGN_SECTION));

    expect(res.status).toBe(404);
    expect(await res.text()).toBe('That section is not part of this course');
    expect(world.sectionAsked).toEqual([[COURSE, FOREIGN_SECTION]]);
    expect(world.reads.matrix).toBe(0);
    expect(world.audits).toEqual([]);
  });

  it('treats a section check that could not be read as a failed export, not as a refusal', async () => {
    world.sectionCheck = async () => {
      throw Object.assign(new Error('select 1 from lms_sections ...'), { cause: { message: 'connection terminated unexpectedly' } });
    };
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE + '&section=' + SECTION));

    expect(res.status).toBe(500);
    expect(await res.text()).toContain('connection terminated unexpectedly');
    expect(world.reads.matrix).toBe(0);
    expect(world.audits).toEqual([]);
  });

  it('declares a roster cut short at the limit in the file and in the row', async () => {
    world.matrix = { ...world.matrix, truncated: true };
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE));
    const lines = (await res.text()).split('\r\n');

    expect(lines.filter((l) => l.includes('@example.org'))).toHaveLength(2);
    expect(lines[lines.length - 1]).toBe('# This export stopped at 500 students and is INCOMPLETE. Narrow it to one section and export again.');
    expect(world.audits[0].diff).toEqual({ sectionId: null, rows: 2, truncated: true });
  });

  it('adds no such line to a roster that was not cut short', async () => {
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE));
    expect(await res.text()).not.toContain('INCOMPLETE');
  });

  it('sends nothing and records nothing when the gradebook could not be read in full', async () => {
    // What a failed roster or grades read hands back: an empty or partial matrix, flagged.
    world.matrix = { ...world.matrix, students: [], failed: true };
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE));

    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await res.text()).toBe('The gradebook could not be read in full just now, so nothing was exported. Try again in a moment.');
    expect(world.audits).toEqual([]);
  });

  it('records the course and section in their one canonical spelling', async () => {
    await gradebookExport(ctx(GRADES + 'course=' + COURSE.toUpperCase() + '&section=' + SECTION.toUpperCase()));
    expect(world.audits[0]).toMatchObject({ entityId: COURSE, diff: { sectionId: SECTION } });
    expect(world.sectionAsked).toEqual([[COURSE, SECTION]]);
  });

  it('refuses an id that is not a uuid, before anything is read or recorded', async () => {
    for (const query of ['course=intro-to-ml', 'course={' + COURSE + '}', 'course=' + COURSE + '&section=not-a-section']) {
      const res = await gradebookExport(ctx(GRADES + query));
      expect([query, res.status]).toEqual([query, 400]);
    }
    expect(world.reads).toEqual({ db: 0, matrix: 0, section: 0, exportRows: 0 });
    expect(world.audits).toEqual([]);
  });

  it('answers HEAD with the download headers alone: nothing read, nothing recorded', async () => {
    const res = await gradebookExport(ctx(GRADES + 'course=' + COURSE + '&section=' + SECTION, 'HEAD'));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="grades-course-section.csv"');
    expect(await res.text()).toBe('');
    expect(world.reads).toEqual({ db: 0, matrix: 0, section: 0, exportRows: 0 });
    expect(world.audits).toEqual([]);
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

  it('records the search it ran, trimmed as the query trims it', async () => {
    world.exportRows = [{ email: 'a@example.org' }];
    await contactsExport(ctx(CONTACTS + 'q=%20%20'));
    expect(world.audits[0].diff.filter.q).toBe('');
    await contactsExport(ctx(CONTACTS + 'q=%20ann%20'));
    expect(world.audits[1].diff.filter.q).toBe('ann');
  });

  it('is not reported as cut short when exactly the cap matched', async () => {
    world.exportRows = Array.from({ length: 50000 }, (_, i) => ({ email: 'p' + i + '@example.org' }));
    const res = await contactsExport(ctx(CONTACTS));
    expect(res.headers.get('X-Export-Rows')).toBe('50000');
    expect(res.headers.get('X-Export-Truncated')).toBe('no');
    expect(await res.text()).not.toContain('INCOMPLETE');
    expect(world.audits[0].diff).toMatchObject({ rows: 50000, truncated: false });
  });

  it('says in the file, the headers and the row when the cap cut it short', async () => {
    world.exportRows = Array.from({ length: 50001 }, (_, i) => ({ email: 'p' + i + '@example.org' }));
    const res = await contactsExport(ctx(CONTACTS));
    const body = await res.text();
    expect(res.headers.get('X-Export-Rows')).toBe('50000');
    expect(res.headers.get('X-Export-Truncated')).toBe('yes');
    expect(body.split('\r\n').filter((l) => l.includes('@example.org'))).toHaveLength(50000);
    expect(body.trimEnd().split('\r\n').pop()).toBe('# This export stopped at 50,000 contacts and is INCOMPLETE. Narrow the filter and export again.');
    expect(world.audits[0].diff).toMatchObject({ rows: 50000, truncated: true });
  });

  it('answers HEAD with the download headers alone: nothing read, nothing recorded', async () => {
    world.exportRows = [{ email: 'a@example.org' }];
    const res = await contactsExport(ctx(CONTACTS + 'status=subscribed', 'HEAD'));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="contacts-\d{4}-\d{2}-\d{2}\.csv"$/);
    // These count rows that were read, and a HEAD reads none.
    expect(res.headers.get('X-Export-Rows')).toBeNull();
    expect(res.headers.get('X-Export-Truncated')).toBeNull();
    expect(await res.text()).toBe('');
    expect(world.reads.exportRows).toBe(0);
    expect(world.audits).toEqual([]);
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
    // No list and no segment was asked for, so neither is on the record.
    const filter = { q: 'ann', status: 'all' };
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

  it('records the filter it applied, not the one it was sent', async () => {
    // filterSql drops a status it does not know and a list or segment id that is not a UUID, so
    // this request exports every contact. The query and both rows must say so.
    world.pages = [page(1, 1, null)];
    await (await productContactsExport(ctx(href('status=Subscribed&listId=not-a-uuid&segmentId=12345')))).text();

    expect(world.listed).toHaveLength(1);
    expect(world.listed[0].status).toBe('all');
    expect(world.listed[0].listId).toBeUndefined();
    expect(world.listed[0].segmentId).toBeUndefined();
    expect(stored(world.audits[0].diff.filter)).toEqual({ status: 'all' });
    expect(stored(world.audits[1].diff.filter)).toEqual({ status: 'all' });
  });

  it('keeps a filter it does apply', async () => {
    world.pages = [page(1, 1, null)];
    await (await productContactsExport(ctx(href('status=subscribed&listId=' + LIST + '&tag=alumni')))).text();

    const filter = { status: 'subscribed', listId: LIST, tag: 'alumni' };
    expect(world.listed[0]).toMatchObject(filter);
    expect(stored(world.audits[0].diff.filter)).toEqual(filter);
    expect(stored(world.audits[1].diff.filter)).toEqual(filter);
  });

  it('reads a segment once, applies those rules to every page and records them', async () => {
    const rules = { match: 'all', conditions: [{ field: 'tag', op: 'is', value: 'alumni' }] };
    world.segments = { [SEGMENT]: rules };
    world.pages = [page(1, 2, 'next'), page(3, 1, null)];
    const body = await (await productContactsExport(ctx(href('segmentId=' + SEGMENT)))).text();

    expect(dataLines(body)).toHaveLength(3);
    expect(world.segmentAsked).toEqual([SEGMENT]);
    expect(world.listed).toHaveLength(2);
    for (const f of world.listed) expect(f).toMatchObject({ segmentId: SEGMENT, segmentRules: rules });
    const filter = { status: 'all', segmentId: SEGMENT, segmentRules: rules };
    expect(stored(world.audits[0].diff.filter)).toEqual(filter);
    expect(stored(world.audits[1].diff.filter)).toEqual(filter);
  });

  it('refuses a segment that no longer exists, before anything is read or recorded', async () => {
    world.pages = [page(1, 2, null)];
    const res = await productContactsExport(ctx(href('segmentId=' + SEGMENT)));

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ ok: false, error: 'That segment no longer exists, so nothing was exported.' });
    expect(world.listed).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('treats a segment that could not be read as a failed export, not as a missing segment', async () => {
    world.segmentRead = Object.assign(new Error('select rules ...'), { cause: { message: 'connection terminated' } });
    const res = await productContactsExport(ctx(href('segmentId=' + SEGMENT)));

    expect(res.status).toBe(503);
    expect(world.listed).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it('answers HEAD with the download headers alone: nothing read, nothing recorded', async () => {
    world.pages = [page(1, 2, null)];
    const res = await productContactsExport(ctx(href('q=ann'), 'HEAD'));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="edurankai-contacts-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(await res.text()).toBe('');
    expect(world.listed).toEqual([]);
    expect(world.events).toEqual([]);
    expect(world.audits).toEqual([]);
  });
});

// Letters, warnings and HR documents on the HR desk (the owner, 2026-12-30): the letter endpoint, the
// ownership read the document pages add, the one-record reader, and the pages themselves.
//
// IT LIVES IN src/lib BECAUSE ANYTHING UNDER src/pages IS A ROUTE.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  gate: { ok: true, workspace: { employeeId: 'eeeeeeee-0000-4000-8000-000000000001' }, decidesLeave: false } as any,
  rows: [] as any[],
  fail: null as any,
  queries: [] as { text: string; params: unknown[] }[],
  sent: [] as any[],
  sendResult: { sent: true, message: 'The letter was emailed to someone@example.org.', removed: [] } as any,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: vi.fn(async (q: any) => {
      const { PgDialect: D } = await import('drizzle-orm/pg-core');
      const r = new D().sqlToQuery(q);
      world.queries.push({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
      if (world.fail) throw world.fail;
      return world.rows;
    }),
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));
vi.mock('@/lib/workforce/hr-desk', () => ({ requireHrDesk: vi.fn(async () => world.gate) }));
vi.mock('@/lib/hr/letter-mail', async (orig) => {
  const real: any = await orig();
  return { ...real, sendLetterEmail: vi.fn(async (input: any) => { world.sent.push(input); return world.sendResult; }) };
});

import { POST } from '@/pages/api/portal/hr/letter-send';
import { employeeForDocument } from '@/lib/hr/hr-documents-store';
import { documentIsViewers, listedAsViewers } from '@/lib/hr/letters-desk';
import { TO_VIEWER } from '@/lib/hr/letters-desk-rule';

void PgDialect;
const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

const ME = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'desk.person@example.org', name: 'Desk Person', role: 'hr_staff' };
const PERSON_ID = 'eeeeeeee-0000-4000-8000-000000000002';
const record = (o: any = {}) => ({
  id: PERSON_ID, full_name: 'Some One', employee_code: 'E-2', designation: 'Research Intern', employment_type: 'Internship',
  joining_date: '2026-06-01', last_working_day: '2026-11-30', exit_date: null, work_email: null, personal_email: 'someone@example.org',
  email: 'someone@example.org', is_active: false, user_id: 'bbbbbbbb-0000-4000-8000-000000000002', dept_name: 'Research', ...o,
});
const body = (o: any = {}) => ({
  employeeId: PERSON_ID, typeKey: 'recommendation:recommendation', recipientEmail: 'someone@example.org',
  roleTitle: 'Research Intern', department: 'Research', refNumber: 'LTR-2026-ABCDEF', issueDate: '2026-12-30',
  signatoryName: 'Desk Person', signatoryTitle: 'People Operations', noteHtml: '', letterHtml: '<p>The letter</p>', ...o,
});
const post = (b: any, o: { site?: string; user?: any; raw?: string } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (o.site) headers['sec-fetch-site'] = o.site;
  const request = new Request('https://example.org/api/portal/hr/letter-send', { method: 'POST', headers, body: o.raw ?? JSON.stringify(b) });
  return (POST as any)({ request, locals: { user: o.user === undefined ? ME : o.user } }) as Promise<Response>;
};

beforeEach(() => {
  world.gate = { ok: true, workspace: { employeeId: 'eeeeeeee-0000-4000-8000-000000000001' }, decidesLeave: false };
  world.rows = [record()];
  world.fail = null;
  world.queries = [];
  world.sent = [];
  world.sendResult = { sent: true, message: 'The letter was emailed to someone@example.org.', removed: [] };
});

describe('the desk letter endpoint', () => {
  it('sends a desk letter about somebody else, with the register\'s name, marked as the desk', async () => {
    const res = await post(body({ recipientName: 'A Different Name' }));
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j).toMatchObject({ ok: true, message: 'The letter was emailed to someone@example.org.' });
    expect(world.sent).toHaveLength(1);
    expect(world.sent[0]).toMatchObject({
      actorUserId: ME.id, surface: 'desk', employeeId: PERSON_ID, typeKey: 'recommendation:recommendation', letterHtml: '<p>The letter</p>',
    });
    expect(world.sent[0].ctx).toMatchObject({ recipientName: 'Some One', recipientEmail: 'someone@example.org', refNumber: 'LTR-2026-ABCDEF' });
    // The person was read again, by id, as a bound parameter.
    expect(world.queries[0].text).toContain('FROM hr_employees e');
    expect(world.queries[0].params).toEqual([PERSON_ID]);
  });

  it('passes on a send that failed as a sentence, never as success', async () => {
    world.sendResult = { sent: false, message: 'The letter was NOT sent: refused.', removed: [] };
    const j = await (await post(body())).json();
    expect(j).toMatchObject({ ok: false, message: 'The letter was NOT sent: refused.' });
  });

  const refused: [string, () => Promise<Response>, RegExp, number][] = [
    ['a form from another site', () => post(body(), { site: 'cross-site' }), /another site/, 403],
    ['a body that is not JSON', () => post(null, { raw: '{not json' }), /not readable/, 400],
    ['an empty letter', () => post(body({ letterHtml: '   ' })), /did not reach the server/, 400],
    ['a letter larger than a letter', () => post(body({ letterHtml: 'x'.repeat(200_001) })), /larger than a letter/, 413],
    ['an offer letter', () => post(body({ typeKey: 'offer:offer' })), /not one of them/, 200],
    ['an experience letter', () => post(body({ typeKey: 'offboarding:experience' })), /not one of them/, 200],
    ['a letter about nobody on the register', () => post(body({ employeeId: '' })), /Choose the person from the register/, 200],
    ['a letter to the viewer\'s own address', () => post(body({ recipientEmail: 'Desk.Person@example.org' })), /your own address/, 200],
  ];
  for (const [what, run, msg, status] of refused) {
    it('refuses ' + what + ', and sends nothing', async () => {
      const res = await run();
      expect(res.status).toBe(status);
      const j = await res.json();
      expect(j.ok).toBe(false);
      expect(j.message).toMatch(msg);
      expect(world.sent).toEqual([]);
    });
  }

  it('refuses a letter about the viewer, however the record ties to them', async () => {
    for (const r of [record({ user_id: ME.id }), record({ id: 'eeeeeeee-0000-4000-8000-000000000001' }), record({ work_email: 'DESK.PERSON@example.org' })]) {
      world.rows = [r];
      const j = await (await post(body({ employeeId: r.id }))).json();
      expect(j.ok).toBe(false);
      expect(j.message).toMatch(/your own record/);
    }
    expect(world.sent).toEqual([]);
  });

  it('refuses when there is no such record, or the record could not be read', async () => {
    world.rows = [];
    expect((await (await post(body())).json()).message).toMatch(/Choose the person from the register/);
    world.fail = Object.assign(new Error('select'), { cause: { message: 'canceling statement due to statement timeout' } });
    expect((await (await post(body())).json()).message).toMatch(/could not be read just now/);
    expect(world.sent).toEqual([]);
  });

  it('refuses whoever the desk does not open for, signed in or not', async () => {
    world.gate = { ok: false, title: 'The HR desk is not open to internships', reason: 'Your employee record is an internship.', redirect: null };
    const res = await post(body());
    expect(res.status).toBe(403);
    expect((await res.json()).message).toMatch(/^The HR desk is not open to internships\./);
    world.gate = { ok: false, title: 'Please sign in', reason: 'r', redirect: '/portal/login' };
    expect((await post(body(), { user: null })).status).toBe(401);
    expect(world.sent).toEqual([]);
  });

  it('is the viewer-address sentence the rule names', async () => {
    const j = await (await post(body({ recipientEmail: ME.email }))).json();
    expect(j.message).toBe(TO_VIEWER);
  });
});

describe('the one-record reader', () => {
  it('reads one record by id with the ownership fields, and nothing sensitive', async () => {
    const r = await employeeForDocument(PERSON_ID.toUpperCase());
    expect(r).toMatchObject({ ok: true, value: { id: PERSON_ID, name: 'Some One', userId: 'bbbbbbbb-0000-4000-8000-000000000002', emails: ['someone@example.org', 'someone@example.org'] } });
    const q = world.queries[0].text.toLowerCase();
    for (const word of ['salary', 'bank', 'aadhaar', 'date_of_birth', 'gender', 'address', 'phone']) expect(q.includes(word), word).toBe(false);
    expect(q).toContain('limit 1');
  });
  it('does not read for an id that is not a uuid, and answers null', async () => {
    expect(await employeeForDocument("1' OR '1'='1")).toEqual({ ok: true, value: null });
    expect(world.queries).toEqual([]);
  });
  it('says when the read failed, rather than answering nobody', async () => {
    world.fail = new Error('down');
    const r = await employeeForDocument(PERSON_ID);
    expect(r.ok).toBe(false);
  });
});

describe('whose document it is', () => {
  const viewer = { userId: ME.id, email: ME.email, employeeId: 'eeeeeeee-0000-4000-8000-000000000001' };
  it('reads the record again and finds the viewer by its account or any address on it', async () => {
    world.rows = [record({ user_id: ME.id })];
    expect(await documentIsViewers({ employeeId: PERSON_ID, recipientEmail: 'someone@example.org' }, viewer)).toEqual({ ok: true, own: true });
    world.rows = [record({ personal_email: 'Desk.Person@example.org' })];
    expect(await documentIsViewers({ employeeId: PERSON_ID, recipientEmail: 'someone@example.org' }, viewer)).toEqual({ ok: true, own: true });
    world.rows = [record()];
    expect(await documentIsViewers({ employeeId: PERSON_ID, recipientEmail: 'someone@example.org' }, viewer)).toEqual({ ok: true, own: false });
  });
  it('a document issued to the viewer\'s address, or for their own record, is theirs', async () => {
    world.rows = [record()];
    expect(await documentIsViewers({ employeeId: PERSON_ID, recipientEmail: ME.email }, viewer)).toEqual({ ok: true, own: true });
    world.rows = [];
    expect(await documentIsViewers({ employeeId: viewer.employeeId, recipientEmail: '' }, viewer)).toEqual({ ok: true, own: true });
  });
  it('a document with no record is judged by its address, without a read', async () => {
    expect(await documentIsViewers({ employeeId: null, recipientEmail: 'someone@example.org' }, viewer)).toEqual({ ok: true, own: false });
    expect(world.queries).toEqual([]);
  });
  it('refuses to decide when the record could not be read', async () => {
    world.fail = new Error('down');
    const r = await documentIsViewers({ employeeId: PERSON_ID, recipientEmail: 'someone@example.org' }, viewer);
    expect(r.ok).toBe(false);
  });
  it('the list marks the viewer\'s own by the record id and the address, with no read', () => {
    expect(listedAsViewers({ employeeId: viewer.employeeId, recipientEmail: '' }, viewer)).toBe(true);
    expect(listedAsViewers({ employeeId: PERSON_ID, recipientEmail: 'DESK.PERSON@example.org' }, viewer)).toBe(true);
    expect(listedAsViewers({ employeeId: PERSON_ID, recipientEmail: 'someone@example.org' }, viewer)).toBe(false);
    expect(world.queries).toEqual([]);
  });
});

describe('the desk pages', () => {
  const PAGES = [
    'src/pages/portal/hr/letters/index.astro',
    'src/pages/portal/hr/letters/write.astro',
    'src/pages/portal/hr/warnings/index.astro',
    'src/pages/portal/hr/warnings/[id].astro',
    'src/pages/portal/hr/documents/index.astro',
    'src/pages/portal/hr/documents/[id].astro',
  ];
  it('every one asks the desk gate first, before any read', () => {
    for (const p of PAGES) {
      const s = read(p);
      const iGate = s.indexOf('= await requireHrDesk(user, ');
      expect(iGate, p).toBeGreaterThan(0);
      for (const reader of ['await employeesForDocuments(', 'await listNotices(', 'await getNotice(', 'await getDocument(', 'await listDocuments(']) {
        const i = s.indexOf(reader);
        if (i >= 0) expect(i, p + ' ' + reader).toBeGreaterThan(iGate);
      }
      expect(s, p).toContain('active="letters"');
    }
    const print = read('src/pages/portal/hr/documents/print/[id].ts');
    expect(print.indexOf('await requireHrDesk(')).toBeLessThan(print.indexOf('await getDocument('));
    expect(print.indexOf('await documentIsViewers(')).toBeLessThan(print.indexOf('const html ='));
  });

  it('every page that writes refuses a form from another site before it reads the form', () => {
    for (const p of ['src/pages/portal/hr/warnings/index.astro', 'src/pages/portal/hr/warnings/[id].astro', 'src/pages/portal/hr/documents/index.astro', 'src/pages/portal/hr/documents/[id].astro']) {
      const s = read(p);
      const iSite = s.indexOf('if (crossSitePost(Astro.request)) {');
      expect(iSite, p).toBeGreaterThan(0);
      expect(s.indexOf('await Astro.request.formData()'), p).toBeGreaterThan(iSite);
    }
  });

  it('a warning and a document are issued only after the person is read again and refused if theirs', () => {
    const w = read('src/pages/portal/hr/warnings/index.astro');
    expect(w.indexOf('await employeeForDocument(f.employeeId)')).toBeLessThan(w.indexOf('await issueNotice(f, by)'));
    expect(w.indexOf('deskPersonRefusal(')).toBeLessThan(w.indexOf('await issueNotice(f, by)'));
    const d = read('src/pages/portal/hr/documents/index.astro');
    expect(d.indexOf("await employeeForDocument(String(fd.get('employee_id') || ''))")).toBeLessThan(d.indexOf('await issueDocument({'));
    expect(d).toContain('form.employee_name = person.name;');
    expect(d).toContain('type, employeeId: person.id, employeeName: input.employeeName');
  });

  it('the pickers offer the register without the viewer', () => {
    for (const p of ['src/pages/portal/hr/letters/write.astro', 'src/pages/portal/hr/warnings/index.astro', 'src/pages/portal/hr/documents/index.astro']) {
      expect(read(p), p).toMatch(/othersOnly\(/);
    }
  });

  it('somebody past the list is read on their own, still refused if theirs, and the cap is said', () => {
    for (const p of ['src/pages/portal/hr/letters/write.astro', 'src/pages/portal/hr/documents/index.astro']) {
      const s = read(p);
      const iRead = s.indexOf('const one = await employeeForDocument(pickedId);');
      expect(iRead, p).toBeGreaterThan(0);
      expect(s.indexOf('deskPersonRefusal(pickedAny, viewer)'), p).toBeGreaterThan(iRead);
      expect(s, p).toContain('const picked = pickRefusal ? null : pickedAny;');
      expect(s, p).toMatch(/\{picked && !people\.some\(\((\w)\) => \1\.id === picked\.id\) && <option value=\{picked\.id\} selected>/);
      expect(s, p).toContain('.length >= DOCUMENT_PICKER_LIMIT && <p class="hd-meta">');
    }
    const w = read('src/pages/portal/hr/warnings/index.astro');
    expect(w).toContain('if (one.ok && one.value && one.value.active && othersOnly([one.value], viewer).length) people.unshift(one.value);');
    expect(w).toContain('.length >= DOCUMENT_PICKER_LIMIT && <p class="hd-meta">');
  });

  it('a document or warning about the viewer is refused on its own page, and its forms are not taken', () => {
    const d = read('src/pages/portal/hr/documents/[id].astro');
    expect(d).toContain('const owner = res && res.ok && res.value ? await documentIsViewers(res.value, viewer) : null;');
    expect(d).toMatch(/: owner && !owner\.ok\s+\? \{ title: 'This document could not be checked', reason: owner\.error \}/);
    expect(d).toMatch(/: owner && owner\.own\s+\? \{ title: 'This document is about you'/);
    expect(d).toContain("if (!refusal && res && res.ok && res.value && Astro.request.method === 'POST') {");
    const w = read('src/pages/portal/hr/warnings/[id].astro');
    expect(w).toContain('const aboutMe = !!n && isOwnPerson({ id: n.employeeId, userId: n.employeeUserId, emails: [n.employeeEmail] }, viewer);');
    expect(w).toMatch(/: aboutMe\s+\? \{ title: 'This warning is about you'/);
    expect(w).toContain("if (!refusal && n && Astro.request.method === 'POST') {");
    // The frame renders a refusal and nothing else, which is what keeps the letter off the screen.
    expect(read('src/components/workforce/HrDeskFrame.astro')).toContain('{refusal ? (');
  });

  it('the letter page sends to the desk endpoint with the person, and its script compiles', () => {
    const s = read('src/pages/portal/hr/letters/write.astro');
    expect(s).toContain("fetch('/api/portal/hr/letter-send'");
    expect(s).toContain("employeeId: builder ? builder.getAttribute('data-employee') : ''");
    expect(s).not.toContain('/api/admin/');
    const blocks = [...s.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(1);
    // eslint-disable-next-line no-new-func
    expect(() => new Function(blocks[0])).not.toThrow();
  });

  it('the desk tab and the desk home open the letters', () => {
    expect(read('src/components/workforce/HrDeskFrame.astro')).toContain("{ key: 'letters', label: 'Letters', href: '/portal/hr/letters' }");
    expect(read('src/pages/portal/hr/index.astro')).toContain('href="/portal/hr/letters"');
    const hub = read('src/pages/portal/hr/letters/index.astro');
    for (const href of ['/portal/hr/offers', '/portal/hr/work#completions', '/portal/hr/documents', '/portal/hr/warnings', '/portal/hr/letters/write?kind=recommendation', '/portal/hr/letters/write?kind=twmic', '/portal/hr/letters/write?kind=completion']) {
      expect(hub, href).toContain('href="' + href + '"');
    }
  });

  it('no page puts an emoji on screen', () => {
    for (const p of [...PAGES, 'src/pages/portal/hr/documents/print/[id].ts', 'src/pages/api/portal/hr/letter-send.ts']) {
      expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(read(p)), p).toBe(false);
    }
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  execute: vi.fn(),
  transaction: vi.fn(),
  limit: vi.fn(),
  link: null as any,
  account: null as any,
  roleRow: null as any,
  txStatements: [] as string[],
  txQueries: [] as any[],
  form: null as any,
  blocked: false,
  failLookup: false,
  failInsert: false,
  statements: [] as string[],
  insertQueries: [] as any[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: (query: any) => state.execute(query),
    transaction: (fn: any) => state.transaction(fn),
  },
}));

vi.mock('@/lib/public-form-limit', () => ({
  clientIp: () => '192.0.2.10',
  overPublicFormLimit: (...args: any[]) => state.limit(...args),
}));

vi.mock('@/lib/razorpay', () => ({
  createOrder: vi.fn(),
  getPublicKeyId: vi.fn(() => ''),
  isConfigured: vi.fn(() => false),
}));

vi.mock('@/lib/fx', () => ({
  convertToInrPaise: vi.fn(),
}));

import { POST } from './submit';

const publishedForm = {
  id: 'form-test-id',
  slug: 'test-form',
  title: 'Test form',
  fields: [
    { key: 'name', type: 'text', label: 'Name', required: true, section: 'About' },
    { key: 'email', type: 'email', label: 'Email', required: true, section: 'About' },
    { key: 'choice', type: 'radio', label: 'Choice', options: ['A', 'B'], section: 'Details' },
  ],
  fee_chf: 0,
  success_message: 'Recorded successfully.',
};

function queryText(query: any): string {
  return (query?.queryChunks || []).map((chunk: any) => {
    if (Array.isArray(chunk?.value)) return chunk.value.join('');
    if (Array.isArray(chunk?.queryChunks)) return queryText(chunk);
    return '';
  }).join('');
}

function request(body: string | unknown): Request {
  return new Request('https://www.edurankai.in/api/forms/submit', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '192.0.2.10, 10.0.0.1',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function submit(body: string | unknown): Promise<Response> {
  return POST({
    request: request(body),
    clientAddress: '192.0.2.10',
    locals: { user: null },
  } as any);
}

function execute(query: any): any[] {
  const text = queryText(query);
  state.statements.push(text);
  if (/SELECT \* FROM forms/.test(text)) {
    if (state.failLookup) throw new Error('database unavailable');
    return state.form ? [state.form] : [];
  }
  if (/FROM form_role_links/.test(text)) return state.link ? [state.link] : [];
  if (/FROM users/.test(text)) return state.account ? [state.account] : [];
  if (/INSERT INTO form_responses/.test(text)) {
    if (state.failInsert) throw new Error('database unavailable');
    state.insertQueries.push(query);
    return [];
  }
  throw new Error(`Unexpected SQL in submit test: ${text}`);
}

// Inside the application transaction: the role read, then the per-applicant lock. The test stops at
// the lock, because reaching it is what "the posting was accepted as open" means here.
async function txExecute(query: any): Promise<any[]> {
  const text = queryText(query);
  state.txStatements.push(text);
  state.txQueries.push(query);
  if (/FROM roles r/.test(text)) return state.roleRow ? [state.roleRow] : [];
  if (/pg_advisory_xact_lock/.test(text)) throw new Error('stopped after the posting check');
  throw new Error(`Unexpected SQL in submit transaction test: ${text}`);
}

beforeEach(() => {
  state.form = structuredClone(publishedForm);
  state.link = null;
  state.account = null;
  state.roleRow = null;
  state.txStatements.length = 0;
  state.txQueries.length = 0;
  state.transaction.mockImplementation(async (fn: any) => fn({ execute: txExecute }));
  state.blocked = false;
  state.failLookup = false;
  state.failInsert = false;
  state.statements.length = 0;
  state.insertQueries.length = 0;
  state.limit.mockClear();
  state.execute.mockImplementation(execute);
  state.limit.mockImplementation(async () => ({ blocked: state.blocked, used: 1 }));
});

describe('POST /api/forms/submit', () => {
  it('validates and persists a successful free-form response', async () => {
    const response = await submit({ slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org', choice: 'A', extra: 'ignored' } });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, done: true, message: 'Recorded successfully.' });
    expect(state.statements.filter((statement) => /INSERT INTO form_responses/.test(statement))).toHaveLength(1);
    const insertSql = queryText(state.insertQueries[0]);
    expect(insertSql).toContain('{"name":"A. Respondent","email":"a@example.org","choice":"A"}');
    expect(insertSql).not.toContain('extra');
  });

  it('treats repeated ordinary form POSTs as separate responses rather than idempotent retries', async () => {
    const body = { slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org' } };
    const first = await submit(body);
    const second = await submit(body);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(state.insertQueries).toHaveLength(2);
  });

  it('rejects a missing required answer without persisting a response', async () => {
    const response = await submit({ slug: 'test-form', data: { email: 'a@example.org' } });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Name');
    expect(state.statements.some((statement) => /INSERT INTO form_responses/.test(statement))).toBe(false);
  });

  it('rejects invalid field-specific values without persisting a response', async () => {
    const response = await submit({ slug: 'test-form', data: { name: 'A. Respondent', email: 'not-an-email', choice: 'A' } });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('valid email');
    expect(state.statements.some((statement) => /INSERT INTO form_responses/.test(statement))).toBe(false);
  });

  it('rejects malformed JSON and non-object answer payloads', async () => {
    const malformed = await submit('{');
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error).toBe('invalid JSON');

    const invalidAnswers = await submit({ slug: 'test-form', data: ['not', 'an', 'object'] });
    expect(invalidAnswers.status).toBe(400);
    expect((await invalidAnswers.json()).error).toContain('valid form responses');

    const invalidRequest = await submit(['not', 'an', 'object']);
    expect(invalidRequest.status).toBe(400);
  });

  it('does not accept unpublished or nonexistent forms', async () => {
    state.form = null;
    const response = await submit({ slug: 'draft-or-missing', data: { name: 'A. Respondent' } });
    expect(response.status).toBe(404);
    expect(state.statements).toHaveLength(1);
    expect(state.statements[0]).toContain('is_published = true');
  });

  it('returns a service error if the database cannot load the published form', async () => {
    state.failLookup = true;
    const response = await submit({ slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org' } });
    expect(response.status).toBe(503);
    expect((await response.json()).ok).toBe(false);
  });

  it('returns a service error if persisting an otherwise valid response fails', async () => {
    state.failInsert = true;
    const response = await submit({ slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org' } });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('could not record');
    expect(state.statements.some((statement) => /INSERT INTO form_responses/.test(statement))).toBe(true);
  });

  it('refuses a request when the public submission limiter blocks it', async () => {
    state.blocked = true;
    const response = await submit({ slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org' } });
    expect(response.status).toBe(429);
    expect(state.statements).toHaveLength(0);
    expect(state.limit).toHaveBeenCalledWith('forms-submit', '192.0.2.10', { whenUnavailable: 'refuse' });
  });

  it('rejects a response that exceeds the stored JSON size limit', async () => {
    state.form.fields = Array.from({ length: 7 }, (_, index) => ({
      key: `answer_${index}`,
      type: 'textarea',
      label: `Answer ${index}`,
      required: false,
    }));
    const data = Object.fromEntries(state.form.fields.map((field: any) => [field.key, 'x'.repeat(20_000)]));
    const response = await submit({ slug: 'test-form', data });

    expect(response.status).toBe(413);
    expect(state.statements.some((statement) => /INSERT INTO form_responses/.test(statement))).toBe(false);
  });

  it('rejects a published form whose saved definition is not ready for submissions', async () => {
    state.form.fields = [{ key: 'choice', type: 'select', label: 'Choice', options: [] }];
    const response = await submit({ slug: 'test-form', data: { choice: 'anything' } });
    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain('temporarily unavailable');
    expect(state.statements.some((statement) => /INSERT INTO form_responses/.test(statement))).toBe(false);
  });
});

// A form linked to a posting creates an application, and decides "is this posting still on offer" by
// the careers pages' rule (src/lib/xscale/public-role.ts), not by is_open and the deadline alone.
describe('POST /api/forms/submit, a form linked to a posting', () => {
  const applicant = { id: 'user-test-id', role: 'applicant' };
  const answers = { slug: 'test-form', data: { name: 'A. Respondent', email: 'a@example.org', choice: 'A' } };
  const role = (over: Record<string, unknown>) => ({
    id: 'role-test-id', title: 'Analyst', level: 'Mid', department_id: 'research',
    is_open: true, application_deadline: null, job_status: null, ...over,
  });
  function linked(): void {
    state.link = {
      role_id: 'role-test-id', name_field_key: 'name', email_field_key: 'email', phone_field_key: '',
      reviewer_user_id: null, role_title: 'Analyst', level: 'Mid', department_id: 'research',
      department_name: 'Research', is_open: true, application_deadline: null,
    };
    state.account = { id: 'user-test-id', email: 'a@example.org', email_verified: true, role: 'applicant' };
  }
  const submitAsApplicant = () => POST({ request: request(answers), clientAddress: '192.0.2.10', locals: { user: applicant } } as any);

  it('refuses a posting closed with the status button although its box is ticked (D1)', async () => {
    linked();
    for (const job_status of ['CLOSED', 'PAUSED', 'FILLED', 'HELD', ' on_hold', 'DRAFT', 'ARCHIVED']) {
      state.roleRow = role({ job_status });
      state.txStatements.length = 0;
      const response = await submitAsApplicant();
      expect({ job_status, status: response.status }).toEqual({ job_status, status: 409 });
      expect((await response.json()).error).toBe('This position is no longer accepting applications.');
      expect(state.txStatements.some((t) => /pg_advisory_xact_lock/.test(t))).toBe(false);
    }
  });

  it('refuses a published posting whose box is unticked, and one past its closing time', async () => {
    linked();
    for (const over of [{ job_status: 'PUBLISHED', is_open: false }, { application_deadline: new Date(Date.now() - 60_000).toISOString() }]) {
      state.roleRow = role(over);
      const response = await submitAsApplicant();
      expect(response.status).toBe(409);
    }
  });

  it('reads the status through the row, and lets a posting on offer through to the application', async () => {
    linked();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const job_status of [null, 'PUBLISHED', ' published ']) {
      state.roleRow = role({ job_status, application_deadline: new Date(Date.now() + 86_400_000).toISOString() });
      state.txStatements.length = 0;
      const response = await submitAsApplicant();
      // The stand-in stops at the per-applicant lock, which is only reached once the posting passed.
      expect(state.txStatements.some((t) => /pg_advisory_xact_lock/.test(t))).toBe(true);
      expect(response.status).toBe(503);
    }
    expect(state.txStatements[0]).toContain("to_jsonb(r)->>'job_status' AS job_status");
    log.mockRestore();
  });

  it('takes one lock per person whatever the role, as its one-active check spans roles', async () => {
    linked();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.roleRow = role({ job_status: 'PUBLISHED', application_deadline: new Date(Date.now() + 86_400_000).toISOString() });
    state.txQueries.length = 0;
    await submitAsApplicant();
    log.mockRestore();
    const lock = state.txQueries.find((q) => /pg_advisory_xact_lock/.test(queryText(q)));
    expect(lock).toBeTruthy();
    const { PgDialect } = await import('drizzle-orm/pg-core');
    expect(new PgDialect().sqlToQuery(lock).params).toEqual(['application:' + state.account.id]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  execute: vi.fn(),
  denied: null as Response | null,
  audits: [] as any[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: (...args: any[]) => state.execute(...args),
  },
}));

vi.mock('@/lib/auth/api-guard', () => ({
  denyAdminApi: vi.fn(async () => state.denied),
}));

vi.mock('@/lib/audit', () => ({
  logAudit: async (row: any) => { state.audits.push(row); return { ok: true }; },
}));

import { GET as exportCsv } from './export/[id]';
import { GET as exportJson } from './export-json/[id]';

const savedFields = [
  { key: 'name', type: 'text', label: 'Name', required: true },
  { key: 'comment', type: 'textarea', label: 'Comment', required: false },
];

function context(method = 'GET'): any {
  return {
    params: { id: 'form-id' },
    locals: { user: null },
    request: new Request('https://edurankai.test/api/forms/export/form-id', { method }),
  };
}

beforeEach(() => {
  state.denied = null;
  state.audits = [];
  state.execute.mockReset();
  state.execute.mockImplementation(async (query: any) => {
    const text = (query?.queryChunks || []).map((chunk: any) =>
      Array.isArray(chunk?.value) ? chunk.value.join('') : '',
    ).join('');
    if (/SELECT slug, fields FROM forms/.test(text)) {
      return [{ slug: 'safe-form', fields: JSON.stringify(savedFields) }];
    }
    if (/SELECT id, slug, title, fields FROM forms/.test(text)) {
      return [{ id: 'form-id', slug: 'safe-form', title: 'Safe form', fields: JSON.stringify(savedFields) }];
    }
    if (/FROM form_responses/.test(text)) {
      return [{
        created_at: new Date('2026-10-24T00:00:00.000Z'),
        respondent_name: '=HYPERLINK("https://bad.invalid","click")',
        respondent_email: 'respondent@example.org',
        respondent_phone: null,
        payment_status: 'none',
        data: {
          name: '=HYPERLINK("https://bad.invalid","click")',
          comment: 'Line 1, "quoted"\nLine 2',
          undeclared: 'must not be exported',
        },
      }];
    }
    throw new Error(`Unexpected export query: ${text}`);
  });
});

describe('Forms response exports', () => {
  it('denies unauthorized CSV and JSON export before querying response data', async () => {
    state.denied = new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), { status: 401 });

    const csv = await exportCsv(context());
    const json = await exportJson(context());

    expect(csv.status).toBe(401);
    expect(json.status).toBe(401);
    expect(state.execute).not.toHaveBeenCalled();
  });

  it('exports normalized saved JSON fields as safe CSV, with private no-store headers', async () => {
    const response = await exportCsv(context());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="safe-form-responses.csv"');
    expect(body).toContain("'=HYPERLINK");
    expect(body).toContain('"Line 1, ""quoted""\nLine 2"');
    expect(body).not.toContain('must not be exported');
  });

  it('exports JSON with only the declared response answers', async () => {
    const response = await exportJson(context());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.questions.map((question: any) => question.key)).toEqual(['name', 'comment']);
    expect(body.responses[0].answers).toEqual({
      name: '=HYPERLINK("https://bad.invalid","click")',
      comment: 'Line 1, "quoted"\nLine 2',
      undeclared: 'must not be exported',
    });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('answers HEAD on either export with the headers alone: nothing read, nothing recorded', async () => {
    const csv = await exportCsv(context('HEAD'));
    const json = await exportJson(context('HEAD'));

    expect([csv.status, json.status]).toEqual([200, 200]);
    expect(csv.headers.get('content-disposition')).toBe('attachment; filename="form-responses.csv"');
    expect(json.headers.get('content-disposition')).toBe('attachment; filename="form-responses.json"');
    expect(json.headers.get('cache-control')).toBe('private, no-store');
    expect(await csv.text()).toBe('');
    expect(await json.text()).toBe('');
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.audits).toEqual([]);
  });

  it('records each export, whichever format it left in, with how many responses left', async () => {
    await exportCsv(context());
    await exportJson(context());

    expect(state.audits).toEqual([
      expect.objectContaining({ action: 'export.form_responses', entity: 'forms', entityId: 'form-id', diff: { rows: 1, format: 'csv' } }),
      expect.objectContaining({ action: 'export.form_responses', entity: 'forms', entityId: 'form-id', diff: { rows: 1, format: 'json' } }),
    ]);
  });

  it('records nothing when it refuses', async () => {
    state.denied = new Response('{}', { status: 403 });
    await exportCsv(context());
    await exportJson(context());
    expect(state.audits).toEqual([]);
  });
});

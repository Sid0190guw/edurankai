// Is this completion the actor's own? The database is a fake that records each statement and answers
// what the test says. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  answer: [] as any[],
  fail: false,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      world.queries.push({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
      if (world.fail) {
        const err: any = new Error('Failed query: ' + r.sql);
        err.cause = { message: 'connection refused' };
        throw err;
      }
      return world.answer;
    },
  },
}));

import { completionTargetOwnership, completionSelfRefusal } from './completion-self';

const TARGET = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const ACTOR = '7d1e2f3a-4b5c-4d6e-8f70-112233445566';

beforeEach(() => {
  world.queries = [];
  world.answer = [];
  world.fail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('completionTargetOwnership', () => {
  it('is own when the record carries the actor\'s account', async () => {
    world.answer = [{ by_account: true, by_address: false }];
    expect(await completionTargetOwnership(TARGET, { id: ACTOR, email: 'x@example.test' })).toBe('own');
  });

  it('is own when an unlinked record carries the actor\'s sign-in address', async () => {
    world.answer = [{ by_account: false, by_address: true }];
    expect(await completionTargetOwnership(TARGET, { id: ACTOR, email: 'X@Example.test' })).toBe('own');
    // Compared lower-cased, and the address half asks only of a record with no account.
    expect(world.queries[0].params).toContain('x@example.test');
    expect(world.queries[0].text).toContain('user_id IS NULL AND');
  });

  it('is somebody else\'s when neither matches, or when there is no such record', async () => {
    world.answer = [{ by_account: false, by_address: false }];
    expect(await completionTargetOwnership(TARGET, { id: ACTOR, email: 'x@example.test' })).toBe('other');
    world.answer = [];
    expect(await completionTargetOwnership(TARGET, { id: ACTOR })).toBe('other');
  });

  it('is unknown when the read fails, and the failure reaches the log', async () => {
    world.fail = true;
    expect(await completionTargetOwnership(TARGET, { id: ACTOR, email: 'x@example.test' })).toBe('unknown');
    expect(console.error).toHaveBeenCalled();
  });

  it('is unknown, without asking, when either id is missing or not an id', async () => {
    expect(await completionTargetOwnership(TARGET, { id: null })).toBe('unknown');
    expect(await completionTargetOwnership('not-an-id', { id: ACTOR })).toBe('unknown');
    expect(world.queries.length).toBe(0);
  });

  it('casts the parameters, never the columns, and matches the target in either case', async () => {
    world.answer = [{ by_account: false, by_address: false }];
    await completionTargetOwnership(TARGET.toUpperCase(), { id: ACTOR.toUpperCase(), email: '' });
    const q = world.queries[0];
    expect(q.text).not.toMatch(/user_id::|\bid::/);
    expect(q.params).toContain(TARGET);
    expect(q.params).toContain(ACTOR);
  });
});

describe('completionSelfRefusal', () => {
  it('refuses your own record and an unknown answer, and lets somebody else\'s through', () => {
    expect(completionSelfRefusal('own')).toContain('your own record');
    expect(completionSelfRefusal('unknown')).toContain('could not be confirmed');
    expect(completionSelfRefusal('other')).toBeNull();
  });
});

describe('the admin completions page asks before any per-person action', () => {
  const page = readFileSync(resolve(__dirname, '../../..', 'src/pages/admin/hr/completions/index.astro'), 'utf8');

  it('refuses on your own record before reading the engagement or acting on it', () => {
    const guard = page.indexOf('completionSelfRefusal(await completionTargetOwnership(employeeId, { id: user.id, email: user.email }))');
    const list = page.indexOf('const list = await listEngagements({ employeeId });');
    expect(guard).toBeGreaterThan(0);
    expect(list).toBeGreaterThan(guard);
    for (const call of ['setEndDate(employeeId', 'notifyLead(e', 'issueCompletionCertificate(e', 'holdCompletion(e', 'reopenCompletion(employeeId', 'closeConcludedRecord(e']) {
      const at = page.indexOf(call, guard);
      expect(at, call).toBeGreaterThan(list);
    }
  });

  it('is behind the write permission as well', () => {
    expect(page.indexOf('if (!mayWrite) {')).toBeLessThan(page.indexOf('completionSelfRefusal('));
  });
});

describe('the lead\'s review page decides only when the viewer is confirmed not to be the person', () => {
  const page = readFileSync(resolve(__dirname, '../../..', 'src/pages/portal/manager/completion/[employeeId].astro'), 'utf8');

  it('works out access before the POST handler, and writes only when it may decide', () => {
    const access = page.indexOf('const access = completionReviewAccess(');
    const refusedPost = page.indexOf("if (Astro.request.method === 'POST' && allowed && !access.decide)");
    const decidingPost = page.indexOf("} else if (Astro.request.method === 'POST' && access.decide && eng)");
    expect(access).toBeGreaterThan(0);
    expect(refusedPost).toBeGreaterThan(access);
    expect(decidingPost).toBeGreaterThan(refusedPost);
    expect(page.indexOf('issueUniversalCertificate({', decidingPost)).toBeGreaterThan(decidingPost);
  });

  it('offers the review form only to somebody who may decide', () => {
    expect(page).toContain('{view && !view.outcome && access.decide && (');
  });

  it('counts only "no record at all" as not the person; a closed record stays unknown', () => {
    expect(page).toContain("} else if (me.code === 'no-employee-record') {");
    expect(page).not.toContain("me.code === 'inactive'");
  });

  it('compares the ids lower-cased', () => {
    expect(page).toContain("const employeeId = String(Astro.params.employeeId || '').trim().toLowerCase();");
  });
});

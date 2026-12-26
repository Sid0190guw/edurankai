// The two places in roles-ext.ts that read ONE posting's status (Recruitment C2b-1):
//   getRoleExtension()     - the job page decides from it whether the posting has a public page;
//   refuseIfNotAccepting() - step 6 of /apply asks it at submission.
// Both read job_status through the row, because the column is added by hand-run SQL, and a read that
// names a missing column used to leave the status empty (a held posting rendered as an ordinary page)
// or fail open (a closed posting accepted the application).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({ answers: [] as unknown[], sent: [] as string[] }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { PgDialect: D } = await import('drizzle-orm/pg-core');
      world.sent.push(new D().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim());
      const a = world.answers.shift();
      if (a instanceof Error) throw a;
      return a ?? [];
    },
  },
}));
vi.mock('@/lib/xscale/schema', () => ({ ensureXscaleSchema: async () => {} }));

import { getRoleExtension, refuseIfNotAccepting } from './roles-ext';

beforeEach(() => { world.answers = []; world.sent = []; });

describe('getRoleExtension', () => {
  it('reads the status again on its own when the extended columns cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    world.answers = [new Error('column "division_id" does not exist'), [{ job_status: 'HELD', valid_through: '2027-01-31T00:00:00Z' }]];
    const ext = await getRoleExtension('role-test-id');
    expect(ext.jobStatus).toBe('HELD');
    expect(ext.validThrough).toBe('2027-01-31T00:00:00.000Z');
    expect(ext.divisionId).toBe(null);
    expect(world.sent[1]).toContain("to_jsonb(r)->>'job_status' AS job_status");
    expect(world.sent[1]).toContain("to_jsonb(r)->>'valid_through' AS valid_through");
    log.mockRestore();
  });

  it('returns the empty extension, and says so in the log, when the status cannot be read either', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    world.answers = [new Error('connection terminated'), new Error('connection terminated')];
    const ext = await getRoleExtension('role-test-id');
    expect(ext.jobStatus).toBe(null);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('ignores a closing date it cannot read rather than throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    world.answers = [new Error('column "career_level" does not exist'), [{ job_status: 'PUBLISHED', valid_through: 'not a date' }]];
    const ext = await getRoleExtension('role-test-id');
    expect(ext.jobStatus).toBe('PUBLISHED');
    expect(ext.validThrough).toBe(null);
    log.mockRestore();
  });
});

describe('refuseIfNotAccepting', () => {
  const row = (over: Record<string, unknown>) => [{ title: 'Analyst', is_open: true, job_status: null, application_deadline: null, ...over }];

  it('reads the status through the row', async () => {
    world.answers = [row({})];
    expect(await refuseIfNotAccepting('role-test-id')).toBe(null);
    expect(world.sent[0]).toContain("to_jsonb(r)->>'job_status' AS job_status");
    expect(world.sent[0]).not.toMatch(/SELECT title, is_open, job_status/);
  });

  it('refuses D1 and D2 rows, and lets a posting on offer through', async () => {
    for (const [over, refused] of [
      [{ job_status: 'CLOSED' }, true],
      [{ job_status: ' on_hold ' }, true],
      [{ job_status: 'PUBLISHED', is_open: false }, true],
      [{ job_status: null, is_open: false }, true],
      [{ application_deadline: new Date(Date.now() - 1000).toISOString() }, true],
      [{ job_status: ' published ' }, false],
      [{ application_deadline: new Date(Date.now() + 86_400_000).toISOString() }, false],
    ] as Array<[Record<string, unknown>, boolean]>) {
      world.answers = [row(over)];
      const refusal = await refuseIfNotAccepting('role-test-id');
      expect({ over, refused: refusal !== null }).toEqual({ over, refused });
      if (refusal) expect(refusal).toContain('Nothing you entered has been submitted.');
    }
  });
});

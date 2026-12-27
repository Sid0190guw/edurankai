// src/lib/recruitment/waitlist.test.ts — the stored waitlist, its order, and the panel and desk views
// built on it. The database is a fake that records each statement; nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  next: [] as any[],
  fail: null as null | { message: string; code?: string },
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql, params } = new PgDialect().sqlToQuery(q);
      world.sent.push({ text: sql.replace(/\s+/g, ' ').trim(), params });
      if (world.fail) throw Object.assign(new Error('Failed query'), { cause: world.fail });
      return world.next.shift() ?? [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async (_k: string, fn: () => Promise<void>) => fn() }));

import {
  addToWaitlist, addApplyPlace, closeWaitlistEntry, readWaitlist, waitingPlace, waitingApplyPlace, waitlistShape, positionOf, waitlistView, addProblems, ensureWaitlistSchema,
  applicationIsOpen, NOT_SET_UP, OLD_SHAPE, APPLY_ADDED_BY, WAITING_CAP, CLOSED_SHOWN,
  type WaitlistEntry, type WaitlistRead,
} from './waitlist';
import { offerSeatPanelView } from './offer-seat-panel';
import { deskWaitlistView, deskMayHandleEntry, deskMayTouchWaitlistEntry } from './desk-post';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const APP = (n: number) => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const VIEWER = '7d1e2f3a-4b5c-4d6e-8f70-998877665544';
const actor = { userId: '7d1e2f3a-4b5c-4d6e-8f70-112233445566', name: 'A Person' };
const entry = (n: number, over: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
  id: 'w' + n, roleId: ROLE, applicationId: APP(n), status: 'waiting', note: '', addedBy: 'A Person', source: 'staff',
  addedAt: '2026-12-' + String(10 + n).padStart(2, '0') + 'T09:00:00.000000Z', addedOn: '2026-12-' + String(10 + n).padStart(2, '0'),
  closedAt: null, closedOn: null, closedBy: null, closeReason: null,
  applicationStatus: 'interview', active: true, viewerOwns: false, ...over,
});
const read = (rows: WaitlistEntry[], over: Partial<WaitlistRead> = {}): WaitlistRead => ({ readable: true, tableMissing: false, rows, reason: null, closedTotal: rows.filter((r) => r.status !== 'waiting').length, truncated: false, ...over });
const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: 'w' + n, role_id: ROLE, application_id: APP(n), status: 'waiting', note: null, added_by_name: null,
  added_at_iso: '2026-12-1' + n + 'T21:00:00.000001Z', added_on: '2026-12-1' + (n + 1), closed_at_iso: null, closed_on: null,
  closed_by_name: null, close_reason: null, application_status: 'interview', application_found: true, viewer_owns: false, ...over,
});

beforeEach(() => { world.sent = []; world.next = []; world.fail = null; });

describe('the table', () => {
  it('is one table with a partial unique index on what is waiting, and no foreign key', async () => {
    await ensureWaitlistSchema();
    const all = world.sent.map((s) => s.text).join('\n');
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS recruit_waitlist/);
    expect(all).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS recruit_waitlist_waiting_uq ON recruit_waitlist \(role_id, application_id\) WHERE status = 'waiting'/);
    expect(all).not.toMatch(/REFERENCES/);
  });

  it('has the second shape: an actor that may be empty and a source, and brings the first shape up to it', async () => {
    await ensureWaitlistSchema();
    const all = world.sent.map((s) => s.text);
    const create = all.find((t) => /^CREATE TABLE IF NOT EXISTS recruit_waitlist/.test(t)) || '';
    expect(create).toMatch(/added_by_user_id UUID,/);
    expect(create).not.toMatch(/added_by_user_id UUID NOT NULL/);
    expect(create).toMatch(/source VARCHAR\(12\) NOT NULL DEFAULT 'staff'/);
    // CREATE TABLE IF NOT EXISTS leaves a table made for C2a as it is, so the two changes are ALTERs,
    // run after it and before the indexes, and each does nothing on a table that already has it.
    const drop = all.indexOf('ALTER TABLE recruit_waitlist ALTER COLUMN added_by_user_id DROP NOT NULL');
    const add = all.indexOf("ALTER TABLE recruit_waitlist ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'staff'");
    expect(drop).toBeGreaterThan(all.indexOf(create));
    expect(add).toBeGreaterThan(drop);
    expect(all.findIndex((t) => /recruit_waitlist_waiting_uq/.test(t))).toBeGreaterThan(add);
    // A new ensure key, so a process that ran the first shape's ensure runs this one too.
    const src = readFileSync(resolve(__dirname, 'waitlist.ts'), 'utf8');
    expect(src).toMatch(/ensureOnce\('recruitment_waitlist_v2'/);
  });

  it('the hand-run script makes the same second shape, and its check says whether it did', () => {
    const schema = readFileSync(resolve(__dirname, '../../..', 'db/recruitment-waitlist-schema.sql'), 'utf8');
    expect(schema).toMatch(/\n  added_by_user_id\s+UUID,/);
    expect(schema).toMatch(/\n  source\s+VARCHAR\(12\) NOT NULL DEFAULT 'staff'\n\);/);
    expect(schema).toContain('ALTER TABLE recruit_waitlist ALTER COLUMN added_by_user_id DROP NOT NULL;');
    expect(schema).toContain("ALTER TABLE recruit_waitlist ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'staff';");
    expect(schema).toMatch(/has_source/);
    expect(schema).toMatch(/actor_may_be_empty/);
    // Nothing in it opens or closes a transaction: pasted into the SQL editor it is one already.
    expect(schema).not.toMatch(/^\s*(BEGIN|COMMIT)\b/m);
  });

  it('the hand-run script and the button create the same table, and the reverse script runs nothing as pasted', () => {
    const file = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
    const schema = file('db/recruitment-waitlist-schema.sql');
    for (const col of ['role_id', 'application_id', 'status', 'note', 'added_by_user_id', 'added_by_name', 'added_at', 'closed_at', 'closed_by_user_id', 'closed_by_name', 'close_reason']) {
      expect(schema, col).toMatch(new RegExp('\\n  ' + col + '\\s'));
    }
    expect(schema).toMatch(/recruit_waitlist_waiting_uq/);
    const rollback = file('db/recruitment-waitlist-rollback.sql');
    expect(rollback).toMatch(/confirm boolean := FALSE;/);
    expect(rollback.split('DROP TABLE').length - 1).toBe(1);
    const boot = file('src/lib/bootstrap-modules.ts');
    expect(boot).toMatch(/name: 'recruitment-waitlist', run: async \(\) => \(await import\('@\/lib\/recruitment\/waitlist'\)\)\.ensureWaitlistSchema\(\)/);
    const clock = file('db/hiring-deadlines-rollback.sql');
    expect(clock).toMatch(/confirm boolean := FALSE;/);
    for (const t of ['hiring_deadline_settings', 'hiring_role_priorities', 'hiring_deadline_extensions', 'hiring_deadline_closures']) expect(clock).toContain('DROP TABLE IF EXISTS ' + t + ';');
  });

  it('says whether one application has a place waiting on one role, with one statement that returns a yes or no', async () => {
    world.next = [[{ waiting: 1 }]];
    expect(await waitingPlace(ROLE, APP(1))).toBe('waiting');
    expect(world.sent[0].text).toBe("SELECT 1 AS waiting FROM recruit_waitlist WHERE role_id = $1::uuid AND application_id = $2::uuid AND status = 'waiting' LIMIT 1");
    expect(world.sent[0].params).toEqual([ROLE, APP(1)]);
    expect(await waitingPlace(ROLE, APP(1))).toBe('none');
    world.fail = { message: 'relation "recruit_waitlist" does not exist', code: '42P01' };
    expect(await waitingPlace(ROLE, APP(1))).toBe('missing');
    world.fail = { message: 'canceling statement due to statement timeout', code: '57014' };
    expect(await waitingPlace(ROLE, APP(1))).toBe('unknown');
    // An id that is not one is never sent, and nothing is claimed about it.
    world.fail = null;
    world.sent = [];
    expect(await waitingPlace('nope', APP(1))).toBe('unknown');
    expect(await waitingPlace(ROLE, '')).toBe('unknown');
    expect(world.sent).toEqual([]);
  });

  it('says whether the place waiting is one Apply made, reading the source through the row', async () => {
    world.next = [[{ waiting: 1 }]];
    expect(await waitingApplyPlace(ROLE, APP(1))).toBe('waiting');
    // Through the row, so the first shape of the table (no source column) reads as no place from Apply.
    expect(world.sent[0].text).toBe("SELECT 1 AS waiting FROM recruit_waitlist w WHERE w.role_id = $1::uuid AND w.application_id = $2::uuid AND w.status = 'waiting' AND to_jsonb(w)->>'source' = 'apply' LIMIT 1");
    expect(world.sent[0].params).toEqual([ROLE, APP(1)]);
    expect(await waitingApplyPlace(ROLE, APP(1))).toBe('none');
    world.fail = { message: 'relation "recruit_waitlist" does not exist', code: '42P01' };
    expect(await waitingApplyPlace(ROLE, APP(1))).toBe('missing');
    world.fail = { message: 'canceling statement due to statement timeout', code: '57014' };
    expect(await waitingApplyPlace(ROLE, APP(1))).toBe('unknown');
    world.fail = null;
    world.sent = [];
    expect(await waitingApplyPlace('nope', APP(1))).toBe('unknown');
    expect(world.sent).toEqual([]);
  });

  it('reads the table shape from the catalogue: whether Apply can write a place', async () => {
    world.next = [[{ present: true, has_source: true, actor_may_be_empty: true }]];
    expect(await waitlistShape()).toBe('second');
    const t = world.sent[0].text;
    expect(t).toContain("to_regclass('public.recruit_waitlist') IS NOT NULL AS present");
    expect(t).toContain("column_name = 'source') AS has_source");
    expect(t).toContain("column_name = 'added_by_user_id' AND is_nullable = 'YES') AS actor_may_be_empty");
    // It names no column of the table itself, so it reads on either shape.
    expect(t).not.toMatch(/FROM recruit_waitlist/);
    expect(world.sent[0].params).toEqual([]);
    // Postgres booleans may arrive as text.
    world.next = [[{ present: 't', has_source: 't', actor_may_be_empty: 't' }]];
    expect(await waitlistShape()).toBe('second');
    world.next = [[{ present: true, has_source: false, actor_may_be_empty: false }]];
    expect(await waitlistShape()).toBe('first');
    world.next = [[{ present: true, has_source: true, actor_may_be_empty: false }]];
    expect(await waitlistShape()).toBe('first');
    world.next = [[{ present: true, has_source: false, actor_may_be_empty: true }]];
    expect(await waitlistShape()).toBe('first');
    world.next = [[{ present: false, has_source: false, actor_may_be_empty: false }]];
    expect(await waitlistShape()).toBe('missing');
    world.next = [[]];
    expect(await waitlistShape()).toBe('unknown');
    world.fail = { message: 'canceling statement due to statement timeout', code: '57014' };
    expect(await waitlistShape()).toBe('unknown');
  });
});

describe('adding and closing', () => {
  it('adds once; a second add of the same application changes nothing', async () => {
    world.next = [[{ id: 'w1' }]];
    expect(await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '  keen  ', actor })).toEqual({ ok: true, id: 'w1' });
    const ins = world.sent[0];
    expect(ins.text).toMatch(/^INSERT INTO recruit_waitlist/);
    expect(ins.text).toMatch(/ON CONFLICT \(role_id, application_id\) WHERE status = 'waiting' DO NOTHING/);
    expect(ins.params).toEqual([ROLE, APP(1), 'keen', actor.userId, 'A Person']);
    world.next = [[]];
    expect(await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '', actor })).toEqual({ ok: true, already: true });
  });

  it('Apply adds a place with no actor and source apply, once, and tells the caller only what was written', async () => {
    world.next = [[{ id: 'w9' }]];
    expect(await addApplyPlace({ roleId: ROLE, applicationId: APP(1) })).toEqual({ ok: true, id: 'w9' });
    const ins = world.sent[0];
    expect(ins.text).toBe("INSERT INTO recruit_waitlist (role_id, application_id, note, added_by_user_id, added_by_name, source) VALUES ($1::uuid, $2::uuid, NULL, NULL, $3, 'apply') ON CONFLICT (role_id, application_id) WHERE status = 'waiting' DO NOTHING RETURNING id::text AS id");
    expect(ins.params).toEqual([ROLE, APP(1), APPLY_ADDED_BY]);
    world.next = [[]];
    expect(await addApplyPlace({ roleId: ROLE, applicationId: APP(1) })).toEqual({ ok: true, already: true });
    // Ids that are not ids are never sent.
    world.sent = [];
    expect((await addApplyPlace({ roleId: 'x', applicationId: APP(1) })).ok).toBe(false);
    expect((await addApplyPlace({ roleId: ROLE, applicationId: '' })).ok).toBe(false);
    expect(world.sent).toEqual([]);
  });

  it('a missing column is not a missing table, though its words name the relation', async () => {
    world.fail = { message: 'column "source" of relation "recruit_waitlist" does not exist', code: '42703' };
    expect(await readWaitlist(ROLE)).toMatchObject({ readable: false, tableMissing: false });
    expect(await waitingPlace(ROLE, APP(1))).toBe('unknown');
    const r = await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '', actor });
    expect(r).not.toHaveProperty('tableMissing');
    // Without a code, only words that start with a missing table count as one.
    world.fail = { message: 'column "source" of relation "recruit_waitlist" does not exist' };
    expect(await waitingPlace(ROLE, APP(1))).toBe('unknown');
    world.fail = { message: 'relation "recruit_waitlist" does not exist' };
    expect(await waitingPlace(ROLE, APP(1))).toBe('missing');
  });

  it('Apply on the first shape of the table, or without it, writes nothing and says which', async () => {
    world.fail = { message: 'column "source" of relation "recruit_waitlist" does not exist', code: '42703' };
    expect(await addApplyPlace({ roleId: ROLE, applicationId: APP(1) })).toEqual({ ok: false, oldShape: true, error: OLD_SHAPE });
    world.fail = { message: 'null value in column "added_by_user_id" violates not-null constraint', code: '23502' };
    expect(await addApplyPlace({ roleId: ROLE, applicationId: APP(1) })).toEqual({ ok: false, oldShape: true, error: OLD_SHAPE });
    world.fail = { message: 'relation "recruit_waitlist" does not exist', code: '42P01' };
    expect(await addApplyPlace({ roleId: ROLE, applicationId: APP(1) })).toEqual({ ok: false, tableMissing: true, error: NOT_SET_UP });
    world.fail = { message: 'connection reset' };
    const r = await addApplyPlace({ roleId: ROLE, applicationId: APP(1) });
    expect(r).toMatchObject({ ok: false });
    expect(r).not.toHaveProperty('oldShape');
    expect(r).not.toHaveProperty('tableMissing');
    if (!r.ok) expect(r.error).toMatch(/connection reset/);
  });

  it('refuses without a role, an application or a signed-in person, and writes nothing', async () => {
    expect(addProblems({ roleId: '', applicationId: APP(1), actor, note: '' })[0]).toMatch(/not for a listed role/);
    expect(addProblems({ roleId: ROLE, applicationId: 'x', actor, note: '' })).toContain('No application was named.');
    expect(addProblems({ roleId: ROLE, applicationId: APP(1), actor: null, note: '' })).toContain('Adding to the waitlist needs a signed-in person.');
    const r = await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '', actor: { userId: 'nobody', name: '' } });
    expect(r.ok).toBe(false);
    expect(world.sent).toEqual([]);
  });

  it('says the table is missing rather than that nothing was saved for no reason', async () => {
    world.fail = { message: 'relation "recruit_waitlist" does not exist', code: '42P01' };
    expect(await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '', actor })).toEqual({ ok: false, tableMissing: true, error: NOT_SET_UP });
    expect(await readWaitlist(ROLE)).toMatchObject({ readable: false, tableMissing: true, closedTotal: 0, truncated: false });
    world.fail = { message: 'connection reset' };
    const r = await addToWaitlist({ roleId: ROLE, applicationId: APP(1), note: '', actor });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/connection reset/);
    expect(await readWaitlist(ROLE)).toMatchObject({ readable: false, tableMissing: false });
  });

  it('a removal needs a reason; it closes only an entry still waiting', async () => {
    const short = await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), status: 'removed', reason: 'no', actor });
    expect(short.ok).toBe(false);
    expect(world.sent).toEqual([]);
    world.next = [[{ id: 'w1' }]];
    expect(await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), status: 'removed', reason: 'Withdrew their application by email', actor })).toEqual({ ok: true, closed: 1 });
    expect(world.sent[0].text).toMatch(/^UPDATE recruit_waitlist SET status = \$1, closed_at = NOW\(\)/);
    expect(world.sent[0].text).toMatch(/AND status = 'waiting' RETURNING/);
    expect(world.sent[0].params[0]).toBe('removed');
    world.next = [[]];
    expect(await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), status: 'offered', reason: '', actor })).toEqual({ ok: true, closed: 0 });
  });

  it('a place named by its id closes only that place, so a stale page cannot close a newer one', async () => {
    const W = 'bbbbbbbb-0000-4000-8000-000000000001';
    world.next = [[{ id: W }]];
    expect(await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), entryId: W, status: 'removed', reason: 'Withdrew their application by email', actor })).toEqual({ ok: true, closed: 1 });
    expect(world.sent[0].text).toMatch(/WHERE id = \$\d+::uuid AND role_id = \$\d+::uuid AND application_id = \$\d+::uuid AND status = 'waiting' RETURNING/);
    expect(world.sent[0].params).toContain(W);
    // Without an id: every waiting place of the application on the role (there is at most one).
    world.sent = [];
    await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), status: 'offered', reason: '', actor });
    expect(world.sent[0].text).toMatch(/WHERE role_id = \$\d+::uuid AND application_id = \$\d+::uuid AND status = 'waiting' RETURNING/);
    expect(world.sent[0].text).not.toMatch(/WHERE id =/);
    // An id that is not one refuses, and nothing is sent.
    world.sent = [];
    expect(await closeWaitlistEntry({ roleId: ROLE, applicationId: APP(1), entryId: 'w1', status: 'removed', reason: 'Withdrew their application by email', actor })).toEqual({ ok: false, error: 'No waitlist entry was named.' });
    expect(world.sent).toEqual([]);
  });
});

describe('reading one role', () => {
  it('reads everyone still waiting, oldest first, then the newest closed places, in two statements', async () => {
    world.next = [[row(1), row(2, { application_status: 'rejected' }), row(3, { application_found: false, application_status: null })], [row(4, { status: 'offered', closed_at_iso: '2026-12-20T05:00:00.000000Z', closed_on: '2026-12-20', closed_total: 35 })]];
    const r = await readWaitlist(ROLE);
    expect(world.sent).toHaveLength(2);
    const [waiting, closed] = world.sent;
    expect(waiting.text).toMatch(/FROM recruit_waitlist w LEFT JOIN applications a ON a\.id = w\.application_id WHERE w\.role_id = \$1::uuid AND w\.status = 'waiting' ORDER BY w\.added_at, w\.id LIMIT \$2$/);
    expect(waiting.params).toEqual([ROLE, WAITING_CAP + 1]);
    expect(closed.text).toMatch(/\(COUNT\(\*\) OVER \(\)\)::int AS closed_total FROM recruit_waitlist w LEFT JOIN applications a ON a\.id = w\.application_id WHERE w\.role_id = \$1::uuid AND w\.status <> 'waiting' ORDER BY w\.closed_at DESC NULLS LAST, w\.id DESC LIMIT \$2$/);
    expect(closed.params).toEqual([ROLE, CLOSED_SHOWN]);
    // Times in UTC to the microsecond for the order; the day in Asia/Kolkata for the screen.
    expect(waiting.text).toContain(`to_char(w.added_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS added_at_iso`);
    expect(waiting.text).toContain(`to_char(w.added_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS added_on`);
    // Only the status of the application, never a name or an address; with no viewer, nobody owns anything.
    expect(waiting.text).toContain('a.status::text AS application_status, (a.id IS NOT NULL) AS application_found, FALSE AS viewer_owns');
    expect(waiting.text).not.toMatch(/a\.(first_name|last_name|email|phone)\b(?! =)/);
    expect(r).toMatchObject({ readable: true, closedTotal: 35, truncated: false });
    expect(r.rows.map((e) => [e.applicationId, e.active, e.applicationStatus])).toEqual([[APP(1), true, 'interview'], [APP(2), false, 'rejected'], [APP(3), false, null], [APP(4), true, 'interview']]);
    expect(r.rows[0]).toMatchObject({ addedOn: '2026-12-12', addedAt: '2026-12-11T21:00:00.000001Z', addedBy: 'Unnamed account', note: '' });
    expect(r.rows[3]).toMatchObject({ status: 'offered', closedOn: '2026-12-20' });
    expect(await readWaitlist('nope')).toMatchObject({ readable: true, rows: [] });
  });

  it('reads the source through the row, so the first shape of the table still reads, and names no person for Apply', async () => {
    world.next = [[row(1, { source: 'apply', added_by_name: 'Somebody typed' }), row(2, { source: ' Apply ' }), row(3, { source: 'staff', added_by_name: 'A Person' }), row(4)], []];
    const r = await readWaitlist(ROLE);
    expect(world.sent[0].text).toContain("to_jsonb(w)->>'source' AS source");
    expect(world.sent[0].text).not.toMatch(/w\.source\b/);
    expect(r.rows.map((e) => [e.source, e.addedBy])).toEqual([
      ['apply', APPLY_ADDED_BY], ['apply', APPLY_ADDED_BY], ['staff', 'A Person'], ['staff', 'Unnamed account'],
    ]);
  });

  it('says when more are waiting than it read', async () => {
    world.next = [Array.from({ length: WAITING_CAP + 1 }, (_, i) => row(1, { id: 'w' + i })), []];
    const r = await readWaitlist(ROLE);
    expect(r.truncated).toBe(true);
    expect(r.rows).toHaveLength(WAITING_CAP);
    expect(r.closedTotal).toBe(0);
  });

  it('with a viewer, asks the database whether each place is theirs, and sends only their id and address', async () => {
    world.next = [[row(1, { viewer_owns: true })], []];
    const r = await readWaitlist(ROLE, { viewer: { id: VIEWER, email: ' Desk.Person@Example.org ' } });
    expect(r.rows[0].viewerOwns).toBe(true);
    const q = world.sent[0];
    expect(q.text).toMatch(/COALESCE\(a\.applicant_user_id = \$\d+::uuid, FALSE\)/);
    // Both sides trimmed and in lower case, as the desk's own-application rule compares them.
    expect(q.text).toMatch(/lower\(btrim\(a\.email\)\) = \$\d+::text/);
    expect(q.text).toMatch(/lower\(btrim\(ol\.candidate_email\)\) = \$\d+::text/);
    expect(q.text).toMatch(/EXISTS \(SELECT 1 FROM offer_letters ol WHERE ol\.application_id = w\.application_id/);
    expect(q.params).toContain(VIEWER);
    expect(q.params).toContain('desk.person@example.org');
    world.sent = [];
    world.next = [[], []];
    // An id that is not one is sent as null, so it matches nobody; the address is still compared.
    await readWaitlist(ROLE, { viewer: { id: 'not-a-uuid', email: 'desk.person@example.org' } });
    expect(world.sent[0].params).toContain(null);
    expect(world.sent[0].params).not.toContain('not-a-uuid');
    for (const v of [{ id: '', email: '' }, { id: 'not-a-uuid', email: '  ' }]) {
      world.sent = [];
      world.next = [[], []];
      // A viewer with neither a usable id nor an address counts as the owner of everything, so nothing is shown.
      await readWaitlist(ROLE, { viewer: v });
      expect(world.sent[0].text).toContain('TRUE AS viewer_owns');
    }
  });
});

describe('the order', () => {
  it('numbers the waiting entries by when they were added, counting only open applications', () => {
    const rows = [entry(3), entry(1), entry(2, { status: 'offered', closedAt: '2026-12-20T00:00:00Z', closedOn: '2026-12-20' }), entry(4), entry(5, { active: false, applicationStatus: 'rejected' })];
    expect(positionOf(rows, APP(1))).toMatchObject({ position: 1, waiting: 3 });
    expect(positionOf(rows, APP(4))).toMatchObject({ position: 3, waiting: 3 });
    expect(positionOf(rows, APP(2))).toMatchObject({ position: null, waiting: 3, entry: null });
    // Closed since it was added: still waiting on the table, not counted in the order.
    expect(positionOf(rows, APP(5))).toMatchObject({ position: null, waiting: 3, entry: { applicationId: APP(5) } });
    const v = waitlistView(rows, { seatsFree: 1, open: true });
    expect(v.waiting.map((w) => [w.position, w.ref])).toEqual([[1, 'AAAAAAAA'], [2, 'AAAAAAAA'], [3, 'AAAAAAAA']]);
    expect(v.waiting.map((w) => w.applicationId)).toEqual([APP(1), APP(3), APP(4)]);
    expect(v.stale).toEqual([expect.objectContaining({ applicationId: APP(5), why: 'The application is closed.' })]);
    expect(v.closed[0]).toMatchObject({ what: 'Offered a seat', when: '2026-12-20' });
    expect(v.seatBackNote).toBe('A seat is free and 3 waiting. A person decides who is offered it; the list shows who has waited longest.');
    expect(waitlistView(rows, { seatsFree: 0, open: true }).seatBackNote).toBe('');
    // A seat free on a vacancy that is not open cannot be offered, so nothing says it can.
    expect(waitlistView(rows, { seatsFree: 2, open: false }).seatBackNote).toBe('');
  });

  it('orders by the full time, not the day, and says when the closed places or the waiting list were cut', () => {
    const rows = [entry(1, { addedAt: '2026-12-11T09:00:00.000002Z' }), entry(2, { addedAt: '2026-12-11T09:00:00.000001Z' })];
    expect(waitlistView(rows, { seatsFree: 0, open: true }).waiting.map((w) => w.applicationId)).toEqual([APP(2), APP(1)]);
    const closed = Array.from({ length: CLOSED_SHOWN }, (_, i) => entry(i + 1, { status: 'removed', closedAt: '2026-12-20T00:00:0' + (i % 10) + 'Z' }));
    expect(waitlistView(closed, { seatsFree: 0, open: true, closedTotal: 35 }).closedLabel).toBe('35, the newest 20 shown');
    expect(waitlistView(closed, { seatsFree: 0, open: true, closedTotal: 20 }).closedLabel).toBe('20');
    expect(waitlistView([], { seatsFree: 0, open: true, truncated: true }).truncatedNote).toBe('More than 500 are waiting; the first 500 are shown.');
  });

  it('a desk that may not see an entry counts it, never describes it, and numbers nothing', () => {
    const rows = [entry(1), entry(2, { viewerOwns: true }), entry(3), entry(4, { viewerOwns: true, active: false, applicationStatus: 'rejected' })];
    const v = waitlistView(rows, { seatsFree: 0, open: true, visible: (e) => !e.viewerOwns });
    // A number would count places this desk does not show, so the order is given without one.
    expect(v.waiting.map((w) => [w.position, w.applicationId])).toEqual([[null, APP(1)], [null, APP(3)]]);
    // Only places still counted in the order are hidden ones: a stale place waits for nothing.
    expect(v.hiddenWaiting).toBe(1);
    expect(v.stale).toEqual([]);
    // Every place visible: numbered.
    expect(waitlistView(rows, { seatsFree: 0, open: true }).waiting.map((w) => w.position)).toEqual([1, 2, 3]);
  });

  it('a desk that shows only some places says so beside a free seat, and when its closed history was cut', () => {
    const rows = [entry(1), entry(2, { viewerOwns: true }), entry(3)];
    const desk = waitlistView(rows, { seatsFree: 1, open: true, visible: (e) => !e.viewerOwns });
    expect(desk.seatBackNote).toBe('A seat is free and 3 waiting in all. A person decides who is offered it; this list shows only the places this desk handles, in the order they were added.');
    expect(waitlistView(rows, { seatsFree: 2, open: true, visible: (e) => !e.viewerOwns }).seatBackNote).toMatch(/^2 seats are free and 3 waiting in all\./);
    const closed = Array.from({ length: CLOSED_SHOWN }, (_, i) => entry(i + 1, { status: 'removed', viewerOwns: i % 2 === 0, closedAt: '2026-12-20T00:00:' + String(10 + i) + 'Z' }));
    // 20 of the role's 35 closed places were read; this desk may show 10 of those 20.
    expect(waitlistView(closed, { seatsFree: 0, open: true, closedTotal: 35, visible: (e) => !e.viewerOwns }).closedLabel).toBe('10, from the newest 20 of this role');
    expect(waitlistView(closed, { seatsFree: 0, open: true, closedTotal: 20, visible: (e) => !e.viewerOwns }).closedLabel).toBe('10');
  });

  it('an application is open unless it is closed, withdrawn or hired', () => {
    for (const s of ['submitted', 'reviewing', 'task_sent', 'interview', 'offer']) expect(applicationIsOpen(s), s).toBe(true);
    for (const s of ['rejected', 'withdrawn', 'hired', 'HIRED', '', null, undefined]) expect(applicationIsOpen(s), String(s)).toBe(false);
  });
});

describe('the vacancy desks', () => {
  const opts = (o: any = {}) => ({ seatsFree: 2, open: true, canEdit: true, scope: 'console' as const, ...o });

  it('says when nobody waits, when the table is missing and when it could not be read', () => {
    const ok = read([]);
    expect(deskWaitlistView(ok, opts())).toMatchObject({ hasWaiting: false, missing: false, unreadable: false, canRemove: true, hiddenNote: '' });
    expect(deskWaitlistView(ok, opts()).emptyNote).toMatch(/^Nobody is waiting/);
    // Apply makes places too, once seats are shown on the careers pages.
    expect(deskWaitlistView(ok, opts()).emptyNote).toMatch(/or by Apply when they apply while the careers page of their role shows every seat held, once the waitlist is up to date\.$/);
    expect(deskWaitlistView({ ...ok, readable: false, tableMissing: true }, opts())).toMatchObject({ missing: true, unreadable: false, canRemove: false, emptyNote: '' });
    expect(deskWaitlistView({ ...ok, readable: false }, opts())).toMatchObject({ missing: false, unreadable: true, canRemove: false });
    expect(deskWaitlistView(read([entry(1)]), opts({ seatsFree: 0, canEdit: false }))).toMatchObject({ hasWaiting: true, canRemove: false });
    expect(deskWaitlistView(null, opts())).toMatchObject({ missing: false, unreadable: false, canRemove: false, hasWaiting: false });
  });

  it('the console sees every place; the HR desk only those at the offer stage that are not the viewer\'s own', () => {
    const rows = [entry(1, { applicationStatus: 'offer' }), entry(2), entry(3, { applicationStatus: 'offer', viewerOwns: true }), entry(4, { active: false, applicationStatus: 'rejected' })];
    const console_ = deskWaitlistView(read(rows), opts());
    expect(console_.waiting.map((w) => w.applicationId)).toEqual([APP(1), APP(2), APP(3)]);
    expect(console_.stale.map((w) => w.applicationId)).toEqual([APP(4)]);
    expect(console_.hiddenNote).toBe('');
    const desk = deskWaitlistView(read(rows), opts({ scope: 'desk' }));
    expect(desk.waiting.map((w) => [w.position, w.applicationId])).toEqual([[null, APP(1)]]);
    expect(desk.stale).toEqual([]);
    // The stale place of APP(4) is not waiting for anything, so it is not one of the hidden ones.
    expect(desk.hiddenWaiting).toBe(2);
    expect(desk.hiddenNote).toBe('2 more places are waiting for applications handled in the admin console: not at the offer stage, or your own. They are not shown here, so this list is not the whole order.');
    expect(desk.emptyNote).toBe('');
    expect(deskWaitlistView(read([entry(2)]), opts({ scope: 'desk' })).hiddenNote).toMatch(/^One more place is waiting/);
  });

  it('the HR desk may take off only a waiting place it handles', () => {
    const r = read([entry(1, { applicationStatus: 'offer' }), entry(2), entry(3, { applicationStatus: 'offer', viewerOwns: true }), entry(4, { applicationStatus: 'offer', status: 'removed' })]);
    expect(deskMayHandleEntry(r.rows[0])).toBe(true);
    expect(deskMayTouchWaitlistEntry(r, APP(1))).toBe(true);
    expect(deskMayTouchWaitlistEntry(r, APP(2))).toBe(false);
    expect(deskMayTouchWaitlistEntry(r, APP(3))).toBe(false);
    expect(deskMayTouchWaitlistEntry(r, APP(4))).toBe(false);
    expect(deskMayTouchWaitlistEntry(r, APP(9))).toBe(false);
    expect(deskMayTouchWaitlistEntry({ ...r, readable: false }, APP(1))).toBe(false);
    expect(deskMayTouchWaitlistEntry(null, APP(1))).toBe(false);
    // The place the form named: only that one, so a page opened before a newer place cannot close it.
    expect(deskMayTouchWaitlistEntry(r, APP(1), 'w1')).toBe(true);
    expect(deskMayTouchWaitlistEntry(r, APP(1), 'w9')).toBe(false);
    expect(deskMayTouchWaitlistEntry(r, APP(4), 'w4')).toBe(false);
  });
});

describe('the panel on the offer page', () => {
  const counts = (o: any = {}) => ({ total: 2, joined: 1, reserved: 1, available: 0, toFill: 1, overbooked: false, fullyReserved: true, released: { expired: 0, withdrawn: 0, declined: 0 }, ...o });
  const seat = (decision: any, o: any = {}) => ({
    readable: true, reason: null, noRole: false, roleMissing: false, decision, joinersReadable: true, joinersAbsent: false,
    requisitionsReadable: true, requisitionsAbsent: false, countsExact: true, inexactReason: '', ownLeftEarly: false, title: 'HR Intern', ...o,
  });
  const full = { ok: false, reason: 'Every seat is held by a joiner or a live offer. Offer this candidate a place on the waitlist.', waitlist: true, counts: counts(), roleCounts: counts(), status: 'open' };
  const free = { ok: true, joined: false, counts: counts({ reserved: 0, available: 1, fullyReserved: false }), roleCounts: counts({ reserved: 0, available: 1, fullyReserved: false }), status: 'open' };
  const view = (o: any) => offerSeatPanelView({ seat: seat(full), waitlist: read([]), gateOn: false, hasPortalAccount: true, applicationId: APP(1), applicationStatus: 'interview', offer: null, mayAct: true, todayIso: '2026-12-26', ...o });

  it('offers the waitlist only when every seat is held, the application is open, the viewer may act and the candidate is not waiting', () => {
    expect(view({}).canAdd).toBe(true);
    expect(view({ mayAct: false }).canAdd).toBe(false);
    expect(view({ seat: seat(free) }).canAdd).toBe(false);
    expect(view({ seat: seat({ ...full, waitlist: false, reason: 'Offers are made only while the vacancy is open.' }) }).canAdd).toBe(false);
    expect(view({ waitlist: read([entry(1)]) })).toMatchObject({ canAdd: false, canLeave: true });
    expect(view({ waitlist: { ...read([]), readable: false, tableMissing: true } })).toMatchObject({ canAdd: false, canLeave: false });
    // A candidate who already holds a live offer is never put on the waitlist.
    // By the count: the role's seats include this candidate's letter, the others' do not.
    expect(view({ seat: seat({ ...full, roleCounts: counts({ reserved: 2, overbooked: true }) }), offer: { id: 'o', status: 'sent', expiryDate: '2027-01-31' } }).canAdd).toBe(false);
    for (const s of ['rejected', 'withdrawn', 'hired']) expect(view({ applicationStatus: s }).canAdd, s).toBe(false);
    // Every seat held, but the count was not exact: the handler refuses that, so no button is offered.
    expect(view({ seat: seat(full, { countsExact: false, joinersReadable: false, inexactReason: 'x' }) }).canAdd).toBe(false);
  });

  it('prints the role\'s seats, this candidate\'s own letter included', () => {
    const mine = { ok: true, joined: false, counts: counts({ reserved: 0, available: 1 }), roleCounts: counts({ reserved: 1, available: 0 }), status: 'open' };
    const v = view({ seat: seat(mine), offer: { id: 'o', status: 'sent', expiryDate: '2027-01-31' } });
    expect(v.seatLine).toBe('2 approved seats: 1 joined, 1 held by a live offer, 0 free.');
    expect(v.holdLine).toBe('This candidate holds one of them with a live offer.');
  });

  it('says what it knows in sentences, and names what it could not read', () => {
    const v = view({ waitlist: read([entry(2), entry(1)]) });
    expect(v.seatLine).toBe('2 approved seats: 1 joined, 1 held by a live offer, 0 free.');
    expect(v.holdLine).toBe('Every seat is held by a joiner or a live offer.');
    expect(v.waitLine).toBe('On the waitlist: number 1 of 2, since 2026-12-11.');
    expect(view({}).holdLine).toBe('Every seat is held by a joiner or a live offer. The candidate can be put on the waitlist below.');
    expect(view({ applicationStatus: 'rejected' }).holdLine).toBe('Every seat is held by a joiner or a live offer. This application is closed, so the waitlist does not apply to it.');
    expect(v.gateLine).toMatch(/^The seat gate is off/);
    expect(view({ gateOn: true }).gateLine).toMatch(/^The seat gate is on/);
    expect(view({ seat: seat(null, { noRole: true }) })).toMatchObject({ seatLine: 'This application is not for a listed role, so no seat applies to it.', gateLine: '', waitLine: '', canAdd: false });
    expect(view({ seat: seat(null, { readable: false, reason: 'timeout' }) }).seatLine).toBe('The seats could not be counted: timeout');
    expect(view({ waitlist: { ...read([]), readable: false, reason: 'x' } }).waitLine).toMatch(/could not be read/);
    expect(view({ waitlist: { ...read([]), readable: false, tableMissing: true } }).waitLine).toBe('The waitlist is not set up on this database yet; an administrator sets it up with Create module tables on /admin/setup.');
    expect(view({ waitlist: read([entry(5)]) }).waitLine).toBe('Not on the waitlist. 1 other candidate is waiting for this role.');
    expect(view({ waitlist: read([entry(1, { active: false, applicationStatus: 'rejected' })]), applicationStatus: 'rejected' }).waitLine)
      .toBe('Still marked as waiting since 2026-12-11, but this application is closed, so the place is not counted. Take them off the waitlist.');
  });

  it('says what adding them tells the candidate, and whether they can read it', () => {
    expect(view({}).addNote).toBe('A note on their application thread tells them every seat is held, that they are on the waitlist, and that this does not close their application. Their application status does not change.');
    expect(view({ hasPortalAccount: false }).addNote).toBe('This application has no portal account, so the candidate cannot read a note on their thread: tell them yourself. Their application status does not change.');
  });

  it('the leave form names the place it closes', () => {
    expect(view({ waitlist: read([entry(1)]) })).toMatchObject({ canLeave: true, leaveEntryId: 'w1' });
    expect(view({}).leaveEntryId).toBe('');
  });

  it('a switch it could not read is said, as the handler treats it: as on', () => {
    expect(view({ gateOn: null }).gateLine).toBe('The seat gate' + String.fromCharCode(8217) + 's switch could not be read, so offers are checked as if the gate were on: refused when no seat is free, and written under a lock.');
  });

  it('a waitlist read that was cut short does not say the candidate is not on it', () => {
    const v = view({ waitlist: read([entry(5)], { truncated: true }) });
    expect(v.waitLine).toBe('More than 500 candidates are waiting for this role and only the first 500 were read, so whether this one is among them is not shown here.');
    // Among those read: said as usual.
    expect(view({ waitlist: read([entry(1)], { truncated: true }) }).waitLine).toMatch(/^On the waitlist: number 1 of 1/);
  });

  it('a candidate holds a seat by the count, so a signed letter whose holder left early holds none', () => {
    const left = { ok: false, reason: 'R', waitlist: true, counts: counts(), roleCounts: counts(), status: 'open' };
    const v = view({ seat: seat(left), offer: { id: 'o', status: 'signed', signedAt: '2026-11-20' } });
    expect(v.holdLine).toBe('Every seat is held by a joiner or a live offer. The candidate can be put on the waitlist below.');
    expect(v.canAdd).toBe(true);
    // A joiner in post holds theirs as a joiner, not with an offer.
    const joinedIn = { ok: true, joined: true, counts: counts({ joined: 0 }), roleCounts: counts(), status: 'open' };
    expect(view({ seat: seat(joinedIn) })).toMatchObject({ holdLine: 'This candidate has joined, so they hold a seat as a joiner.', canAdd: false });
    // With no count, the letter alone decides.
    expect(view({ seat: seat(null, { readable: false, reason: 'x' }), offer: { id: 'o', status: 'sent', expiryDate: '2027-01-31' } }).tone).toBe('mute');
  });

  it('an unread register or requisitions is named; a table that is simply not there is not', () => {
    expect(view({ seat: seat(full, { joinersReadable: false }) }).countsIncomplete).toMatch(/^The employee register could not be read.*With the seat gate on, offers are refused until it can be read\.$/);
    expect(view({ seat: seat(full, { joinersReadable: false, joinersAbsent: true }) }).countsIncomplete).toBe('');
    expect(view({ seat: seat(full, { requisitionsReadable: false }) }).requisitionsIncomplete).toMatch(/^The approved requisitions could not be read/);
    expect(view({ seat: seat(full, { requisitionsReadable: false, requisitionsAbsent: true }) }).requisitionsIncomplete).toBe('');
  });
});

// A segment that is not there narrows the contact list to nobody, never to everybody.
//
// filterSql() used to read a segment id it could not find as "no segment", so a deleted or mistyped
// id widened the contact list, its count and an export to every contact. These tests drive
// listContacts() and countContacts() over a fake database and read the WHERE clause they send.
//
// The database is a fake that answers by statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  segment: undefined as undefined | Record<string, unknown>,
  /** The AND/OR/NOT tree in mail_segments.definition, as src/lib/mail-contacts.ts saves it. */
  tree: null as null | Record<string, unknown>,
  segmentRead: null as null | Error,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      if (text.startsWith('SELECT s.rules, (to_jsonb(s) -> \'definition\') AS definition FROM mail_segments s')) {
        if (world.segmentRead) throw world.segmentRead;
        return world.segment ? [{ rules: world.segment, definition: world.tree }] : [];
      }
      if (text.startsWith('SELECT count(*)::int AS n FROM mail_contacts')) return [{ n: 0 }];
      return [];
    },
  },
}));
vi.mock('@/lib/mail-product/schema', () => ({
  ensureMailProductSchema: async () => {},
  CONTACT_STATUSES: ['subscribed', 'unconfirmed', 'unsubscribed', 'bounced', 'complained'],
}));

import { countContacts, listContacts, segmentRulesById } from './contacts';

const SEGMENT = 'e0000000-0000-4000-8000-000000000005';
const ALUMNI = { match: 'all', conditions: [{ field: 'tag', op: 'is', value: 'alumni' }] };

const listQuery = () => world.queries.find((q) => q.text.startsWith('SELECT c.id, c.email'))!;
const countQuery = () => world.queries.find((q) => q.text.startsWith('SELECT count(*)::int AS n FROM mail_contacts'))!;
const segmentReads = () => world.queries.filter((q) => q.text.startsWith('SELECT s.rules, (to_jsonb(s)')).length;

beforeEach(() => {
  world.queries = [];
  world.segment = undefined;
  world.tree = null;
  world.segmentRead = null;
});

describe('a segment id', () => {
  it('that matches no segment narrows the list and the count to nobody', async () => {
    await listContacts({ segmentId: SEGMENT });
    expect(listQuery().text).toContain('WHERE TRUE AND FALSE');

    world.queries = [];
    await countContacts({ segmentId: SEGMENT });
    expect(countQuery().text).toContain('WHERE TRUE AND FALSE');
  });

  it('that matches a segment applies its rules', async () => {
    world.segment = ALUMNI;
    await listContacts({ segmentId: SEGMENT });
    const q = listQuery();
    expect(q.text).not.toContain('AND FALSE');
    expect(q.text).toMatch(/WHERE TRUE AND \(.+\) ORDER BY/);
  });

  it('that matches a segment with no condition it can compile is everyone, as an empty segment is', async () => {
    world.segment = { match: 'all', conditions: [{ field: 'not-a-field', op: 'is', value: 'x' }] };
    await listContacts({ segmentId: SEGMENT });
    expect(listQuery().text).toContain('WHERE TRUE ORDER BY');
  });

  it('that is not a UUID is not read and narrows nothing', async () => {
    await listContacts({ segmentId: 'not-a-segment' });
    expect(segmentReads()).toBe(0);
    expect(listQuery().text).toContain('WHERE TRUE ORDER BY');
  });
});

describe('rules the caller already read', () => {
  it('are applied without reading the segment again', async () => {
    await listContacts({ segmentId: SEGMENT, segmentRules: ALUMNI as any });
    expect(segmentReads()).toBe(0);
    expect(listQuery().text).toMatch(/WHERE TRUE AND \(.+\) ORDER BY/);
  });
});

describe('segmentRulesById', () => {
  it('answers the rules, or null when there is no such segment', async () => {
    world.segment = ALUMNI;
    expect(await segmentRulesById(SEGMENT)).toEqual(ALUMNI);
    world.segment = undefined;
    expect(await segmentRulesById(SEGMENT)).toBeNull();
  });

  it('answers null for anything that is not a UUID, without asking', async () => {
    expect(await segmentRulesById('12345')).toBeNull();
    expect(segmentReads()).toBe(0);
  });

  it('throws when the read fails, so a failure is never a missing segment', async () => {
    world.segmentRead = new Error('connection terminated');
    await expect(segmentRulesById(SEGMENT)).rejects.toThrow('connection terminated');
  });
});

// A segment saved by src/lib/mail-contacts.ts carries its conditions in `definition` and leaves `rules`
// at the empty default. Read as flat rules it had no conditions, which this module reads as every
// contact: the contacts screen listed everybody for it, and an export streamed everybody while its
// audit row recorded the segment's id.
const ALUMNI_TREE = { type: 'group', op: 'and', children: [{ type: 'cond', field: 'tag', op: 'has', value: 'alumni' }] };
const EMPTY_RULES = { match: 'all', conditions: [] };

describe('a segment built as an AND/OR/NOT tree', () => {
  it('selects by its tree, not as everyone', async () => {
    world.segment = EMPTY_RULES;
    world.tree = ALUMNI_TREE;
    await listContacts({ segmentId: SEGMENT });
    const q = listQuery();
    expect(q.text).not.toContain('WHERE TRUE ORDER BY');
    expect(q.text).toMatch(/WHERE TRUE AND \(.+\) ORDER BY/);
    expect(JSON.stringify(q.params)).toContain('alumni');

    world.queries = [];
    await countContacts({ segmentId: SEGMENT });
    expect(countQuery().text).not.toMatch(/WHERE TRUE$/);
    expect(JSON.stringify(countQuery().params)).toContain('alumni');
  });

  it('keeps its tree when the caller pinned the rules it read, as an export does', async () => {
    world.segment = EMPTY_RULES;
    world.tree = ALUMNI_TREE;
    const pinned = await segmentRulesById(SEGMENT);
    expect(pinned?.definition).toEqual(ALUMNI_TREE);

    world.queries = [];
    await listContacts({ segmentId: SEGMENT, segmentRules: pinned });
    expect(segmentReads()).toBe(0);
    expect(listQuery().text).toMatch(/WHERE TRUE AND \(.+\) ORDER BY/);
    expect(JSON.stringify(listQuery().params)).toContain('alumni');
  });

  it('that does not validate narrows to nobody, never to everybody', async () => {
    world.segment = EMPTY_RULES;
    world.tree = { type: 'cond', field: 'not-a-field', op: 'eq', value: 'x' };
    await listContacts({ segmentId: SEGMENT });
    expect(listQuery().text).toContain('WHERE TRUE AND FALSE');
  });
});

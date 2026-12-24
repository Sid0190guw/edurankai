// Legal hold: who an access is logged against, what a failed read says, and who a matter can name.
//
// Three defects, each of which made the record say something untrue:
//   - opening a conversation showed every sender's message records but logged only the people the
//     matter named, so everyone else was told nobody had looked;
//   - a read that failed after the access was logged printed "no conversations" / "no messages";
//   - a matter could be opened naming nobody, or naming things that are not accounts.
//
// The database is a fake that records each statement. Nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PgDialect } from 'drizzle-orm/pg-core';

const A = 'a0000000-0000-4000-8000-00000000000a';
const B = 'b0000000-0000-4000-8000-00000000000b';
const C = 'c0000000-0000-4000-8000-00000000000c';
const T = 'd0000000-0000-4000-8000-00000000000d';
const M = 'e0000000-0000-4000-8000-00000000000e';

const world = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  users: [] as { id: string; email: string }[],
  fail: null as RegExp | null,
}));

vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {} }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql: raw, params } = new PgDialect().sqlToQuery(q);
      const text = raw.replace(/\s+/g, ' ').trim();
      world.sent.push({ text, params });
      if (world.fail && world.fail.test(text)) throw Object.assign(new Error('failed SQL'), { cause: new Error('connection reset') });
      if (/FROM users WHERE id IN .* OR lower\(email\) IN/.test(text) || /^SELECT id::text AS id, lower\(email\) AS email FROM users/.test(text)) {
        return world.users.filter((u) => params.some((p) => typeof p === 'string' && (p.includes(u.id) || p.includes(u.email))))
          .map((u) => ({ id: u.id, email: u.email }));
      }
      if (/^SELECT status FROM legal_matters/.test(text)) return [{ status: 'open' }];
      if (/^SELECT user_id::text AS id FROM chat_thread_members WHERE thread_id/.test(text)) return [{ id: A }];
      if (/^SELECT COUNT\(\*\)::int AS n FROM chat_messages/.test(text)) return [{ n: 12 }];
      if (/^SELECT DISTINCT s\.sender_user_id::text AS id/.test(text)) return [{ id: A }, { id: B }, { id: C }];
      return [];
    },
  },
}));

import {
  resolveSubjects, openMatter, logAccess, threadScope, listHeldThreads, heldThreadMessages, subjectEntries,
} from './legal-hold';

const wrote = () => world.sent.filter((s) => /^(INSERT|UPDATE|DELETE)/i.test(s.text));

beforeEach(() => {
  world.sent = [];
  world.users = [{ id: A, email: 'a@edurankai.in' }, { id: B, email: 'b@edurankai.in' }];
  world.fail = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the people a matter names', () => {
  it('splits what was typed on commas, semicolons, spaces and new lines', () => {
    expect(subjectEntries(' A@edurankai.in,b@edurankai.in;\n' + A + '  ')).toEqual(['a@edurankai.in', 'b@edurankai.in', A]);
  });

  it('refuses a matter that names nobody', async () => {
    const r = await resolveSubjects('   ');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toMatch(/at least one person/i);
    const o = await openMatter({ title: 'Complaint', reason: 'A specific reason that is long enough.', openedBy: A, subjectUserIds: [] });
    expect(o.ok).toBe(false);
    expect(wrote()).toEqual([]);
  });

  it('refuses an entry that is neither an email nor an id, before asking the database', async () => {
    const r = await resolveSubjects('a@edurankai.in, EMP-0042');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toContain('emp-0042');
    expect(world.sent).toEqual([]);
  });

  it('turns account emails into account ids, and names what matched nothing', async () => {
    const good = await resolveSubjects('a@edurankai.in ' + B);
    expect(good).toEqual({ ok: true, ids: [A, B] });
    const bad = await resolveSubjects('a@edurankai.in, nobody@edurankai.in, ' + C);
    expect(bad.ok).toBe(false);
    expect(bad.ok ? '' : bad.error).toContain('nobody@edurankai.in');
    expect(bad.ok ? '' : bad.error).toContain(C);
  });

  it('says the accounts could not be checked when the lookup fails, rather than opening anyway', async () => {
    world.fail = /FROM users/;
    const r = await resolveSubjects('a@edurankai.in');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toMatch(/could not be checked/);
  });
});

describe('who an access is logged against', () => {
  it('opening a conversation covers every sender it shows, not only the named members', async () => {
    const scope = await threadScope(T, [A]);
    expect(scope).toEqual({ subjects: [A], people: [A, B, C], messages: 12 });
  });

  it('writes one row per person, each with its own count when one is given', async () => {
    const r = await logAccess({
      matterId: M, accessedBy: A, subjectUserIds: [A, B], sourceKind: 'group',
      itemCount: 9, itemCountBySubject: { [A]: 7, [B]: 2 }, justification: 'Listing for the matter.',
    });
    expect(r.ok).toBe(true);
    const insert = wrote();
    expect(insert.length).toBe(1);
    expect(insert[0].text).toMatch(/FROM \(VALUES \(\$\d+::uuid, \$\d+::int\), \(\$\d+::uuid, \$\d+::int\)\) AS v\(id, n\)/);
    expect(insert[0].params).toEqual(expect.arrayContaining([A, 7, B, 2]));
  });
});

describe('a failed read is not an empty result', () => {
  it('the conversation list says it failed', async () => {
    world.fail = /FROM chat_threads/;
    const r = await listHeldThreads({ subjectUserIds: [A] });
    expect(r.ok).toBe(false);
  });

  it('the messages of one conversation say they failed', async () => {
    world.fail = /FROM chat_messages m/;
    const r = await heldThreadMessages(T);
    expect(r.ok).toBe(false);
  });

  it('a list with nobody named reads nothing at all', async () => {
    const r = await listHeldThreads({ subjectUserIds: [] });
    expect(r).toEqual({ ok: true, rows: [] });
    expect(world.sent).toEqual([]);
  });

  it('the list names only the people the matter names; everyone else is a count', async () => {
    await listHeldThreads({ subjectUserIds: [A] });
    const q = world.sent.find((s) => /FROM chat_threads/.test(s.text))!.text;
    expect(q).toMatch(/array_agg\(DISTINCT .*WHERE cm\.thread_id = t\.id AND cm\.user_id IN/);
    expect(q).toMatch(/AND cm\.user_id NOT IN .*\) AS others/);
  });
});

describe('the held-records page', () => {
  const page = readFileSync(new URL('../pages/founder/admin/held-records.astro', import.meta.url), 'utf8');
  it('logs a conversation against everyone it shows', () => {
    expect(page).toContain('subjectUserIds: thread ? thread.people : named');
  });
  it('never prints an empty state for a failed read', () => {
    expect(page).toContain('granted && !readError && !openedThreadId');
    expect(page).toContain('granted && !readError && openedThreadId');
    expect(page).toMatch(/got === 0 && expected > 0/);
  });
  it('writes an audit row the audit table can actually hold', () => {
    expect(page).toMatch(/action: 'legal_hold\.read', entity: 'legal_matter', entityId: matterId/);
    expect(page).not.toMatch(/detail: `matter=/);
  });
});

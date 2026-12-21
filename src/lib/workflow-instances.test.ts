// Reading the approvals of several records at once. The database is a fake; nothing opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const state = vi.hoisted(() => ({ sent: [] as { text: string; params: unknown[] }[], answer: [] as any[], fail: false }));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql, params } = new PgDialect().sqlToQuery(q);
      state.sent.push({ text: sql.replace(/\s+/g, ' ').trim(), params });
      if (state.fail) throw new Error('connection failure');
      return state.answer;
    },
  },
}));
vi.mock('@/lib/workflow-schema', () => ({ ensureWorkflowSchema: async () => {} }));

import { instanceForRecord, instancesForRecords } from './workflow';

beforeEach(() => {
  state.sent = []; state.answer = []; state.fail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('instancesForRecords', () => {
  it('asks once for all of them, with the ids in one parameter, and keys the answer by record', async () => {
    state.answer = [{ id: 'w1', domain: 'attendance', record_id: 'a', state: 'pending' }, { id: 'w3', domain: 'attendance', record_id: 'c', state: 'halted', halt_reason: 'No manager is recorded.' }];
    const found = await instancesForRecords('attendance', ['a', 'b', 'c', 'a', '']);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].params).toEqual(['attendance', JSON.stringify(['a', 'b', 'c'])]);
    expect(state.sent[0].text).toContain('i.record_id IN (');
    expect([...found.keys()]).toEqual(['a', 'c']);
    expect(found.get('c')).toMatchObject({ state: 'halted', haltReason: 'No manager is recorded.' });
  });

  it('asks nothing when there is nothing to ask about', async () => {
    expect((await instancesForRecords('attendance', [])).size).toBe(0);
    expect(state.sent).toHaveLength(0);
  });

  it('rejects when the read fails, where the single read answers "none"', async () => {
    state.fail = true;
    await expect(instancesForRecords('attendance', ['a'])).rejects.toThrow('connection failure');
    expect(await instanceForRecord('attendance', 'a')).toBeNull();
  });
});

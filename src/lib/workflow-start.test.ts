// Starting an approval. The database and the organisation chart are fakes; nothing opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const EMP = '11111111-1111-4111-8111-111111111111';
const MANAGER = '22222222-2222-4222-8222-222222222222';
const MANAGER_USER = '33333333-3333-4333-8333-333333333333';
const INSTANCE = '44444444-4444-4444-8444-444444444444';

const state = vi.hoisted(() => ({
  sent: [] as { text: string; params: unknown[] }[],
  manager: null as any,
  owner: null as any,
  failWrites: false,
  taken: false,
  existing: [] as any[],
  pushed: [] as string[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const { sql, params } = new PgDialect().sqlToQuery(q);
      const text = sql.replace(/\s+/g, ' ').trim();
      state.sent.push({ text, params });
      if (/INSERT INTO/.test(text)) {
        if (state.failWrites) throw new Error('connection failure');
        return state.taken ? [] : [{ id: '44444444-4444-4444-8444-444444444444' }];
      }
      if (/FROM workflow_instances i .*record_id/.test(text)) return state.existing;
      if (/FROM workflow_instances i .*WHERE i\.id/.test(text)) {
        return [{ id: '44444444-4444-4444-8444-444444444444', domain: 'attendance', record_id: 'rec-1', state: 'pending', current_step: 1, subject_name: 'Asha Example' }];
      }
      if (/FROM workflow_steps/.test(text)) {
        return [{ id: 's1', instance_id: '44444444-4444-4444-8444-444444444444', step_no: 1, mode: 'sequential', decision: 'pending', approver_user_id: '33333333-3333-4333-8333-333333333333' }];
      }
      if (/SELECT full_name FROM hr_employees/.test(text)) return [{ full_name: 'Asha Example' }];
      return [];
    },
  },
}));
vi.mock('@/lib/workflow-schema', () => ({ ensureWorkflowSchema: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));
vi.mock('@/lib/push', () => ({ sendPushToUser: async (userId: string) => { state.pushed.push(userId); } }));
vi.mock('@/lib/org-graph', () => ({
  isInitialized: async () => true,
  getManager: async () => state.manager,
  getDepartmentHead: async () => null,
  getApprovalOwner: async () => state.owner,
  getDelegates: async () => [],
  getReportingChain: async () => [],
  employeeIdForUser: async () => null,
}));

import { startWorkflow } from './workflow';

const writes = () => state.sent.filter((s) => /INSERT INTO|UPDATE /.test(s.text));
/** The approvers as the statement carries them: the one parameter that is a JSON list. */
const approvers = (w: { params: unknown[] }) =>
  JSON.parse(String(w.params.find((p) => typeof p === 'string' && p.startsWith('['))));

beforeEach(() => {
  Object.assign(state, { sent: [], manager: null, owner: null, failWrites: false, taken: false, existing: [], pushed: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('starting an approval', () => {
  it('writes the request and the person who must decide it in ONE statement', async () => {
    state.manager = { employeeId: MANAGER, userId: MANAGER_USER, fullName: 'Ravi Example', designation: 'Lead' };
    const res = await startWorkflow({ domain: 'attendance', recordId: 'rec-1', subjectEmployeeId: EMP });
    expect(res).toMatchObject({ ok: true, instanceId: INSTANCE, state: 'pending', changed: true });

    expect(writes()).toHaveLength(1);
    const [w] = writes();
    expect(w.text).toContain('INSERT INTO workflow_instances');
    expect(w.text).toContain('INSERT INTO workflow_steps');
    expect(approvers(w)).toEqual([
      { step_no: 1, mode: 'sequential', via: 'reporting_manager', approver_employee_id: MANAGER, approver_user_id: MANAGER_USER },
    ]);
    expect(state.pushed).toEqual([MANAGER_USER]);
  });

  it('leaves nothing behind when that write fails, so the request can be sent again', async () => {
    state.manager = { employeeId: MANAGER, userId: MANAGER_USER };
    state.failWrites = true;
    const failed = await startWorkflow({ domain: 'attendance', recordId: 'rec-1', subjectEmployeeId: EMP });
    expect(failed.ok).toBe(false);
    expect(writes()).toHaveLength(1);
    expect(state.pushed).toEqual([]);

    state.failWrites = false;
    expect(await startWorkflow({ domain: 'attendance', recordId: 'rec-1', subjectEmployeeId: EMP }))
      .toMatchObject({ ok: true, state: 'pending', changed: true });
  });

  it('records a request that can be routed to nobody as stopped, with the reason and no approver', async () => {
    const res = await startWorkflow({ domain: 'attendance', recordId: 'rec-1', subjectEmployeeId: EMP });
    expect(res).toMatchObject({ ok: true, state: 'halted' });
    expect(res.haltReason).toContain('no reporting manager is recorded for Asha Example');
    expect(writes()).toHaveLength(1);
    expect(approvers(writes()[0])).toEqual([]);
    expect(writes()[0].params).toContain('halted');
    expect(state.pushed).toEqual([]);
  });

  it('gives a fee waiver with no recorded owner to the desk: one step, no named person', async () => {
    const res = await startWorkflow({ domain: 'fee_waiver', recordId: 'w-1', subjectEmployeeId: null as any });
    expect(res).toMatchObject({ ok: true, state: 'pending' });
    expect(approvers(writes()[0])).toEqual([
      { step_no: 1, mode: 'sequential', via: 'approval_owner', approver_employee_id: null, approver_user_id: null },
    ]);
  });

  it('answers "already sent" without writing when the request has an approval', async () => {
    state.existing = [{ id: INSTANCE, domain: 'attendance', record_id: 'rec-1', state: 'pending' }];
    const res = await startWorkflow({ domain: 'attendance', recordId: 'rec-1', subjectEmployeeId: EMP });
    expect(res).toMatchObject({ ok: true, instanceId: INSTANCE, changed: false });
    expect(writes()).toHaveLength(0);
  });
});

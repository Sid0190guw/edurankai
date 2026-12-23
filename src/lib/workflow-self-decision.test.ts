// Nobody decides a request about themselves, whichever arm of mayAct() would have let them in.
// The database and the organisation graph are fakes; nothing opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const STEP = '11111111-1111-4111-8111-111111111111';
const INST = '22222222-2222-4222-8222-222222222222';
const SUBJECT_EMP = '33333333-3333-4333-8333-333333333333';
const SUBJECT_USER = '44444444-4444-4444-8444-444444444444';
const MANAGER_EMP = '55555555-5555-4555-8555-555555555555';
const MANAGER_USER = '66666666-6666-4666-8666-666666666666';
const HR_EMP = '77777777-7777-4777-8777-777777777777';
const HR_USER = '88888888-8888-4888-8888-888888888888';

const state = vi.hoisted(() => ({
  sent: [] as string[],
  employeeOf: {} as Record<string, string>,
  lookupFails: false,
  capability: true,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const text = new PgDialect().sqlToQuery(q).sql.replace(/\s+/g, ' ').trim();
      state.sent.push(text);
      const step = { id: STEP, instance_id: INST, step_no: 1, decision: 'pending', approver_employee_id: MANAGER_EMP, approver_user_id: MANAGER_USER };
      if (/^UPDATE workflow_steps/.test(text)) return [{ id: STEP }];
      if (/FROM workflow_steps s WHERE s\.id/.test(text)) return [step];
      if (/FROM workflow_instances i/.test(text)) return [{ id: INST, domain: 'leave', record_id: 'r1', state: 'pending', current_step: 1, subject_employee_id: SUBJECT_EMP, requested_by_user_id: SUBJECT_USER }];
      if (/FROM workflow_steps s LEFT JOIN/.test(text)) return [step];
      return [];
    },
  },
}));
vi.mock('@/lib/workflow-schema', () => ({ ensureWorkflowSchema: async () => {} }));
vi.mock('@/lib/audit', () => ({ logAudit: async () => {} }));
vi.mock('@/lib/push', () => ({ sendPushToUser: async () => {} }));
vi.mock('@/lib/auth/capability', () => ({ holdsCapability: () => state.capability }));
vi.mock('@/lib/org-graph', () => ({
  isInitialized: async () => true,
  getManager: async () => null,
  getDepartmentHead: async () => null,
  getApprovalOwner: async () => null,
  getDelegates: async () => [],
  getReportingChain: async () => [],
  // The real lookup never throws: a failed read comes back as null, the same value a non-employee
  // gets. That is why the guard must not be built on it; it is modelled faithfully here so a guard
  // that is would be seen to fail open.
  employeeIdForUser: async (uid: string) => (state.lookupFails ? null : state.employeeOf[uid] || null),
  employeeRecordBelongsToUser: async (uid: string, empId: string) =>
    state.lookupFails ? { ok: false, belongs: false } : { ok: true, belongs: state.employeeOf[uid] === empId },
}));

import { decideStep } from './workflow';

beforeEach(() => {
  state.sent = [];
  state.employeeOf = { [SUBJECT_USER]: SUBJECT_EMP, [MANAGER_USER]: MANAGER_EMP, [HR_USER]: HR_EMP };
  state.lookupFails = false;
  state.capability = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const wroteDecision = () => state.sent.some((t) => /^UPDATE workflow_steps/.test(t));

describe('deciding a request about yourself', () => {
  it('is refused even when you hold the standing capability, and nothing is written', async () => {
    const r = await decideStep(STEP, { id: SUBJECT_USER, role: 'hr', isActive: true }, 'approved');
    expect(r).toMatchObject({ ok: false, error: 'This request is about you, so someone else has to decide it.' });
    expect(wroteDecision()).toBe(false);
  });

  it('is refused for a rejection too: the subject decides neither way', async () => {
    const r = await decideStep(STEP, { id: SUBJECT_USER, role: 'hr', isActive: true }, 'rejected');
    expect(r.ok).toBe(false);
    expect(wroteDecision()).toBe(false);
  });

  it('fails closed when we cannot tell who the actor is in the organisation', async () => {
    state.lookupFails = true;
    const r = await decideStep(STEP, { id: HR_USER, role: 'hr', isActive: true }, 'approved');
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/could not confirm who you are/);
    expect(wroteDecision()).toBe(false);
  });

  it('still lets someone else with the standing capability decide it', async () => {
    await decideStep(STEP, { id: HR_USER, role: 'hr', isActive: true }, 'approved');
    expect(wroteDecision()).toBe(true);
  });

  it('still lets the routed approver decide it', async () => {
    state.capability = false;
    await decideStep(STEP, { id: MANAGER_USER, role: 'employee', isActive: true }, 'approved');
    expect(wroteDecision()).toBe(true);
  });
});

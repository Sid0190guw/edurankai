// src/lib/hire-completion-onboarding.test.ts — finishing onboarding: the conditional write, and what the
// person and the people team are told opened.
//
// The database is a fake that records each statement. Nothing here opens a connection, sends a
// notification or writes an audit row: each of those is replaced by a recorder.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  updated: [] as any[],
  notified: [] as { userId: string; n: any }[],
  audited: [] as any[],
  opened: null as null | { hrWorkbench: boolean; specialisation: string | null },
  openedThrows: false,
  openedCalls: 0,
  // The follow-up read made only after a guarded write found no row.
  current: [] as any[],
  notifyOk: true,
  auditOk: true,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      const text = r.sql.replace(/\s+/g, ' ').trim();
      world.queries.push({ text, params: r.params });
      return /^SELECT/.test(text) ? world.current : world.updated;
    },
  },
}));
vi.mock('@/lib/notify', () => ({
  notifyUser: async (userId: string, n: any) => { world.notified.push({ userId, n }); return world.notifyOk; },
}));
vi.mock('@/lib/audit', () => ({
  logAudit: async (row: any) => { world.audited.push(row); return world.auditOk ? { ok: true } : { ok: false, error: 'x' }; },
}));
vi.mock('@/lib/workforce/hr-workbench-gate', () => ({
  featuresOpenedBy: async () => {
    world.openedCalls += 1;
    if (world.openedThrows) throw new Error('read failed');
    return world.opened;
  },
}));

import { setOnboardingStatus } from './hire-completion';

const EMP = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const PERSON = '7d1e2f3a-4b5c-4d6e-8f70-112233445566';
const ACTOR = '11111111-2222-4333-8444-555555555555';

beforeEach(() => {
  world.queries = [];
  world.updated = [{ id: EMP, user_id: PERSON, full_name: 'A Person', onboarding_status: 'complete' }];
  world.notified = [];
  world.audited = [];
  world.opened = null;
  world.openedThrows = false;
  world.openedCalls = 0;
  world.current = [];
  world.notifyOk = true;
  world.auditOk = true;
});

describe('setOnboardingStatus', () => {
  it('refuses a state onboarding does not record, before any statement', async () => {
    expect((await setOnboardingStatus(EMP, 'done', ACTOR)).ok).toBe(false);
    expect((await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'nearly' })).ok).toBe(false);
    expect((await setOnboardingStatus('not-an-id', 'complete', ACTOR)).ok).toBe(false);
    expect(world.queries).toHaveLength(0);
  });

  it('writes unconditionally when no starting state is given, as the reconciliation select always has', async () => {
    const r = await setOnboardingStatus(EMP, 'submitted', ACTOR);
    expect(r.ok).toBe(true);
    expect(world.queries[0].text).not.toContain('COALESCE');
    expect(world.queries[0].params).toEqual(['submitted', EMP]);
  });

  it('lands only while the record still says the starting state, reading a missing state as pending', async () => {
    await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified' });
    expect(world.queries[0].text).toContain("AND COALESCE(onboarding_status, 'pending') = $3");
    expect(world.queries[0].params).toEqual(['complete', EMP, 'verified']);
  });

  it('says it changed, and tells and audits nobody, when the record moved on since the page was opened', async () => {
    world.updated = [];
    world.current = [{ is_active: true, onboarding_status: 'submitted', user_id: PERSON }];
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified' });
    expect(r.ok).toBe(false);
    expect(r.refused).toBe('stale');
    expect(r.stale).toBe(true);
    expect(r.error).toContain('now says Submitted, not Checked');
    expect(r.error).toContain('moved after the page was opened');
    expect(r.error).not.toContain('Somebody');
    expect(r.error).not.toContain('Reload');
    expect(world.notified).toHaveLength(0);
    expect(world.audited).toHaveLength(0);
    expect(world.openedCalls).toBe(0);
    // One write, then one read to say why; nothing else.
    expect(world.queries).toHaveLength(2);
    expect(world.queries[1].text).toMatch(/^SELECT is_active/);
  });

  it('says a second press of the same button found the work already done, without blaming anybody', async () => {
    world.updated = [];
    world.current = [{ is_active: true, onboarding_status: 'complete', user_id: PERSON }];
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified' });
    expect(r.ok).toBe(false);
    expect(r.refused).toBe('stale');
    expect(r.error).toBe('Nothing was changed: this record already says Complete.');
    expect(world.notified).toHaveLength(0);
    expect(world.audited).toHaveLength(0);
  });

  it('lands only on an open record when asked, and says so when the record has closed', async () => {
    await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified', requireOpen: true });
    expect(world.queries[0].text).toContain('AND is_active IS DISTINCT FROM false');
    world.queries = [];
    world.notified = [];
    world.updated = [];
    world.current = [{ is_active: false, onboarding_status: 'verified', user_id: PERSON }];
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified', requireOpen: true });
    expect(r.ok).toBe(false);
    expect(r.refused).toBe('closed');
    expect(r.error).toContain('closed');
    expect(world.notified).toHaveLength(0);
  });

  it('lands only on somebody else\'s record when asked, and refuses your own in the write itself', async () => {
    await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified', notSelf: true });
    expect(world.queries[0].text).toContain('AND user_id IS DISTINCT FROM $4::uuid');
    expect(world.queries[0].params).toEqual(['complete', EMP, 'verified', ACTOR]);
    world.queries = [];
    world.updated = [];
    world.current = [{ is_active: true, onboarding_status: 'verified', user_id: ACTOR.toUpperCase() }];
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified', notSelf: true });
    expect(r.refused).toBe('own');
    expect(r.error).toContain('your own record');
  });

  it('cannot test "not your own" without knowing who is asking, so it writes nothing', async () => {
    const r = await setOnboardingStatus(EMP, 'complete', null, { from: 'verified', notSelf: true });
    expect(r.ok).toBe(false);
    expect(r.refused).toBe('own');
    expect(world.queries).toHaveLength(0);
  });

  it('says the record is gone when the follow-up read finds nothing, and an unguarded miss needs no read', async () => {
    world.updated = [];
    const guarded = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified' });
    expect(guarded.refused).toBe('missing');
    world.queries = [];
    const plain = await setOnboardingStatus(EMP, 'submitted', ACTOR);
    expect(plain.refused).toBe('missing');
    expect(world.queries).toHaveLength(1);
  });

  it('reports whether the person was told: told, nobody to tell, or the notification failed', async () => {
    const told = await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(told).toMatchObject({ ok: true, told: true, noAccount: false, audited: true });

    world.notifyOk = false;
    world.notified = [];
    const failed = await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(failed).toMatchObject({ ok: true, told: false, noAccount: false });
    expect(world.notified).toHaveLength(1);

    world.notified = [];
    world.updated = [{ id: EMP, user_id: null, full_name: 'A Person', onboarding_status: 'complete' }];
    const nobody = await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(nobody).toMatchObject({ ok: true, told: false, noAccount: true });
    expect(world.notified).toHaveLength(0);
  });

  it('reports a failed audit row instead of hiding it, and records whether they were told', async () => {
    world.auditOk = false;
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(r.ok).toBe(true);
    expect(r.audited).toBe(false);
    expect(world.audited[0].diff.told).toBe(true);
  });

  it('does not tell anybody about a state that settles nothing', async () => {
    world.updated = [{ id: EMP, user_id: PERSON, full_name: 'A Person', onboarding_status: 'submitted' }];
    const r = await setOnboardingStatus(EMP, 'submitted', ACTOR);
    expect(r).toMatchObject({ ok: true, told: false });
    expect(world.notified).toHaveLength(0);
  });

  it('on complete, tells the person their HR workbench is open and links them straight to it', async () => {
    world.opened = { hrWorkbench: true, specialisation: 'R02 Talent Acquisition' };
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR, { from: 'verified', surface: '/portal/hr/people' });
    expect(r.ok).toBe(true);
    expect(r.opened).toEqual(world.opened);
    expect(world.notified).toHaveLength(1);
    expect(world.notified[0].userId).toBe(PERSON);
    expect(world.notified[0].n.body).toContain('Your HR workbench is open');
    expect(world.notified[0].n.body).toContain('R02 Talent Acquisition');
    expect(world.notified[0].n.body).toContain('Nobody has to assign it');
    expect(world.notified[0].n.actionUrl).toBe('/portal/employee/workbench');
    expect(world.audited[0]).toMatchObject({
      userId: ACTOR, action: 'hr.onboarding_status', entityId: EMP,
      diff: { onboardingStatus: 'complete', from: 'verified', surface: '/portal/hr/people', opened: world.opened },
    });
  });

  it('on complete outside HR, says nothing about features and links to the workspace', async () => {
    world.opened = { hrWorkbench: false, specialisation: null };
    await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(world.notified[0].n.body).not.toContain('workbench');
    expect(world.notified[0].n.actionUrl).toBe('/portal/employee');
  });

  it('still finishes, and promises nothing, when what opened could not be read', async () => {
    world.openedThrows = true;
    const r = await setOnboardingStatus(EMP, 'complete', ACTOR);
    expect(r.ok).toBe(true);
    expect(r.opened).toBeNull();
    expect(world.notified[0].n.body).not.toContain('workbench');
  });

  it('asks what opened only when onboarding is finished', async () => {
    world.updated = [{ id: EMP, user_id: PERSON, full_name: 'A Person', onboarding_status: 'verified' }];
    await setOnboardingStatus(EMP, 'verified', ACTOR, { from: 'submitted' });
    expect(world.openedCalls).toBe(0);
    expect(world.notified[0].n.actionUrl).toBe('/portal/employee/onboarding');
  });
});

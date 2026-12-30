// The HR desk in the portal: who may open it, what it reads, and its date arithmetic.
//
// The database is a fake that records each statement. Nothing here opens a connection. The fake lets a
// test decide what the employee-record lookup answers, so the gate can be walked through every state a
// real record can be in.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const world = vi.hoisted(() => ({
  queries: [] as { text: string; params: unknown[] }[],
  fail: null as null | { code: string; message: string },
  own: { ok: false, code: 'no-employee-record', title: 't', reason: 'r', redirect: null } as any,
}));

vi.mock('@/lib/db', () => ({
  db: {
    execute: async (q: any) => {
      const r = new PgDialect().sqlToQuery(q);
      world.queries.push({ text: r.sql.replace(/\s+/g, ' ').trim(), params: r.params });
      if (world.fail) {
        const err: any = new Error('Failed query: ' + r.sql);
        err.cause = { code: world.fail.code, message: world.fail.message };
        throw err;
      }
      return [];
    },
  },
}));
vi.mock('@/lib/ensure-once', () => ({ ensureOnce: async () => {}, ensureBatch: async () => {} }));
vi.mock('@/lib/auth/workspace-access', async (orig) => {
  const real: any = await orig();
  return { ...real, requireEmployee: async () => world.own };
});

import {
  alertBand, daysBetween, monthStartOf, likeEscape, parseRegisterFilter, registerHref, buildDueList, bandCounts,
  attendanceLabel, requireHrDesk, readRegister, readRecord, readToday, readAttendanceMonth, readLeaveLines,
  readLastWorkingDays, readJoiners, readOnboardingQueue, ALERT_THRESHOLDS, ONBOARDING_LIST_CAP,
} from './hr-desk';
import { PERMS_BY_ROLE, ROLE_LABELS, defaultSectionKeysForRole, can } from '@/lib/auth/permissions';
import { ADMIN_CAPABLE_ROLES } from '@/lib/auth/admin-access';
import { adminBounceFor, aquinPanelFor } from '@/lib/workforce/landing';
import { WIDGETS } from '@/lib/workforce/widgets';
import { NAV_DESTINATIONS } from '@/lib/workforce/navigation';
import { approverRole } from '@/lib/hr-wallet';

const TODAY = '2026-12-25';
const UUID = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';

beforeEach(() => {
  world.queries = [];
  world.fail = null;
  world.own = { ok: false, code: 'no-employee-record', title: 't', reason: 'r', redirect: null };
});

describe('alert bands at 90 / 60 / 30 / 15 / 7 / 1 days', () => {
  it('uses the six thresholds the directive sets', () => {
    expect([...ALERT_THRESHOLDS]).toEqual([90, 60, 30, 15, 7, 1]);
  });
  it('puts a passed date first, then today, then the nearest threshold at or above the gap', () => {
    expect(alertBand(-3)).toMatchObject({ key: 'overdue', label: 'Passed 3 days ago', rank: 0 });
    expect(alertBand(-1)?.label).toBe('Passed 1 day ago');
    expect(alertBand(0)).toMatchObject({ key: 'today', rank: 1 });
    expect(alertBand(1)?.key).toBe('d1');
    expect(alertBand(2)?.key).toBe('d7');
    expect(alertBand(7)?.key).toBe('d7');
    expect(alertBand(8)?.key).toBe('d15');
    expect(alertBand(15)?.key).toBe('d15');
    expect(alertBand(16)?.key).toBe('d30');
    expect(alertBand(31)?.key).toBe('d60');
    expect(alertBand(61)?.key).toBe('d90');
    expect(alertBand(90)?.label).toBe('Within 90 days');
  });
  it('has no band past the horizon or for a missing date', () => {
    expect(alertBand(91)).toBeNull();
    expect(alertBand(null)).toBeNull();
    expect(alertBand(undefined)).toBeNull();
    expect(alertBand(Number.NaN)).toBeNull();
  });
  it('ranks more urgent bands lower', () => {
    const ranks = [-1, 0, 1, 7, 15, 30, 60, 90].map((d) => alertBand(d)!.rank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
});

describe('date helpers', () => {
  it('counts whole civil days and refuses what is not a date', () => {
    expect(daysBetween('2026-12-25', '2027-01-01')).toBe(7);
    expect(daysBetween('2026-12-25', '2026-12-20')).toBe(-5);
    expect(daysBetween('2026-12-25', '2026-12-25T23:59:00Z')).toBe(0);
    expect(daysBetween('2026-12-25', null)).toBeNull();
    expect(daysBetween('not a date', '2026-12-25')).toBeNull();
  });
  it('finds the first of the month', () => {
    expect(monthStartOf('2026-12-25')).toBe('2026-12-01');
  });
});

describe('the register filter', () => {
  const p = (q: Record<string, string>) => parseRegisterFilter(new URLSearchParams(q));
  it('defaults to open records and no filters', () => {
    expect(p({})).toEqual({ q: '', department: '', status: 'active', after: '' });
  });
  it('clamps the search and refuses shapes that are not a slug or a uuid', () => {
    expect(p({ q: '  Asha   Rao  ' }).q).toBe('Asha Rao');
    expect(p({ q: 'x'.repeat(200) }).q.length).toBe(80);
    expect(p({ department: "people'; DROP TABLE users;--" }).department).toBe('');
    expect(p({ department: 'people-ops' }).department).toBe('people-ops');
  });
  it('never widens on an unknown status and keeps only a well-formed cursor', () => {
    expect(p({ status: 'everyone' }).status).toBe('active');
    expect(p({ status: 'LEFT' }).status).toBe('left');
    expect(p({ after: 'not-a-uuid' }).after).toBe('');
    expect(p({ after: UUID }).after).toBe(UUID);
  });
  it('builds links without the defaults', () => {
    expect(registerHref({})).toBe('/portal/hr/people');
    expect(registerHref({ q: 'asha', status: 'active', after: UUID })).toBe('/portal/hr/people?q=asha&after=' + UUID);
    expect(registerHref({ status: 'all' })).toBe('/portal/hr/people?status=all');
  });
  it('escapes LIKE wildcards so a typed percent is a character', () => {
    expect(likeEscape('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('the coming-due list', () => {
  const src = (kind: any, name: string, date: string | null, what = 'x') => ({ kind, employeeId: UUID, name, code: null, what, date });
  it('drops undated and beyond-horizon items, keeps passed ones at the top', () => {
    const list = buildDueList([
      src('contract', 'Later', '2027-06-01'),
      src('probation', 'Soon', '2026-12-30'),
      src('exit', 'Passed', '2026-12-20'),
      src('contract', 'Undated', null),
    ], TODAY);
    expect(list.map((i) => i.name)).toEqual(['Passed', 'Soon']);
    expect(list[0].band.key).toBe('overdue');
    expect(list[1].band.key).toBe('d7');
    expect(list[1].daysUntil).toBe(5);
  });
  it('counts per band in band order', () => {
    const list = buildDueList([
      src('contract', 'A', '2027-01-20'),
      src('contract', 'B', '2027-01-15'),
      src('exit', 'C', '2026-12-25'),
    ], TODAY);
    expect(bandCounts(list).map((b) => [b.band.key, b.n])).toEqual([['today', 1], ['d30', 2]]);
  });
  it('names attendance statuses and never calls an empty one absent', () => {
    expect(attendanceLabel('on_leave')).toBe('On leave');
    expect(attendanceLabel('')).toBe('Not recorded');
    expect(attendanceLabel(null)).toBe('Not recorded');
  });
});

describe('the hr_staff role', () => {
  const staff = { role: 'hr_staff', isActive: true } as any;
  it('holds exactly the abilities the desk is built on: people, leave, job postings and offer letters', () => {
    expect([...PERMS_BY_ROLE.hr_staff].sort()).toEqual(['employee.manage', 'leave.approve', 'offers.edit', 'roles.edit']);
    expect(ROLE_LABELS.hr_staff).toMatch(/HR staff/);
  });
  it('holds no console, no money, no payroll, no applicant pool and no offer register', () => {
    for (const key of ['admin.access', 'payouts.approve', 'payouts.pay', 'payroll.manage', 'users.view', 'users.edit',
      'applications.view', 'applications.edit', 'audit.view', 'department.lead', 'document.view_sensitive', 'analytics.view',
      'settings.edit', 'payments.refund', 'offers.view'] as const) {
      expect(can(staff, key), key).toBe(false);
    }
  });
  it('decides any leave request under its own label, and no withdrawal', async () => {
    const who = { id: UUID, role: 'hr_staff', isActive: true };
    expect(await approverRole(who, UUID, 'leave.approve')).toBe('hr_staff');
    // No standing money authority: only the reporting line could admit them, and the fake has none.
    expect(await approverRole(who, UUID, 'payouts.approve')).toBeNull();
  });
  it('is not admin-capable and has no console section', () => {
    expect(ADMIN_CAPABLE_ROLES.has('hr_staff')).toBe(false);
    expect(defaultSectionKeysForRole('hr_staff')).toEqual(new Set());
  });
  it('is sent from /admin to the portal, while every other role keeps its destination', () => {
    expect(adminBounceFor('hr_staff')).toBe('/portal');
    expect(adminBounceFor(' HR_STAFF ')).toBe('/portal');
    for (const r of ['teacher', 'technical_moderator', 'partner', 'institution_admin', 'something-else']) {
      expect(adminBounceFor(r)).toBe(aquinPanelFor(r));
    }
  });
});

describe('the door on the workspace and in the nav', () => {
  const widget = WIDGETS.find((w) => w.key === 'hr.desk')!;
  const base = { engagement: 'employment', holds: () => true } as any;
  it('is a door to /portal/hr, kept only when the desk itself would admit', () => {
    expect(widget).toBeTruthy();
    expect(widget.render).toBe('link');
    expect(widget.href).toBe('/portal/hr');
    expect(widget.requires).toEqual(['employee.manage']);
    expect(widget.audience({ ...base, runsHrDesk: true })).toBe(true);
    expect(widget.audience({ ...base, runsHrDesk: false })).toBe(false);
    expect(widget.audience({ ...base })).toBe(false);
  });
  it('has a nav entry that follows the widget', () => {
    const nav = NAV_DESTINATIONS.find((d) => d.key === 'hr-desk')!;
    expect(nav.href).toBe('/portal/hr');
    expect(nav.audience({ ctx: base, has: (k) => k === 'hr.desk' })).toBe(true);
    expect(nav.audience({ ctx: base, has: () => false })).toBe(false);
  });
});

describe('requireHrDesk', () => {
  const staff = { id: UUID, role: 'hr_staff', isActive: true, email: 'x@example.test' } as any;
  it('sends a signed-out visitor to sign in', async () => {
    const g = await requireHrDesk(null, '/portal/hr/today');
    expect(g.ok).toBe(false);
    expect(g.redirect).toBe('/portal/login?next=%2Fportal%2Fhr%2Ftoday');
  });
  it('refuses an account without HR permissions, in place', async () => {
    const g = await requireHrDesk({ id: UUID, role: 'applicant', isActive: true } as any);
    expect(g.ok).toBe(false);
    expect(g.redirect).toBeNull();
  });
  it('refuses a role whose compiled matrix lacks employee.manage, whatever the registry says', async () => {
    const g = await requireHrDesk({ id: UUID, role: 'editor', isActive: true } as any);
    expect(g.ok).toBe(false);
  });
  it('admits HR staff with no employee record of their own, and they decide leave', async () => {
    const g = await requireHrDesk(staff);
    expect(g.ok).toBe(true);
    expect(g.decidesLeave).toBe(true);
    expect(g.workspace).toBeNull();
  });
  it('admits HR staff with an open, ordinary record', async () => {
    world.own = { ok: true, workspace: { isIntern: false, isActive: true } };
    expect((await requireHrDesk(staff)).ok).toBe(true);
  });
  it('refuses an internship whatever the role says, but for the HR lead', async () => {
    world.own = { ok: true, workspace: { isIntern: true, isActive: true } };
    for (const role of ['hr', 'hr_staff', 'super_admin']) {
      const g = await requireHrDesk({ ...staff, role });
      expect(g.ok, role).toBe(false);
      expect(g.title, role).toMatch(/internship/i);
      expect(g.reason, role).toMatch(/HR lead/);
    }
  });
  it('admits the HR lead on an internship record (the owner, 2026-12-30), and they decide leave', async () => {
    world.own = { ok: true, workspace: { isIntern: true, isActive: true } };
    const g = await requireHrDesk({ ...staff, role: 'hr_lead' });
    expect(g.ok).toBe(true);
    expect(g.decidesLeave).toBe(true);
    expect(g.workspace).toMatchObject({ isIntern: true });
  });
  it('still refuses the HR lead on a closed record, a failed lookup or an ambiguous one', async () => {
    for (const code of ['inactive', 'lookup-failed', 'ambiguous-record']) {
      world.own = { ok: false, code, title: 'T ' + code, reason: 'R', redirect: null };
      expect((await requireHrDesk({ ...staff, role: 'hr_lead' })).ok, code).toBe(false);
    }
  });
  it('refuses a closed record, a failed lookup and an ambiguous one', async () => {
    for (const code of ['inactive', 'lookup-failed', 'ambiguous-record']) {
      world.own = { ok: false, code, title: 'T ' + code, reason: 'R', redirect: null };
      const g = await requireHrDesk(staff);
      expect(g.ok, code).toBe(false);
      expect(g.redirect, code).toBeNull();
    }
  });
});

describe('the door and the gate ask the same lead exception', () => {
  const src = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
  it('the gate refuses an internship unless the account is the HR lead, through the one function', () => {
    expect(src('src/lib/workforce/hr-desk.ts')).toContain('if (own.workspace.isIntern && !internshipOpensDesk(user.role)) {');
  });
  it('the workspace door asks the same, so the card and the desk cannot disagree', () => {
    const composer = src('src/lib/workforce/composer.ts');
    expect(composer).toContain("&& (engagement !== 'internship' || internshipOpensDesk(user?.role))");
    expect(composer).toContain("import { internshipOpensDesk } from '@/lib/workforce/desk-access-rule';");
  });
});

describe('what the desk reads', () => {
  // Every statement every reader sends, rendered. The forbidden list is the whole point of the desk.
  const FORBIDDEN = [
    'gender', 'date_of_birth', 'aadhaar', 'pan_number', 'uan_number', 'esic_number', 'pf_number', 'bank_',
    'base_salary', 'blood_group', 'address', 'emergency_contact', 'personal_email', 'phone', 'reason',
    'notes', 'hr_clock_events', 'wellness', 'stipend', 'ip_address', 'face',
  ];
  async function everyStatement(): Promise<string> {
    await readRegister({ q: 'asha', department: 'people', status: 'all', after: UUID });
    await readRecord(UUID);
    await readToday(TODAY);
    await readAttendanceMonth(UUID, TODAY);
    await readLeaveLines(UUID);
    await readLastWorkingDays(TODAY);
    await readJoiners(TODAY);
    await readOnboardingQueue();
    return world.queries.map((q) => q.text.toLowerCase()).join('\n');
  }
  it('never names a sensitive column or table', async () => {
    const all = await everyStatement();
    for (const word of FORBIDDEN) expect(all.includes(word), word).toBe(false);
    expect(all).not.toMatch(/select \*/);
  });
  it('binds the search as a parameter and escapes it', async () => {
    await readRegister({ q: '50%', department: '', status: 'active', after: '' });
    const q = world.queries[0];
    expect(q.text).toContain('ILIKE');
    expect(q.params).toContain('%50\\%%');
    expect(q.text).not.toContain('50%');
  });
  it('reports a failed read instead of an empty one', async () => {
    world.fail = { code: '57014', message: 'canceling statement due to statement timeout' };
    const r = await readRegister({ q: '', department: '', status: 'active', after: '' });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/statement timeout/);
    const t = await readToday(TODAY);
    expect(t.ok).toBe(false);
  });
  it('reads the onboarding queue as stages only, open records only, capped, and says when it failed', async () => {
    const ok = await readOnboardingQueue();
    expect(ok).toMatchObject({ ok: true, rows: [], total: 0, checked: 0 });
    const q = world.queries[0];
    expect(q.text).toContain('e.is_active = true');
    expect(q.text).toContain("IN ('verified', 'submitted')");
    expect(q.params).toContain(ONBOARDING_LIST_CAP);
    world.fail = { code: '42703', message: 'column e.onboarding_status does not exist' };
    const bad = await readOnboardingQueue();
    expect(bad.ok).toBe(false);
    expect(bad.reason).toMatch(/onboarding_status/);
    expect(bad.total).toBe(0);
  });
  it('does not read a record for an id that is not a uuid', async () => {
    const r = await readRecord("1 OR 1=1");
    expect(r.ok).toBe(true);
    expect(r.rows).toEqual([]);
    expect(world.queries.length).toBe(0);
  });
});

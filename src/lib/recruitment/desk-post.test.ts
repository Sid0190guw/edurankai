// Job postings on the HR desk: the shared vacancy handler, the draft-only posting form, and the gates on
// the three portal pages. The store and the audit log are fakes; nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const world = vi.hoisted(() => ({ changes: [] as any[], audits: [] as any[], events: [] as any[], closes: [] as any[], closeResult: { ok: true, closed: 1 } as any }));

vi.mock('@/lib/audit', () => ({ logAudit: async (a: any) => { world.audits.push(a); return { ok: true }; } }));
vi.mock('./store', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    recordConfirmation: async () => ({ ok: true, id: 'c1' }),
    revokeConfirmation: async () => ({ ok: true, kind: 'work' }),
    recordVacancyEvent: async (ev: any) => { world.events.push(ev); return { ok: true }; },
    applyVacancyChange: async (c: any) => { world.changes.push(c); return { ok: true }; },
  };
});

vi.mock('./waitlist', async (orig) => {
  const real: any = await orig();
  return { ...real, closeWaitlistEntry: async (c: any) => { world.closes.push(c); return world.closeResult; } };
});

import { runVacancyDeskPost, vacancyDeskView } from './desk-post';
import { assessVacancy, roleFromRow } from './vacancy-register';
import { parsePostingForm } from './desk-posting-form';
import { PERMS_BY_ROLE } from '@/lib/auth/permissions';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const actor = { userId: '7d1e2f3a-4b5c-4d6e-8f70-112233445566', name: 'A Person' };
const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const noEvents = { readable: true, tableMissing: false, rows: [], reason: null };
const unread = { readable: false, reason: 'x', assessment: null, holders: { readable: false, joinersReadable: false }, requisitionsReadable: false, confirmations: { readable: false, tableMissing: false, rows: [], reason: null } };

beforeEach(() => { world.changes = []; world.audits = []; world.events = []; world.closes = []; world.closeResult = { ok: true, closed: 1 }; });

describe('runVacancyDeskPost: the one handler behind both vacancy desks', () => {
  it('refuses every action without roles.edit, and writes nothing', async () => {
    for (const intent of ['confirm', 'revoke', 'publish', 'close', 'waitlist-remove']) {
      const r = await runVacancyDeskPost({ roleId: ROLE, fd: form({ _intent: intent, reason: 'because of it' }), vacancy: unread as any, events: noEvents, actor, canEdit: false, gateEnforced: true, auditUserId: actor.userId, surface: 't' });
      expect(r.errorMsg).toContain('needs the roles.edit permission');
      expect(r.okMsg).toBe('');
    }
    expect(world.changes.length + world.audits.length + world.events.length).toBe(0);
  });

  it('refuses when the vacancy could not be read, rather than acting on nothing', async () => {
    const r = await runVacancyDeskPost({ roleId: ROLE, fd: form({ _intent: 'publish' }), vacancy: unread as any, events: noEvents, actor, canEdit: true, gateEnforced: true, auditUserId: actor.userId, surface: 't' });
    expect(r.errorMsg).toBe('The vacancy could not be read, so nothing was changed.');
    expect(world.changes.length).toBe(0);
  });

  it('the view model offers no change to somebody without roles.edit, and says when nothing was read', () => {
    const v = vacancyDeskView(unread as any, noEvents, false, false);
    expect(v.intents).toEqual([]);
    expect(v.a).toBeNull();
    expect(v.title).toBe('Vacancy');
  });
});

describe('what the desk says about the vacancy being filled on its own', () => {
  const base = { id: ROLE, slug: 'data-analyst', title: 'Data Analyst', level: 'Mid', engagement_type: 'Full-Time', department_id: 'data', is_open: true, job_status: 'PUBLISHED', openings: 1 };
  const joiner = { roleId: ROLE, applicationId: 'aaaaaaaa-0000-4000-8000-000000000001', offerId: 'o1', offerStatus: 'signed', expiresOn: null, signedOn: '2026-09-01', withdrawnOn: null, declinedOn: null, joinedOn: '2026-09-15', employmentStatus: 'active', exitOn: null, employed: true };
  const vacancy = (over: Record<string, unknown> = {}, holders: any[] = [joiner], parts: Record<string, unknown> = {}) => ({
    readable: true, reason: null,
    assessment: assessVacancy(roleFromRow({ ...base, ...over }), holders, [], { todayIso: '2026-12-27', hoursRequired: 40 }),
    holders: { readable: true, joinersReadable: true }, requisitionsReadable: true, confirmations: { readable: true, tableMissing: false, rows: [], reason: null },
    ...parts,
  });

  it('follows the switch: on, off, or unreadable', () => {
    expect(vacancyDeskView(vacancy() as any, noEvents, true, true).wouldMoveText).toBe('Every approved seat has a joiner, so the daily run marks it filled on its own, which takes it off the careers pages, the jobs feed and the sitemap.');
    expect(vacancyDeskView(vacancy() as any, noEvents, true, false).wouldMoveText).toBe('Every approved seat has a joiner, so it would be marked filled on its own. That is switched off, so nothing moves it.');
    expect(vacancyDeskView(vacancy() as any, noEvents, true, null).wouldMoveText).toMatch(/could not be read just now, so nothing moves it\.$/);
  });

  it('says nothing while a seat is still to fill, and says why a full one is left for a person', () => {
    expect(vacancyDeskView(vacancy({ openings: 2 }) as any, noEvents, true, true).wouldMoveText).toBe('');
    expect(vacancyDeskView(vacancy({ deadline_passed: true }) as any, noEvents, true, true).wouldMoveText).toMatch(/closing date has passed, so it is left for a person/);
    expect(vacancyDeskView(vacancy({}, [{ ...joiner, employmentStatus: 'completed' }]) as any, noEvents, true, true).wouldMoveText).toMatch(/one of them has finished/);
  });

  it('a count resting on an unread HR register is said to be unknown; one with no register table is a count', () => {
    const unreadJoiners = vacancy({}, [joiner], { holders: { readable: true, joinersReadable: false } });
    expect(vacancyDeskView(unreadJoiners as any, noEvents, true, true).wouldMoveText).toMatch(/^The seats could not be counted completely just now/);
    const noRegister = vacancy({}, [joiner], { holders: { readable: true, joinersReadable: false, joinersAbsent: true }, requisitionsReadable: false, requisitionsAbsent: true });
    expect(vacancyDeskView(noRegister as any, noEvents, true, true).wouldMoveText).toMatch(/^Every approved seat has a joiner, so the daily run/);
    const unreadReqs = vacancy({}, [joiner], { requisitionsReadable: false });
    expect(vacancyDeskView(unreadReqs as any, noEvents, true, true).wouldMoveText).toMatch(/^The seats could not be counted completely/);
  });
});

describe('taking somebody off the waitlist on the vacancy desk', () => {
  const APPLICATION = 'aaaaaaaa-0000-4000-8000-000000000009';
  const a = assessVacancy(roleFromRow({ id: ROLE, slug: 'hr-intern', title: 'HR Intern', level: 'Intern', engagement_type: 'Internship', department_id: 'people', is_open: true, job_status: 'PUBLISHED', openings: 2 }), [], [], { todayIso: '2026-12-26', hoursRequired: 40 });
  const vacancy = { readable: true, reason: null, assessment: a, holders: { readable: true, joinersReadable: true }, requisitionsReadable: true, confirmations: { readable: true, tableMissing: false, rows: [], reason: null } };
  const post = (o: Record<string, string>, extra: Record<string, unknown> = {}) => runVacancyDeskPost({ roleId: ROLE, fd: form({ _intent: 'waitlist-remove', application: APPLICATION, ...o }), vacancy: vacancy as any, events: noEvents, actor, canEdit: true, gateEnforced: false, auditUserId: actor.userId, surface: 't', ...extra });

  it('closes the entry as removed with the reason and writes the audit row; nothing about a candidate goes into the vacancy history', async () => {
    const r = await post({ reason: 'Took another offer elsewhere' });
    expect(r.errorMsg).toBe('');
    expect(r.okMsg).toBe('Taken off the waitlist, with your reason, which is kept with the place. The candidate is not told by this, and their application status is unchanged.');
    expect(world.closes).toEqual([{ roleId: ROLE, applicationId: APPLICATION, entryId: '', status: 'removed', reason: 'Took another offer elsewhere', actor }]);
    expect(world.events).toEqual([]);
    expect(world.audits).toEqual([expect.objectContaining({ action: 'recruitment.waitlist.remove', entity: 'application', entityId: APPLICATION })]);
  });

  it('closes only the place the page showed, and the audit row names it', async () => {
    const W = 'bbbbbbbb-0000-4000-8000-000000000001';
    const asked: string[] = [];
    const r = await post({ reason: 'Took another offer elsewhere', entry: ' ' + W + ' ' }, { mayTouchWaitlistEntry: (id: string, entry: string) => { asked.push(id + '|' + entry); return true; } });
    expect(r.errorMsg).toBe('');
    expect(asked).toEqual([APPLICATION + '|' + W]);
    expect(world.closes).toEqual([expect.objectContaining({ entryId: W, applicationId: APPLICATION })]);
    expect(world.audits[0].diff).toMatchObject({ roleId: ROLE, waitlistId: W, reason: 'Took another offer elsewhere' });
  });

  it('the HR desk may not take off a place it does not handle: refused before anything is written', async () => {
    const asked: string[] = [];
    const r = await post({ reason: 'Took another offer elsewhere' }, { mayTouchWaitlistEntry: (id: string, entry: string) => { asked.push(id + '|' + entry); return false; } });
    expect(asked).toEqual([APPLICATION + '|']);
    expect(r.errorMsg).toBe('That place on the waitlist is handled in the admin console, so it was not taken off here. Nothing was changed.');
    expect(r.okMsg).toBe('');
    expect(world.closes.length + world.audits.length + world.events.length).toBe(0);
    const ok = await post({ reason: 'Took another offer elsewhere' }, { mayTouchWaitlistEntry: () => true });
    expect(ok.okMsg).toMatch(/^Taken off the waitlist/);
    expect(world.closes).toHaveLength(1);
  });

  it('says so when the entry was no longer waiting, or the store refused it, and records nothing', async () => {
    world.closeResult = { ok: true, closed: 0 };
    expect((await post({ reason: 'Took another offer elsewhere' })).errorMsg).toBe('That place is no longer waiting on this vacancy, so nothing was changed. Reload the page.');
    world.closeResult = { ok: false, error: 'Give the reason for taking them off the waitlist, in a sentence. It is kept with your name.' };
    expect((await post({ reason: 'x' })).errorMsg).toMatch(/^Give the reason/);
    expect(world.events.length + world.audits.length).toBe(0);
  });

  it('the HR desk page reads the waitlist with its viewer and hands the handler the desk rule', () => {
    const s = read('src/pages/portal/hr/postings/[id].astro');
    expect(s).toContain("readWaitlist(id, { viewer })");
    expect(s).not.toMatch(/readWaitlist\(id\)/);
    expect(s).toContain('mayTouchWaitlistEntry: (applicationId: string, entryId: string) => deskMayTouchWaitlistEntry(waitlist, applicationId, entryId),');
    // Each remove form names the place it closes, on both desks.
    expect(s).toContain('<input type="hidden" name="entry" value={w.id} />');
    expect(read('src/pages/admin/recruitment/seats/[id].astro').split('name="entry"').length - 1).toBe(2);
    expect(s).toContain("scope: 'desk'");
    expect(read('src/pages/admin/recruitment/seats/[id].astro')).toContain("scope: 'console'");
  });
});

describe('a posting written on the desk is a draft', () => {
  const good = {
    title: 'HR Operations Associate', departmentId: 'people', level: 'Mid', function: 'Runs the people desk day to day',
    engagementType: 'Full-Time', location: 'On-site', duration: 'Permanent', salary: 'Not Disclosed',
    about: 'Keeps the people desk running and its records right.', responsibilities: 'One\nTwo', skills: 'Care', eligibility: '',
  };

  it('is never open, whatever the form posts', () => {
    const r = parsePostingForm(form({ ...good, isOpen: 'on', isFeatured: 'on' }));
    if (!r.ok) throw new Error(r.error);
    expect(r.row.isOpen).toBe(false);
    expect(r.row.isFeatured).toBe(false);
    expect(r.row.slug).toBe('hr-operations-associate');
    expect(r.row.responsibilities).toEqual(['One', 'Two']);
  });

  it('writes an internship as unpaid, whatever pay is typed', () => {
    const r = parsePostingForm(form({ ...good, title: 'HR Intern', level: 'Intern', engagementType: 'Internship', duration: '3 Months', salary: 'INR 20,000 a month' }));
    if (!r.ok) throw new Error(r.error);
    expect(String(r.row.salary)).toMatch(/^Unpaid/);
  });

  it('refuses what the admin form refuses, and keeps what was typed', () => {
    const r = parsePostingForm(form({ ...good, about: 'short' }));
    expect(r.ok).toBe(false);
    expect(r.values.title).toBe('HR Operations Associate');
    const bad = parsePostingForm(form({ ...good, engagementType: 'Freelance' }));
    expect(bad.ok).toBe(false);
  });
});

describe('the three portal pages ask both gates before anything else', () => {
  const pages = ['src/pages/portal/hr/postings/index.astro', 'src/pages/portal/hr/postings/[id].astro', 'src/pages/portal/hr/postings/new.astro'];
  for (const p of pages) {
    it(p + ': requireHrDesk, then roles.edit through can(), before any read or write', () => {
      const s = read(p);
      const desk = s.indexOf('await requireHrDesk(user,');
      const perm = s.search(/const (mayPost|canEdit) = gate\.ok && can\(user, 'roles\.edit'\);/);
      expect(desk).toBeGreaterThan(0);
      expect(perm).toBeGreaterThan(desk);
      // The first CALL of each read or write (an import names it without the bracket) comes after both.
      for (const call of ['readRoleRegister(', 'readOneVacancy(', 'readWaitlist(', 'runVacancyDeskPost(', 'db.insert(roles)', 'db.select(']) {
        const at = s.indexOf(call);
        if (at > 0) expect(at, p + ' ' + call).toBeGreaterThan(perm);
      }
    });
  }

  it('the new-posting page saves closed and marks the row a draft, never live', () => {
    const s = read('src/pages/portal/hr/postings/new.astro');
    expect(s).toContain("await setJobStatus(roleId, 'DRAFT');");
    expect(s).not.toMatch(/setJobStatus\([^)]*'PUBLISHED'/);
    expect(s.indexOf('parsePostingForm(')).toBeGreaterThan(s.indexOf("const mayPost = gate.ok && can(user, 'roles.edit');"));
  });

  it('the admin desk and the portal desk run the same handler', () => {
    expect(read('src/pages/admin/recruitment/seats/[id].astro')).toContain('runVacancyDeskPost({');
    expect(read('src/pages/portal/hr/postings/[id].astro')).toContain('runVacancyDeskPost({');
  });
});

describe('what the hr_staff role now holds', () => {
  it('job postings and (since 2026-12-26) offer letters, and still no offer register and no console', () => {
    expect(PERMS_BY_ROLE.hr_staff).toContain('roles.edit');
    expect(PERMS_BY_ROLE.hr_staff).toContain('offers.edit');
    expect(PERMS_BY_ROLE.hr_staff).not.toContain('offers.view');
    expect(PERMS_BY_ROLE.hr_staff).not.toContain('admin.access');
    expect(PERMS_BY_ROLE.hr_staff).not.toContain('applications.view');
  });

  it('no /api route asks for roles.edit, so the role opens no endpoint by it', () => {
    // Checked by listing: if this changes, the matrix entry for hr_staff must be revisited.
    const { execSync } = require('node:child_process');
    let out = '';
    try { out = String(execSync('git grep -l "roles.edit" -- src/pages/api', { cwd: resolve(__dirname, '../../..') })); } catch { out = ''; }
    expect(out.trim()).toBe('');
  });
});

// Job postings on the HR desk: the shared vacancy handler, the draft-only posting form, and the gates on
// the three portal pages. The store and the audit log are fakes; nothing here opens a connection.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const world = vi.hoisted(() => ({ changes: [] as any[], audits: [] as any[], events: [] as any[] }));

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

import { runVacancyDeskPost, vacancyDeskView } from './desk-post';
import { parsePostingForm } from './desk-posting-form';
import { PERMS_BY_ROLE } from '@/lib/auth/permissions';

const ROLE = '0b0f7c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f';
const actor = { userId: '7d1e2f3a-4b5c-4d6e-8f70-112233445566', name: 'A Person' };
const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const noEvents = { readable: true, tableMissing: false, rows: [], reason: null };
const unread = { readable: false, reason: 'x', assessment: null, holders: { readable: false, joinersReadable: false }, requisitionsReadable: false, confirmations: { readable: false, tableMissing: false, rows: [], reason: null } };

beforeEach(() => { world.changes = []; world.audits = []; world.events = []; });

describe('runVacancyDeskPost: the one handler behind both vacancy desks', () => {
  it('refuses every action without roles.edit, and writes nothing', async () => {
    for (const intent of ['confirm', 'revoke', 'publish', 'close']) {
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
    const v = vacancyDeskView(unread as any, noEvents, false);
    expect(v.intents).toEqual([]);
    expect(v.a).toBeNull();
    expect(v.title).toBe('Vacancy');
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
      for (const call of ['readRoleRegister(', 'readOneVacancy(', 'runVacancyDeskPost(', 'db.insert(roles)', 'db.select(']) {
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

// The mail log's page, its menu entry and its links, read as source: who may open it, what it reads first,
// and what it never does. The page's reads are tested in src/lib/mail-log.test.ts.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

vi.mock('@/lib/db', () => ({
  db: { execute: () => { throw new Error('mail-log-page.test.ts must not query a database'); } },
}));

import { ADMIN_NAV, flattenNav, navForSectionKeys } from './admin-nav';
import { defaultSectionKeysForRole } from './auth/permissions';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
const PAGE = read('src/pages/admin/mail/log.astro');
const FRONT = PAGE.split('\n---\n')[0];
const MARKUP = PAGE.slice(FRONT.length);

const ROLES = [
  'super_admin', 'hr', 'hr_staff', 'hr_lead', 'ops_coordinator', 'recruiter', 'reviewer', 'department_head',
  'marketing', 'editor', 'applicant', 'partner', 'teacher', 'technical_moderator',
];

describe('who opens the mail log', () => {
  it('is the owner alone: settings.edit is asked before anything is read', () => {
    const gate = FRONT.indexOf("if (!can(user, 'settings.edit')) return Astro.redirect('/admin/mail');");
    expect(gate).toBeGreaterThan(0);
    expect(FRONT.indexOf("if (!user) return Astro.redirect('/admin/login');")).toBeLessThan(gate);
    for (const call of ['auditMailLogView(', 'readMailLog(', 'readInboundPoll(', 'confidentialAddresses(']) {
      expect(FRONT.indexOf(call), call).toBeGreaterThan(gate);
    }
  });

  it('is offered in the menu to the owner alone among the built-in roles', () => {
    const entry = flattenNav(ADMIN_NAV).find((i) => i.id === 'mail-log');
    expect(entry).toMatchObject({ href: '/admin/mail/log', section: 'settings' });
    const seeing = ROLES.filter((role) => {
      const keys = defaultSectionKeysForRole(role);
      return flattenNav(navForSectionKeys(ADMIN_NAV, keys)).some((i) => i.id === 'mail-log');
    });
    expect(seeing.filter((r) => r !== 'super_admin' && defaultSectionKeysForRole(r) !== null)).toEqual([]);
    expect(seeing).toContain('super_admin');
    expect(PAGE).toContain('activeNav="mail-log"');
  });

  it('is linked from the mail health page for the owner alone', () => {
    const health = read('src/pages/admin/mail/health.astro');
    expect(health).toContain("const isOwner = can(user as any, 'settings.edit');");
    expect(health).toMatch(/\{isOwner && <p[^\n]*href="\/admin\/mail\/log"/);
  });
});

describe('what the page does first, and what it never does', () => {
  it('writes the audit line before it reads, and reads nothing when that fails', () => {
    expect(FRONT).toContain('const audit = await auditMailLogView(String(user.id || \'\'), filter);');
    expect(FRONT).toContain('const page: MailLogPage | null = audit.ok ? await readMailLog(filter, confidentialAddresses()) : null;');
    expect(FRONT.indexOf('auditMailLogView(')).toBeLessThan(FRONT.indexOf('readMailLog('));
    expect(MARKUP).toContain('This view could not be written to the audit log, so nothing was read.');
  });

  it('changes nothing: no form posts, and no request method is read', () => {
    expect(PAGE).not.toMatch(/method="post"/i);
    expect(PAGE).not.toContain('Astro.request.method');
    expect(PAGE).toContain('<form class="filters" method="get" action={MAIL_LOG_PATH}>');
  });

  it('never reads a body, a snippet or an attachment, and never queries for itself', () => {
    expect(PAGE).not.toMatch(/body_html|body_text|snippet|mail_attachments|db\.execute|from '@\/lib\/db'/);
  });

  it('never draws a failed read, or a list that is not set up, as an empty one', () => {
    expect(MARKUP).toContain('This list could not be read, so nothing is shown. That is not the same as no mail.');
    expect(MARKUP).toContain('This list is not set up yet');
    expect(FRONT).toContain('if (page && !page.error && !page.notSetUp && !hasLines) {');
  });

  it('says where the lists stop and what is never listed', () => {
    expect(MARKUP).toContain('<p>{NOT_HERE_NOTE}</p>');
    expect(MARKUP).toContain('<p>{CONFIDENTIAL_NOTE}</p>');
  });

  it('keeps the house rules for pages: no emoji, no arrows, no typed maps, no script', () => {
    expect(PAGE).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2190}-\u{21FF}\u{2700}-\u{27BF}]/u);
    expect(PAGE).not.toMatch(/&rarr;|&larr;|->/);
    expect(PAGE).not.toMatch(/Record</);
    expect(PAGE).not.toMatch(/<script/);
  });
});

describe('the doors that write an arrival that reached nobody', () => {
  it('the inbound poll writes it after delivering, from inside the loop that cannot hold its place for it', () => {
    const imap = read('src/lib/mail-imap.ts');
    const loop = imap.slice(imap.indexOf('const seen = new Set<string>();'), imap.indexOf('} catch (error: any) {\n          // Do not move the persisted UID watermark'));
    expect(loop).toContain('if (!recipients.some((r) => !!r.userId) && nobody.indexOf(addr) < 0) nobody.push(addr);');
    expect(loop).toContain("await recordUnroutedArrival({ door: 'imap', fromEmail: fromAddr, addresses: nobody, delivered: seen.size, subject, rfcMessageId: rfcId });");
    expect(loop.indexOf('await deliverInbound(fields);')).toBeLessThan(loop.indexOf('recordUnroutedArrival('));
  });

  it('the webhook writes it before it answers, and answers as it always did', () => {
    const hook = read('src/pages/api/mail/inbound.ts');
    expect(hook).toContain("await recordUnroutedArrival({ door: 'webhook', fromEmail, addresses: nobody, delivered: seen.size, subject, rfcMessageId: rfcId });");
    expect(hook.indexOf('recordUnroutedArrival({')).toBeLessThan(hook.indexOf('return json({ ok: true, delivered, unresolved });'));
  });
});

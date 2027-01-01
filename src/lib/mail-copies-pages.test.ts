// src/lib/mail-copies-pages.test.ts — the pages around copies of EduRankAI mail in each person's personal mailbox.
//
// The engine (mail-copies.ts) and its rules are tested on their own. What is pinned here is what the pages add,
// and what a page can get wrong without any engine test noticing: who may open each page, what runs before what,
// that the person's page can stop copies with the switch off but never start them, and that the two mailbox pages
// ask for copies only when the switch reads true. The pages' inline scripts are never parsed by the build, so each
// is compiled here.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string): string => readFileSync(resolve(repoRoot, p), 'utf8');
const frontmatter = (s: string): string => s.slice(3, s.indexOf('\n---', 3));
const inlineScripts = (s: string): string[] => [...s.matchAll(/<script is:inline(?: define:vars=\{\{[\s\S]*?\}\})?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

describe('the person\'s page, /portal/employee/mail/copies', () => {
  const page = read('src/pages/portal/employee/mail/copies.astro');
  const fm = frontmatter(page);

  it('is the mailbox\'s own gate, and refuses in place instead of sending anyone to /admin', () => {
    expect(fm).toContain('const access = await canUseMailbox(user as any);');
    expect(fm).toContain("if (!user) return Astro.redirect('/portal/login?next=' + encodeURIComponent(HERE));");
    expect(page).not.toMatch(/Astro\.redirect\(['"]\/admin/);
    expect(page).toContain('{!access.allowed && (');
    // Nothing is read, and no form is handled, for someone the gate refused.
    expect(fm).toContain("if (access.allowed && Astro.request.method === 'POST') {");
    expect(fm.indexOf('const access = await canUseMailbox(')).toBeLessThan(fm.indexOf('copiesSwitchState()'));
    expect(fm).toMatch(/if \(access\.allowed\) \{\s*mine = await readMyCopies\(user\.id\);/);
  });

  it('acts only on the signed-in person\'s own record', () => {
    const act = fm.slice(fm.indexOf('async function act('), fm.indexOf('let problem'));
    for (const call of ['startCopyCode({ userId: user!.id', 'confirmCopyCode({ userId: user!.id', 'setCopyMode(user!.id', 'turnCopiesOn(user!.id)', 'turnCopiesOff(user!.id)', 'cancelCopyCode(user!.id)', 'forgetCopyAddress(user!.id)']) {
      expect(act, call).toContain(call);
    }
    expect(act).not.toMatch(/fd\.get\(['"](user|user_id|userId|id)['"]\)/);
  });

  it('with the switch off or unreadable, nothing can start copies; stopping them always works', () => {
    expect(fm).toContain("const STARTS_COPIES = ['start', 'resend', 'confirm', 'on'];");
    expect(fm).toContain("const ACTIONS = ['start', 'resend', 'confirm', 'cancel', 'mode', 'on', 'off', 'forget'];");
    const act = fm.slice(fm.indexOf('async function act('), fm.indexOf('let problem'));
    const guard = act.indexOf('if (STARTS_COPIES.indexOf(action) >= 0 && switchOn !== true) {');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(act.indexOf('if (ACTIONS.indexOf(action) < 0)'));
    for (const call of ['startCopyCode(', 'confirmCopyCode(', 'setCopyMode(', 'turnCopiesOn(', 'turnCopiesOff(', 'cancelCopyCode(', 'forgetCopyAddress(']) {
      expect(act.indexOf(call), call).toBeGreaterThan(guard);
    }
    // The buttons say the same as the server: each that starts copies is disabled while the switch is not on.
    expect(page.match(/disabled=\{!mayStart\}/g)).toHaveLength(3);
    expect(fm).toContain('const mayStart = switchOn === true;');
    expect(fm).toContain('const showStart = ready && mayStart;');
  });

  it('every change is a form posted to this page, and a change that worked is redirected so a refresh repeats nothing', () => {
    const forms = [...page.matchAll(/<form\b[^>]*>/g)].map((m) => m[0]);
    expect(forms.length).toBeGreaterThanOrEqual(7);
    for (const f of forms) {
      expect(f).toContain('method="post"');
      expect(f).not.toContain('action=');
    }
    const actions = [...page.matchAll(/<input type="hidden" name="action" value="([a-z]+)" \/>/g)].map((m) => m[1]).sort();
    expect(actions).toEqual(['cancel', 'confirm', 'forget', 'mode', 'off', 'on', 'resend', 'start']);
    expect(fm).toContain("  if (out.ok) doneAt = HERE + '?done=' + encodeURIComponent(action);\n  else problem = out.problem;\n}\nif (doneAt) return Astro.redirect(doneAt, 303);\n");
    // Declared before the form is handled, and the redirect made before anything else is read.
    expect(fm.indexOf("let doneAt = '';")).toBeLessThan(fm.indexOf("if (access.allowed && Astro.request.method === 'POST') {"));
    expect(fm.indexOf('if (doneAt) return Astro.redirect(doneAt, 303);')).toBeLessThan(fm.indexOf('mine = await readMyCopies(user.id);'));
    expect(page).not.toMatch(/<script/);
  });

  it('the code box accepts a pasted code with spaces in it, and the address box is bounded', () => {
    expect(page).toContain('name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required');
    expect(page).not.toMatch(/name="code"[^>]*pattern=/);
    expect(page).toContain('name="address" type="email" inputmode="email" autocomplete="email" maxlength="254" required');
  });
});

describe('the owner\'s page, /admin/mail/copies', () => {
  const page = read('src/pages/admin/mail/copies.astro');
  const fm = frontmatter(page);

  it('opens for settings.edit alone, checked before anything is read or written', () => {
    const gate = fm.indexOf("if (!can(user, 'settings.edit')) return Astro.redirect('/admin/mail');");
    expect(gate).toBeGreaterThan(0);
    for (const call of ['saveCopySettings(', 'auditCopiesView(', 'copiesSwitchState()', 'transportStatus()', 'readCopyOverview()', 'readCopyLog(']) {
      expect(fm.indexOf(call), call).toBeGreaterThan(gate);
    }
  });

  it('writes the view to the audit log first, and reads nothing when it cannot', () => {
    const audit = fm.indexOf('const audit = await auditCopiesView(');
    const guarded = fm.indexOf('if (audit.ok) {', audit);
    expect(audit).toBeGreaterThan(0);
    expect(guarded).toBeGreaterThan(audit);
    const block = fm.slice(guarded, fm.indexOf('\n}', guarded));
    for (const call of ['copiesSwitchState()', 'transportStatus()', 'readCopyOverview()', 'readCopyLog(before)']) {
      expect(block, call).toContain(call);
      expect(fm.indexOf(call), call).toBeGreaterThan(guarded);
    }
    expect(page).toContain('{!audit.ok && (');
    expect(page).toContain('{audit.ok && (');
  });

  it('shows no subject, no body and no whole address', () => {
    expect(page).not.toMatch(/\.subject\b|\.body(Text|Html)?\b|pendingAddress|\.email\b/);
    expect(page).toContain('<td class="mono">{p.address}</td>');
  });
});

describe('the two mailboxes ask for copies only when the switch reads true', () => {
  it('the workspace mailbox: link, nudge on opening, nudge after a send', () => {
    const page = read('src/pages/portal/employee/mail.astro');
    const fm = frontmatter(page);
    expect(fm).toContain('copiesOn = (await copiesSwitchState()) === true;');
    expect(fm.indexOf('copiesOn = (await copiesSwitchState())')).toBeGreaterThan(fm.indexOf('const access = await canUseMailbox('));
    expect(page).toContain("<div class=\"empm\" data-copies={copiesOn ? 'on' : undefined}>");
    expect(page).toContain('{copiesOn && <a class="empm-alt" href={COPIES_PAGE}>Copies to your email</a>}');
    expect(page).toContain('<MailClient user={user} basePath={HERE} pokeCopies={copiesOn} />');
    const scripts = inlineScripts(page);
    expect(scripts).toHaveLength(1);
    // eslint-disable-next-line no-new-func
    expect(() => new Function(scripts[0])).not.toThrow();
    expect(scripts[0]).toContain("var copies = root.getAttribute('data-copies') === 'on';");
    expect(scripts[0]).toContain("fetch('/api/mail/copies/flush', { method: 'POST', credentials: 'same-origin', keepalive: true })");
    // After the refresh, so the mail that refresh fetched is copied in the same run.
    expect(scripts[0].indexOf('.then(askForCopies)')).toBeGreaterThan(scripts[0].indexOf("fetch('/api/mail/refresh'"));
  });

  it('the console mailbox: link and nudge after a send', () => {
    const page = read('src/pages/admin/mail.astro');
    expect(page).toContain('try { copiesOn = (await copiesSwitchState()) === true; }');
    expect(page).toContain('{access.allowed && copiesOn && (');
    expect(page).toContain('<MailClient user={user} basePath="/admin/mail" pokeCopies={copiesOn} />');
  });

  it('the mail client asks only after a send that went, never for one that was only scheduled', () => {
    const mc = read('src/components/MailClient.astro');
    expect(mc).toContain("pokeCopies = false } = Astro.props as { user: any; basePath?: string; pokeCopies?: boolean };");
    expect(mc).toContain("<div class=\"mailc\" data-base={basePath} data-copies={pokeCopies ? 'on' : undefined}>");
    const scripts = inlineScripts(mc);
    expect(scripts).toHaveLength(1);
    // eslint-disable-next-line no-new-func
    expect(() => new Function(scripts[0])).not.toThrow();
    const js = scripts[0];
    expect(js).toContain("if (!root || root.getAttribute('data-copies') !== 'on') return;");
    expect(js).toContain("fetch('/api/mail/copies/flush', { method: 'POST', credentials: 'same-origin', keepalive: true })");
    const sent = js.indexOf("const res = await post('/api/mail/send', p);");
    const scheduledReturn = js.indexOf('if (res.scheduled) {', sent);
    const ask = js.indexOf('askForCopies();', sent);
    expect(sent).toBeGreaterThan(0);
    expect(scheduledReturn).toBeGreaterThan(sent);
    expect(ask).toBeGreaterThan(scheduledReturn);
    expect(js.slice(sent, ask)).toContain('if(res.ok){');
    expect(js.match(/askForCopies\(\);/g)).toHaveLength(1);
  });

  it('the mail log and the console mailbox lead to the owner\'s page', () => {
    expect(read('src/pages/admin/mail/log.astro')).toContain('<a href="/admin/mail/copies">Copies to personal addresses</a>');
    expect(read('src/pages/admin/mail.astro')).toContain('<a href={COPIES_ADMIN_PAGE}>Copies to personal addresses</a>');
  });
});

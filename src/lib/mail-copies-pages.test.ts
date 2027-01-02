// src/lib/mail-copies-pages.test.ts — the pages around copies of EduRankAI mail in each person's personal mailbox.
//
// The engine (mail-copies.ts) and its rules are tested on their own. What is pinned here is what the pages add,
// and what a page can get wrong without any engine test noticing: who may open each page, what runs before what,
// that the person's page can stop copies with the switch off but never start them, and that the two mailbox pages
// ask for copies only when the switch reads true. The pages' inline scripts are never parsed by the build, so each
// is compiled here. And for notices (src/lib/mail-notices.ts): that both pages read them behind the same gates, that
// the person's page says they go only when they do, and that the owner's record never says what kind anyone got.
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
    for (const call of ['startCopyCode({ userId: user!.id', 'confirmCopyCode({ userId: user!.id', 'setCopyMode(user!.id', 'turnCopiesOn(user!.id)', 'turnCopiesOff(user!.id)', 'cancelCopyCode(user!.id)', 'forgetCopyAddress(user!.id)', 'declareNoPersonalAddress(user!.id)']) {
      expect(act, call).toContain(call);
    }
    expect(act).not.toMatch(/fd\.get\(['"](user|user_id|userId|id)['"]\)/);
  });

  it('with the switch off or unreadable, nothing can start copies; stopping them always works', () => {
    expect(fm).toContain("const STARTS_COPIES = ['start', 'resend', 'confirm', 'on'];");
    // Saying there is no personal address starts nothing, so it is not among them.
    expect(fm).toContain("const ACTIONS = ['start', 'resend', 'confirm', 'cancel', 'mode', 'on', 'off', 'forget', 'none'];");
    const act = fm.slice(fm.indexOf('async function act('), fm.indexOf('let problem'));
    const guard = act.indexOf('if (STARTS_COPIES.indexOf(action) >= 0 && switchOn !== true) {');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(act.indexOf('if (ACTIONS.indexOf(action) < 0)'));
    for (const call of ['startCopyCode(', 'confirmCopyCode(', 'setCopyMode(', 'turnCopiesOn(', 'turnCopiesOff(', 'cancelCopyCode(', 'forgetCopyAddress(', 'declareNoPersonalAddress(']) {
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
    expect(actions).toEqual(['cancel', 'confirm', 'forget', 'mode', 'none', 'off', 'on', 'resend', 'start']);
    expect(fm).toContain("  if (out.ok) doneAt = asking ? askPageAfter(action, askNext) : HERE + '?done=' + encodeURIComponent(action);\n  else problem = out.problem;\n}\nif (doneAt) return Astro.redirect(doneAt, 303);\n");
    // Declared before the form is handled, and the redirect made before anything else is read.
    expect(fm.indexOf("let doneAt = '';")).toBeLessThan(fm.indexOf("if (access.allowed && Astro.request.method === 'POST') {"));
    expect(fm.indexOf('if (doneAt) return Astro.redirect(doneAt, 303);')).toBeLessThan(fm.indexOf('mine = await readMyCopies(user.id);'));
    expect(page).not.toMatch(/<script/);
  });

  it('asked at sign-in: where the sign-in was going is kept on this site, and a refused mailbox goes straight on', () => {
    const asking = "const asking = Astro.url.searchParams.get('ask') === '1';";
    const next = "const askNext = asking ? safeNextPath(Astro.url.searchParams.get('next'), ASK_DEFAULT_NEXT) : '';";
    const gate = 'const access = await canUseMailbox(user as any);';
    const away = 'if (asking && !access.allowed) return Astro.redirect(askNext, 303);';
    expect(fm).toContain(asking);
    expect(fm).toContain(next);
    expect(fm).toContain("import { safeNextPath } from '@/lib/auth/safe-next';");
    // Declared before the gate, and the way onward taken straight after it, before anything is read.
    expect(fm.indexOf(asking)).toBeLessThan(fm.indexOf(gate));
    expect(fm.indexOf(next)).toBeLessThan(fm.indexOf(gate));
    expect(fm).toContain(gate + '\n// A sign-in is sent here only for someone whose mailbox is open to them.');
    expect(fm.indexOf(away)).toBeGreaterThan(fm.indexOf(gate));
    expect(fm.indexOf(away)).toBeLessThan(fm.indexOf('copiesSwitchState()'));
    expect(fm.indexOf(away)).toBeLessThan(fm.indexOf("if (access.allowed && Astro.request.method === 'POST') {"));
  });

  it('asked at sign-in: answered by the rule the sign-in asks by, and every way on leads where it was going', () => {
    expect(fm).toContain("import { ASK_DEFAULT_NEXT, askPageAfter, needsAddressAsk } from '@/lib/mail-address-ask-rule';");
    expect(fm).toContain('const answered = ready && !!dest && !needsAddressAsk({');
    expect(fm).toContain('const showGoOn = asking && answered;');
    expect(fm).toContain('const cannotGive = asking && !answered && (!ready || switchOn !== true);');
    expect(fm).toContain('const showGoOnForNow = cannotGive || (asking && !answered && !!problem);');
    // Saying "none" is offered only with no address on record, and while people are asked.
    expect(fm).toContain('const offerNone = ready && !confirmed && !noneSaidOn && !(pending && !codeExpired) && (asking || askOn === true);');
    const links = [...page.matchAll(/<a class="cp-go[^"]*" href=\{(\w+)\}>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([['askNext', 'Go on for now'], ['askNext', 'Go on']]);
    // The way back to the mailbox is not offered to someone who came here from a sign-in.
    expect(page).toMatch(/\{!asking && \(\s*<a class="cp-back" href=\{MAILBOX_PAGE\}>/);
    // The asking switch is read behind the gate, as the copies switch is.
    expect(fm.indexOf('askSwitchState()')).toBeGreaterThan(fm.indexOf('if (access.allowed) {'));
  });

  it('the form offers the address the person signed in with, and says "none" was said once, not twice', () => {
    // With nothing typed and nothing on record, the sign-in address when it can take copies (a personal one).
    expect(fm).toContain("  || (!cardState && !pending ? suggestedCopyAddress((user as any).email) : '');\n");
    expect(page).toContain('required value={startValue} />');
    // The note that "none" was said is not shown beside the sentence that has just said it.
    expect(fm).toContain('const noneNote = !asking && ready && noneSaidOn && !doneText\n');
  });

  it('the code box accepts a pasted code with spaces in it, and the address box is bounded', () => {
    expect(page).toContain('name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required');
    expect(page).not.toMatch(/name="code"[^>]*pattern=/);
    expect(page).toContain('name="address" type="email" inputmode="email" autocomplete="email" maxlength="254" required');
  });

  it('notices: read behind the gate, after a change is handled, only for this person, and once copies are readable', () => {
    expect(fm).toMatch(/if \(access\.allowed\) \{\s*mine = await readMyCopies\(user\.id\);[^\n]*\n[^\n]*readCopySettings\(\)[^\n]*\n[^\n]*\n\s*if \(mine\.readiness === 'ready'\) \{\s*try \{ noticesOn = await noticesSwitchState\(\); \} catch \(e: any\) \{ logFail\('notices switch', e\); noticesOn = null; \}\s*myNotices = await readMyNotices\(user\.id\);\s*\}\s*\}/);
    expect(fm.indexOf('noticesSwitchState()')).toBeGreaterThan(fm.indexOf('if (doneAt) return Astro.redirect(doneAt, 303);'));
    expect(fm.match(/readMyNotices\(/g)).toHaveLength(1);
    // Notices have no form of their own here: they follow copies, so the list of changes is the one above.
    expect(page).not.toMatch(/value="notices?-/);
  });

  it('notices are said to go only with both switches on and their record there, and said before the sentences that use it', () => {
    expect(fm).toContain("const noticesReady = !!myNotices && myNotices.readiness === 'ready';");
    expect(fm).toContain('const noticesGo = noticesOn === true && switchOn === true && noticesReady;');
    // doneSentence() reads noticesGo, and is first called for doneText: `const` is not hoisted.
    expect(fm.indexOf('const noticesGo =')).toBeLessThan(fm.indexOf('const doneText ='));
    expect(page).toContain('{noticesGo && (\n              <li>\n                Your EduRankAI notices as well');
    // A read that failed is said, not left looking like none sent.
    expect(fm).toContain("const noticesUnread = noticesOn === true && switchOn === true && !!myNotices && myNotices.readiness === 'unknown';");
    expect(page).toContain('{ready && noticesUnread && (');
  });

  it('the person\'s own list of notices says whether each went whole, and links to the notices themselves', () => {
    const mapping = fm.slice(fm.indexOf('const recentNotices = '), fm.indexOf('const noticesUnread'));
    expect(mapping).toContain("form: l.status === 'skipped' || !l.kind ? '' : noticeFormWording(l.kind),");
    expect(mapping).not.toMatch(/\.title\b|\.body\b|\.type\b/);
    expect(page).toContain('<h2 class="cp-h2">Your last notices</h2>');
    expect(page).toContain('themselves are in <a href={NOTIFICATIONS_PAGE}>your notifications</a>.');
  });
});

describe('the owner\'s page, /admin/mail/copies', () => {
  const page = read('src/pages/admin/mail/copies.astro');
  const fm = frontmatter(page);

  it('opens for settings.edit alone, checked before anything is read or written', () => {
    const gate = fm.indexOf("if (!can(user, 'settings.edit')) return Astro.redirect('/admin/mail');");
    expect(gate).toBeGreaterThan(0);
    for (const call of ['saveCopySettings(', 'auditCopiesView(', 'copiesSwitchState()', 'askSwitchState()', 'transportStatus()', 'readCopyOverview()', 'readCopyLog(']) {
      expect(fm.indexOf(call), call).toBeGreaterThan(gate);
    }
  });

  it('writes the view to the audit log first, and reads nothing when it cannot', () => {
    const audit = fm.indexOf('const audit = await auditCopiesView(');
    const guarded = fm.indexOf('if (audit.ok) {', audit);
    expect(audit).toBeGreaterThan(0);
    expect(guarded).toBeGreaterThan(audit);
    const block = fm.slice(guarded, fm.indexOf('\n}', guarded));
    for (const call of ['copiesSwitchState()', 'askSwitchState()', 'transportStatus()', 'readCopyOverview()', 'readCopyLog(before)']) {
      expect(block, call).toContain(call);
      expect(fm.indexOf(call), call).toBeGreaterThan(guarded);
    }
    expect(page).toContain('{!audit.ok && (');
    expect(page).toContain('{audit.ok && (');
  });

  it('says why nobody is asked while the column for "none" is missing, and counts "none" only when it was read', () => {
    expect(fm).toContain("        : overview.askReadiness === 'not-set-up'\n          ? 'On, but nobody is asked yet: press Create module tables on Platform setup once more.");
    expect(page).toContain('{people.none != null && <div class="tile">');
  });

  it('shows no subject, no body and no whole address', () => {
    expect(page).not.toMatch(/\.subject\b|\.body(Text|Html)?\b|pendingAddress|\.email\b/);
    expect(page).toContain('<td class="mono">{p.address}</td>');
  });

  it('reads notices behind the same gate and audit, and only once the tables for copies are there', () => {
    const gate = fm.indexOf("if (!can(user, 'settings.edit')) return Astro.redirect('/admin/mail');");
    const guarded = fm.indexOf('if (audit.ok) {');
    for (const call of ['noticesSwitchState()', 'readNoticeOverview()', 'readNoticeLog(noticeBefore)']) {
      expect(fm.indexOf(call), call).toBeGreaterThan(gate);
      expect(fm.indexOf(call), call).toBeGreaterThan(guarded);
    }
    const block = fm.slice(guarded, fm.indexOf('\n}', guarded));
    expect(block).toContain('try { noticesOn = await noticesSwitchState(); }');
    expect(block).toMatch(/if \(overview\.readiness === 'ready'\) \{\s*noticeOverview = await readNoticeOverview\(\);\s*noticeLog = await readNoticeLog\(noticeBefore\);\s*\}/);
    expect(fm).toContain("const noticeBefore = String(Astro.url.searchParams.get('nbefore') || '').slice(0, 80) || null;");
    // Paging either record is a look at older lines, and is audited as one.
    expect(fm).toContain("const audit = await auditCopiesView(String(user.id || ''), !!before || !!noticeBefore);");
  });

  it('the record of notices says who, when and what became of it: never the kind, the form, or what one said', () => {
    expect(page).not.toMatch(/noticeFormWording|\.title\b|\.type\b|\.form\b/);
    const mapping = fm.slice(fm.indexOf('const noticeLogLines = '), fm.indexOf('const olderNoticesHref'));
    expect(mapping.length).toBeGreaterThan(100);
    expect(mapping).not.toMatch(/\.kind\b/);
    expect(page).toContain('<tr><th>When</th><th>Person</th><th>What became of it</th><th>Tries</th><th>Mail server said</th></tr>');
  });

  it('each record pages on its own, keeping the other where it is, and lands on its own table', () => {
    expect(fm).toContain("const olderHref = log && log.older ? pageHref(log.older, noticeBefore, 'every-copy') : null;");
    expect(fm).toContain("const newestHref = before ? pageHref(null, noticeBefore, 'every-copy') : null;");
    expect(fm).toContain("const olderNoticesHref = noticeLog && noticeLog.older ? pageHref(before, noticeLog.older, 'every-notice') : null;");
    expect(fm).toContain("const newestNoticesHref = noticeBefore ? pageHref(before, null, 'every-notice') : null;");
    expect(page).toContain('<h2 id="every-copy">Every copy</h2>');
    expect(page).toContain('<h2 id="every-notice">Every notice</h2>');
  });

  it('says why no notice is sent while the record of notices is missing, and what notices may use of the daily number', () => {
    expect(fm).toContain("? 'On, but no notice is sent yet: press Create module tables on Platform setup once more.");
    expect(page).toContain('(the mail-personal-notices row creates it)');
    expect(fm).toContain('const noticeShare = noticeDailyCap(settings ? settings.dailyCap : DEFAULT_DAILY_CAP);');
    expect(fm).toContain('const noticesWork = noticesOn === true && sendingReady && noticesReadiness === \'ready\';');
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

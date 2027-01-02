// src/lib/mail-notices-rule.test.ts — which EduRankAI notices reach a personal address, in which form, and what
// the message says. Pure: no database, no mail. Every address and name is invented.
import { describe, it, expect } from 'vitest';
import {
  MAIL_NOTICE_PATHS, MAIL_NOTICE_TYPES, NEVER_SENT_TYPES, NOT_A_NOTICE_TYPES, NOTICE_FROM_NAME, NOTICE_ID_PREFIX,
  NOTICE_ONLY_PATHS, NOTICE_ONLY_TYPE_PREFIXES, NOTICE_ONLY_TYPES, NOTICE_PER_PERSON_DAILY_CAP, NOTICES_SWITCH,
  NOTIFICATIONS_PAGE, WHOLE_PATHS, WHOLE_TYPES,
  buildNotice, classifyNotice, decideNotice, isUrgentNotice, noticeDailyCap, noticeFormWording, noticeLines,
  noticeMessageId, noticePath, noticeSkipWording, noticeStatusWording, noticeTarget, noticeType, pathUnder,
  type NoticeInput, type NoticeSkipReason,
} from './mail-notices-rule';
import { COPY_ID_PREFIX, PER_PERSON_DAILY_CAP, RULE_TEXT, isCopyMessageId } from './mail-copies-rule';

const input = (p: Partial<NoticeInput> = {}): NoticeInput => ({
  noticeId: 'n-1',
  domain: 'edurankai.in',
  mailbox: 'asha.example@edurankai.in',
  title: 'New application for Data Analyst',
  body: 'Asha Example applied.\nReview it on the board.',
  type: 'new_application',
  actionLink: 'https://www.edurankai.in/admin/applications/7',
  notificationsLink: 'https://www.edurankai.in/portal/notifications',
  settingsLink: 'https://www.edurankai.in/portal/employee/mail/copies',
  postedAt: '2027-01-02T04:05:00Z',
  why: null,
  ...p,
});

describe('the lists', () => {
  it('are frozen, lower case, and never name one kind or page twice or on two lists', () => {
    const typeLists = [MAIL_NOTICE_TYPES, NOT_A_NOTICE_TYPES, NOTICE_ONLY_TYPES, WHOLE_TYPES];
    const pathLists = [MAIL_NOTICE_PATHS, NOTICE_ONLY_PATHS, WHOLE_PATHS];
    for (const l of [...typeLists, ...pathLists, NOTICE_ONLY_TYPE_PREFIXES, NEVER_SENT_TYPES]) {
      expect(Object.isFrozen(l)).toBe(true);
      for (const x of l) expect(x, x).toBe(x.toLowerCase().trim());
    }
    const allTypes = typeLists.flat();
    expect(new Set(allTypes).size).toBe(allTypes.length);
    const allPaths = pathLists.flat();
    expect(new Set(allPaths).size).toBe(allPaths.length);
    expect([...NEVER_SENT_TYPES].sort()).toEqual([...MAIL_NOTICE_TYPES, ...NOT_A_NOTICE_TYPES].sort());
  });

  it('no kind sent whole starts as a family kept in EduRankAI does, and no page sent whole sits under one kept there', () => {
    for (const t of WHOLE_TYPES) for (const p of NOTICE_ONLY_TYPE_PREFIXES) expect(t.startsWith(p), t).toBe(false);
    for (const w of WHOLE_PATHS) {
      for (const n of NOTICE_ONLY_PATHS) {
        expect(pathUnder(w, n), w + ' under ' + n).toBe(false);
        expect(pathUnder(n, w), n + ' under ' + w).toBe(false);
      }
    }
  });

  it('every page is a plain path here, as the comparison reads it', () => {
    for (const p of [...MAIL_NOTICE_PATHS, ...NOTICE_ONLY_PATHS, ...WHOLE_PATHS]) expect(noticePath(p), p).toBe(p);
  });

  it('the health, conduct, safety, leave and pay pages and kinds are all kept in EduRankAI', () => {
    for (const p of ['/portal/wellness', '/admin/wellness', '/portal/employee/conduct', '/admin/hr/warnings', '/admin/sos', '/portal/employee/leave', '/portal/employee/payslips', '/admin/finance']) {
      expect(NOTICE_ONLY_PATHS, p).toContain(p);
    }
    for (const t of ['hr_notice', 'sos_alert', 'leave_decision', 'payroll_run', 'message', 'dm']) expect(NOTICE_ONLY_TYPES, t).toContain(t);
    // The money families, each by name, so that dropping one from the list is seen here.
    for (const f of ['partner_payout_', 'fee_waiver_', 'course_fee_waiver_', 'intl_payment_']) expect(NOTICE_ONLY_TYPE_PREFIXES, f).toContain(f);
  });

  it('the caps sit inside the copies\' own, and the switch has its own name', () => {
    expect(NOTICE_PER_PERSON_DAILY_CAP).toBeLessThan(PER_PERSON_DAILY_CAP);
    expect(NOTICES_SWITCH).toBe('mailPersonalNotices');
    expect(NOTIFICATIONS_PAGE).toBe('/portal/notifications');
  });
});

describe('which form a notice goes in', () => {
  it('a notice that announces mail is never sent: by its kind, or by leading to a mailbox', () => {
    expect(classifyNotice('inbound_mail', '/admin/mail')).toBe('mail');
    expect(classifyNotice('inbound_mail', null)).toBe('mail');
    expect(classifyNotice('new_application', '/portal/employee/mail')).toBe('mail');
    expect(classifyNotice('test', '/admin/mail/')).toBe('mail');
    expect(classifyNotice('test', '/Admin/Mail?folder=inbox')).toBe('mail');
    // A page below a mailbox is not the mailbox: it goes by its kind.
    expect(classifyNotice('test', '/admin/mail/copies')).toBe('full');
  });

  it('what is not a notice to one person is never sent', () => {
    for (const t of NOT_A_NOTICE_TYPES) expect(classifyNotice(t, '/portal/chat'), t).toBe('not-a-notice');
    expect(classifyNotice('Chat_Message', null)).toBe('not-a-notice');
  });

  it('routine kinds go whole, by their kind or the page they lead to', () => {
    expect(classifyNotice('new_application', '/admin/applications/7')).toBe('full');
    expect(classifyNotice(' NEW_APPLICATION ', '/admin/applications/7')).toBe('full');
    expect(classifyNotice('test', '')).toBe('full');
    expect(classifyNotice('test', null)).toBe('full');
    expect(classifyNotice('info', '/portal/feed/company')).toBe('full');
    expect(classifyNotice('info', '/portal/feed/company/42?from=bell')).toBe('full');
    expect(classifyNotice('info', '/portal/employee/learning/')).toBe('full');
  });

  it('health, conduct, safety, leave and pay stay in EduRankAI, whatever kind the notice was given', () => {
    expect(classifyNotice('message', '/portal/wellness/consult/3')).toBe('notice');
    expect(classifyNotice('new_application', '/portal/wellness')).toBe('notice');
    expect(classifyNotice('test', '/admin/hr/warnings/9')).toBe('notice');
    expect(classifyNotice('hr_notice', '/admin/applications/7')).toBe('notice');
    expect(classifyNotice('sos_alert', '/admin/sos')).toBe('notice');
    expect(classifyNotice('leave_decision', null)).toBe('notice');
    expect(classifyNotice('partner_payout_paid', null)).toBe('notice');
    expect(classifyNotice('fee_waiver_approved', '/portal/course-waivers')).toBe('notice');
    expect(classifyNotice('test', '/portal/employee/payslips')).toBe('notice');
  });

  it('a kind kept in EduRankAI stays there even when it leads to a page whose notices go whole', () => {
    // "Whatever else says so": a kind or family kept in EduRankAI wins over a page on the whole list, so a health or
    // pay notice that happens to link to a company post or a course still goes only as word that it is waiting.
    for (const t of NOTICE_ONLY_TYPES) for (const p of WHOLE_PATHS) expect(classifyNotice(t, p), t + ' at ' + p).toBe('notice');
    for (const f of NOTICE_ONLY_TYPE_PREFIXES) for (const p of WHOLE_PATHS) expect(classifyNotice(f + 'paid', p), f + ' at ' + p).toBe('notice');
    for (const t of ['partner_payout_paid', 'fee_waiver_approved', 'course_fee_waiver_granted', 'intl_payment_received']) {
      expect(classifyNotice(t, '/portal/feed/company'), t).toBe('notice');
    }
    expect(decideNotice({ type: 'leave_decision', actionUrl: '/portal/feed/company' }, { mode: 'full' })).toEqual({ send: true, form: 'notice', why: 'kind' });
  });

  it('a kind on no list goes only as word that a notice is waiting, and so does one whose link is not a plain path here', () => {
    expect(classifyNotice('a_kind_added_next_year', '/portal/somewhere')).toBe('notice');
    expect(classifyNotice('', null)).toBe('notice');
    expect(classifyNotice(null, null)).toBe('notice');
    for (const bad of ['https://elsewhere.example/x', '//elsewhere.example/x', '/portal/../admin/sos', '/a/./b', '/a%2fb', '/a\\b', 'javascript:alert(1)', 'portal/feed/company', '/portal/feed/company with space']) {
      expect(classifyNotice('test', bad), bad).toBe('notice');
    }
    // A page that only starts like a whole one is not under it.
    expect(classifyNotice('info', '/portal/feed/companyx')).toBe('notice');
  });

  it('a person who chose notices only gets only the second form; the kind decides before the person', () => {
    expect(decideNotice({ type: 'new_application', actionUrl: '/admin/applications/7' }, { mode: 'full' })).toEqual({ send: true, form: 'full', why: null });
    expect(decideNotice({ type: 'new_application', actionUrl: '/admin/applications/7' }, { mode: 'notice' })).toEqual({ send: true, form: 'notice', why: 'person' });
    expect(decideNotice({ type: 'hr_notice', actionUrl: null }, { mode: 'full' })).toEqual({ send: true, form: 'notice', why: 'kind' });
    expect(decideNotice({ type: 'hr_notice', actionUrl: null }, { mode: 'notice' })).toEqual({ send: true, form: 'notice', why: 'kind' });
    expect(decideNotice({ type: 'inbound_mail', actionUrl: '/admin/mail' }, { mode: 'full' })).toEqual({ send: false, reason: 'mail-notice' });
    expect(decideNotice({ type: 'chat_message', actionUrl: null }, { mode: 'full' })).toEqual({ send: false, reason: 'not-a-notice' });
  });
});

describe('the parts of a notice', () => {
  it('its kind and its page, as they are compared', () => {
    expect(noticeType('  Offer_Signed\n')).toBe('offer_signed');
    expect(noticeType('x'.repeat(200))).toHaveLength(80);
    expect(noticePath('/Admin/Applications/7/?tab=notes#top')).toBe('/admin/applications/7');
    expect(noticePath('/')).toBe('/');
    expect(noticePath('')).toBeNull();
    expect(noticePath('/' + 'a'.repeat(600))).toBeNull();
  });

  it('a whole notice links to its own page, query and all, when that is a plain path here; anything else to the notifications page', () => {
    expect(noticeTarget('/admin/applications/7?tab=notes')).toBe('/admin/applications/7?tab=notes');
    for (const bad of [null, '', 'https://elsewhere.example', '//elsewhere.example', '/a/../b', '/x?q="><b>', "/x?q='", '/x y']) {
      expect(noticeTarget(bad), String(bad)).toBe(NOTIFICATIONS_PAGE);
    }
  });

  it('notices may use at most half the owner\'s daily number', () => {
    expect(noticeDailyCap(200)).toBe(100);
    expect(noticeDailyCap(201)).toBe(100);
    expect(noticeDailyCap(1)).toBe(0);
    expect(noticeDailyCap(0)).toBe(0);
    expect(noticeDailyCap(-10)).toBe(0);
    expect(noticeDailyCap(Number.NaN)).toBe(0);
  });

  it('only a kind the catalogue marks critical is called urgent', () => {
    expect(isUrgentNotice('sos_alert')).toBe(true);
    expect(isUrgentNotice('SOS_ALERT')).toBe(true);
    expect(isUrgentNotice('test')).toBe(false);
    expect(isUrgentNotice(null)).toBe(false);
  });

  it('its message id starts as a copy\'s does, so a notice that comes back in is never copied out again', () => {
    const id = noticeMessageId('abc', 'edurankai.in');
    expect(id).toBe('<' + COPY_ID_PREFIX + 'notice.abc@edurankai.in>');
    expect(NOTICE_ID_PREFIX.startsWith(COPY_ID_PREFIX)).toBe(true);
    expect(isCopyMessageId(id)).toBe(true);
  });

  it('its text is at most forty single-spaced lines of printable characters', () => {
    expect(noticeLines('a\r\n\r\n  b \t c\u0007')).toEqual(['a', 'b c']);
    expect(noticeLines(Array.from({ length: 60 }, (_, i) => 'line ' + i).join('\n'))).toHaveLength(40);
    expect(noticeLines(null)).toEqual([]);
  });
});

describe('the message', () => {
  it('a whole notice: its title as the subject, its text, a link to it, when it arrived, and how to stop it', () => {
    const m = buildNotice('full', input());
    expect(m.subject).toBe('New application for Data Analyst');
    expect(m.fromName).toBe(NOTICE_FROM_NAME);
    expect(m.replyTo).toBe('asha.example@edurankai.in');
    expect(m.messageId).toBe('<personal-copy.notice.n-1@edurankai.in>');
    expect(m.headers).toEqual({ 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All', 'X-EduRankAI-Notice': 'full' });
    expect(m.text.split('\n')).toEqual([
      'New application for Data Analyst',
      '',
      'Asha Example applied.',
      'Review it on the board.',
      '',
      'Open it in EduRankAI: https://www.edurankai.in/admin/applications/7',
      'It reached your EduRankAI account (asha.example@edurankai.in) at 2 Jan 2027, 09:35 IST.',
      RULE_TEXT,
      'A copy of a notice in EduRankAI, sent to the personal address you confirmed. To change what is sent here, or to stop it: https://www.edurankai.in/portal/employee/mail/copies',
    ]);
    expect(m.html).toContain('<strong>New application for Data Analyst</strong>');
    expect(m.html).toContain('href="https://www.edurankai.in/admin/applications/7"');
    expect(m.html).toContain('href="https://www.edurankai.in/portal/employee/mail/copies"');
  });

  it('a whole notice escapes what it carries, keeps its subject to one line, and has a subject when it has no title', () => {
    const m = buildNotice('full', input({ title: 'Offer <b>signed</b>\r\nBcc: someone@example.com', body: '<script>alert(1)</script>' }));
    expect(m.subject).toBe('Offer <b>signed</b> Bcc: someone@example.com');
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<b>signed');
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(buildNotice('full', input({ title: '   ' })).subject).toBe('A notice in EduRankAI');
    expect(buildNotice('full', input({ title: 'x'.repeat(500) })).subject.length).toBeLessThanOrEqual(200);
  });

  it('a notice kept in EduRankAI says only that one is waiting, when, and where to sign in: nothing of its kind, title, text or page', () => {
    const secret = input({
      title: 'Your counselling session is confirmed',
      body: 'Dr Example will see you on Friday about your sleep.',
      type: 'message',
      actionLink: 'https://www.edurankai.in/portal/wellness/consult/31',
      why: 'kind',
    });
    const m = buildNotice('notice', secret);
    expect(m.subject).toBe('A notice is waiting for you in EduRankAI');
    for (const part of [m.subject, m.text, m.html, JSON.stringify(m.headers)]) {
      for (const leak of ['counselling', 'session', 'Dr Example', 'Friday', 'sleep', 'wellness', 'consult', '/31', 'message']) {
        expect(part, leak).not.toContain(leak);
      }
    }
    expect(m.text.split('\n')).toEqual([
      'A notice is waiting for you in EduRankAI. It reached your EduRankAI account (asha.example@edurankai.in) at 2 Jan 2027, 09:35 IST.',
      'Sign in to read it: https://www.edurankai.in/portal/notifications',
      '',
      'Notices of this kind stay in EduRankAI: nothing about it is sent here, not what it is about and not what it says. To change what is sent here, or to stop it: https://www.edurankai.in/portal/employee/mail/copies',
    ]);
    expect(m.html).toContain('href="https://www.edurankai.in/portal/notifications"');
    expect(m.headers['X-EduRankAI-Notice']).toBe('notice');
    expect(m.messageId).toBe('<personal-copy.notice.n-1@edurankai.in>');
  });

  it('an urgent one says it is urgent and nothing more; one the person chose says they chose it', () => {
    const urgent = buildNotice('notice', input({ type: 'sos_alert', title: 'SOS from Asha Example', body: 'Location: Building 4', why: 'kind' }));
    expect(urgent.subject).toBe('An urgent notice is waiting for you in EduRankAI');
    for (const part of [urgent.subject, urgent.text, urgent.html]) {
      expect(part).not.toContain('SOS');
      expect(part).not.toContain('Building');
    }
    const chosen = buildNotice('notice', input({ why: 'person' }));
    expect(chosen.text).toContain('You chose to be told here only that something is waiting.');
    expect(chosen.text).not.toContain('New application');
  });

  it('a person with no EduRankAI address on record is told when it arrived without one', () => {
    const m = buildNotice('notice', input({ mailbox: '' }));
    expect(m.replyTo).toBeNull();
    expect(m.text).toContain('It reached your EduRankAI account at 2 Jan 2027, 09:35 IST.');
  });

  it('is plain text of printable characters, without an emoji or an arrow', () => {
    for (const form of ['full', 'notice'] as const) {
      const m = buildNotice(form, input({ why: form === 'notice' ? 'kind' : null }));
      expect(m.text).toMatch(/^[\x0a\x20-\x7e]*$/);
      expect(m.subject).toMatch(/^[\x20-\x7e]*$/);
    }
  });
});

describe('the wording', () => {
  it('every reason a notice was not sent has its own sentence', () => {
    const reasons: NoticeSkipReason[] = ['mail-notice', 'not-a-notice', 'switched-off', 'turned-off', 'mailbox-closed', 'mailbox-suspended', 'gone'];
    const said = reasons.map(noticeSkipWording);
    expect(new Set(said).size).toBe(reasons.length);
    for (const s of said) expect(s.startsWith('Not sent: '), s).toBe(true);
    expect(noticeSkipWording('something-else')).toBe('Not sent');
  });

  it('each state reads as what it is', () => {
    expect(noticeStatusWording('sent', null)).toEqual({ label: 'Sent', tone: 'ok' });
    expect(noticeStatusWording('retry', null).tone).toBe('warn');
    expect(noticeStatusWording('failed', null)).toEqual({ label: 'Not sent', tone: 'bad' });
    expect(noticeStatusWording('skipped', 'gone')).toEqual({ label: 'Not sent: the notice was deleted first', tone: 'muted' });
    expect(noticeStatusWording('', null).label).toBe('No state recorded');
    expect(noticeFormWording('full')).toBe('Whole notice');
    expect(noticeFormWording('notice')).toBe('Notice only');
    expect(noticeFormWording(null)).toBe('Not decided');
  });
});

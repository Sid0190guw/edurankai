// src/lib/mail-copies-rule.test.ts — the rules of copies of EduRankAI mail in a personal mailbox: which addresses
// may receive them, the code that proves an address, which messages are copied and in what form, what a copy
// says, and how a failed one is tried again. Pure: no database, no network.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  ACCOUNT_DAILY_LIMIT, CODE_GAP_SECONDS, CODES_PER_DAY, COPY_MAX_ATTEMPTS, COPY_RETRY_MINUTES, DEFAULT_DAILY_CAP,
  MAX_DAILY_CAP, PER_PERSON_DAILY_CAP, RUN_MAX_COPIES,
  addressProblem, afterFailure, buildCopy, cleanCode, codeHash, codeMatches, codeMessage, codeRequestProblem,
  copyMessageId, copyStatusWording, decideCopy, destinationState, domainOf, fromLineName, isCompanyAddress, isCopyMessageId,
  isMessageId, isPlainAddress, istDay, istStamp, keptError, kindWording, maskAddress, newCode, newSalt,
  normalizeAddress, parseDailyCap, printable, recordedKind, serverSaid, skipWording, withoutAddresses,
  type CopyCandidate, type CopyContext, type CopyInput,
} from './mail-copies-rule';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const read = (p: string): string => readFileSync(resolve(repoRoot, p), 'utf8');

const CTX = { companyDomain: 'edurankai.in', confidential: ['counsel@edurankai.in', 'care@example.org'] };

describe('which addresses may receive copies', () => {
  it('a personal address is fine', () => {
    expect(addressProblem('  Someone.Name+tag@Example.COM ', CTX)).toBeNull();
    expect(normalizeAddress('  Someone.Name+tag@Example.COM ')).toBe('someone.name+tag@example.com');
  });

  it('an empty value, or one that is not an address, is refused with a sentence', () => {
    expect(addressProblem('', CTX)).toMatch(/^Type the personal email address/);
    for (const bad of ['plain', 'a@b', 'a@@b.com', 'a@b@c.com', '@b.com', 'a@.com', 'a@b..com', 'a..b@c.com', 'a@b.123', 'a b@c.com', '.a@b.com', 'a.@b.com']) {
      expect(isPlainAddress(bad), bad).toBe(false);
      expect(addressProblem(bad, CTX), bad).toMatch(/does not look like an email address/);
    }
    expect(isPlainAddress('x'.repeat(65) + '@b.com')).toBe(false);
    expect(isPlainAddress('a@' + 'b'.repeat(250) + '.com')).toBe(false);
  });

  it('an EduRankAI address, or one below the company domain, is refused: copies go outside', () => {
    expect(addressProblem('someone@edurankai.in', CTX)).toMatch(/That is an EduRankAI address/);
    expect(addressProblem('someone@mail.edurankai.in', CTX)).toMatch(/That is an EduRankAI address/);
    expect(isCompanyAddress('someone@notedurankai.in', 'edurankai.in')).toBe(false);
    expect(isCompanyAddress('someone@edurankai.in', '')).toBe(false);
    expect(domainOf('Someone@Mail.EduRankAI.in')).toBe('mail.edurankai.in');
    expect(domainOf('nobody')).toBe('');
  });

  it('a confidential service address is refused', () => {
    expect(addressProblem('CARE@example.org', CTX)).toMatch(/confidential service/);
  });

  it('control characters never survive into an address', () => {
    expect(normalizeAddress('a@b.com\r\nBcc: x@y.com')).toBe('a@b.combcc: x@y.com');
    expect(isPlainAddress('a@b.com\r\nBcc: x@y.com')).toBe(false);
    expect(printable('a\u0000b\u007fc\td')).toBe('abcd');
  });
});

describe('what the owner may see of an address, and of a mail server answer', () => {
  it('most of the first part is hidden', () => {
    expect(maskAddress('ab@x.com')).toBe('a***@x.com');
    expect(maskAddress('a@x.com')).toBe('a***@x.com');
    expect(maskAddress('Abcdef@X.com')).toBe('ab***@x.com');
    expect(maskAddress('')).toBe('');
    expect(maskAddress('noat')).toBe('***');
  });

  it('a kept answer names nobody, is one line, and is at most 300 characters', () => {
    expect(withoutAddresses('550 5.1.1 <Some.One@example.com>: user unknown')).toBe('550 5.1.1 <[address]>: user unknown');
    const long = keptError('550 ' + 'x'.repeat(400) + '\r\nsecond line a@b.com');
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long).not.toMatch(/[\r\n]/);
    expect(keptError('')).toBe('The mail server gave no reason.');
    expect(keptError(null)).toBe('The mail server gave no reason.');
  });

  it('what the mail server answered is said as a sentence of its own, with no address in it', () => {
    expect(serverSaid('550 5.1.1 <me@example.net>: mailbox unavailable')).toBe('The mail server said: 550 5.1.1 <[address]>: mailbox unavailable.');
    expect(serverSaid('554 Message rejected.')).toBe('The mail server said: 554 Message rejected.');
    expect(serverSaid('452 Try again later!')).toBe('The mail server said: 452 Try again later!');
    expect(serverSaid('  ')).toBe('The mail server gave no reason.');
    expect(serverSaid(null)).toBe('The mail server gave no reason.');
    const two = serverSaid('421 busy\r\nBcc: someone@example.net');
    expect(two).not.toMatch(/[\r\n]/);
    expect(two).not.toContain('someone@example.net');
  });
});

describe('the code that proves an address', () => {
  it('is six digits from the random source, and salts are distinct', () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(newSalt()).toMatch(/^[0-9a-f]{32}$/);
    expect(newSalt()).not.toBe(newSalt());
  });

  it('is stored bound to the person and the address, so one code cannot confirm another', () => {
    const h = codeHash('123456', 'salt', 'user-1', 'A@B.com');
    expect(h).toBe(codeHash('123456', 'salt', 'user-1', 'a@b.com'));
    expect(h).not.toBe(codeHash('123456', 'salt', 'user-2', 'a@b.com'));
    expect(h).not.toBe(codeHash('123456', 'salt', 'user-1', 'c@b.com'));
    expect(h).not.toBe(codeHash('123457', 'salt', 'user-1', 'a@b.com'));
    expect(h).not.toBe(codeHash('123456', 'pepper', 'user-1', 'a@b.com'));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a typed code matches only the one sent, with spaces or a dash allowed', () => {
    const h = codeHash('042917', 's', 'u', 'a@b.com');
    expect(codeMatches('042917', h, 's', 'u', 'a@b.com')).toBe(true);
    expect(codeMatches(' 042 917 ', h, 's', 'u', 'a@b.com')).toBe(true);
    expect(codeMatches('042-917', h, 's', 'u', 'a@b.com')).toBe(true);
    expect(codeMatches('042918', h, 's', 'u', 'a@b.com')).toBe(false);
    expect(codeMatches('042917', h, 's', 'v', 'a@b.com')).toBe(false);
    expect(codeMatches('042917', h, 's', 'u', 'x@b.com')).toBe(false);
    expect(codeMatches('042917', '', 's', 'u', 'a@b.com')).toBe(false);
    expect(codeMatches('042917', h, '', 'u', 'a@b.com')).toBe(false);
    expect(codeMatches('042917', 'zz', 's', 'u', 'a@b.com')).toBe(false);
  });

  it('what was typed is a code only when it is exactly six digits', () => {
    expect(cleanCode('123456')).toBe('123456');
    expect(cleanCode(' 123 456 ')).toBe('123456');
    expect(cleanCode('12345')).toBe('');
    expect(cleanCode('1234567')).toBe('');
    expect(cleanCode('12345a')).toBe('');
    expect(cleanCode(null)).toBe('');
  });

  it('one code a minute, and at most five in one India day', () => {
    const now = new Date('2027-01-01T10:00:00Z');
    const today = istDay(now);
    expect(codeRequestProblem({ codeSentAt: null, codesSentOn: null, codesSentCount: 0 }, now)).toBeNull();
    expect(codeRequestProblem({ codeSentAt: new Date(now.getTime() - (CODE_GAP_SECONDS - 1) * 1000), codesSentOn: today, codesSentCount: 1 }, now))
      .toBe('A code was asked for less than a minute ago. Wait a minute before asking for another.');
    expect(codeRequestProblem({ codeSentAt: new Date(now.getTime() - CODE_GAP_SECONDS * 1000), codesSentOn: today, codesSentCount: 1 }, now)).toBeNull();
    expect(codeRequestProblem({ codeSentAt: new Date(now.getTime() - 3600_000), codesSentOn: today, codesSentCount: CODES_PER_DAY }, now))
      .toBe('5 codes have been asked for today, which is the most in one day. Try again tomorrow.');
    expect(codeRequestProblem({ codeSentAt: new Date(now.getTime() - 3600_000), codesSentOn: '2026-12-31', codesSentCount: CODES_PER_DAY }, now)).toBeNull();
  });

  it('the India day turns at midnight India time, not UTC', () => {
    expect(istDay(new Date('2026-12-31T18:29:59Z'))).toBe('2026-12-31');
    expect(istDay(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });

  it('the message carrying a code says what it confirms and what ignoring it does', () => {
    const m = codeMessage('654321', 'Asha.Example@EduRankAI.in');
    expect(m.subject).toBe('Confirm this address for copies of your EduRankAI mail');
    for (const body of [m.text, m.html]) {
      expect(body).toContain('654321');
      expect(body).toContain('asha.example@edurankai.in');
      expect(body).toContain('within 30 minutes');
      expect(body).toContain('If you did not ask for this, ignore this message.');
    }
  });
});

const person = 'user-1';
const CANDIDATE: CopyCandidate = {
  rfcMessageId: '<abc@edurankai.in>', fromEmail: 'writer@example.com', fromUserId: 'user-2', direction: 'internal', touchesConfidential: false,
};
const CONTEXT: CopyContext = { userId: person, personalAddress: 'me@example.net', mode: 'full', outsideMode: 'full' };

describe('which messages are copied, and in what form', () => {
  it('an ordinary message goes as a whole copy', () => {
    expect(decideCopy(CANDIDATE, CONTEXT)).toEqual({ send: true, kind: 'full' });
  });

  it('a copy of ours is never copied again, whatever else is true', () => {
    expect(decideCopy({ ...CANDIDATE, rfcMessageId: '<Personal-Copy.123@edurankai.in>', touchesConfidential: true }, CONTEXT))
      .toEqual({ send: false, reason: 'own-copy' });
    expect(isCopyMessageId(' <personal-copy.x@d> ')).toBe(true);
    expect(isCopyMessageId('<abc@d>')).toBe(false);
    expect(isCopyMessageId(null)).toBe(false);
  });

  it('a mail server\'s own message (a bounce) is never copied', () => {
    expect(decideCopy({ ...CANDIDATE, fromEmail: 'MAILER-DAEMON@example.com' }, CONTEXT)).toEqual({ send: false, reason: 'mail-system' });
    expect(decideCopy({ ...CANDIDATE, fromEmail: 'postmaster@example.com' }, CONTEXT)).toEqual({ send: false, reason: 'mail-system' });
    expect(decideCopy({ ...CANDIDATE, fromEmail: 'postmasters@example.com' }, CONTEXT)).toEqual({ send: true, kind: 'full' });
  });

  it('mail from the personal address itself is never copied back to it', () => {
    expect(decideCopy({ ...CANDIDATE, fromEmail: 'ME@example.net' }, CONTEXT)).toEqual({ send: false, reason: 'own-address' });
  });

  it('the person\'s own message is never copied, even to counselling', () => {
    expect(decideCopy({ ...CANDIDATE, fromUserId: person, touchesConfidential: true }, CONTEXT)).toEqual({ send: false, reason: 'own-message' });
  });

  it('mail to or from counselling goes only as a confidential notice, whatever the person chose', () => {
    expect(decideCopy({ ...CANDIDATE, touchesConfidential: true }, CONTEXT)).toEqual({ send: true, kind: 'confidential' });
    expect(decideCopy({ ...CANDIDATE, touchesConfidential: true }, { ...CONTEXT, mode: 'notice' })).toEqual({ send: true, kind: 'confidential' });
  });

  it('a person who chose notices gets notices', () => {
    expect(decideCopy(CANDIDATE, { ...CONTEXT, mode: 'notice' })).toEqual({ send: true, kind: 'notice' });
  });

  it('the owner may have mail from outside go as a notice; mail between colleagues is unaffected', () => {
    expect(decideCopy({ ...CANDIDATE, direction: 'inbound' }, { ...CONTEXT, outsideMode: 'notice' })).toEqual({ send: true, kind: 'notice' });
    expect(decideCopy({ ...CANDIDATE, direction: 'internal' }, { ...CONTEXT, outsideMode: 'notice' })).toEqual({ send: true, kind: 'full' });
    expect(decideCopy({ ...CANDIDATE, direction: 'inbound' }, CONTEXT)).toEqual({ send: true, kind: 'full' });
  });

  it('a confidential notice is recorded as a notice, so no list can tell them apart', () => {
    expect(recordedKind('confidential')).toBe('notice');
    expect(recordedKind('notice')).toBe('notice');
    expect(recordedKind('full')).toBe('full');
  });
});

describe('the message id a copy is sent with', () => {
  it('a whole copy keeps the message\'s own id, so a copy forwarded back is a message the person already has', () => {
    expect(copyMessageId('full', ' <abc@edurankai.in> ', 'c1', 'edurankai.in')).toBe('<abc@edurankai.in>');
  });
  it('anything else carries an id of ours naming the copy, the same on every try', () => {
    expect(copyMessageId('notice', '<abc@edurankai.in>', 'c1', 'edurankai.in')).toBe('<personal-copy.c1@edurankai.in>');
    expect(copyMessageId('confidential', '<abc@edurankai.in>', 'c1', 'edurankai.in')).toBe('<personal-copy.c1@edurankai.in>');
    expect(copyMessageId('full', 'not an id', 'c1', 'edurankai.in')).toBe('<personal-copy.c1@edurankai.in>');
    expect(copyMessageId('full', null, 'c1', '')).toBe('<personal-copy.c1@edurankai.in>');
    expect(isCopyMessageId(copyMessageId('notice', null, 'c1', 'edurankai.in'))).toBe(true);
  });
  it('knows a message id when it sees one', () => {
    expect(isMessageId('<a@b>')).toBe(true);
    expect(isMessageId('<a b@c>')).toBe(false);
    expect(isMessageId('a@b')).toBe(false);
    expect(isMessageId('<' + 'a'.repeat(260) + '@b>')).toBe(false);
  });
});

const INPUT: CopyInput = {
  copyId: 'c1',
  domain: 'edurankai.in',
  mailbox: 'Me@EduRankAI.in',
  threadLink: 'https://www.edurankai.in/portal/employee/mail?folder=inbox&thread=t1',
  mailboxLink: 'https://www.edurankai.in/portal/employee/mail',
  settingsLink: 'https://www.edurankai.in/portal/employee/mail/copies',
  subject: 'Quarterly plan',
  fromName: 'Asha Example',
  fromEmail: 'Asha@Example.com',
  bodyText: 'The plan is attached.\nSee you Monday.',
  bodyHtml: '<p>The plan is <b>attached</b>.</p><script>alert(1)</script><img src="https://t.example/p.gif" onerror="x()">',
  rfcMessageId: '<m1@edurankai.in>',
  inReplyTo: '<m0@edurankai.in>',
  hasAttachments: true,
  noticeWhy: 'person',
};

describe('what a copy says', () => {
  it('every copy is marked automatic, so out-of-office replies leave it alone', () => {
    for (const kind of ['full', 'notice', 'confidential'] as const) {
      const m = buildCopy(kind, INPUT);
      expect(m.headers['Auto-Submitted']).toBe('auto-generated');
      expect(m.headers['X-Auto-Response-Suppress']).toBe('All');
    }
  });

  it('a whole copy is the message as written, below a note with the way back into EduRankAI', () => {
    const m = buildCopy('full', INPUT);
    expect(m.subject).toBe('Quarterly plan');
    expect(m.messageId).toBe('<m1@edurankai.in>');
    expect(m.inReplyTo).toBe('<m0@edurankai.in>');
    expect(m.headers['References']).toBe('<m0@edurankai.in>');
    expect(m.headers['X-EduRankAI-Copy']).toBe('full');
    expect(m.replyTo).toBe('asha@example.com');
    expect(m.fromName).toBe('Asha Example');
    expect(m.fromIsWriter).toBe(true);
    expect(m.text).toContain('A copy of a message in your EduRankAI mailbox (me@edurankai.in).');
    expect(m.text).toContain('Open it in EduRankAI: ' + INPUT.threadLink);
    expect(m.text).toContain('A reply from this mailbox goes to asha@example.com from this mailbox\'s own address, unless you have set it up to send as me@edurankai.in.');
    expect(m.text).toContain('It has attachments. Open it in EduRankAI to see them.');
    expect(m.text).toContain('To change what is sent here, or to stop it: ' + INPUT.settingsLink);
    expect(m.text).toContain('From: Asha Example <asha@example.com>');
    expect(m.text).toContain('The plan is attached.\nSee you Monday.');
    expect(m.html).toContain('attached');
    expect(m.html).not.toMatch(/<script/i);
    expect(m.html).not.toMatch(/onerror/i);
    expect(m.html).toContain('href="' + INPUT.threadLink.replace(/&/g, '&amp;') + '"');
  });

  it('a whole copy of a message with no text body falls back to its HTML, and with no HTML shows the text escaped', () => {
    const fromHtml = buildCopy('full', { ...INPUT, bodyText: '', bodyHtml: '<p>Only <b>html</b></p>' });
    expect(fromHtml.text).toMatch(/Only\s+html/);
    const fromText = buildCopy('full', { ...INPUT, bodyHtml: null, bodyText: '<b>not markup</b>' });
    expect(fromText.html).toContain('&lt;b&gt;not markup&lt;/b&gt;');
    expect(fromText.html).not.toContain('<b>not markup</b>');
  });

  it('a whole copy with no subject, no writer address and no reply says so plainly', () => {
    const m = buildCopy('full', { ...INPUT, subject: '  ', fromEmail: 'not-an-address', fromName: '', inReplyTo: 'junk', hasAttachments: false });
    expect(m.subject).toBe('(no subject)');
    expect(m.replyTo).toBeNull();
    expect(m.inReplyTo).toBeNull();
    expect(m.headers['References']).toBeUndefined();
    expect(m.text).toContain('Reply in EduRankAI to answer from me@edurankai.in.');
    expect(m.text).not.toContain('attachments');
  });

  it('the From line names the writer even when the message carries no name, and never carries an address', () => {
    expect(buildCopy('full', { ...INPUT, fromName: '', fromEmail: 'Ravi.Example@edurankai.in' }).fromName).toBe('ravi.example');
    expect(buildCopy('notice', { ...INPUT, fromName: 'client@example.com', fromEmail: 'client@example.com' }).fromName).toBe('client');
    expect(buildCopy('full', { ...INPUT, fromName: null, fromEmail: null }).fromName).toBe('');
    expect(fromLineName('  Asha   Example ', 'asha@example.com')).toBe('Asha Example');
    expect(fromLineName('"Team" <team@example.com>', 'team@example.com')).not.toContain('@');
    for (const [n, e] of [['', 'a@b.c'], ['x@y.z', ''], [null, null], ['Name', 'n@x.y']]) {
      expect(fromLineName(n, e)).not.toContain('@');
    }
  });

  it('a subject cannot carry a header into the message', () => {
    const m = buildCopy('full', { ...INPUT, subject: 'Hi\r\nBcc: victim@example.com' });
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it('a notice says who wrote and links to the message, and never what it says', () => {
    const m = buildCopy('notice', INPUT);
    expect(m.subject).toBe('New message from Asha Example in your EduRankAI mailbox');
    expect(m.messageId).toBe('<personal-copy.c1@edurankai.in>');
    expect(m.headers['X-EduRankAI-Copy']).toBe('notice');
    expect(m.replyTo).toBe('asha@example.com');
    for (const body of [m.text, m.html]) {
      expect(body).not.toContain('Quarterly plan');
      expect(body).not.toContain('attached');
      expect(body).toContain('You chose to be told about new mail here without what it says.');
    }
    expect(m.text).toContain('Open it in EduRankAI: ' + INPUT.threadLink);
    expect(buildCopy('notice', { ...INPUT, noticeWhy: 'outside' }).text).toContain('Mail from outside EduRankAI is announced here without what it says.');
  });

  it('a confidential notice says nothing about the message at all, and a reply goes only to the person\'s own mailbox', () => {
    const m = buildCopy('confidential', INPUT);
    expect(m.subject).toBe('A message is waiting in your EduRankAI mailbox');
    expect(m.messageId).toBe('<personal-copy.c1@edurankai.in>');
    expect(m.headers['X-EduRankAI-Copy']).toBe('notice');
    expect(m.headers['References']).toBeUndefined();
    expect(m.inReplyTo).toBeNull();
    expect(m.replyTo).toBe('me@edurankai.in');
    expect(m.fromName).toBe('EduRankAI Mail');
    expect(m.fromIsWriter).toBe(false);
    for (const body of [m.subject, m.text, m.html]) {
      for (const secret of ['Quarterly', 'Asha', 'asha@', 'attached', 'thread=t1', 'm1@']) expect(body).not.toContain(secret);
    }
    expect(m.text).toContain(INPUT.mailboxLink);
    expect(m.text).toContain('Nothing about it is sent here: not who it is from and not what it says.');
  });
});

describe('a failed copy is tried again, and then given up on', () => {
  it('after 5, 15, 60 and 240 minutes, and the fifth failure is final', () => {
    expect(COPY_RETRY_MINUTES).toEqual([5, 15, 60, 240]);
    expect(COPY_MAX_ATTEMPTS).toBe(5);
    expect(afterFailure(1)).toEqual({ status: 'retry', delayMinutes: 5 });
    expect(afterFailure(2)).toEqual({ status: 'retry', delayMinutes: 15 });
    expect(afterFailure(3)).toEqual({ status: 'retry', delayMinutes: 60 });
    expect(afterFailure(4)).toEqual({ status: 'retry', delayMinutes: 240 });
    expect(afterFailure(5)).toEqual({ status: 'failed' });
    expect(afterFailure(9)).toEqual({ status: 'failed' });
    expect(afterFailure(0)).toEqual({ status: 'retry', delayMinutes: 5 });
    expect(afterFailure(Number.NaN)).toEqual({ status: 'retry', delayMinutes: 5 });
  });
});

describe('the owner\'s numbers', () => {
  it('the daily number is a whole number from 0 to the most allowed', () => {
    expect(parseDailyCap('200')).toEqual({ ok: true, cap: 200 });
    expect(parseDailyCap(' 0 ')).toEqual({ ok: true, cap: 0 });
    expect(parseDailyCap(String(MAX_DAILY_CAP))).toEqual({ ok: true, cap: MAX_DAILY_CAP });
    expect(parseDailyCap(String(MAX_DAILY_CAP + 1)).ok).toBe(false);
    for (const bad of ['', '-1', '1.5', 'abc', '123456', null]) expect(parseDailyCap(bad).ok, String(bad)).toBe(false);
  });

  it('the defaults stay inside the mail account\'s own daily limit, with room for everything else the site sends', () => {
    expect(ACCOUNT_DAILY_LIMIT).toBe(500);
    expect(DEFAULT_DAILY_CAP).toBeLessThan(ACCOUNT_DAILY_LIMIT);
    expect(PER_PERSON_DAILY_CAP).toBeLessThan(DEFAULT_DAILY_CAP);
    expect(RUN_MAX_COPIES).toBeLessThanOrEqual(PER_PERSON_DAILY_CAP);
  });
});

describe('where a person\'s copies stand, and the words for it', () => {
  const base = { address: 'me@example.net', verifiedAt: '2027-01-01T00:00:00Z', enabled: true, pendingAddress: null, closedAt: null };
  it('on, off, waiting for a code, stopped, or not set up', () => {
    expect(destinationState(null)).toBe('none');
    expect(destinationState({ ...base, address: null, verifiedAt: null, enabled: false })).toBe('none');
    expect(destinationState(base)).toBe('on');
    expect(destinationState({ ...base, enabled: false })).toBe('off');
    expect(destinationState({ ...base, closedAt: '2027-01-02T00:00:00Z' })).toBe('closed');
    expect(destinationState({ ...base, address: null, verifiedAt: null, enabled: false, pendingAddress: 'x@y.com' })).toBe('pending');
    expect(destinationState({ ...base, closedAt: '2027-01-02T00:00:00Z', pendingAddress: 'x@y.com' })).toBe('pending');
    expect(destinationState({ ...base, pendingAddress: 'x@y.com' })).toBe('on');
  });

  it('every status and reason has words', () => {
    expect(copyStatusWording('sent', null)).toEqual({ label: 'Sent', tone: 'ok' });
    expect(copyStatusWording('retry', null).tone).toBe('warn');
    expect(copyStatusWording('failed', null)).toEqual({ label: 'Not sent', tone: 'bad' });
    expect(copyStatusWording('sending', null).label).toBe('Being sent');
    for (const r of ['own-copy', 'mail-system', 'own-address', 'own-message', 'moved', 'turned-off', 'mailbox-closed', 'mailbox-suspended']) {
      expect(skipWording(r), r).toMatch(/^Not copied: /);
      expect(copyStatusWording('skipped', r)).toEqual({ label: skipWording(r), tone: 'muted' });
    }
    expect(skipWording('something-new')).toBe('Not copied');
    expect(copyStatusWording('odd', null).label).toBe('Recorded as odd');
    expect(kindWording('full')).toBe('Copy');
    expect(kindWording('notice')).toBe('Notice');
  });

  it('times are India times', () => {
    expect(istStamp('2027-01-01T04:30:00Z')).toBe('1 Jan 2027, 10:00 IST');
    expect(istStamp('nonsense')).toBe('an unknown time');
    expect(istStamp(null)).toBe('an unknown time');
  });
});

describe('the words people read', () => {
  const FILES = [
    'src/lib/mail-copies-rule.ts',
    'src/lib/mail-copies.ts',
    'src/pages/portal/employee/mail/copies.astro',
    'src/pages/admin/mail/copies.astro',
    'src/pages/api/mail/copies/flush.ts',
  ];
  it('name no mail provider or other company', () => {
    for (const f of FILES) {
      const s = read(f);
      expect(s, f).not.toMatch(/gmail|google|outlook|yahoo|godaddy|secureserver|microsoft|apple/i);
    }
  });
  it('carry no emoji and no arrow characters', () => {
    for (const f of FILES) {
      const s = read(f);
      expect(s, f).not.toMatch(/[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f\u{1f000}-\u{1faff}\u2600-\u27bf]/u);
    }
  });
});

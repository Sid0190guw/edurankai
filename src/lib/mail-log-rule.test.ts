// src/lib/mail-log-rule.test.ts — the mail log's rules (src/lib/mail-log-rule.ts). Pure: nothing is opened.
import { describe, it, expect } from 'vitest';
import {
  MAIL_LOG_VIEWS, MAIL_LOG_PAGE_SIZE, MAIL_LOG_MAX_QUERY, UNROUTED_KEEP_DAYS, UNROUTED_MAX_ADDRESSES, POLL_STALE_HOURS,
  CONFIDENTIAL_NOTE, NOT_HERE_NOTE, UUID_PATTERN,
  statusesFor, hasStatusFilter, isIsoDay, dayAfter, istDayStart, printable, cleanQuery, likePattern, encodeCursor,
  decodeCursor, parseMailLogFilter, mailLogHref, viewTitle, viewLede, istStamp, personLine, recipientSummary,
  sendStatusWording, doorWording, pollStatus, addressOf, addressesIn, confidentialAddressesFrom, shouldRecordArrival,
  unroutedRow,
} from './mail-log-rule';
import { RETENTION_SPECS } from './mailgov/retention-policy';

const params = (q: Record<string, string>) => new URLSearchParams(q);
const AT = '2026-12-30T08:15:42.123456Z';
const ID = '00000000-0000-4000-8000-0000000000aa';
const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const DEL = String.fromCharCode(127);

describe('the lists and their limits', () => {
  it('has four lists, in the order the page offers them', () => {
    expect([...MAIL_LOG_VIEWS]).toEqual(['sent', 'received', 'system', 'unrouted']);
    expect(MAIL_LOG_PAGE_SIZE).toBe(100);
    expect(MAIL_LOG_MAX_QUERY).toBe(120);
    expect(UNROUTED_MAX_ADDRESSES).toBe(20);
    expect(POLL_STALE_HOURS).toBe(2);
  });

  it('keeps an arrival that reached nobody as long as the mail platform keeps a delivery event', () => {
    expect(UNROUTED_KEEP_DAYS).toBe(RETENTION_SPECS.delivery_events.defaultDays);
  });

  it('filters by state only on the two lists that have one, and each filter names its statuses', () => {
    expect(MAIL_LOG_VIEWS.filter(hasStatusFilter)).toEqual(['sent', 'system']);
    expect(statusesFor('failed')).toEqual(['failed', 'bounced', 'no_transport']);
    expect(statusesFor('sent')).toEqual(['sent']);
    expect(statusesFor('queued')).toEqual(['queued']);
  });

  it('matches a mailbox message id by its uuid shape', () => {
    const re = new RegExp(UUID_PATTERN, 'i');
    expect(re.test(ID)).toBe(true);
    expect(re.test('<' + ID + '@example.org>')).toBe(false);
    expect(re.test('')).toBe(false);
  });
});

describe('days', () => {
  it('knows a real day from a string shaped like one', () => {
    expect(isIsoDay('2026-12-30')).toBe(true);
    expect(isIsoDay('2026-02-30')).toBe(false);
    expect(isIsoDay('2026-12-3')).toBe(false);
    expect(isIsoDay(20261230)).toBe(false);
  });

  it('starts an India day at 18:30 the evening before in UTC, and moves across a month end', () => {
    expect(istDayStart('2026-12-30')).toBe('2026-12-29T18:30:00.000Z');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });
});

describe('searches', () => {
  it('are printable, single-spaced, trimmed and lower case', () => {
    expect(cleanQuery('  Some' + TAB + 'One' + NUL + '@Example.ORG ' + DEL)).toBe('some one@example.org');
    expect(printable('a' + NUL + 'b' + String.fromCharCode(10) + 'c' + DEL)).toBe('abc');
    expect(printable(null)).toBe('');
  });

  it('take their own % and _ literally', () => {
    expect(likePattern('a_b%c!d')).toBe('%a!_b!%c!!d%');
    expect(likePattern('plain')).toBe('%plain%');
  });
});

describe('the page marker', () => {
  it('carries the time to the microsecond and the id, and reads back exactly', () => {
    expect(encodeCursor(AT, ID)).toBe(AT + '~' + ID);
    expect(decodeCursor(encodeCursor(AT, ID))).toEqual({ at: AT, id: ID });
    expect(decodeCursor(encodeCursor(AT, null))).toEqual({ at: AT, id: null });
    expect(decodeCursor(AT + '~' + ID.toUpperCase())).toEqual({ at: AT, id: ID });
  });

  it('refuses a time to the millisecond, which would skip lines, and anything else it was not given', () => {
    expect(decodeCursor('2026-12-30T08:15:42.123Z')).toBeNull();
    expect(decodeCursor(AT + '~not-an-id')).toBeNull();
    expect(decodeCursor(AT + '~' + ID + '~x')).toBeNull();
    expect(decodeCursor("2026-12-30T08:15:42.123456Z'; DROP")).toBeNull();
  });
});

describe('reading the page address', () => {
  it('shows mail sent from mailboxes here when nothing is asked', () => {
    expect(parseMailLogFilter(params({}))).toEqual({ view: 'sent', q: '', fromDay: null, toDay: null, status: null, cursor: null, problems: [] });
  });

  it('takes every filter it understands', () => {
    const f = parseMailLogFilter(params({ view: 'system', q: ' Offer ', from: '2026-12-01', to: '2026-12-30', status: 'failed', before: AT }));
    expect(f).toEqual({ view: 'system', q: 'offer', fromDay: '2026-12-01', toDay: '2026-12-30', status: 'failed', cursor: { at: AT, id: null }, problems: [] });
  });

  it('says what it left out, and why, instead of guessing', () => {
    const f = parseMailLogFilter(params({ view: 'everything', from: 'yesterday', to: '2026-13-01', status: 'x', before: 'junk' }));
    expect(f.view).toBe('sent');
    expect(f.fromDay).toBeNull();
    expect(f.toDay).toBeNull();
    expect(f.status).toBeNull();
    expect(f.cursor).toBeNull();
    expect(f.problems).toEqual([
      'That list is not one this page has, so the mail sent from mailboxes here is shown.',
      'The first day was not a date, so it was not used.',
      'The last day was not a date, so it was not used.',
      'That delivery state is not one this page filters by, so every state is shown.',
      'The page marker was not understood, so the newest lines are shown.',
    ]);
  });

  it('uses neither day when the first is after the last', () => {
    const f = parseMailLogFilter(params({ from: '2026-12-30', to: '2026-12-01' }));
    expect([f.fromDay, f.toDay]).toEqual([null, null]);
    expect(f.problems).toEqual(['The first day is after the last day, so neither was used.']);
  });

  it('cuts a long search and says so', () => {
    const f = parseMailLogFilter(params({ q: 'x'.repeat(300) }));
    expect(f.q).toHaveLength(MAIL_LOG_MAX_QUERY);
    expect(f.problems).toEqual(['The search was cut to 120 characters.']);
  });

  it('ignores a delivery state on a list that has none, without complaint', () => {
    for (const view of ['received', 'unrouted']) {
      const f = parseMailLogFilter(params({ view, status: 'failed' }));
      expect(f.status).toBeNull();
      expect(f.problems).toEqual([]);
    }
  });
});

describe('links', () => {
  it('carry the filters, and a state only where the list has one', () => {
    expect(mailLogHref({ view: 'sent', q: 'a b', fromDay: '2026-12-01', toDay: '2026-12-02', status: 'failed', before: AT + '~' + ID }))
      .toBe('/admin/mail/log?view=sent&q=a+b&from=2026-12-01&to=2026-12-02&status=failed&before=2026-12-30T08%3A15%3A42.123456Z%7E' + ID);
    expect(mailLogHref({ view: 'received', status: 'failed' })).toBe('/admin/mail/log?view=received');
    expect(mailLogHref({ view: 'unrouted' })).toBe('/admin/mail/log?view=unrouted');
  });

  it('round-trip through the page address', () => {
    const href = mailLogHref({ view: 'unrouted', q: 'someone@example.org', before: AT + '~' + ID });
    const f = parseMailLogFilter(new URL('https://www.example.org' + href).searchParams);
    expect(f).toMatchObject({ view: 'unrouted', q: 'someone@example.org', cursor: { at: AT, id: ID }, problems: [] });
  });
});

describe('what the page says', () => {
  it('names each list', () => {
    expect(MAIL_LOG_VIEWS.map(viewTitle)).toEqual(['Sent from mailboxes here', 'Received', 'Sent by the site', 'Reached nobody']);
  });

  it('says where each list stops: mail that never passed through this site, and the records kept elsewhere', () => {
    expect(viewLede('sent')).toContain('never passes through this site, so it cannot be listed here');
    expect(viewLede('system')).toContain('Campaign mail and mail sent through the mail API keep their own records');
    expect(viewLede('unrouted')).toContain('Each is kept for 180 days.');
    expect(NOT_HERE_NOTE).toContain('never reached this site');
  });

  it('states the confidential rule as fixed text, never as a number', () => {
    expect(CONFIDENTIAL_NOTE).toBe('Mail to or from the address that counselling requests go to is never listed on this page, in any list or search.');
    expect(CONFIDENTIAL_NOTE).not.toMatch(/\d/);
  });

  it('uses no emoji and no arrows anywhere it writes', () => {
    const all = [CONFIDENTIAL_NOTE, NOT_HERE_NOTE, ...MAIL_LOG_VIEWS.map(viewTitle), ...MAIL_LOG_VIEWS.map(viewLede)].join(' ');
    expect(all).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2190}-\u{21FF}\u{2700}-\u{27BF}]/u);
  });

  it('writes times in India time', () => {
    expect(istStamp(new Date('2026-12-30T08:15:42Z'))).toBe('30 Dec 2026, 13:45 IST');
    expect(istStamp('2026-12-29T18:30:00Z')).toBe('30 Dec 2026, 00:00 IST');
    expect(istStamp('nonsense')).toBe('an unknown time');
    expect(istStamp(null)).toBe('an unknown time');
  });
});

describe('a line', () => {
  it('shows a person by name and address, or by address alone', () => {
    expect(personLine('one@example.org', 'Person One')).toBe('Person One (one@example.org)');
    expect(personLine('one@example.org', 'ONE@example.org')).toBe('one@example.org');
    expect(personLine('one@example.org', null)).toBe('one@example.org');
    expect(personLine('', '')).toBe('no address');
  });

  it('lists To before copies, marks copies, and counts the rest', () => {
    const s = recipientSummary([
      { kind: 'bcc', email: 'd@example.org', name: null },
      { kind: 'cc', email: 'c@example.org', name: 'Cee' },
      { kind: 'to', email: 'a@example.org', name: null },
      { kind: 'to', email: 'b@example.org', name: null },
    ]);
    expect(s).toEqual({ shown: ['a@example.org', 'b@example.org', 'cc Cee (c@example.org)'], more: 1 });
    expect(recipientSummary([])).toEqual({ shown: [], more: 0 });
  });

  it('says what the mail server answered, in words', () => {
    expect(sendStatusWording('sent')).toEqual({ label: 'Sent', tone: 'ok' });
    expect(sendStatusWording('failed')).toEqual({ label: 'Not sent', tone: 'bad' });
    expect(sendStatusWording('bounced')).toEqual({ label: 'Bounced', tone: 'bad' });
    expect(sendStatusWording('no_transport')).toEqual({ label: 'No mail server set up', tone: 'bad' });
    expect(sendStatusWording('queued')).toEqual({ label: 'Waiting to send', tone: 'warn' });
    expect(sendStatusWording('deferred')).toEqual({ label: 'Recorded as deferred', tone: 'muted' });
    expect(sendStatusWording(null)).toEqual({ label: 'No state recorded', tone: 'muted' });
  });

  it('names the door an arrival came through', () => {
    expect(doorWording('imap')).toBe('Read from the company mailbox');
    expect(doorWording('webhook')).toBe('Forwarded to the site');
    expect(doorWording('x')).toBe('Came in another way');
  });
});

describe('the inbound poll, in one sentence', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  const base = { read: true, error: null, configured: true, lastUid: 10 };

  it('says when it could not tell', () => {
    expect(pollStatus({ ...base, read: false, error: 'connection refused', lastRun: null }, now))
      .toEqual({ tone: 'bad', text: 'Whether the inbound poll has run could not be read: connection refused' });
    expect(pollStatus({ ...base, read: false, error: null, lastRun: null }, now).text).toBe('Whether the inbound poll has run could not be read.');
  });

  it('says when there is no mailbox to read, which means company mail never arrives', () => {
    const p = pollStatus({ ...base, configured: false, lastRun: null }, now);
    expect(p.tone).toBe('bad');
    expect(p.text).toContain('never reaches it');
  });

  it('says when it has never read the mailbox', () => {
    expect(pollStatus({ ...base, lastRun: null }, now)).toEqual({ tone: 'warn', text: 'The inbound poll has not read the company mailbox yet, so nothing has arrived through it.' });
  });

  it('gives the time it last read the mailbox, and says out loud when that was over two hours ago', () => {
    expect(pollStatus({ ...base, lastRun: new Date('2026-12-30T09:00:00Z') }, now))
      .toEqual({ tone: 'ok', text: 'The inbound poll last read the company mailbox at 30 Dec 2026, 14:30 IST.' });
    expect(pollStatus({ ...base, lastRun: new Date('2026-12-30T08:00:00Z') }, now).tone).toBe('ok');
    const stale = pollStatus({ ...base, lastRun: '2026-12-30T05:30:00Z' }, now);
    expect(stale.tone).toBe('warn');
    expect(stale.text).toBe('The inbound poll last read the company mailbox at 30 Dec 2026, 11:00 IST, 4 hours ago. Mail that reached the mailbox after that has not been read yet. Check now on Mail settings reads it at once.');
  });
});

describe('confidential addresses', () => {
  it('reads an address out of a display form, or nothing', () => {
    expect(addressOf('Counsel <Counsel@Example.org>')).toBe('counsel@example.org');
    expect(addressOf(' counsel@example.org ')).toBe('counsel@example.org');
    expect(addressOf('not an address')).toBeNull();
    expect(addressOf('')).toBeNull();
    expect(addressesIn('a@example.org, B <b@example.org>; a@example.org')).toEqual(['a@example.org', 'b@example.org']);
  });

  it('are the addresses of the intakes that may not forward what was written, and only those', () => {
    const kinds = [
      { envVar: 'COUNSEL', mayForwardContent: false },
      { envVar: 'SLEEP', mayForwardContent: false },
      { envVar: 'LIBRARY', mayForwardContent: true },
      { envVar: 'UNSET', mayForwardContent: false },
    ];
    const env: { [k: string]: string } = { COUNSEL: 'Counsel <counsel@example.org>', SLEEP: 'counsel@example.org, care@example.org', LIBRARY: 'library@example.org' };
    expect(confidentialAddressesFrom(kinds, (v) => env[v] || null)).toEqual(['counsel@example.org', 'care@example.org']);
  });
});

describe('an arrival that reached nobody', () => {
  const arrival = {
    door: 'imap' as const, fromEmail: ' Sender@Example.org ', addresses: ['Nobody@Example.org', 'nobody@example.org', 'second@example.org'],
    delivered: 0, subject: ' Hello' + NUL + ' there ', rfcMessageId: '<m1@example.org>',
  };

  it('is recorded when an address on it reached nobody, or when it reached nobody at all', () => {
    expect(shouldRecordArrival(['x@example.org'], 2)).toBe(true);
    expect(shouldRecordArrival([], 0)).toBe(true);
    expect(shouldRecordArrival([], 1)).toBe(false);
  });

  it('is cleaned to what its columns take: lower case, no control characters, each address once', () => {
    expect(unroutedRow(arrival)).toEqual({
      door: 'imap', fromEmail: 'sender@example.org', addresses: 'nobody@example.org, second@example.org',
      delivered: 0, subject: 'Hello there', rfcMessageId: '<m1@example.org>',
    });
  });

  it('keeps twenty addresses and counts the rest', () => {
    const many = Array.from({ length: 23 }, (_, i) => 'a' + i + '@example.org');
    const row = unroutedRow({ ...arrival, addresses: many })!;
    expect(row.addresses.split(', ')).toHaveLength(20);
    expect(row.addresses.endsWith('a19@example.org and 3 more')).toBe(true);
  });

  it('records a blind copy with no address, an empty sender and subject as nothing, and a bad count as none', () => {
    expect(unroutedRow({ ...arrival, addresses: [], fromEmail: '', subject: '  ', delivered: -3 }))
      .toMatchObject({ addresses: '', fromEmail: null, subject: null, delivered: 0 });
    expect(unroutedRow({ ...arrival, delivered: 2.7 })!.delivered).toBe(2);
  });

  it('names its door as one of the two, and is not recorded without a message id to key it by', () => {
    expect(unroutedRow({ ...arrival, door: 'webhook' })!.door).toBe('webhook');
    expect(unroutedRow({ ...arrival, door: 'other' as any })!.door).toBe('imap');
    expect(unroutedRow({ ...arrival, rfcMessageId: '' })).toBeNull();
    expect(unroutedRow({ ...arrival, rfcMessageId: NUL })).toBeNull();
  });

  it('cuts a field to its width', () => {
    const row = unroutedRow({ ...arrival, subject: 's'.repeat(900), rfcMessageId: '<' + 'm'.repeat(400) + '>' })!;
    expect(row.subject).toHaveLength(500);
    expect(row.rfcMessageId).toHaveLength(255);
  });
});

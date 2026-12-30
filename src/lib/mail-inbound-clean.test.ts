// What an arriving message may carry into the database (src/lib/mail-inbound-clean.ts). Pure.
import { describe, expect, it } from 'vitest';
import {
  cleanInboundText, firstMessageId, cleanInboundDelivery, minimalInboundCopy, sqlStateOf, isDataRefusal, reasonOf,
  INBOUND_WIDTH, MINIMAL_COPY_NOTE, MINIMAL_TEXT_LIMIT, type InboundFields,
} from './mail-inbound-clean';

const NUL = String.fromCharCode(0);

const base = (over: Partial<InboundFields> = {}): InboundFields => ({
  userId: 'u-1', email: 'someone@example.org', name: 'Some One',
  fromEmail: 'sender@example.org', fromName: 'Sender', subject: 'Hello',
  bodyText: 'Plain body', bodyHtml: '<p>Plain body</p>', rfcMessageId: '<m1@example.org>', inReplyTo: null,
  ...over,
});

describe('cleanInboundText', () => {
  it('removes every NUL character and keeps the rest', () => {
    expect(cleanInboundText('a' + NUL + 'b' + NUL + NUL + 'c')).toBe('abc');
  });
  it('cuts to the width when one is given, and not otherwise', () => {
    expect(cleanInboundText('x'.repeat(300), 255)).toHaveLength(255);
    expect(cleanInboundText('x'.repeat(300))).toHaveLength(300);
  });
  it('removes the NUL before cutting, so the width counts what is stored', () => {
    expect(cleanInboundText(NUL.repeat(10) + 'abc', 3)).toBe('abc');
  });
  it('reads nothing as empty, never as the word null', () => {
    expect(cleanInboundText(null)).toBe('');
    expect(cleanInboundText(undefined)).toBe('');
  });
});

describe('firstMessageId', () => {
  it('takes the first id of several, which is the message being answered', () => {
    expect(firstMessageId('<a@x.example> <b@y.example>')).toBe('<a@x.example>');
  });
  it('keeps a header with no brackets, cleaned and cut to the column', () => {
    expect(firstMessageId('plain-id@x.example')).toBe('plain-id@x.example');
    expect(firstMessageId('y'.repeat(400))).toHaveLength(INBOUND_WIDTH.inReplyTo);
  });
  it('is null for nothing', () => {
    expect(firstMessageId('')).toBeNull();
    expect(firstMessageId('   ')).toBeNull();
    expect(firstMessageId(null)).toBeNull();
    expect(firstMessageId(NUL)).toBeNull();
  });
  it('drops a NUL inside the id', () => {
    expect(firstMessageId('<a' + NUL + 'b@x.example>')).toBe('<ab@x.example>');
  });
});

describe('cleanInboundDelivery', () => {
  it('fits every column the inbound rows write', () => {
    const c = cleanInboundDelivery(base({
      fromEmail: 'f'.repeat(400) + '@example.org', fromName: 'n'.repeat(400), subject: 's'.repeat(900),
      rfcMessageId: '<' + 'r'.repeat(400) + '>', inReplyTo: '<' + 'i'.repeat(400) + '>',
      email: 'e'.repeat(400), name: 'm'.repeat(400),
    }));
    expect(c.fromEmail.length).toBeLessThanOrEqual(255);
    expect(c.fromName.length).toBeLessThanOrEqual(200);
    expect(c.subject.length).toBeLessThanOrEqual(500);
    expect(c.rfcMessageId.length).toBeLessThanOrEqual(255);
    expect((c.inReplyTo || '').length).toBeLessThanOrEqual(255);
    expect(c.email.length).toBeLessThanOrEqual(255);
    expect((c.name || '').length).toBeLessThanOrEqual(200);
  });
  it('carries no NUL in any field', () => {
    const c = cleanInboundDelivery(base({
      fromEmail: 'a' + NUL + '@example.org', fromName: 'N' + NUL, subject: 'S' + NUL, bodyText: 'T' + NUL,
      bodyHtml: '<p>' + NUL + '</p>', rfcMessageId: '<r' + NUL + '@x>', inReplyTo: '<i' + NUL + '@x>', email: 'e' + NUL, name: 'm' + NUL,
    }));
    for (const v of Object.values(c)) expect(String(v ?? '')).not.toContain(NUL);
  });
  it('keeps what a person reads exactly as it was when there is nothing to clean', () => {
    const d = base({ bodyText: 'Line one\n\tLine two', bodyHtml: '<b>bold</b>', inReplyTo: '<p@x.example>' });
    expect(cleanInboundDelivery(d)).toEqual(d);
  });
  it('leaves the bodies their full length: they are TEXT columns', () => {
    const long = 'b'.repeat(200_000);
    expect(cleanInboundDelivery(base({ bodyText: long, bodyHtml: long })).bodyText).toHaveLength(200_000);
  });
  it('keeps a missing name missing', () => {
    expect(cleanInboundDelivery(base({ name: null })).name).toBeNull();
    expect(cleanInboundDelivery(base({ name: NUL })).name).toBeNull();
  });
});

describe('minimalInboundCopy', () => {
  it('keeps the sender, subject and ids, drops the HTML and says why', () => {
    const m = minimalInboundCopy(base({ bodyText: 'The text', bodyHtml: '<p>The text</p>', inReplyTo: '<p@x.example>' }));
    expect(m).toMatchObject({ userId: 'u-1', fromEmail: 'sender@example.org', subject: 'Hello', rfcMessageId: '<m1@example.org>', inReplyTo: '<p@x.example>', bodyHtml: '' });
    expect(m.bodyText.startsWith(MINIMAL_COPY_NOTE)).toBe(true);
    expect(m.bodyText).toContain('The text');
  });
  it('keeps tabs and line breaks and drops other control characters', () => {
    const m = minimalInboundCopy(base({ bodyText: 'a\tb\nc\r\nd' + String.fromCharCode(1) + 'e' + String.fromCharCode(127) + 'f' + NUL }));
    expect(m.bodyText.slice(MINIMAL_COPY_NOTE.length + 2)).toBe('a\tb\nc\r\ndef');
  });
  it('cuts the text to its limit', () => {
    const m = minimalInboundCopy(base({ bodyText: 'z'.repeat(MINIMAL_TEXT_LIMIT * 3) }));
    expect(m.bodyText.length).toBe(MINIMAL_COPY_NOTE.length + 2 + MINIMAL_TEXT_LIMIT);
  });
});

describe('the database refusal', () => {
  it('reads the SQLSTATE from the error or its cause', () => {
    expect(sqlStateOf({ code: '22021' })).toBe('22021');
    expect(sqlStateOf({ message: 'Failed query', cause: { code: '42P01' } })).toBe('42P01');
    expect(sqlStateOf({ cause: { cause: { code: 'XX000' } } })).toBe('XX000');
  });
  it('does not take a socket code for one', () => {
    expect(sqlStateOf({ code: 'EPIPE' })).toBeNull();
    expect(sqlStateOf({ code: 'EAUTH' })).toBeNull();
    expect(sqlStateOf({ code: 'ECONNRESET' })).toBeNull();
    expect(sqlStateOf(new Error('x'))).toBeNull();
    expect(sqlStateOf(null)).toBeNull();
  });
  it('counts only class 22 as a refusal of the data', () => {
    expect(isDataRefusal({ cause: { code: '22021' } })).toBe(true);
    expect(isDataRefusal({ cause: { code: '22001' } })).toBe(true);
    expect(isDataRefusal({ cause: { code: '42P01' } })).toBe(false);
    expect(isDataRefusal({ cause: { code: '08006' } })).toBe(false);
    expect(isDataRefusal({ cause: { code: '57014' } })).toBe(false);
    expect(isDataRefusal(new Error('connection lost'))).toBe(false);
  });
  it('logs the database sentence, not the failed SQL', () => {
    expect(reasonOf({ message: 'Failed query: INSERT ...', cause: { message: 'invalid byte sequence' } })).toBe('invalid byte sequence');
    expect(reasonOf({ message: 'only this' })).toBe('only this');
    expect(reasonOf(null)).toBe('unknown error');
  });
});

// src/lib/mail-address-ask-rule.test.ts — when a person is asked for a personal address at sign-in, and the
// addresses that carry a sign-in through the asking page and on to where it was going.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASK_BUDGET_MS, ASK_DAY_COOKIE, ASK_DAY_COOKIE_SECONDS, ASK_DEFAULT_NEXT, ASK_PAGE, askDayMark, askPageAfter, askPageFor,
  indiaDay, needsAddressAsk, type AskFacts,
} from './mail-address-ask-rule';
import { COPIES_PAGE } from './mail-copies-rule';

const NOW = new Date('2027-01-01T10:00:00Z');
const LATER = '2027-01-01T10:20:00Z';
const EARLIER = '2027-01-01T09:40:00Z';
const facts = (over: Partial<AskFacts> = {}): AskFacts => ({
  address: null, verifiedAt: null, closedAt: null, pendingAddress: null, codeExpiresAt: null, noneDeclaredAt: null, ...over,
});

describe('who is asked', () => {
  it('someone with no row at all, or a row with nothing in it, is asked', () => {
    expect(needsAddressAsk(null, NOW)).toBe(true);
    expect(needsAddressAsk(facts(), NOW)).toBe(true);
  });

  it('a confirmed address answers it, with copies on or off, until copies stop because the mailbox closed', () => {
    expect(needsAddressAsk(facts({ address: 'me@example.net', verifiedAt: EARLIER }), NOW)).toBe(false);
    expect(needsAddressAsk(facts({ address: 'me@example.net', verifiedAt: new Date(EARLIER) }), NOW)).toBe(false);
    expect(needsAddressAsk(facts({ address: 'me@example.net', verifiedAt: EARLIER, closedAt: EARLIER }), NOW)).toBe(true);
    // An address that was never confirmed is not an answer.
    expect(needsAddressAsk(facts({ address: 'me@example.net' }), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ address: 'me@example.net', verifiedAt: '' }), NOW)).toBe(true);
  });

  it('saying there is no personal address answers it', () => {
    expect(needsAddressAsk(facts({ noneDeclaredAt: EARLIER }), NOW)).toBe(false);
    expect(needsAddressAsk(facts({ noneDeclaredAt: '' }), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ noneDeclaredAt: false as unknown }), NOW)).toBe(true);
  });

  it('a code on its way answers it while the code is good, and no longer once it has run out', () => {
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net', codeExpiresAt: LATER }), NOW)).toBe(false);
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net', codeExpiresAt: new Date(LATER) }), NOW)).toBe(false);
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net', codeExpiresAt: EARLIER }), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net', codeExpiresAt: NOW.toISOString() }), NOW)).toBe(true);
    // A cancelled code, or one with no time on it, is not on its way.
    expect(needsAddressAsk(facts({ codeExpiresAt: LATER }), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net' }), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ pendingAddress: 'me@example.net', codeExpiresAt: 'not a time' }), NOW)).toBe(true);
  });

  it('copies that stopped when the mailbox closed are asked again, unless a code is on its way to confirm an address again', () => {
    const closed = { address: 'me@example.net', verifiedAt: EARLIER, closedAt: EARLIER };
    expect(needsAddressAsk(facts(closed), NOW)).toBe(true);
    expect(needsAddressAsk(facts({ ...closed, pendingAddress: 'new@example.net', codeExpiresAt: LATER }), NOW)).toBe(false);
  });
});

describe('the asking page\'s address', () => {
  it('is the copies page itself', () => {
    expect(ASK_PAGE).toBe(COPIES_PAGE);
    expect(ASK_DEFAULT_NEXT).toBe('/portal');
  });

  it('carries where the sign-in was going, whole, and falls back to the portal', () => {
    for (const next of ['/admin', '/portal', '/portal/employee?tab=leave#today', '/jobs/apply?role=a&b=c d']) {
      const at = new URL(askPageFor(next), 'https://www.edurankai.in');
      expect(at.pathname).toBe(ASK_PAGE);
      expect(at.searchParams.get('ask')).toBe('1');
      expect(at.searchParams.get('next')).toBe(next);
      expect(at.hash).toBe('');
    }
    expect(askPageFor('')).toBe(ASK_PAGE + '?ask=1&next=%2Fportal');
    expect(askPageFor('/admin')).toBe('/portal/employee/mail/copies?ask=1&next=%2Fadmin');
  });

  it('after a change that worked, still asking, says what was done and still carries next', () => {
    const at = new URL(askPageAfter('none', '/portal/employee?tab=leave'), 'https://www.edurankai.in');
    expect(at.pathname).toBe(ASK_PAGE);
    expect(at.searchParams.get('done')).toBe('none');
    expect(at.searchParams.get('ask')).toBe('1');
    expect(at.searchParams.get('next')).toBe('/portal/employee?tab=leave');
    expect(askPageAfter('start', '')).toBe(ASK_PAGE + '?done=start&ask=1&next=%2Fportal');
  });
});

describe('once a day for whoever stays signed in', () => {
  it('the day is India\'s, turning at midnight there', () => {
    expect(indiaDay(new Date('2027-01-01T18:29:59Z'))).toBe('2027-01-01');
    expect(indiaDay(new Date('2027-01-01T18:30:00Z'))).toBe('2027-01-02');
    expect(indiaDay(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    expect(indiaDay(new Date('2027-06-30T23:00:00Z'))).toBe('2027-07-01');
  });

  it('the mark names the person and the day, so another person or another day is asked', () => {
    const at = new Date('2027-01-01T10:00:00Z');
    expect(askDayMark('u-1', at)).toBe('u-1.2027-01-01');
    expect(askDayMark('u-2', at)).not.toBe(askDayMark('u-1', at));
    expect(askDayMark('u-1', new Date('2027-01-01T19:00:00Z'))).not.toBe(askDayMark('u-1', at));
    expect(ASK_DAY_COOKIE).toBe('era_mail_ask');
    expect(ASK_DAY_COOKIE_SECONDS).toBe(86400);
  });
});

describe('the rule module', () => {
  it('imports nothing, so the sign-in pages load nothing more for it', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'mail-address-ask-rule.ts'), 'utf8');
    expect(src).not.toMatch(/^\s*import\b/m);
    expect(src).not.toMatch(/\brequire\(/);
  });

  it('bounds the check it describes to a few seconds', () => {
    expect(ASK_BUDGET_MS).toBe(2500);
  });
});

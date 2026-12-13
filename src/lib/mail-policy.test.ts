// The super admin's employee-mail switches: the decision, the From line, and that every send path
// and the mailbox door consult them on the server before anything happens.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decidePolicy, outboundFrom, describeChange, DEFAULT_ORG, DEFAULT_USER } from './mail-policy';

const read = (f: string) => readFileSync(f, 'utf8');

describe('decidePolicy', () => {
  it('is on for everyone by default, including before the tables exist', () => {
    for (const installed of [true, false]) {
      const p = decidePolicy(DEFAULT_ORG, DEFAULT_USER, installed);
      expect(p.mailboxOn).toBe(true);
      expect(p.externalAllowed).toBe(true);
      expect(p.mailboxNote).toBeNull();
    }
  });
  it('a suspended mailbox cannot send anywhere', () => {
    const p = decidePolicy(DEFAULT_ORG, { ...DEFAULT_USER, mailboxSuspended: true }, true);
    expect(p.mailboxOn).toBe(false);
    expect(p.externalAllowed).toBe(false);
    expect(p.mailboxNote).toMatch(/suspended/);
  });
  it('the organisation switch turns every employee mailbox off', () => {
    const p = decidePolicy({ ...DEFAULT_ORG, mailboxesEnabled: false }, DEFAULT_USER, true);
    expect(p.mailboxOn).toBe(false);
    expect(p.mailboxNote).toMatch(/whole organisation/);
  });
  it('outbound lockdown stops outside sending but keeps the mailbox', () => {
    const p = decidePolicy({ ...DEFAULT_ORG, externalEnabled: false }, DEFAULT_USER, true);
    expect(p.mailboxOn).toBe(true);
    expect(p.externalAllowed).toBe(false);
    expect(p.externalNote).toMatch(/paused for everyone/);
  });
  it('a per-person block stops only that person', () => {
    const p = decidePolicy(DEFAULT_ORG, { ...DEFAULT_USER, externalBlocked: true }, true);
    expect(p.mailboxOn).toBe(true);
    expect(p.externalAllowed).toBe(false);
    expect(p.externalNote).toMatch(/only to edurankai\.in/);
  });
});

describe('outboundFrom', () => {
  it('names the writer, keeps the SMTP account as the address', () => {
    expect(outboundFrom('Test Writer', 'EduRankAI', 'connect@edurankai.in')).toBe('"Test Writer via EduRankAI" <connect@edurankai.in>');
  });
  it('strips characters that would break or forge the header', () => {
    const v = outboundFrom('Eve "Admin" <ceo@example.org>,\r\nBcc: a@b.c', 'EduRankAI', 'connect@edurankai.in');
    expect(v).not.toMatch(/[\r\n]/);
    expect(v.match(/</g)?.length).toBe(1);
    expect(v.endsWith('<connect@edurankai.in>')).toBe(true);
  });
  it('falls back to the organisation when the name is an address or missing', () => {
    expect(outboundFrom('someone@example.org', 'EduRankAI', 'connect@edurankai.in')).toBe('"EduRankAI" <connect@edurankai.in>');
    expect(outboundFrom('', '', 'connect@edurankai.in')).toBe('"EduRankAI" <connect@edurankai.in>');
  });
});

describe('every change has a plain description for the log', () => {
  it('describes each switch', () => {
    expect(describeChange({ scope: 'org', field: 'external_sending_enabled', value: false })).toMatch(/lockdown/);
    expect(describeChange({ scope: 'user', userId: 'x', field: 'mailbox_suspended', value: true })).toBe('Mailbox suspended');
  });
});

describe('the switches are enforced on the server', () => {
  it('the mailbox door consults them for employees and refuses on a failed read', () => {
    const s = read('src/lib/auth/mail-access.ts');
    expect(s).toMatch(/getMailPolicy\(user\.id\)/);
    expect(s).toMatch(/reason: 'policy-unreadable'/);
    expect(s).toMatch(/reason: 'suspended'/);
  });
  it('the composer checks outside recipients before anything is stored, scheduled or sent', () => {
    const s = read('src/pages/api/mail/send.ts');
    const check = s.indexOf('pol.policy.externalAllowed');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(s.indexOf('scheduleMessage({'));
    expect(check).toBeLessThan(s.indexOf('await deliverMessage({'));
  });
  it('scheduled messages are checked again when they go', () => {
    const s = read('src/pages/api/mail/scheduled-send.ts');
    const check = s.indexOf('getMailPolicy(s.user_id)');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(s.indexOf('await deliverMessage({'));
  });
  it('both send paths name the writer in the From line', () => {
    for (const f of ['src/pages/api/mail/send.ts', 'src/pages/api/mail/scheduled-send.ts']) {
      expect(read(f), f).toMatch(/outboundFrom\(fromName, cfg\.fromName \|\| 'EduRankAI', envFromAddr\)/);
    }
  });
  it('the admin page is for the mail.manage capability only and checks the request origin', () => {
    const s = read('src/pages/admin/mail/access.astro');
    expect(s).toMatch(/if \(!can\(user as any, 'mail\.manage'\)\) return Astro\.redirect/);
    expect(s).toMatch(/sameOriginRequest\(Astro\.request\)/);
  });
  it('the change log is append-only in the database', () => {
    const s = read('db/mail-access-policy.sql');
    expect(s).toMatch(/BEFORE UPDATE OR DELETE ON mail_policy_log/);
    expect(s).toMatch(/BEFORE TRUNCATE ON mail_policy_log/);
  });
  it('a change and its log row are written in one transaction, with a reason', () => {
    const s = read('src/lib/mail-policy.ts');
    expect(s).toMatch(/db\.transaction\(async \(tx: any\) =>/);
    expect(s).toMatch(/Write a reason of at least a few words/);
  });
});

describe('new mail is fetched when a mailbox opens', () => {
  const s = read('src/pages/api/mail/refresh.ts');
  it('authorises before anything else, then claims a shared three-minute slot', () => {
    expect(s.indexOf('denyMailApi(locals')).toBeLessThan(s.indexOf('UPDATE mail_config'));
    expect(s).toMatch(/INTERVAL '180 seconds'/);
  });
  it('returns counts only', () => {
    expect(s).not.toMatch(/subject|fromEmail|from_email/);
  });
});

describe('the workspace Mail entry opens the working mailbox', () => {
  it('points at /portal/employee/mail', () => {
    expect(read('src/lib/workforce/navigation.ts')).toMatch(/key: 'mail',\s*label: 'Mail',\s*href: '\/portal\/employee\/mail'/);
  });
});

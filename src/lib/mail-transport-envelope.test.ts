// src/lib/mail-transport-envelope.test.ts — sendExternal's `envelopeTo`: who a message is actually delivered to,
// apart from the addresses its headers name.
//
// A copy of someone's EduRankAI mail (src/lib/mail-copies.ts) names their EduRankAI address in To and must be
// delivered to their personal address alone: were the EduRankAI address in the envelope too, the copy would come
// back into the company mailbox and be filed again. So these run the REAL mail composer (nodemailer, with a stream
// transport in place of the network) and read the envelope it would hand the mail server: RCPT TO and MAIL FROM.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  config: null as any,
  infos: [] as any[],
  transports: [] as any[],
  logged: [] as any[],
}));

vi.mock('nodemailer', async (importOriginal) => {
  const real: any = await importOriginal();
  const nm = real.default || real;
  return {
    default: {
      ...nm,
      createTransport: (options: any) => {
        state.transports.push(options);
        const t = nm.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
        const sendMail = t.sendMail.bind(t);
        t.sendMail = async (mail: any) => {
          const info = await sendMail(mail);
          state.infos.push(info);
          return info;
        };
        return t;
      },
    },
  };
});
vi.mock('@/lib/mailsec/net', () => ({ assertSafeMailTarget: async () => ({ allowed: true }) }));
vi.mock('@/lib/mail', () => ({
  getMailConfig: async () => state.config,
  logOutbound: async (row: any) => { state.logged.push(row); },
}));

import { sendExternal } from './mail-transport';

beforeEach(() => {
  state.infos.length = 0;
  state.transports.length = 0;
  state.logged.length = 0;
  state.config = {
    smtpHost: 'smtp.example.test', smtpPort: 587, smtpUser: 'connect@edurankai.in', smtpPass: 'synthetic',
    smtpSecure: false, smtpInsecure: false, fromName: 'EduRankAI', fromAddress: 'connect@edurankai.in',
    resendApiKey: '', inboundSecret: '', outboundEnabled: true, source: 'db', secretErrors: {}, secretErrorCodes: {}, readError: '',
  };
});

const COPY = {
  from: '"Asha Example via EduRankAI" <connect@edurankai.in>',
  to: 'me@edurankai.in',
  subject: 'Quarterly plan',
  html: '<p>The plan.</p>',
  text: 'The plan.',
  replyTo: 'asha@example.com',
  messageId: '<m1@edurankai.in>',
  headers: { 'Auto-Submitted': 'auto-generated' },
  logToDb: false,
};

describe('who a message is delivered to', () => {
  it('with envelopeTo, the mail server is given that address alone, while the headers still name the EduRankAI one', async () => {
    const r = await sendExternal({ ...COPY, envelopeTo: [' me@example.net '] });
    expect(r.ok).toBe(true);
    expect(state.infos).toHaveLength(1);
    const info = state.infos[0];
    expect(info.envelope).toEqual({ from: 'connect@edurankai.in', to: ['me@example.net'] });
    const raw = info.message.toString('utf8');
    expect(raw).toMatch(/^To: me@edurankai\.in$/m);
    // The composer quotes a display name only when it needs quoting; this one does not.
    expect(raw).toMatch(/^From: "?Asha Example via EduRankAI"? <connect@edurankai\.in>$/m);
    expect(raw).toMatch(/^Reply-To: asha@example\.com$/m);
    expect(raw).toMatch(/^Message-ID: <m1@edurankai\.in>$/m);
    expect(raw).toMatch(/^Auto-Submitted: auto-generated$/m);
    // The personal address is in no header: only the envelope carries it.
    expect(raw.split(/\r?\n\r?\n/)[0]).not.toContain('me@example.net');
    expect(state.logged).toEqual([]);
  });

  it('without envelopeTo, every existing caller is delivered to the addresses its headers name, as before', async () => {
    const r = await sendExternal({ ...COPY, to: ['one@example.org'], cc: ['two@example.org'], bcc: ['three@example.org'] });
    expect(r.ok).toBe(true);
    expect(state.infos[0].envelope).toEqual({ from: 'connect@edurankai.in', to: ['one@example.org', 'two@example.org', 'three@example.org'] });
  });

  it('an envelope with nobody in it sends nothing at all, rather than falling back to the headers', async () => {
    for (const envelopeTo of [[], ['', '   ']]) {
      const r = await sendExternal({ ...COPY, envelopeTo, logToDb: true });
      expect(r).toEqual({ ok: false, provider: 'none', error: 'No recipient was given, so nothing was sent.' });
    }
    expect(state.transports).toEqual([]);
    expect(state.infos).toEqual([]);
    expect(state.logged.map((l) => [l.status, l.error])).toEqual([
      ['failed', 'No envelope recipient was given; nothing was sent.'],
      ['failed', 'No envelope recipient was given; nothing was sent.'],
    ]);
  });

  it('the envelope sender is the configured sending address, so a bounce comes back to the company mailbox', async () => {
    await sendExternal({ ...COPY, envelopeTo: ['me@example.net'] });
    expect(state.infos[0].envelope.from).toBe('connect@edurankai.in');
    state.config = { ...state.config, fromAddress: '' };
    await sendExternal({ ...COPY, from: '"EduRankAI" <connect@edurankai.in>', envelopeTo: ['me@example.net'] });
    expect(state.infos[1].envelope.from).toBe('connect@edurankai.in');
  });
});

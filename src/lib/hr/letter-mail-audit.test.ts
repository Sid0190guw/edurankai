// The audit line a sent letter leaves: where it was sent from and whose record it was about, and
// never the letter itself. The HR desk (2026-12-30) sends the same letters as the console, so the
// line is how somebody later tells the two apart.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({
  mails: [] as any[],
  audits: [] as any[],
  mailResult: { ok: true } as { ok: boolean; error?: string },
}));

vi.mock('@/lib/email', () => ({
  sendEmail: vi.fn(async (m: any) => { world.mails.push(m); return world.mailResult; }),
  brandedEmail: (o: any) => '<div>' + String(o?.body ?? o?.html ?? '') + '</div>',
}));
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (a: any) => { world.audits.push(a); return { ok: true }; }),
}));

import { sendLetterEmail } from './letter-mail';

const ctx = {
  recipientName: 'Some One',
  recipientEmail: 'someone@example.org',
  roleTitle: 'Research Intern',
  refNumber: 'LTR-2026-ABCDEF',
  issueDate: '2026-12-30',
  signatoryName: 'Desk Person',
  signatoryTitle: 'People Operations',
};
const LETTER = '<p>A letter only its reader should see.</p>';

beforeEach(() => {
  world.mails = [];
  world.audits = [];
  world.mailResult = { ok: true };
});

describe('the audit line of a sent letter', () => {
  it('names the desk and the record when the desk sent it, and never holds the letter', async () => {
    const out = await sendLetterEmail({
      actorUserId: 'aaaaaaaa-0000-4000-8000-000000000001', surface: 'desk', employeeId: 'eeeeeeee-0000-4000-8000-000000000002',
      typeKey: 'recommendation:recommendation', noteHtml: '', letterHtml: LETTER, ctx,
    } as any);
    expect(out.sent).toBe(true);
    expect(world.mails).toHaveLength(1);
    expect(world.audits).toHaveLength(1);
    const a = world.audits[0];
    expect(a).toMatchObject({ userId: 'aaaaaaaa-0000-4000-8000-000000000001', action: 'hr.letter.emailed', entity: 'hr_letter', entityId: 'LTR-2026-ABCDEF' });
    expect(a.diff).toMatchObject({ type: 'recommendation:recommendation', to: 'someone@example.org', sent: true, surface: 'desk', employeeId: 'eeeeeeee-0000-4000-8000-000000000002' });
    expect(JSON.stringify(a)).not.toContain('only its reader');
  });

  it('adds neither when the console sent it, so its lines read as before', async () => {
    await sendLetterEmail({ actorUserId: null, typeKey: 'recommendation:twmic', noteHtml: '', letterHtml: LETTER, ctx } as any);
    expect(world.audits).toHaveLength(1);
    expect(Object.keys(world.audits[0].diff).sort()).toEqual(['note', 'role', 'sent', 'to', 'type']);
  });

  it('records a refused send as a failure, with the desk on it', async () => {
    world.mailResult = { ok: false, error: 'mailbox unavailable' };
    const out = await sendLetterEmail({
      actorUserId: 'aaaaaaaa-0000-4000-8000-000000000001', surface: 'desk', employeeId: 'eeeeeeee-0000-4000-8000-000000000002',
      typeKey: 'recommendation:completion', noteHtml: '', letterHtml: LETTER, ctx,
    } as any);
    expect(out.sent).toBe(false);
    expect(world.audits[0].action).toBe('hr.letter.email_failed');
    expect(world.audits[0].diff).toMatchObject({ sent: false, surface: 'desk', note: 'mailbox unavailable' });
  });
});

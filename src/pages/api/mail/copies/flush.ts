// POST /api/mail/copies/flush - "send the copies that are due now", for anyone allowed to open a mailbox.
//
// Copies of EduRankAI mail in each person's personal mailbox (src/lib/mail-copies.ts) are sent by a run that is
// asked for after each scheduled inbound poll, and here: when a mailbox opens, and after a message is sent from
// one (src/components/MailClient.astro), so a message between colleagues reaches the personal mailbox in seconds
// rather than at the next poll. One run at a time across everyone (a lease), so a hundred mailboxes opening at
// once send nothing twice and hold one connection's worth of work.
//
// The run sends what is due for everyone, not only for the caller: asking is a nudge, not a choice of whose mail
// goes. So the answer carries counts only, nothing about any message and nothing about anyone's mail, and a
// refusal never says why beyond "not now". The switch is checked inside the run: off, nothing is sent.
import type { APIRoute } from 'astro';
import { denyMailApi } from '@/lib/auth/mail-access';
import { runCopies } from '@/lib/mail-copies';
import { FLUSH_BUDGET_MS } from '@/lib/mail-copies-rule';

// Declared before the handler: `const` is not hoisted.
const json = (d: unknown, status: number): Response =>
  new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ locals }) => {
  const denied = await denyMailApi(locals, { label: 'mail.copies.flush' });
  if (denied) return denied;

  const run = await runCopies({ budgetMs: FLUSH_BUDGET_MS });
  if (run.stopped === 'failed') {
    // The database's own reason is logged by the engine; the caller is told only that it did not happen.
    return json({ ok: false, ran: run.ran, sent: run.sent, error: 'Copies could not be sent just now.' }, 503);
  }
  return json({
    ok: true,
    ran: run.ran,
    stopped: run.stopped,
    sent: run.sent,
    skipped: run.skipped,
    retrying: run.retrying,
    failed: run.failed,
    deferred: run.deferred,
  }, 200);
};

// POST /api/mail/imap-poll
// Triggers a one-shot IMAP fetch. Two auth modes:
//   1. Admin clicked "Check now" in the UI -> session cookie auth.
//   2. Cron (Vercel cron / external scheduler) -> Authorization: Bearer <CRON_SECRET>
//      env (or x-cron-secret header).
// Returns { ok, fetched, delivered, detail|error, copies }: `copies` counts what the copies run after the poll did.
import type { APIRoute } from 'astro';
import { pollImapInbox } from '@/lib/mail-imap';
import { can } from '@/lib/auth/permissions';
import { diagnoseImapFailure, type MailConnectionDiagnostic } from '@/lib/mail-connection-diagnostics';
import { runCopies, type CopyRun } from '@/lib/mail-copies';
import { POLL_BUDGET_MS } from '@/lib/mail-copies-rule';

function json(d: any, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
}

// THE ABILITY, ASKED FOR BY NAME. Declared once, above both handlers, because `const` is not hoisted
// and a handler reaching a later declaration has taken pages down on this project.
//
// This replaces `user && user.role !== 'applicant'` — the exact test canAccessSection()'s docblock in
// src/lib/auth/permissions.ts warns against. MECHANISM, NOT POLICY: `mail.manage` is granted in
// PERMS_BY_ROLE to all TEN non-applicant built-in roles and withheld from `applicant`, which is
// precisely the population that passes today, so nobody gains or loses this endpoint.
//
// can(), NEVER denyAdminApi() OR hasPermission(). denyAdminApi runs canOpenAdmin() first, which would
// remove partner, teacher, technical_moderator (bounced off /admin by the middleware) and every
// intern-flagged account; hasPermission() additionally admits any custom role holding a matching
// section row. Both move the set. can() reads the compiled matrix alone.
//
// It FAILS CLOSED with no database at all: no session, an inactive account or a role absent from the
// matrix all answer false, and there is no exception path that can answer true.
//
// REPORTED, NOT FIXED: the population this preserves is too wide. partner/teacher/
// technical_moderator and every intern-flagged account can pull the company mailbox with stored
// credentials. Narrowing it is a policy decision for a human; the grant is now the one place to make
// it, instead of six role-name tests.
const mayManageMail = (user: any): boolean => can(user, 'mail.manage');

function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = request.headers.get('authorization') || '';
  if (a === `Bearer ${secret}`) return true;
  const x = request.headers.get('x-cron-secret') || '';
  return x === secret;
}

// Return a safe structured error to callers while preserving a failing HTTP status so
// schedulers and monitoring do not mistake a failed poll for a successful run.
async function safePollWithTimeout(limit: number) {
  const timeoutMs = 90_000; // 90s — longer than any real IMAP fetch
  let timer: any = null;
  const timeoutDiagnostic: MailConnectionDiagnostic = {
    code: 'IMAP_POLL_TIMEOUT', stage: 'unknown', detail: 'The IMAP poll exceeded its time limit.',
  };
  const timeoutPromise = new Promise<{ ok: false; fetched: 0; delivered: 0; error: string; diagnostic: MailConnectionDiagnostic }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, fetched: 0, delivered: 0, error: timeoutDiagnostic.detail, diagnostic: timeoutDiagnostic }), timeoutMs);
  });
  try {
    const result = await Promise.race([pollImapInbox({ limit }), timeoutPromise]);
    if (timer) clearTimeout(timer);
    return result;
  } catch (error: any) {
    if (timer) clearTimeout(timer);
    const diagnostic = diagnoseImapFailure(error);
    return { ok: false, fetched: 0, delivered: 0, error: diagnostic.detail, diagnostic };
  }
}

// COPIES TO PERSONAL ADDRESSES, AFTER THE POLL (src/lib/mail-copies.ts). The mail this poll filed, and anything
// else due, is sent on to the personal addresses people confirmed, when the owner's switch is on. It runs
// whatever the poll's outcome, since mail between colleagues does not wait on the inbound poll, and it never
// changes the status: the status is the poll's, and a scheduler reading it must see the poll. The scheduled
// workflow waits 120 seconds for this whole answer, so the run gets what is left of COPIES_BY_MS after the
// poll, at most POLL_BUDGET_MS, and none when too little is left; a run cut short leaves nothing half done.
const COPIES_BY_MS = 90_000;
const COPIES_MIN_MS = 3_000;

type CopyCounts = Pick<CopyRun, 'ran' | 'stopped' | 'sent' | 'skipped' | 'retrying' | 'failed' | 'deferred' | 'error'>;

// The counts are of copies and notices together (src/lib/mail-notices.ts runs in the same run), as the daily
// numbers count them.
async function copiesAfterPoll(startedAt: number): Promise<Pick<CopyRun, 'ran' | 'stopped' | 'sent' | 'skipped' | 'retrying' | 'failed' | 'deferred'>> {
  const left = Math.min(POLL_BUDGET_MS, COPIES_BY_MS - (Date.now() - startedAt));
  let run: CopyCounts;
  if (left < COPIES_MIN_MS) {
    run = { ran: false, stopped: 'time', sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null };
  } else {
    try {
      run = await runCopies({ budgetMs: left });
    } catch (e: any) {
      console.error('[api/mail/imap-poll] copies run failed:', e?.cause?.message || e?.message);
      run = { ran: false, stopped: 'failed', sent: 0, skipped: 0, retrying: 0, failed: 0, deferred: 0, error: null };
    }
  }
  // Counts only: the engine logs its own reasons, and this answer reaches a scheduler.
  return { ran: run.ran, stopped: run.stopped, sent: run.sent, skipped: run.skipped, retrying: run.retrying, failed: run.failed, deferred: run.deferred };
}

async function pollThenCopies() {
  const startedAt = Date.now();
  const result: any = await safePollWithTimeout(100);
  const copies = await copiesAfterPoll(startedAt);
  return json({ ...result, copies }, result.ok ? 200 : 503);
}

export const POST: APIRoute = async ({ request, locals }) => {
  // The CRON_SECRET arm is untouched: a shared secret is not a role and no capability replaces it.
  if (!mayManageMail((locals as any).user) && !cronAuthorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);
  return pollThenCopies();
};

// GET form so Vercel cron (which sends GET) also works.
export const GET: APIRoute = async ({ request, locals }) => {
  if (!mayManageMail((locals as any).user) && !cronAuthorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);
  return pollThenCopies();
};

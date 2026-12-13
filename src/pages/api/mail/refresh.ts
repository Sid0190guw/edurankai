// POST /api/mail/refresh - "check for new mail", for anyone allowed to open a mailbox.
//
// Inbound mail reaches employee mailboxes through the IMAP poller (src/lib/mail-imap.ts), which
// fetches the company mailbox and files each message by recipient. Its scheduled runs come from a
// GitHub workflow that GitHub delays by hours under load, so a reply could sit unfiled for half a
// day. Opening the mailbox now asks for a poll.
//
// ONE POLL AT A TIME, AT MOST EVERY THREE MINUTES, ACROSS EVERYONE. The slot is claimed with a
// single conditional UPDATE on mail_config.imap_last_run, so a hundred people opening their mail at
// once cause one IMAP connection, not a hundred. Delivery is idempotent per message and recipient
// (deliverInbound takes an advisory lock on the RFC Message-ID), so an overlap with the scheduled
// run cannot file a message twice.
//
// The answer carries counts only: nothing about any message, and nothing about anyone else's mail.
import type { APIRoute } from 'astro';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { denyMailApi } from '@/lib/auth/mail-access';
import { pollImapInbox } from '@/lib/mail-imap';

const json = (d: any, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'cache-control': 'no-store' } });
const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));
const POLL_TIMEOUT_MS = 25_000;

export const POST: APIRoute = async ({ locals }) => {
  const denied = await denyMailApi(locals, { label: 'mail.refresh' });
  if (denied) return denied;

  // Claim the slot. No row back means somebody polled within the window: nothing to do.
  let claimed = false;
  try {
    const r = await db.execute(sql`
      UPDATE mail_config SET imap_last_run = NOW()
      WHERE id = 1 AND (imap_last_run IS NULL OR imap_last_run < NOW() - INTERVAL '180 seconds')
      RETURNING id
    `);
    claimed = rows(r).length > 0;
  } catch (e: any) {
    console.error('[api/mail/refresh] could not claim the poll slot:', e?.cause?.message || e?.message);
    return json({ ok: false, polled: false, error: 'Could not check for new mail just now.' }, 503);
  }
  if (!claimed) return json({ ok: true, polled: false, reason: 'checked-recently' });

  let timer: any = null;
  const timeout = new Promise<{ ok: false; fetched: 0; delivered: 0; error: string }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, fetched: 0, delivered: 0, error: 'timeout' }), POLL_TIMEOUT_MS);
  });
  try {
    const result: any = await Promise.race([pollImapInbox({ limit: 50 }), timeout]);
    if (!result.ok) {
      console.error('[api/mail/refresh] poll did not complete:', result.diagnostic?.code || result.error || 'unknown');
      return json({ ok: false, polled: true, delivered: 0, error: 'New mail could not be fetched just now.' }, 502);
    }
    return json({ ok: true, polled: true, delivered: Number(result.delivered) || 0 });
  } catch (e: any) {
    console.error('[api/mail/refresh] poll failed:', e?.cause?.message || e?.message);
    return json({ ok: false, polled: true, delivered: 0, error: 'New mail could not be fetched just now.' }, 502);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

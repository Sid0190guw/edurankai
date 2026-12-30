// src/lib/mail-unrouted.ts — WRITE DOWN A MESSAGE THAT ARRIVED FOR NOBODY.
//
// Both inbound doors (the IMAP poll in src/lib/mail-imap.ts and the webhook at /api/mail/inbound) hand each
// address on a message to resolveInboundRecipients(). An address nobody here holds used to be skipped, and on
// the poll that left no trace at all: the sender believed the mail was delivered, the person it was meant for
// never saw it, and nothing anywhere said it had come. This writes one row for such a message, which
// /admin/mail/log lists for the owner (src/lib/mail-log-rule.ts says what the row holds and why).
//
// IT NEVER THROWS AND NEVER STOPS A DOOR. Recording is a side record of a delivery that has already been
// decided: a failure here is logged and answered as "not recorded", and the poll's place in the mailbox and
// the webhook's answer are exactly what they would have been without it. Until the table exists (Create
// module tables on /admin/setup, or db/mail-inbound-unrouted.sql) every call answers 'not-set-up', and that
// is said once per server rather than on every message.
//
// ONE STATEMENT. The insert is keyed on the message id (ON CONFLICT DO NOTHING), so the poll reading the
// same message again, or both doors seeing it, writes one row; and rows older than UNROUTED_KEEP_DAYS are
// removed by the same statement, so the record cannot grow without end and pruning costs no extra trip.
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { unroutedRow, UNROUTED_KEEP_DAYS, type UnroutedArrival, type UnroutedRow } from '@/lib/mail-log-rule';
import { reasonOf, sqlStateOf } from '@/lib/mail-inbound-clean';

export type UnroutedOutcome =
  | { recorded: true }
  | { recorded: false; why: 'duplicate' | 'no-message-id' | 'not-set-up' | 'failed'; error?: string };

let saidNotSetUp = false;

/** For tests: forget that the missing table has been reported. */
export function resetUnroutedNotice(): void {
  saidNotSetUp = false;
}

export async function recordUnroutedArrival(arrival: UnroutedArrival): Promise<UnroutedOutcome> {
  let row: UnroutedRow | null;
  try {
    row = unroutedRow(arrival);
  } catch (e: any) {
    console.error('[mail-unrouted] an arrival that reached nobody could not be read for recording:', reasonOf(e));
    return { recorded: false, why: 'failed', error: reasonOf(e) };
  }
  if (!row) return { recorded: false, why: 'no-message-id' };
  try {
    const r: any = await db.execute(sql`
      WITH pruned AS (
        DELETE FROM mail_inbound_unrouted
        WHERE arrived_at < NOW() - make_interval(days => ${UNROUTED_KEEP_DAYS}::int)
      )
      INSERT INTO mail_inbound_unrouted (door, from_email, addresses, delivered, subject, rfc_message_id)
      VALUES (${row.door}, ${row.fromEmail}, ${row.addresses}, ${row.delivered}, ${row.subject}, ${row.rfcMessageId})
      ON CONFLICT (rfc_message_id) DO NOTHING
      RETURNING id
    `);
    const inserted = Array.isArray(r) ? r : (r?.rows || []);
    return inserted.length ? { recorded: true } : { recorded: false, why: 'duplicate' };
  } catch (e: any) {
    const code = sqlStateOf(e);
    if (code === '42P01') {
      if (!saidNotSetUp) {
        saidNotSetUp = true;
        console.error('[mail-unrouted] mail_inbound_unrouted does not exist, so arrivals that reach nobody are not recorded. Create module tables on /admin/setup creates it.');
      }
      return { recorded: false, why: 'not-set-up' };
    }
    // The reason, never the addresses or the subject: a log line is not the place for them.
    console.error('[mail-unrouted] an arrival that reached nobody could not be recorded:', code || '', reasonOf(e));
    return { recorded: false, why: 'failed', error: reasonOf(e) };
  }
}

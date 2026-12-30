-- db/mail-inbound-unrouted-rollback.sql — UNDO THE MAIL LOG'S TABLE.
--
-- The mail log (the owner, 2026-12-30) creates mail_inbound_unrouted through Create module tables on
-- /admin/setup (src/lib/mail-log-schema.ts, ensureMailUnroutedSchema; the row is mail-inbound-unrouted) or
-- db/mail-inbound-unrouted.sql. This is its reverse script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: the record of every message that arrived for an address nobody here holds. The
-- messages themselves are not touched: one read from the company mailbox is still there.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one. With it gone, an arrival that reaches nobody
-- is not recorded, exactly as before Create module tables was pressed, and the inbound poll and the
-- webhook carry on delivering everything else. /admin/mail/log says the list is not set up.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the mail log table.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS mail_inbound_unrouted;
  RAISE NOTICE 'Dropped mail_inbound_unrouted.';
END $$;

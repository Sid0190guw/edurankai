-- db/mail-personal-copies-rollback.sql — UNDO THE TABLES OF COPIES TO PERSONAL ADDRESSES.
--
-- Copies of each person's EduRankAI mail in their personal mailbox (the owner, 2027-01-01) are kept track of in
-- three tables created through Create module tables on /admin/setup (src/lib/mail-copies-schema.ts,
-- ensureMailCopiesSchema; the row is mail-personal-copies) or db/mail-personal-copies.sql. This is their reverse
-- script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean that is
-- FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone. Pasting the whole
-- file as it is executes nothing.
--
-- WHAT IT DESTROYS: every personal address people gave for copies, whether copies were on for them, and the
-- record of every copy sent or not sent. The messages themselves are not touched: they stay in each person's
-- EduRankAI mailbox, and copies already delivered stay in the personal mailboxes they reached.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these. With them gone nothing is copied, exactly as before
-- Create module tables was pressed, and the mailbox carries on as it is. Turn the switch "Mail: copies to
-- personal addresses" off first, so the pages stop offering copies before their tables go.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the tables of copies to personal addresses.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS mail_personal_copies;
  DROP TABLE IF EXISTS mail_personal_destinations;
  DROP TABLE IF EXISTS mail_personal_copy_settings;
  RAISE NOTICE 'Dropped mail_personal_copies, mail_personal_destinations and mail_personal_copy_settings.';
END $$;

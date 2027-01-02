-- db/mail-personal-notices-rollback.sql — UNDO THE RECORD OF NOTICES TO PERSONAL ADDRESSES.
--
-- Each person's EduRankAI notices at their personal address (the owner, 2026-12-31) are kept track of in one table
-- and one column created through Create module tables on /admin/setup (src/lib/mail-notices-schema.ts,
-- ensureMailNoticesSchema; the row is mail-personal-notices) or db/mail-personal-notices.sql. This is their reverse
-- script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean that is
-- FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone. Pasting the whole
-- file as it is executes nothing.
--
-- WHAT IT DESTROYS: the record of every notice sent, or not sent, to a personal address, and the moment from which
-- notices went. The notices themselves are not touched: they stay in each person's EduRankAI account, and those
-- already delivered stay in the personal mailboxes they reached.
--
-- WHAT IT DOES NOT BREAK: no other table refers to the record, and the copies of mail, their addresses, their
-- record and their settings stay as they are, less the one column. With them gone no notice is sent, exactly as
-- before Create module tables was pressed. Turn the switch "Mail: notices to personal addresses" off first.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the record of notices to personal addresses.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS mail_personal_notices;
  ALTER TABLE IF EXISTS mail_personal_copy_settings DROP COLUMN IF EXISTS notices_from;
  RAISE NOTICE 'Dropped mail_personal_notices and the column mail_personal_copy_settings.notices_from.';
END $$;

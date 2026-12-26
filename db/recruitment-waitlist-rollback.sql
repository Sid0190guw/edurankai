-- db/recruitment-waitlist-rollback.sql — UNDO db/recruitment-waitlist-schema.sql.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statement is inside a DO block guarded by a
-- boolean that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block
-- alone. Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every waitlist entry, waiting or closed: which application waited for which role,
-- in what order, who added it, and who took it off and why. The table is its own history: nothing
-- about a waitlist is written into the vacancy history (recruit_vacancy_events). audit_log keeps a
-- 'recruitment.waitlist.add' or 'recruitment.waitlist.remove' row for each place added or taken off by
-- a person, with the application and the role, and an offer that closed a place says so on its own
-- audit row (waitlistClosed), so who did what remains evidenced there; the order and the notes do not.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one. With it gone, the offer pages and the
-- vacancy desks say the waitlist is not set up, and nobody can be put on one; offers, applications and
-- the careers pages carry on unchanged. An offer issued afterwards finds no waitlist and closes nothing.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the recruitment waitlist.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS recruit_waitlist;
  RAISE NOTICE 'Dropped recruit_waitlist.';
END $$;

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
-- a person, and a 'recruitment.waitlist.apply' row for each place Apply made, each with the application
-- and the role, and an offer that closed a place says so on its own
-- audit row (waitlistClosed), so who did what remains evidenced there; the order and the notes do not.
--
-- WHAT IT DOES NOT BREAK: no other table refers to this one. With it gone, the offer pages and the
-- vacancy desks say the waitlist is not set up, and nobody can be put on one; offers, applications and
-- the careers pages carry on unchanged. An offer issued afterwards finds no waitlist and closes nothing.
-- Apply then adds no place either: an application is stored as before, and nobody is told of a place.
--
-- TO STOP THE PLACES APPLY MAKES, do not run this: turn the site switch "Recruitment: seats on the
-- careers pages" off at /admin/feature-flags. That one switch does both, so it also takes the seat
-- numbers off the careers pages; nothing stops the places alone. The places already made stay, each
-- marked source 'apply' with no actor, and a person takes them off the waitlist with a reason like any
-- other. The two columns the 2026-12-27 shape changed (added_by_user_id may be empty, `source` added)
-- are left as they are: making the actor required again would fail on those places, and every reader
-- works on either shape.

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

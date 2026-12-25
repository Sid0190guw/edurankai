-- db/recruitment-rollback.sql — UNDO db/recruitment-schema.sql.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statement is inside a DO block guarded by a
-- boolean that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block
-- alone. Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every recorded confirmation (who confirmed the work, supervision, budget,
-- compliance or lawful basis of each vacancy, and when) and every vacancy event (who paused, closed,
-- reopened, resized or held each vacancy, and why). audit_log keeps its own 'recruitment.*' and
-- 'role.status' entries, so the decisions remain evidenced there, but this history does not.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these two. With them gone, the seats page and the
-- recruitment desk say the records are not set up; the careers pages, applications and offers carry
-- on unchanged, because none of them reads either table. If the site switch
-- recruitmentPublicationGate is on, turn it off first: with no confirmations to read, every publish
-- would be refused.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the recruitment tables.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS recruit_confirmations;
  DROP TABLE IF EXISTS recruit_vacancy_events;
  RAISE NOTICE 'Dropped recruit_confirmations and recruit_vacancy_events.';
END $$;

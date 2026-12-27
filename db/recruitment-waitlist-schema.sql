-- db/recruitment-waitlist-schema.sql — RECRUITMENT: THE WAITLIST OF A VACANCY WHOSE EVERY SEAT IS HELD.
--
-- SAFE TO RUN ON PRODUCTION. Every statement is CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT
-- EXISTS, ADD COLUMN IF NOT EXISTS or a DROP NOT NULL. It drops nothing and rewrites no row. Running it
-- twice does nothing the second time.
--
-- RUN IT YOURSELF, or press Create module tables on /admin/setup, which sends the same statements
-- (src/lib/recruitment/waitlist.ts, ensureWaitlistSchema; the row is called recruitment-waitlist).
-- Nothing in the build connects to the production database. To undo it, see
-- db/recruitment-waitlist-rollback.sql.
--
-- WHAT THE TABLE HOLDS
--
--   recruit_waitlist   One application waiting for one role, in the order it was added, with who added
--                      it and an optional note. Closed, never deleted: status becomes 'offered' when an
--                      offer letter is issued to that application, or 'removed' by a person with a
--                      reason. A partial unique index keeps one waiting entry per application and role.
--                      `source` says who made the place: 'staff' (a person on an offer page) or 'apply'
--                      (Apply, when every seat was held). A place Apply made has no actor, because
--                      nobody on the staff acted, so added_by_user_id may be empty.
--
-- No foreign keys, as with this project's other self-created tables: the record of who waited, and
-- why they stopped, must not disappear because a role or an application row was archived.
--
-- A TABLE MADE BEFORE 2026-12-27 has the first shape (the actor required, no source). The two ALTER
-- statements bring it to this one, and every place already there gets 'staff'. They change nothing
-- on a table that already has this shape. Until they have run, Apply adds no place.

CREATE TABLE IF NOT EXISTS recruit_waitlist (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id            UUID NOT NULL,
  application_id     UUID NOT NULL,
  status             VARCHAR(12) NOT NULL DEFAULT 'waiting',
  note               TEXT,
  added_by_user_id   UUID,
  added_by_name      VARCHAR(200),
  added_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at          TIMESTAMPTZ,
  closed_by_user_id  UUID,
  closed_by_name     VARCHAR(200),
  close_reason       TEXT,
  source             VARCHAR(12) NOT NULL DEFAULT 'staff'
);
ALTER TABLE recruit_waitlist ALTER COLUMN added_by_user_id DROP NOT NULL;
ALTER TABLE recruit_waitlist ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'staff';
CREATE UNIQUE INDEX IF NOT EXISTS recruit_waitlist_waiting_uq
  ON recruit_waitlist (role_id, application_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS recruit_waitlist_role_idx
  ON recruit_waitlist (role_id, status, added_at);

-- POSTCONDITION. Every column must say true. If one says false, that part was not made on the
-- database this ran against, whatever the client printed above.
SELECT 'recruit_waitlist' AS table_name,
       to_regclass('public.recruit_waitlist') IS NOT NULL AS present,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'recruit_waitlist' AND column_name = 'source') AS has_source,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'recruit_waitlist' AND column_name = 'added_by_user_id'
                  AND is_nullable = 'YES') AS actor_may_be_empty;

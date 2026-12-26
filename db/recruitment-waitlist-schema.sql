-- db/recruitment-waitlist-schema.sql — RECRUITMENT: THE WAITLIST OF A VACANCY WHOSE EVERY SEAT IS HELD.
--
-- SAFE TO RUN ON PRODUCTION. Every statement is CREATE TABLE IF NOT EXISTS or CREATE INDEX IF NOT
-- EXISTS. It creates nothing that exists, drops nothing and rewrites no row. Running it twice does
-- nothing the second time.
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
--
-- No foreign keys, as with this project's other self-created tables: the record of who waited, and
-- why they stopped, must not disappear because a role or an application row was archived.

CREATE TABLE IF NOT EXISTS recruit_waitlist (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id            UUID NOT NULL,
  application_id     UUID NOT NULL,
  status             VARCHAR(12) NOT NULL DEFAULT 'waiting',
  note               TEXT,
  added_by_user_id   UUID NOT NULL,
  added_by_name      VARCHAR(200),
  added_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at          TIMESTAMPTZ,
  closed_by_user_id  UUID,
  closed_by_name     VARCHAR(200),
  close_reason       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS recruit_waitlist_waiting_uq
  ON recruit_waitlist (role_id, application_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS recruit_waitlist_role_idx
  ON recruit_waitlist (role_id, status, added_at);

-- POSTCONDITION. The row must say true. If it says false, the table was not created on the database
-- this ran against, whatever the client printed above.
SELECT 'recruit_waitlist' AS table_name, to_regclass('public.recruit_waitlist') IS NOT NULL AS present;

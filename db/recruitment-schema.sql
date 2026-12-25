-- db/recruitment-schema.sql — RECRUITMENT: CONFIRMATIONS AND VACANCY EVENTS.
--
-- SAFE TO RUN ON PRODUCTION. Every statement is CREATE TABLE IF NOT EXISTS or CREATE INDEX IF NOT
-- EXISTS. It creates nothing that exists, drops nothing and rewrites no row. Running it twice does
-- nothing the second time.
--
-- RUN IT YOURSELF, or press Create module tables on /admin/setup, which sends the same statements
-- (src/lib/recruitment/store.ts, ensureRecruitmentSchema). Nothing in the build connects to the
-- production database. To undo it, see db/recruitment-rollback.sql.
--
-- WHAT THE TABLES HOLD
--
--   recruit_confirmations   A named person confirmed that the work exists, that a supervisor is
--                           assigned, that the budget is approved, that the terms comply, or why an
--                           unpaid placement is lawful. note is NOT NULL: a confirmation is only as
--                           good as what it rests on. Revoked, never deleted.
--   recruit_vacancy_events  Each change to a vacancy, with who, when, from and to, and the reason.
--                           Append-only: nothing updates or deletes a row.
--
-- No foreign keys, as with this project's other self-created tables: a record of who confirmed or
-- closed what must not disappear because a role row was archived.

CREATE TABLE IF NOT EXISTS recruit_confirmations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id               UUID NOT NULL,
  kind                  VARCHAR(20) NOT NULL,
  note                  TEXT NOT NULL,
  confirmed_by_user_id  UUID NOT NULL,
  confirmed_by_name     VARCHAR(200),
  confirmed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at            TIMESTAMPTZ,
  revoked_by_user_id    UUID,
  revoked_by_name       VARCHAR(200),
  revoke_reason         TEXT
);
CREATE INDEX IF NOT EXISTS recruit_confirmations_role_idx
  ON recruit_confirmations (role_id, kind, confirmed_at DESC);

CREATE TABLE IF NOT EXISTS recruit_vacancy_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id         UUID NOT NULL,
  kind            VARCHAR(30) NOT NULL,
  reason          TEXT,
  actor_user_id   UUID,
  actor_name      VARCHAR(200),
  from_status     VARCHAR(20),
  to_status       VARCHAR(20),
  headcount_from  INT,
  headcount_to    INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS recruit_vacancy_events_role_idx
  ON recruit_vacancy_events (role_id, created_at DESC);

-- POSTCONDITION. Both rows must say true. If either says false, the tables were not created on the
-- database this ran against, whatever the client printed above.
SELECT 'recruit_confirmations' AS table_name, to_regclass('public.recruit_confirmations') IS NOT NULL AS present
UNION ALL
SELECT 'recruit_vacancy_events', to_regclass('public.recruit_vacancy_events') IS NOT NULL;

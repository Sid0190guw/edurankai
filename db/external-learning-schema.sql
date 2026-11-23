-- External learning library (src/lib/external-learning.ts, EXTERNAL_LEARNING_DDL). Additive: CREATE TABLE /
-- INDEX IF NOT EXISTS only, no REFERENCES. Normally created by "Create module tables" on /admin/setup.
-- By hand: psql -v ON_ERROR_STOP=1 -f db/external-learning-schema.sql

CREATE TABLE IF NOT EXISTS xl_resources (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  url           TEXT NOT NULL UNIQUE,
  provider_host TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'course',
  description   TEXT,
  level         TEXT,
  est_hours     NUMERIC(6,1),
  access_note   TEXT,
  status        TEXT NOT NULL DEFAULT 'enabled',
  created_by    UUID,
  created_name  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS xl_paths (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  description   TEXT,
  kind          TEXT NOT NULL DEFAULT 'path',
  audience      TEXT NOT NULL DEFAULT 'members',
  department_id UUID,
  status        TEXT NOT NULL DEFAULT 'enabled',
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS xl_path_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id        UUID NOT NULL,
  resource_id    UUID NOT NULL,
  position       INT NOT NULL DEFAULT 0,
  required       BOOLEAN NOT NULL DEFAULT true,
  assessment_url TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS xl_path_items_uniq ON xl_path_items (path_id, resource_id);
CREATE TABLE IF NOT EXISTS xl_path_members (
  path_id   UUID NOT NULL,
  user_id   UUID NOT NULL,
  added_by  UUID,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (path_id, user_id)
);
CREATE TABLE IF NOT EXISTS xl_progress (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL,
  resource_id   UUID NOT NULL,
  state         TEXT NOT NULL DEFAULT 'started',
  evidence_url  TEXT,
  note          TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  verified_by   UUID,
  verified_name TEXT,
  verified_at   TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, resource_id)
);
CREATE TABLE IF NOT EXISTS xl_exclusions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_text  TEXT NOT NULL UNIQUE,
  reason      TEXT NOT NULL,
  created_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

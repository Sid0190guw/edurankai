-- Additional roles (src/lib/hr/additional-roles.ts, ADDITIONAL_ROLES_DDL): one person contributing in more
-- than one area. Additive: CREATE TABLE / INDEX IF NOT EXISTS only. Normally created by "Create module
-- tables" on /admin/setup. By hand: psql -v ON_ERROR_STOP=1 -f db/hr-additional-roles-schema.sql

CREATE TABLE IF NOT EXISTS hr_additional_roles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id     UUID NOT NULL,
  title           TEXT NOT NULL,
  team            TEXT,
  start_date      DATE NOT NULL,
  end_date        DATE,
  status          TEXT NOT NULL DEFAULT 'active',
  note            TEXT,
  created_by      UUID,
  created_by_name TEXT,
  ended_by_name   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_additional_roles_emp_idx ON hr_additional_roles (employee_id, start_date DESC);

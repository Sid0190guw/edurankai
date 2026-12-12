-- Conduct flags and formal warnings. Additive, safe to run twice.
-- "Create module tables" on /admin/setup runs the same statements.
-- By hand: psql -v ON_ERROR_STOP=1 -f db/hr-conduct-schema.sql

CREATE TABLE IF NOT EXISTS hr_employee_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  breach_type VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  action_taken TEXT,
  flagged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  flagged_by_name VARCHAR(200),
  is_escalation BOOLEAN NOT NULL DEFAULT false,
  escalated_from_count INT,
  appeal_status VARCHAR(20),
  appeal_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_flags_emp_idx ON hr_employee_flags (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_flags_level_idx ON hr_employee_flags (level, created_at DESC);

CREATE TABLE IF NOT EXISTS hr_conduct_notices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref               TEXT NOT NULL UNIQUE,
  employee_id       UUID NOT NULL,
  flag_id           UUID,
  kind              TEXT NOT NULL,
  breach_type       TEXT NOT NULL,
  subject           TEXT NOT NULL,
  what_happened     TEXT NOT NULL,
  what_must_change  TEXT NOT NULL,
  change_by         DATE,
  status            TEXT NOT NULL DEFAULT 'issued',
  issued_by         UUID,
  issued_by_name    TEXT NOT NULL,
  issued_by_title   TEXT,
  issued_on         DATE NOT NULL DEFAULT CURRENT_DATE,
  read_at           TIMESTAMPTZ,
  acknowledged_at   TIMESTAMPTZ,
  reply             TEXT,
  replied_at        TIMESTAMPTZ,
  appeal            TEXT,
  appealed_at       TIMESTAMPTZ,
  appeal_outcome    TEXT,
  appeal_reason     TEXT,
  appeal_decided_by UUID,
  appeal_decided_by_name TEXT,
  appeal_decided_at TIMESTAMPTZ,
  withdrawn_reason  TEXT,
  withdrawn_by_name TEXT,
  withdrawn_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_conduct_emp_idx ON hr_conduct_notices (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_conduct_open_idx ON hr_conduct_notices (status, created_at DESC);

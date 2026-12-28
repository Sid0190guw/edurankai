-- db/hr-partner-register.sql
-- Directive XXIII, slice J1: the HR partner register, one table.
--
-- WHAT IT DOES. Creates hr_partner_assignments, where the HR desk records who is the primary, the
-- secondary and the escalation HR partner for a department, a team or one person, shared or dedicated,
-- from a first day and until a last day, and three indexes: one that allows a single open-ended row per
-- scope and role, and two for reading.
--
-- WHAT IT DOES NOT DO. It changes nothing anybody can open. An HR partner is information: the helpdesk
-- and the onboarding journey route by the organisation graph's approval-owner edges, and the register
-- writes none (Directive XXIII owner decision 1). It touches no other table and writes no row.
--
-- The "Create module tables" button on /admin/setup creates the same table and is the easier way: this
-- file is for a paste into the SQL editor, as one block. It is idempotent: running it twice does
-- nothing the second time. To undo it, see db/hr-partner-register-rollback.sql.
--
-- Kept byte for byte in step with HR_PARTNER_DDL in src/lib/hr/partner-schema.ts by
-- src/lib/hr/partner-schema-sync.test.ts. Edit partner-schema.ts and regenerate; never edit the
-- generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
CREATE TABLE IF NOT EXISTS hr_partner_assignments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type          TEXT NOT NULL,
  scope_id            TEXT NOT NULL,
  role                TEXT NOT NULL,
  partner_employee_id UUID NOT NULL,
  coverage            TEXT NOT NULL DEFAULT 'shared',
  effective_from      DATE NOT NULL,
  effective_until     DATE,
  status              TEXT NOT NULL DEFAULT 'active',
  note                TEXT,
  created_by          UUID,
  created_by_name     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_by            UUID,
  ended_by_name       TEXT,
  ended_at            TIMESTAMPTZ,
  end_reason          TEXT,
  revoked_by          UUID,
  revoked_by_name     TEXT,
  revoked_at          TIMESTAMPTZ,
  revoke_reason       TEXT,
  CONSTRAINT hr_partner_assignments_range CHECK (effective_until IS NULL OR effective_until >= effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_partner_one_open_uq
  ON hr_partner_assignments (scope_type, scope_id, role)
  WHERE status = 'active' AND effective_until IS NULL;
CREATE INDEX IF NOT EXISTS hr_partner_scope_idx
  ON hr_partner_assignments (scope_type, scope_id, status, effective_from);
CREATE INDEX IF NOT EXISTS hr_partner_partner_idx
  ON hr_partner_assignments (partner_employee_id, status);

// src/lib/hr/partner-schema.ts — THE HR PARTNER REGISTER'S ONE TABLE (Directive XXIII slice J1).
//
// Created by "Create module tables" on /admin/setup (the 'hr-partner-register' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/hr-partner-register.sql; the two are compared byte for
// byte by src/lib/hr/partner-schema-sync.test.ts. Request-time DDL is off in production, so until one of
// them runs the register says it is not set up and the portal shows no partner card.
// db/hr-partner-register-rollback.sql undoes it.
//
// THE TABLE, read as a sentence: from effective_from (and until effective_until, both days inclusive)
// partner_employee_id is the <role> HR partner for <scope_type> scope_id, shared or dedicated.
//
//   scope_type   'person' | 'team' | 'department'. scope_id is TEXT: an hr_employees id, an org_teams
//                id, or a departments id, which is a slug in one schema file and a uuid in the other.
//                Stored lower-cased; never cast to uuid.
//   role         'primary' | 'secondary' | 'escalation'.
//   coverage     'shared' | 'dedicated'.
//   status       'active', or 'revoked' for a row withdrawn as entered in error, which then counts on
//                no day. Ending an assignment sets effective_until and leaves it 'active', so the past
//                still answers "who was their partner on 12 March".
//
// No CHECK on the four vocabularies, as in the organisation graph's tables: this project has no
// migration runner, and a CHECK cannot be widened by an IF NOT EXISTS statement. They are enforced in
// src/lib/hr/partner-rule.ts. No foreign keys: a closed employee record must not take its history
// with it, and the hr_* tables already work this way.
//
// ONE OPEN-ENDED ROW PER SCOPE AND ROLE, by a partial unique index. The writer ends or withdraws the
// rows already there in the same transaction as the insert, so two people naming a partner for the
// same scope at the same moment cannot both succeed: the second insert is refused and nothing of it
// is kept. Written without backticks: the block below is a template literal.
import { ensureBatch } from '@/lib/ensure-once';

export const HR_PARTNER_SCHEMA_KEY = 'hr_partner_register_v1';

export const HR_PARTNER_TABLE = 'hr_partner_assignments';

const HR_PARTNER_DDL = `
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
`;

/** The column list, for the sync test and any reader that names them. */
export const HR_PARTNER_COLUMNS: readonly string[] = Object.freeze([
  'id', 'scope_type', 'scope_id', 'role', 'partner_employee_id', 'coverage', 'effective_from', 'effective_until',
  'status', 'note', 'created_by', 'created_by_name', 'created_at', 'ended_by', 'ended_by_name', 'ended_at',
  'end_reason', 'revoked_by', 'revoked_by_name', 'revoked_at', 'revoke_reason',
]);

/**
 * Create the table and its three indexes if they are absent. A no-op in production, where
 * request-time DDL is off: there the button or the hand-run file creates them.
 */
export function ensureHrPartnerSchema(): Promise<void> {
  return ensureBatch(HR_PARTNER_SCHEMA_KEY, HR_PARTNER_DDL);
}

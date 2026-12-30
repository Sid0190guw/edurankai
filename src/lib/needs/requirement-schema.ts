// src/lib/needs/requirement-schema.ts — THE REQUIREMENT REGISTRY'S THREE TABLES (Directive XXIII slice N1).
//
// Created by "Create module tables" on /admin/setup (the 'requirement-registry' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/requirement-registry.sql; the two are compared byte for
// byte by src/lib/needs/requirement-schema-sync.test.ts. Request-time DDL is off in production, so until
// one of them runs the registry says it is not set up. db/requirement-registry-rollback.sql undoes it.
//
// org_requirements, one row per requirement, read as a sentence: <category> is needed for <unit_kind>
// unit_id; it is <status>; accountable_employee_id answers for it and looks at it again by
// next_review_on; when it closes, outcome_kind and outcome say how it ended.
//
//   category, unit_kind, origin_kind, urgency, status, outcome_kind: vocabularies in
//                src/lib/needs/requirement-rule.ts. No CHECK on them, as in the organisation graph's
//                tables: this project has no migration runner, and a CHECK cannot be widened by an IF NOT
//                EXISTS statement.
//   unit_id      TEXT: an hr_employees, org_positions, org_teams or projects id, a departments id (a short
//                key or a uuid), or 'organisation'. Never cast to uuid.
//   route        the authorities the route found when it was raised (or found again), as JSON: who, for
//                which kind, or why nobody. The people on it may see the requirement.
//   version      raised by one on every change, so a change made from a page that was out of date is
//                refused instead of overwriting the one in between.
//
// TWO RULES THE TABLE ITSELF KEEPS (XXIII-20): an active requirement (anything but rejected or closed)
// has a person accountable and a next review date; a closed one has its outcome. The rule file keeps
// them too; the CHECKs mean a hand edit or a bug cannot leave a requirement with nobody behind it.
//
// org_requirement_events, the history (XXIII-19): one row per change, numbered from 1 per requirement,
// with who made it, in which capacity, what changed and why. Nothing updates or deletes a row of it.
//
// org_requirement_links, the records of other registers that hold the same need (a hiring requisition,
// a purchase request, a support ticket, a development plan). One record links to one requirement at a
// time, by a partial unique index, so a need is never recorded twice. Unlinking keeps the row, marked.
//
// No foreign keys: a closed employee record must not take a requirement's history with it, and the hr_*
// tables already work this way. Written without backticks: the block below is a template literal.
//
// KEPT PRIVATE (the last statement). Supabase gives its public data API every new table. The site does not
// use that API, and these tables hold what people say about each other's needs. So row security is turned
// on and every privilege is taken from the two API roles, when they exist, as db/december-2026-missing-
// tables.sql does, on the three tables and on the sequence that numbers the requirements. The site
// connects as the tables' owner, which row security does not bind (FORCE is not used). Row security is
// switched on only where it is off, so pressing the setup button again locks nothing; each REVOKE is
// idempotent.
import { ensureBatch } from '@/lib/ensure-once';

export const REQUIREMENT_SCHEMA_KEY = 'requirement_registry_v1';

export const REQUIREMENT_TABLES: readonly string[] = Object.freeze(['org_requirements', 'org_requirement_events', 'org_requirement_links']);

const REQUIREMENT_DDL = `
CREATE TABLE IF NOT EXISTS org_requirements (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_no                  BIGSERIAL,
  category                TEXT NOT NULL,
  unit_kind               TEXT NOT NULL,
  unit_id                 TEXT NOT NULL,
  unit_name               TEXT,
  unit_department_id      TEXT,
  origin_kind             TEXT NOT NULL,
  origin_engine           TEXT,
  raised_by_user_id       UUID,
  raised_by_employee_id   UUID,
  raised_by_name          TEXT,
  title                   TEXT NOT NULL,
  current_situation       TEXT NOT NULL,
  desired_outcome         TEXT NOT NULL,
  evidence                TEXT,
  urgency                 TEXT NOT NULL,
  expected_impact         TEXT,
  recommended_action      TEXT,
  alternatives            TEXT,
  required_resources      TEXT,
  required_approvals      TEXT,
  estimated_duration_days INT,
  estimated_cost          NUMERIC(15,2),
  cost_currency           TEXT,
  confidence              NUMERIC(4,3),
  uncertainty             TEXT,
  status                  TEXT NOT NULL DEFAULT 'proposed',
  accountable_employee_id UUID,
  assignee_employee_id    UUID,
  next_review_on          DATE,
  route                   JSONB NOT NULL DEFAULT '[]'::jsonb,
  route_note              TEXT,
  outcome_kind            TEXT,
  outcome                 TEXT,
  closed_at               TIMESTAMPTZ,
  closed_by_user_id       UUID,
  version                 INT NOT NULL DEFAULT 1,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT org_requirements_active_ck CHECK (status IN ('rejected', 'closed') OR (accountable_employee_id IS NOT NULL AND next_review_on IS NOT NULL)),
  CONSTRAINT org_requirements_closed_ck CHECK (status <> 'closed' OR (outcome_kind IS NOT NULL AND outcome IS NOT NULL)),
  CONSTRAINT org_requirements_amounts_ck CHECK ((estimated_cost IS NULL OR estimated_cost >= 0) AND (estimated_duration_days IS NULL OR estimated_duration_days > 0) AND (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)))
);
CREATE UNIQUE INDEX IF NOT EXISTS org_requirements_ref_uq
  ON org_requirements (ref_no);
CREATE INDEX IF NOT EXISTS org_requirements_review_idx
  ON org_requirements (status, next_review_on);
CREATE INDEX IF NOT EXISTS org_requirements_accountable_idx
  ON org_requirements (accountable_employee_id, status);
CREATE INDEX IF NOT EXISTS org_requirements_assignee_idx
  ON org_requirements (assignee_employee_id, status);
CREATE INDEX IF NOT EXISTS org_requirements_raiser_idx
  ON org_requirements (raised_by_employee_id, created_at);
CREATE INDEX IF NOT EXISTS org_requirements_unit_idx
  ON org_requirements (unit_kind, unit_id, status);
CREATE TABLE IF NOT EXISTS org_requirement_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id    UUID NOT NULL,
  seq               INT NOT NULL,
  action            TEXT NOT NULL,
  from_status       TEXT,
  to_status         TEXT,
  actor_user_id     UUID,
  actor_employee_id UUID,
  actor_name        TEXT,
  acted_as          TEXT,
  note              TEXT,
  changes           JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id    TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS org_requirement_events_seq_uq
  ON org_requirement_events (requirement_id, seq);
CREATE TABLE IF NOT EXISTS org_requirement_links (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id     UUID NOT NULL,
  link_kind          TEXT NOT NULL,
  link_id            UUID NOT NULL,
  status             TEXT NOT NULL DEFAULT 'active',
  linked_by_user_id  UUID,
  linked_by_name     TEXT,
  linked_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_by_user_id UUID,
  removed_by_name    TEXT,
  removed_at         TIMESTAMPTZ,
  removed_reason     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS org_requirement_links_one_uq
  ON org_requirement_links (link_kind, link_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS org_requirement_links_req_idx
  ON org_requirement_links (requirement_id, status);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
  seq      TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_requirements', 'org_requirement_events', 'org_requirement_links'] LOOP
    IF to_regclass(t) IS NULL THEN
      RAISE EXCEPTION 'The table % was not created, so it cannot be kept private.', t;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass(t)) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    END IF;
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role);
      END IF;
    END LOOP;
  END LOOP;
  seq := pg_get_serial_sequence('org_requirements', 'ref_no');
  IF seq IS NOT NULL THEN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM %I', seq, api_role);
      END IF;
    END LOOP;
  END IF;
END
$$;
`;

/** The column lists, for the sync test and any reader that names them. */
export const REQUIREMENT_COLUMNS: readonly string[] = Object.freeze([
  'id', 'ref_no', 'category', 'unit_kind', 'unit_id', 'unit_name', 'unit_department_id', 'origin_kind', 'origin_engine',
  'raised_by_user_id', 'raised_by_employee_id', 'raised_by_name', 'title', 'current_situation', 'desired_outcome', 'evidence',
  'urgency', 'expected_impact', 'recommended_action', 'alternatives', 'required_resources', 'required_approvals',
  'estimated_duration_days', 'estimated_cost', 'cost_currency', 'confidence', 'uncertainty', 'status',
  'accountable_employee_id', 'assignee_employee_id', 'next_review_on', 'route', 'route_note', 'outcome_kind', 'outcome',
  'closed_at', 'closed_by_user_id', 'version', 'created_at', 'updated_at',
]);
export const REQUIREMENT_EVENT_COLUMNS: readonly string[] = Object.freeze([
  'id', 'requirement_id', 'seq', 'action', 'from_status', 'to_status', 'actor_user_id', 'actor_employee_id', 'actor_name',
  'acted_as', 'note', 'changes', 'correlation_id', 'created_at',
]);
export const REQUIREMENT_LINK_COLUMNS: readonly string[] = Object.freeze([
  'id', 'requirement_id', 'link_kind', 'link_id', 'status', 'linked_by_user_id', 'linked_by_name', 'linked_at',
  'removed_by_user_id', 'removed_by_name', 'removed_at', 'removed_reason',
]);

/**
 * Create the three tables and their indexes if they are absent, then keep them private (the last
 * statement). A no-op in production, where request-time DDL is off: there the button or the hand-run
 * file creates them.
 */
export function ensureRequirementSchema(): Promise<void> {
  return ensureBatch(REQUIREMENT_SCHEMA_KEY, REQUIREMENT_DDL);
}

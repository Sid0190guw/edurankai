-- db/requirement-registry.sql
-- Directive XXIII, slice N1: the requirement registry, three tables.
--
-- WHAT IT DOES. Creates org_requirements, one row for each requirement of the organisation or of a person
-- in it (more people, a skill, a resource, money, a safeguard), with what it is about, where it came
-- from, who is accountable for it and when it is looked at again; org_requirement_events, its history,
-- one row per change; and org_requirement_links, the records of other registers (a hiring requisition, a
-- purchase request, a support ticket, a development plan) that hold the same need, one requirement per
-- record. And their indexes. Then it turns on row security for the three tables and takes every privilege
-- on them, and on the sequence that numbers the requirements, from the two public-API roles (anon and
-- authenticated), where those roles exist: the site does not use that API, and connects as the tables'
-- owner, which row security does not bind.
--
-- WHAT IT DOES NOT DO. It changes nothing anybody can open anywhere else. It touches no other table,
-- writes no row, and writes no edge of the organisation graph: a requirement is routed by reading the
-- graph, never by changing it.
--
-- The "Create module tables" button on /admin/setup creates the same tables and is the easier way: this
-- file is for a paste into the SQL editor, as one block. It is idempotent: running it twice does nothing
-- the second time. To undo it, see db/requirement-registry-rollback.sql.
--
-- Kept byte for byte in step with REQUIREMENT_DDL in src/lib/needs/requirement-schema.ts by
-- src/lib/needs/requirement-schema-sync.test.ts. Edit requirement-schema.ts and regenerate; never edit
-- the generated block below on its own.
-- >>> BEGIN GENERATED DDL <<<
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

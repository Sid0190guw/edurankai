-- db/requirement-registry-rollback.sql — UNDO THE REQUIREMENT REGISTRY'S TABLES.
--
-- The requirement registry (Directive XXIII slice N1) creates org_requirements, org_requirement_events and
-- org_requirement_links through Create module tables on /admin/setup (src/lib/needs/requirement-schema.ts,
-- ensureRequirementSchema; the row is requirement-registry) or db/requirement-registry.sql. This is its
-- reverse script, which every new table ships with.
--
-- WHO RUNS THIS: the owner, deliberately. Nothing in the application runs it.
--
-- NOTHING IN THIS FILE RUNS BY ACCIDENT. The only statements are inside a DO block guarded by a boolean
-- that is FALSE. To run it, change `confirm boolean := FALSE;` to TRUE and execute that block alone.
-- Pasting the whole file as it is executes nothing.
--
-- WHAT IT DESTROYS: every requirement, its whole history and its links, with who raised, changed,
-- decided and closed each one and why. audit_log keeps its own 'requirement.*' lines, and the decision
-- registry keeps any decision recorded there.
--
-- WHAT IT DOES NOT BREAK: no other table refers to these, and nothing else was changed by them. With them
-- gone, /portal/employee/requirements says the registry is not set up, exactly as before Create module
-- tables was pressed.

DO $$
DECLARE
  confirm boolean := FALSE;
BEGIN
  IF NOT confirm THEN
    RAISE NOTICE 'Nothing done. Set confirm := TRUE in this block to drop the requirement registry.';
    RETURN;
  END IF;
  DROP TABLE IF EXISTS org_requirement_links;
  DROP TABLE IF EXISTS org_requirement_events;
  DROP TABLE IF EXISTS org_requirements;
  RAISE NOTICE 'Dropped org_requirement_links, org_requirement_events and org_requirements.';
END $$;

// src/lib/task-work-time-schema.ts — WHERE THE TIME WORKED ON A TASK IS KEPT.
//
// Created by "Create module tables" on /admin/setup (the 'task-work-time' entry in src/lib/bootstrap-modules.ts)
// or a paste of db/task-work-time.sql; the two are compared byte for byte by
// src/lib/task-work-time-schema-sync.test.ts. Request-time DDL is off in production, so until one of them runs,
// a task's page says recording time worked is not switched on yet and nothing else changes.
// db/task-work-time-rollback.sql undoes it.
//
//   employee_task_time_entries        one row for every stretch of time somebody recorded on a task, in their
//                                     own name: by a timer (source 'timer', both ends the database's clock) or
//                                     by hand (source 'hand', a span they typed, with an optional note). A
//                                     timer's row has no end and no length while it runs. worked_us is the
//                                     length in whole microseconds, written with the end. recorded_at is when
//                                     the row was written, which for a hand entry is when it was typed in. A
//                                     mistake is voided, with who, when and why, and the row stays: nothing is
//                                     edited and nothing is deleted.
//   ..._one_running_uq                at most one running timer per person, on any task, held by the database
//                                     itself: two timers started at the same moment cannot both run.
//   ..._task_idx                      a task's entries, newest first.
//   ..._user_idx                      a person's entries in time order, for the check that nobody records the
//                                     same stretch of time twice.
//
// The reference to employee_tasks cascades, as the record of the time allowed's does: an entry has no meaning
// without its task, and tasks are archived here, never deleted. No CHECK, for the reason
// src/lib/task-duration-schema.ts gives: src/lib/task-work-time-rule.ts and the writers in
// src/lib/employee-tasks.ts hold the rules. The one rule the database holds is the unique index, because only
// the database can hold it against two timers started at once. Written without backticks: the block below is a
// template literal.
//
// KEPT PRIVATE (the last statement), as the requests for more time are: row security on where it is off, and
// every privilege taken from the two API roles, which the site does not use. A note on an entry is the person's
// own words; the engine returns entries only to the person who recorded them and to the people who govern the
// task.
import { ensureBatch } from '@/lib/ensure-once';

export const TASK_WORK_TIME_SCHEMA_KEY = 'task_work_time_v1';

export const TASK_WORK_TIME_TABLES: readonly string[] = Object.freeze(['employee_task_time_entries']);

/** The columns of employee_task_time_entries, in the order they are created. */
export const TASK_WORK_TIME_COLUMNS: readonly string[] = Object.freeze([
  'id', 'task_id', 'user_id', 'source', 'started_at', 'ended_at', 'worked_us', 'note', 'recorded_at',
  'voided_at', 'voided_by_user_id', 'void_reason',
]);

const TASK_WORK_TIME_DDL = `
CREATE TABLE IF NOT EXISTS employee_task_time_entries (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id            UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL,
  source             TEXT NOT NULL,
  started_at         TIMESTAMPTZ NOT NULL,
  ended_at           TIMESTAMPTZ,
  worked_us          BIGINT,
  note               TEXT,
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  voided_at          TIMESTAMPTZ,
  voided_by_user_id  UUID,
  void_reason        TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_entries_one_running_uq
  ON employee_task_time_entries (user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS employee_task_time_entries_task_idx
  ON employee_task_time_entries (task_id, started_at DESC);
CREATE INDEX IF NOT EXISTS employee_task_time_entries_user_idx
  ON employee_task_time_entries (user_id, started_at);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_task_time_entries'] LOOP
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
END
$$;
`;

/**
 * Create the entries table and its three indexes if they are absent, then keep the table private. A no-op in
 * production, where request-time DDL is off: there the button or the hand-run file does it.
 */
export function ensureTaskWorkTimeSchema(): Promise<void> {
  return ensureBatch(TASK_WORK_TIME_SCHEMA_KEY, TASK_WORK_TIME_DDL);
}

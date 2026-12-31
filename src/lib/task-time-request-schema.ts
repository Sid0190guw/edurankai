// src/lib/task-time-request-schema.ts — WHERE A REQUEST FOR MORE TIME ON A TASK IS KEPT.
//
// Created by "Create module tables" on /admin/setup (the 'task-time-requests' entry in
// src/lib/bootstrap-modules.ts) or a paste of db/task-time-requests.sql; the two are compared byte for
// byte by src/lib/task-time-request-schema-sync.test.ts. Request-time DDL is off in production, so until
// one of them runs, a task's page says asking for more time is not switched on yet and nothing else
// changes. db/task-time-requests-rollback.sql undoes it.
//
//   employee_task_time_requests     one row for every request for more time on a task: the time allowed
//                                   and the due date asked for (either or both), what the task carried
//                                   when it was asked (so an approval changes exactly what the request
//                                   was about, and nothing that changed since), the reason in the asker's
//                                   own words, and how it was closed: approved, declined or withdrawn, by
//                                   whom, when, and with what note. outcome and closed_at are both null
//                                   while it is open.
//   ..._one_open_uq                 at most one open request per task, held by the database itself: two
//                                   requests sent at the same moment cannot both be open.
//   ..._task_idx                    a task's requests, newest first.
//
// The reference to employee_tasks cascades, as the duration record's does: a request has no meaning
// without its task, and tasks are archived here, never deleted. No CHECK, for the reason
// src/lib/task-duration-schema.ts gives: src/lib/task-time-request-rule.ts and the writers in
// src/lib/employee-tasks.ts hold the rules. The one rule the database holds is the unique index, because
// only the database can hold it against two requests sent at once. Written without backticks: the block
// below is a template literal.
//
// KEPT PRIVATE (the last statement), as the duration record is: row security on where it is off, and
// every privilege taken from the two API roles, which the site does not use. A request's reason is the
// asker's own words and may say something personal; the engine returns it, and the decider's note, only
// to the person who asked and the people who decide it.
import { ensureBatch } from '@/lib/ensure-once';

export const TASK_TIME_REQUEST_SCHEMA_KEY = 'task_time_requests_v1';

export const TASK_TIME_REQUEST_TABLES: readonly string[] = Object.freeze(['employee_task_time_requests']);

/** The columns of employee_task_time_requests, in the order they are created. */
export const TASK_TIME_REQUEST_COLUMNS: readonly string[] = Object.freeze([
  'id', 'task_id', 'asked_by_user_id', 'asked_us', 'asked_due_on', 'from_us', 'from_exception', 'from_due_on',
  'reason', 'asked_at', 'outcome', 'closed_by_user_id', 'closed_at', 'closing_note',
]);

const TASK_TIME_REQUEST_DDL = `
CREATE TABLE IF NOT EXISTS employee_task_time_requests (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id            UUID NOT NULL REFERENCES employee_tasks(id) ON DELETE CASCADE,
  asked_by_user_id   UUID NOT NULL,
  asked_us           BIGINT,
  asked_due_on       DATE,
  from_us            BIGINT,
  from_exception     TEXT,
  from_due_on        DATE,
  reason             TEXT NOT NULL,
  asked_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  outcome            TEXT,
  closed_by_user_id  UUID,
  closed_at          TIMESTAMPTZ,
  closing_note       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_task_time_requests_one_open_uq
  ON employee_task_time_requests (task_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS employee_task_time_requests_task_idx
  ON employee_task_time_requests (task_id, asked_at DESC);
DO $$
DECLARE
  t        TEXT;
  api_role TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_task_time_requests'] LOOP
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
 * Create the request table and its two indexes if they are absent, then keep the table private. A no-op
 * in production, where request-time DDL is off: there the button or the hand-run file does it.
 */
export function ensureTaskTimeRequestSchema(): Promise<void> {
  return ensureBatch(TASK_TIME_REQUEST_SCHEMA_KEY, TASK_TIME_REQUEST_DDL);
}

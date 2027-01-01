// src/lib/task-estimate-schema.ts — WHERE A SUGGESTED TIME IS KEPT WITH EACH SETTING OF THE TIME ALLOWED.
//
// Created by "Create module tables" on /admin/setup (the 'task-estimates' entry in src/lib/bootstrap-modules.ts)
// or a paste of db/task-estimates.sql; the two are compared byte for byte by
// src/lib/task-estimate-schema-sync.test.ts. Request-time DDL is off in production, so until one of them runs,
// every time allowed is set exactly as before, with no suggestion shown and none recorded.
// db/task-estimates-rollback.sql undoes it.
//
// SEVEN NULLABLE COLUMNS ON employee_task_duration_changes, the record of every setting of a task's time allowed
// (src/lib/task-duration-schema.ts), and nothing else. Each setting made with a suggestion carries it: the time
// suggested, the range most of the history fell in, how many finished tasks it came from, the method that made it
// (src/lib/task-estimate-rule.ts, ESTIMATE_METHOD), the department whose finished work was read, and the reason
// the person gave for a first time allowed outside that range (directive I.11.2, III.5.4). The department is kept
// as TEXT: hr_employees.department_id is a UUID in db/hr-schema.sql and a varchar slug in src/lib/db/schema.ts.
//
// No new table, so no new privacy block: the record's own block, run with the time allowed, already turned row
// security on for it and took every privilege on it from the anon and authenticated roles. It needs that record
// to exist, so it runs after task-durations; it reads the time worked (src/lib/task-work-time-schema.ts) to make a
// suggestion, so it runs after task-work-time. No reader that existed before names these columns, and the one
// that now does falls back to the columns it always read when they are absent. No CHECK, for the reason given in
// task-duration-schema.ts. Written without backticks: the block below is a template literal.
import { ensureBatch } from '@/lib/ensure-once';

export const TASK_ESTIMATE_SCHEMA_KEY = 'task_time_estimates_v1';

/** The table these columns are added to. It is created by the time allowed for a task. */
export const TASK_ESTIMATE_TABLE = 'employee_task_duration_changes';

/** The columns added, in the order they are added and the order every writer names them. */
export const TASK_ESTIMATE_COLUMNS: readonly string[] = Object.freeze([
  'suggested_us',
  'suggested_low_us',
  'suggested_high_us',
  'suggestion_tasks',
  'suggestion_method',
  'suggestion_department_id',
  'override_reason',
]);

const TASK_ESTIMATE_DDL = `
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_low_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggested_high_us BIGINT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_tasks INTEGER;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_method TEXT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS suggestion_department_id TEXT;
ALTER TABLE employee_task_duration_changes ADD COLUMN IF NOT EXISTS override_reason TEXT;
`;

/**
 * Add the seven columns where they are absent. A no-op in production, where request-time DDL is off: there the
 * button or the hand-run file does it.
 */
export function ensureTaskEstimateSchema(): Promise<void> {
  return ensureBatch(TASK_ESTIMATE_SCHEMA_KEY, TASK_ESTIMATE_DDL);
}

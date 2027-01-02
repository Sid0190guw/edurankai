// src/lib/bootstrap-modules.test.ts — the list behind the "Create module tables" button.
//
// Every entry is run once, in order, inside one operator run, against a recording stand-in for the
// database (src/lib/bootstrap-modules.standin.ts). Nothing connects anywhere. What the modules sent is
// then held to four rules:
//
//   1. Every entry runs to the end.
//   2. No statement refers to a table that only a LATER entry creates. In a real press that statement
//      fails, and the operator is told a module is broken when it is only early.
//   3. src/lib/ddl-statements.ts reads every CREATE TABLE, ADD COLUMN and CREATE INDEX the modules
//      send. A statement it misread would be compared with the catalogue wrongly.
//   4. Nothing deletes, retypes or renames anything, and every statement that is not a plain
//      IF NOT EXISTS is one this file names, with its reason. A new one fails here until somebody
//      has looked at it.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', async () => (await import('./bootstrap-modules.standin')).standInDbModule());

import { standIn, type Recorded } from './bootstrap-modules.standin';
import { BOOTSTRAP_MODULE_LIST, runBootstrapModules, type BootstrapOutcome } from './bootstrap-modules';
import { allowingDdl } from './schema-bootstrap';
import { readDdl, splitStatements } from './ddl-statements';

/** One run of 220 module setups, transformed on first import. Sized to what it is, not to a unit test. */
const RUN_MS = 120_000;

let outcomes: BootstrapOutcome[] = [];
let sent: Recorded[] = [];

beforeAll(async () => {
  standIn.reset();
  const list = BOOTSTRAP_MODULE_LIST.map((m) => ({ name: m.name, run: async () => { standIn.module = m.name; return m.run(); } }));
  outcomes = await allowingDdl(() => runBootstrapModules(list));
  sent = standIn.log.filter((r) => r.how === 'execute' || r.how === 'client');
}, RUN_MS);

/** Every statement sent, one per entry, in the order sent. */
function statements(): { module: string; text: string }[] {
  return sent.flatMap((r) => splitStatements(r.text)
    .filter((s) => !/^SET\s+LOCAL\b/i.test(s))
    .map((text) => ({ module: r.module, text: text.replace(/\s+/g, ' ').trim() })));
}

const isRead = (s: string) => /^(SELECT|WITH)\b/i.test(s) && !/\b(INSERT|UPDATE|DELETE)\b/i.test(s);

describe('the module list', () => {
  it('names every entry once', () => {
    const names = BOOTSTRAP_MODULE_LIST.map((m) => m.name);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it('runs every entry to the end', () => {
    expect(outcomes).toHaveLength(BOOTSTRAP_MODULE_LIST.length);
    expect(outcomes.filter((o) => !o.ok).map((o) => o.module + ': ' + o.error)).toEqual([]);
  });

  it('sends something from nearly every entry; the silent ones are run earlier by another entry', () => {
    // A key two entries share runs once per press (src/lib/ensure-once.ts), so the second entry has
    // nothing left to send. Any other silent entry is a setup that never ran.
    const SHARED_WITH_AN_EARLIER_ENTRY: Record<string, string> = {
      'employee-tasks': 'eims-activity runs ensureTaskSchema() first, because it alters employee_tasks',
      'hr-flags': 'hr-conduct runs ensureFlagsSchema() first, because formal warnings sit on top of flags',
    };
    const loud = new Set(sent.map((r) => r.module));
    const silent = BOOTSTRAP_MODULE_LIST.map((m) => m.name).filter((n) => !loud.has(n));
    expect(silent.filter((n) => !SHARED_WITH_AN_EARLIER_ENTRY[n])).toEqual([]);
  });
});

describe('order', () => {
  it('never refers to a table that only a later entry creates', () => {
    const order = new Map(BOOTSTRAP_MODULE_LIST.map((m, i) => [m.name, i] as [string, number]));
    const firstCreatedBy = new Map<string, number>();
    const all = statements();
    for (const s of all) {
      const d = readDdl(s.text);
      if (d.kind === 'table' && !firstCreatedBy.has(d.table)) firstCreatedBy.set(d.table, order.get(s.module)!);
    }
    const early: string[] = [];
    const createdSoFar = new Set<string>();
    for (const s of all) {
      const d = readDdl(s.text);
      if (d.kind === 'table') createdSoFar.add(d.table);
      const refs = new Set<string>();
      for (const m of s.text.matchAll(/REFERENCES\s+(?:public\.)?"?(\w+)"?/gi)) refs.add(m[1].toLowerCase());
      for (const m of s.text.matchAll(/PARTITION\s+OF\s+(?:public\.)?"?(\w+)"?/gi)) refs.add(m[1].toLowerCase());
      if (d.kind === 'columns' || d.kind === 'index') refs.add(d.table);
      for (const t of refs) {
        if (createdSoFar.has(t)) continue;
        const by = firstCreatedBy.get(t);
        if (by !== undefined && by > order.get(s.module)!) {
          early.push(s.module + ' refers to ' + t + ', which ' + BOOTSTRAP_MODULE_LIST[by].name + ' creates later');
        }
      }
    }
    expect(early).toEqual([]);
  });
});

describe('the statement reader', () => {
  it('understands every CREATE TABLE, ADD COLUMN and CREATE INDEX the modules send', () => {
    const misread: string[] = [];
    for (const s of statements()) {
      const t = s.text;
      const d = readDdl(t);
      if (/^CREATE TABLE IF NOT EXISTS\b/i.test(t) && d.kind !== 'table') misread.push(s.module + ': ' + t.slice(0, 160));
      if (/^ALTER TABLE \S+ ADD COLUMN IF NOT EXISTS\b/i.test(t) && !/,\s*(DROP|ALTER|ADD\s+(?!COLUMN\s+IF\s+NOT\s+EXISTS))/i.test(t) && d.kind !== 'columns') {
        misread.push(s.module + ': ' + t.slice(0, 160));
      }
      if (/^CREATE (UNIQUE )?INDEX IF NOT EXISTS\b/i.test(t) && d.kind !== 'index') misread.push(s.module + ': ' + t.slice(0, 160));
      if (d.kind === 'table') {
        for (const c of d.columns) {
          if (/^(constraint|primary|unique|check|foreign|exclude|like)$/i.test(c.name)) misread.push(s.module + ': column ' + c.name + ' in ' + d.table);
        }
      }
    }
    expect(misread).toEqual([]);
  });
});

/**
 * Every statement the modules send that is not a plain IF NOT EXISTS, and why it is safe to run on
 * the live database from the button. Matched against the statement with its whitespace collapsed.
 */
const NAMED: { match: RegExp; why: string }[] = [
  // --- Rows a module writes the first time it runs ---------------------------------------------
  { match: /^INSERT INTO permission_catalogue \(.*ON CONFLICT \(key\) DO (UPDATE SET label = EXCLUDED\.label.*|NOTHING)$/,
    why: 'src/lib/auth/registry.ts: the built-in permission rows. Built-ins have their wording refreshed; nothing else is touched. On the list since the button first shipped.' },
  { match: /^INSERT INTO mp_schema_migrations \(version, note\) VALUES \(\$1, '[^']*'\) ON CONFLICT \(version\) DO NOTHING$/,
    why: 'src/lib/mailplatform: records which schema version is applied. Never overwritten.' },
  { match: /^INSERT INTO aq_roles \(key, label, description, surface, is_system, rank\) VALUES .* ON CONFLICT \(key\) DO UPDATE SET label = EXCLUDED\.label, description = EXCLUDED\.description, surface = EXCLUDED\.surface, rank = EXCLUDED\.rank$/,
    why: 'src/lib/aquin/store-postgres.ts: the built-in learner roles. Only their wording and rank are refreshed; no person\'s role changes.' },
  { match: /^INSERT INTO aq_role_capabilities \(role_key, capability\) VALUES \(\$1, \$2\) ON CONFLICT DO NOTHING$/,
    why: 'src/lib/aquin/store-postgres.ts: what each built-in learner role may do. Never overwritten.' },
  { match: /^INSERT INTO invoice_series \(code, label, direction, prefix, next_number, pad\) SELECT '(INV|BILL)', .* WHERE NOT EXISTS \(SELECT 1 FROM invoice_series WHERE code = '(INV|BILL)'\)$/,
    why: 'src/lib/invoices.ts: the two numbering series an invoice needs. Written only when absent, so a series in use keeps its next number.' },
  { match: /^INSERT INTO crypto_keys \(key_id, purpose, state\) VALUES \(\$1, 'data-at-rest', 'active'\) ON CONFLICT \(key_id\) DO NOTHING$/,
    why: 'src/lib/crypto/keys.ts: registers the id of the key in use. The id only, never key material.' },
  { match: /^INSERT INTO eims_(activity_types|evidence_types|programmes|workload_policy) \(.*(ON CONFLICT \(\w+(, \w+)?\) DO NOTHING|ON CONFLICT DO NOTHING|WHERE NOT EXISTS \( SELECT 1 FROM eims_evidence_types t WHERE t\.role_key = s\.role_key AND t\.type_key = s\.type_key \))$/,
    why: 'src/lib/eims-*.ts: the default internship configuration an administrator edits. Never overwritten, so an edit survives.' },
  { match: /^INSERT INTO founder_settings \(id\) VALUES \(1\) ON CONFLICT \(id\) DO NOTHING$/,
    why: 'src/lib/founder.ts: the one settings row, with every value at its default.' },
  { match: /^INSERT INTO work_groups \(slug, name, description, kind, is_main\) VALUES \('everyone', .* ON CONFLICT \(slug\) DO NOTHING$/,
    why: 'src/lib/work-groups.ts: the whole-organisation group. Never overwritten.' },
  // --- Rows a module updates on every run, as it already does on the live site --------------------
  { match: /^UPDATE users SET mailbox_address = lower\(internal_handle\) WHERE internal_handle IS NOT NULL AND internal_handle LIKE '%@%' AND \(mailbox_address IS DISTINCT FROM lower\(internal_handle\)\)$/,
    why: 'src/lib/mail.ts: keeps a mailbox address in step with the handle it was issued from. On the list since the button first shipped.' },
  { match: /^WITH d AS \( SELECT id, .* FROM users WHERE mailbox_address IS NULL AND email IS NOT NULL \) UPDATE users u SET mailbox_address = .* FROM d WHERE u\.id = d\.id$/,
    why: 'src/lib/mail.ts: gives a mailbox address to a person who has none. Never changes one already given. On the list since the button first shipped.' },
  { match: /^UPDATE edu_jobs SET status = 'processing', .* LIMIT \$1 FOR UPDATE SKIP LOCKED\) RETURNING /,
    why: 'src/lib/job-queue.ts: the entry calls claimBatch(0), so the LIMIT is 0 and no job is claimed. On the list since the button first shipped.' },
  { match: /^UPDATE training_modules SET (sort_order = order_in_course WHERE sort_order IS NULL OR \(sort_order = 0 AND order_in_course <> 0\)|order_in_course = sort_order WHERE order_in_course = 0 AND sort_order <> 0)$/,
    why: 'src/lib/aquintutor-authoring.ts: fills in whichever of the two module-order columns is empty from the other. A filled value is never changed, and the module already runs this on every authoring page.' },
  // --- Schema statements that are not IF NOT EXISTS --------------------------------------------
  { match: /^CREATE OR REPLACE FUNCTION (hri_access_log_append_only|hr_events_append_only|mti_actions_append_only|mailapi_audit_guard|hgov_decision_log_guard)\(\) RETURNS trigger AS /,
    why: 'Append-only guards on audit records: the function a guard trigger calls. Replacing it with the same body changes nothing.' },
  { match: /^DO \$\w*\$ BEGIN IF NOT EXISTS \( ?SELECT 1 FROM pg_trigger .* THEN CREATE TRIGGER (hri_access_log_no_update_delete|hr_events_no_update_delete|mailapi_audit_no_change|hgov_decision_log_no_change) BEFORE UPDATE OR DELETE ON /,
    why: 'Append-only guards on audit records, created only where missing.' },
  { match: /^DROP TRIGGER IF EXISTS mti_actions_no_change ON mti_manager_actions$/,
    why: 'src/lib/manager-intelligence/schema.ts: re-creates the append-only guard on manager actions. Sent in one block with the CREATE TRIGGER after it, which the repair never takes apart, so the table is not left unguarded.' },
  { match: /^CREATE TRIGGER mti_actions_no_change BEFORE UPDATE OR DELETE ON mti_manager_actions FOR EACH ROW EXECUTE FUNCTION mti_actions_append_only\(\)$/,
    why: 'src/lib/manager-intelligence/schema.ts: the other half of the block above.' },
  { match: /^CREATE OR REPLACE FUNCTION mp_touch_updated_at\(\) RETURNS trigger AS /,
    why: 'src/lib/mailplatform: keeps updated_at current on mail-platform tables.' },
  { match: /^DO \$mp\$ DECLARE t record; BEGIN FOR t IN SELECT c\.table_name FROM information_schema\.columns .* NOT EXISTS \( SELECT 1 FROM pg_trigger /,
    why: 'src/lib/mailplatform: adds the updated_at trigger to a mail-platform table that lacks it.' },
  { match: /^DO \$do\$ BEGIN IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'provenance_verified_needs_actor'\) THEN ALTER TABLE provenance_records ADD CONSTRAINT provenance_verified_needs_actor CHECK /,
    why: 'src/lib/provenance.ts: a "verified" record must name who verified it. Added only where missing; refused, and reported, if an existing row breaks it.' },
  { match: /^ALTER TABLE xp_events ALTER COLUMN (xp_amount|delta) DROP NOT NULL$/,
    why: 'src/lib/xp.ts and src/lib/gamification.ts name the amount differently, and each leaves the other\'s column empty. Relaxing NOT NULL loses nothing.' },
  { match: /^DO \$sa\$ BEGIN IF EXISTS \( SELECT 1 FROM information_schema\.columns .* THEN ALTER TABLE study_abroad_requests ALTER COLUMN applicant_user_id DROP NOT NULL; END IF; END \$sa\$$/,
    why: 'src/lib/study-abroad.ts: relaxes a NOT NULL. Loses nothing.' },
  { match: /^ALTER TABLE hgov_decision_log ALTER COLUMN agreed_with_system DROP NOT NULL$/,
    why: 'src/lib/horizon/governance/schema.ts (the decision registry, Directive XXII slice B1): most decisions follow no recommendation, so "did they agree with the system" has no answer for them. Relaxing NOT NULL loses nothing; every row the older writer made keeps its answer. db/decision-registry.sql runs the same statement by hand.' },
  { match: /^ALTER TABLE recruit_waitlist ALTER COLUMN added_by_user_id DROP NOT NULL$/,
    why: 'src/lib/recruitment/waitlist.ts: a place Apply gives an application when every seat is held has no actor, because nobody on the staff acted (Recruitment C2b-3). Relaxing NOT NULL loses nothing, and every staff place keeps its actor. db/recruitment-waitlist-schema.sql runs the same statement by hand.' },
  { match: /^ALTER TABLE employee_tasks ALTER COLUMN status SET DEFAULT 'assigned'$/,
    why: 'src/lib/employee-tasks.ts: a task inserted without a status lands in the canonical vocabulary. Catalogue-only; no row changes.' },
  { match: /^ALTER TYPE user_role ADD VALUE IF NOT EXISTS '(hr_staff|hr_lead|ops_coordinator)'$/,
    why: 'src/lib/auth/role-labels.ts: adds the portal role labels to the users.role enum, the statements db/portal-roles.sql runs by hand. Each adds a label and changes no row; nobody\'s access changes until somebody is given the role on /admin/users.' },
  { match: /^DROP INDEX IF EXISTS hr_holidays_date_scope$/,
    why: 'src/lib/attendance-schema.ts: the narrow holiday index, dropped only after the wider hr_holidays_date_scope_loc exists. The repair holds that order (src/lib/schema-repair.test.ts).' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; seq TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['org_requirements', 'org_requirement_events', 'org_requirement_links'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; seq := pg_get_serial_sequence\('org_requirements', 'ref_no'\); IF seq IS NOT NULL THEN FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM %I', seq, api_role\); END IF; END LOOP; END IF; END \$\$$/,
    why: 'src/lib/needs/requirement-schema.ts (the requirement registry, Directive XXIII slice N1): switches row security on for its own three tables where it is off, and takes every privilege on them, and on the sequence that numbers the requirements, from the anon and authenticated roles where those roles exist, as db/december-2026-missing-tables.sql does for six tables. Row security is not forced, so the site, which connects as the tables\' owner, reads and writes them as before. No other table or sequence and no row is touched. It stops with a sentence if one of its tables is missing, and the repair sends the module, which holds it, as one all-or-nothing message. db/requirement-registry.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['hr_absence_switch_settings', 'hr_absence_switch_offs', 'hr_absence_switch_warnings'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/hr/absence-switch-schema.ts (the absence switch, the owner, 2026-12-30): switches row security on for its own three tables where it is off, and takes every privilege on them from the anon and authenticated roles where those roles exist, as the requirement registry does. Row security is not forced, so the site, which connects as the tables\' owner, reads and writes them as before. No other table and no row is touched. It stops with a sentence if one of its tables is missing. db/hr-absence-switch.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['mail_inbound_unrouted'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/mail-log-schema.ts (the mail log, the owner, 2026-12-30): switches row security on for its own one table where it is off, and takes every privilege on it from the anon and authenticated roles where those roles exist, as the absence switch does. Row security is not forced, so the site, which connects as the table\'s owner, reads and writes it as before. No other table and no row is touched. It stops with a sentence if its table is missing. db/mail-inbound-unrouted.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['mail_personal_destinations', 'mail_personal_copies', 'mail_personal_copy_settings'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/mail-copies-schema.ts (copies of each person\'s mail in their personal mailbox, the owner, 2027-01-01): switches row security on for its own three tables where it is off, and takes every privilege on them from the anon and authenticated roles where those roles exist, as the mail log does. They hold personal addresses. Row security is not forced, so the site, which connects as the tables\' owner, reads and writes them as before. No other table and no row is touched. It stops with a sentence if one of its tables is missing. db/mail-personal-copies.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['mail_personal_notices'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/mail-notices-schema.ts (each person\'s notices at their personal address, the owner, 2026-12-31): switches row security on for its own one table where it is off, and takes every privilege on it from the anon and authenticated roles where those roles exist, as the copies do. It says who was sent a notice and when. Row security is not forced, so the site, which connects as the table\'s owner, reads and writes it as before. mail_personal_copy_settings, which the module adds a column to, is untouched by the block, as is every other table and every row. It stops with a sentence if its table is missing. db/mail-personal-notices.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['employee_task_duration_changes'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/task-duration-schema.ts (the time allowed for a task, the owner, 2026-12-30): switches row security on for its own one new table where it is off, and takes every privilege on it from the anon and authenticated roles where those roles exist, as the mail log does. Row security is not forced, so the site, which connects as the table\'s owner, reads and writes it as before. employee_tasks and every other table are untouched by the block, and no row is touched. It stops with a sentence if its table is missing. db/task-durations.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['employee_task_time_requests'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/task-time-request-schema.ts (asking for more time on a task, the owner, 2026-12-30): switches row security on for its own one new table where it is off, and takes every privilege on it from the anon and authenticated roles where those roles exist, as the record of the time allowed does. A request\'s reason may say something personal. Row security is not forced, so the site, which connects as the table\'s owner, reads and writes it as before. No other table and no row is touched. It stops with a sentence if its table is missing. db/task-time-requests.sql runs the same block by hand.' },
  { match: /^DO \$\$ DECLARE t TEXT; api_role TEXT; BEGIN FOREACH t IN ARRAY ARRAY\['employee_task_time_entries'\] LOOP IF to_regclass\(t\) IS NULL THEN RAISE EXCEPTION '[^']*', t; END IF; IF NOT \(SELECT c\.relrowsecurity FROM pg_class c WHERE c\.oid = to_regclass\(t\)\) THEN EXECUTE format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t\); END IF; FOREACH api_role IN ARRAY ARRAY\['anon', 'authenticated'\] LOOP IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = api_role\) THEN EXECUTE format\('REVOKE ALL PRIVILEGES ON %I FROM %I', t, api_role\); END IF; END LOOP; END LOOP; END \$\$$/,
    why: 'src/lib/task-work-time-schema.ts (the time worked on a task, the owner, 2026-12-30): switches row security on for its own one new table where it is off, and takes every privilege on it from the anon and authenticated roles where those roles exist, as the requests for more time do. A note on an entry is the person\'s own words. Row security is not forced, so the site, which connects as the table\'s owner, reads and writes it as before. No other table and no row is touched. It stops with a sentence if its table is missing. db/task-work-time.sql runs the same block by hand.' },
];

/** Never, from this button. */
// A trigger that refuses TRUNCATE ("BEFORE TRUNCATE ON") names the word without doing it.
const FORBIDDEN = /\b(DROP\s+(TABLE|COLUMN|SCHEMA|VIEW|TYPE|SEQUENCE|FUNCTION|CONSTRAINT)|(?<!BEFORE\s)TRUNCATE|DELETE\s+FROM|RENAME|ALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE|CONCURRENTLY)\b/i;

describe('what the button may send', () => {
  it('never deletes, retypes or renames anything, and never builds an index concurrently', () => {
    // CONCURRENTLY is on the list because it cannot run inside the transaction every message is.
    const found = statements().filter((s) => FORBIDDEN.test(s.text)).map((s) => s.module + ': ' + s.text.slice(0, 160));
    expect(found).toEqual([]);
  });

  it('sends nothing beyond a plain IF NOT EXISTS that this file does not name, with its reason', () => {
    const used = new Set<number>();
    const unnamed: string[] = [];
    for (const s of statements()) {
      if (isRead(s.text) || readDdl(s.text).kind !== 'other') continue;
      const i = NAMED.findIndex((n) => n.match.test(s.text));
      if (i < 0) unnamed.push(s.module + ': ' + s.text.slice(0, 200));
      else used.add(i);
    }
    expect(unnamed).toEqual([]);
    // And nothing named that no module sends any more: a stale entry here would excuse the next one.
    expect(NAMED.filter((_, i) => !used.has(i)).map((n) => String(n.match).slice(0, 80))).toEqual([]);
  });
});

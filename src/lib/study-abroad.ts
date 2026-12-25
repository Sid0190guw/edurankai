// Study Abroad support — admin + applicant + consultant.
//
// Domain model:
//   - An applicant submits a Study Abroad Request describing what they want
//     help with (country, programme, intake, budget, current stage, notes).
//   - An admin assigns the request to a Consultant from the consultant pool.
//   - The Consultant + applicant communicate inside a thread (reuses the
//     request_messages thread system, request_type='study_abroad').
//   - The request moves through statuses: pending → assigned → in_progress →
//     completed | cancelled.
//
// All schema is self-bootstrapping — no separate migration file required.
import { operatorRun } from '@/lib/schema-bootstrap';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

function rows(r: any): any[] { return Array.isArray(r) ? r : (r?.rows || []); }

let ready: Promise<void> | null = null;
export function ensureStudyAbroadSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      // Consultants — staff members the admin can assign requests to.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS study_abroad_consultants (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        display_name VARCHAR(200) NOT NULL,
        bio TEXT,
        countries TEXT[] NOT NULL DEFAULT '{}',
        specialisations TEXT[] NOT NULL DEFAULT '{}',
        languages TEXT[] NOT NULL DEFAULT '{}',
        is_active BOOLEAN NOT NULL DEFAULT true,
        active_case_cap INT NOT NULL DEFAULT 25,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id)
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS sa_consultants_active_idx ON study_abroad_consultants(is_active)`);

      // Requests — what an applicant wants help with.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS study_abroad_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        applicant_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        consultant_id UUID REFERENCES study_abroad_consultants(id) ON DELETE SET NULL,
        countries TEXT[] NOT NULL DEFAULT '{}',
        programme_level VARCHAR(40),
        intake_term VARCHAR(40),
        intake_year INT,
        budget_band VARCHAR(40),
        current_stage VARCHAR(60),
        notes TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        last_message_at TIMESTAMPTZ,
        last_message_by VARCHAR(12),
        unread_applicant INT NOT NULL DEFAULT 0,
        unread_consultant INT NOT NULL DEFAULT 0,
        unread_admin INT NOT NULL DEFAULT 0,
        assigned_at TIMESTAMPTZ,
        assigned_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await reconcileStudyAbroadRequestColumns();
      await db.execute(sql`CREATE INDEX IF NOT EXISTS sa_req_applicant_idx ON study_abroad_requests(applicant_user_id, created_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS sa_req_consultant_idx ON study_abroad_requests(consultant_id, status)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS sa_req_status_idx ON study_abroad_requests(status, created_at DESC)`);
    } catch (e: any) {
      // WAS `catch (_) {}` WITH NO RESET — the worst combination available: a single transient
      // failure both hid its reason and cached a resolved promise, so every later caller believed
      // the schema was ready and every INSERT threw against a table that had never been finished.
      console.error('[study-abroad] ensureStudyAbroadSchema failed, will retry on next call:', e?.cause?.message || e?.message);
      ready = null;
    }
  })();
  return ready;
}

// study_abroad_requests was created by TWO features with incompatible shapes. This module owns the
// consultant case system (applicant_user_id / consultant_id / countries[] / programme_level), and
// src/pages/aquintutor/careerflow/study-abroad.astro created the SAME table for a public enquiry
// form (user_id / name / email / target_level / target_countries / budget_inr / profile_summary).
// CREATE TABLE IF NOT EXISTS means only whichever ran first on a given database exists, and the
// other feature's every INSERT then throws on columns that are not there: either the consultant
// console cannot record a case, or the public enquiry form rejects every visitor. Which one broke
// depended on nothing more than deploy order.
//
// The two column sets are reconciled onto one table instead, and applicant_user_id loses its NOT
// NULL because a public enquiry legitimately has no account behind it. The consultant console
// INNER JOINs users on applicant_user_id, so account-less enquiries stay out of the case list
// rather than appearing there as cases with no applicant.
async function reconcileStudyAbroadRequestColumns(): Promise<void> {
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS applicant_user_id UUID`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS consultant_id UUID`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS countries TEXT[] NOT NULL DEFAULT '{}'`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS programme_level VARCHAR(40)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS intake_term VARCHAR(40)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS intake_year INT`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS budget_band VARCHAR(40)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS current_stage VARCHAR(60)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS notes TEXT`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending'`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS last_message_by VARCHAR(12)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS unread_applicant INT NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS unread_consultant INT NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS unread_admin INT NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS assigned_by_user_id UUID`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  // The public CareerFlow enquiry form's columns, so its INSERT cannot throw either.
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS user_id UUID`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS name VARCHAR(200)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS email VARCHAR(200)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS target_level VARCHAR(20)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS target_countries TEXT`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS target_intake VARCHAR(40)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS target_field VARCHAR(200)`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS budget_inr INT`);
  await db.execute(sql`ALTER TABLE study_abroad_requests ADD COLUMN IF NOT EXISTS profile_summary TEXT`);
  // Last, and only once the column is certain to exist: a public enquiry has no account behind it,
  // so applicant_user_id cannot stay NOT NULL. Ordered after the ADD above because ALTER COLUMN on
  // a column that does not exist is an error, and it would abort the rest of this reconciliation.
  //
  // ASKED FIRST, BECAUSE THE UNCONDITIONAL FORM FIRES A POSTGREST SCHEMA-CACHE RELOAD EVERY TIME.
  //
  // `ALTER COLUMN ... DROP NOT NULL` has no IF NOT EXISTS form. Postgres executes it whether or not
  // the column is already nullable, so it is a real DDL command on every run -- and Supabase installs
  // an event trigger (extensions.pgrst_ddl_watch on ddl_command_end) that answers any ALTER TABLE
  // with a schema-reload notification to PostgREST. On this database, with 500+ relations, each
  // reload is an introspection query expensive enough to hit PostgREST's own statement timeout
  // (57014), and a failed load retries with 1-2-4-8-16s backoff. That is the reload storm in the
  // 2026-08-24 logs, and this was one of the statements feeding it: this module is outside
  // ensureOnce, so the production kill switch never covered it, and it is reached from five pages
  // including the public /aquintutor/careerflow/study-abroad.
  //
  // Asking information_schema first costs one cheap catalog read and fires nothing. The ALTER runs
  // exactly once in the life of the database -- when the column is genuinely still NOT NULL -- which
  // is the only time it was ever doing anything.
  await db.execute(sql`
    DO $sa$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'study_abroad_requests'
           AND column_name = 'applicant_user_id' AND is_nullable = 'NO'
      ) THEN
        ALTER TABLE study_abroad_requests ALTER COLUMN applicant_user_id DROP NOT NULL;
      END IF;
    END
    $sa$`);
}

/**
 * The ONE place study_abroad_requests is brought into existence. The public CareerFlow enquiry form
 * calls this instead of issuing its own CREATE TABLE, so a second incompatible shape can never win
 * the race again.
 */
export async function ensureStudyAbroadRequestsTable(): Promise<void> {
  await ensureStudyAbroadSchema();
}

export const PROGRAMME_LEVELS = [
  'Undergraduate (Bachelor)',
  'Postgraduate (Masters)',
  'PhD / Doctoral',
  'Diploma / Certificate',
  'Pathway / Foundation',
  'Exchange / Semester',
  'MBA',
] as const;

export const INTAKE_TERMS = ['Spring', 'Summer', 'Autumn / Fall', 'Winter', 'Rolling'] as const;

export const BUDGET_BANDS = [
  'Below USD 10k / year',
  'USD 10–20k / year',
  'USD 20–35k / year',
  'USD 35–55k / year',
  'USD 55k+ / year',
  'Fully-funded / scholarship-only',
] as const;

export const CURRENT_STAGES = [
  'Just exploring',
  'Researching programmes',
  'Have a shortlist',
  'Preparing applications',
  'Applications submitted',
  'Have offer(s)',
  'Need visa / departure support',
] as const;

export const STATUSES = ['pending', 'assigned', 'in_progress', 'completed', 'cancelled'] as const;
export type StudyAbroadStatus = typeof STATUSES[number];

export async function listConsultants(opts: { activeOnly?: boolean } = {}) {
  await ensureStudyAbroadSchema();
  if (opts.activeOnly) {
    return rows(await db.execute(sql`
      SELECT c.id, c.user_id, c.display_name, c.bio, c.countries, c.specialisations, c.languages, c.is_active, c.active_case_cap,
        (SELECT COUNT(*)::int FROM study_abroad_requests r WHERE r.consultant_id = c.id AND r.status IN ('assigned','in_progress')) AS active_cases
      FROM study_abroad_consultants c WHERE c.is_active = true ORDER BY c.display_name
    `));
  }
  return rows(await db.execute(sql`
    SELECT c.id, c.user_id, c.display_name, c.bio, c.countries, c.specialisations, c.languages, c.is_active, c.active_case_cap,
      (SELECT COUNT(*)::int FROM study_abroad_requests r WHERE r.consultant_id = c.id AND r.status IN ('assigned','in_progress')) AS active_cases
    FROM study_abroad_consultants c ORDER BY c.is_active DESC, c.display_name
  `));
}

export async function getRequestById(id: string) {
  await ensureStudyAbroadSchema();
  return rows(await db.execute(sql`
    SELECT r.*, u.email AS applicant_email, u.name AS applicant_name,
      c.display_name AS consultant_name, c.user_id AS consultant_user_id
    FROM study_abroad_requests r
    JOIN users u ON u.id = r.applicant_user_id
    LEFT JOIN study_abroad_consultants c ON c.id = r.consultant_id
    WHERE r.id = ${id} LIMIT 1
  `))[0] || null;
}

/**
 * ONE request, scoped to the person asking for it, with a flag saying whether the read RAN.
 *
 * getRequestById() takes an id and nothing else — correct for the admin console, and not something a
 * portal page may call, because the id is in the URL. The ownership test is in the WHERE clause here
 * rather than in a JavaScript comparison after the fetch, so another applicant's request is never
 * read in the first place.
 *
 * `ok:false` is not the same answer as `request:null`. /portal/study-abroad/[id] must be able to tell
 * "this is not your request" apart from "the database did not answer", and print different words.
 */
export async function getApplicantRequest(
  id: string,
  userId: string,
): Promise<{ ok: boolean; request: any | null; reason?: string }> {
  if (!id || !userId) return { ok: true, request: null };
  try {
    await ensureStudyAbroadSchema();
    const r = rows(await db.execute(sql`
      SELECT r.*, c.display_name AS consultant_name
      FROM study_abroad_requests r
      LEFT JOIN study_abroad_consultants c ON c.id = r.consultant_id
      WHERE r.id = ${id} AND r.applicant_user_id = ${userId}
      LIMIT 1
    `))[0] || null;
    return { ok: true, request: r };
  } catch (e: any) {
    // The real Postgres reason is on e.cause; e.message is only the SQL that failed. A malformed id
    // in the URL arrives here as 22P02 and is reported as "could not be read", not as "not found" —
    // the page above turns a null request into a 404 and that must stay a fact, not a guess.
    const real = e?.cause?.message || e?.message;
    console.error('[study-abroad] getApplicantRequest failed for', id, '-', real);
    return { ok: false, request: null, reason: String(real || 'unknown reason').slice(0, 200) };
  }
}

export async function listApplicantRequests(userId: string) {
  await ensureStudyAbroadSchema();
  return rows(await db.execute(sql`
    SELECT r.id, r.status, r.countries, r.programme_level, r.created_at,
      COALESCE(r.last_message_at, r.created_at) AS last_message_at,
      COALESCE(r.unread_applicant, 0) AS unread,
      c.display_name AS consultant_name
    FROM study_abroad_requests r
    LEFT JOIN study_abroad_consultants c ON c.id = r.consultant_id
    WHERE r.applicant_user_id = ${userId}
    ORDER BY COALESCE(r.last_message_at, r.created_at) DESC
  `));
}

-- December 2026: adds the tables and columns the live site is asking for and does not have.
--
-- It deletes nothing, renames nothing and changes no existing column. It can be run twice.
--
-- How to run it: paste the WHOLE file into the Supabase SQL editor and press Run, once.
-- The editor runs it as one transaction, so either all of it is saved or none of it is.
-- If it stops with "canceling statement due to lock timeout", nothing was saved: the site was busy.
-- Wait a minute and run the whole file again.
--
-- At the end it prints a list. Every line should say "present". Any line that says "MISSING" is
-- sorted to the top.
--
-- What it adds:
--   1. Consent and personal profile records written by the first apply step (three tables)
--   2. The programme catalogue behind /aquintutor/programs (one table)
--   3. Saved mail drafts and their earlier versions (two tables)
--   4. Columns on applications that the apply flow writes
--   5. Columns on roles that the careers and venture pages read

-- Give up after 5 seconds instead of making visitors wait behind this file.
SET LOCAL lock_timeout = '5s';


-- ================================================================================================
-- 1. Consent and personal profile records
--    Same definitions as src/lib/horizon/intake/schema.ts and db/horizon-intake-schema.sql.
-- ================================================================================================
-- Note on the ALTER TABLE after each CREATE TABLE, here and below: CREATE TABLE IF NOT EXISTS does
-- nothing when an older version of the table is already there, so the ALTER fills in any column the
-- older version lacks. Columns that are NOT NULL with no default are added there without NOT NULL,
-- because the older table may already hold rows. On a new table the ALTER does nothing.

-- One row per act of giving or withdrawing consent. Rows are only ever added.
-- subject_id has no foreign key on purpose: it can point at users, applications or tal_person.
CREATE TABLE IF NOT EXISTS public.hzn_consent_event (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   TEXT NOT NULL DEFAULT 'org_edurankai',
  subject_kind      TEXT NOT NULL,
  subject_id_scheme TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  scope             TEXT NOT NULL,
  action            TEXT NOT NULL CHECK (action IN ('granted','withdrawn')),
  notice_version    TEXT NOT NULL,
  notice_hash       TEXT NOT NULL,
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_kind        TEXT,
  actor_id          TEXT,
  actor_name        TEXT,
  source            TEXT NOT NULL,
  ip_address        VARCHAR(64),
  user_agent        TEXT,
  reason            TEXT
);

ALTER TABLE public.hzn_consent_event
  ADD COLUMN IF NOT EXISTS id                UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS organisation_id   TEXT NOT NULL DEFAULT 'org_edurankai',
  ADD COLUMN IF NOT EXISTS subject_kind      TEXT,
  ADD COLUMN IF NOT EXISTS subject_id_scheme TEXT,
  ADD COLUMN IF NOT EXISTS subject_id        TEXT,
  ADD COLUMN IF NOT EXISTS scope             TEXT,
  ADD COLUMN IF NOT EXISTS action            TEXT,
  ADD COLUMN IF NOT EXISTS notice_version    TEXT,
  ADD COLUMN IF NOT EXISTS notice_hash       TEXT,
  ADD COLUMN IF NOT EXISTS occurred_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS actor_kind        TEXT,
  ADD COLUMN IF NOT EXISTS actor_id          TEXT,
  ADD COLUMN IF NOT EXISTS actor_name        TEXT,
  ADD COLUMN IF NOT EXISTS source            TEXT,
  ADD COLUMN IF NOT EXISTS ip_address        VARCHAR(64),
  ADD COLUMN IF NOT EXISTS user_agent        TEXT,
  ADD COLUMN IF NOT EXISTS reason            TEXT;

CREATE INDEX IF NOT EXISTS hzn_consent_event_subject_idx
  ON public.hzn_consent_event (organisation_id, subject_kind, subject_id_scheme, subject_id, scope, occurred_at DESC);
CREATE INDEX IF NOT EXISTS hzn_consent_event_occurred_idx
  ON public.hzn_consent_event (occurred_at DESC);

-- One row per person. The personal values are encrypted in payload_enc. It is emptied, and the row
-- is kept, when the person withdraws.
CREATE TABLE IF NOT EXISTS public.hzn_personal_foundation (
  organisation_id    TEXT NOT NULL DEFAULT 'org_edurankai',
  subject_kind       TEXT NOT NULL,
  subject_id_scheme  TEXT NOT NULL,
  subject_id         TEXT NOT NULL,
  processing_status  TEXT NOT NULL DEFAULT 'captured',
  payload_enc        JSONB,
  key_id             TEXT,
  has_birth_time     BOOLEAN NOT NULL DEFAULT false,
  time_precision     TEXT,
  place_precision    TEXT,
  has_coordinates    BOOLEAN NOT NULL DEFAULT false,
  timezone_resolved  BOOLEAN NOT NULL DEFAULT false,
  input_hash         TEXT,
  consent_version    TEXT,
  consent_granted_at TIMESTAMPTZ,
  consent_ref        UUID,
  source             TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organisation_id, subject_kind, subject_id_scheme, subject_id)
);

ALTER TABLE public.hzn_personal_foundation
  ADD COLUMN IF NOT EXISTS organisation_id    TEXT NOT NULL DEFAULT 'org_edurankai',
  ADD COLUMN IF NOT EXISTS subject_kind       TEXT,
  ADD COLUMN IF NOT EXISTS subject_id_scheme  TEXT,
  ADD COLUMN IF NOT EXISTS subject_id         TEXT,
  ADD COLUMN IF NOT EXISTS processing_status  TEXT NOT NULL DEFAULT 'captured',
  ADD COLUMN IF NOT EXISTS payload_enc        JSONB,
  ADD COLUMN IF NOT EXISTS key_id             TEXT,
  ADD COLUMN IF NOT EXISTS has_birth_time     BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS time_precision     TEXT,
  ADD COLUMN IF NOT EXISTS place_precision    TEXT,
  ADD COLUMN IF NOT EXISTS has_coordinates    BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS timezone_resolved  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS input_hash         TEXT,
  ADD COLUMN IF NOT EXISTS consent_version    TEXT,
  ADD COLUMN IF NOT EXISTS consent_granted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS consent_ref        UUID,
  ADD COLUMN IF NOT EXISTS source             TEXT,
  ADD COLUMN IF NOT EXISTS created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS hzn_personal_foundation_status_idx
  ON public.hzn_personal_foundation (processing_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS hzn_personal_foundation_key_idx
  ON public.hzn_personal_foundation (key_id);

-- Requests to work something out again after the stored information changed. Written by the last
-- apply step and by a consent withdrawal.
CREATE TABLE IF NOT EXISTS public.hzn_recompute_request (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   TEXT NOT NULL DEFAULT 'org_edurankai',
  subject_kind      TEXT NOT NULL,
  subject_id_scheme TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','claimed','completed','failed','cancelled')),
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  input_hash        TEXT,
  correlation_id    TEXT,
  application_ref   TEXT,
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT
);

ALTER TABLE public.hzn_recompute_request
  ADD COLUMN IF NOT EXISTS id                UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS organisation_id   TEXT NOT NULL DEFAULT 'org_edurankai',
  ADD COLUMN IF NOT EXISTS subject_kind      TEXT,
  ADD COLUMN IF NOT EXISTS subject_id_scheme TEXT,
  ADD COLUMN IF NOT EXISTS subject_id        TEXT,
  ADD COLUMN IF NOT EXISTS reason            TEXT,
  ADD COLUMN IF NOT EXISTS status            TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS requested_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS input_hash        TEXT,
  ADD COLUMN IF NOT EXISTS correlation_id    TEXT,
  ADD COLUMN IF NOT EXISTS application_ref   TEXT,
  ADD COLUMN IF NOT EXISTS attempts          INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error        TEXT;

-- At most one waiting request per person. The code relies on this index to update the waiting row.
CREATE UNIQUE INDEX IF NOT EXISTS hzn_recompute_request_pending_uq
  ON public.hzn_recompute_request (organisation_id, subject_kind, subject_id_scheme, subject_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS hzn_recompute_request_status_idx
  ON public.hzn_recompute_request (status, requested_at);


-- ================================================================================================
-- 2. Programme catalogue
--    Same definition as src/lib/aquin-programs.ts and db/aquin-programs-schema.sql.
--    The page fills an empty table by itself the next time somebody opens it.
-- ================================================================================================

CREATE TABLE IF NOT EXISTS public.aquin_programs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  level           TEXT NOT NULL DEFAULT 'Bachelor',
  discipline      TEXT NOT NULL DEFAULT '',
  delivery_model  INT NOT NULL DEFAULT 1,
  virtual_pct     INT NOT NULL DEFAULT 100,
  partner_type    TEXT NOT NULL DEFAULT '',
  regulated       BOOLEAN NOT NULL DEFAULT false,
  regulatory_note TEXT NOT NULL DEFAULT '',
  is_published    BOOLEAN NOT NULL DEFAULT true,
  sort_order      INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.aquin_programs
  ADD COLUMN IF NOT EXISTS id              UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS slug            TEXT,
  ADD COLUMN IF NOT EXISTS name            TEXT,
  ADD COLUMN IF NOT EXISTS level           TEXT NOT NULL DEFAULT 'Bachelor',
  ADD COLUMN IF NOT EXISTS discipline      TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_model  INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS virtual_pct     INT NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS partner_type    TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS regulated       BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS regulatory_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_published    BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sort_order      INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS aquin_programs_model_idx
  ON public.aquin_programs (delivery_model, sort_order);


-- ================================================================================================
-- 3. Mail drafts
--    Same definitions as ensureDraftSchema() in src/lib/mail-drafts.ts.
-- ================================================================================================
-- user_id points at users, which is a core table and always exists. message_id and thread_id have no
-- foreign key in the code either: the copy in the Drafts folder can be removed and rebuilt.

CREATE TABLE IF NOT EXISTS public.mail_drafts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message_id  UUID,
  thread_id   UUID,
  in_reply_to TEXT,
  to_addrs    TEXT NOT NULL DEFAULT '',
  cc_addrs    TEXT NOT NULL DEFAULT '',
  bcc_addrs   TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  body_text   TEXT NOT NULL DEFAULT '',
  body_html   TEXT NOT NULL DEFAULT '',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  version     INT NOT NULL DEFAULT 1,
  client_id   TEXT,
  sent_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mail_drafts
  ADD COLUMN IF NOT EXISTS id          UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS user_id     UUID,
  ADD COLUMN IF NOT EXISTS message_id  UUID,
  ADD COLUMN IF NOT EXISTS thread_id   UUID,
  ADD COLUMN IF NOT EXISTS in_reply_to TEXT,
  ADD COLUMN IF NOT EXISTS to_addrs    TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cc_addrs    TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bcc_addrs   TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS subject     TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS body_text   TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS body_html   TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS version     INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS client_id   TEXT,
  ADD COLUMN IF NOT EXISTS sent_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS mail_drafts_user_idx
  ON public.mail_drafts (user_id, updated_at DESC) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS mail_drafts_msg_idx
  ON public.mail_drafts (message_id);

CREATE TABLE IF NOT EXISTS public.mail_draft_revisions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id    UUID NOT NULL REFERENCES public.mail_drafts(id) ON DELETE CASCADE,
  version     INT NOT NULL,
  subject     TEXT,
  body_text   TEXT,
  body_html   TEXT,
  to_addrs    TEXT,
  cc_addrs    TEXT,
  bcc_addrs   TEXT,
  attachments JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mail_draft_revisions
  ADD COLUMN IF NOT EXISTS id          UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS draft_id    UUID,
  ADD COLUMN IF NOT EXISTS version     INT,
  ADD COLUMN IF NOT EXISTS subject     TEXT,
  ADD COLUMN IF NOT EXISTS body_text   TEXT,
  ADD COLUMN IF NOT EXISTS body_html   TEXT,
  ADD COLUMN IF NOT EXISTS to_addrs    TEXT,
  ADD COLUMN IF NOT EXISTS cc_addrs    TEXT,
  ADD COLUMN IF NOT EXISTS bcc_addrs   TEXT,
  ADD COLUMN IF NOT EXISTS attachments JSONB,
  ADD COLUMN IF NOT EXISTS created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS mail_draft_rev_idx
  ON public.mail_draft_revisions (draft_id, version DESC);


-- ================================================================================================
-- Keep the new tables private
-- ================================================================================================
-- Supabase gives its public data API access to every new table. The site does not use that API, and
-- these tables hold consent records, personal data and private mail. So: turn on row security, and
-- take all access away from the two API roles. The site connects as the owner of the tables, and row
-- security does not apply to the owner (FORCE is not used here).

ALTER TABLE public.hzn_consent_event       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hzn_personal_foundation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hzn_recompute_request   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aquin_programs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_drafts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_draft_revisions    ENABLE ROW LEVEL SECURITY;

-- Skips a role that does not exist, so this also works on a database that is not Supabase.
DO $$
DECLARE
  api_role  TEXT;
  new_table TEXT;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      FOREACH new_table IN ARRAY ARRAY[
        'hzn_consent_event', 'hzn_personal_foundation', 'hzn_recompute_request',
        'aquin_programs', 'mail_drafts', 'mail_draft_revisions'
      ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', new_table, api_role);
      END LOOP;
    END IF;
  END LOOP;
END
$$;


-- ================================================================================================
-- 4. Columns on applications
-- ================================================================================================
-- All five are written when a finished form becomes an application (src/lib/payment-effects.ts and
-- src/lib/fee-waiver.ts). The log names a sixth, engagement_type. That one was a mistake in the code:
-- the column has always been engagement_type_pref, and the code now uses it, so nothing is added here.
--
-- fee_waiver_granted is NOT NULL, so existing applications get false: no waiver was recorded.

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS programme_choice          VARCHAR(80),
  ADD COLUMN IF NOT EXISTS programme_engagement_note TEXT,
  ADD COLUMN IF NOT EXISTS programme_engagement_url  TEXT,
  ADD COLUMN IF NOT EXISTS fee_waiver_granted        BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fee_waiver_reason         TEXT;


-- ================================================================================================
-- 5. Columns on roles
-- ================================================================================================
-- The extra columns the code reads from roles, beyond its original ones. Many are probably
-- there already, and those are left exactly as they are.
--
-- Two of them fill existing rows, with the same value the code uses when the column is missing:
--   internship_mode            becomes Full-Time
--   requires_precise_location  becomes false. A role that does need an exact location has to be
--                              marked again afterwards.
--
-- application_fee_amount and application_fee_currency are read in three places, but no file in the
-- project says what type they are. The types here were chosen to fit how they are read. They stay
-- empty, and applications stay free: the code ignores them when it works out the fee.

ALTER TABLE public.roles
  -- src/lib/role-products.ts: which ventures a role belongs to, and how many seats
  ADD COLUMN IF NOT EXISTS product                   VARCHAR(80),
  ADD COLUMN IF NOT EXISTS products                  TEXT[],
  ADD COLUMN IF NOT EXISTS openings                  INT,
  -- src/lib/role-security.ts
  ADD COLUMN IF NOT EXISTS requires_precise_location BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS security_note             TEXT,
  -- src/pages/careers/[slug].astro, src/pages/apply/step-1.astro, start-application-fee.ts
  ADD COLUMN IF NOT EXISTS application_fee_amount    NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS application_fee_currency  VARCHAR(8),
  -- src/lib/role-aicte.ts: the internship details
  ADD COLUMN IF NOT EXISTS keywords                  TEXT[],
  ADD COLUMN IF NOT EXISTS learning_outcomes         TEXT[],
  ADD COLUMN IF NOT EXISTS qualification_type        VARCHAR(40),
  ADD COLUMN IF NOT EXISTS qualifications            TEXT[],
  ADD COLUMN IF NOT EXISTS specialisations           TEXT[],
  ADD COLUMN IF NOT EXISTS no_of_interns             INT,
  ADD COLUMN IF NOT EXISTS perks                     TEXT[],
  ADD COLUMN IF NOT EXISTS internship_mode           VARCHAR(20) DEFAULT 'Full-Time',
  ADD COLUMN IF NOT EXISTS working_days_per_week     INT,
  ADD COLUMN IF NOT EXISTS hours_per_week            NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS project_hours_per_day     NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS wellbeing_hours_per_day   NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS engagement_notes          TEXT[],
  -- src/lib/xscale/schema.ts and db/xscale-schema.sql. An empty job_status is read as published
  -- when the role is open, so nothing is hidden by adding it.
  ADD COLUMN IF NOT EXISTS division_id               VARCHAR(60),
  ADD COLUMN IF NOT EXISTS research_classification   VARCHAR(40),
  ADD COLUMN IF NOT EXISTS scale_min_exp             INT,
  ADD COLUMN IF NOT EXISTS scale_max_exp             INT,
  ADD COLUMN IF NOT EXISTS skill_categories          TEXT[],
  ADD COLUMN IF NOT EXISTS career_level              INT,
  ADD COLUMN IF NOT EXISTS job_status                VARCHAR(20),
  ADD COLUMN IF NOT EXISTS valid_through             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS preferred_skills          TEXT[],
  ADD COLUMN IF NOT EXISTS tools                     TEXT[],
  ADD COLUMN IF NOT EXISTS deliverables              TEXT[],
  ADD COLUMN IF NOT EXISTS evaluation_criteria       TEXT[],
  ADD COLUMN IF NOT EXISTS reporting_to              VARCHAR(200),
  ADD COLUMN IF NOT EXISTS collaborates_with         TEXT[],
  ADD COLUMN IF NOT EXISTS application_instructions  TEXT,
  ADD COLUMN IF NOT EXISTS integrity_note            TEXT;

CREATE INDEX IF NOT EXISTS roles_product_idx  ON public.roles (product);
CREATE INDEX IF NOT EXISTS roles_products_gin ON public.roles USING GIN (products);


-- ================================================================================================
-- 6. Check: every line should say "present"
-- ================================================================================================
-- "same owner as applications" matters because row security would block the site if the new tables
-- belonged to a different database user from the one that owns the rest.

WITH expected_columns (table_label, column_list) AS (
  VALUES
    ('hzn_consent_event',
     'id organisation_id subject_kind subject_id_scheme subject_id scope action notice_version notice_hash occurred_at actor_kind actor_id actor_name source ip_address user_agent reason'),
    ('hzn_personal_foundation',
     'organisation_id subject_kind subject_id_scheme subject_id processing_status payload_enc key_id has_birth_time time_precision place_precision has_coordinates timezone_resolved input_hash consent_version consent_granted_at consent_ref source created_at updated_at'),
    ('hzn_recompute_request',
     'id organisation_id subject_kind subject_id_scheme subject_id reason status requested_at updated_at input_hash correlation_id application_ref attempts last_error'),
    ('aquin_programs',
     'id slug name level discipline delivery_model virtual_pct partner_type regulated regulatory_note is_published sort_order created_at'),
    ('mail_drafts',
     'id user_id message_id thread_id in_reply_to to_addrs cc_addrs bcc_addrs subject body_text body_html attachments version client_id sent_at created_at updated_at'),
    ('mail_draft_revisions',
     'id draft_id version subject body_text body_html to_addrs cc_addrs bcc_addrs attachments created_at'),
    ('applications',
     'programme_choice programme_engagement_note programme_engagement_url fee_waiver_granted fee_waiver_reason'),
    ('roles',
     'product products openings requires_precise_location security_note application_fee_amount application_fee_currency keywords learning_outcomes qualification_type qualifications specialisations no_of_interns perks internship_mode working_days_per_week hours_per_week project_hours_per_day wellbeing_hours_per_day engagement_notes division_id research_classification scale_min_exp scale_max_exp skill_categories career_level job_status valid_through preferred_skills tools deliverables evaluation_criteria reporting_to collaborates_with application_instructions integrity_note')
),
expected_indexes (table_label, index_label) AS (
  VALUES
    ('hzn_consent_event',       'hzn_consent_event_subject_idx'),
    ('hzn_consent_event',       'hzn_consent_event_occurred_idx'),
    ('hzn_personal_foundation', 'hzn_personal_foundation_pkey'),
    ('hzn_personal_foundation', 'hzn_personal_foundation_status_idx'),
    ('hzn_personal_foundation', 'hzn_personal_foundation_key_idx'),
    ('hzn_recompute_request',   'hzn_recompute_request_pending_uq'),
    ('hzn_recompute_request',   'hzn_recompute_request_status_idx'),
    ('aquin_programs',          'aquin_programs_slug_key'),
    ('aquin_programs',          'aquin_programs_model_idx'),
    ('mail_drafts',             'mail_drafts_user_idx'),
    ('mail_drafts',             'mail_drafts_msg_idx'),
    ('mail_draft_revisions',    'mail_draft_rev_idx'),
    ('roles',                   'roles_product_idx'),
    ('roles',                   'roles_products_gin')
),
new_tables (table_label) AS (
  VALUES ('hzn_consent_event'), ('hzn_personal_foundation'), ('hzn_recompute_request'),
         ('aquin_programs'), ('mail_drafts'), ('mail_draft_revisions')
),
checks (sort_group, table_label, what, is_there) AS (
  SELECT 1, e.table_label, 'table',
         to_regclass('public.' || e.table_label) IS NOT NULL
    FROM expected_columns e
  UNION ALL
  SELECT 2, e.table_label, 'column ' || c.column_label,
         EXISTS (SELECT 1 FROM pg_attribute a
                  WHERE a.attrelid = to_regclass('public.' || e.table_label)
                    AND a.attname = c.column_label
                    AND a.attnum > 0
                    AND NOT a.attisdropped)
    FROM expected_columns e
   CROSS JOIN LATERAL unnest(string_to_array(e.column_list, ' ')) AS c(column_label)
  UNION ALL
  SELECT 3, i.table_label, 'index ' || i.index_label,
         EXISTS (SELECT 1 FROM pg_index x
                  WHERE x.indexrelid = to_regclass('public.' || i.index_label)
                    AND x.indrelid = to_regclass('public.' || i.table_label))
    FROM expected_indexes i
  UNION ALL
  SELECT 4, n.table_label, 'row security switched on',
         EXISTS (SELECT 1 FROM pg_class t
                  WHERE t.oid = to_regclass('public.' || n.table_label)
                    AND t.relrowsecurity)
    FROM new_tables n
  UNION ALL
  SELECT 5, n.table_label, 'no access for the public data API',
         to_regclass('public.' || n.table_label) IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM pg_class t
                          CROSS JOIN LATERAL aclexplode(t.relacl) AS g
                          JOIN pg_roles r ON r.oid = g.grantee
                          WHERE t.oid = to_regclass('public.' || n.table_label)
                            AND r.rolname IN ('anon', 'authenticated'))
    FROM new_tables n
  UNION ALL
  SELECT 6, n.table_label, 'same owner as applications',
         EXISTS (SELECT 1 FROM pg_class t
                   JOIN pg_class existing ON existing.oid = to_regclass('public.applications')
                  WHERE t.oid = to_regclass('public.' || n.table_label)
                    AND t.relowner = existing.relowner)
    FROM new_tables n
)
SELECT table_label AS "table",
       what        AS "expected",
       CASE WHEN is_there THEN 'present' ELSE 'MISSING' END AS "result"
  FROM checks
 ORDER BY is_there, sort_group, table_label, what;

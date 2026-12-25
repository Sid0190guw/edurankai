-- db/page-owned-tables.sql: tables and columns that only a page or an API route creates.
--
-- Each of these is written inside the screen that uses it, to be created the first time somebody
-- opens that screen. Production has refused schema changes made by a page view since 2026-08-23, so
-- on the live site the first person to open one found it broken, and nothing else could create it.
--
-- WHO RUNS THIS. The "Create module tables" button on /admin/setup, through
-- src/lib/bootstrap-modules.ts. It can also be run by hand; every statement is IF NOT EXISTS, so a
-- second run changes nothing. Nothing here deletes, retypes or fills in a row.
--
-- The definitions are copied from the pages named beside them. When one changes, change both:
-- src/lib/page-owned-tables.test.ts fails while they differ. A heading that says nothing creates
-- it any more names the file that still uses it instead, and the test checks that it still does.

-- src/pages/admin/intl-payments.astro
CREATE TABLE IF NOT EXISTS application_intl_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent_id UUID,
  country VARCHAR(80),
  preferred_method VARCHAR(40),
  applicant_notes TEXT,
  admin_notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  invoice_url TEXT,
  reviewer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- src/pages/portal/discussion.astro
CREATE TABLE IF NOT EXISTS discussions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES discussions(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  category TEXT DEFAULT 'general',
  is_pinned BOOLEAN DEFAULT false,
  is_deleted BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS discussion_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID REFERENCES discussions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT DEFAULT 'like',
  UNIQUE (post_id, user_id)
);

-- src/pages/api/hiring/draft-reminders.ts and task-reminders.ts
CREATE TABLE IF NOT EXISTS draft_reminder_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  reminder_no INT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS draft_reminder_email_idx ON draft_reminder_log (email);
CREATE TABLE IF NOT EXISTS task_reminder_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL,
  kind VARCHAR(10) NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (application_id, kind)
);

-- src/pages/admin/hei/crawlers.astro and src/pages/api/cron/hei-refresh.ts
CREATE TABLE IF NOT EXISTS hei_crawlers (
  id SERIAL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  sources_count INTEGER NOT NULL DEFAULT 0,
  records_24h INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS hei_miner_state (
  id TEXT PRIMARY KEY,
  country TEXT NOT NULL DEFAULT 'India',
  next_offset INTEGER NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ,
  last_report JSONB
);

-- src/pages/portal/employee.astro
CREATE TABLE IF NOT EXISTS hr_task_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL,
  log_date DATE NOT NULL,
  task TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'done',
  percent INT NOT NULL DEFAULT 100,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_task_log_emp_date_idx ON hr_task_log (employee_id, log_date);
ALTER TABLE hr_clock_events ADD COLUMN IF NOT EXISTS face_photo TEXT;

-- src/lib/credit-ledger.ts, read by the credit pages
CREATE TABLE IF NOT EXISTS hr_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL,
  reviewer_name TEXT,
  reviewer_id UUID,
  rating INT,
  note TEXT NOT NULL DEFAULT '',
  period TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_reviews_emp_idx ON hr_reviews (employee_id, created_at DESC);

-- src/pages/portal/jobs.astro
CREATE TABLE IF NOT EXISTS jobs_board (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(200) UNIQUE,
  posted_by_user_id UUID,
  company VARCHAR(200),
  company_logo_url TEXT,
  title TEXT,
  kind VARCHAR(20),
  location VARCHAR(120),
  remote_ok BOOLEAN DEFAULT false,
  salary_range VARCHAR(80),
  stipend_inr_per_month INT,
  description TEXT,
  requirements JSONB DEFAULT '[]'::jsonb,
  apply_url TEXT,
  apply_email VARCHAR(200),
  is_active BOOLEAN DEFAULT true,
  posted_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS job_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID,
  user_id UUID,
  resume_url TEXT,
  cover_letter TEXT,
  status VARCHAR(20) DEFAULT 'submitted',
  applied_at TIMESTAMPTZ DEFAULT NOW()
);

-- src/pages/api/portal/meet/[id]/signal.ts
CREATE TABLE IF NOT EXISTS meet_signals (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL,
  from_peer TEXT NOT NULL,
  to_peer TEXT,
  kind TEXT NOT NULL,
  payload JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meet_signals_room ON meet_signals (room_id, id);
CREATE TABLE IF NOT EXISTS meet_presence (
  room_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  name TEXT,
  last_seen TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (room_id, peer_id)
);

-- src/pages/api/offline/sync.ts
CREATE TABLE IF NOT EXISTS offline_work (
  client_id TEXT PRIMARY KEY,
  user_id UUID,
  kind TEXT,
  payload JSONB,
  created_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offline_work_user_idx ON offline_work (user_id);
CREATE INDEX IF NOT EXISTS offline_work_kind_idx ON offline_work (kind);

-- src/pages/portal/mail.astro
CREATE TABLE IF NOT EXISTS portal_mail_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject TEXT,
  snippet TEXT,
  participants JSONB DEFAULT '[]'::jsonb,
  last_message_at TIMESTAMPTZ DEFAULT NOW(),
  has_attachments BOOLEAN DEFAULT false,
  labels JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS portal_mail_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID REFERENCES portal_mail_threads(id) ON DELETE CASCADE,
  from_user_id UUID,
  from_email VARCHAR(200),
  to_emails JSONB DEFAULT '[]'::jsonb,
  cc_emails JSONB DEFAULT '[]'::jsonb,
  body_html TEXT,
  body_text TEXT,
  attachments JSONB DEFAULT '[]'::jsonb,
  sent_at TIMESTAMPTZ DEFAULT NOW(),
  is_encrypted BOOLEAN DEFAULT false,
  ciphertext TEXT
);
CREATE TABLE IF NOT EXISTS portal_mail_thread_state (
  user_id UUID,
  thread_id UUID,
  is_starred BOOLEAN DEFAULT false,
  is_archived BOOLEAN DEFAULT false,
  is_read BOOLEAN DEFAULT false,
  folder VARCHAR(40) DEFAULT 'inbox',
  snooze_until TIMESTAMPTZ,
  PRIMARY KEY (user_id, thread_id)
);
CREATE TABLE IF NOT EXISTS portal_mail_labels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  name VARCHAR(80),
  color VARCHAR(20) DEFAULT '#67e8f9',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS portal_mail_thread_labels (
  thread_id UUID,
  label_id UUID,
  user_id UUID,
  PRIMARY KEY (thread_id, label_id, user_id)
);

-- src/pages/api/tests/log-event.ts. Advisory records only: a person decides what they mean.
CREATE TABLE IF NOT EXISTS test_attempt_events (
  id BIGSERIAL PRIMARY KEY,
  attempt_id UUID NOT NULL,
  event_type VARCHAR(60) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'info',
  detail JSONB,
  client_ts TIMESTAMPTZ,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tae_attempt_idx ON test_attempt_events (attempt_id, created_at DESC);

-- src/pages/api/aquintutor/interview/id-doc.ts
ALTER TABLE ai_interview_sessions ADD COLUMN IF NOT EXISTS id_doc_url TEXT;

-- src/pages/admin/paid-stuck.astro and src/pages/api/admin/applications/{approve,reject}-intent.ts
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS materialise_error TEXT;
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS paid_order_id TEXT;
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS decided_by UUID;
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE application_intents ADD COLUMN IF NOT EXISTS decision_note TEXT;

-- src/pages/admin/applications/{index,new,[id]}.astro and src/pages/api/admin/applications/approve-intent.ts
ALTER TABLE applications ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS task_sent_at TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_waiver_granted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_waiver_reason TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_waiver_approved_by UUID;

-- src/pages/api/admin/hei/{ipeds,ipeds-metrics}.ts
ALTER TABLE hei_institutions ADD COLUMN IF NOT EXISTS ipeds_unit_id TEXT;
ALTER TABLE hei_institutions ADD COLUMN IF NOT EXISTS grad_rate NUMERIC;
CREATE INDEX IF NOT EXISTS hei_institutions_ipeds_idx ON hei_institutions (ipeds_unit_id);

-- src/lib/auth/identity-review.ts writes this column, and nothing creates it any more. The ID
-- document endpoint used to add it; since it handed its record to that file, this is the only copy.
ALTER TABLE identity_verifications ADD COLUMN IF NOT EXISTS id_card_blob_url TEXT;

-- src/pages/api/auth/enroll-face-selfie.ts
ALTER TABLE user_face_enrollments ADD COLUMN IF NOT EXISTS selfie_url TEXT;

-- src/lib/mail.ts, the server settings screen
ALTER TABLE mail_config ADD COLUMN IF NOT EXISTS smtp_insecure BOOLEAN NOT NULL DEFAULT false;

-- src/pages/portal/parent.astro
ALTER TABLE parent_child_links ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';

-- src/pages/admin/partnerships.astro and src/lib/payment-effects.ts
ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS starter_fee_paid BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS fee_payment_id TEXT;
ALTER TABLE partnership_applications ADD COLUMN IF NOT EXISTS fee_paid_at TIMESTAMPTZ;

-- src/pages/api/admin/payments/{refund,refund-manual}.ts and src/lib/payment-effects.ts
ALTER TABLE payments ADD COLUMN IF NOT EXISTS duplicate_of_application UUID;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_id VARCHAR(64);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_amount BIGINT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_mode VARCHAR(20);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded_by_user_id UUID;

-- src/lib/resume.ts, the shared link
ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_slug TEXT;
ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_expires TIMESTAMPTZ;
ALTER TABLE resume_submissions ADD COLUMN IF NOT EXISTS share_views INT NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS resume_share_slug_idx ON resume_submissions (share_slug) WHERE share_slug IS NOT NULL;

-- src/pages/aquintutor/{customize,signup}.astro, src/pages/portal/signup.astro, src/pages/hei/register.astro
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar VARCHAR(40);
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_languages JSONB DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS show_on_leaderboard BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_given_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_ip VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS institution_id UUID;

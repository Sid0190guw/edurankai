-- src/lib/mailplatform/domains/domains-schema.sql
-- GENERATED from DOMAIN_DDL in ./store.ts (domainSchemaSql). Do not edit by hand.
--
-- Run AFTER db/mail-platform-schema.sql: every table here refers to a table created there.
-- Additive and safe to run twice.

BEGIN;

ALTER TABLE mp_mailboxes ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'active';

CREATE INDEX IF NOT EXISTS mp_mailbox_status_idx ON mp_mailboxes(org_id, status) WHERE deleted_at IS NULL;

ALTER TABLE mp_sending_identities ADD COLUMN IF NOT EXISTS purpose VARCHAR(32);

CREATE TABLE IF NOT EXISTS mp_secrets (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id UUID NOT NULL REFERENCES mp_organizations(id) ON DELETE CASCADE,
     purpose VARCHAR(40) NOT NULL,
     envelope JSONB NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     destroyed_at TIMESTAMPTZ
   );

CREATE INDEX IF NOT EXISTS mp_secrets_org_idx ON mp_secrets(org_id, purpose) WHERE destroyed_at IS NULL;

CREATE TABLE IF NOT EXISTS mp_alias_targets (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id UUID NOT NULL REFERENCES mp_organizations(id) ON DELETE CASCADE,
     alias_id UUID NOT NULL REFERENCES mp_aliases(id) ON DELETE CASCADE,
     destination_address VARCHAR(320) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE(alias_id, destination_address)
   );

CREATE INDEX IF NOT EXISTS mp_alias_targets_org_idx ON mp_alias_targets(org_id);

CREATE TABLE IF NOT EXISTS mp_mailbox_settings (
     mailbox_id UUID PRIMARY KEY REFERENCES mp_mailboxes(id) ON DELETE CASCADE,
     org_id UUID NOT NULL REFERENCES mp_organizations(id) ON DELETE CASCADE,
     forward_to TEXT[] NOT NULL DEFAULT '{}',
     forward_keep_copy BOOLEAN NOT NULL DEFAULT true,
     auto_reply_enabled BOOLEAN NOT NULL DEFAULT false,
     auto_reply_subject VARCHAR(200),
     auto_reply_body TEXT,
     auto_reply_starts_at TIMESTAMPTZ,
     auto_reply_ends_at TIMESTAMPTZ,
     auto_reply_interval_days INT NOT NULL DEFAULT 7,
     auto_reply_external BOOLEAN NOT NULL DEFAULT true,
     auto_reply_internal BOOLEAN NOT NULL DEFAULT true,
     signature_text TEXT,
     signature_html TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );

CREATE TABLE IF NOT EXISTS mp_auto_reply_log (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     mailbox_id UUID NOT NULL REFERENCES mp_mailboxes(id) ON DELETE CASCADE,
     sender_address VARCHAR(320) NOT NULL,
     replied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE(mailbox_id, sender_address)
   );

CREATE TABLE IF NOT EXISTS mp_domain_health (
     domain_id UUID PRIMARY KEY REFERENCES mp_domains(id) ON DELETE CASCADE,
     org_id UUID NOT NULL REFERENCES mp_organizations(id) ON DELETE CASCADE,
     checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     ownership_verified BOOLEAN NOT NULL DEFAULT false,
     sending_ready BOOLEAN NOT NULL DEFAULT false,
     receiving_ready BOOLEAN NOT NULL DEFAULT false,
     payload JSONB NOT NULL DEFAULT '{}'::jsonb
   );

COMMIT;

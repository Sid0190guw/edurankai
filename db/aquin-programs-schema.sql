-- The AquinTutor programme catalogue table (src/lib/aquin-programs.ts).
--
-- The live health check (/api/health) reports one module table not yet created; it is this one.
-- Its only creator is ensureProgramsSchema(), and request-time DDL is switched off in production,
-- so /aquintutor/programs cannot list any programme until the table exists. Once it does, the page
-- seeds the catalogue itself on its next load (INSERT ... ON CONFLICT DO NOTHING).
--
-- Run by hand, once: paste into the Supabase SQL editor, or run it the same way as
-- db/mail-access-policy.sql. Idempotent: running it again changes nothing.

CREATE TABLE IF NOT EXISTS aquin_programs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  level            TEXT NOT NULL DEFAULT 'Bachelor',
  discipline       TEXT NOT NULL DEFAULT '',
  delivery_model   INT  NOT NULL DEFAULT 1,
  virtual_pct      INT  NOT NULL DEFAULT 100,
  partner_type     TEXT NOT NULL DEFAULT '',
  regulated        BOOLEAN NOT NULL DEFAULT false,
  regulatory_note  TEXT NOT NULL DEFAULT '',
  is_published     BOOLEAN NOT NULL DEFAULT true,
  sort_order       INT  NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS aquin_programs_model_idx ON aquin_programs (delivery_model, sort_order);

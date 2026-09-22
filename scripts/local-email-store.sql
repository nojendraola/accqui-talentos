-- Local backing data for the email path. NOT a Supabase migration.
--
-- These are copies of the REAL definitions, so the local rows obey the same
-- constraints as the hosted ones:
--   email_sends             — supabase/migrations/0017_email_sends_and_outbox.sql
--   email_suppressions      — supabase/migrations/0021_restart_london_campaign.sql
--   email_template_overrides— supabase/migrations/0006 + 0007 (disabled)
--
-- Table names are prefixed `public_` because this database has no PostgREST in
-- front of it; scripts/local-supabase-data-stub.mjs maps /rest/v1/<table> onto
-- them. RLS is deliberately not reproduced: all three are service-role-only and
-- the service-role client bypasses RLS by design, so nothing that would
-- otherwise apply is being skipped. Policies are not testable here and must
-- never be described as if they were.
--
--   createdb -h 127.0.0.1 -p 55433 accqui_email_local
--   psql -h 127.0.0.1 -p 55433 -d accqui_email_local -f scripts/local-email-store.sql

create extension if not exists pgcrypto;

create table if not exists public_email_sends (
  id uuid primary key default gen_random_uuid(),
  template_key text not null,
  to_email text not null,
  status text not null check (status in ('sent','failed','skipped_disabled','skipped_no_key')),
  error text,
  resend_id text,
  entity_type text,
  entity_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public_email_suppressions (
  email text primary key,
  reason text not null,
  source text,
  created_at timestamptz not null default now()
);

create table if not exists public_email_template_overrides (
  template_key text primary key,
  subject text,
  text_body text,
  html_body text,
  disabled boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

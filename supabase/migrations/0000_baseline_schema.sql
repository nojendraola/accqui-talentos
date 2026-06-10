-- 0000: RECONSTRUCTED BASELINE — full production schema, introspected from
-- the live database on 2026-06-11.
--
-- WHY THIS FILE EXISTS:
-- Production was built from two disjoint ledgers. Four migrations
-- (20260605151753 create_waitlist_and_applications, 20260605154031
-- talentos_full_schema, 20260605154845 phase_1b_roles_gdpr_storage_superadmin,
-- 20260606192801 anon_upload_policy_and_superadmin_allowlist) are registered
-- in prod's supabase_migrations.schema_migrations but their SQL was never
-- committed to this repo. The repo's 0001–0010 were applied by hand through
-- the SQL editor and never registered. Result: 13 of 24 tables, all 9 enums,
-- all 7 functions, all 6 storage buckets and every storage policy existed
-- only server-side. This file closes that gap: it is the single source of
-- truth for standing the database up from nothing.
--
-- WHEN TO RUN IT:
--   - Fresh environment / disaster recovery: run this file FIRST, then
--     0001–0010 in order. Everything here is idempotent and everything in
--     0001–0010 is guarded, so the overlap between them is harmless.
--   - Current production: DO NOT run. Every object below already exists.
--     (If it is run by accident, the idempotency guards — create table if
--     not exists, DO-block enum guards, create or replace function, drop
--     policy if exists — make it a no-op. That is the safety net, not an
--     invitation.)
--
-- HOW IT WAS BUILT: introspected via information_schema/pg_catalog
-- (pg_attribute/pg_attrdef for columns, pg_constraint for PK/FK/checks,
-- pg_enum for enums, pg_get_functiondef() for functions, pg_get_triggerdef()
-- for triggers, pg_policies for public + storage policies, pg_indexes for
-- indexes, storage.buckets for buckets). See docs/DB_BASELINE.md for the
-- exact queries and the drift-check procedure.
--
-- ORDER: extensions → enums → functions → tables → indexes → triggers →
-- RLS enable → policies → storage buckets → storage policies → grants.
--
-- KNOWN PROD QUIRKS reproduced faithfully (do not "fix" here — prod has
-- them, and a baseline that diverges from prod is worse than a quirky one):
--   - candidate_answers has BOTH the unique constraint
--     candidate_answers_applicant_id_question_key_key AND the redundant
--     unique index candidate_answers_applicant_question_uq (double-applied
--     across the two ledgers).
--   - audit_logs has near-duplicate index pairs (audit_actor_idx vs
--     audit_logs_actor_idx, audit_entity_idx vs audit_logs_entity_idx).

-- ────────────────────────────────────────────────────────────────────────────
-- 1. Extensions
-- ────────────────────────────────────────────────────────────────────────────
-- Supabase provisions plpgsql, pg_stat_statements, supabase_vault and
-- wrappers by default; only the ones our schema actually calls are pinned.
create extension if not exists pgcrypto with schema extensions;   -- gen_random_uuid()
create extension if not exists "uuid-ossp" with schema extensions;

-- ────────────────────────────────────────────────────────────────────────────
-- 2. Enums (9)
-- ────────────────────────────────────────────────────────────────────────────
do $$ begin
  create type public.application_status as enum (
    'new', 'ai_reviewed', 'manual_review', 'shortlisted', 'interview_invited',
    'interview_booked', 'interview_complete', 'task_sent', 'offer', 'accepted',
    'waitlisted', 'rejected', 'withdrawn'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.beta_tester_level as enum ('bronze', 'silver', 'gold', 'founding_tester');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.bug_severity as enum ('low', 'medium', 'high', 'critical');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.bug_status as enum ('new', 'triaged', 'in_progress', 'fixed', 'wont_fix');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.community_post_kind as enum ('announcement', 'discussion');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.interview_outcome as enum (
    'pending', 'passed', 'failed', 'no_show', 'rescheduled', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.research_category as enum (
    'deposit_disputes', 'maintenance_issues', 'scam_listings', 'guarantor_problems',
    'property_condition', 'bills_utilities', 'move_in_problems', 'move_out_problems',
    'agent_communication', 'landlord_communication', 'other'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.upload_kind as enum ('cv', 'portfolio', 'audio', 'video', 'evidence', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.user_role as enum (
    'super_admin', 'admin', 'applicant', 'contributor', 'ambassador',
    'beta_tester', 'community_member'
  );
exception when duplicate_object then null; end $$;

-- ────────────────────────────────────────────────────────────────────────────
-- 3. Functions (7) — verbatim from pg_get_functiondef() against prod
-- ────────────────────────────────────────────────────────────────────────────

-- Single RLS helper every admin policy leans on. SECURITY DEFINER so it can
-- read profiles regardless of the caller's own row visibility.
CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'super_admin')
  );
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_email_template_override_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

-- Auto-provisions a profile on signup; the allowlisted emails bootstrap the
-- first super_admin accounts.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  initial_role public.user_role := 'applicant';
begin
  if lower(new.email) in ('ola@accqui.com', 'nojendraola@gmail.com') then
    initial_role := 'super_admin';
  end if;

  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name',
             new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    initial_role
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;

-- Event-trigger body: every CREATE TABLE in public gets RLS enabled, so a
-- forgotten "alter table ... enable row level security" can never ship an
-- open table.
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

-- Atomic upvote: avoids the read-modify-write race a client-side increment
-- would have.
CREATE OR REPLACE FUNCTION public.increment_feature_vote(request_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  new_count integer;
begin
  update public.feature_requests
    set votes = coalesce(votes, 0) + 1
    where id = request_id
    returning votes into new_count;

  if new_count is null then
    raise exception 'feature_request not found: %', request_id
      using errcode = 'no_data_found';
  end if;

  return new_count;
end;
$function$;

-- Read-only posture snapshot for audits (service-role only, see grants below).
CREATE OR REPLACE FUNCTION public._db_audit()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare
  result jsonb;
begin
  with
  -- Every public table + whether RLS is enabled on it
  t as (
    select c.relname as table_name,
           c.relrowsecurity as rls_enabled,
           c.relforcerowsecurity as rls_forced,
           (select count(*) from pg_indexes i where i.schemaname='public' and i.tablename = c.relname) as index_count
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname
  ),
  -- Every RLS policy on every public table
  p as (
    select schemaname, tablename, policyname, cmd, permissive, roles::text as roles, qual, with_check
    from pg_policies
    where schemaname = 'public'
    order by tablename, policyname
  ),
  -- Every public index (excluding primary keys)
  ix as (
    select schemaname, tablename, indexname, indexdef
    from pg_indexes
    where schemaname = 'public' and indexname not like '%_pkey'
    order by tablename, indexname
  ),
  -- Storage buckets
  sb as (
    select id, public as is_public, file_size_limit, allowed_mime_types
    from storage.buckets
    order by id
  ),
  -- Auth user count
  au as (select count(*) as user_count from auth.users)

  select jsonb_build_object(
    'generated_at', now(),
    'project_database', current_database(),
    'tables', (select jsonb_agg(to_jsonb(t.*) order by table_name) from t),
    'tables_without_rls', (select jsonb_agg(table_name order by table_name) from t where rls_enabled is false),
    'policies', (select jsonb_agg(to_jsonb(p.*) order by tablename, policyname) from p),
    'policy_counts_per_table', (
      select jsonb_object_agg(tablename, cnt)
      from (select tablename, count(*) as cnt from p group by tablename) x
    ),
    'indexes', (select jsonb_agg(to_jsonb(ix.*) order by tablename, indexname) from ix),
    'storage_buckets', (select jsonb_agg(to_jsonb(sb.*) order by id) from sb),
    'auth_user_count', (select user_count from au),
    'summary', jsonb_build_object(
      'table_count', (select count(*) from t),
      'tables_with_rls', (select count(*) from t where rls_enabled is true),
      'tables_without_rls', (select count(*) from t where rls_enabled is false),
      'policy_count', (select count(*) from p),
      'index_count', (select count(*) from ix),
      'storage_buckets', (select count(*) from sb),
      'private_buckets', (select count(*) from sb where is_public is false)
    )
  ) into result;
  return result;
end;
$function$;

-- ────────────────────────────────────────────────────────────────────────────
-- 4. Tables (24) — dependency order; FKs inline except the one circular pair
-- ────────────────────────────────────────────────────────────────────────────

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  avatar_url text,
  role public.user_role not null default 'applicant',
  university text,
  city text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_email_key unique (email)
);

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  source text not null default 'signup-cta',
  user_agent text,
  referrer text,
  created_at timestamptz not null default now()
);

create table if not exists public.applicants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  full_name text not null,
  phone text,
  city text,
  university text,
  availability text,
  linkedin_url text,
  portfolio_url text,
  github_url text,
  twitter_url text,
  source text,
  referrer text,
  consent_research boolean not null default false,
  consent_community boolean not null default false,
  consent_beta boolean not null default false,
  status public.application_status not null default 'new',
  draft boolean not null default true,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  role_interests text[] not null default array[]::text[],
  role_other text,
  gdpr_consent_at timestamptz,
  data_retention_until date,
  gdpr_consent_ip inet,
  data_export_requested_at timestamptz,
  data_deletion_requested_at timestamptz,
  email_verified_at timestamptz,
  country text,
  state text,
  constraint applicants_role_interests_max_three check (cardinality(role_interests) <= 3)
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  context jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.uploads (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid references public.applicants(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  kind public.upload_kind not null,
  bucket text not null,
  path text not null,
  filename text not null,
  mime_type text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);

create table if not exists public.candidate_answers (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  step smallint not null,
  question_key text not null,
  answer text,
  metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  input_method text not null default 'typed',
  transcript_confidence numeric,
  voice_provider text,
  audio_file_id uuid,
  edited_after_transcription boolean not null default false,
  original_transcript text,
  voice_consent_given boolean not null default false,
  voice_consent_at timestamptz,
  audio_storage_consent_given boolean not null default false,
  audio_storage_consent_at timestamptz,
  constraint candidate_answers_applicant_id_question_key_key unique (applicant_id, question_key),
  constraint candidate_answers_input_method_check
    check (input_method = any (array['typed'::text, 'voice'::text, 'mixed'::text]))
);

create table if not exists public.candidate_audio_submissions (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  question_id text not null,
  storage_path text,
  duration_seconds integer,
  provider text,
  transcript text,
  consent_given boolean not null default false,
  audio_storage_consent_given boolean not null default false,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.candidate_scores (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  ownership smallint,
  execution smallint,
  communication smallint,
  curiosity smallint,
  mission_alignment smallint,
  creativity smallint,
  reliability smallint,
  total_score smallint generated always as (
    coalesce(ownership::integer, 0) + coalesce(execution::integer, 0)
    + coalesce(communication::integer, 0) + coalesce(curiosity::integer, 0)
    + coalesce(mission_alignment::integer, 0) + coalesce(creativity::integer, 0)
    + coalesce(reliability::integer, 0)
  ) stored,
  summary text,
  strengths text[],
  weaknesses text[],
  recommended_role text,
  suggested_questions text[],
  risks text[],
  model text,
  prompt_tokens integer,
  completion_tokens integer,
  created_at timestamptz not null default now(),
  constraint candidate_scores_ownership_check check (ownership >= 0 and ownership <= 20),
  constraint candidate_scores_execution_check check (execution >= 0 and execution <= 20),
  constraint candidate_scores_communication_check check (communication >= 0 and communication <= 15),
  constraint candidate_scores_curiosity_check check (curiosity >= 0 and curiosity <= 15),
  constraint candidate_scores_mission_alignment_check check (mission_alignment >= 0 and mission_alignment <= 10),
  constraint candidate_scores_creativity_check check (creativity >= 0 and creativity <= 10),
  constraint candidate_scores_reliability_check check (reliability >= 0 and reliability <= 10)
);

-- interviews ↔ candidate_feedback_reports reference each other; the
-- interviews → feedback FK is added after both tables exist.
create table if not exists public.interviews (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  cal_booking_id text,
  scheduled_at timestamptz,
  duration_minutes integer default 30,
  meeting_url text,
  outcome public.interview_outcome not null default 'pending',
  notes text,
  scorecard jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  transcript_text text,
  transcript_source text,
  transcript_file_id uuid,
  notion_source_url text,
  ai_summary text,
  ai_strengths jsonb,
  ai_weaknesses jsonb,
  ai_risk_flags jsonb,
  ai_recommended_next_step text,
  ai_suggested_follow_up_questions jsonb,
  ai_interview_score integer,
  interviewer_notes text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  interview_recording_consent boolean not null default false,
  interview_transcript_consent boolean not null default false,
  feedback_processing_consent boolean not null default false,
  consent_timestamp timestamptz,
  feedback_generated boolean not null default false,
  feedback_sent boolean not null default false,
  feedback_report_id uuid,
  constraint interviews_transcript_source_check check (
    transcript_source is null
    or transcript_source = any (array['manual_paste'::text, 'file_upload'::text, 'notion'::text, 'meeting_integration'::text])
  )
);

create table if not exists public.candidate_feedback_reports (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  interview_id uuid not null references public.interviews(id) on delete cascade,
  role_applied_for text,
  feedback_status text not null default 'draft',
  feedback_summary text,
  thank_you_message text,
  what_went_well jsonb,
  strengths jsonb,
  improvement_areas jsonb,
  role_specific_feedback text,
  communication_feedback text,
  suggested_next_steps jsonb,
  recommended_learning_areas jsonb,
  recommended_resources jsonb,
  future_fit_note text,
  encouragement text,
  email_version text,
  generated_by_ai boolean not null default true,
  generated_at timestamptz,
  edited_by uuid references public.profiles(id) on delete set null,
  edited_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz,
  safety_status text not null default 'not_checked',
  safety_issues jsonb,
  flagged_phrases jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint candidate_feedback_status_check check (
    feedback_status = any (array['draft'::text, 'generated'::text, 'edited'::text, 'approved'::text, 'sent'::text, 'archived'::text, 'blocked'::text])
  ),
  constraint candidate_feedback_safety_status_check check (
    safety_status = any (array['not_checked'::text, 'passed'::text, 'failed'::text, 'needs_review'::text])
  )
);

-- Second half of the circular FK pair.
do $$ begin
  alter table public.interviews
    add constraint interviews_feedback_report_id_fkey
    foreign key (feedback_report_id) references public.candidate_feedback_reports(id) on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists public.interview_scorecards (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null references public.interviews(id) on delete cascade,
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  communication_score integer,
  ownership_score integer,
  role_fit_score integer,
  problem_solving_score integer,
  mission_fit_score integer,
  reliability_score integer,
  overall_score integer,
  recommendation text,
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.research_responses (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid references public.applicants(id) on delete set null,
  category public.research_category not null,
  question_key text not null,
  answer text not null,
  metadata jsonb,
  consent boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.contributors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  applicant_id uuid references public.applicants(id) on delete set null,
  email text not null,
  full_name text not null,
  skills text[],
  availability text,
  active boolean not null default true,
  projects_count integer not null default 0,
  deadlines_met integer not null default 0,
  joined_at timestamptz not null default now()
);

create table if not exists public.ambassadors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  full_name text not null,
  university text not null,
  referrals_count integer not null default 0,
  events_hosted integer not null default 0,
  active boolean not null default true,
  joined_at timestamptz not null default now()
);

create table if not exists public.beta_testers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  full_name text,
  level public.beta_tester_level not null default 'bronze',
  bugs_found integer not null default 0,
  feedback_count integer not null default 0,
  suggestions integer not null default 0,
  last_active timestamptz,
  joined_at timestamptz not null default now()
);

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references auth.users(id) on delete set null,
  kind public.community_post_kind not null default 'discussion',
  title text not null,
  body text,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.community_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  starts_at timestamptz,
  location text,
  url text,
  created_at timestamptz not null default now()
);

create table if not exists public.feature_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  applicant_id uuid references public.applicants(id) on delete set null,
  title text not null,
  description text,
  votes integer not null default 0,
  status text not null default 'new',
  created_at timestamptz not null default now()
);

create table if not exists public.bug_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  email text,
  title text not null,
  description text,
  severity public.bug_severity not null default 'medium',
  status public.bug_status not null default 'new',
  url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  url text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.email_template_overrides (
  template_key text primary key,
  subject text,
  text_body text,
  html_body text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  disabled boolean not null default false
);

create table if not exists public.email_otp_codes (
  email text primary key,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts smallint not null default 0,
  last_sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.admin_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null default 'admin',
  invited_by uuid references auth.users(id) on delete set null,
  token_hash text not null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint admin_invites_role_check check (role = 'admin'::text),
  constraint admin_invites_email_lowered check (email = lower(email))
);

-- ────────────────────────────────────────────────────────────────────────────
-- 5. Indexes (52 beyond PK/unique constraints)
-- ────────────────────────────────────────────────────────────────────────────

create index if not exists admin_invites_email_idx on public.admin_invites using btree (email);
create index if not exists admin_invites_expires_at_idx on public.admin_invites using btree (expires_at);
create unique index if not exists admin_invites_one_pending_per_email on public.admin_invites using btree (email) where (accepted_at is null and revoked_at is null);
create index if not exists admin_invites_token_hash_idx on public.admin_invites using btree (token_hash);

create unique index if not exists ambassadors_email_unique on public.ambassadors using btree (lower(email));
create index if not exists ambassadors_university_idx on public.ambassadors using btree (lower(university));

create index if not exists applicants_email_idx on public.applicants using btree (lower(email));
create unique index if not exists applicants_email_unique on public.applicants using btree (lower(email)) where (draft = false);
create index if not exists applicants_role_interests_gin on public.applicants using gin (role_interests);
create index if not exists applicants_status_idx on public.applicants using btree (status);
create index if not exists applicants_status_submitted_idx on public.applicants using btree (status, submitted_at desc) where (draft = false);
create index if not exists applicants_submitted_idx on public.applicants using btree (submitted_at desc nulls last);
create index if not exists applicants_university_idx on public.applicants using btree (lower(university));
create index if not exists applicants_user_id_idx on public.applicants using btree (user_id);

-- audit_actor_idx/audit_entity_idx and audit_logs_actor_idx/audit_logs_entity_idx
-- are near-duplicates that both exist in prod (see header).
create index if not exists audit_actor_idx on public.audit_logs using btree (actor_id, created_at desc);
create index if not exists audit_created_idx on public.audit_logs using btree (created_at desc);
create index if not exists audit_entity_idx on public.audit_logs using btree (entity_type, entity_id);
create index if not exists audit_logs_actor_idx on public.audit_logs using btree (actor_id, created_at desc) where (actor_id is not null);
create index if not exists audit_logs_entity_idx on public.audit_logs using btree (entity_type, entity_id, created_at desc);

create unique index if not exists beta_testers_email_unique on public.beta_testers using btree (lower(email));
create index if not exists beta_testers_level_idx on public.beta_testers using btree (level);

create index if not exists bug_reports_status_idx on public.bug_reports using btree (status, created_at desc);

create index if not exists candidate_answers_applicant_idx on public.candidate_answers using btree (applicant_id);
-- Redundant twin of the unique constraint; both exist in prod (see header).
create unique index if not exists candidate_answers_applicant_question_uq on public.candidate_answers using btree (applicant_id, question_key);
create index if not exists candidate_answers_step_idx on public.candidate_answers using btree (step);

create index if not exists candidate_audio_applicant_idx on public.candidate_audio_submissions using btree (applicant_id, created_at desc);

create index if not exists candidate_feedback_applicant_idx on public.candidate_feedback_reports using btree (applicant_id, created_at desc);
create index if not exists candidate_feedback_interview_idx on public.candidate_feedback_reports using btree (interview_id);
create index if not exists candidate_feedback_reports_applicant_status_idx on public.candidate_feedback_reports using btree (applicant_id, feedback_status);

create index if not exists scores_applicant_idx on public.candidate_scores using btree (applicant_id);
create index if not exists scores_created_idx on public.candidate_scores using btree (created_at desc);
create index if not exists scores_total_idx on public.candidate_scores using btree (total_score desc);

create index if not exists community_comments_post_idx on public.community_comments using btree (post_id, created_at);
create index if not exists community_events_starts_idx on public.community_events using btree (starts_at);
create index if not exists community_posts_created_idx on public.community_posts using btree (pinned desc, created_at desc);

create unique index if not exists contributors_email_unique on public.contributors using btree (lower(email));

create index if not exists email_otp_codes_expires_at_idx on public.email_otp_codes using btree (expires_at);

create index if not exists feature_requests_status_idx on public.feature_requests using btree (status);
create index if not exists feature_requests_votes_idx on public.feature_requests using btree (votes desc);

create index if not exists interview_scorecards_interview_idx on public.interview_scorecards using btree (interview_id);

create index if not exists interviews_applicant_idx on public.interviews using btree (applicant_id);
create index if not exists interviews_outcome_idx on public.interviews using btree (outcome);
create index if not exists interviews_scheduled_idx on public.interviews using btree (scheduled_at desc nulls last);

create index if not exists notifications_user_idx on public.notifications using btree (user_id, read_at nulls first, created_at desc);

create index if not exists profiles_role_idx on public.profiles using btree (role);

create index if not exists research_applicant_idx on public.research_responses using btree (applicant_id);
create index if not exists research_category_idx on public.research_responses using btree (category);
create index if not exists research_created_idx on public.research_responses using btree (created_at desc);

create index if not exists uploads_applicant_idx on public.uploads using btree (applicant_id);
create index if not exists uploads_kind_idx on public.uploads using btree (kind);

create index if not exists waitlist_created_at_desc on public.waitlist using btree (created_at desc);
create unique index if not exists waitlist_email_unique on public.waitlist using btree (lower(email));

-- ────────────────────────────────────────────────────────────────────────────
-- 6. Triggers (9 row triggers + 1 event trigger)
-- ────────────────────────────────────────────────────────────────────────────

drop trigger if exists applicants_set_updated_at on public.applicants;
create trigger applicants_set_updated_at
  before update on public.applicants
  for each row execute function public.set_updated_at();

drop trigger if exists bug_reports_set_updated_at on public.bug_reports;
create trigger bug_reports_set_updated_at
  before update on public.bug_reports
  for each row execute function public.set_updated_at();

drop trigger if exists candidate_answers_set_updated on public.candidate_answers;
create trigger candidate_answers_set_updated
  before update on public.candidate_answers
  for each row execute function public.set_updated_at();

drop trigger if exists candidate_feedback_reports_set_updated_at on public.candidate_feedback_reports;
create trigger candidate_feedback_reports_set_updated_at
  before update on public.candidate_feedback_reports
  for each row execute function public.set_updated_at();

drop trigger if exists community_posts_set_updated_at on public.community_posts;
create trigger community_posts_set_updated_at
  before update on public.community_posts
  for each row execute function public.set_updated_at();

drop trigger if exists email_template_overrides_updated_at on public.email_template_overrides;
create trigger email_template_overrides_updated_at
  before update on public.email_template_overrides
  for each row execute function public.set_email_template_override_updated_at();

drop trigger if exists interview_scorecards_set_updated_at on public.interview_scorecards;
create trigger interview_scorecards_set_updated_at
  before update on public.interview_scorecards
  for each row execute function public.set_updated_at();

drop trigger if exists interviews_set_updated_at on public.interviews;
create trigger interviews_set_updated_at
  before update on public.interviews
  for each row execute function public.set_updated_at();

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Signup → profile provisioning. Requires owner-level rights on auth.users;
-- works via the dashboard SQL editor or supabase migrations (postgres role).
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Event trigger: auto-enable RLS on every new public table. CREATE EVENT
-- TRIGGER is not idempotent, hence the guard.
do $$ begin
  if not exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    create event trigger ensure_rls
      on ddl_command_end
      when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      execute function public.rls_auto_enable();
  end if;
end $$;

-- ────────────────────────────────────────────────────────────────────────────
-- 7. RLS enable (all 24 tables; email_otp_codes deliberately has NO policies —
--    deny-all means service-role access only)
-- ────────────────────────────────────────────────────────────────────────────

alter table public.admin_invites enable row level security;
alter table public.ambassadors enable row level security;
alter table public.applicants enable row level security;
alter table public.audit_logs enable row level security;
alter table public.beta_testers enable row level security;
alter table public.bug_reports enable row level security;
alter table public.candidate_answers enable row level security;
alter table public.candidate_audio_submissions enable row level security;
alter table public.candidate_feedback_reports enable row level security;
alter table public.candidate_scores enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_events enable row level security;
alter table public.community_posts enable row level security;
alter table public.contributors enable row level security;
alter table public.email_otp_codes enable row level security;
alter table public.email_template_overrides enable row level security;
alter table public.feature_requests enable row level security;
alter table public.interview_scorecards enable row level security;
alter table public.interviews enable row level security;
alter table public.notifications enable row level security;
alter table public.profiles enable row level security;
alter table public.research_responses enable row level security;
alter table public.uploads enable row level security;
alter table public.waitlist enable row level security;

-- ────────────────────────────────────────────────────────────────────────────
-- 8. RLS policies — public schema (54)
-- ────────────────────────────────────────────────────────────────────────────

-- admin_invites
drop policy if exists "Admins can read invites" on public.admin_invites;
create policy "Admins can read invites" on public.admin_invites
  for select to authenticated using (is_admin());

drop policy if exists "Super-admins can manage invites" on public.admin_invites;
create policy "Super-admins can manage invites" on public.admin_invites
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin'::public.user_role))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin'::public.user_role));

-- ambassadors
drop policy if exists "admins read ambassadors" on public.ambassadors;
create policy "admins read ambassadors" on public.ambassadors
  for select to authenticated using (is_admin());

drop policy if exists "user reads own ambassador row" on public.ambassadors;
create policy "user reads own ambassador row" on public.ambassadors
  for select to authenticated using (user_id = auth.uid());

-- applicants
drop policy if exists "admins read all applicants" on public.applicants;
create policy "admins read all applicants" on public.applicants
  for select to authenticated using (is_admin());

drop policy if exists "admins update applicants" on public.applicants;
create policy "admins update applicants" on public.applicants
  for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "anon read own in-progress draft" on public.applicants;
create policy "anon read own in-progress draft" on public.applicants
  for select to anon using (draft = true and user_id is null);

drop policy if exists "anyone can create an applicant row" on public.applicants;
create policy "anyone can create an applicant row" on public.applicants
  for insert to anon, authenticated
  with check (
    char_length(email) >= 3 and char_length(email) <= 254
    and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    and char_length(full_name) >= 1 and char_length(full_name) <= 200
  );

drop policy if exists "applicant reads their own row" on public.applicants;
create policy "applicant reads their own row" on public.applicants
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "update in-progress draft" on public.applicants;
create policy "update in-progress draft" on public.applicants
  for update to anon, authenticated
  using (draft = true and (user_id is null or user_id = auth.uid()))
  with check (user_id is null or user_id = auth.uid());

-- audit_logs
drop policy if exists "admins read audit logs" on public.audit_logs;
create policy "admins read audit logs" on public.audit_logs
  for select to authenticated using (is_admin());

-- beta_testers
drop policy if exists "admins read beta testers" on public.beta_testers;
create policy "admins read beta testers" on public.beta_testers
  for select to authenticated using (is_admin());

drop policy if exists "anyone can sign up as beta tester" on public.beta_testers;
create policy "anyone can sign up as beta tester" on public.beta_testers
  for insert to anon, authenticated
  with check (
    char_length(email) >= 3 and char_length(email) <= 254
    and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  );

drop policy if exists "beta tester reads own row" on public.beta_testers;
create policy "beta tester reads own row" on public.beta_testers
  for select to authenticated using (user_id = auth.uid());

-- bug_reports
drop policy if exists "admins read bugs" on public.bug_reports;
create policy "admins read bugs" on public.bug_reports
  for select to authenticated using (is_admin());

drop policy if exists "anyone files a bug" on public.bug_reports;
create policy "anyone files a bug" on public.bug_reports
  for insert to anon, authenticated
  with check (char_length(title) >= 1 and char_length(title) <= 200);

drop policy if exists "reporter reads own bugs" on public.bug_reports;
create policy "reporter reads own bugs" on public.bug_reports
  for select to authenticated using (reporter_id = auth.uid());

-- candidate_answers
drop policy if exists "admins read all answers" on public.candidate_answers;
create policy "admins read all answers" on public.candidate_answers
  for select to authenticated using (is_admin());

drop policy if exists "anon read in-progress draft answers" on public.candidate_answers;
create policy "anon read in-progress draft answers" on public.candidate_answers
  for select to anon
  using (applicant_id in (
    select applicants.id from public.applicants
    where applicants.draft = true and applicants.user_id is null
  ));

drop policy if exists "anyone can write their own answers" on public.candidate_answers;
create policy "anyone can write their own answers" on public.candidate_answers
  for insert to anon, authenticated
  with check (applicant_id in (
    select applicants.id from public.applicants
    where (applicants.user_id = auth.uid() or applicants.user_id is null)
      and applicants.draft = true
  ));

drop policy if exists "applicant reads own answers" on public.candidate_answers;
create policy "applicant reads own answers" on public.candidate_answers
  for select to authenticated
  using (applicant_id in (
    select applicants.id from public.applicants
    where applicants.user_id = auth.uid()
  ));

drop policy if exists "update in-progress draft answers" on public.candidate_answers;
create policy "update in-progress draft answers" on public.candidate_answers
  for update to anon, authenticated
  using (applicant_id in (
    select applicants.id from public.applicants
    where applicants.draft = true
      and (applicants.user_id is null or applicants.user_id = auth.uid())
  ))
  with check (applicant_id in (
    select applicants.id from public.applicants
    where applicants.draft = true
      and (applicants.user_id is null or applicants.user_id = auth.uid())
  ));

-- candidate_audio_submissions
drop policy if exists "admins manage candidate audio" on public.candidate_audio_submissions;
create policy "admins manage candidate audio" on public.candidate_audio_submissions
  for all to authenticated using (is_admin()) with check (is_admin());

-- candidate_feedback_reports
drop policy if exists "admins manage feedback" on public.candidate_feedback_reports;
create policy "admins manage feedback" on public.candidate_feedback_reports
  for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "candidate reads own sent feedback" on public.candidate_feedback_reports;
create policy "candidate reads own sent feedback" on public.candidate_feedback_reports
  for select to authenticated
  using (
    feedback_status = 'sent'
    and applicant_id in (
      select a.id from public.applicants a
      where a.user_id = auth.uid()
         or lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );

-- candidate_scores
drop policy if exists "admins read all scores" on public.candidate_scores;
create policy "admins read all scores" on public.candidate_scores
  for select to authenticated using (is_admin());

-- community_comments
drop policy if exists "auth read community comments" on public.community_comments;
create policy "auth read community comments" on public.community_comments
  for select to authenticated using (true);

drop policy if exists "members create comments" on public.community_comments;
create policy "members create comments" on public.community_comments
  for insert to authenticated
  with check (author_id = auth.uid() and char_length(body) >= 1 and char_length(body) <= 4000);

-- community_events
drop policy if exists "auth read community events" on public.community_events;
create policy "auth read community events" on public.community_events
  for select to authenticated using (true);

-- community_posts
drop policy if exists "auth read community posts" on public.community_posts;
create policy "auth read community posts" on public.community_posts
  for select to authenticated using (true);

drop policy if exists "members create discussions" on public.community_posts;
create policy "members create discussions" on public.community_posts
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and kind = 'discussion'::public.community_post_kind
    and char_length(title) >= 1 and char_length(title) <= 200
  );

-- contributors
drop policy if exists "admins read contributors" on public.contributors;
create policy "admins read contributors" on public.contributors
  for select to authenticated using (is_admin());

drop policy if exists "user reads own contributor row" on public.contributors;
create policy "user reads own contributor row" on public.contributors
  for select to authenticated using (user_id = auth.uid());

-- email_template_overrides
drop policy if exists "Admins can read overrides" on public.email_template_overrides;
create policy "Admins can read overrides" on public.email_template_overrides
  for select to authenticated using (is_admin());

drop policy if exists "Admins can insert overrides" on public.email_template_overrides;
create policy "Admins can insert overrides" on public.email_template_overrides
  for insert to authenticated with check (is_admin());

drop policy if exists "Admins can update overrides" on public.email_template_overrides;
create policy "Admins can update overrides" on public.email_template_overrides
  for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "Admins can delete overrides" on public.email_template_overrides;
create policy "Admins can delete overrides" on public.email_template_overrides
  for delete to authenticated using (is_admin());

-- feature_requests
drop policy if exists "anyone can read feature requests" on public.feature_requests;
create policy "anyone can read feature requests" on public.feature_requests
  for select to anon, authenticated using (true);

drop policy if exists "anyone can submit feature requests" on public.feature_requests;
create policy "anyone can submit feature requests" on public.feature_requests
  for insert to anon, authenticated
  with check (char_length(title) >= 1 and char_length(title) <= 200);

-- interview_scorecards
drop policy if exists "admins manage scorecards" on public.interview_scorecards;
create policy "admins manage scorecards" on public.interview_scorecards
  for all to authenticated using (is_admin()) with check (is_admin());

-- interviews
drop policy if exists "admins manage interviews" on public.interviews;
create policy "admins manage interviews" on public.interviews
  for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "admins read all interviews" on public.interviews;
create policy "admins read all interviews" on public.interviews
  for select to authenticated using (is_admin());

drop policy if exists "applicant reads own interviews" on public.interviews;
create policy "applicant reads own interviews" on public.interviews
  for select to authenticated
  using (applicant_id in (
    select applicants.id from public.applicants
    where applicants.user_id = auth.uid()
  ));

-- notifications
drop policy if exists "user marks own notifications read" on public.notifications;
create policy "user marks own notifications read" on public.notifications
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "user reads own notifications" on public.notifications;
create policy "user reads own notifications" on public.notifications
  for select to authenticated using (user_id = auth.uid());

-- profiles
drop policy if exists "admins read all profiles" on public.profiles;
create policy "admins read all profiles" on public.profiles
  for select to authenticated using (is_admin());

drop policy if exists "users read their own profile" on public.profiles;
create policy "users read their own profile" on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists "users update their own profile" on public.profiles;
create policy "users update their own profile" on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- research_responses
drop policy if exists "admins read research" on public.research_responses;
create policy "admins read research" on public.research_responses
  for select to authenticated using (is_admin());

drop policy if exists "anyone can submit research" on public.research_responses;
create policy "anyone can submit research" on public.research_responses
  for insert to anon, authenticated with check (consent = true);

-- uploads
drop policy if exists "admins read all uploads" on public.uploads;
create policy "admins read all uploads" on public.uploads
  for select to authenticated using (is_admin());

drop policy if exists "user inserts own upload row" on public.uploads;
create policy "user inserts own upload row" on public.uploads
  for insert to anon, authenticated
  with check (applicant_id in (
    select applicants.id from public.applicants
    where applicants.user_id = auth.uid() or applicants.user_id is null
  ));

drop policy if exists "user reads own upload rows" on public.uploads;
create policy "user reads own upload rows" on public.uploads
  for select to authenticated
  using (applicant_id in (
    select applicants.id from public.applicants
    where applicants.user_id = auth.uid()
  ));

-- waitlist
drop policy if exists "anon can insert waitlist" on public.waitlist;
create policy "anon can insert waitlist" on public.waitlist
  for insert to anon, authenticated
  with check (
    char_length(email) >= 3 and char_length(email) <= 254
    and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  );

-- ────────────────────────────────────────────────────────────────────────────
-- 9. Storage buckets (6, all private)
-- ────────────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('audio-submissions', 'audio-submissions', false, 52428800,
   array['audio/webm', 'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/ogg']),
  ('candidate-audio', 'candidate-audio', false, null, null),
  ('candidate-files', 'candidate-files', false, 26214400,
   array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic']),
  ('candidate-interview-files', 'candidate-interview-files', false, null, null),
  ('candidate-interview-transcripts', 'candidate-interview-transcripts', false, null, null),
  ('video-submissions', 'video-submissions', false, 209715200,
   array['video/webm', 'video/mp4', 'video/quicktime', 'video/x-matroska'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ────────────────────────────────────────────────────────────────────────────
-- 10. Storage policies — storage.objects (11)
-- ────────────────────────────────────────────────────────────────────────────

drop policy if exists "admins read all storage" on storage.objects;
create policy "admins read all storage" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('candidate-files', 'audio-submissions', 'video-submissions')
    and is_admin()
  );

drop policy if exists "admins read interview + audio files" on storage.objects;
create policy "admins read interview + audio files" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('candidate-audio', 'candidate-interview-transcripts', 'candidate-interview-files')
    and is_admin()
  );

drop policy if exists "anon can upload application files (audio-submissions)" on storage.objects;
create policy "anon can upload application files (audio-submissions)" on storage.objects
  for insert to anon with check (bucket_id = 'audio-submissions');

drop policy if exists "anon can upload application files (candidate-files)" on storage.objects;
create policy "anon can upload application files (candidate-files)" on storage.objects
  for insert to anon with check (bucket_id = 'candidate-files');

drop policy if exists "anon can upload application files (video-submissions)" on storage.objects;
create policy "anon can upload application files (video-submissions)" on storage.objects
  for insert to anon with check (bucket_id = 'video-submissions');

drop policy if exists "applicants read own folder (audio-submissions)" on storage.objects;
create policy "applicants read own folder (audio-submissions)" on storage.objects
  for select to authenticated
  using (bucket_id = 'audio-submissions' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "applicants read own folder (candidate-files)" on storage.objects;
create policy "applicants read own folder (candidate-files)" on storage.objects
  for select to authenticated
  using (bucket_id = 'candidate-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "applicants read own folder (video-submissions)" on storage.objects;
create policy "applicants read own folder (video-submissions)" on storage.objects
  for select to authenticated
  using (bucket_id = 'video-submissions' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "applicants write to own folder (audio-submissions)" on storage.objects;
create policy "applicants write to own folder (audio-submissions)" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'audio-submissions' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "applicants write to own folder (candidate-files)" on storage.objects;
create policy "applicants write to own folder (candidate-files)" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'candidate-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "applicants write to own folder (video-submissions)" on storage.objects;
create policy "applicants write to own folder (video-submissions)" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'video-submissions' and (storage.foldername(name))[1] = auth.uid()::text);

-- ────────────────────────────────────────────────────────────────────────────
-- 11. Function grants — mirror prod ACLs exactly
-- ────────────────────────────────────────────────────────────────────────────

-- _db_audit: service-role only (schema map must not leak to public roles).
revoke execute on function public._db_audit() from public, anon, authenticated;
grant execute on function public._db_audit() to service_role;

-- handle_new_user: fired by the auth trigger as owner; no client role needs it.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

-- increment_feature_vote: callable by visitors and signed-in users, not PUBLIC.
revoke execute on function public.increment_feature_vote(uuid) from public;
grant execute on function public.increment_feature_vote(uuid) to anon, authenticated, service_role;

-- is_admin: evaluated inside RLS for authenticated sessions only.
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- set_updated_at, set_email_template_override_updated_at, rls_auto_enable keep
-- default (PUBLIC execute) — matches prod.

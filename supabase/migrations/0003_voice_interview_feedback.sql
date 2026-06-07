-- =====================================================================
-- Phase 3 tables/columns: Voice application answers + Interview
-- transcripts, AI summaries, scorecards, and candidate feedback reports.
--
-- Run this in the Supabase SQL editor (the MCP was unavailable when the
-- feature was built). Project: Accqui_hiring (kslhjgbvivxtgbeikpsr).
-- Idempotent + safe to run once. After running, the app's types.ts is
-- already hand-synced to match; no regeneration required, but you may
-- regenerate types later for good measure.
--
-- Design notes:
--  * There is NO `applications` table — `applicants` IS the application
--    (one row, `draft` flag). All FKs below reference applicants(id).
--  * audit_logs is unchanged; new events use its existing `context` jsonb.
--  * Reuses existing helpers: gen_random_uuid(), public.set_updated_at(),
--    public.is_admin().
-- =====================================================================

-- =====================================================================
-- (a) Voice metadata on candidate_answers
--     `answer` stays the canonical saved text. These columns describe how
--     the answer was produced and the consent captured for it.
-- =====================================================================
alter table public.candidate_answers
  add column if not exists input_method text not null default 'typed',
  add column if not exists transcript_confidence numeric,
  add column if not exists voice_provider text,
  add column if not exists audio_file_id uuid,
  add column if not exists edited_after_transcription boolean not null default false,
  add column if not exists original_transcript text,
  add column if not exists voice_consent_given boolean not null default false,
  add column if not exists voice_consent_at timestamptz,
  add column if not exists audio_storage_consent_given boolean not null default false,
  add column if not exists audio_storage_consent_at timestamptz;

do $$ begin
  alter table public.candidate_answers
    add constraint candidate_answers_input_method_check
    check (input_method in ('typed', 'voice', 'mixed'));
exception when duplicate_object then null; end $$;

-- =====================================================================
-- (b) candidate_audio_submissions — optional, consent-gated voice audio.
--     Written via service-role server code (the application flow is anon),
--     never directly by the browser. Audio is only persisted when the
--     applicant opts in AND VOICE_AUDIO_STORAGE_ENABLED=true.
-- =====================================================================
create table if not exists public.candidate_audio_submissions (
  id                          uuid primary key default gen_random_uuid(),
  applicant_id                uuid not null references public.applicants(id) on delete cascade,
  question_id                 text not null,
  storage_path                text,
  duration_seconds            integer,
  provider                    text,
  transcript                  text,
  consent_given               boolean not null default false,
  audio_storage_consent_given boolean not null default false,
  created_at                  timestamptz not null default now(),
  deleted_at                  timestamptz
);
create index if not exists candidate_audio_applicant_idx
  on public.candidate_audio_submissions (applicant_id, created_at desc);

-- =====================================================================
-- (c) Interview transcript + internal AI summary + consent + feedback link
-- =====================================================================
alter table public.interviews
  add column if not exists transcript_text                  text,
  add column if not exists transcript_source                text,
  add column if not exists transcript_file_id               uuid,
  add column if not exists notion_source_url                text,
  add column if not exists ai_summary                       text,
  add column if not exists ai_strengths                     jsonb,
  add column if not exists ai_weaknesses                    jsonb,
  add column if not exists ai_risk_flags                    jsonb,
  add column if not exists ai_recommended_next_step         text,
  add column if not exists ai_suggested_follow_up_questions jsonb,
  add column if not exists ai_interview_score               integer,
  add column if not exists interviewer_notes                text,
  add column if not exists reviewed_by                      uuid references auth.users(id) on delete set null,
  add column if not exists reviewed_at                      timestamptz,
  add column if not exists interview_recording_consent      boolean not null default false,
  add column if not exists interview_transcript_consent     boolean not null default false,
  add column if not exists feedback_processing_consent      boolean not null default false,
  add column if not exists consent_timestamp                timestamptz,
  add column if not exists feedback_generated               boolean not null default false,
  add column if not exists feedback_sent                    boolean not null default false,
  add column if not exists feedback_report_id               uuid;

do $$ begin
  alter table public.interviews
    add constraint interviews_transcript_source_check
    check (transcript_source is null or transcript_source in
      ('manual_paste', 'file_upload', 'notion', 'meeting_integration'));
exception when duplicate_object then null; end $$;

-- =====================================================================
-- (d) interview_scorecards — structured admin scorecard, one+ per interview
-- =====================================================================
create table if not exists public.interview_scorecards (
  id                    uuid primary key default gen_random_uuid(),
  interview_id          uuid not null references public.interviews(id) on delete cascade,
  applicant_id          uuid not null references public.applicants(id) on delete cascade,
  communication_score   integer,
  ownership_score       integer,
  role_fit_score        integer,
  problem_solving_score integer,
  mission_fit_score     integer,
  reliability_score     integer,
  overall_score         integer,
  recommendation        text,
  notes                 text,
  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists interview_scorecards_interview_idx
  on public.interview_scorecards (interview_id);

-- =====================================================================
-- (e) candidate_feedback_reports — candidate-facing feedback, admin-approved
-- =====================================================================
create table if not exists public.candidate_feedback_reports (
  id                        uuid primary key default gen_random_uuid(),
  applicant_id              uuid not null references public.applicants(id) on delete cascade,
  interview_id              uuid not null references public.interviews(id) on delete cascade,
  role_applied_for          text,

  feedback_status           text not null default 'draft',

  feedback_summary          text,
  thank_you_message         text,
  what_went_well            jsonb,
  strengths                 jsonb,
  improvement_areas         jsonb,
  role_specific_feedback    text,
  communication_feedback    text,
  suggested_next_steps      jsonb,
  recommended_learning_areas jsonb,
  recommended_resources     jsonb,
  future_fit_note           text,
  encouragement             text,
  email_version             text,

  generated_by_ai           boolean not null default true,
  generated_at              timestamptz,
  edited_by                 uuid references public.profiles(id) on delete set null,
  edited_at                 timestamptz,
  approved_by               uuid references public.profiles(id) on delete set null,
  approved_at               timestamptz,
  sent_by                   uuid references public.profiles(id) on delete set null,
  sent_at                   timestamptz,

  safety_status             text not null default 'not_checked',
  safety_issues             jsonb,
  flagged_phrases           jsonb,

  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index if not exists candidate_feedback_applicant_idx
  on public.candidate_feedback_reports (applicant_id, created_at desc);
create index if not exists candidate_feedback_interview_idx
  on public.candidate_feedback_reports (interview_id);

do $$ begin
  alter table public.candidate_feedback_reports
    add constraint candidate_feedback_status_check
    check (feedback_status in
      ('draft', 'generated', 'edited', 'approved', 'sent', 'archived', 'blocked'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.candidate_feedback_reports
    add constraint candidate_feedback_safety_status_check
    check (safety_status in ('not_checked', 'passed', 'failed', 'needs_review'));
exception when duplicate_object then null; end $$;

-- Now that candidate_feedback_reports exists, wire the back-reference FK.
do $$ begin
  alter table public.interviews
    add constraint interviews_feedback_report_id_fkey
    foreign key (feedback_report_id)
    references public.candidate_feedback_reports(id) on delete set null;
exception when duplicate_object then null; end $$;

-- =====================================================================
-- (f) updated_at triggers (reuse existing function)
-- =====================================================================
drop trigger if exists interview_scorecards_set_updated_at on public.interview_scorecards;
create trigger interview_scorecards_set_updated_at before update on public.interview_scorecards
  for each row execute function public.set_updated_at();

drop trigger if exists candidate_feedback_reports_set_updated_at on public.candidate_feedback_reports;
create trigger candidate_feedback_reports_set_updated_at before update on public.candidate_feedback_reports
  for each row execute function public.set_updated_at();

-- =====================================================================
-- (g) RLS — sensitive interview/feedback data is admin-only. The only
--     candidate-visible row is a SENT feedback report that belongs to them.
--     All privileged writes go through service-role server code (which
--     bypasses RLS), so we only need read/own policies here.
-- =====================================================================
alter table public.candidate_audio_submissions enable row level security;
alter table public.interview_scorecards        enable row level security;
alter table public.candidate_feedback_reports  enable row level security;

-- Audio: admins only (candidate audio is read/written via service role).
drop policy if exists "admins manage candidate audio" on public.candidate_audio_submissions;
create policy "admins manage candidate audio" on public.candidate_audio_submissions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Scorecards: admins only. NEVER candidate-readable.
drop policy if exists "admins manage scorecards" on public.interview_scorecards;
create policy "admins manage scorecards" on public.interview_scorecards
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Feedback: admins full access.
drop policy if exists "admins manage feedback" on public.candidate_feedback_reports;
create policy "admins manage feedback" on public.candidate_feedback_reports
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Feedback: a candidate may READ only their own SENT reports — and nothing
-- else (no summaries, scorecards, notes or risk flags live on this table).
drop policy if exists "candidate reads own sent feedback" on public.candidate_feedback_reports;
create policy "candidate reads own sent feedback" on public.candidate_feedback_reports
  for select to authenticated using (
    feedback_status = 'sent'
    and applicant_id in (
      select a.id from public.applicants a
      where a.user_id = auth.uid()
         or lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );

-- =====================================================================
-- (h) Private storage buckets for voice audio + interview files.
--     All are PRIVATE. Access is via service-role signed URLs; admins may
--     also read directly with their session. Candidates never list these.
-- =====================================================================
insert into storage.buckets (id, name, public)
values
  ('candidate-audio',                 'candidate-audio',                 false),
  ('candidate-interview-transcripts', 'candidate-interview-transcripts', false),
  ('candidate-interview-files',       'candidate-interview-files',       false)
on conflict (id) do nothing;

drop policy if exists "admins read interview + audio files" on storage.objects;
create policy "admins read interview + audio files" on storage.objects
  for select to authenticated using (
    bucket_id in (
      'candidate-audio',
      'candidate-interview-transcripts',
      'candidate-interview-files'
    )
    and public.is_admin()
  );

-- Done.

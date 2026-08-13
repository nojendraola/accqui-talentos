-- 0033_media_processing.sql — deterministic media processing infrastructure.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── WHAT THIS IS FOR ───────────────────────────────────────────────────────
-- Prompt 5 established that the current runtime can commit a trustworthy video
-- original but cannot decode one — no `VideoDecoder`, sharp is image-only, and a
-- static FFmpeg is ~78 MB against a 50 MB function bundle. Poster frames and a
-- normalised analysis copy therefore need a decode-capable worker.
--
-- This migration adds the DURABLE STATE that worker needs, and nothing else:
--   property_media_processing_jobs   — one logical job per media/type/contract
--   property_media_derivatives       — what the worker produced
--
-- No AI tables. No findings. No Gemini. No GCS. Processing is deterministic
-- media compute; the intelligence layer is a later, separate decision.
--
-- ── THE BOUNDARY THIS ENCODES ──────────────────────────────────────────────
-- Supabase stays authoritative. Google Cloud is CPU that is handed an
-- already-authorised task. Nothing here grants the worker any read of renter
-- data: it never appears as a role, and its only reach is the signed
-- capabilities the dispatcher mints per job.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits no `drop policy`, touches no `move_in_*` table, adds no storage policy,
-- and does not alter `property_media`. Additive only.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. PROCESSING JOBS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_media_processing_jobs (
  id uuid primary key default gen_random_uuid(),

  media_id uuid not null
    references public.property_media (id) on delete no action,

  job_type text not null default 'PROCESS_VIDEO'
    check (job_type = 'PROCESS_VIDEO'),

  status text not null default 'QUEUED'
    check (status in ('QUEUED','DISPATCHED','PROCESSING','SUCCEEDED','FAILED','CANCELLED')),

  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),

  -- Pinned per job. The worker declares the contract it speaks and the callback
  -- repeats it; a mismatch fails closed rather than committing output produced
  -- under settings the application no longer expects.
  processing_contract_version integer not null check (processing_contract_version >= 1),

  -- ── Callback credential ──
  -- Only the HASH is stored. A leak of this table must not yield a usable
  -- callback capability, and the token itself exists solely in the dispatch
  -- payload and the worker's memory.
  callback_token_hash text
    check (callback_token_hash is null or callback_token_hash ~ '^[0-9a-f]{64}$'),
  callback_expires_at timestamptz,

  worker_request_id text check (worker_request_id is null or length(worker_request_id) <= 200),

  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  next_attempt_at timestamptz,

  -- Controlled vocabulary, never a stack trace. Renter-adjacent tables do not
  -- carry raw FFmpeg output, which can echo signed URLs.
  error_code text
    check (error_code is null or error_code in (
      'INPUT_DOWNLOAD_FAILED','INPUT_INVALID','FFPROBE_FAILED','POSTER_FAILED',
      'TRANSCODE_FAILED','OUTPUT_UPLOAD_FAILED','CONTRACT_MISMATCH',
      'CALLBACK_FAILED','TIMEOUT','DISPATCH_FAILED','UNKNOWN')),
  error_message_sanitized text
    check (error_message_sanitized is null or length(error_message_sanitized) <= 500),

  constraint job_terminal_has_finished_at check (
    status not in ('SUCCEEDED','FAILED','CANCELLED') or finished_at is not null),
  constraint job_attempts_bounded check (attempt_count <= max_attempts)
);

-- ONE LOGICAL JOB per media + type + contract. A retry after an unknown network
-- result must resolve to the same row rather than buying a second transcode.
create unique index property_media_job_logical_uq
  on public.property_media_processing_jobs (media_id, job_type, processing_contract_version);

-- Supports the dispatcher's claim query and the recovery reaper.
create index property_media_job_claim_idx
  on public.property_media_processing_jobs (status, next_attempt_at);

/**
 * A job may only exist for a READY VIDEO.
 *
 * Expressed as a trigger because the fact lives on another table. Without it a
 * job could be attached to a photo, a pending upload, or — worse — a quarantined
 * or purged row, and the worker would be handed a signed link to bytes the
 * product has already decided not to stand behind.
 */
create or replace function public.property_media_job_target_valid()
returns trigger language plpgsql set search_path to '' as $$
declare
  v_type text;
  v_status text;
begin
  select media_type, status into v_type, v_status
  from public.property_media where id = new.media_id;

  if v_type is null then
    raise exception 'media % does not exist', new.media_id using errcode = '23503';
  end if;
  if v_type <> 'VIDEO' then
    raise exception 'processing jobs are for VIDEO only, got %', v_type using errcode = '23514';
  end if;
  if v_status <> 'READY' then
    raise exception 'processing jobs require a READY original, got %', v_status using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger property_media_job_target_valid_trg
  before insert on public.property_media_processing_jobs
  for each row execute function public.property_media_job_target_valid();

/**
 * Legal job transitions, and the fields that stop being editable afterwards.
 */
create or replace function public.property_media_job_guard()
returns trigger language plpgsql set search_path to '' as $$
declare ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      ok := case old.status
        when 'QUEUED'     then new.status in ('DISPATCHED','CANCELLED','FAILED')
        when 'DISPATCHED' then new.status in ('PROCESSING','SUCCEEDED','FAILED','QUEUED','CANCELLED')
        when 'PROCESSING' then new.status in ('SUCCEEDED','FAILED','QUEUED','CANCELLED')
        -- Terminal. A succeeded job is the record that this contract version was
        -- already produced; re-running is a NEW contract version, not a rewind.
        when 'SUCCEEDED'  then false
        when 'FAILED'     then new.status in ('QUEUED','CANCELLED')
        when 'CANCELLED'  then false
        else false
      end;
      if not ok then
        raise exception 'illegal processing job transition % -> %', old.status, new.status
          using errcode = '23514';
      end if;
    end if;

    if new.media_id is distinct from old.media_id
       or new.job_type is distinct from old.job_type
       or new.processing_contract_version is distinct from old.processing_contract_version then
      raise exception 'processing job identity is immutable' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger property_media_job_guard_trg
  before update on public.property_media_processing_jobs
  for each row execute function public.property_media_job_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. DERIVATIVES
--
-- A dedicated table rather than more nullable columns on `property_media`: one
-- video now yields several generated objects, and contract-versioned
-- regeneration needs rows that can coexist, not columns that overwrite.
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_media_derivatives (
  id uuid primary key default gen_random_uuid(),

  media_id uuid not null
    references public.property_media (id) on delete no action,

  derivative_type text not null
    check (derivative_type in ('POSTER','ANALYSIS_VIDEO')),

  storage_provider text not null default 'SUPABASE'
    check (storage_provider in ('SUPABASE','GCS')),

  object_path text not null,

  mime_type text not null
    check (mime_type in ('image/webp','video/mp4')),

  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 209715200),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  duration_ms integer check (duration_ms is null or duration_ms > 0),

  -- The derivative's own integrity/cache identity. NOT the evidence hash: the
  -- original's SHA-256 remains the only integrity anchor, and a regenerated
  -- derivative legitimately hashes differently.
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),

  processing_contract_version integer not null check (processing_contract_version >= 1),

  status text not null default 'READY'
    check (status in ('READY','SUPERSEDED','PURGED')),

  created_at timestamptz not null default now(),
  ready_at timestamptz,

  -- A poster is a still and carries no duration; an analysis copy must.
  constraint derivative_type_shape check (
    (derivative_type = 'POSTER' and mime_type = 'image/webp' and duration_ms is null)
    or
    (derivative_type = 'ANALYSIS_VIDEO' and mime_type = 'video/mp4' and duration_ms is not null)
  )
);

-- One derivative per media + type + contract version. Re-running the same
-- contract updates in place; a future contract version coexists, which is what
-- makes regeneration reproducible rather than destructive.
create unique index property_media_derivative_logical_uq
  on public.property_media_derivatives (media_id, derivative_type, processing_contract_version);

create unique index property_media_derivative_path_uq
  on public.property_media_derivatives (object_path);

create index property_media_derivative_media_idx
  on public.property_media_derivatives (media_id, derivative_type);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. RLS
--
-- The auto-enable event trigger swallows its own exception, so RLS is enabled
-- explicitly rather than assumed.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_media_processing_jobs enable row level security;
alter table public.property_media_derivatives enable row level security;

/**
 * Jobs are INTERNAL. No policy at all — deny-all to every browser role.
 *
 * A renter has no reason to read processing plumbing, and the job row carries a
 * callback token hash and worker identifiers that are operational, not
 * renter-facing. The UI derives "Preparing walkthrough" from the DERIVATIVE's
 * presence, not from job internals.
 */

/**
 * Derivatives follow the ORIGINAL's read rule exactly — uploader-only, via the
 * same `owns_capture_session` predicate 0031 established. Deriving a new
 * audience for generated files would be a second, weaker access path to the
 * same footage.
 *
 * Note this is METADATA. The bytes stay unreachable regardless: the bucket has
 * no storage policy, so objects are only ever served through a short-lived
 * server-minted signed URL after an authorisation check.
 */
create policy "uploader reads own media derivatives"
  on public.property_media_derivatives for select
  to authenticated
  using (
    exists (
      select 1 from public.property_media m
      where m.id = property_media_derivatives.media_id
        and public.owns_capture_session(m.property_occupancy_id)
    )
  );

-- No INSERT/UPDATE/DELETE policy on either table, and none should exist. Every
-- write goes through a server action on the service role after the callback's
-- own credential and contract checks.

commit;

-- ── VERIFICATION (run after apply; expected values in comments) ────────────
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media_processing_jobs';   -- 18
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media_derivatives';       -- 14
-- select count(*) from pg_policies where schemaname='public'
--   and tablename='property_media_processing_jobs';                                -- 0 (deny-all)
-- select count(*) from pg_policies where schemaname='public'
--   and tablename='property_media_derivatives';                                    -- 1
-- select count(*) from pg_policy where polrelid='storage.objects'::regclass;       -- 13 (unchanged)

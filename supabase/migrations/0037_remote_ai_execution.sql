-- 0037_remote_ai_execution.sql — the AI run becomes a REMOTE job.
--
-- ── WHY THIS MIGRATION EXISTS AT ALL ───────────────────────────────────────
-- 0036 was sufficient while the provider ran INSIDE the same process that
-- claimed the run: `runPropertyAiRun` held the ref -> media map in memory and
-- committed observations before returning. Moving execution to a private Cloud
-- Run worker splits that into two processes and two moments in time, and three
-- facts that used to live in a local variable now have to survive the gap.
--
-- Every addition below has an IMMEDIATE operational consumer, named at its
-- definition. Deliberately NOT added, despite being interesting:
--   * token/usage counters      — no consumer; measured and logged instead
--   * thinking-token counters   — same
--   * finish_reason             — the decision it drives is already in error_code
--   * worker_version            — no consumer until there are two worker versions
--   * a DISPATCHED status       — RUNNING + dispatched_at answers the same
--                                 question without widening the state machine
--
-- ── THE UNKNOWN-OUTCOME PROBLEM THIS IS SHAPED BY ──────────────────────────
-- At-most-once model spend and at-least-once delivery genuinely conflict. Once
-- a request has left for the worker, a missing callback does NOT tell us whether
-- Gemini was called and billed. `dispatched_at` is what makes that distinction
-- representable: a stale RUNNING run with dispatched_at NULL was never sent and
-- is safe to requeue; one WITH dispatched_at may already have been billed and is
-- therefore failed as UNKNOWN (which `classifyAiError` treats as DETERMINISTIC,
-- so nothing auto-retries it) rather than blindly re-run.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. RUN INPUT FREEZE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- FIRST CONSUMER: the callback endpoint, resolving `m1` to a media id when it
-- writes property_ai_observation_media.
--
-- Without this the callback would have to REBUILD the context to learn what
-- `m1` meant — and `buildRoomAnalysisContext` selects `server_received_at DESC`,
-- so a photo captured while the worker was thinking would silently shift every
-- ref by one. The observation would then cite evidence the model never saw.
-- The input fingerprint cannot close this: it hashes media SHA-256s SORTED, so
-- it detects a changed SET but says nothing about which ref was which.
create table public.property_ai_run_media (
  ai_run_id uuid not null
    references public.property_ai_runs (id) on delete cascade,

  -- The opaque ref the model is given. `m1`…`m6`, run-local, never a UUID.
  media_ref text not null check (media_ref ~ '^m[1-9][0-9]?$'),

  -- The ORIGINAL. Same target as property_ai_observation_media, so an
  -- observation's provenance and its run's input speak about the same rows.
  media_id uuid not null
    references public.property_media (id) on delete no action,

  -- Which derivative was actually sent. The model never sees an original.
  derivative_kind text not null
    check (derivative_kind in ('PHOTO_ANALYSIS','VIDEO_ANALYSIS')),

  -- FIRST CONSUMER: the worker, confirming the bytes it downloaded are the
  -- bytes the dispatcher selected. A derivative regenerated between dispatch
  -- and download would otherwise be analysed silently under the old identity.
  expected_sha256 text not null check (expected_sha256 ~ '^[0-9a-f]{64}$'),
  expected_size_bytes bigint not null check (expected_size_bytes > 0),

  created_at timestamptz not null default now(),

  -- One meaning per ref, and one ref per medium: both directions matter. Two
  -- refs pointing at one photo would let a model cite the same evidence twice
  -- under different names.
  primary key (ai_run_id, media_ref),
  constraint ai_run_media_unique_medium unique (ai_run_id, media_id)
);

comment on table public.property_ai_run_media is
  'Frozen input membership for one AI run. Written at dispatch, read by the callback to resolve opaque refs. Never browser-readable.';

create index property_ai_run_media_run_idx
  on public.property_ai_run_media (ai_run_id);

-- Structural lineage. `property_media` exposes only PRIMARY KEY (id) — adding
-- uniques to the most sensitive table in the system purely to enable a
-- composite FK would be schema churn on live evidence — so the room-scope
-- agreement is enforced by a trigger, exactly as 0035 does for findings.
create or replace function public.property_ai_run_media_guard()
returns trigger language plpgsql set search_path to '' as $$
declare
  v_room uuid;
  v_media_room uuid;
  v_occupancy uuid;
  v_media_occupancy uuid;
begin
  if tg_op = 'UPDATE' then
    -- Input membership is FROZEN. It is the record of what was analysed.
    raise exception 'ai run media is immutable' using errcode = '23514';
  end if;

  select r.inspection_room_id, r.requested_by_occupancy_id
    into v_room, v_occupancy
  from public.property_ai_runs r where r.id = new.ai_run_id;

  select m.inspection_room_id, m.property_occupancy_id
    into v_media_room, v_media_occupancy
  from public.property_media m where m.id = new.media_id;

  if v_media_room is distinct from v_room then
    raise exception 'ai run media must belong to the run''s room' using errcode = '23514';
  end if;

  -- V1 analyses ONE participant's own media, even in a shared room. A candidate
  -- derived from a housemate's recording must never be offered to this renter
  -- as their own first-hand assertion.
  if v_media_occupancy is distinct from v_occupancy then
    raise exception 'ai run media must belong to the requesting occupancy' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger property_ai_run_media_guard_trg
  before insert or update on public.property_ai_run_media
  for each row execute function public.property_ai_run_media_guard();

-- Deny-all: RLS enabled, ZERO policies. Service role only. A renter has no
-- reason to read which objects were fed to a model; the observation already
-- tells them what it looked at.
alter table public.property_ai_run_media enable row level security;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. REMOTE DISPATCH FIELDS
-- ═══════════════════════════════════════════════════════════════════════════

-- FIRST CONSUMER: /api/internal/property-ai-callback, authenticating the worker.
-- Only the HASH is stored, exactly as the media-processing callback does, so a
-- database read cannot forge a callback. peppered with OTP_PEPPER server-side.
alter table public.property_ai_runs
  add column callback_token_hash text
    check (callback_token_hash is null or callback_token_hash ~ '^[0-9a-f]{64}$');

-- FIRST CONSUMER: the same callback, rejecting a late one. A worker that
-- reappears an hour later must not be able to commit observations against a run
-- the reaper already resolved.
alter table public.property_ai_runs
  add column callback_expires_at timestamptz;

-- FIRST CONSUMER: the reaper, distinguishing "claimed but never sent" (safe to
-- requeue) from "sent, outcome unknown" (must NOT be re-run — Gemini may
-- already have been billed). This is the whole spend-safety story in one column.
alter table public.property_ai_runs
  add column dispatched_at timestamptz;

comment on column public.property_ai_runs.dispatched_at is
  'Set when the worker request has left. NULL on a stale RUNNING run means it was never sent and may be requeued; NOT NULL means the provider outcome is unknown and must not be blindly re-run.';

-- A dispatched run must carry the credential the callback will be checked
-- against. Without this the three columns could drift apart and a dispatched run
-- could have no way to be completed.
alter table public.property_ai_runs
  add constraint ai_run_dispatch_coherent check (
    (dispatched_at is null and callback_token_hash is null and callback_expires_at is null)
    or
    (dispatched_at is not null and callback_token_hash is not null and callback_expires_at is not null)
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. GUARD EXTENSION
-- ═══════════════════════════════════════════════════════════════════════════
--
-- 0032 taught this the hard way: a column added after a guard was written is
-- mutable forever unless the guard is extended. These three are dispatch-time
-- credentials, so the rule is narrow and specific — they may be SET as a run is
-- dispatched, and may be re-minted when a FAILED run is requeued and dispatched
-- again, but they may NOT be swapped while a request is in flight. Otherwise a
-- second writer could mint a fresh token for a RUNNING run and the worker
-- already holding the first one would be locked out of its own callback.
create or replace function public.property_ai_run_guard()
returns trigger language plpgsql set search_path to '' as $$
declare ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      ok := case old.status
        when 'QUEUED'    then new.status in ('RUNNING','CANCELLED','FAILED')
        when 'RUNNING'   then new.status in ('SUCCEEDED','FAILED','QUEUED','CANCELLED')
        -- Terminal. A succeeded run is the record that this contract produced
        -- these candidates; re-running is a NEW fingerprint, not a rewind.
        when 'SUCCEEDED' then false
        when 'FAILED'    then new.status in ('QUEUED','CANCELLED')
        when 'CANCELLED' then false
        else false
      end;
      if not ok then
        raise exception 'illegal ai run transition % -> %', old.status, new.status
          using errcode = '23514';
      end if;
    end if;

    if new.id is distinct from old.id
       or new.property_id is distinct from old.property_id
       or new.inspection_id is distinct from old.inspection_id
       or new.inspection_room_id is distinct from old.inspection_room_id
       or new.requested_by_occupancy_id is distinct from old.requested_by_occupancy_id
       or new.requested_by_participant_id is distinct from old.requested_by_participant_id
       or new.room_scope_snapshot is distinct from old.room_scope_snapshot
       or new.subject_occupancy_id is distinct from old.subject_occupancy_id
       or new.analyzer is distinct from old.analyzer
       or new.input_fingerprint is distinct from old.input_fingerprint
       or new.provider is distinct from old.provider
       or new.model_version is distinct from old.model_version
       or new.prompt_contract_version is distinct from old.prompt_contract_version
       or new.taxonomy_version is distinct from old.taxonomy_version then
      raise exception 'ai run identity and contract are immutable' using errcode = '23514';
    end if;

    -- ── 0037: the callback credential cannot be swapped mid-flight ──
    if old.status = 'RUNNING' and new.status = 'RUNNING' then
      if new.callback_token_hash is distinct from old.callback_token_hash
         or new.callback_expires_at is distinct from old.callback_expires_at
         or new.dispatched_at is distinct from old.dispatched_at then
        raise exception 'dispatch credentials are frozen while a run is in flight'
          using errcode = '23514';
      end if;
    end if;

    new.updated_at := now();
  end if;

  return new;
end;
$$;

commit;

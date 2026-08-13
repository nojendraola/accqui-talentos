-- 0036_property_ai_foundation.sql — candidate observations from a model.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── THE ONE SENTENCE THIS SCHEMA EXISTS TO PROTECT ────────────────────────
-- A model never creates property truth. It produces CANDIDATE OBSERVATIONS; a
-- renter reviewing one and accepting it is what creates a finding, and the
-- finding is authored by them.
--
--   MEDIA -> AI RUN -> CANDIDATE OBSERVATION -> RENTER DECISION -> FINDING
--                                                    ^
--                                        the only place truth is created
--
-- Everything below follows from that. `property_ai_observations` has no
-- CONFIRMED state and no author. `property_findings.documented_by_occupancy_id`
-- stays NOT NULL and stays a renter. The AI's own words are kept in
-- `description_ai` and are never edited, so "the model said X, the renter
-- documented Y" remains answerable forever.
--
-- ── THE RUN IS THE JOB ─────────────────────────────────────────────────────
-- No separate `property_ai_jobs`. One row carries queue state, attempt count,
-- retry eligibility, provider metadata and result lifecycle. Two tables
-- representing one operation is how a retry ends up recorded in one place and
-- read from the other.
--
-- ── ONE AUTHORITATIVE DIRECTION FOR THE FINDING LINK ───────────────────────
-- The observation <-> finding relationship is expressed ONCE, on the finding:
-- `property_findings.source_ai_observation_id`, UNIQUE where not null.
--
-- The alternative — a `materialized_finding_id` on the observation as well —
-- would be a circular pair of foreign keys that must be created in a careful
-- order and can drift out of agreement. One direction cannot disagree with
-- itself, and the unique index is what enforces "at most one finding per
-- observation" without any trigger.
--
-- ── DELIBERATELY NOT CREATED ───────────────────────────────────────────────
-- No follow-up requests, no issue clustering, no AI reports, no training
-- datasets, no provider billing table, no separate jobs table, and no
-- SUPERSEDED observation state — nothing consumes any of them yet.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits no `drop policy` against `storage.objects`. Touches no `move_in_*`
-- table. Adds no column to `property_media`. No Gemini, no Vertex, no GCS.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. AI RUNS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_ai_runs (
  id uuid primary key default gen_random_uuid(),

  property_id uuid not null,
  inspection_id uuid not null,
  inspection_room_id uuid not null,

  -- ── The analysis principal ──
  -- V1 analyses ONE participant's own eligible media, even in a shared room.
  -- Aggregating housemates' footage would mean candidates derived from Ola's
  -- recording being accepted by Sarah and then presented as Sarah's first-hand
  -- assertion. That silently breaks the authorship rule the findings model rests
  -- on, so the requester is part of the run's identity, not just metadata.
  requested_by_occupancy_id uuid not null,
  requested_by_participant_id uuid not null,

  room_scope_snapshot text not null
    check (room_scope_snapshot in ('SHARED','PRIVATE')),
  subject_occupancy_id uuid,

  analyzer text not null default 'ROOM_OBSERVATION'
    check (analyzer = 'ROOM_OBSERVATION'),

  -- ── Contract pinning ──
  -- Every one of these is inside the input fingerprint. A change to any of them
  -- produces a NEW logical run rather than silently reinterpreting old evidence
  -- under new rules.
  provider text not null check (provider in ('mock','gemini')),
  model text not null check (length(model) between 1 and 120),
  model_version text not null check (length(model_version) between 1 and 120),
  prompt_contract_version integer not null check (prompt_contract_version >= 1),
  taxonomy_version integer not null check (taxonomy_version >= 1),
  context_contract_version integer not null check (context_contract_version >= 1),
  processing_contract_version integer not null check (processing_contract_version >= 1),

  -- sha256 of the semantic context. Never contains a signed URL, a token, a
  -- timestamp or a run id — see src/lib/property/ai/fingerprint.ts.
  input_fingerprint text not null check (input_fingerprint ~ '^[0-9a-f]{64}$'),

  status text not null default 'QUEUED'
    check (status in ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED')),

  -- Orthogonal to status, not folded into it. `FAILED_TRANSIENT` and
  -- `FAILED_DETERMINISTIC` as separate STATES would force every transition rule
  -- to be written twice and make "is this retryable" a property of the state
  -- machine rather than of the error.
  error_class text check (error_class is null or error_class in ('TRANSIENT','DETERMINISTIC')),
  error_code text check (error_code is null or error_code in (
    'NO_ELIGIBLE_MEDIA','CONTEXT_TOO_LARGE','OUTPUT_INVALID','SAFETY_REJECTED',
    'PROVIDER_TIMEOUT','PROVIDER_RATE_LIMIT','PROVIDER_UNAVAILABLE',
    'CONTRACT_MISMATCH','PROVIDER_AUTH','UNKNOWN')),

  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),

  provider_request_id text check (provider_request_id is null or length(provider_request_id) <= 200),

  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint ai_run_privacy_coherent check (
    (room_scope_snapshot = 'SHARED' and subject_occupancy_id is null)
    or
    (room_scope_snapshot = 'PRIVATE' and subject_occupancy_id is not null)
  ),

  constraint ai_run_terminal_has_finished_at check (
    status not in ('SUCCEEDED','FAILED','CANCELLED') or finished_at is not null),

  constraint ai_run_error_coherent check (
    (status = 'FAILED' and error_class is not null and error_code is not null)
    or
    (status <> 'FAILED' and error_class is null and error_code is null)),

  constraint ai_run_attempts_bounded check (attempt_count <= max_attempts),

  -- ── Composite lineage, same technique as 0035 ──
  constraint ai_runs_inspection_fk
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete no action,
  constraint ai_runs_room_in_inspection_fk
    foreign key (inspection_room_id, inspection_id)
    references public.inspection_rooms (id, inspection_id) on delete no action,
  constraint ai_runs_room_scope_fk
    foreign key (inspection_room_id, room_scope_snapshot)
    references public.inspection_rooms (id, room_scope) on delete no action,
  constraint ai_runs_participant_in_inspection_fk
    foreign key (requested_by_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action,
  constraint ai_runs_participant_occupancy_fk
    foreign key (requested_by_participant_id, requested_by_occupancy_id)
    references public.inspection_participants (id, property_occupancy_id) on delete no action,
  constraint ai_runs_requester_at_property_fk
    foreign key (requested_by_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action,
  constraint ai_runs_subject_at_property_fk
    foreign key (subject_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action
);

-- ONE LOGICAL RUN per room + analyzer + REQUESTING PARTICIPANT + fingerprint.
--
-- The participant is in the key on purpose. V1 analyses per requester, so Sarah
-- and Ola asking about the same shared kitchen are two legitimate runs with two
-- different contexts. Leaving the participant out would let Sarah's request
-- silently resolve to Ola's run and hand her candidates derived from his footage.
create unique index property_ai_run_logical_uq
  on public.property_ai_runs
     (inspection_room_id, analyzer, requested_by_participant_id, input_fingerprint);

-- Composite target for the observation's denormalized requester. Without this
-- the denormalization below could drift from the run it came from.
create unique index property_ai_run_id_requester_uq
  on public.property_ai_runs (id, requested_by_occupancy_id);

create index property_ai_run_claim_idx on public.property_ai_runs (status, created_at);
create index property_ai_run_room_idx on public.property_ai_runs (inspection_room_id, status);

/**
 * Legal run transitions, and what stops being editable.
 */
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

    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger property_ai_run_guard_trg
  before update on public.property_ai_runs
  for each row execute function public.property_ai_run_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. CANDIDATE OBSERVATIONS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_ai_observations (
  id uuid primary key default gen_random_uuid(),

  ai_run_id uuid not null
    references public.property_ai_runs (id) on delete cascade,

  inspection_room_id uuid not null
    references public.inspection_rooms (id) on delete no action,

  -- ── The requester, denormalized from the run ──
  -- Carried on the row rather than reached through `property_ai_runs`, because
  -- the runs table is deny-all and a policy body is evaluated with the QUERYING
  -- role's RLS in force. A policy that traversed to a deny-all table would be
  -- unsatisfiable for everyone — the requester included. Caught by the 0036 dry
  -- run, which is exactly what it is for.
  --
  -- It cannot drift: the composite FK below ties it to the run it came from, and
  -- the guard freezes it.
  requested_by_occupancy_id uuid not null,

  -- Inherited from the run at insert. A candidate about someone's bedroom must
  -- carry that fact itself, not rely on a join staying correct.
  room_scope_snapshot text not null
    check (room_scope_snapshot in ('SHARED','PRIVATE')),
  subject_occupancy_id uuid,

  -- The AI taxonomy, which is NOT the finding taxonomy. Every code here maps
  -- deterministically to a finding category in
  -- src/lib/property/ai/taxonomy.ts; an unmappable code cannot materialize.
  category text not null check (category in (
    'MOULD_LIKE_MARKING',
    'MOISTURE_OR_DAMP_LIKE_MARKING',
    'WATER_STAIN_LIKE',
    'PAINT_OR_PLASTER_DAMAGE',
    'CRACK_OR_SURFACE_DAMAGE',
    'CEILING_DAMAGE',
    'FLOOR_DAMAGE',
    'WINDOW_DAMAGE',
    'DOOR_DAMAGE',
    'SEALANT_DAMAGE',
    'FIXTURE_OR_APPLIANCE_CONDITION',
    'OTHER_VISIBLE_CONCERN'
  )),

  -- The MODEL's words, frozen. Never updated, not even when the renter edits
  -- before accepting — the edit lands on the finding. This column is what makes
  -- "the model said X, the renter documented Y" answerable later.
  description_ai text not null
    check (length(btrim(description_ai)) between 8 and 300),

  location_description text
    check (location_description is null or length(btrim(location_description)) between 1 and 160),

  -- Internal ordering signals. Never shown as a percentage, and never permitted
  -- to accept anything automatically.
  confidence_band text not null check (confidence_band in ('LOW','MEDIUM','HIGH')),
  -- How well the input showed it. Deliberately separate from confidence: a clear
  -- photo of an ambiguous mark and a blurry photo of an obvious one are
  -- different problems.
  evidence_quality text not null check (evidence_quality in ('LIMITED','USABLE','CLEAR')),

  -- No CONFIRMED, VERIFIED or PROVEN — those words must never sit on a machine
  -- output. No SUPERSEDED either: nothing consumes it yet.
  review_status text not null default 'PENDING_REVIEW'
    check (review_status in ('PENDING_REVIEW','ACCEPTED','REJECTED')),

  reviewed_by_occupancy_id uuid,
  reviewed_at timestamptz,

  created_at timestamptz not null default now(),

  constraint ai_observation_privacy_coherent check (
    (room_scope_snapshot = 'SHARED' and subject_occupancy_id is null)
    or
    (room_scope_snapshot = 'PRIVATE' and subject_occupancy_id is not null)
  ),

  constraint ai_observation_review_coherent check (
    (review_status = 'PENDING_REVIEW' and reviewed_by_occupancy_id is null and reviewed_at is null)
    or
    (review_status in ('ACCEPTED','REJECTED') and reviewed_by_occupancy_id is not null and reviewed_at is not null)
  ),

  constraint ai_observations_room_scope_fk
    foreign key (inspection_room_id, room_scope_snapshot)
    references public.inspection_rooms (id, room_scope) on delete no action,

  -- The denormalization made safe: an observation cannot name a requester its
  -- own run does not have.
  constraint ai_observations_run_requester_fk
    foreign key (ai_run_id, requested_by_occupancy_id)
    references public.property_ai_runs (id, requested_by_occupancy_id) on delete cascade
);

create index property_ai_observation_run_idx
  on public.property_ai_observations (ai_run_id, review_status);
create index property_ai_observation_room_idx
  on public.property_ai_observations (inspection_room_id, review_status);

/**
 * An observation's substance is frozen from the moment it exists.
 *
 * The model's text, its category and its confidence are a record of what a
 * machine said at a point in time. Only the REVIEW fields move.
 */
create or replace function public.property_ai_observation_guard()
returns trigger language plpgsql set search_path to '' as $$
declare ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.review_status is distinct from old.review_status then
      ok := (old.review_status = 'PENDING_REVIEW'
             and new.review_status in ('ACCEPTED','REJECTED'));
      if not ok then
        raise exception 'illegal observation review transition % -> %',
          old.review_status, new.review_status using errcode = '23514';
      end if;
    end if;

    if new.id is distinct from old.id
       or new.ai_run_id is distinct from old.ai_run_id
       or new.requested_by_occupancy_id is distinct from old.requested_by_occupancy_id
       or new.inspection_room_id is distinct from old.inspection_room_id
       or new.room_scope_snapshot is distinct from old.room_scope_snapshot
       or new.subject_occupancy_id is distinct from old.subject_occupancy_id
       or new.category is distinct from old.category
       or new.description_ai is distinct from old.description_ai
       or new.location_description is distinct from old.location_description
       or new.confidence_band is distinct from old.confidence_band
       or new.evidence_quality is distinct from old.evidence_quality then
      raise exception 'ai observation substance is immutable' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger property_ai_observation_guard_trg
  before update on public.property_ai_observations
  for each row execute function public.property_ai_observation_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. OBSERVATION EVIDENCE
--
-- Points at the ORIGINAL media, never at the analysis derivative the model
-- actually saw. The derivative is regenerable and outside the integrity claim;
-- provenance belongs to the bytes whose SHA-256 the server computed.
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_ai_observation_media (
  id uuid primary key default gen_random_uuid(),

  observation_id uuid not null
    references public.property_ai_observations (id) on delete cascade,

  media_id uuid not null
    references public.property_media (id) on delete no action,

  created_at timestamptz not null default now(),

  constraint ai_observation_media_unique unique (observation_id, media_id)
);

create index property_ai_observation_media_media_idx
  on public.property_ai_observation_media (media_id);

/**
 * The cited media must belong to the same room and privacy scope as the
 * observation, and must be committed evidence.
 *
 * A trigger rather than a composite FK for the same reason 0035 used one:
 * `property_media` exposes only `PRIMARY KEY (id)`.
 */
create or replace function public.property_ai_observation_media_lineage_valid()
returns trigger language plpgsql set search_path to '' as $$
declare
  o record;
  m record;
begin
  select inspection_room_id, room_scope_snapshot, subject_occupancy_id
    into o from public.property_ai_observations where id = new.observation_id;
  if o is null then
    raise exception 'observation % does not exist', new.observation_id using errcode = '23503';
  end if;

  select inspection_room_id, room_scope_snapshot, subject_occupancy_id, status
    into m from public.property_media where id = new.media_id;
  if m is null then
    raise exception 'media % does not exist', new.media_id using errcode = '23503';
  end if;

  if m.inspection_room_id <> o.inspection_room_id then
    raise exception 'observation evidence must come from the same inspection room'
      using errcode = '23514';
  end if;
  if m.room_scope_snapshot <> o.room_scope_snapshot then
    raise exception 'observation evidence privacy scope does not match'
      using errcode = '23514';
  end if;
  if o.room_scope_snapshot = 'PRIVATE'
     and m.subject_occupancy_id is distinct from o.subject_occupancy_id then
    raise exception 'private observation evidence must belong to the same subject occupancy'
      using errcode = '23514';
  end if;
  if m.status <> 'READY' then
    raise exception 'observation evidence must be READY, got %', m.status using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger property_ai_observation_media_lineage_trg
  before insert on public.property_ai_observation_media
  for each row execute function public.property_ai_observation_media_lineage_valid();

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. THE FORWARD CHANGE TO FINDINGS
--
-- 0035 is NOT edited. This is the smallest additive change that lets an accepted
-- observation become a human finding.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_findings
  add column source_ai_observation_id uuid
    references public.property_ai_observations (id) on delete no action;

-- Widen the provenance vocabulary now that AI_ASSISTED is producible.
alter table public.property_findings
  drop constraint property_findings_source_check;
alter table public.property_findings
  add constraint property_findings_source_check
    check (source in ('MANUAL','AI_ASSISTED'));

-- The two must agree in both directions: an AI-assisted finding names its
-- observation, and a manual finding names none.
alter table public.property_findings
  add constraint finding_ai_source_coherent check (
    (source = 'AI_ASSISTED' and source_ai_observation_id is not null)
    or
    (source = 'MANUAL' and source_ai_observation_id is null)
  );

-- AT MOST ONE FINDING PER OBSERVATION, enforced by the index rather than by a
-- trigger or by application care. A double-tapped Accept cannot produce two.
create unique index property_finding_ai_observation_uq
  on public.property_findings (source_ai_observation_id)
  where source_ai_observation_id is not null;

/**
 * Replace `property_finding_guard()` to freeze the new provenance column.
 *
 * THIS IS LOAD-BEARING, and it is the lesson 0032 paid for. The guard freezes an
 * EXPLICIT column list. A column added by a later migration is NOT covered
 * unless the function is replaced, so `source_ai_observation_id` would have been
 * mutable after the fact — meaning an AI-assisted finding could be quietly
 * re-pointed at a different observation.
 *
 * Identical to the 0035 body except for the added column.
 */
create or replace function public.property_finding_guard()
returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      if not (old.status = 'DOCUMENTED' and new.status = 'WITHDRAWN') then
        raise exception 'illegal finding status transition % -> %', old.status, new.status
          using errcode = '23514';
      end if;
    end if;

    if new.id is distinct from old.id
       or new.property_id is distinct from old.property_id
       or new.inspection_id is distinct from old.inspection_id
       or new.inspection_room_id is distinct from old.inspection_room_id
       or new.documented_by_occupancy_id is distinct from old.documented_by_occupancy_id
       or new.documented_by_participant_id is distinct from old.documented_by_participant_id
       or new.room_scope_snapshot is distinct from old.room_scope_snapshot
       or new.subject_occupancy_id is distinct from old.subject_occupancy_id
       or new.source is distinct from old.source
       or new.idempotency_key is distinct from old.idempotency_key
       or new.documented_at is distinct from old.documented_at
       -- ── added by 0036 ──
       or new.source_ai_observation_id is distinct from old.source_ai_observation_id then
      raise exception 'finding identity and authorship are immutable' using errcode = '23514';
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. RLS
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_ai_runs enable row level security;
alter table public.property_ai_observations enable row level security;
alter table public.property_ai_observation_media enable row level security;

/**
 * RUNS: deny-all, like `property_media_processing_jobs`.
 *
 * A run row carries the provider, the model, the input fingerprint, the provider
 * request id and the error internals. None of that is renter-facing, and the UI
 * derives "Accqui is reviewing this room" from a server-composed view rather
 * than by reading operational plumbing.
 */

/**
 * OBSERVATIONS: the requester, and nobody else.
 *
 * Reads the occupancy OFF THE ROW, exactly as `property_media` and
 * `property_findings` do. It deliberately does NOT traverse to
 * `property_ai_runs`: that table is deny-all, a policy body is evaluated with
 * the querying role's RLS in force, and an EXISTS over a deny-all table is
 * unsatisfiable for everyone — which would have hidden every observation from
 * the very person who asked for it.
 *
 * Drift is prevented structurally instead: `ai_observations_run_requester_fk`
 * ties the column to its run, and the guard freezes it.
 *
 * A housemate must not see what a model noticed in someone else's evidence —
 * least of all while it is still PENDING_REVIEW and nobody has agreed it is real.
 */
create policy "requester reads own ai observations"
  on public.property_ai_observations for select
  to authenticated
  using (public.owns_capture_session(requested_by_occupancy_id));

/**
 * OBSERVATION MEDIA: deny-all.
 *
 * The link row names a media id, and the browser has no need for it — the server
 * composes the observation view including any preview it is entitled to. Keeping
 * this closed means an evidence id cannot leak through the AI layer.
 */

-- No INSERT/UPDATE/DELETE policy on any of the three. Every write is a server
-- action on the service role after an explicit authority check.

commit;

-- ── VERIFICATION ──────────────────────────────────────────────────────────
-- Counts are PARSED from the live catalog by scripts/verify-0036-rls.sql rather
-- than hand-asserted here, because a miscounted comment is how a broken
-- migration gets read as correct.

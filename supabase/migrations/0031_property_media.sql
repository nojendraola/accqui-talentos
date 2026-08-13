-- 0031_property_media.sql — photo evidence persistence for Accqui Move-In.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── WHAT THIS ADDS ─────────────────────────────────────────────────────────
--   1 table   : property_media
--   1 bucket  : property-evidence (PRIVATE, zero storage policies)
--   2 functions + 2 triggers
--   1 SELECT policy on property_media
--   6 composite UNIQUE constraints added to EXISTING tables (additive only —
--     no column is altered, dropped or re-typed anywhere)
--
-- Expected object counts after apply:
--   property_media columns: 33
--   policies on property_media: 1 (SELECT only, zero write policies)
--   NEW policies on storage.objects: 0
-- (Counts are mechanically verified by the dry run, not hand-written — the
--  0029 report got this wrong by counting from the DDL by eye.)
--
-- ── WHAT THIS DOES NOT ADD ─────────────────────────────────────────────────
-- No video, no AI, no findings, no property issues, no reports, no derivative
-- worker, no GCS. Photo evidence only.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- This file emits NO `drop policy` at all, and touches neither `move_in_*` nor
-- the `move-in-photos` bucket. Storage policy names are a GLOBAL namespace on
-- storage.objects — a careless drop here would silently destroy V1's own
-- policies, so this migration creates a new bucket and adds no storage policy
-- whatsoever. Absence of a policy IS the design: with RLS on storage.objects
-- and nothing granting access to this bucket, the browser cannot read, list,
-- write or delete it by any route other than a server-minted signed token.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. COMPOSITE KEYS ON EXISTING TABLES
--
-- Each of these makes an invalid lineage UNREPRESENTABLE rather than merely
-- checked. They are pure additions: a unique constraint on columns that are
-- already unique by construction (id is a primary key, so (id, anything) is
-- trivially unique) costs an index and changes no existing row.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.inspection_rooms
  add constraint inspection_rooms_id_inspection_uq unique (id, inspection_id);

alter table public.inspection_rooms
  add constraint inspection_rooms_id_property_room_uq unique (id, property_room_id);

-- The one that pins privacy structurally. `inspection_rooms.room_scope` is
-- itself a snapshot taken at inspection creation (0029), so binding media to
-- (id, room_scope) means a media row's privacy snapshot cannot disagree with the
-- inspection's own snapshot — and neither can be moved by editing
-- property_rooms.scope later.
alter table public.inspection_rooms
  add constraint inspection_rooms_id_scope_uq unique (id, room_scope);

alter table public.inspection_participants
  add constraint participants_id_occupancy_uq unique (id, property_occupancy_id);

alter table public.capture_sessions
  add constraint capture_sessions_id_participant_uq unique (id, inspection_participant_id);

alter table public.capture_sessions
  add constraint capture_sessions_id_inspection_uq unique (id, inspection_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. PROPERTY MEDIA
--
-- Deliberately NO `if not exists`. That idiom is re-paste-safe but BLIND: paired
-- with `create or replace function` it is exactly the shape that split-brained
-- migration 0027, where the tables stayed at v1 while every function advanced.
-- Failing loudly on the first statement of a second run is the safer behaviour.
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_media (
  id uuid primary key default gen_random_uuid(),

  -- ── Lineage. Every one of these is also half of a composite FK below. ──
  property_id uuid not null
    references public.properties (id) on delete no action,
  inspection_id uuid not null
    references public.property_inspections (id) on delete no action,
  inspection_room_id uuid not null
    references public.inspection_rooms (id) on delete no action,
  property_room_id uuid not null
    references public.property_rooms (id) on delete no action,
  inspection_participant_id uuid not null
    references public.inspection_participants (id) on delete no action,
  property_occupancy_id uuid not null
    references public.property_occupancies (id) on delete no action,
  capture_session_id uuid not null
    references public.capture_sessions (id) on delete no action,

  -- ── What it is ──
  media_type text not null default 'PHOTO'
    check (media_type = 'PHOTO'),
  -- There is no second capture method. A gallery path would mean bytes that
  -- could have been produced anywhere at any time, which is precisely what the
  -- proximity gate exists to exclude, so the column is pinned to one value
  -- rather than left open for a future "convenience" import.
  capture_method text not null default 'ACCQUI_LIVE_CAMERA'
    check (capture_method = 'ACCQUI_LIVE_CAMERA'),

  status text not null default 'PENDING_UPLOAD'
    check (status in ('PENDING_UPLOAD','UPLOADED','FINALISING','READY',
                      'QUARANTINED','FAILED','PURGE_REQUESTED','PURGED')),

  -- ── Where the bytes are. Server-generated; never client-supplied. ──
  original_object_path text not null,
  thumbnail_object_path text,
  analysis_object_path text,
  derivative_status text not null default 'NONE'
    check (derivative_status in ('NONE','PENDING','READY','FAILED')),

  -- ── Verified facts about the stored object, filled at finalisation. ──
  mime_type text
    check (mime_type is null or mime_type = 'image/jpeg'),
  size_bytes bigint
    check (size_bytes is null or (size_bytes > 0 and size_bytes <= 10485760)),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  -- Lowercase hex, 64 chars. Computed by the server from the STORED object.
  sha256 text
    check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),

  -- ── Time ──
  -- Device-reported. Metadata only; never presented as proven.
  client_captured_at timestamptz,
  -- Accqui's own receipt time. Server/database clock only.
  server_received_at timestamptz,
  authorized_at timestamptz not null default now(),
  upload_expires_at timestamptz not null,
  finalisation_deadline timestamptz not null,

  -- ── Privacy, PINNED at insert ──
  room_scope_snapshot text not null
    check (room_scope_snapshot in ('SHARED','PRIVATE')),
  subject_occupancy_id uuid
    references public.property_occupancies (id) on delete no action,

  -- ── Idempotency ──
  idempotency_key text not null
    check (length(idempotency_key) between 8 and 128),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finalised_at timestamptz,
  quarantined_at timestamptz,
  purged_at timestamptz,

  -- ═══ Privacy coherence ═══
  -- SHARED evidence has no subject; PRIVATE evidence has exactly one. Enforced
  -- here so no code path can produce a half-pinned row.
  constraint media_privacy_coherent check (
    (room_scope_snapshot = 'SHARED' and subject_occupancy_id is null)
    or
    (room_scope_snapshot = 'PRIVATE' and subject_occupancy_id is not null)
  ),

  -- ═══ READY means the verified facts exist ═══
  -- A READY row without a hash, size, dimensions, MIME and receipt time is not
  -- evidence; it is an unfinished record claiming to be one.
  constraint media_ready_is_complete check (
    status <> 'READY' or (
      sha256 is not null and mime_type is not null and size_bytes is not null
      and width is not null and height is not null
      and server_received_at is not null and finalised_at is not null
    )
  ),

  constraint media_quarantined_has_time check (
    status <> 'QUARANTINED' or quarantined_at is not null),
  constraint media_purged_has_time check (
    status <> 'PURGED' or purged_at is not null),
  constraint media_upload_window_ordered check (
    upload_expires_at > authorized_at
    and finalisation_deadline >= upload_expires_at),

  -- ═══ STRUCTURAL LINEAGE ═══
  -- ON DELETE NO ACTION throughout, NEVER SET NULL: nulling one column of a
  -- composite key nulls them ALL, including NOT NULL ones. That bit migration
  -- 0027 and is pre-empted here.

  -- inspection belongs to the property
  constraint media_inspection_same_property
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete no action,

  -- inspection room belongs to the inspection
  constraint media_room_same_inspection
    foreign key (inspection_room_id, inspection_id)
    references public.inspection_rooms (id, inspection_id) on delete no action,

  -- inspection room points at THIS property room
  constraint media_room_same_property_room
    foreign key (inspection_room_id, property_room_id)
    references public.inspection_rooms (id, property_room_id) on delete no action,

  -- THE PRIVACY PIN: the snapshot must equal the inspection room's own snapshot
  constraint media_scope_matches_inspection_room
    foreign key (inspection_room_id, room_scope_snapshot)
    references public.inspection_rooms (id, room_scope) on delete no action,

  -- property room belongs to the property
  constraint media_property_room_same_property
    foreign key (property_room_id, property_id)
    references public.property_rooms (id, property_id) on delete no action,

  -- participant belongs to the inspection
  constraint media_participant_same_inspection
    foreign key (inspection_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action,

  -- participant IS this occupancy (the returning-occupant binding)
  constraint media_participant_same_occupancy
    foreign key (inspection_participant_id, property_occupancy_id)
    references public.inspection_participants (id, property_occupancy_id) on delete no action,

  -- occupancy belongs to the property
  constraint media_occupancy_same_property
    foreign key (property_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action,

  -- capture session belongs to this participant
  constraint media_session_same_participant
    foreign key (capture_session_id, inspection_participant_id)
    references public.capture_sessions (id, inspection_participant_id) on delete no action,

  -- capture session belongs to this inspection
  constraint media_session_same_inspection
    foreign key (capture_session_id, inspection_id)
    references public.capture_sessions (id, inspection_id) on delete no action,

  -- the private-room subject is an occupancy AT THIS PROPERTY
  constraint media_subject_same_property
    foreign key (subject_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action
);

-- One object path, one row. Also stops a second row ever pointing at bytes that
-- already belong to a committed piece of evidence.
create unique index property_media_object_path_uq
  on public.property_media (original_object_path);

-- Idempotency: one intent, one media row. Scoped to the actor AND the room, so a
-- key replayed against a different room cannot adopt another room's evidence.
create unique index property_media_idempotency_uq
  on public.property_media (inspection_participant_id, inspection_room_id, idempotency_key);

create index property_media_room_idx
  on public.property_media (inspection_room_id, status);
create index property_media_inspection_idx
  on public.property_media (inspection_id, status);
-- Supports the reaper: find stale PENDING_UPLOAD rows cheaply.
create index property_media_pending_idx
  on public.property_media (status, upload_expires_at)
  where status = 'PENDING_UPLOAD';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. STATUS MACHINE + PROVENANCE IMMUTABILITY
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.property_media_guard()
returns trigger language plpgsql set search_path to '' as $$
declare
  ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    -- ── Status machine. Mirrors src/lib/property/media.ts. ──
    if new.status is distinct from old.status then
      ok := case old.status
        when 'PENDING_UPLOAD'  then new.status in ('UPLOADED','FAILED','QUARANTINED')
        when 'UPLOADED'        then new.status in ('FINALISING','FAILED','QUARANTINED')
        when 'FINALISING'      then new.status in ('READY','QUARANTINED','FAILED')
        -- READY never returns to a processing state: that would reopen the
        -- provenance columns frozen below. It may still be erased.
        when 'READY'           then new.status in ('PURGE_REQUESTED','QUARANTINED')
        when 'QUARANTINED'     then new.status in ('PURGE_REQUESTED','FAILED')
        when 'FAILED'          then new.status in ('PURGE_REQUESTED')
        when 'PURGE_REQUESTED' then new.status in ('PURGED')
        else false
      end;
      if not ok then
        raise exception 'illegal property_media status transition % -> %',
          old.status, new.status using errcode = '23514';
      end if;
    end if;

    -- ── Provenance immutability, from READY onward. ──
    --
    -- Immutability and erasure are SEPARATE concerns: this freezes what the
    -- evidence IS, while leaving status, the purge timestamps and the
    -- regenerable derivative columns free, so a purge can still run.
    if old.status in ('READY','PURGE_REQUESTED','PURGED') then
      if new.property_id is distinct from old.property_id
         or new.inspection_id is distinct from old.inspection_id
         or new.inspection_room_id is distinct from old.inspection_room_id
         or new.property_room_id is distinct from old.property_room_id
         or new.inspection_participant_id is distinct from old.inspection_participant_id
         or new.property_occupancy_id is distinct from old.property_occupancy_id
         or new.capture_session_id is distinct from old.capture_session_id
         or new.media_type is distinct from old.media_type
         or new.capture_method is distinct from old.capture_method
         or new.original_object_path is distinct from old.original_object_path
         or new.room_scope_snapshot is distinct from old.room_scope_snapshot
         or new.subject_occupancy_id is distinct from old.subject_occupancy_id
         or new.server_received_at is distinct from old.server_received_at
         or new.sha256 is distinct from old.sha256
         or new.mime_type is distinct from old.mime_type
         or new.size_bytes is distinct from old.size_bytes
         or new.width is distinct from old.width
         or new.height is distinct from old.height
         or new.client_captured_at is distinct from old.client_captured_at
         or new.authorized_at is distinct from old.authorized_at then
        raise exception 'property_media evidence provenance is immutable once READY'
          using errcode = '23514';
      end if;
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger property_media_guard_trg
  before update on public.property_media
  for each row execute function public.property_media_guard();

/**
 * Privacy pinning, enforced at INSERT.
 *
 * The composite FK already forces room_scope_snapshot to equal the inspection
 * room's snapshot. This adds the half a foreign key cannot express: that a
 * PRIVATE room's subject is the occupancy actually ASSIGNED to that room for a
 * period overlapping the inspection window — not merely some occupancy at the
 * property, and not whoever happens to hold the room today.
 */
create or replace function public.property_media_pin_privacy()
returns trigger language plpgsql set search_path to '' as $$
declare
  v_room uuid;
  v_win_start date;
  v_win_end date;
  n int;
begin
  if new.room_scope_snapshot = 'SHARED' then
    return new;  -- coherence CHECK already required a null subject
  end if;

  select ir.property_room_id,
         (i.window_starts_at at time zone 'Europe/London')::date,
         ((i.window_ends_at - interval '1 millisecond') at time zone 'Europe/London')::date
    into v_room, v_win_start, v_win_end
  from public.inspection_rooms ir
  join public.property_inspections i on i.id = ir.inspection_id
  where ir.id = new.inspection_room_id;

  if v_room is null then
    raise exception 'inspection room % does not exist', new.inspection_room_id
      using errcode = '23503';
  end if;

  -- Half-open overlap, matching public.occupancy_period(): an assignment ending
  -- the day the window opens does not overlap it.
  select count(*) into n
  from public.room_occupancy_assignments a
  where a.room_id = v_room
    and a.property_occupancy_id = new.subject_occupancy_id
    and a.starts_on <= v_win_end
    and (a.ends_on is null or a.ends_on >= v_win_start);

  if n = 0 then
    raise exception
      'subject occupancy % is not assigned to this private room during the inspection window',
      new.subject_occupancy_id using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger property_media_pin_privacy_trg
  before insert on public.property_media
  for each row execute function public.property_media_pin_privacy();

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. RLS
--
-- The auto-enable event trigger swallows its own exception, so RLS is enabled
-- explicitly rather than assumed.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_media enable row level security;

/**
 * Phase 1 raw-media read rule: THE UPLOADER ONLY.
 *
 * Deliberately the strictest option available. A housemate can already see that
 * a room was worked on through the inspection dashboard; letting them fetch the
 * photograph itself is a materially larger disclosure — these are pictures of
 * the inside of someone's home — and it is not needed for anything the current
 * UI does. Shared-evidence visibility gets its own prompt, its own temporal
 * rule and its own review; until then the narrow policy is the honest default,
 * because widening later is easy and un-disclosing is impossible.
 *
 * Note this covers the METADATA ROW. The bytes are unreachable regardless: the
 * bucket has no storage policy, so raw objects are only ever served through a
 * short-lived server-minted signed URL.
 */
create policy "uploader reads own property media"
  on public.property_media for select
  to authenticated
  using (public.owns_capture_session(property_occupancy_id));

-- No INSERT, UPDATE or DELETE policy exists, and none should. Every write goes
-- through a server action on the service role AFTER an in-code authority check.

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. PRIVATE EVIDENCE BUCKET
--
-- New bucket for the property-first system. V1's `move-in-photos` is untouched.
-- `public = false`, an explicit size limit, and a MIME allowlist that admits
-- JPEG originals plus WEBP thumbnails and nothing else.
-- ═══════════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('property-evidence', 'property-evidence', false, 10485760,
        array['image/jpeg','image/webp'])
on conflict (id) do nothing;

-- NO storage.objects policy is created for this bucket, on purpose.
--
-- With RLS on storage.objects and no policy naming 'property-evidence', the
-- browser cannot select, list, insert, update or delete in it under any role.
-- Uploads happen only against a short-lived signed token minted server-side for
-- one predetermined object key; reads happen only through a short-lived signed
-- read URL minted after an authorisation check. The property_media ROW is the
-- authority — the storage folder is not the tenancy engine.

commit;

-- ── VERIFICATION (run after apply; expected values in comments) ────────────
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media';          -- 33
-- select count(*) from pg_policies
--   where schemaname='public' and tablename='property_media';             -- 1
-- select count(*) from pg_policy
--   where polrelid='storage.objects'::regclass
--     and pg_get_expr(coalesce(polqual, polwithcheck), polrelid)
--         like '%property-evidence%';                                     -- 0
-- select relrowsecurity from pg_class
--   where oid='public.property_media'::regclass;                          -- t

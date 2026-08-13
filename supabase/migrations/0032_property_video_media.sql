-- 0032_property_video_media.sql — room walkthrough video as property_media.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── THIS DOES NOT CREATE A VIDEO DOMAIN ────────────────────────────────────
-- There is no `property_videos` table and there must not be. A walkthrough is a
-- `property_media` row with `media_type = 'VIDEO'`, sharing the lineage, the
-- privacy pinning, the immutability trigger, the RLS policy, the idempotency
-- rule and the reaper with photos. Two evidence systems would drift, and the
-- newer one always drifts toward being the weaker one.
--
-- ── WHAT THIS CHANGES ──────────────────────────────────────────────────────
--   widens 3 CHECK constraints (media_type, capture_method, mime_type)
--   adds   5 columns (duration_ms, container, video_codec, frame_rate,
--                     storage_provider)
--   adds   3 CHECK constraints (type/method pairing, VIDEO-ready completeness,
--                     video column coherence)
--   REPLACES property_media_guard() so the new columns are frozen at READY
--   widens the property-evidence bucket (size limit + MIME allowlist)
--   backfills storage_provider on existing rows
--
-- ── WHAT IT DOES NOT CHANGE ────────────────────────────────────────────────
-- No existing PHOTO row is rewritten. `ACCQUI_LIVE_CAMERA` remains valid for
-- photos rather than being renamed for symmetry with `ACCQUI_LIVE_VIDEO` —
-- rewriting committed provenance for naming aesthetics is exactly what an
-- immutable evidence table exists to prevent.
--
-- No AI, no findings, no jobs table, no GCS, no Pub/Sub. Nothing here is
-- asynchronous, so there is nothing to orchestrate yet.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits NO `drop policy`, touches no `move_in_*` table and no V1 bucket. It adds
-- ZERO `storage.objects` policies: `property-evidence` stays reachable only
-- through server-minted signed URLs.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. WIDEN THE CONTROLLED VOCABULARIES
--
-- Drop-and-recreate is the only way to widen a CHECK. Each is replaced by a
-- strictly wider predicate in the same statement pair, inside this transaction,
-- so there is no window in which the column is unconstrained.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_media
  drop constraint property_media_media_type_check;
alter table public.property_media
  add constraint property_media_media_type_check
  check (media_type in ('PHOTO','VIDEO'));

alter table public.property_media
  drop constraint property_media_capture_method_check;
alter table public.property_media
  add constraint property_media_capture_method_check
  check (capture_method in ('ACCQUI_LIVE_CAMERA','ACCQUI_LIVE_VIDEO'));

-- mime_type was pinned to image/jpeg. Widen to the recording containers the
-- approved MediaRecorder formats produce, and nothing else — an unexpected type
-- means the bytes did not come from our capture path.
alter table public.property_media
  drop constraint property_media_mime_type_check;
alter table public.property_media
  add constraint property_media_mime_type_check
  check (mime_type is null or mime_type in ('image/jpeg','video/webm','video/mp4'));

-- The size CHECK was a photo ceiling (10 MB). Video needs its own, so the bound
-- becomes type-dependent rather than simply larger — a 100 MB photo must still
-- be impossible.
alter table public.property_media
  drop constraint property_media_size_bytes_check;
alter table public.property_media
  add constraint property_media_size_bytes_check
  check (
    size_bytes is null
    or (
      size_bytes > 0
      and size_bytes <= case when media_type = 'VIDEO' then 104857600 else 10485760 end
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. VIDEO METADATA — COLUMNS, NOT A CHILD TABLE
--
-- Four nullable columns against a 1:1 child table that every read would have to
-- join. Four columns is not "messy nullable sprawl", and keeping one row per
-- media item preserves the property that a media row is the whole record.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_media
  add column duration_ms integer
    check (duration_ms is null or duration_ms > 0),
  add column container text
    check (container is null or container in ('webm','mp4')),
  add column video_codec text
    check (video_codec is null or video_codec in ('vp8','vp9','av01','avc1','hvc1')),
  add column frame_rate numeric(6,3)
    check (frame_rate is null or (frame_rate > 0 and frame_rate <= 240));

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. STORAGE PROVIDER
--
-- Added now, while there is exactly one provider and the backfill is trivial.
-- Retrofitting it after evidence exists in two places would mean inferring the
-- provider by parsing object paths, which is the kind of guess an evidence
-- system should never make. Server-controlled; the client never supplies it.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_media
  add column storage_provider text not null default 'SUPABASE'
    check (storage_provider in ('SUPABASE','GCS'));

-- Existing photo rows are all in Supabase. The default already covers them, but
-- state it explicitly so the intent survives a future default change.
update public.property_media set storage_provider = 'SUPABASE' where storage_provider is null;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. TYPE COHERENCE
-- ═══════════════════════════════════════════════════════════════════════════

-- A VIDEO is recorded by the walkthrough recorder; a PHOTO by the still camera.
-- Pairing them structurally stops a row claiming to be video evidence produced
-- by the photo path, or vice versa.
alter table public.property_media
  add constraint media_type_matches_capture_method check (
    (media_type = 'PHOTO' and capture_method = 'ACCQUI_LIVE_CAMERA')
    or
    (media_type = 'VIDEO' and capture_method = 'ACCQUI_LIVE_VIDEO')
  );

-- Video-only columns belong only to video rows.
alter table public.property_media
  add constraint media_video_columns_only_for_video check (
    media_type = 'VIDEO'
    or (duration_ms is null and container is null and video_codec is null and frame_rate is null)
  );

-- A READY video without its probed facts is not evidence, exactly as a READY
-- photo without dimensions is not. `media_ready_is_complete` already requires
-- the shared facts; this adds the video-specific ones.
alter table public.property_media
  add constraint media_video_ready_is_complete check (
    status <> 'READY'
    or media_type <> 'VIDEO'
    or (duration_ms is not null and container is not null and video_codec is not null)
  );

-- A VIDEO row's MIME must match its container, so the two cannot disagree about
-- what the stored bytes are.
alter table public.property_media
  add constraint media_video_mime_matches_container check (
    media_type <> 'VIDEO'
    or mime_type is null
    or container is null
    or (mime_type = 'video/webm' and container = 'webm')
    or (mime_type = 'video/mp4'  and container = 'mp4')
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. EXTEND THE IMMUTABILITY GUARD
--
-- CRITICAL. `property_media_guard()` was written in 0031 and freezes a fixed
-- list of provenance columns. Columns added later are NOT covered by it, so
-- without this a READY walkthrough's duration, container and codec would remain
-- editable — the probed facts that make the record meaningful would be the only
-- part of it anyone could quietly rewrite.
--
-- Caught by the 0032 dry run, which asserted immutability on a new column and
-- watched the update succeed.
--
-- Replaced wholesale rather than patched, so the frozen list is readable in one
-- place. Everything from 0031 is retained verbatim; the five new columns are
-- appended.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.property_media_guard()
returns trigger language plpgsql set search_path to '' as $$
declare
  ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      ok := case old.status
        when 'PENDING_UPLOAD'  then new.status in ('UPLOADED','FAILED','QUARANTINED')
        when 'UPLOADED'        then new.status in ('FINALISING','FAILED','QUARANTINED')
        when 'FINALISING'      then new.status in ('READY','QUARANTINED','FAILED')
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
         or new.authorized_at is distinct from old.authorized_at
         -- ── added by 0032 ──
         or new.duration_ms is distinct from old.duration_ms
         or new.container is distinct from old.container
         or new.video_codec is distinct from old.video_codec
         or new.frame_rate is distinct from old.frame_rate
         or new.storage_provider is distinct from old.storage_provider then
        raise exception 'property_media evidence provenance is immutable once READY'
          using errcode = '23514';
      end if;
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. BUCKET
--
-- The bucket was created for photos: 10 MB, {image/jpeg, image/webp}. Both would
-- reject a walkthrough, so both widen. The bucket limit is the OUTER bound;
-- per-type limits stay in the CHECK above and in the application config.
-- ═══════════════════════════════════════════════════════════════════════════

update storage.buckets
   set file_size_limit = 104857600,
       allowed_mime_types = array['image/jpeg','image/webp','video/webm','video/mp4']
 where id = 'property-evidence';

-- Still NO storage.objects policy for this bucket, on purpose. Uploads use a
-- signed token minted for one predetermined key; reads use a short-lived signed
-- read URL. The property_media row remains the authority.

commit;

-- ── VERIFICATION (run after apply; expected values in comments) ────────────
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media';        -- 38
-- select count(*) from pg_constraint
--   where conrelid='public.property_media'::regclass and contype='c';   -- 25
-- select file_size_limit, allowed_mime_types from storage.buckets
--   where id='property-evidence';        -- 104857600 / 4 types
-- select count(*) from pg_policy
--   where polrelid='storage.objects'::regclass;                         -- 13 (unchanged)

-- supabase/migrations/0044_property_documents_visibility_scope.sql
-- 0044 — Documents D1.1: pin SHARED visibility to an immutable tenancy/household
-- period, closing the open-ended-window inheritance hole in 0042.
--
-- STATUS: pending apply. Apply AFTER 0039 → 0040 → 0041 → 0042 → 0043, in strict
-- order, BEFORE deploying the D1.1 code. Then regenerate src/lib/supabase/types.ts
-- and register in docs/DB_BASELINE.md. Do NOT apply to a remote project as a side
-- effect. Forward-only: does NOT amend 0042 or 0043.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 0042 made a SHARED document visible to any occupancy OVERLAPPING a pinned time
-- window. When that window is open-ended (a rolling tenancy), it never closes, so
-- a LATER, unrelated occupant overlaps it and inherits a former household's shared
-- documents. Time alone is not a household boundary.
--
-- ── THE LOCKED RULE (CTO) ───────────────────────────────────────────────────
-- property_id stays the resource boundary. Every SHARED document is ALSO pinned to
-- one immutable tenancy/household-period id (`visibility_tenancy_id`), derived
-- server-side from the uploader's ACTIVE occupancy. A viewer reads a SHARED
-- document ONLY when their occupancy is in that SAME tenancy AND its period
-- overlaps the pinned window. A later occupant of ANOTHER tenancy never inherits,
-- even with an open window; a former occupant of the SAME tenancy keeps access
-- while they overlap. Tenancy ids are UUIDs, never recycled between households.
-- PRIVATE stays uploader-only. The client never supplies the scope.
--
-- ── SECURITY ────────────────────────────────────────────────────────────────
-- The write functions become SECURITY INVOKER (they run as service_role, which
-- already bypasses RLS — DEFINER elevation was unnecessary). can_view_shared_document
-- stays SECURITY DEFINER: it is an RLS predicate that must authoritatively read
-- property_occupancies to DECIDE access, which is the genuinely-necessary case.
-- Every function fully-qualifies relations under an empty search_path.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. The immutable SHARED visibility scope
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_documents
  add column visibility_tenancy_id uuid;

-- Same-property tenancy (composite FK; unrepresentable to violate). ON DELETE NO
-- ACTION, never SET NULL — a legal document's scope is not silently erased.
alter table public.property_documents
  add constraint documents_visibility_tenancy_same_property
  foreign key (visibility_tenancy_id, property_id)
  references public.tenancies (id, property_id) match simple on delete no action;

-- Deterministic backfill for any THEORETICAL existing SHARED row: take the
-- authoritative tenancy from the uploader's occupancy. Never a guess.
update public.property_documents d
set visibility_tenancy_id = o.tenancy_id
from public.property_occupancies o
where o.id = d.uploaded_by_occupancy_id
  and d.visibility_snapshot = 'SHARED'
  and d.visibility_tenancy_id is null;

-- Coherence: SHARED REQUIRES a scope; PRIVATE must NOT carry one. If a SHARED row
-- still has no scope (the uploader's occupancy had no tenancy), this CHECK FAILS
-- the migration — fail closed, do not invent a tenancy.
alter table public.property_documents
  add constraint documents_shared_scope_coherent check (
    (visibility_snapshot = 'SHARED' and visibility_tenancy_id is not null)
    or (visibility_snapshot = 'PRIVATE' and visibility_tenancy_id is null)
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Guard: make the scope IMMUTABLE from authorisation (any change refused),
--    replacing the whole function (the 0032 lesson) to add the frozen column.
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.property_documents_guard()
returns trigger language plpgsql set search_path to '' as $function$
declare
  ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    -- Unconditional: the visibility scope is pinned at authorisation and can NEVER
    -- change afterwards, at any status.
    if new.visibility_tenancy_id is distinct from old.visibility_tenancy_id then
      raise exception 'property_documents visibility scope is immutable after authorisation'
        using errcode = '23514';
    end if;

    if new.status is distinct from old.status then
      ok := case old.status
        when 'AUTHORISED'      then new.status in ('UPLOADED','FAILED')
        when 'UPLOADED'        then new.status in ('SCANNING','FAILED')
        when 'SCANNING'        then new.status in ('READY','REJECTED','FAILED')
        when 'READY'           then new.status in ('PURGE_REQUESTED')
        when 'REJECTED'        then new.status in ('PURGE_REQUESTED')
        when 'FAILED'          then new.status in ('PURGE_REQUESTED')
        when 'PURGE_REQUESTED' then new.status in ('PURGED')
        else false
      end;
      if not ok then
        raise exception 'illegal property_documents status transition % -> %',
          old.status, new.status using errcode = '23514';
      end if;
    end if;

    if old.status in ('READY','PURGE_REQUESTED','PURGED') then
      if new.property_id is distinct from old.property_id
         or new.uploaded_by_occupancy_id is distinct from old.uploaded_by_occupancy_id
         or new.tenancy_id is distinct from old.tenancy_id
         or new.document_type is distinct from old.document_type
         or new.title is distinct from old.title
         or new.source is distinct from old.source
         or new.visibility_snapshot is distinct from old.visibility_snapshot
         or new.visibility_tenancy_id is distinct from old.visibility_tenancy_id
         or new.subject_occupancy_id is distinct from old.subject_occupancy_id
         or new.access_window_start is distinct from old.access_window_start
         or new.access_window_end is distinct from old.access_window_end
         or new.expires_at is distinct from old.expires_at
         or new.object_path is distinct from old.object_path
         or new.mime_type is distinct from old.mime_type
         or new.size_bytes is distinct from old.size_bytes
         or new.sha256 is distinct from old.sha256
         or new.supersedes_document_id is distinct from old.supersedes_document_id
         or new.uploaded_at is distinct from old.uploaded_at
         or new.scanned_at is distinct from old.scanned_at
         or new.ready_at is distinct from old.ready_at
         or new.authorised_at is distinct from old.authorised_at then
        raise exception 'property_documents provenance is immutable once READY'
          using errcode = '23514';
      end if;
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$function$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. The SHARED predicate — SAME TENANCY *and* WINDOW OVERLAP — in one place
-- ═══════════════════════════════════════════════════════════════════════════
-- Drop the POLICY first: it depends on the old 3-arg predicate, so the function
-- cannot be dropped while the policy references it. (Policy on property_documents,
-- NOT storage.objects — safe to drop and recreate.)
drop policy if exists "household reads shared, subject reads private (READY only)"
  on public.property_documents;
drop function if exists public.can_view_shared_document(uuid, date, date);

create or replace function public.can_view_shared_document(
  p_property_id uuid, p_visibility_tenancy_id uuid, p_window_start date, p_window_end date)
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (
    select 1 from public.property_occupancies o
    where o.property_id = p_property_id
      and o.user_id = auth.uid()
      and o.tenancy_id = p_visibility_tenancy_id
      and o.status in ('ACTIVE','ENDED')
      and public.occupancy_period(o.starts_on, o.ends_on)
          && public.occupancy_period(p_window_start, p_window_end)
  );
$function$;
revoke execute on function public.can_view_shared_document(uuid, uuid, date, date)
  from public, anon;
grant execute on function public.can_view_shared_document(uuid, uuid, date, date)
  to authenticated, service_role;

create policy "household reads shared, subject reads private (READY only)"
  on public.property_documents for select
  to authenticated
  using (
    status = 'READY'
    and superseded_by_document_id is null
    and (
      (visibility_snapshot = 'SHARED'
        and public.can_view_shared_document(
          property_id, visibility_tenancy_id, access_window_start, access_window_end))
      or
      (visibility_snapshot = 'PRIVATE'
        and public.owns_capture_session(subject_occupancy_id))
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Count aggregate — identical predicate, keyed on the viewer's user id
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.viewer_visible_document_count(
  p_property_id uuid, p_viewer_user_id uuid)
returns table (property_id uuid, document_count integer)
language sql stable security invoker set search_path to '' as $function$
  select d.property_id, count(*)::integer as document_count
  from public.property_documents d
  where d.property_id = p_property_id
    and d.status = 'READY'
    and d.superseded_by_document_id is null
    and (
      (d.visibility_snapshot = 'SHARED' and exists (
        select 1 from public.property_occupancies o
        where o.property_id = d.property_id
          and o.user_id = p_viewer_user_id
          and o.tenancy_id = d.visibility_tenancy_id
          and o.status in ('ACTIVE','ENDED')
          and public.occupancy_period(o.starts_on, o.ends_on)
              && public.occupancy_period(d.access_window_start, d.access_window_end)))
      or
      (d.visibility_snapshot = 'PRIVATE' and exists (
        select 1 from public.property_occupancies o
        where o.id = d.subject_occupancy_id
          and o.user_id = p_viewer_user_id
          and o.status in ('ACTIVE','ENDED')))
    )
  group by d.property_id;
$function$;
revoke execute on function public.viewer_visible_document_count(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.viewer_visible_document_count(uuid, uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Authorise — add the server-derived scope; SECURITY INVOKER (least privilege)
-- ═══════════════════════════════════════════════════════════════════════════
drop function if exists public.authorize_property_document(
  uuid, uuid, uuid, uuid, text, text, text, text, uuid, date, date, date,
  text, text, bigint, text, uuid, timestamptz, timestamptz, integer, bigint);

create or replace function public.authorize_property_document(
  p_document_id uuid,
  p_property_id uuid,
  p_uploaded_by_occupancy_id uuid,
  p_tenancy_id uuid,
  p_document_type text,
  p_title text,
  p_source text,
  p_visibility text,
  p_visibility_tenancy_id uuid,
  p_subject_occupancy_id uuid,
  p_access_window_start date,
  p_access_window_end date,
  p_expires_at date,
  p_object_path text,
  p_mime_type text,
  p_declared_size_bytes bigint,
  p_idempotency_key text,
  p_supersedes_document_id uuid,
  p_upload_expires_at timestamptz,
  p_finalisation_deadline timestamptz,
  p_max_active integer,
  p_max_total_bytes bigint
) returns jsonb
language plpgsql security invoker set search_path to '' as $function$
declare
  v_doc public.property_documents%rowtype;
  v_count integer;
  v_bytes bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_property_id::text || ':documents', 0));

  select * into v_doc
  from public.property_documents
  where uploaded_by_occupancy_id = p_uploaded_by_occupancy_id
    and property_id = p_property_id
    and idempotency_key = p_idempotency_key
  limit 1;
  if found then
    return jsonb_build_object('outcome', 'REPLAYED', 'document', to_jsonb(v_doc));
  end if;

  select count(*), coalesce(sum(size_bytes), 0)
  into v_count, v_bytes
  from public.property_documents
  where property_id = p_property_id
    and status in ('AUTHORISED', 'UPLOADED', 'SCANNING', 'READY');

  if v_count >= p_max_active then
    return jsonb_build_object('outcome', 'QUOTA_ACTIVE', 'active', v_count, 'limit', p_max_active);
  end if;
  if v_bytes + coalesce(p_declared_size_bytes, 0) > p_max_total_bytes then
    return jsonb_build_object('outcome', 'QUOTA_TOTAL', 'used', v_bytes, 'limit', p_max_total_bytes);
  end if;

  insert into public.property_documents (
    id, property_id, uploaded_by_occupancy_id, tenancy_id,
    document_type, title, source, visibility_snapshot, visibility_tenancy_id,
    subject_occupancy_id, access_window_start, access_window_end, expires_at, status,
    object_path, mime_type, size_bytes, scan_result, idempotency_key,
    supersedes_document_id, authorised_at, upload_expires_at, finalisation_deadline
  ) values (
    p_document_id, p_property_id, p_uploaded_by_occupancy_id, p_tenancy_id,
    p_document_type, p_title, p_source, p_visibility, p_visibility_tenancy_id,
    p_subject_occupancy_id, p_access_window_start, p_access_window_end, p_expires_at, 'AUTHORISED',
    p_object_path, p_mime_type, p_declared_size_bytes, 'NONE', p_idempotency_key,
    p_supersedes_document_id, now(), p_upload_expires_at, p_finalisation_deadline
  )
  returning * into v_doc;

  return jsonb_build_object('outcome', 'CREATED', 'document', to_jsonb(v_doc));

exception
  when unique_violation then
    select * into v_doc
    from public.property_documents
    where uploaded_by_occupancy_id = p_uploaded_by_occupancy_id
      and property_id = p_property_id
      and idempotency_key = p_idempotency_key
    limit 1;
    if found then
      return jsonb_build_object('outcome', 'REPLAYED', 'document', to_jsonb(v_doc));
    end if;
    return jsonb_build_object('outcome', 'CONFLICT');
end;
$function$;

revoke execute on function public.authorize_property_document(
  uuid, uuid, uuid, uuid, text, text, text, text, uuid, uuid, date, date, date,
  text, text, bigint, text, uuid, timestamptz, timestamptz, integer, bigint
) from public, anon, authenticated;
grant execute on function public.authorize_property_document(
  uuid, uuid, uuid, uuid, text, text, text, text, uuid, uuid, date, date, date,
  text, text, bigint, text, uuid, timestamptz, timestamptz, integer, bigint
) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. finalize + promote — unchanged bodies, switched to SECURITY INVOKER
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.finalize_property_document(
  p_document_id uuid,
  p_actual_size_bytes bigint,
  p_sha256 text,
  p_mime_type text,
  p_max_total_bytes bigint
) returns jsonb
language plpgsql security invoker set search_path to '' as $function$
declare
  v_doc public.property_documents%rowtype;
  v_bytes bigint;
begin
  select * into v_doc from public.property_documents where id = p_document_id;
  if not found then
    return jsonb_build_object('outcome', 'NOT_FOUND');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_doc.property_id::text || ':documents', 0));

  if v_doc.status <> 'AUTHORISED' then
    return jsonb_build_object('outcome', 'ALREADY_FINALISED', 'document', to_jsonb(v_doc));
  end if;

  select coalesce(sum(size_bytes), 0)
  into v_bytes
  from public.property_documents
  where property_id = v_doc.property_id
    and status in ('AUTHORISED', 'UPLOADED', 'SCANNING', 'READY')
    and id <> p_document_id;

  if v_bytes + p_actual_size_bytes > p_max_total_bytes then
    return jsonb_build_object('outcome', 'QUOTA_TOTAL', 'used', v_bytes, 'limit', p_max_total_bytes);
  end if;

  update public.property_documents
  set status = 'UPLOADED',
      size_bytes = p_actual_size_bytes,
      sha256 = p_sha256,
      mime_type = p_mime_type,
      uploaded_at = now()
  where id = p_document_id and status = 'AUTHORISED'
  returning * into v_doc;

  if not found then
    select * into v_doc from public.property_documents where id = p_document_id;
    return jsonb_build_object('outcome', 'ALREADY_FINALISED', 'document', to_jsonb(v_doc));
  end if;

  return jsonb_build_object('outcome', 'COMMITTED', 'document', to_jsonb(v_doc));
end;
$function$;

revoke execute on function public.finalize_property_document(uuid, bigint, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.finalize_property_document(uuid, bigint, text, text, bigint)
  to service_role;

create or replace function public.promote_property_document(p_document_id uuid)
returns jsonb
language plpgsql security invoker set search_path to '' as $function$
declare
  v_doc public.property_documents%rowtype;
  v_claimed integer;
begin
  select * into v_doc from public.property_documents where id = p_document_id;
  if not found then
    return jsonb_build_object('outcome', 'NOT_FOUND');
  end if;
  if v_doc.status <> 'SCANNING' then
    return jsonb_build_object('outcome', 'NOT_SCANNING', 'document', to_jsonb(v_doc));
  end if;

  if v_doc.supersedes_document_id is not null then
    update public.property_documents
    set superseded_by_document_id = v_doc.id, superseded_at = now()
    where id = v_doc.supersedes_document_id and superseded_by_document_id is null;
    get diagnostics v_claimed = row_count;
    if v_claimed = 0 then
      return jsonb_build_object('outcome', 'SUPERSEDE_STALE');
    end if;
  end if;

  update public.property_documents
  set status = 'READY', scan_result = 'CLEAN', scanned_at = now(), ready_at = now()
  where id = p_document_id and status = 'SCANNING'
  returning * into v_doc;

  if not found then
    if v_doc.supersedes_document_id is not null then
      update public.property_documents
      set superseded_by_document_id = null, superseded_at = null
      where id = v_doc.supersedes_document_id and superseded_by_document_id = p_document_id;
    end if;
    select * into v_doc from public.property_documents where id = p_document_id;
    return jsonb_build_object('outcome', 'NOT_SCANNING', 'document', to_jsonb(v_doc));
  end if;

  return jsonb_build_object('outcome', 'READY', 'document', to_jsonb(v_doc));
end;
$function$;

revoke execute on function public.promote_property_document(uuid) from public, anon, authenticated;
grant execute on function public.promote_property_document(uuid) to service_role;

commit;

-- ══ VERIFICATION (post-apply — see scripts/verify-0044-visibility-scope.sql) ═══
--   select count(*) from information_schema.columns
--     where table_name='property_documents' and column_name='visibility_tenancy_id';   -- 1
--   select prosecdef from pg_proc where proname='authorize_property_document';          -- f (INVOKER)
--   select prosecdef from pg_proc where proname='can_view_shared_document';             -- t (DEFINER)
--   select has_function_privilege('authenticated',
--     'public.can_view_shared_document(uuid,uuid,date,date)','execute');                -- t

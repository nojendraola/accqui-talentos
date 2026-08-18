-- supabase/migrations/0043_property_documents_authorize.sql
-- 0043 — Race-safe authorisation + finalisation for Tenancy Documents.
--
-- STATUS: pending apply. Apply AFTER 0039 → 0040 → 0041 → 0042, in strict order,
-- BEFORE deploying the Documents service code. Then regenerate
-- src/lib/supabase/types.ts and register in docs/DB_BASELINE.md. Do NOT apply as a
-- side effect. See docs/architecture/documents-domain-runbook.md.
--
-- ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
-- The per-property quotas from decision 14 (max 100 ACTIVE documents, 1 GB total)
-- and idempotent authorisation cannot be a read-then-insert in the application:
-- two concurrent authorisations would both read "99 active / 900 MB" and both
-- insert, racing past the ceiling. These two SECURITY DEFINER functions serialise
-- per-property with a transaction advisory lock (the 0039/0040 idempotency-ledger
-- pattern) so the check and the insert are one atomic step. They add NO table.
--
-- Adds nothing renter-reachable: EXECUTE is service_role only. Every write still
-- flows through a server action that has already run its in-code authority check;
-- these functions are the atomic tail of that path, not an authority of their own.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- authorize_property_document — advisory-lock, idempotency, quota, insert
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.authorize_property_document(
  p_document_id uuid,
  p_property_id uuid,
  p_uploaded_by_occupancy_id uuid,
  p_tenancy_id uuid,
  p_document_type text,
  p_title text,
  p_source text,
  p_visibility text,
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
language plpgsql security definer set search_path to '' as $function$
declare
  v_doc public.property_documents%rowtype;
  v_count integer;
  v_bytes bigint;
begin
  -- Serialise every authorisation for THIS property. Same key as finalisation, so
  -- an authorise and a finalise on the same property cannot interleave past a quota.
  perform pg_advisory_xact_lock(hashtextextended(p_property_id::text || ':documents', 0));

  -- Idempotency: an identical (actor, property, key) returns the existing row.
  select * into v_doc
  from public.property_documents
  where uploaded_by_occupancy_id = p_uploaded_by_occupancy_id
    and property_id = p_property_id
    and idempotency_key = p_idempotency_key
  limit 1;
  if found then
    return jsonb_build_object('outcome', 'REPLAYED', 'document', to_jsonb(v_doc));
  end if;

  -- Quota, measured under the lock over the ACTIVE set (declared sizes; finalisation
  -- re-checks with the real bytes).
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
    document_type, title, source, visibility_snapshot, subject_occupancy_id,
    access_window_start, access_window_end, expires_at, status,
    object_path, mime_type, size_bytes, scan_result, idempotency_key,
    supersedes_document_id, authorised_at, upload_expires_at, finalisation_deadline
  ) values (
    p_document_id, p_property_id, p_uploaded_by_occupancy_id, p_tenancy_id,
    p_document_type, p_title, p_source, p_visibility, p_subject_occupancy_id,
    p_access_window_start, p_access_window_end, p_expires_at, 'AUTHORISED',
    p_object_path, p_mime_type, p_declared_size_bytes, 'NONE', p_idempotency_key,
    p_supersedes_document_id, now(), p_upload_expires_at, p_finalisation_deadline
  )
  returning * into v_doc;

  return jsonb_build_object('outcome', 'CREATED', 'document', to_jsonb(v_doc));

exception
  when unique_violation then
    -- The unique indexes (idempotency, object_path) are the real guarantee if the
    -- lock is ever bypassed. Re-read the idempotent row and replay it.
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
  uuid, uuid, uuid, uuid, text, text, text, text, uuid, date, date, date,
  text, text, bigint, text, uuid, timestamptz, timestamptz, integer, bigint
) from public, anon, authenticated;
grant execute on function public.authorize_property_document(
  uuid, uuid, uuid, uuid, text, text, text, text, uuid, date, date, date,
  text, text, bigint, text, uuid, timestamptz, timestamptz, integer, bigint
) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- finalize_property_document — actual-bytes quota re-check + CAS AUTHORISED→UPLOADED
--
-- Commits the SERVER-VERIFIED provenance (size from the stored bytes, SHA-256,
-- sniffed MIME) and re-checks the 1GB total with the REAL size, closing the
-- declared-small-then-upload-large gaming of the authorise-time estimate. The CAS
-- on status='AUTHORISED' makes a double finalisation idempotent.
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.finalize_property_document(
  p_document_id uuid,
  p_actual_size_bytes bigint,
  p_sha256 text,
  p_mime_type text,
  p_max_total_bytes bigint
) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  v_doc public.property_documents%rowtype;
  v_bytes bigint;
begin
  select * into v_doc from public.property_documents where id = p_document_id;
  if not found then
    return jsonb_build_object('outcome', 'NOT_FOUND');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_doc.property_id::text || ':documents', 0));

  -- Idempotent: anything past AUTHORISED has already been finalised (or failed).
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

-- ═══════════════════════════════════════════════════════════════════════════
-- promote_property_document — READY + supersession in ONE transaction
--
-- Only a CLEAN scan result reaches here (the object is already copied into the
-- clean bucket). The CAS on status='SCANNING' makes a replayed callback a no-op.
-- The replacement's original is superseded HERE, atomically with READY, so the
-- current version never vanishes while its replacement uploads and scans, and a
-- failed replacement leaves the original current (its superseded_by stays null).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.promote_property_document(p_document_id uuid)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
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

  -- If this is a REPLACEMENT, claim the original's pointer FIRST. `is null` +
  -- ROW_COUNT is the race guard: if the original is already superseded (a
  -- concurrent replacement won, or a stale supersede slipped past the authorise
  -- guard), claim 0 rows and REFUSE — never flip to READY, so two current
  -- non-superseded versions cannot both exist.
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
    -- Raced to terminal after our status read (astronomically rare — one callback
    -- per document). Undo the pointer claim so a doc that never reached READY
    -- cannot leave the original superseded.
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

-- ══ VERIFICATION (post-apply) ═══════════════════════════════════════════════
--   select proname, prosecdef from pg_proc
--     where proname in ('authorize_property_document','finalize_property_document'); -- both t
--   select has_function_privilege('authenticated',
--     'public.finalize_property_document(uuid,bigint,text,text,bigint)','execute');  -- f
--   select has_function_privilege('service_role',
--     'public.finalize_property_document(uuid,bigint,text,text,bigint)','execute');  -- t

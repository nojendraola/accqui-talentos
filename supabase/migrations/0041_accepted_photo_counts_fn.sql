-- supabase/migrations/0041_accepted_photo_counts_fn.sql
-- 0041 — Per-room accepted-photo COUNT for the Move-In Hub, aggregated in Postgres.
--
-- STATUS: pending apply. Apply via the Supabase SQL editor (or MCP apply_migration)
-- BEFORE deploying the code that calls accepted_photo_counts(), then regenerate
-- src/lib/supabase/types.ts and register in docs/DB_BASELINE.md.
--
-- WHY: the Move-In Hub shows a per-room accepted-photo count. That count MUST be a
-- grouped aggregate computed inside Postgres — never a fetch of every matching
-- property_media row into the application to be counted in memory. The row count
-- scales with rooms × household × captures and has no natural bound, so a prior
-- in-app implementation needed an arbitrary 50k row cap + a fail-closed cliff to
-- stay safe. This function does the GROUP BY in the database and returns AT MOST
-- ONE ROW PER ROOM, carrying ONLY (inspection_room_id, accepted_photo_count) — no
-- id, path, hash, timestamp, filename or subject ever leaves the database.
--
-- WHAT IS COUNTED: PHOTO evidence in the accepted (READY) state only. Every
-- pending, uploading, finalising, quarantined, failed, purge-requested and purged
-- row is excluded, and so is all VIDEO. READY is the terminal "accepted" state
-- (0031's media_ready_is_complete CHECK guarantees a READY row is real evidence).
--
-- DISCLOSURE — split across two layers (defence in depth):
--   • SHARED rooms → the household total: every authorised participant's accepted
--     photos for the room. Rows only exist for this inspection's participants
--     (0031's composite FKs), so this IS "all authorised participants".
--   • PRIVATE rooms → scoped HERE to the viewer's OWN subject
--     (p_viewer_occupancy_id), so a private room can never contribute another
--     occupant's tally — even in the edge case of a mid-window room reassignment
--     that leaves two subjects' media in one room. The CALLER additionally returns
--     `null` (non-disclosure) for a private room the viewer is not assigned to — a
--     0-vs-null distinction the aggregate alone cannot make.
--
-- SECURITY: SECURITY INVOKER (least privilege), search_path pinned to '', and
-- EXECUTE granted to service_role ONLY (revoked from public/anon/authenticated). It
-- is NOT a renter-facing RPC: renters read the Hub through GET /v1/inspections/{id},
-- which resolves and validates inspection access BEFORE calling this and passes the
-- SERVER-RESOLVED viewer occupancy (never a client value). INVOKER is deliberate,
-- and NOT the SECURITY DEFINER the domain's WRITE functions use (0029
-- create_property_inspection, 0039, 0040): those need owner privileges for a
-- cross-table transaction; a read-only aggregate does not. The only caller,
-- service_role, already has the read access this needs (it bypasses RLS), so no
-- owner elevation is warranted — INVOKER keeps the blast radius minimal and avoids
-- adding another SECURITY DEFINER advisory. The body is a single fully-qualified
-- read with typed uuid params and no dynamic SQL.
--
-- NO NEW INDEX. The access filter (inspection_id, status='READY') is served by
-- property_media_inspection_idx (inspection_id, status) from 0031; media_type and
-- the scope/subject predicate are cheap residual filters, and the GROUP BY runs
-- over the small per-inspection row set. A dedicated covering index would add
-- write cost on the hot evidence-insert path for no measured benefit; add one only
-- if a real query plan on real data shows a need (capture is OFF today, so no such
-- data exists yet).

begin;

create or replace function public.accepted_photo_counts(
  p_inspection_id uuid,
  p_viewer_occupancy_id uuid
)
returns table (inspection_room_id uuid, accepted_photo_count integer)
language sql
stable
security invoker
set search_path to ''
as $function$
  select pm.inspection_room_id, count(*)::integer as accepted_photo_count
  from public.property_media pm
  where pm.inspection_id = p_inspection_id
    and pm.media_type = 'PHOTO'
    and pm.status = 'READY'
    and (
      pm.room_scope_snapshot = 'SHARED'
      or (
        pm.room_scope_snapshot = 'PRIVATE'
        and pm.subject_occupancy_id = p_viewer_occupancy_id
      )
    )
  group by pm.inspection_room_id;
$function$;

revoke execute on function public.accepted_photo_counts(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.accepted_photo_counts(uuid, uuid)
  to service_role;

commit;

-- ══ VERIFICATION (run AFTER apply) ═══════════════════════════════════════════
--   select proname, prosecdef from pg_proc where proname='accepted_photo_counts';   -- prosecdef = f (INVOKER)
--   select proacl from pg_proc where proname='accepted_photo_counts';               -- service_role only, no anon/authenticated
--   -- Behavioural assertion — household total + PRIVATE subject-scoping (two
--   -- subjects in one reassigned room, each sees only their own) + PENDING
--   -- exclusion. Seeds a real HMO fixture and rolls back:
--   \i scripts/verify-0041-photo-counts.sql
--   -- Then confirm the RPC resolves THROUGH PostgREST, not only via SQL: after a
--   -- create-function, PostgREST reloads its schema cache before db.rpc() works;
--   -- until it does, every Hub read is READ_FAILED (fail-closed, but verify it).

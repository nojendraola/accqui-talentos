-- 0034_derivative_access_narrowing.sql — narrow derivative visibility.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── WHAT THIS FIXES ────────────────────────────────────────────────────────
-- 0033 shipped ONE policy for `property_media_derivatives`:
--
--   uploader reads own media derivatives  (SELECT, authenticated)
--     using (exists (select 1 from property_media m
--                    where m.id = ... and owns_capture_session(m.property_occupancy_id)))
--
-- It has NO `derivative_type` predicate. So an ANALYSIS_VIDEO row — the
-- normalized copy that exists purely so a machine can decode it — is readable by
-- the uploader on exactly the same terms as a poster thumbnail.
--
-- The CTO decision is that the renter already has what they need: the immutable
-- ORIGINAL video, and a POSTER for the card. The normalized analysis copy is
-- processing material. Nothing in the product asks a renter to watch it, and a
-- second playable rendering of someone's home is a disclosure with no purpose.
--
-- ── WHAT THIS DOES NOT FIX, STATED PLAINLY ─────────────────────────────────
-- PHOTO derivatives do not live in this table. 0031 put them on `property_media`
-- itself as `thumbnail_object_path` / `analysis_object_path` / `derivative_status`.
-- Postgres has no column-level RLS, so no policy here can hide
-- `analysis_object_path` from a row the uploader is otherwise entitled to read.
--
-- That restriction is therefore enforced in the SERVER CAPABILITY LAYER
-- (`canReadEvidenceDerivative` + the storage seam), and this migration does not
-- pretend otherwise. The path STRING remains visible to the uploader; the BYTES
-- do not, because the bucket has no `storage.objects` policy and every read is a
-- server-minted signed URL for a kind the guard has approved.
--
-- Converging photo derivatives into this table is processing-contract v2 work.
-- It is a schema change, not a privacy fix, and it is sequenced with the photo
-- analysis pipeline it belongs to.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits no `drop policy` against `storage.objects` — those names are a GLOBAL
-- namespace and the two live `move_in_*` policies must survive. The only policy
-- dropped here is the one 0033 created on its own table, by exact name.
-- Touches no `move_in_*` table. Adds no column. Alters no existing table.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. REPLACE THE TYPE-BLIND DERIVATIVE POLICY
-- ═══════════════════════════════════════════════════════════════════════════

drop policy if exists "uploader reads own media derivatives"
  on public.property_media_derivatives;

/**
 * POSTER ONLY, and only while it is the current one.
 *
 * `status = 'READY'` is load-bearing, not decoration: a SUPERSEDED poster is a
 * previous contract's output and a PURGED one is a withdrawal that has already
 * been decided. Neither should keep serving because its row happens to survive.
 * ('READY','SUPERSEDED','PURGED') is the live vocabulary from 0033 — there is no
 * FAILED state on a derivative, and none is invented here.
 *
 * The `owns_capture_session` predicate is reused EXACTLY as `property_media`
 * uses it. Composing a second, subtly different rule for derivatives is how the
 * generated file eventually becomes reachable by someone the original is not.
 */
create policy "uploader reads own media posters"
  on public.property_media_derivatives for select
  to authenticated
  using (
    derivative_type = 'POSTER'
    and status = 'READY'
    and exists (
      select 1 from public.property_media m
      where m.id = property_media_derivatives.media_id
        and public.owns_capture_session(m.property_occupancy_id)
    )
  );

-- No INSERT / UPDATE / DELETE policy, here or ever. Derivatives are committed by
-- the processing callback on the service role after it has re-derived the hash
-- from the stored object. A browser has no business writing one.

commit;

-- ── VERIFICATION (run after apply; expected values in comments) ────────────
-- select count(*) from pg_policies where schemaname='public'
--   and tablename='property_media_derivatives';                          -- 1
-- select polname from pg_policy
--   where polrelid='public.property_media_derivatives'::regclass;
--   -- 'uploader reads own media posters'
-- select count(*) from pg_policy where polrelid='storage.objects'::regclass;  -- 13 (unchanged)
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media_derivatives';  -- 15 (unchanged)
-- select count(*) from information_schema.columns
--   where table_schema='public' and table_name='property_media';             -- 38 (unchanged)

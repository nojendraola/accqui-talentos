-- Disposable runtime proof for 0041 `accepted_photo_counts` (the Move-In Hub's
-- per-room accepted-photo aggregate). The existing scripts/verify-0041-photo-counts.sql
-- requires 0027–0032 applied against a FULL schema, which the disposable harness
-- cannot build; this stubs only the columns the INVOKER aggregate reads, applies
-- the REAL 0041, and proves the two SQL-enforced rules that Vitest cannot reach:
--   • a SHARED room counts the whole household's accepted PHOTOs, identically for
--     every viewer; PENDING photos and VIDEOs are excluded;
--   • a PRIVATE room is scoped to the viewer's own subject occupancy — two subjects
--     in one reassigned room each see only their own tally, never the fold.
-- Behaviour is invoked as owner (a logic proof, no RLS on the stub); the ACL +
-- INVOKER attribute are asserted separately. NEVER touches a remote DB.
\set ON_ERROR_STOP on

create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;

-- Only the columns 0041's single read touches (0031 property_media shape).
create table if not exists public.property_media (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid,
  inspection_room_id uuid,
  media_type text,
  status text,
  room_scope_snapshot text,
  subject_occupancy_id uuid
);

\echo '== applying real 0041 (accepted_photo_counts) =='
\i /work/0041.sql

do $$
declare
  ins uuid := gen_random_uuid();
  rs  uuid := gen_random_uuid();  -- a SHARED room
  rp  uuid := gen_random_uuid();  -- a PRIVATE room, reassigned mid-window
  oa  uuid := gen_random_uuid();  -- occupant A (viewer)
  ob  uuid := gen_random_uuid();  -- occupant B (viewer)
  a_rs int; a_rp int; b_rs int; b_rp int;
begin
  insert into public.property_media
    (inspection_id, inspection_room_id, media_type, status, room_scope_snapshot, subject_occupancy_id)
  values
    -- SHARED room: 2 accepted photos by A + 1 by B = household total 3 for anyone.
    (ins, rs, 'PHOTO', 'READY',   'SHARED',  oa),
    (ins, rs, 'PHOTO', 'READY',   'SHARED',  oa),
    (ins, rs, 'PHOTO', 'READY',   'SHARED',  ob),
    -- Excluded noise in the SHARED room: a not-yet-READY photo, and a video.
    (ins, rs, 'PHOTO', 'PENDING', 'SHARED',  oa),
    (ins, rs, 'VIDEO', 'READY',   'SHARED',  oa),
    -- PRIVATE room, two subjects (a reassignment): A has 2, B has 1.
    (ins, rp, 'PHOTO', 'READY',   'PRIVATE', oa),
    (ins, rp, 'PHOTO', 'READY',   'PRIVATE', oa),
    (ins, rp, 'PHOTO', 'READY',   'PRIVATE', ob);

  select accepted_photo_count into a_rs from public.accepted_photo_counts(ins, oa) where inspection_room_id = rs;
  select accepted_photo_count into a_rp from public.accepted_photo_counts(ins, oa) where inspection_room_id = rp;
  select accepted_photo_count into b_rs from public.accepted_photo_counts(ins, ob) where inspection_room_id = rs;
  select accepted_photo_count into b_rp from public.accepted_photo_counts(ins, ob) where inspection_room_id = rp;

  if a_rs <> 3 then raise exception 'SHARED household for A expected 3, got % (PENDING/VIDEO leaked in?)', a_rs; end if;
  if b_rs <> 3 then raise exception 'SHARED household for B expected 3, got %', b_rs; end if;
  if a_rp <> 2 then raise exception 'PRIVATE subject-scope for A expected 2, got %', a_rp; end if;
  if b_rp <> 1 then raise exception 'PRIVATE subject-scope for B expected 1, got % (other subject folded in?)', b_rp; end if;

  raise notice 'SLICE1-0041 counts: SHARED household=3 (PENDING+VIDEO excluded); PRIVATE subject-scoped A=2 / B=1 — OK';
end $$;

-- ── ACL + INVOKER: service_role only, never elevated ──────────────────────────
do $$
declare v_acl text; v_secdef boolean;
begin
  select array_to_string(proacl, ','), prosecdef into v_acl, v_secdef
  from pg_proc where proname = 'accepted_photo_counts';
  if v_secdef then raise exception 'accepted_photo_counts must be SECURITY INVOKER, not DEFINER'; end if;
  if v_acl is null then raise exception 'proacl is null — PUBLIC can execute accepted_photo_counts'; end if;
  if position('anon=' in v_acl) > 0 or position('authenticated=' in v_acl) > 0 then
    raise exception 'accepted_photo_counts is callable by anon/authenticated: %', v_acl;
  end if;
  raise notice 'SLICE1-0041 ACL: INVOKER, service_role-only — OK';
end $$;

\echo 'SLICE1-0041 PASS'

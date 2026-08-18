-- Disposable runtime proof for 0039 `add_property_rooms_idempotent`.
--
-- The existing verify-0040 harness APPLIES 0039 (to prove the chain composes) but
-- never CALLS the RPC — plpgsql resolves its table refs at call time, so the room
-- write/idempotency path goes unexercised. This harness stubs only what the RPC
-- touches at call time, applies the REAL 0039, and drives the function: a first
-- call CREATES the rooms and claims the PRIVATE one; a replay under the same key
-- returns the frozen result WITHOUT re-inserting; the same key with a different
-- request hash is a KEY_CONFLICT, never a silent overwrite. NEVER touches a remote
-- DB — the orchestrator runs it in a throwaway container.
\set ON_ERROR_STOP on

create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid());

-- The minimal property foundation the RPC resolves at call time (0027 shapes).
create table if not exists public.properties (id uuid primary key default gen_random_uuid());
create table if not exists public.property_occupancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid, user_id uuid, status text, starts_on date
);
create table if not exists public.property_rooms (
  id uuid primary key default gen_random_uuid(),
  property_id uuid, room_type text, display_name text, scope text, sequence int
);
create table if not exists public.room_occupancy_assignments (
  id uuid primary key default gen_random_uuid(),
  property_id uuid, room_id uuid, property_occupancy_id uuid, starts_on date
);

\echo '== applying real 0039 (property rooms idempotency) =='
\i /work/0039.sql

-- ── Behavioural proof (invoked as owner; ACL asserted separately) ─────────────
do $$
declare
  v_prop uuid; v_user uuid; v_occ uuid;
  v_rooms jsonb := '[
    {"room_type":"bedroom","display_name":"Bedroom","scope":"PRIVATE","sequence":0},
    {"room_type":"kitchen","display_name":"Kitchen","scope":"SHARED","sequence":1}
  ]'::jsonb;
  r1 jsonb; r2 jsonb; r3 jsonb;
  n_rooms int; n_assign int;
begin
  insert into auth.users default values returning id into v_user;
  insert into public.properties default values returning id into v_prop;
  insert into public.property_occupancies(property_id, user_id, status, starts_on)
    values (v_prop, v_user, 'ACTIVE', current_date - 10) returning id into v_occ;

  -- 1. First call → CREATED: 2 rooms persisted, 1 PRIVATE room claimed for self.
  r1 := public.add_property_rooms_idempotent(v_prop, v_user, 'POST /rooms', 'idem-key-1', repeat('a', 64), v_rooms, true);
  if r1->>'outcome' <> 'CREATED' then raise exception 'expected CREATED, got %', r1->>'outcome'; end if;
  if (r1->'data'->>'created')::int <> 2 then raise exception 'expected created=2, got %', r1->'data'->>'created'; end if;
  if (r1->'data'->>'assigned')::int <> 1 then raise exception 'expected assigned=1 (the PRIVATE room), got %', r1->'data'->>'assigned'; end if;

  select count(*) into n_rooms from public.property_rooms where property_id = v_prop;
  if n_rooms <> 2 then raise exception 'expected 2 rooms persisted, got %', n_rooms; end if;
  select count(*) into n_assign from public.room_occupancy_assignments where property_id = v_prop;
  if n_assign <> 1 then raise exception 'expected exactly 1 private-room assignment, got %', n_assign; end if;

  -- 2. Same key + same hash → REPLAYED: byte-identical frozen result, NO new rooms.
  r2 := public.add_property_rooms_idempotent(v_prop, v_user, 'POST /rooms', 'idem-key-1', repeat('a', 64), v_rooms, true);
  if r2->>'outcome' <> 'REPLAYED' then raise exception 'expected REPLAYED, got %', r2->>'outcome'; end if;
  if r2->'data' is distinct from r1->'data' then raise exception 'replay result differs from the frozen original'; end if;
  select count(*) into n_rooms from public.property_rooms where property_id = v_prop;
  if n_rooms <> 2 then raise exception 'a replay double-inserted rooms (now %)', n_rooms; end if;

  -- 3. Same key + DIFFERENT hash → KEY_CONFLICT: a reused key with a changed body
  --    is refused, never a silent overwrite.
  r3 := public.add_property_rooms_idempotent(v_prop, v_user, 'POST /rooms', 'idem-key-1', repeat('b', 64), v_rooms, true);
  if r3->>'outcome' <> 'KEY_CONFLICT' then raise exception 'expected KEY_CONFLICT, got %', r3->>'outcome'; end if;

  raise notice 'SLICE1-0039 rooms: CREATED -> REPLAYED(no double-insert) -> KEY_CONFLICT; 1 PRIVATE assigned — OK';
end $$;

-- ── ACL: service_role only (never anon/authenticated/PUBLIC) ──────────────────
do $$
declare v_acl text;
begin
  select array_to_string(proacl, ',') into v_acl from pg_proc where proname = 'add_property_rooms_idempotent';
  if v_acl is null then raise exception 'proacl is null — PUBLIC can execute add_property_rooms_idempotent'; end if;
  if position('anon=' in v_acl) > 0 or position('authenticated=' in v_acl) > 0 then
    raise exception 'add_property_rooms_idempotent is callable by anon/authenticated: %', v_acl;
  end if;
  if position('service_role=X' in v_acl) = 0 then raise exception 'service_role lacks EXECUTE: %', v_acl; end if;
  raise notice 'SLICE1-0039 ACL: service_role-only EXECUTE — OK';
end $$;

\echo 'SLICE1-0039 PASS'

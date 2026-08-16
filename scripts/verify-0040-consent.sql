-- Ephemeral local verification for 0040 (consent idempotency). Runs against a
-- throwaway Postgres — NEVER live. Proves the SQL FUNCTIONS execute and behave,
-- which pure unit tests cannot. Prereqs (roles, auth schema) that a real Supabase
-- provides are stubbed here; then the real 0038 → 0039 → 0040 files are applied
-- verbatim (see scripts/verify-0040.sh). Concurrency is a SEPARATE harness
-- (verify-0040-concurrent.sh) with real parallel connections.
--
-- ── PRIVILEGES: NO BLANKET GRANT, NO BYPASSRLS (item 5) ────────────────────
-- Earlier this harness gave service_role bypassrls + CRUD on every public table
-- so its own assertions could read state. That FABRICATED privileges the
-- migrations do not declare and made every negative ACL test vacuous. Instead:
-- functions are INVOKED as service_role (the real caller), and state is INSPECTED
-- as the DATABASE OWNER (postgres) — which bypasses RLS as the table owner, no
-- grant needed. The only privileges in play are the ones 0040 itself declares.
\set ON_ERROR_STOP on

-- ── Prereqs a bare Postgres lacks ──────────────────────────────────────────
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;          -- NO bypassrls: production-faithful is the GRANT, not the attribute
create role probe_public nologin;          -- a role with NO grants, to prove PUBLIC has none
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
-- Supabase provides these; stub so 0038's RLS policy (auth.uid()) can be created.
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;

\echo '== applying 0038 (user_consents) =='
\i /work/0038.sql

-- ── MIGRATION CHAIN: 0038 → 0039 → 0040 (item 4) ───────────────────────────
-- The full historic chain 0000→0040 CANNOT run on a bare Postgres: 0000 depends
-- on Supabase-provisioned surface (storage.buckets/objects + 11 storage policies,
-- storage.foldername, a trigger on auth.users, extensions-schema pgcrypto). That
-- needs the real supabase/postgres image — reported, not faked. What IS proven
-- here is that 0040 composes on top of 0039, not only 0038. 0039 hard-depends on
-- public.properties(id) (an FK target); its function body also names
-- property_occupancies/property_rooms, but plpgsql resolves those at call time,
-- so a minimal FK-target stub is enough for the DDL to apply. These are STUBS,
-- not migration 0027.
create table if not exists public.properties (id uuid primary key);
create table if not exists public.property_occupancies (id uuid primary key, property_id uuid, user_id uuid);
-- account_setup_state (0040) reads public.profiles(full_name); 0000 creates it,
-- so a minimal stub stands in for the readiness name check.
create table if not exists public.profiles (id uuid primary key, full_name text);

\echo '== applying 0039 (property rooms idempotency) — chain link =='
\i /work/0039.sql

-- ── PRE-0040 ROWS, TO PROVE THE ORDERED BACKFILL (item 1) ──────────────────
-- 0040 adds event_sequence to a table 0038 already created. A bare
-- `... generated always as identity` would backfill EXISTING rows in physical
-- scan order, which can disagree with decided_at — flipping which consent is
-- "current". Seed one user with rows whose PHYSICAL order is the OPPOSITE of
-- their decided_at order, so a physical-order backfill would pick the wrong
-- current consent and the decided_at-ordered backfill picks the right one.
insert into auth.users (id, email) values
  ('33333333-3333-3333-3333-333333333333', 'carol@example.com');
-- Inserted FIRST (physically first) but decided LATER — this is the true current.
insert into public.user_consents (user_id, consent_type, document_version, decision, source, decided_at)
values ('33333333-3333-3333-3333-333333333333', 'PRODUCT_UPDATES', null, 'WITHDRAWN', 'ACCOUNT_SETTINGS', '2026-03-01T00:00:00Z');
-- Inserted SECOND (physically second) but decided EARLIER — the superseded one.
insert into public.user_consents (user_id, consent_type, document_version, decision, source, decided_at)
values ('33333333-3333-3333-3333-333333333333', 'PRODUCT_UPDATES', null, 'GRANTED', 'ACCOUNT_CREATION', '2026-01-01T00:00:00Z');

\echo '== applying 0040 (consent idempotency) — the migration under test =='
\i /work/0040.sql

-- The backfill must have numbered the LATER-decided row higher, and
-- current_consents (event_sequence desc) must report it as current.
do $$
declare
  v_earlier bigint;
  v_later bigint;
  v_current jsonb;
begin
  select event_sequence into v_earlier from public.user_consents
   where user_id = '33333333-3333-3333-3333-333333333333' and decided_at = '2026-01-01T00:00:00Z';
  select event_sequence into v_later from public.user_consents
   where user_id = '33333333-3333-3333-3333-333333333333' and decided_at = '2026-03-01T00:00:00Z';
  assert v_later > v_earlier,
    'backfill must number the later-decided row higher (got later=' || v_later || ' earlier=' || v_earlier || ')';

  v_current := public.current_consents('33333333-3333-3333-3333-333333333333');
  assert v_current->0->>'decision' = 'WITHDRAWN',
    'current_consents must report the LATER-decided row (WITHDRAWN), got ' || coalesce(v_current->0->>'decision','<none>');
  raise notice 'BACKFILL OK: decided_at order preserved; current_consents returns the last-decided row';
end $$;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'ada@example.com');

-- ═══════════════════════════════════════════════════════════════════════════
-- PRIVILEGE MATRIX (item 5) — inspected as OWNER, no privileges broadened.
-- These assert exactly what THIS migration set declares. A real Supabase adds
-- platform-level default grants to anon/authenticated/service_role on top; this
-- harness starts from a bare Postgres precisely so those cannot mask a missing
-- or over-broad grant in our own migrations.
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  fns text[] := array[
    'public.record_consents_idempotent(uuid,text,text,text,jsonb)',
    'public.current_consents(uuid)',
    'public.account_setup_state(uuid,text,text)'
  ];
  fn text;
begin
  -- All three functions: service_role EXECUTE; every client role denied.
  foreach fn in array fns loop
    assert has_function_privilege('service_role', fn, 'EXECUTE'), 'service_role must EXECUTE ' || fn;
    assert not has_function_privilege('anon', fn, 'EXECUTE'), 'anon must NOT execute ' || fn;
    assert not has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated must NOT execute ' || fn;
    assert not has_function_privilege('probe_public', fn, 'EXECUTE'), 'PUBLIC must NOT execute ' || fn;
  end loop;
  raise notice 'ACL functions OK: service_role executes all 3; anon/authenticated/PUBLIC denied';

  -- user_consents: the read path needs service_role SELECT and NOTHING MORE.
  -- No INSERT/UPDATE/DELETE — writes enter ONLY through the definer function.
  assert has_table_privilege('service_role', 'public.user_consents', 'SELECT'),
    'service_role must SELECT user_consents (the read path)';
  assert not has_table_privilege('service_role', 'public.user_consents', 'INSERT'),
    'service_role must NOT have direct INSERT on user_consents';
  assert not has_table_privilege('service_role', 'public.user_consents', 'UPDATE'),
    'service_role must NOT have direct UPDATE on user_consents';
  assert not has_table_privilege('service_role', 'public.user_consents', 'DELETE'),
    'service_role must NOT have direct DELETE on user_consents';
  raise notice 'ACL user_consents OK: service_role SELECT only; no direct writes';

  -- The ledger is granted to NO role — reached ONLY through the definer functions.
  foreach fn in array array['service_role','anon','authenticated','probe_public'] loop
    assert not has_table_privilege(fn, 'public.account_idempotency_records', 'SELECT'),
      fn || ' must NOT read the idempotency ledger';
    assert not has_table_privilege(fn, 'public.account_idempotency_records', 'INSERT'),
      fn || ' must NOT write the idempotency ledger';
  end loop;
  raise notice 'ACL ledger OK: no role (incl. service_role) can touch account_idempotency_records directly';
end $$;

-- ── The request-hash constraint is exactly 64 lowercase hex ────────────────
do $$
begin
  begin
    insert into public.account_idempotency_records (user_id, operation, idempotency_key, request_hash)
    values ('11111111-1111-1111-1111-111111111111', 'x', 'keykeykey', 'NOT_HEX');
    raise exception 'a non-64-hex hash must be rejected by the constraint';
  exception when check_violation then
    raise notice 'hash constraint OK: rejects non-64-hex';
  end;
  delete from public.account_idempotency_records where operation = 'x';
end $$;

-- Current versions (mirror the code constants for the test).
\set terms '2026-08-16'
\set privacy '2026-08-16'

-- ═══════════════════════════════════════════════════════════════════════════
-- SCENARIOS — functions INVOKED as service_role; state INSPECTED as owner.
-- ═══════════════════════════════════════════════════════════════════════════

-- d/b: first valid ACCOUNT_CREATION batch succeeds (invoked as service_role).
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-create-01',
    repeat('a',64),
    jsonb_build_array(
      jsonb_build_object('type','TERMS_OF_USE','decision','GRANTED','document_version','2026-08-16'),
      jsonb_build_object('type','PRIVACY_NOTICE','decision','GRANTED','document_version','2026-08-16'),
      jsonb_build_object('type','PRODUCT_UPDATES','decision','WITHDRAWN','document_version', null)
    ));
  assert r->>'outcome' = 'CREATED', 'first batch must be CREATED, got ' || (r->>'outcome');
end $$;
reset role;
do $$  -- state verified as OWNER
begin
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3, 'three consent rows expected';
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111'
            and consent_type in ('TERMS_OF_USE','PRIVACY_NOTICE') and document_version is null) = 0,
         'required consents must have non-null versions';
  assert (select bool_and(source = 'ACCOUNT_CREATION') from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111'), 'provenance must be ACCOUNT_CREATION';
  raise notice 'CREATE OK: 3 rows, versions non-null, source ACCOUNT_CREATION';
end $$;

-- f: same key + same body replays, creates nothing.
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-create-01',
    repeat('a',64),
    jsonb_build_array(
      jsonb_build_object('type','TERMS_OF_USE','decision','GRANTED','document_version','2026-08-16'),
      jsonb_build_object('type','PRIVACY_NOTICE','decision','GRANTED','document_version','2026-08-16'),
      jsonb_build_object('type','PRODUCT_UPDATES','decision','WITHDRAWN','document_version', null)
    ));
  assert r->>'outcome' = 'REPLAYED', 'same key+body must REPLAY, got ' || (r->>'outcome');
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3, 'replay must create nothing';
  raise notice 'REPLAY OK: no new rows';
end $$;

-- g: same key + changed decision -> KEY_CONFLICT.
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-create-01',
    repeat('b',64),
    jsonb_build_array(jsonb_build_object('type','PRODUCT_UPDATES','decision','GRANTED','document_version', null)));
  assert r->>'outcome' = 'KEY_CONFLICT', 'same key + different body must conflict, got ' || (r->>'outcome');
  raise notice 'KEY_CONFLICT OK (changed decision)';
end $$;
reset role;

-- i: a DIFFERENT key with the SAME state creates no duplicate events.
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-nochange-02',
    repeat('c',64),
    jsonb_build_array(
      jsonb_build_object('type','TERMS_OF_USE','decision','GRANTED','document_version','2026-08-16'),
      jsonb_build_object('type','PRIVACY_NOTICE','decision','GRANTED','document_version','2026-08-16')
    ));
  assert r->>'outcome' = 'CREATED', 'a fresh key is accepted';
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3,
         'unchanged state must add NO rows even with a new key';
  raise notice 'NO-FLOOD OK: fresh key + unchanged state added 0 rows';
end $$;

-- a real change (product updates now granted) IS recorded.
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-change-03',
    repeat('d',64),
    jsonb_build_array(jsonb_build_object('type','PRODUCT_UPDATES','decision','GRANTED','document_version', null)));
  assert r->>'outcome' = 'CREATED', 'a fresh key is accepted';
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 4,
         'a real change must add exactly one row';
  raise notice 'REAL-CHANGE OK: one new row';
end $$;

-- j: partial ACCOUNT_CREATION rejected — a fresh user granting only Terms.
insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222222', 'bob@example.com');
set role service_role;
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '22222222-2222-2222-2222-222222222222', 'record_consents', 'key-partial-01',
    repeat('e',64),
    jsonb_build_array(jsonb_build_object('type','TERMS_OF_USE','decision','GRANTED','document_version','2026-08-16')));
  assert r->>'outcome' = 'CREATION_INCOMPLETE', 'partial creation must be rejected, got ' || (r->>'outcome');
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.user_consents
          where user_id='22222222-2222-2222-2222-222222222222') = 0,
         'a rejected partial creation must write nothing';
  assert (select count(*) from public.account_idempotency_records
          where user_id='22222222-2222-2222-2222-222222222222') = 0,
         'a rejected partial creation must claim no idempotency key';
  raise notice 'PARTIAL-CREATION OK: rejected, no rows, no key claimed';
end $$;

-- account_setup_state: the readiness RPC the guard calls (invoked as service_role).
set role service_role;
do $$
declare s jsonb;
begin
  -- User 111... has both required consents GRANTED at the current version but no
  -- profiles row, so name is required and setup is not ready.
  s := public.account_setup_state('11111111-1111-1111-1111-111111111111', '2026-08-16', '2026-08-16');
  assert (s->>'consentRequired') = 'false', 'required consents are current: consentRequired=false expected';
  assert (s->>'profileNameRequired') = 'true', 'no profiles row: profileNameRequired=true expected';
  assert (s->>'setupReady') = 'false', 'no name means not ready';
  raise notice 'SETUP-STATE OK: consent satisfied, name required, not ready';
end $$;
reset role;

\echo '== ALL 0040 SINGLE-SESSION SCENARIOS PASSED =='

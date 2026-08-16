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

-- ── SIMULATE A LEGACY SUPABASE PROJECT (item 1) ────────────────────────────
-- Older Supabase projects set ALTER DEFAULT PRIVILEGES so that every NEW public
-- table and sequence is born with CRUD/USAGE already granted to anon,
-- authenticated and service_role. A bare Postgres does not — so testing only a
-- bare database would let a missing REVOKE pass unnoticed. Set those defaults
-- HERE, before the migrations create their objects, so 0038/0040's tables and
-- the identity sequence inherit the legacy grants and 0040 must actively strip
-- them. (These apply to objects the current role — postgres — creates next.)
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

\echo '== applying 0038 (user_consents) =='
\i /work/0038.sql

-- Prove the legacy simulation is REAL: user_consents was born with the inherited
-- grants. If this fails, the "0040 removed them" proof below would be vacuous.
do $$
begin
  assert has_table_privilege('authenticated', 'public.user_consents', 'INSERT'),
    'legacy sim must grant authenticated INSERT on a new table (else the revoke proof is vacuous)';
  assert has_table_privilege('service_role', 'public.user_consents', 'SELECT'),
    'legacy sim must grant service_role SELECT on a new table';
  assert has_table_privilege('anon', 'public.user_consents', 'UPDATE'),
    'legacy sim must grant anon UPDATE on a new table';
  raise notice 'LEGACY-SIM OK: new tables born with anon/authenticated/service_role CRUD (as old Supabase)';
end $$;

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

-- ── INDEX ACTUALLY REPLACED (item 2) ───────────────────────────────────────
-- 0038 created user_consents_latest_idx on (…, decided_at desc). 0040 must have
-- DROPPED and recreated it on event_sequence — a `create index if not exists`
-- with the same name would have silently kept the decided_at index.
do $$
declare v_def text;
begin
  select pg_get_indexdef(c.oid) into v_def
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'user_consents_latest_idx';
  assert v_def is not null, 'user_consents_latest_idx must exist';
  assert position('event_sequence' in v_def) > 0,
    'the latest-per-type index must be on event_sequence; got: ' || v_def;
  assert position('decided_at' in v_def) = 0,
    'the latest-per-type index must NOT reference decided_at any more; got: ' || v_def;
  raise notice 'INDEX OK: user_consents_latest_idx is on event_sequence, not decided_at';
end $$;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'ada@example.com');

-- ═══════════════════════════════════════════════════════════════════════════
-- PRIVILEGE MATRIX (item 1) — inspected as OWNER. The legacy default grants are
-- live (asserted above), so every negative below proves 0040 actively REVOKED a
-- privilege that was really there, not merely one that was never added.
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  fns text[] := array[
    'public.record_consents_idempotent(uuid,text,text,text,jsonb)',
    'public.current_consents(uuid)',
    'public.account_setup_state(uuid,text,text)'
  ];
  tbls text[] := array['public.user_consents', 'public.account_idempotency_records'];
  roles text[] := array['anon', 'authenticated', 'service_role', 'probe_public'];
  privs text[] := array['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
  fn text; tbl text; rname text; priv text;
  seq text := pg_get_serial_sequence('public.user_consents', 'event_sequence');
begin
  -- Functions: service_role EXECUTE; every client role + PUBLIC denied.
  foreach fn in array fns loop
    assert has_function_privilege('service_role', fn, 'EXECUTE'), 'service_role must EXECUTE ' || fn;
    assert not has_function_privilege('anon', fn, 'EXECUTE'), 'anon must NOT execute ' || fn;
    assert not has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated must NOT execute ' || fn;
    assert not has_function_privilege('probe_public', fn, 'EXECUTE'), 'PUBLIC must NOT execute ' || fn;
  end loop;
  raise notice 'ACL functions OK: service_role executes all 3; anon/authenticated/PUBLIC denied';

  -- BOTH tables: NO client role (incl. service_role) has ANY direct privilege.
  -- The app reaches consent state exclusively through the three functions.
  foreach tbl in array tbls loop
    foreach rname in array roles loop
      foreach priv in array privs loop
        assert not has_table_privilege(rname, tbl, priv),
          rname || ' must have NO direct ' || priv || ' on ' || tbl || ' (0040 revokes it)';
      end loop;
    end loop;
  end loop;
  raise notice 'ACL tables OK: no role has any direct access to user_consents or the ledger';

  -- The identity sequence: no role may USAGE/SELECT/UPDATE it either.
  assert seq is not null, 'event_sequence must be backed by an identity sequence';
  foreach rname in array roles loop
    assert not has_sequence_privilege(rname, seq, 'USAGE'),
      rname || ' must have NO USAGE on the event_sequence identity sequence';
    assert not has_sequence_privilege(rname, seq, 'SELECT'),
      rname || ' must have NO SELECT on the event_sequence identity sequence';
    assert not has_sequence_privilege(rname, seq, 'UPDATE'),
      rname || ' must have NO UPDATE on the event_sequence identity sequence';
  end loop;
  raise notice 'ACL sequence OK: no role can touch the event_sequence identity sequence';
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

-- ═══════════════════════════════════════════════════════════════════════════
-- READINESS (item 5) — account_setup_state across all four states, seeded as
-- owner and READ as service_role (the guard's caller). Versions passed are the
-- current ones ('2026-08-16'); R4 holds a SUPERSEDED Terms version.
-- ═══════════════════════════════════════════════════════════════════════════
insert into auth.users (id, email) values
  ('61111111-1111-1111-1111-111111111111', 'r1@example.com'),   -- name + both current  -> ready
  ('62222222-2222-2222-2222-222222222222', 'r2@example.com'),   -- both current, NO name -> not ready
  ('63333333-3333-3333-3333-333333333333', 'r3@example.com'),   -- name, missing PRIVACY -> not ready
  ('64444444-4444-4444-4444-444444444444', 'r4@example.com');   -- name, SUPERSEDED Terms -> not ready
insert into public.profiles (id, full_name) values
  ('61111111-1111-1111-1111-111111111111', 'Ada Lovelace'),
  ('63333333-3333-3333-3333-333333333333', 'Grace Hopper'),
  ('64444444-4444-4444-4444-444444444444', 'Edith Clarke');
-- (R2 deliberately has NO profiles row -> name required.)
insert into public.user_consents (user_id, consent_type, document_version, decision, source) values
  ('61111111-1111-1111-1111-111111111111', 'TERMS_OF_USE',   '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION'),
  ('61111111-1111-1111-1111-111111111111', 'PRIVACY_NOTICE', '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION'),
  ('62222222-2222-2222-2222-222222222222', 'TERMS_OF_USE',   '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION'),
  ('62222222-2222-2222-2222-222222222222', 'PRIVACY_NOTICE', '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION'),
  ('63333333-3333-3333-3333-333333333333', 'TERMS_OF_USE',   '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION'),
  ('64444444-4444-4444-4444-444444444444', 'TERMS_OF_USE',   '2020-01-01', 'GRANTED', 'ACCOUNT_CREATION'),
  ('64444444-4444-4444-4444-444444444444', 'PRIVACY_NOTICE', '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION');

set role service_role;
do $$
declare s jsonb;
begin
  -- 1. Valid name + both current required consents -> ready.
  s := public.account_setup_state('61111111-1111-1111-1111-111111111111', '2026-08-16', '2026-08-16');
  assert (s->>'setupReady') = 'true' and (s->>'profileNameRequired') = 'false'
     and (s->>'consentRequired') = 'false', 'R1 must be setupReady=true, got ' || s::text;

  -- 2. Missing name -> not ready (consent satisfied).
  s := public.account_setup_state('62222222-2222-2222-2222-222222222222', '2026-08-16', '2026-08-16');
  assert (s->>'profileNameRequired') = 'true' and (s->>'setupReady') = 'false', 'R2 (no name) must be not ready, got ' || s::text;

  -- 3. Missing a required consent (no PRIVACY_NOTICE) -> not ready.
  s := public.account_setup_state('63333333-3333-3333-3333-333333333333', '2026-08-16', '2026-08-16');
  assert (s->>'consentRequired') = 'true' and (s->>'setupReady') = 'false', 'R3 (missing consent) must be not ready, got ' || s::text;

  -- 4. Superseded Terms version -> not ready (a stale grant is not current consent).
  s := public.account_setup_state('64444444-4444-4444-4444-444444444444', '2026-08-16', '2026-08-16');
  assert (s->>'consentRequired') = 'true' and (s->>'setupReady') = 'false', 'R4 (superseded Terms) must be not ready, got ' || s::text;

  raise notice 'READINESS OK: ready / no-name / missing-consent / superseded all correct';
end $$;
reset role;

-- The readiness RPC is executable ONLY by service_role (asserted in the matrix
-- above); confirm the negative once more, directly.
do $$
begin
  assert not has_function_privilege('anon', 'public.account_setup_state(uuid,text,text)', 'EXECUTE'),
    'account_setup_state must not be executable by anon';
  assert not has_function_privilege('authenticated', 'public.account_setup_state(uuid,text,text)', 'EXECUTE'),
    'account_setup_state must not be executable by authenticated';
  raise notice 'READINESS ACL OK: account_setup_state executable only by service_role';
end $$;

\echo '== ALL 0040 SINGLE-SESSION SCENARIOS PASSED =='

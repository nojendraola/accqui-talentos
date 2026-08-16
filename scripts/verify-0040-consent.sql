-- Ephemeral local verification for 0040 (consent idempotency). Runs against a
-- throwaway Postgres — NEVER live. Proves the SQL FUNCTION itself executes and
-- behaves, which pure unit tests cannot. Prereqs (roles, auth schema) that a
-- real Supabase provides are stubbed here; then the real 0038 + 0040 files are
-- applied verbatim (see scripts/verify-0040.sh).
\set ON_ERROR_STOP on

-- ── Prereqs a bare Postgres lacks ──────────────────────────────────────────
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role probe_public nologin;   -- a role with NO grants, to prove PUBLIC has none
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
-- Supabase provides these; stub so 0038's RLS policy (auth.uid()) can be created.
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;

\echo '== applying 0038 (user_consents) =='
\i /work/0038.sql
\echo '== applying 0040 (consent idempotency) =='
\i /work/0040.sql

-- Mirror the real Supabase service_role (BYPASSRLS + table grants) so the test's
-- own verification reads behave as they would in production. The FUNCTION does
-- not rely on this (SECURITY DEFINER runs as owner); only the assertions do.
alter role service_role bypassrls;
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'ada@example.com');

-- Current versions (mirror the code constants for the test).
\set terms '2026-08-16'
\set privacy '2026-08-16'

-- ── ACL: service_role allowed; anon/authenticated/PUBLIC denied ────────────
do $$
declare fn text := 'public.record_consents_idempotent(uuid,text,text,text,jsonb)';
begin
  assert has_function_privilege('service_role', fn, 'EXECUTE'), 'service_role must be allowed';
  assert not has_function_privilege('anon', fn, 'EXECUTE'), 'anon must be denied';
  assert not has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated must be denied';
  assert not has_function_privilege('probe_public', fn, 'EXECUTE'), 'PUBLIC must be denied';
  raise notice 'ACL OK: service_role allowed; anon/authenticated/PUBLIC denied';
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

-- ── Scenarios (called as service_role, the real caller) ────────────────────
set role service_role;

-- d/b: first valid ACCOUNT_CREATION batch succeeds, versions non-null & coherent.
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
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3, 'three consent rows expected';
  assert (select count(*) from public.user_consents
          where consent_type in ('TERMS_OF_USE','PRIVACY_NOTICE') and document_version is null) = 0,
         'required consents must have non-null versions';
  -- provenance derived server-side
  assert (select bool_and(source = 'ACCOUNT_CREATION') from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111'), 'provenance must be ACCOUNT_CREATION';
  raise notice 'CREATE OK: 3 rows, versions non-null, source ACCOUNT_CREATION';
end $$;

-- f: same key + same body replays, creates nothing.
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
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3, 'replay must create nothing';
  raise notice 'REPLAY OK: no new rows';
end $$;

-- g: same key + changed decision -> KEY_CONFLICT.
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

-- i: a DIFFERENT key with the SAME state creates no duplicate events.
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
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 3,
         'unchanged state must add NO rows even with a new key';
  raise notice 'NO-FLOOD OK: fresh key + unchanged state added 0 rows';
end $$;

-- a real change (product updates now granted) IS recorded.
do $$
declare r jsonb;
begin
  r := public.record_consents_idempotent(
    '11111111-1111-1111-1111-111111111111', 'record_consents', 'key-change-03',
    repeat('d',64),
    jsonb_build_array(jsonb_build_object('type','PRODUCT_UPDATES','decision','GRANTED','document_version', null)));
  assert r->>'outcome' = 'CREATED', 'a fresh key is accepted';
  assert (select count(*) from public.user_consents
          where user_id='11111111-1111-1111-1111-111111111111') = 4,
         'a real change must add exactly one row';
  raise notice 'REAL-CHANGE OK: one new row';
end $$;

reset role;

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
  assert (select count(*) from public.user_consents
          where user_id='22222222-2222-2222-2222-222222222222') = 0,
         'a rejected partial creation must write nothing';
  raise notice 'PARTIAL-CREATION OK: rejected, no rows, no key claimed';
end $$;
reset role;

\echo '== ALL 0040 SCENARIOS PASSED =='

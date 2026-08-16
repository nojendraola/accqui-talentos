-- Setup for the REAL concurrent 0040 harness. Applies the schema, then the .sh
-- drives independent psql CONNECTIONS in parallel against it (see
-- verify-0040-concurrent.sh). This file only stands the schema up and seeds it;
-- it asserts nothing on its own.
--
-- Functions are invoked here as the OWNER (postgres) rather than service_role —
-- the property under test is the FUNCTION's own locking and idempotency, which is
-- identical under either caller (SECURITY DEFINER runs as owner regardless). ACL
-- is proven separately in verify-0040-consent.sql; duplicating it here would only
-- couple two concerns.
\set ON_ERROR_STOP on

-- Roles exist only because 0040's grant block names them.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;

\i /work/0038.sql
-- 0039 chain link needs an FK target; a minimal stub is enough for the DDL.
create table if not exists public.properties (id uuid primary key);
create table if not exists public.property_occupancies (id uuid primary key, property_id uuid, user_id uuid);
create table if not exists public.profiles (id uuid primary key, full_name text);
\i /work/0039.sql
\i /work/0040.sql

-- ── Coordination + observation tables (owned by postgres) ──────────────────
-- A cross-session barrier: each side announces on a gate and waits for its peer,
-- so both enter the contended section within ~20ms — a genuine interleaving, not
-- a sequential replay. Writes are autocommit, hence visible across connections.
create table public.sync (gate text primary key, at timestamptz not null default clock_timestamp());
-- Each session records the outcome it observed, for the assertion pass to read.
create table public.results (scenario text, session text, outcome text);

-- Scenario users (distinct so scenarios never interfere).
insert into auth.users (id, email) values
  ('51111111-1111-1111-1111-111111111111', 's1@example.com'),
  ('52222222-2222-2222-2222-222222222222', 's2@example.com'),
  ('53333333-3333-3333-3333-333333333333', 's3@example.com'),
  ('54444444-4444-4444-4444-444444444444', 's4@example.com');

-- S4 (ordering-inversion) already holds the required consents, so the two racing
-- PRODUCT_UPDATES writes are ACCOUNT_SETTINGS changes (no completeness gate).
-- Inserted as owner; decided far in the past so the racing writes are the recent
-- ones. INSERT is allowed (the immutability trigger guards UPDATE only).
insert into public.user_consents (user_id, consent_type, document_version, decision, source, decided_at)
values
  ('54444444-4444-4444-4444-444444444444', 'TERMS_OF_USE',   '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION', '2026-06-01T00:00:00Z'),
  ('54444444-4444-4444-4444-444444444444', 'PRIVACY_NOTICE', '2026-08-16', 'GRANTED', 'ACCOUNT_CREATION', '2026-06-01T00:00:00Z');

\echo '== concurrent setup complete =='

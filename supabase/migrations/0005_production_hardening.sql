-- 0005: Production hardening — visibility + a couple of safety belts.
--
-- WHY:
-- PostgREST doesn't expose pg_catalog (pg_tables, pg_policies, pg_indexes)
-- by default — which means external audits can't see RLS posture, policy
-- coverage, or missing indexes without dashboard access. This migration adds
-- a single read-only SECURITY DEFINER RPC `public._db_audit()` that returns
-- a structured JSON snapshot of the public schema:
--   - every public table + whether RLS is enabled
--   - every RLS policy (table, policy name, command, roles, using/check)
--   - every index (table, index name, columns)
--   - storage bucket privacy posture
--   - the auth user count
--
-- Read-only by design. Service-role only (revokes anon + authenticated to
-- prevent leaking the schema map to public). Safe to call from automation
-- (CI, dashboards, audit scripts).
--
-- Also adds two production safety belts:
--   - `applicants.email` gets a btree index if it's missing (we filter by it
--     heavily in the portal sign-in path and elsewhere)
--   - `candidate_answers (applicant_id, question_key)` gets a unique
--     constraint if missing (the wizard already upserts on this — anything
--     less than a unique index makes the upsert ambiguous)
--
-- STATUS: pending apply. Run via Supabase SQL editor:
--   1. Copy this whole file
--   2. Supabase Dashboard → SQL Editor → paste → Run
--   3. Verify with: select * from public._db_audit();

-- ────────────────────────────────────────────────────────────────────────────
-- 1. _db_audit() RPC — single source of truth for "what's the DB posture?"
-- ────────────────────────────────────────────────────────────────────────────
create or replace function public._db_audit()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  result jsonb;
begin
  with
  -- Every public table + whether RLS is enabled on it
  t as (
    select c.relname as table_name,
           c.relrowsecurity as rls_enabled,
           c.relforcerowsecurity as rls_forced,
           (select count(*) from pg_indexes i where i.schemaname='public' and i.tablename = c.relname) as index_count
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname
  ),
  -- Every RLS policy on every public table
  p as (
    select schemaname, tablename, policyname, cmd, permissive, roles::text as roles, qual, with_check
    from pg_policies
    where schemaname = 'public'
    order by tablename, policyname
  ),
  -- Every public index (excluding primary keys)
  ix as (
    select schemaname, tablename, indexname, indexdef
    from pg_indexes
    where schemaname = 'public' and indexname not like '%_pkey'
    order by tablename, indexname
  ),
  -- Storage buckets
  sb as (
    select id, public as is_public, file_size_limit, allowed_mime_types
    from storage.buckets
    order by id
  ),
  -- Auth user count
  au as (select count(*) as user_count from auth.users)

  select jsonb_build_object(
    'generated_at', now(),
    'project_database', current_database(),
    'tables', (select jsonb_agg(to_jsonb(t.*) order by table_name) from t),
    'tables_without_rls', (select jsonb_agg(table_name order by table_name) from t where rls_enabled is false),
    'policies', (select jsonb_agg(to_jsonb(p.*) order by tablename, policyname) from p),
    'policy_counts_per_table', (
      select jsonb_object_agg(tablename, cnt)
      from (select tablename, count(*) as cnt from p group by tablename) x
    ),
    'indexes', (select jsonb_agg(to_jsonb(ix.*) order by tablename, indexname) from ix),
    'storage_buckets', (select jsonb_agg(to_jsonb(sb.*) order by id) from sb),
    'auth_user_count', (select user_count from au),
    'summary', jsonb_build_object(
      'table_count', (select count(*) from t),
      'tables_with_rls', (select count(*) from t where rls_enabled is true),
      'tables_without_rls', (select count(*) from t where rls_enabled is false),
      'policy_count', (select count(*) from p),
      'index_count', (select count(*) from ix),
      'storage_buckets', (select count(*) from sb),
      'private_buckets', (select count(*) from sb where is_public is false)
    )
  ) into result;
  return result;
end;
$$;

-- Service-role only — never expose the schema map to anon or authenticated.
revoke all on function public._db_audit() from public;
revoke execute on function public._db_audit() from anon, authenticated;
-- (service_role keeps execute by virtue of being SECURITY DEFINER caller-agnostic.)

-- ────────────────────────────────────────────────────────────────────────────
-- 2. Production-grade indexes (idempotent — only created if missing)
-- ────────────────────────────────────────────────────────────────────────────
-- applicants.email is the lookup key for portal sign-in (we resolve applicant
-- by user_id OR email — without an index this gets slow once we have >10k rows).
create index if not exists applicants_email_idx
  on public.applicants ((lower(email)));

-- Frequently-queried filter: only-submitted apps for admin pipeline.
create index if not exists applicants_status_submitted_idx
  on public.applicants (status, submitted_at desc)
  where draft = false;

-- candidate_answers is upserted on (applicant_id, question_key).
-- A unique index here both enforces the contract and makes the upsert fast.
do $$
begin
  if not exists (
    select 1 from pg_indexes
    where schemaname='public' and indexname='candidate_answers_applicant_question_uq'
  ) then
    create unique index candidate_answers_applicant_question_uq
      on public.candidate_answers (applicant_id, question_key);
  end if;
exception when others then
  -- If there's existing duplicate data, the unique index creation fails.
  -- Don't break the migration — just leave a notice for the operator.
  raise notice 'Could not create unique index on candidate_answers (duplicates may exist): %', SQLERRM;
end $$;

-- audit_logs is append-only and queried by entity_id + actor_id frequently.
create index if not exists audit_logs_entity_idx
  on public.audit_logs (entity_type, entity_id, created_at desc);

create index if not exists audit_logs_actor_idx
  on public.audit_logs (actor_id, created_at desc)
  where actor_id is not null;

-- candidate_feedback_reports is filtered by applicant + status in the portal.
create index if not exists candidate_feedback_reports_applicant_status_idx
  on public.candidate_feedback_reports (applicant_id, feedback_status);

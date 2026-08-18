-- scripts/db-verify/00-foundation.sql
-- Minimal foundation for the DISPOSABLE local Documents verification. Recreates the
-- Supabase-compatible prerequisites (roles, auth, storage) + the small slice of the
-- property foundation the Documents migrations reference, so 0042→0043→0044 apply and
-- run against a clean throwaway Postgres. This is NOT the app's full 0000-baseline
-- (which does not apply cleanly to a fresh Supabase-CLI DB — a pre-existing ordering
-- issue in 0000, unrelated to Documents). It faithfully recreates every object the
-- Documents predicates depend on. NEVER run against a real project.

create extension if not exists pgcrypto;

-- ── Roles (Supabase's three) ──
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase grants tables to these roles by default; replicate so a new table is
-- reachable (RLS then governs). Set BEFORE the Documents migrations create their table.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- ── auth schema (auth.uid reads the request.jwt.claims GUC the verify scripts set) ──
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid language sql stable as $function$
  select case
    when coalesce(current_setting('request.jwt.claims', true), '') = '' then null::uuid
    else (current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid
  end;
$function$;
grant execute on function auth.uid() to public;

-- ── storage schema (0042 inserts buckets; the objects table exists, RLS on) ──
create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role;
create table if not exists storage.buckets (
  id text primary key, name text, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text, metadata jsonb
);
alter table storage.objects enable row level security;

-- ── Property foundation (the slice 0042/0043/0044 reference) ──
create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),
  normalized_address text, address_line1 text, postcode text,
  jurisdiction text, created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.tenancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  status text not null default 'DRAFT',
  starts_on date, ends_on date,
  created_at timestamptz not null default now(),
  constraint tenancies_date_order check (ends_on is null or starts_on is null or ends_on >= starts_on),
  constraint tenancies_id_property_uq unique (id, property_id)
);

create table if not exists public.property_occupancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  tenancy_id uuid,
  status text not null default 'PENDING',
  can_manage boolean not null default false,
  starts_on date not null,
  ends_on date,
  occupancy_source text not null default 'SELF_CREATED',
  created_at timestamptz not null default now(),
  constraint occupancy_date_order check (ends_on is null or ends_on >= starts_on),
  constraint occupancies_id_property_uq unique (id, property_id),
  constraint occupancies_tenancy_same_property
    foreign key (tenancy_id, property_id) references public.tenancies (id, property_id) match simple
);
alter table public.property_occupancies enable row level security;
-- Authenticated may read their own occupancies (the app's real policy; the DEFINER
-- predicate does not depend on it, but keeping it realistic).
drop policy if exists occ_self_read on public.property_occupancies;
create policy occ_self_read on public.property_occupancies for select to authenticated
  using (user_id = auth.uid());
-- Production's 0027 occupancy indexes — so the EXPLAIN plan is representative, not
-- an artifact of a bare table.
create index if not exists property_occupancies_property_idx on public.property_occupancies (property_id);
create index if not exists property_occupancies_user_idx on public.property_occupancies (user_id);
create index if not exists property_occupancies_tenancy_idx on public.property_occupancies (tenancy_id) where tenancy_id is not null;
create unique index if not exists property_occupancies_one_live on public.property_occupancies (property_id, user_id) where ends_on is null and status in ('PENDING','ACTIVE');

-- occupancy_period() — VERBATIM from 0027.
create or replace function public.occupancy_period(p_starts_on date, p_ends_on date)
returns tstzrange language sql stable set search_path to '' as $function$
  select tstzrange(
    (p_starts_on::timestamp) at time zone 'Europe/London',
    case when p_ends_on is null then null else ((p_ends_on + 1)::timestamp) at time zone 'Europe/London' end,
    '[)'
  );
$function$;

-- owns_capture_session() — VERBATIM from 0030.
create or replace function public.owns_capture_session(p_occupancy_id uuid)
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (
    select 1 from public.property_occupancies o
    where o.id = p_occupancy_id and o.user_id = auth.uid() and o.status in ('ACTIVE','ENDED')
  );
$function$;
revoke execute on function public.owns_capture_session(uuid) from public, anon;
grant execute on function public.owns_capture_session(uuid) to authenticated, service_role;

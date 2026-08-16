-- 0040 — Atomic, durable idempotency + deterministic ordering for consents.
--
-- ── STATUS: NOT APPLIED TO LIVE ────────────────────────────────────────────
-- Written, reviewed, and EXECUTED against an ephemeral local Postgres, including
-- a REAL concurrent harness (scripts/verify-0040.sh / verify-0040-consent.sql /
-- verify-0040-concurrent.sh). NOT applied to production. Like 0039, the route's
-- atomic write path and the readiness RPC do not run against production until
-- this lands; hand-written type shims keep the client compiling until then
-- (src/lib/supabase/types.ts). Apply manually after 0039, verify, regenerate.
begin;

-- ── DETERMINISTIC ORDERING ─────────────────────────────────────────────────
-- `decided_at default now()` is TRANSACTION-START time, so under concurrency two
-- writes can carry decided_at in the opposite order to the order they were
-- APPLIED — making decided_at unusable as the authority for "current". A
-- monotonic identity assigned AT INSERT is the authority; decided_at stays as the
-- human-readable audit timestamp only.
--
-- ── WHY A BACKFILL, NOT A BARE `... generated always as identity` ───────────
-- `add column ... generated always as identity` backfills EXISTING rows during
-- the table rewrite in PHYSICAL scan order, which need not match the order those
-- consents were decided. On a table 0038 already created (and which may hold
-- rows), that would let event_sequence disagree with decided_at for historical
-- rows — flipping which consent `current_consents` reports and possibly a
-- person's readiness. So the historical rows are numbered EXPLICITLY, in
-- (decided_at, created_at, id) order — the best available reconstruction of the
-- order they were actually decided — and the identity only takes over for NEW
-- inserts, where it correctly reflects application order.
alter table public.user_consents
  add column if not exists event_sequence bigint;

-- The ordered backfill is an UPDATE, which the 0038 immutability trigger
-- (`user_consents_no_update`) refuses. This is a one-time, owner-only schema
-- operation seeding a new column on rows that predate it — not an edit to a
-- decision — so the trigger is disabled for exactly this statement and restored
-- immediately. (On an empty table the UPDATE touches no rows and this is a
-- no-op; the disable/enable still runs harmlessly.)
alter table public.user_consents disable trigger user_consents_no_update;
update public.user_consents u
set event_sequence = s.rn
from (
  select id, row_number() over (order by decided_at, created_at, id) as rn
  from public.user_consents
) s
where s.id = u.id and u.event_sequence is null;
alter table public.user_consents enable trigger user_consents_no_update;

-- Now every existing row has a value; attach the identity for future inserts and
-- advance its sequence past the backfilled maximum so a new insert can never
-- collide with a historical value.
alter table public.user_consents alter column event_sequence set not null;
alter table public.user_consents
  alter column event_sequence add generated always as identity;
select setval(
  pg_get_serial_sequence('public.user_consents', 'event_sequence'),
  coalesce((select max(event_sequence) from public.user_consents), 0) + 1,
  false
);

-- Latest-per-type reads now order by event_sequence, so the supporting index
-- must too. 0038 already created `user_consents_latest_idx` on
-- (user_id, consent_type, decided_at desc) — a `create index if not exists` with
-- the same NAME would silently do NOTHING and leave the decided_at index in
-- place. DROP it and recreate on event_sequence, so the index the planner uses
-- for `distinct on (consent_type) ... order by event_sequence desc` actually
-- matches the query. (verify-0040-consent.sql asserts the final definition via
-- pg_get_indexdef.)
drop index if exists public.user_consents_latest_idx;
create index user_consents_latest_idx
  on public.user_consents (user_id, consent_type, event_sequence desc);

-- ── The idempotency ledger (user-scoped) ───────────────────────────────────
create table if not exists public.account_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  operation text not null check (char_length(operation) between 1 and 120),
  idempotency_key text not null
    check (char_length(idempotency_key) between 8 and 128),
  -- A real SHA-256 digest: exactly 64 lowercase hex chars.
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  response_json jsonb,
  created_at timestamptz not null default now(),
  constraint account_idempotency_key_uq
    unique (user_id, operation, idempotency_key)
);

create index if not exists account_idempotency_records_created_idx
  on public.account_idempotency_records (created_at);

-- Deny-all: service-role only, and reached ONLY through the definer functions —
-- never granted to any role directly, not even service_role. No policies.
alter table public.account_idempotency_records enable row level security;

-- ── The atomic consent write ───────────────────────────────────────────────
create or replace function public.record_consents_idempotent(
  p_user_id uuid,
  p_operation text,
  p_idempotency_key text,
  p_request_hash text,
  p_consents jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_rec_id uuid;
  v_existing_hash text;
  v_existing_response jsonb;
  v_source public.consent_source;
  v_has_required boolean;
  v_creation_ok boolean;
  v_status jsonb;
begin
  -- Serialise ALL consent writes for this user+operation for the txn's life.
  perform pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_operation, 0));

  -- Provenance, derived (never client-chosen).
  select exists(
    select 1 from public.user_consents
    where user_id = p_user_id
      and consent_type in ('TERMS_OF_USE', 'PRIVACY_NOTICE')
      and decision = 'GRANTED'
  ) into v_has_required;
  v_source := case when v_has_required
                   then 'ACCOUNT_SETTINGS'::public.consent_source
                   else 'ACCOUNT_CREATION'::public.consent_source end;

  -- ── ACCOUNT CREATION MUST BE COMPLETE ─────────────────────────────────────
  -- Both required documents GRANTED, AND an EXPLICIT product-updates answer
  -- (GRANTED or WITHDRAWN) — so "declined" stays distinct from "never asked".
  -- Checked before the key is claimed, so a partial creation claims nothing.
  if v_source = 'ACCOUNT_CREATION' then
    select
      bool_or(d.type = 'TERMS_OF_USE' and d.decision = 'GRANTED')
      and bool_or(d.type = 'PRIVACY_NOTICE' and d.decision = 'GRANTED')
      and bool_or(d.type = 'PRODUCT_UPDATES')
    into v_creation_ok
    from jsonb_to_recordset(p_consents)
      as d(type text, decision text, document_version text);
    if not coalesce(v_creation_ok, false) then
      return jsonb_build_object('outcome', 'CREATION_INCOMPLETE');
    end if;
  end if;

  -- ── KEY IDEMPOTENCY ───────────────────────────────────────────────────────
  insert into public.account_idempotency_records
    (user_id, operation, idempotency_key, request_hash)
  values (p_user_id, p_operation, p_idempotency_key, p_request_hash)
  on conflict (user_id, operation, idempotency_key) do nothing
  returning id into v_rec_id;

  if v_rec_id is null then
    select request_hash, response_json into v_existing_hash, v_existing_response
    from public.account_idempotency_records
    where user_id = p_user_id and operation = p_operation
      and idempotency_key = p_idempotency_key;
    if v_existing_response is null then
      return jsonb_build_object('outcome', 'RETRY');
    end if;
    if v_existing_hash is distinct from p_request_hash then
      return jsonb_build_object('outcome', 'KEY_CONFLICT');
    end if;
    return jsonb_build_object('outcome', 'REPLAYED', 'data', v_existing_response);
  end if;

  -- ── STATE DEDUP (by event_sequence, the ordering authority) ───────────────
  insert into public.user_consents
    (user_id, consent_type, document_version, decision, source)
  select p_user_id, (d.type)::public.consent_type, d.document_version,
         (d.decision)::public.consent_decision, v_source
  from jsonb_to_recordset(p_consents)
    as d(type text, decision text, document_version text)
  where not exists (
    select 1 from (
      select distinct on (consent_type)
        consent_type, decision, document_version
      from public.user_consents
      where user_id = p_user_id
      order by consent_type, event_sequence desc
    ) cur
    where cur.consent_type = (d.type)::public.consent_type
      and cur.decision = (d.decision)::public.consent_decision
      and cur.document_version is not distinct from d.document_version
  );

  v_status := public.current_consents(p_user_id);

  update public.account_idempotency_records
     set response_json = jsonb_build_object('consents', v_status)
   where id = v_rec_id;

  return jsonb_build_object('outcome', 'CREATED', 'data',
    jsonb_build_object('consents', v_status));
end;
$function$;

-- ── Current consents, latest per type by event_sequence ────────────────────
-- Extracted so the write path and any read agree to the byte on "current".
create or replace function public.current_consents(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path to ''
stable
as $function$
  select coalesce(jsonb_agg(row_to_json(s) order by s."type"), '[]'::jsonb)
  from (
    select distinct on (consent_type)
      consent_type as "type",
      decision,
      document_version as "documentVersion",
      decided_at as "decidedAt"
    from public.user_consents
    where user_id = p_user_id
    order by consent_type, event_sequence desc
  ) s;
$function$;

-- ── Single-query readiness (one DB op, replaces two Data-API calls) ────────
-- Name plus current required consents in ONE call. Current versions are passed
-- from the code (the source of the constants), so this never duplicates them.
create or replace function public.account_setup_state(
  p_user_id uuid,
  p_terms_version text,
  p_privacy_version text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
stable
as $function$
declare
  v_name_ok boolean;
  v_consent_ok boolean;
begin
  select coalesce(length(btrim(coalesce(full_name, ''))), 0) >= 2
    into v_name_ok
  from public.profiles where id = p_user_id;
  v_name_ok := coalesce(v_name_ok, false);

  with latest as (
    select distinct on (consent_type) consent_type, decision, document_version
    from public.user_consents where user_id = p_user_id
    order by consent_type, event_sequence desc
  )
  select
    exists(select 1 from latest where consent_type = 'TERMS_OF_USE'
             and decision = 'GRANTED' and document_version = p_terms_version)
    and exists(select 1 from latest where consent_type = 'PRIVACY_NOTICE'
             and decision = 'GRANTED' and document_version = p_privacy_version)
    into v_consent_ok;
  v_consent_ok := coalesce(v_consent_ok, false);

  return jsonb_build_object(
    'profileNameRequired', not v_name_ok,
    'consentRequired', not v_consent_ok,
    'setupReady', v_name_ok and v_consent_ok);
end;
$function$;

-- ── PRIVILEGES: all access via the three functions, nothing direct ─────────
-- The app server reads AND writes consent state ONLY through these three
-- SECURITY DEFINER functions (getConsentStatusFor now calls current_consents,
-- not a direct SELECT). So NO role needs direct table access — and any that has
-- it is a hole, because service_role bypasses RLS.
--
-- ── WHY REVOKE, NOT JUST "DON'T GRANT" ─────────────────────────────────────
-- Older Supabase projects ran `ALTER DEFAULT PRIVILEGES ... GRANT ... TO anon,
-- authenticated, service_role`, so a NEW public table is born with CRUD already
-- granted to those roles. A `grant select ... to service_role` would ADD to
-- that, never remove the inherited INSERT/UPDATE/DELETE. So the coherent thing
-- is to REVOKE ALL on both tables AND on the identity sequence from all three
-- client roles, then grant EXECUTE on the three functions to service_role only.
-- (verify-0040-consent.sql simulates those legacy default grants and proves this
-- block removes them.)
do $$
declare
  fns text[] := array[
    'public.record_consents_idempotent(uuid, text, text, text, jsonb)',
    'public.current_consents(uuid)',
    'public.account_setup_state(uuid, text, text)'
  ];
  tbls text[] := array['public.user_consents', 'public.account_idempotency_records'];
  roles text[] := array['anon', 'authenticated', 'service_role'];
  fn text; tbl text; rname text;
  seq text := pg_get_serial_sequence('public.user_consents', 'event_sequence');
begin
  -- Functions: deny every client role + PUBLIC, grant EXECUTE to service_role.
  foreach fn in array fns loop
    execute format('revoke all on function %s from public', fn);
    foreach rname in array roles loop
      execute format('revoke all on function %s from %I', fn, rname);
    end loop;
    execute format('grant execute on function %s to service_role', fn);
  end loop;

  -- Tables + identity sequence: no direct access for any client role. Revoke
  -- from PUBLIC too, in case a default privilege ever targeted it.
  foreach tbl in array tbls loop
    execute format('revoke all on table %s from public', tbl);
    foreach rname in array roles loop
      execute format('revoke all on table %s from %I', tbl, rname);
    end loop;
  end loop;
  if seq is not null then
    execute format('revoke all on sequence %s from public', seq);
    foreach rname in array roles loop
      execute format('revoke all on sequence %s from %I', seq, rname);
    end loop;
  end if;
end $$;

commit;

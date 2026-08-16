-- supabase/migrations/0039_property_rooms_idempotency.sql
-- 0039 — Durable server-side idempotency for POST /v1/properties/{id}/rooms.
--
-- STATUS: pending apply. Apply via the Supabase SQL editor (or MCP apply_migration)
-- BEFORE deploying the code that calls add_property_rooms_idempotent(), then
-- regenerate src/lib/supabase/types.ts and register in docs/DB_BASELINE.md.
--
-- WHY: POST .../rooms creates a BATCH of rooms. A dropped response or a native
-- retry re-POSTs and creates a SECOND batch — and the domain deliberately never
-- dedups on name/type (real housemates have two "Bathroom"s), so the duplicate is
-- silently accepted. A client Idempotency-Key + a durable record of the first
-- committed result makes the retry return the ORIGINAL result and insert nothing.
-- The record is written IN THE SAME TRANSACTION as the room inserts, by a
-- SECURITY DEFINER function — the create_property_inspection (0029) pattern —
-- because supabase-js cannot span statements in one transaction.

begin;

-- ══ 1. Deny-all idempotency ledger (mirrors public.rate_limits, 0025) ════════
create table if not exists public.api_idempotency_records (
  id uuid primary key default gen_random_uuid(),

  -- PROPERTY-SCOPED; cascade-deleted with the property.
  property_id uuid not null references public.properties(id) on delete cascade,

  -- The VERIFIED actor, passed by the server — never a client field. Part of the
  -- key and every lookup, so one manager can never replay or collide with another
  -- manager's key on the same property.
  user_id uuid not null references auth.users(id) on delete cascade,

  -- Lets one ledger serve several property write endpoints without key collisions.
  endpoint text not null check (char_length(endpoint) between 1 and 120),

  -- Same 8..128 bound as property_media.idempotency_key (0031).
  idempotency_key text not null
    check (char_length(idempotency_key) between 8 and 128),

  -- sha256 of the CANONICAL, already-validated payload (lowercase hex, 64 chars —
  -- same shape as property_media.sha256). The body is never stored, only its digest.
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),

  -- The stored /v1 `data` payload ({created,assigned,rooms:[...]}). NULLABLE only
  -- transiently: the function inserts this row as the serialization point, then
  -- UPDATEs it before COMMIT — a COMMITTED row always carries a non-null response.
  response_json jsonb,

  created_at timestamptz not null default now(),

  constraint api_idempotency_key_uq
    unique (property_id, user_id, endpoint, idempotency_key)
);

create index if not exists api_idempotency_records_created_idx
  on public.api_idempotency_records (created_at);

alter table public.api_idempotency_records enable row level security;
-- ZERO POLICIES = deny-all. Written/read ONLY by the function below and the
-- service role; no authenticated/anon path exists, so a caller can never read
-- another caller's stored result. Do not add a policy here.

-- ══ 2. Atomic writer. Receives ALREADY-VALIDATED rows; does NOT re-implement
-- validateRoomDraft — the property_rooms CHECKs (0027) are the backstop. Returns
-- a discriminated jsonb (rate_limit_hit's return-a-value style) rather than a
-- custom SQLSTATE, since nothing is written on the conflict path.
create or replace function public.add_property_rooms_idempotent(
  p_property_id uuid,
  p_user_id uuid,
  p_endpoint text,
  p_idempotency_key text,
  p_request_hash text,
  p_rooms jsonb,
  p_assign_private_to_self boolean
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
  v_rooms jsonb;
  v_data jsonb;
  v_occupancy_id uuid;
  v_occupancy_starts date;
  v_assigned int := 0;
begin
  -- Serialize same-key concurrency for this transaction. The unique index is the
  -- durable invariant; this only removes the race so the RETRY branch is
  -- unreachable. Auto-released at COMMIT/ROLLBACK.
  perform pg_advisory_xact_lock(
    hashtextextended(
      p_property_id::text || ':' || p_user_id::text || ':'
        || p_endpoint || ':' || p_idempotency_key, 0));

  insert into public.api_idempotency_records
    (property_id, user_id, endpoint, idempotency_key, request_hash)
  values
    (p_property_id, p_user_id, p_endpoint, p_idempotency_key, p_request_hash)
  on conflict (property_id, user_id, endpoint, idempotency_key) do nothing
  returning id into v_rec_id;

  if v_rec_id is null then
    -- Key already exists for this (property, user, endpoint).
    select request_hash, response_json
      into v_existing_hash, v_existing_response
    from public.api_idempotency_records
    where property_id = p_property_id
      and user_id = p_user_id
      and endpoint = p_endpoint
      and idempotency_key = p_idempotency_key;

    if v_existing_hash is null or v_existing_response is null then
      -- Unreachable given the lock; retryable, NEVER a conflict.
      return jsonb_build_object('outcome', 'RETRY');
    end if;
    if v_existing_hash is distinct from p_request_hash then
      return jsonb_build_object('outcome', 'KEY_CONFLICT');
    end if;
    return jsonb_build_object('outcome', 'REPLAYED', 'data', v_existing_response);
  end if;

  -- We won the key. Insert the batch; jsonb_agg is explicitly ORDERED because
  -- RETURNING order is not guaranteed and this array is frozen into response_json.
  with ins as (
    insert into public.property_rooms
      (property_id, room_type, display_name, scope, sequence)
    select p_property_id, d.room_type, d.display_name, d.scope, d.sequence
    from jsonb_to_recordset(p_rooms)
      as d(room_type text, display_name text, scope text, sequence int)
    returning id, property_id, room_type, display_name, scope, sequence
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', id,
        'propertyId', property_id,
        'roomType', room_type,
        'displayName', display_name,
        'scope', scope,
        'sequence', sequence
      ) order by sequence, id
    ), '[]'::jsonb)
  into v_rooms
  from ins;

  -- Claim PRIVATE rooms for the caller's ACTIVE occupancy, if asked. NON-FATAL and
  -- it MUST stay non-fatal (route.ts:108-111): the subtransaction rolls back only
  -- the assignment on error, leaving committed rooms + record intact.
  if p_assign_private_to_self then
    select id, starts_on into v_occupancy_id, v_occupancy_starts
    from public.property_occupancies
    where property_id = p_property_id
      and user_id = p_user_id
      and status = 'ACTIVE'
    order by starts_on desc
    limit 1;

    if v_occupancy_id is not null then
      begin
        with priv as (
          select (r->>'id')::uuid as room_id
          from jsonb_array_elements(v_rooms) r
          where r->>'scope' = 'PRIVATE'
        ), asg as (
          insert into public.room_occupancy_assignments
            (property_id, room_id, property_occupancy_id, starts_on)
          select p_property_id, priv.room_id, v_occupancy_id, v_occupancy_starts
          from priv
          returning 1
        )
        select count(*) into v_assigned from asg;
      exception when others then
        raise warning
          'add_property_rooms_idempotent: assignment failed (property %, occupancy %): %',
          p_property_id, v_occupancy_id, sqlerrm;
        v_assigned := 0;
      end;
    end if;
  end if;

  v_data := jsonb_build_object(
    'created', jsonb_array_length(v_rooms),
    'assigned', v_assigned,
    'rooms', v_rooms
  );

  -- Freeze the result into the SAME transaction, before COMMIT.
  update public.api_idempotency_records
    set response_json = v_data
    where id = v_rec_id;

  return jsonb_build_object('outcome', 'CREATED', 'data', v_data);
end;
$function$;

revoke execute on function public.add_property_rooms_idempotent(
  uuid, uuid, text, text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.add_property_rooms_idempotent(
  uuid, uuid, text, text, text, jsonb, boolean) to service_role;

commit;

-- ══ VERIFICATION (run AFTER apply) ═══════════════════════════════════════════
--   select relrowsecurity from pg_class where relname='api_idempotency_records';        -- t
--   select count(*) from pg_policies where tablename='api_idempotency_records';         -- 0
--   select count(*) from information_schema.columns
--     where table_schema='public' and table_name='api_idempotency_records';             -- 8
--   select proname, proacl from pg_proc where proname='add_property_rooms_idempotent';  -- service_role only

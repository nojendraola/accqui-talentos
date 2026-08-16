-- 0040 — Atomic, durable idempotency for account-domain writes (consents).
--
-- ── STATUS: NOT APPLIED TO LIVE ────────────────────────────────────────────
-- Written, reviewed, and EXECUTED against an ephemeral local Postgres (see
-- scripts/verify-0040-consent.sql). It is NOT applied to the live database. Like
-- 0039, the route's atomic write path (`db.rpc('record_consents_idempotent')`)
-- does not run against production until this lands; a hand-written type shim
-- keeps the client compiling until then (src/lib/supabase/types.ts). Apply
-- manually (after 0039), verify column counts, then regenerate types.
--
-- ── WHY A NEW LEDGER, NOT `api_idempotency_records` ────────────────────────
-- 0039's ledger is PROPERTY-scoped. Consent is an ACCOUNT-domain write with no
-- property, so it gets its own USER-scoped ledger: (user_id, operation,
-- idempotency_key) is the key space. The two never collide.
--
-- ── EVERYTHING ATOMIC, UNDER ONE (user, operation) LOCK ────────────────────
-- The advisory lock is on (user_id, operation), NOT the key — so ALL of a user's
-- consent writes serialise, not merely those sharing a key. Inside that lock the
-- function derives provenance, enforces account-creation completeness, dedups by
-- both key and state, and records — one transaction, so two concurrent identical
-- requests produce exactly ONE batch and repeated fresh keys cannot flood
-- identical append-only rows.
begin;

create table if not exists public.account_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  operation text not null check (char_length(operation) between 1 and 120),
  idempotency_key text not null
    check (char_length(idempotency_key) between 8 and 128),
  -- A real SHA-256 digest: exactly 64 lowercase hex chars. Same key + same hash
  -- = replay; same key + different hash (a changed decision OR document version)
  -- = the key was reused for a different request → a hard 409.
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  response_json jsonb,
  created_at timestamptz not null default now(),
  constraint account_idempotency_key_uq
    unique (user_id, operation, idempotency_key)
);

create index if not exists account_idempotency_records_created_idx
  on public.account_idempotency_records (created_at);

-- Deny-all: service-role only, never client-readable. No policies.
alter table public.account_idempotency_records enable row level security;

-- ── The atomic consent write ───────────────────────────────────────────────
-- `p_consents` is a jsonb array of { type, decision, document_version }. The
-- document_version is the SERVER's current version, resolved by the route and
-- validated == the version the client presented BEFORE this is called. SOURCE is
-- NOT a parameter — it is derived here so provenance is atomic and unforgeable.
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

  -- ── PROVENANCE, DERIVED (never client-chosen) ─────────────────────────────
  select exists(
    select 1 from public.user_consents
    where user_id = p_user_id
      and consent_type in ('TERMS_OF_USE', 'PRIVACY_NOTICE')
      and decision = 'GRANTED'
  ) into v_has_required;
  v_source := case when v_has_required
                   then 'ACCOUNT_SETTINGS'::public.consent_source
                   else 'ACCOUNT_CREATION'::public.consent_source end;

  -- ── ACCOUNT CREATION REQUIRES BOTH REQUIRED DOCUMENTS ─────────────────────
  -- Checked BEFORE the key is claimed, so an invalid (partial) creation never
  -- occupies an idempotency key and cannot be classified as completed.
  if v_source = 'ACCOUNT_CREATION' then
    select bool_and(granted) into v_creation_ok
    from (
      select req.t,
        coalesce(bool_or(d.decision = 'GRANTED'), false) as granted
      from unnest(array['TERMS_OF_USE', 'PRIVACY_NOTICE']) as req(t)
      left join jsonb_to_recordset(p_consents)
        as d(type text, decision text, document_version text) on d.type = req.t
      group by req.t
    ) x;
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

  -- ── STATE DEDUP ───────────────────────────────────────────────────────────
  -- Insert only decisions that actually CHANGE the latest state for their type,
  -- so a fresh key over unchanged state records no new legal event (no flooding),
  -- while a real change (a new decision or a new document version) IS recorded.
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
      order by consent_type, decided_at desc
    ) cur
    where cur.consent_type = (d.type)::public.consent_type
      and cur.decision = (d.decision)::public.consent_decision
      and cur.document_version is not distinct from d.document_version
  );

  -- Current state, latest per type, as the stored result.
  select coalesce(jsonb_agg(row_to_json(s) order by s."type"), '[]'::jsonb)
  into v_status
  from (
    select distinct on (consent_type)
      consent_type as "type",
      decision,
      document_version as "documentVersion",
      decided_at as "decidedAt"
    from public.user_consents
    where user_id = p_user_id
    order by consent_type, decided_at desc
  ) s;

  update public.account_idempotency_records
     set response_json = jsonb_build_object('consents', v_status)
   where id = v_rec_id;

  return jsonb_build_object('outcome', 'CREATED', 'data',
    jsonb_build_object('consents', v_status));
end;
$function$;

-- ── Server role only ───────────────────────────────────────────────────────
-- SECURITY DEFINER bypasses RLS, so it must not be browser-reachable. Revoke
-- from every client-facing role, then EXPLICITLY grant execute to service_role
-- (the role the app uses server-side). A client service-role credential is
-- forbidden (AGENTS.md).
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb) from public;
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb) from anon;
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb) from authenticated;
grant execute on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb) to service_role;

commit;

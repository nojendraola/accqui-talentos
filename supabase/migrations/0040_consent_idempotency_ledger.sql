-- 0040 — Atomic, durable idempotency for account-domain writes (consents).
--
-- ── STATUS: NOT APPLIED ────────────────────────────────────────────────────
-- Written, reviewed, and registered as PENDING. It is NOT applied. Like 0039,
-- the route's atomic write path (`db.rpc('record_consents_idempotent')`) does not
-- run until this lands; a hand-written type shim keeps the client compiling
-- until then (src/lib/supabase/types.ts). Apply manually, verify column counts,
-- then regenerate types — the shim becomes a zero-diff.
--
-- ── WHY A NEW LEDGER, NOT `api_idempotency_records` ────────────────────────
-- 0039's ledger is PROPERTY-scoped (`property_id not null`). Consent is an
-- ACCOUNT-domain write with no property, so it gets its own USER-scoped ledger:
-- (user_id, operation, idempotency_key) is the boundary. The two never share a
-- key space, so one domain's key can neither replay nor collide with another's.
--
-- ── WHY THE DEDUP IS ATOMIC, NOT SELECT-THEN-INSERT ────────────────────────
-- The whole point: two concurrent identical requests must produce ONE consent
-- batch. A SELECT-then-INSERT in application code has a race window between the
-- two — both read "no ledger row", both insert. Here the ledger INSERT ... ON
-- CONFLICT DO NOTHING under an advisory xact lock IS the dedup boundary, in the
-- same transaction as the consent rows, so exactly one caller wins and the
-- others replay its stored result.
begin;

create table if not exists public.account_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The account-domain operation this key is scoped to. A key is unique WITHIN
  -- an operation, so "record consents" and a future "delete account" cannot
  -- collide even if a client reuses a key across them.
  operation text not null check (char_length(operation) between 1 and 120),
  idempotency_key text not null
    check (char_length(idempotency_key) between 8 and 128),
  -- The canonical request fingerprint. Same key + same hash = replay; same key
  -- + different hash = the key was reused for a different request (a client bug),
  -- which is a hard 409, never a silent second write.
  request_hash text not null check (char_length(request_hash) between 1 and 512),
  response_json jsonb,
  created_at timestamptz not null default now(),
  constraint account_idempotency_key_uq
    unique (user_id, operation, idempotency_key)
);

create index if not exists account_idempotency_records_created_idx
  on public.account_idempotency_records (created_at);

-- Deny-all: the ledger is service-role only, never client-readable. No policies.
alter table public.account_idempotency_records enable row level security;

-- ── The atomic consent write ───────────────────────────────────────────────
-- `p_consents` is a jsonb array of { type, decision, documentVersion } already
-- resolved to the SERVER's current versions by the route (the client's presented
-- version is validated == current BEFORE this is called). `p_source` is derived
-- server-side. This function trusts none of that to be duplicated: the ledger is
-- the boundary.
create or replace function public.record_consents_idempotent(
  p_user_id uuid,
  p_operation text,
  p_idempotency_key text,
  p_request_hash text,
  p_consents jsonb,
  p_source text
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
  v_status jsonb;
begin
  -- Serialise concurrent attempts on this exact key for the txn's lifetime, so
  -- the ON CONFLICT below is decided once, not raced.
  perform pg_advisory_xact_lock(
    hashtextextended(
      p_user_id::text || ':' || p_operation || ':' || p_idempotency_key, 0));

  insert into public.account_idempotency_records
    (user_id, operation, idempotency_key, request_hash)
  values
    (p_user_id, p_operation, p_idempotency_key, p_request_hash)
  on conflict (user_id, operation, idempotency_key) do nothing
  returning id into v_rec_id;

  if v_rec_id is null then
    -- A row already existed for this key: replay, conflict, or a crash between
    -- claiming the key and storing the result.
    select request_hash, response_json
      into v_existing_hash, v_existing_response
    from public.account_idempotency_records
    where user_id = p_user_id
      and operation = p_operation
      and idempotency_key = p_idempotency_key;

    if v_existing_response is null then
      -- Claimed but never completed — safe to retry with the SAME key.
      return jsonb_build_object('outcome', 'RETRY');
    end if;
    if v_existing_hash is distinct from p_request_hash then
      -- Same key, different request: a client bug, refused loudly.
      return jsonb_build_object('outcome', 'KEY_CONFLICT');
    end if;
    -- Same key, same request: replay the original result, create nothing.
    return jsonb_build_object('outcome', 'REPLAYED', 'data', v_existing_response);
  end if;

  -- We claimed the key. Record the consent events in the SAME transaction.
  insert into public.user_consents
    (user_id, consent_type, document_version, decision, source)
  select
    p_user_id,
    (d.type)::public.consent_type,
    d.document_version,
    (d.decision)::public.consent_decision,
    (p_source)::public.consent_source
  from jsonb_to_recordset(p_consents)
    as d(type text, decision text, document_version text);

  -- The current state, latest decision per type, as the stored result.
  select coalesce(
    jsonb_agg(row_to_json(s) order by s.consent_type),
    '[]'::jsonb)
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
-- SECURITY DEFINER runs as the owner and bypasses RLS, so it must NOT be
-- callable by any browser-reachable role. Revoke from public and the client
-- roles; only the service role (which the app already uses server-side) may
-- execute it. A client service-role credential is forbidden (AGENTS.md).
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb, text) from public;
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb, text) from anon;
revoke all on function public.record_consents_idempotent(
  uuid, text, text, text, jsonb, text) from authenticated;

commit;

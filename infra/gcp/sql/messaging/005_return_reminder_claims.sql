\set ON_ERROR_STOP on

-- Hosted-unapplied, Rewards-only scheduled-producer claims. No delivery/provider job.
-- Parent must separately review the target, migration, grants and retention.
-- Actual dispatch expiry/source/offer/cancellation rechecks remain an activation
-- blocker: queue admission and cancellation cannot recall a sending row.
BEGIN;
DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      'accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam')
    OR pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
    OR NOT EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
      WHERE migration_key = 'messaging/004_marketing_suppression')
  THEN
    RAISE EXCEPTION 'return reminder migration target mismatch' USING ERRCODE = '42501';
  END IF;
END
$target$;

CREATE TABLE accqui_runtime.return_reminder_claims (
  due_key text PRIMARY KEY CHECK (due_key ~ '^[0-9a-f]{64}$'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  member_id uuid NOT NULL,
  contact_digest text NOT NULL CHECK (contact_digest ~ '^[0-9a-f]{64}$'),
  claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN ('claimed', 'queued', 'refused')),
  reserved_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  expires_at timestamptz NOT NULL,
  -- The exact reviewed member/contact limits are pinned; no policy defaults.
  limits jsonb NOT NULL CHECK (pg_catalog.jsonb_typeof(limits) = 'object')
);
CREATE INDEX return_reminder_member_caps ON accqui_runtime.return_reminder_claims (member_id, reserved_at)
  WHERE status IN ('claimed', 'queued');
CREATE INDEX return_reminder_contact_caps ON accqui_runtime.return_reminder_claims (contact_digest, reserved_at)
  WHERE status IN ('claimed', 'queued');
REVOKE ALL ON accqui_runtime.return_reminder_claims FROM PUBLIC;
ALTER TABLE accqui_runtime.return_reminder_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE accqui_runtime.return_reminder_claims FORCE ROW LEVEL SECURITY;
DO $owner_policy$
BEGIN
  EXECUTE pg_catalog.format(
    'CREATE POLICY return_reminder_private_owner ON accqui_runtime.return_reminder_claims TO %I USING (true) WITH CHECK (true)', current_user);
END
$owner_policy$;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_claim(
  p_key text, p_fingerprint text, p_member uuid, p_contact text, p_expires timestamptz, p_limits jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_row accqui_runtime.return_reminder_claims%ROWTYPE;
  v_now timestamptz;
  v_gap bigint; v_member_window bigint; v_contact_window bigint; v_member_cap bigint; v_contact_cap bigint;
  v_outbox_status text;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$' OR p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$'
    OR p_member IS NULL OR p_contact IS NULL OR p_contact !~ '^[0-9a-f]{64}$' OR p_expires IS NULL
    OR p_limits IS NULL OR pg_catalog.jsonb_typeof(p_limits) <> 'object'
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(p_limits)) <> 5
    OR NOT p_limits ?& ARRAY['minContactGapMillis','memberWindowMillis','maxPerMember','contactWindowMillis','maxPerContact']
    OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(p_limits) AS item WHERE pg_catalog.jsonb_typeof(item.value) <> 'number'
      OR item.value::text !~ '^[0-9]+$')
  THEN RAISE EXCEPTION 'invalid return reminder claim' USING ERRCODE = '22023'; END IF;
  v_gap := (p_limits->>'minContactGapMillis')::bigint;
  v_member_window := (p_limits->>'memberWindowMillis')::bigint;
  v_contact_window := (p_limits->>'contactWindowMillis')::bigint;
  v_member_cap := (p_limits->>'maxPerMember')::bigint;
  v_contact_cap := (p_limits->>'maxPerContact')::bigint;
  IF v_member_window <= 0 OR v_contact_window <= 0 THEN
    RAISE EXCEPTION 'invalid return reminder limits' USING ERRCODE = '22023';
  END IF;
  -- Same lock order for every claim. Serializes distinct due keys/campaigns
  -- for a member AND a shared current contact. No network call inside locks.
  PERFORM pg_catalog.pg_advisory_xact_lock(61006, pg_catalog.hashtext(p_member::text));
  PERFORM pg_catalog.pg_advisory_xact_lock(61007, pg_catalog.hashtext(p_contact));
  v_now := pg_catalog.clock_timestamp();
  SELECT * INTO v_row FROM accqui_runtime.return_reminder_claims WHERE due_key = p_key FOR UPDATE;
  IF FOUND THEN
    IF v_row.fingerprint <> p_fingerprint OR v_row.member_id <> p_member OR v_row.contact_digest <> p_contact
      OR v_row.expires_at <> p_expires OR v_row.limits <> p_limits THEN
      RETURN '{"status":"refused","code":"reminder_claim_conflict"}'::jsonb;
    END IF;
    IF v_row.status = 'refused' THEN RETURN '{"status":"refused","code":"reminder_revoked"}'::jsonb; END IF;
    IF v_row.status = 'claimed' THEN RETURN '{"status":"busy"}'::jsonb; END IF;
    SELECT status INTO v_outbox_status FROM public.email_outbox WHERE batch_id = v_row.batch_id;
    IF v_outbox_status = 'cancelled' THEN RETURN '{"status":"refused","code":"reminder_cancelled"}'::jsonb; END IF;
    IF v_outbox_status IS NULL OR v_outbox_status = 'failed' THEN RETURN '{"status":"reconciliation_required"}'::jsonb; END IF;
    RETURN pg_catalog.jsonb_build_object('status','queued','batchId',v_row.batch_id,'count',1);
  END IF;
  IF p_expires <= v_now THEN RETURN '{"status":"refused","code":"reminder_expired"}'::jsonb; END IF;
  -- Unsettled reservations count at EVERY age; they never expire into resend
  -- authority. Queued rows count conservatively even if later cancelled/failed.
  IF v_member_cap = 0 OR v_contact_cap = 0
    OR EXISTS (SELECT 1 FROM accqui_runtime.return_reminder_claims WHERE contact_digest = p_contact
      AND (status = 'claimed' OR (status = 'queued' AND reserved_at > v_now - v_gap * interval '1 millisecond')))
    OR (SELECT pg_catalog.count(*) FROM accqui_runtime.return_reminder_claims WHERE member_id = p_member
      AND (status = 'claimed' OR (status = 'queued' AND reserved_at > v_now - v_member_window * interval '1 millisecond'))) >= v_member_cap
    OR (SELECT pg_catalog.count(*) FROM accqui_runtime.return_reminder_claims WHERE contact_digest = p_contact
      AND (status = 'claimed' OR (status = 'queued' AND reserved_at > v_now - v_contact_window * interval '1 millisecond'))) >= v_contact_cap
  THEN RETURN '{"status":"refused","code":"reminder_cap_reached"}'::jsonb; END IF;
  INSERT INTO accqui_runtime.return_reminder_claims (due_key,fingerprint,member_id,contact_digest,status,expires_at,limits)
    VALUES (p_key,p_fingerprint,p_member,p_contact,'claimed',p_expires,p_limits)
    ON CONFLICT (due_key) DO NOTHING RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN '{"status":"refused","code":"reminder_claim_conflict"}'::jsonb; END IF;
  RETURN pg_catalog.jsonb_build_object('status','claimed','token',v_row.claim_token);
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_enqueue(p_key text, p_token uuid, p_args jsonb, p_scheduled timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_row accqui_runtime.return_reminder_claims%ROWTYPE;
  v_email text; v_recipient jsonb; v_count integer;
BEGIN
  SELECT * INTO v_row FROM accqui_runtime.return_reminder_claims WHERE due_key = p_key FOR UPDATE;
  IF NOT FOUND OR p_token IS NULL OR v_row.claim_token <> p_token OR v_row.status <> 'claimed' THEN
    RAISE EXCEPTION 'return reminder claim unavailable' USING ERRCODE = '42501';
  END IF;
  IF p_args IS NULL OR p_args->>'templateKey' IS DISTINCT FROM 'rewards-promotion-v1'
    OR p_args->'createdBy' IS DISTINCT FROM 'null'::jsonb
    OR pg_catalog.jsonb_typeof(p_args->'recipients') IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_array_length(p_args->'recipients') <> 1 THEN
    RAISE EXCEPTION 'invalid return reminder enqueue' USING ERRCODE = '22023';
  END IF;
  v_recipient := p_args->'recipients'->0;
  v_email := accqui_runtime.marketing_normalized_email(v_recipient->>'to');
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_email,'UTF8')),'hex') <> v_row.contact_digest
    OR v_recipient->>'entityType' IS DISTINCT FROM 'rewards_member'
    OR v_recipient->>'entityId' IS DISTINCT FROM v_row.member_id::text
    OR pg_catalog.jsonb_typeof(v_recipient->'vars') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'return reminder recipient mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_scheduled IS NULL OR pg_catalog.clock_timestamp() >= v_row.expires_at OR p_scheduled >= v_row.expires_at THEN
    UPDATE accqui_runtime.return_reminder_claims SET status = 'refused' WHERE due_key = p_key;
    RETURN '{"status":"refused","code":"reminder_expired"}'::jsonb;
  END IF;
  IF EXISTS (SELECT 1 FROM accqui_runtime.messaging_marketing_suppression_status(v_email) WHERE suppressed) THEN
    UPDATE accqui_runtime.return_reminder_claims SET status = 'refused' WHERE due_key = p_key;
    RETURN '{"status":"refused","code":"reminder_suppressed"}'::jsonb;
  END IF;
  -- Existing outbox insertion, existing member attribution, existing vars and
  -- existing stable row/provider key. Claim settlement is atomic with this call.
  v_count := accqui_runtime.messaging_enqueue_batch(v_row.batch_id,'rewards-promotion-v1',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('to_email',v_email,'vars',v_recipient->'vars',
      'entity_type','rewards_member','entity_id',v_row.member_id)), NULL, GREATEST(p_scheduled,pg_catalog.clock_timestamp()));
  IF v_count <> 1 THEN RAISE EXCEPTION 'return reminder enqueue count mismatch'; END IF;
  UPDATE accqui_runtime.return_reminder_claims SET status = 'queued', reserved_at = pg_catalog.clock_timestamp() WHERE due_key = p_key;
  RETURN pg_catalog.jsonb_build_object('status','queued','batchId',v_row.batch_id,'count',1);
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_refuse(p_key text, p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  UPDATE accqui_runtime.return_reminder_claims SET status = 'refused'
    WHERE due_key = p_key AND claim_token = p_token AND status = 'claimed';
  IF NOT FOUND THEN RAISE EXCEPTION 'return reminder claim unavailable' USING ERRCODE = '42501'; END IF;
  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_claim(text,text,uuid,text,timestamptz,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_refuse(text,uuid) FROM PUBLIC;
DO $grants$
DECLARE runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION accqui_runtime.messaging_return_reminder_claim(text,text,uuid,text,timestamptz,jsonb), accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz), accqui_runtime.messaging_return_reminder_refuse(text,uuid) TO %I',runtime_role);
      EXECUTE pg_catalog.format('REVOKE ALL ON accqui_runtime.return_reminder_claims FROM %I',runtime_role);
    END IF;
  END LOOP;
END
$grants$;
INSERT INTO accqui_runtime.schema_migrations (migration_key) VALUES ('messaging/005_return_reminder_claims');
COMMIT;

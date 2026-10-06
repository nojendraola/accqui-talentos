\set ON_ERROR_STOP on

-- Local source only. No hosted application/activation or approval is implied.
BEGIN;
DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform' OR session_user <> current_user
    OR current_user NOT IN ('accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam')
    OR NOT EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
      WHERE migration_key = 'messaging/005_return_reminder_claims') THEN
    RAISE EXCEPTION 'return reminder dispatch target mismatch' USING ERRCODE = '42501';
  END IF;
END
$target$;

-- Existing claims/outbox remain the only occurrence/queue records. Older
-- unbound reminders are deliberately not adopted; dispatch refuses them.
ALTER TABLE accqui_runtime.return_reminder_claims ADD COLUMN dispatch_selection jsonb
  CHECK (dispatch_selection IS NULL OR pg_catalog.jsonb_typeof(dispatch_selection) = 'object');

CREATE FUNCTION accqui_runtime.messaging_return_reminder_enqueue(
  p_key text, p_token uuid, p_args jsonb, p_scheduled timestamptz, p_selection jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_result jsonb; v_claim accqui_runtime.return_reminder_claims%ROWTYPE; v_args jsonb;
BEGIN
  SELECT * INTO v_claim FROM accqui_runtime.return_reminder_claims WHERE due_key = p_key FOR UPDATE;
  IF NOT FOUND OR p_token IS NULL OR v_claim.claim_token <> p_token OR v_claim.status <> 'claimed' THEN
    RAISE EXCEPTION 'return reminder claim unavailable' USING ERRCODE = '42501';
  END IF;
  IF p_selection IS NULL OR pg_catalog.jsonb_typeof(p_selection) <> 'object'
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(p_selection)) <> 5
    OR NOT p_selection ?& ARRAY['recipient','campaignId','campaignVersion','source','slot']
    OR pg_catalog.jsonb_typeof(p_selection->'recipient') IS DISTINCT FROM 'object'
    OR p_selection->'recipient'->>'memberId' IS DISTINCT FROM v_claim.member_id::text
    OR pg_catalog.jsonb_typeof(p_selection->'recipient'->'uid') IS DISTINCT FROM 'string'
    OR pg_catalog.length(p_selection->'recipient'->>'uid') NOT BETWEEN 1 AND 128
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(p_selection->'recipient')) <> 2
    OR p_selection->>'campaignId' IS NULL
    OR (p_selection->>'campaignId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_selection->>'campaignVersion' IS NULL OR (p_selection->>'campaignVersion') !~ '^[0-9a-f]{64}$'
    OR pg_catalog.jsonb_typeof(p_selection->'source') IS DISTINCT FROM 'object'
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(p_selection->'source')) <> 3
    OR p_selection->'source'->>'kind' IS NULL OR p_selection->'source'->>'kind' NOT IN ('saved_offer','business_return')
    OR p_selection->'source'->>'id' IS NULL
    OR (p_selection->'source'->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_selection->'source'->>'version' IS NULL OR (p_selection->'source'->>'version') !~ '^[0-9a-f]{64}$'
    OR pg_catalog.jsonb_typeof(p_selection->'slot') IS DISTINCT FROM 'number'
    OR (p_selection->>'slot') !~ '^[0-9]+$' OR (p_selection->>'slot')::numeric > 99 THEN
    RAISE EXCEPTION 'invalid return reminder selection' USING ERRCODE = '22023';
  END IF;
  -- A correlation marker carries no grant, source DTO, UID, funding or consent.
  -- SQL classification uses the batch; removing/changing this marker denies.
  v_args := pg_catalog.jsonb_set(p_args, '{recipients,0,vars,returnReminderKey}', pg_catalog.to_jsonb(p_key));
  v_result := accqui_runtime.messaging_return_reminder_enqueue(p_key,p_token,v_args,p_scheduled);
  IF v_result->>'status' = 'queued' THEN
    UPDATE accqui_runtime.return_reminder_claims SET dispatch_selection = p_selection WHERE due_key = p_key;
  END IF;
  RETURN v_result;
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_dispatch_context(
  p_id text, p_member uuid, p_email text, p_vars jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_outbox public.email_outbox%ROWTYPE; v_claim accqui_runtime.return_reminder_claims%ROWTYPE;
BEGIN
  IF p_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_outbox FROM public.email_outbox WHERE id = p_id::uuid;
  ELSIF p_id = 'direct-send' AND p_vars->>'returnReminderKey' ~ '^[0-9a-f]{64}$' THEN
    -- Current sender loses row ID on its inner recheck. Exact stored payload
    -- matching is a fail-closed compatibility path until parent forwards ID.
    SELECT outbox.* INTO v_outbox FROM public.email_outbox AS outbox
      JOIN accqui_runtime.return_reminder_claims AS claim ON claim.batch_id = outbox.batch_id
      WHERE claim.due_key = p_vars->>'returnReminderKey';
  ELSE
    -- Direct unbound promotional sending is not this scheduled workflow.
    RETURN '{"status":"refused"}'::jsonb;
  END IF;
  IF NOT FOUND OR v_outbox.template_key <> 'rewards-promotion-v1'
    OR v_outbox.entity_type IS DISTINCT FROM 'rewards_member' OR p_member IS NULL
    OR v_outbox.entity_id IS DISTINCT FROM p_member OR v_outbox.to_email IS DISTINCT FROM p_email
    OR v_outbox.vars IS DISTINCT FROM p_vars THEN RETURN '{"status":"refused"}'::jsonb; END IF;
  SELECT * INTO v_claim FROM accqui_runtime.return_reminder_claims WHERE batch_id = v_outbox.batch_id;
  IF NOT FOUND THEN
    IF p_vars ? 'returnReminderKey' THEN RETURN '{"status":"refused"}'::jsonb; END IF;
    RETURN '{"status":"not_reminder"}'::jsonb;
  END IF;
  IF v_claim.status <> 'queued' OR v_claim.dispatch_selection IS NULL
    OR (SELECT pg_catalog.count(*) FROM public.email_outbox WHERE batch_id = v_claim.batch_id) <> 1
    OR v_outbox.status <> 'sending' OR v_claim.expires_at <= pg_catalog.clock_timestamp()
    OR p_vars->>'returnReminderKey' IS DISTINCT FROM v_claim.due_key
    OR EXISTS (SELECT 1 FROM accqui_runtime.messaging_marketing_suppression_status(p_email) WHERE suppressed)
    THEN RETURN '{"status":"refused"}'::jsonb; END IF;
  RETURN pg_catalog.jsonb_build_object('status','reminder','key',v_claim.due_key,'fingerprint',v_claim.fingerprint,
    'memberId',v_claim.member_id,'contactDigest',v_claim.contact_digest,
    'expiresAt',pg_catalog.to_char(v_claim.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'selection',v_claim.dispatch_selection);
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_outbox_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  -- Indexed UNIQUE batch identity, not mutable vars, identifies reminders.
  IF EXISTS (SELECT 1 FROM accqui_runtime.return_reminder_claims WHERE batch_id = OLD.batch_id) THEN
    IF NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.to_email IS DISTINCT FROM OLD.to_email
      OR NEW.template_key IS DISTINCT FROM OLD.template_key OR NEW.vars IS DISTINCT FROM OLD.vars
      OR NEW.entity_type IS DISTINCT FROM OLD.entity_type OR NEW.entity_id IS DISTINCT FROM OLD.entity_id THEN
      RAISE EXCEPTION 'return reminder binding immutable' USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'sending' AND NEW.status = 'queued' THEN
      -- Covers stale recovery AND generic provider-failure backoff. Claiming
      -- alone may have reached a provider; absence of send-log is not proof.
      NEW.status := 'failed'; NEW.error := 'reminder_reconciliation_required'; NEW.next_attempt_at := NULL;
    ELSIF OLD.status IN ('sent','failed','cancelled') AND NEW.status IN ('queued','sending') THEN
      RAISE EXCEPTION 'return reminder reconciliation required' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER return_reminder_outbox_guard BEFORE UPDATE ON public.email_outbox
  FOR EACH ROW EXECUTE FUNCTION accqui_runtime.messaging_return_reminder_outbox_guard();

REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_dispatch_context(text,uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_outbox_guard() FROM PUBLIC;
DO $grants$
DECLARE runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY['accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz,jsonb), accqui_runtime.messaging_return_reminder_dispatch_context(text,uuid,text,jsonb) TO %I',runtime_role);
    END IF;
  END LOOP;
END
$grants$;
INSERT INTO accqui_runtime.schema_migrations(migration_key) VALUES ('messaging/006_return_reminder_dispatch');
COMMIT;

\set ON_ERROR_STOP on

-- REVIEWED APPLICATION REQUIRED; hosted-unapplied. Contract version 1.
-- Only trusted, server-authorised saved-voucher producers may call enqueue.
-- The caller binds a durable issuance occurrence to p_key, checks voucher-email
-- consent and rechecks suppression/template authority before provider delivery.
-- This is not a recipient-authorisation or voucher-issuance API.
-- No historical backfill, shared-function replacement, provider call or retry.
-- The unscoped GCP dispatcher MUST remain disabled: this additive contract does
-- not change what the legacy dispatcher can claim. Use the Rewards-only route.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $target$
DECLARE
  v_owner oid;
  v_shared_owner oid;
  v_split boolean := false;
  v_runtime text;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      'accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
    OR pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
    OR pg_catalog.to_regclass('public.email_outbox') IS NULL
    OR pg_catalog.to_regclass('public.email_sends') IS NULL
    OR pg_catalog.to_regclass('public.email_suppressions') IS NULL
    OR pg_catalog.to_regclass('public.email_template_overrides') IS NULL
    OR pg_catalog.to_regclass('public.notifications') IS NULL
  THEN
    RAISE EXCEPTION 'Rewards essential mail target mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT role.oid INTO v_owner FROM pg_catalog.pg_roles AS role
    WHERE role.rolname = current_user AND NOT role.rolsuper
      AND NOT role.rolbypassrls AND NOT role.rolcreatedb
      AND NOT role.rolcreaterole AND NOT role.rolreplication;
  IF v_owner IS NULL
    OR (SELECT relation.relowner FROM pg_catalog.pg_class AS relation
      WHERE relation.oid = 'accqui_runtime.schema_migrations'::regclass) IS DISTINCT FROM v_owner
    OR NOT EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
      WHERE migration_key = 'messaging/001_messaging_runtime')
  THEN
    RAISE EXCEPTION 'Rewards essential mail owner or foundation mismatch'
      USING ERRCODE = '42501';
  END IF;

  SELECT schema.nspowner INTO v_shared_owner FROM pg_catalog.pg_namespace AS schema
    WHERE schema.nspname = 'accqui_runtime';
  IF v_shared_owner IS DISTINCT FROM v_owner THEN
    -- The accepted staging restore retains a non-login inherited owner for
    -- shared objects. New registry/binding/routine objects remain IAM owned.
    -- This is one exact model, never an arbitrary role-membership fallback.
    v_split := true;
    IF current_user <> 'accqui-platform-migrate-stg@accqui-rewards-production.iam'
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class AS relation
        WHERE relation.oid = 'accqui_runtime.schema_migrations'::regclass
          AND relation.relkind = 'r' AND relation.relowner = v_owner)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS role
        WHERE role.oid = v_shared_owner AND role.rolname = 'accqui-platform-schema-owner-stg'
          AND NOT role.rolcanlogin AND NOT role.rolinherit AND NOT role.rolsuper
          AND NOT role.rolbypassrls AND NOT role.rolcreatedb
          AND NOT role.rolcreaterole AND NOT role.rolreplication)
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members AS membership
        WHERE membership.member = v_shared_owner)
      OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_auth_members AS membership
        WHERE membership.roleid = v_shared_owner AND membership.member = v_owner) <> 1
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members AS membership
        WHERE membership.roleid = v_shared_owner AND membership.member = v_owner
          AND membership.inherit_option AND NOT membership.set_option AND NOT membership.admin_option)
      OR NOT pg_catalog.pg_has_role(current_user, v_shared_owner, 'USAGE')
      OR pg_catalog.pg_has_role(current_user, v_shared_owner, 'SET')
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS role
        WHERE role.rolname = 'accqui-platform-runtime-stg@accqui-rewards-production.iam'
          AND NOT role.rolsuper AND NOT role.rolbypassrls AND NOT role.rolcreatedb
          AND NOT role.rolcreaterole AND NOT role.rolreplication)
    THEN
      RAISE EXCEPTION 'Rewards essential mail owner or foundation mismatch'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_shared_owner IS NULL
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class AS relation
      WHERE relation.oid IN (
        'public.email_outbox'::regclass, 'public.email_sends'::regclass,
        'public.email_suppressions'::regclass, 'public.email_template_overrides'::regclass,
        'public.notifications'::regclass
      ) AND (relation.relowner <> v_shared_owner OR relation.relkind <> 'r'
        OR relation.relforcerowsecurity OR (v_split AND NOT relation.relrowsecurity))
    )
  THEN
    RAISE EXCEPTION 'Rewards essential mail owner or foundation mismatch'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
    WHERE migration_key = 'messaging/008_rewards_essential_mail') THEN
    RAISE EXCEPTION 'Rewards essential mail migration already applied'
      USING ERRCODE = '55000';
  END IF;

  FOREACH v_runtime IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_runtime) THEN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_runtime
        AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
        OR pg_catalog.pg_has_role(v_runtime, v_owner, 'MEMBER')
        OR pg_catalog.pg_has_role(v_runtime, v_shared_owner, 'MEMBER')
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS inherited
          WHERE inherited.rolname <> v_runtime
            AND pg_catalog.pg_has_role(v_runtime, inherited.oid, 'MEMBER')
            AND (inherited.rolsuper OR inherited.rolbypassrls OR inherited.rolcreatedb
              OR inherited.rolcreaterole OR inherited.rolreplication))
        OR pg_catalog.has_table_privilege(v_runtime, 'public.email_outbox',
          'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR pg_catalog.has_table_privilege(v_runtime, 'public.email_sends',
          'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      THEN
        RAISE EXCEPTION 'Rewards essential mail runtime privilege mismatch'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END LOOP;
END
$target$;

CREATE TABLE accqui_runtime.rewards_essential_mail (
  delivery_key text PRIMARY KEY CHECK (delivery_key ~ '^[0-9a-f]{64}$'),
  outbox_id uuid NOT NULL UNIQUE REFERENCES public.email_outbox(id),
  recipient_id uuid NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  claim_token uuid,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'sending', 'sent', 'blocked')),
  provider_message_id text CHECK (
    provider_message_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
  ),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  contract_version integer NOT NULL DEFAULT 1 CHECK (contract_version = 1),
  CONSTRAINT rewards_essential_mail_state_coherent CHECK (
    (state = 'queued' AND claim_token IS NULL AND provider_message_id IS NULL)
    OR (state IN ('sending', 'blocked') AND claim_token IS NOT NULL
      AND provider_message_id IS NULL)
    OR (state = 'sent' AND claim_token IS NOT NULL AND provider_message_id IS NOT NULL)
  )
);
CREATE INDEX rewards_essential_mail_due_idx
  ON accqui_runtime.rewards_essential_mail(created_at, outbox_id)
  WHERE state = 'queued';
CREATE INDEX rewards_essential_mail_unresolved_recipient_idx
  ON accqui_runtime.rewards_essential_mail(recipient_id)
  WHERE state IN ('queued', 'sending', 'blocked');
COMMENT ON TABLE accqui_runtime.rewards_essential_mail IS
  'Rewards essential mail contract 1; fresh server voucher occurrences only; unknown outcomes never requeued';
REVOKE ALL ON TABLE accqui_runtime.rewards_essential_mail FROM PUBLIC;
ALTER TABLE accqui_runtime.rewards_essential_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE accqui_runtime.rewards_essential_mail FORCE ROW LEVEL SECURITY;
DO $owner_policy$
BEGIN
  EXECUTE pg_catalog.format(
    'CREATE POLICY rewards_essential_mail_private_owner ON accqui_runtime.rewards_essential_mail TO %I USING (true) WITH CHECK (true)',
    current_user
  );
END
$owner_policy$;

CREATE FUNCTION accqui_runtime.messaging_rewards_essential_enqueue(
  p_key text, p_entity uuid, p_to text, p_vars jsonb, p_cutoff timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '2s'
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_to));
  v_digest text;
  v_existing accqui_runtime.rewards_essential_mail%ROWTYPE;
  v_outbox public.email_outbox%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$'
    OR p_entity IS NULL OR p_entity = '00000000-0000-0000-0000-000000000000'::uuid
    OR p_to IS NULL OR pg_catalog.octet_length(p_to) NOT BETWEEN 3 AND 254
    OR v_email !~ $email$^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$$email$
    OR v_email ~ '[[:space:]]'
    OR p_vars IS NULL OR pg_catalog.jsonb_typeof(p_vars) <> 'object'
    OR pg_catalog.octet_length(p_vars::text) > 65536
    OR p_cutoff IS NULL OR NOT pg_catalog.isfinite(p_cutoff) OR p_cutoff > v_now
  THEN
    RAISE EXCEPTION 'invalid Rewards essential enqueue' USING ERRCODE = '22023';
  END IF;

  -- Canonical jsonb binds normalized recipient, exact entity and complete vars.
  -- Cutoff is activation authority, not message content; changing it cannot
  -- mint another occurrence. The durable key must not change on a retry.
  v_digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('contractVersion', 1,
      'templateKey', 'offer-vouchers', 'entityType', 'offer_recipient',
      'entityId', p_entity, 'toEmail', v_email, 'vars', p_vars)::text, 'UTF8'
  )), 'hex');

  -- Serialize all occurrences for a recipient before the same-key lock.
  -- Refresh, a corrected address or a new resend key cannot bypass an
  -- unresolved delivery. This conservative recipient hold includes queued
  -- and stale work; only an independently confirmed sent outcome releases it.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'rewards-essential-recipient:' || p_entity::text, 0));
  -- Serialize same-key producers BEFORE writing either relation. A hash
  -- collision only serializes unrelated work; equality remains exact text.
  -- Bounded transaction lock: no network call or session lock is held here.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_key, 0));
  SELECT binding.* INTO v_existing
  FROM accqui_runtime.rewards_essential_mail AS binding
  WHERE binding.delivery_key = p_key FOR UPDATE;
  IF FOUND THEN
    IF v_existing.payload_digest <> v_digest OR v_existing.recipient_id <> p_entity THEN
      RETURN pg_catalog.jsonb_build_object('status', 'conflict');
    END IF;
    SELECT outbox.* INTO v_outbox FROM public.email_outbox AS outbox
      WHERE outbox.id = v_existing.outbox_id FOR UPDATE;
    IF NOT FOUND OR v_outbox.template_key <> 'offer-vouchers'
      OR v_outbox.entity_type IS DISTINCT FROM 'offer_recipient'
      OR v_outbox.entity_id IS DISTINCT FROM p_entity
      OR v_outbox.to_email IS DISTINCT FROM v_email
      OR v_outbox.vars IS DISTINCT FROM p_vars
      OR v_outbox.created_at IS DISTINCT FROM v_existing.created_at
      OR (v_existing.state = 'queued' AND (
        v_outbox.status <> 'queued' OR v_outbox.attempts <> 0 OR v_outbox.sent_at IS NOT NULL))
      OR (v_existing.state = 'sending' AND (
        v_outbox.status <> 'sending' OR v_outbox.attempts <> 1 OR v_outbox.sent_at IS NOT NULL))
      OR (v_existing.state = 'sent' AND (
        v_outbox.status <> 'sent' OR v_outbox.attempts <> 1 OR v_outbox.sent_at IS NULL))
      OR (v_existing.state = 'blocked' AND (
        v_outbox.status <> 'failed' OR v_outbox.attempts <> 1 OR v_outbox.sent_at IS NOT NULL))
    THEN
      -- Refusal only; no repair, resurrection or rewriting shared history.
      RETURN pg_catalog.jsonb_build_object('status', 'blocked');
    END IF;
    RETURN pg_catalog.jsonb_build_object('status', v_existing.state, 'id', v_existing.outbox_id);
  END IF;

  -- No new occurrence while a previous delivery is queued, in flight or held.
  -- There is no automatic recovery/release, including after an unknown send.
  IF EXISTS (SELECT 1 FROM accqui_runtime.rewards_essential_mail AS binding
    WHERE binding.recipient_id = p_entity
      AND binding.state IN ('queued', 'sending', 'blocked')) THEN
    RETURN pg_catalog.jsonb_build_object('status', 'blocked');
  END IF;

  v_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.email_outbox (
    id, template_key, to_email, vars, status, batch_id, entity_type, entity_id,
    attempts, scheduled_for, next_attempt_at, error, created_by, created_at, sent_at
  ) VALUES (
    v_id, 'offer-vouchers', v_email, p_vars, 'queued', pg_catalog.gen_random_uuid(),
    'offer_recipient', p_entity, 0, v_now, NULL, NULL, NULL, v_now, NULL
  );
  INSERT INTO accqui_runtime.rewards_essential_mail (
    delivery_key, outbox_id, recipient_id, payload_digest, created_at
  ) VALUES (p_key, v_id, p_entity, v_digest, v_now);
  RETURN pg_catalog.jsonb_build_object('status', 'queued', 'id', v_id);
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_rewards_essential_claim(
  p_cutoff timestamptz, p_only_key text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
  id uuid, template_key text, to_email text, vars jsonb, entity_type text,
  entity_id uuid, attempts integer, created_at timestamptz,
  scheduled_for timestamptz, claim_token uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_row record;
  v_token uuid;
BEGIN
  IF p_cutoff IS NULL OR NOT pg_catalog.isfinite(p_cutoff) OR p_cutoff > v_now
    OR (p_only_key IS NOT NULL AND p_only_key !~ '^[0-9a-f]{64}$')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25
  THEN
    RAISE EXCEPTION 'invalid Rewards essential claim' USING ERRCODE = '22023';
  END IF;

  FOR v_row IN
    SELECT binding.delivery_key, outbox.*
    FROM accqui_runtime.rewards_essential_mail AS binding
    JOIN public.email_outbox AS outbox ON outbox.id = binding.outbox_id
    WHERE binding.state = 'queued' AND binding.claim_token IS NULL
      AND binding.provider_message_id IS NULL AND binding.contract_version = 1
      AND (p_only_key IS NULL OR binding.delivery_key = p_only_key)
      AND binding.created_at >= p_cutoff
      AND binding.created_at >= v_now - interval '24 hours' AND binding.created_at <= v_now
      AND outbox.created_at = binding.created_at
      AND outbox.created_at >= p_cutoff
      AND outbox.created_at >= v_now - interval '24 hours' AND outbox.created_at <= v_now
      AND outbox.scheduled_for <= v_now AND outbox.scheduled_for >= v_now - interval '24 hours'
      AND outbox.template_key = 'offer-vouchers' AND outbox.entity_type = 'offer_recipient'
      AND outbox.entity_id IS NOT NULL
      AND outbox.entity_id = binding.recipient_id
      AND outbox.status = 'queued' AND outbox.attempts = 0 AND outbox.sent_at IS NULL
      AND outbox.next_attempt_at IS NULL AND outbox.error IS NULL
      -- Only the EXACT legacy unsubscribe is a known marketing-only choice.
      -- Hard bounces, complaints, NULL/unknown reasons block essential delivery.
      -- The separate marketing opt-out register is deliberately NOT consulted.
      -- Runtime must recheck current suppression immediately before the provider.
      AND NOT EXISTS (SELECT 1 FROM public.email_suppressions AS suppression
        WHERE suppression.email = outbox.to_email
          AND suppression.reason IS DISTINCT FROM 'unsubscribe')
      AND binding.payload_digest = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        pg_catalog.jsonb_build_object('contractVersion', 1,
          'templateKey', 'offer-vouchers', 'entityType', 'offer_recipient',
          'entityId', outbox.entity_id, 'toEmail', outbox.to_email, 'vars', outbox.vars)::text,
        'UTF8')), 'hex')
    ORDER BY outbox.scheduled_for, outbox.id
    LIMIT p_limit
    FOR UPDATE OF binding, outbox SKIP LOCKED
  LOOP
    v_token := pg_catalog.gen_random_uuid();
    UPDATE accqui_runtime.rewards_essential_mail AS binding
      SET state = 'sending', claim_token = v_token
      WHERE binding.delivery_key = v_row.delivery_key AND binding.state = 'queued';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rewards essential claim coherence failed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.email_outbox AS outbox
      SET status = 'sending', attempts = 1, next_attempt_at = v_now
      WHERE outbox.id = v_row.id AND outbox.status = 'queued' AND outbox.attempts = 0;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rewards essential claim coherence failed' USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_row.id::uuid, v_row.template_key::text,
      v_row.to_email::text, v_row.vars::jsonb, v_row.entity_type::text,
      v_row.entity_id::uuid, 1, v_row.created_at::timestamptz,
      v_row.scheduled_for::timestamptz, v_token;
  END LOOP;
  -- No stale recovery. A committed claim with an unknown provider outcome
  -- remains sending indefinitely, until independent operator reconciliation.
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_rewards_essential_settle(
  p_id uuid, p_token uuid, p_outcome text, p_provider_id text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_binding accqui_runtime.rewards_essential_mail%ROWTYPE;
  v_outbox public.email_outbox%ROWTYPE;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_id IS NULL OR p_token IS NULL OR p_outcome IS NULL
    OR p_outcome NOT IN ('sent', 'blocked')
    OR (p_outcome = 'sent' AND (p_provider_id IS NULL
      OR p_provider_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'))
    OR (p_outcome = 'blocked' AND p_provider_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'invalid Rewards essential settlement' USING ERRCODE = '22023';
  END IF;
  SELECT binding.* INTO v_binding
    FROM accqui_runtime.rewards_essential_mail AS binding
    WHERE binding.outbox_id = p_id FOR UPDATE;
  IF NOT FOUND OR v_binding.state <> 'sending'
    OR v_binding.claim_token IS DISTINCT FROM p_token THEN RETURN false; END IF;
  SELECT outbox.* INTO v_outbox FROM public.email_outbox AS outbox
    WHERE outbox.id = p_id FOR UPDATE;
  IF NOT FOUND OR v_outbox.status <> 'sending' OR v_outbox.attempts <> 1
    OR v_outbox.sent_at IS NOT NULL OR v_outbox.template_key <> 'offer-vouchers'
    OR v_outbox.entity_type IS DISTINCT FROM 'offer_recipient' OR v_outbox.entity_id IS NULL
    OR v_outbox.entity_id IS DISTINCT FROM v_binding.recipient_id
    OR v_outbox.created_at IS DISTINCT FROM v_binding.created_at
    OR v_binding.payload_digest <> pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.jsonb_build_object('contractVersion', 1,
        'templateKey', 'offer-vouchers', 'entityType', 'offer_recipient',
        'entityId', v_outbox.entity_id, 'toEmail', v_outbox.to_email, 'vars', v_outbox.vars)::text,
      'UTF8')), 'hex')
  THEN RETURN false; END IF;

  -- All three writes are one transaction. An error escapes, rolling them all
  -- back; the earlier committed claim remains sending and must NOT be resent.
  INSERT INTO public.email_sends (
    template_key, to_email, status, error, resend_id, entity_type, entity_id, created_at
  ) VALUES (
    'offer-vouchers', v_outbox.to_email,
    CASE WHEN p_outcome = 'sent' THEN 'sent' ELSE 'failed' END,
    CASE WHEN p_outcome = 'blocked' THEN 'reconciliation_required' ELSE NULL END,
    p_provider_id, 'offer_recipient', v_outbox.entity_id, v_now
  );
  UPDATE public.email_outbox AS outbox
    SET status = CASE WHEN p_outcome = 'sent' THEN 'sent' ELSE 'failed' END,
      error = CASE WHEN p_outcome = 'blocked' THEN 'reconciliation_required' ELSE NULL END,
      sent_at = CASE WHEN p_outcome = 'sent' THEN v_now ELSE NULL END,
      next_attempt_at = NULL
    WHERE outbox.id = v_binding.outbox_id;
  UPDATE accqui_runtime.rewards_essential_mail AS binding
    SET state = p_outcome, provider_message_id = p_provider_id
    WHERE binding.outbox_id = v_binding.outbox_id AND binding.claim_token = p_token;
  RETURN true;
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_rewards_essential_audit(p_cutoff timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_result jsonb;
BEGIN
  IF p_cutoff IS NULL OR NOT pg_catalog.isfinite(p_cutoff) OR p_cutoff > v_now THEN
    RAISE EXCEPTION 'invalid Rewards essential audit' USING ERRCODE = '22023';
  END IF;
  -- State counts include all owned bindings. Stale is an overlapping subset
  -- of unresolved rows, not a permission to reclaim, cancel or send them.
  SELECT pg_catalog.jsonb_build_object(
    'queued', pg_catalog.count(*) FILTER (WHERE binding.state = 'queued'),
    'sending', pg_catalog.count(*) FILTER (WHERE binding.state = 'sending'),
    'sent', pg_catalog.count(*) FILTER (WHERE binding.state = 'sent'),
    'blocked', pg_catalog.count(*) FILTER (WHERE binding.state = 'blocked'),
    'stale', pg_catalog.count(*) FILTER (WHERE binding.state IN ('queued', 'sending') AND (
      binding.created_at < p_cutoff OR binding.created_at < v_now - interval '24 hours'
      OR outbox.created_at < p_cutoff OR outbox.created_at < v_now - interval '24 hours'
      OR outbox.scheduled_for < v_now - interval '24 hours'))
  ) INTO v_result
  FROM accqui_runtime.rewards_essential_mail AS binding
  JOIN public.email_outbox AS outbox ON outbox.id = binding.outbox_id;
  RETURN v_result;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.messaging_rewards_essential_enqueue(text,uuid,text,jsonb,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_rewards_essential_claim(timestamptz,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_rewards_essential_settle(uuid,uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_rewards_essential_audit(timestamptz) FROM PUBLIC;
DO $grants$
DECLARE v_runtime text; v_signature text; v_owner oid;
BEGIN
  SELECT oid INTO v_owner FROM pg_catalog.pg_roles WHERE rolname = current_user;
  FOREACH v_runtime IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_runtime) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON TABLE accqui_runtime.rewards_essential_mail FROM %I', v_runtime);
      FOREACH v_signature IN ARRAY ARRAY[
        'accqui_runtime.messaging_rewards_essential_enqueue(text,uuid,text,jsonb,timestamptz)',
        'accqui_runtime.messaging_rewards_essential_claim(timestamptz,text,integer)',
        'accqui_runtime.messaging_rewards_essential_settle(uuid,uuid,text,text)',
        'accqui_runtime.messaging_rewards_essential_audit(timestamptz)'
      ] LOOP
        EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I', v_signature, v_runtime);
      END LOOP;
    END IF;
  END LOOP;
  -- ALTER DEFAULT PRIVILEGES elsewhere must not silently widen this contract.
  -- Refuse such a baseline; do not repair unrelated role/default permissions.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class AS relation,
      LATERAL pg_catalog.aclexplode(COALESCE(relation.relacl,
        pg_catalog.acldefault('r', relation.relowner))) AS acl
    WHERE relation.oid = 'accqui_runtime.rewards_essential_mail'::regclass
      AND acl.grantee <> v_owner
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS routine,
      LATERAL pg_catalog.aclexplode(COALESCE(routine.proacl,
        pg_catalog.acldefault('f', routine.proowner))) AS acl
    WHERE routine.oid IN (
      'accqui_runtime.messaging_rewards_essential_enqueue(text,uuid,text,jsonb,timestamptz)'::regprocedure,
      'accqui_runtime.messaging_rewards_essential_claim(timestamptz,text,integer)'::regprocedure,
      'accqui_runtime.messaging_rewards_essential_settle(uuid,uuid,text,text)'::regprocedure,
      'accqui_runtime.messaging_rewards_essential_audit(timestamptz)'::regprocedure
    ) AND (acl.privilege_type <> 'EXECUTE' OR acl.grantee NOT IN (
      SELECT role.oid FROM pg_catalog.pg_roles AS role
      WHERE role.rolname IN (current_user,
        'accqui-platform-runtime-stg@accqui-rewards-production.iam',
        'accqui-platform-runtime-prod@accqui-rewards-production.iam')
    ))
  ) THEN
    RAISE EXCEPTION 'Rewards essential mail unexpected default grant'
      USING ERRCODE = '42501';
  END IF;
END
$grants$;

-- Immutable v1 artifact: runner must verify the reviewed file SHA-256 before
-- application. Existing registry shape is unchanged; a rerun is refused above.
INSERT INTO accqui_runtime.schema_migrations(migration_key)
VALUES ('messaging/008_rewards_essential_mail');
COMMIT;

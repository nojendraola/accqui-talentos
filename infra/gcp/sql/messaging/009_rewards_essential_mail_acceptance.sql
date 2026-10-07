\set ON_ERROR_STOP on

-- Rollback-only, synthetic SQL acceptance for contract 1. No provider call.
-- Every claim is bound to a random fixture key: never drain a live cohort.
-- This is NOT a migration and must not be entered in schema_migrations.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      'accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
    OR NOT EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
      WHERE migration_key = 'messaging/008_rewards_essential_mail')
  THEN
    RAISE EXCEPTION 'Rewards essential acceptance target mismatch' USING ERRCODE = '42501';
  END IF;
END
$target$;

DO $privileges$
DECLARE
  v_runtime text;
  v_signature text;
  v_oid oid;
  v_owner oid := (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'accqui_runtime.rewards_essential_mail'::regclass
      AND relowner = v_owner AND relrowsecurity AND relforcerowsecurity)
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_policy
      WHERE polrelid = 'accqui_runtime.rewards_essential_mail'::regclass
        AND polroles = ARRAY[v_owner] AND polpermissive) <> 1
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_policy
      WHERE polrelid = 'accqui_runtime.rewards_essential_mail'::regclass) <> 1
  THEN RAISE EXCEPTION 'Rewards essential owner RLS mismatch'; END IF;

  FOREACH v_signature IN ARRAY ARRAY[
    'accqui_runtime.messaging_rewards_essential_enqueue(text,uuid,text,jsonb,timestamptz)',
    'accqui_runtime.messaging_rewards_essential_claim(timestamptz,text,integer)',
    'accqui_runtime.messaging_rewards_essential_settle(uuid,uuid,text,text)',
    'accqui_runtime.messaging_rewards_essential_audit(timestamptz)'
  ] LOOP
    v_oid := pg_catalog.to_regprocedure(v_signature);
    IF v_oid IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid = v_oid AND prosecdef AND proowner = v_owner
        AND 'search_path=""' = ANY(proconfig))
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS routine,
        LATERAL pg_catalog.aclexplode(COALESCE(routine.proacl,
          pg_catalog.acldefault('f', routine.proowner))) AS acl
        WHERE routine.oid = v_oid AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE')
    THEN RAISE EXCEPTION 'Rewards essential routine ACL mismatch'; END IF;
    FOREACH v_runtime IN ARRAY ARRAY[
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    ] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_runtime) THEN
        IF NOT pg_catalog.has_function_privilege(v_runtime, v_oid, 'EXECUTE')
          OR NOT pg_catalog.has_schema_privilege(v_runtime, 'accqui_runtime', 'USAGE')
          OR pg_catalog.has_table_privilege(v_runtime, 'accqui_runtime.rewards_essential_mail',
            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR pg_catalog.has_table_privilege(v_runtime, 'public.email_outbox',
            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR pg_catalog.has_table_privilege(v_runtime, 'public.email_sends',
            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR pg_catalog.pg_has_role(v_runtime, v_owner, 'MEMBER')
        THEN RAISE EXCEPTION 'Rewards essential runtime is not execute-only'; END IF;
      END IF;
    END LOOP;
  END LOOP;
END
$privileges$;

DO $matrix$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_cutoff timestamptz := v_now - interval '1 minute';
  v_entity uuid := pg_catalog.gen_random_uuid();
  v_historical uuid[] := ARRAY[pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()];
  v_snapshot jsonb;
  v_key text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_unknown text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_stale text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_bad_scheduled text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_tamper text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_blocked text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_unbound text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_key_resend text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
  v_entity_tamper uuid := pg_catalog.gen_random_uuid();
  v_entity_blocked uuid := pg_catalog.gen_random_uuid();
  v_suppression_key text;
  v_suppression_email text;
  v_suppression_reason text;
  v_vars jsonb := '{"fullName":"Synthetic TEST","vouchers":[]}'::jsonb;
  v_result jsonb;
  v_replay jsonb;
  v_claim record;
  v_unknown record;
  v_blocked record;
  v_id uuid;
  v_count bigint;
  v_before jsonb;
  v_after jsonb;
  v_invalid text;
  v_invalid_cutoff timestamptz;
BEGIN
  -- Matching template/entity alone cannot admit an imported/unbound row.
  -- Careers and promotional fixtures are data only: no existing producer runs.
  INSERT INTO public.email_outbox (
    id, template_key, to_email, vars, batch_id, entity_type, entity_id,
    scheduled_for, created_at
  ) VALUES
    (v_historical[1], 'offer-vouchers', 'historical@example.invalid', v_vars,
      pg_catalog.gen_random_uuid(), 'offer_recipient', v_entity,
      v_now - interval '30 hours', v_now - interval '30 hours'),
    (v_historical[2], 'waitlist-welcome', 'careers@example.invalid', v_vars,
      pg_catalog.gen_random_uuid(), 'waitlist', v_entity, v_now, v_now),
    (v_historical[3], 'rewards-promotion-v1', 'marketing@example.invalid', v_vars,
      pg_catalog.gen_random_uuid(), 'rewards_campaign', v_entity, v_now, v_now),
    (v_historical[4], 'offer-vouchers', 'unbound@example.invalid', v_vars,
      pg_catalog.gen_random_uuid(), 'offer_recipient', v_entity, v_now, v_now);
  SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(outbox) ORDER BY outbox.id)
    INTO v_snapshot FROM public.email_outbox AS outbox WHERE outbox.id = ANY(v_historical);
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_unbound, 25);
  IF v_count <> 0 THEN RAISE EXCEPTION 'unbound historical cohort was admitted'; END IF;

  v_before := accqui_runtime.messaging_rewards_essential_audit(v_cutoff);
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_before)) <> 5
    OR NOT (v_before ?& ARRAY['queued','sending','sent','blocked','stale']) THEN
    RAISE EXCEPTION 'aggregate audit shape mismatch';
  END IF;
  FOR v_invalid_cutoff IN SELECT unnest(ARRAY[NULL::timestamptz,
    'infinity'::timestamptz, '-infinity'::timestamptz, v_now + interval '1 day']) LOOP
    BEGIN
      PERFORM accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
        'synthetic@example.invalid', v_vars, v_invalid_cutoff);
      RAISE EXCEPTION 'invalid cutoff accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
      PERFORM accqui_runtime.messaging_rewards_essential_claim(v_invalid_cutoff, v_key, 1);
      RAISE EXCEPTION 'invalid claim cutoff accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
      PERFORM accqui_runtime.messaging_rewards_essential_audit(v_invalid_cutoff);
      RAISE EXCEPTION 'invalid audit cutoff accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  FOREACH v_invalid IN ARRAY ARRAY[NULL::text, '', 'bad', repeat('F',64), repeat('a',65)] LOOP
    BEGIN
      PERFORM accqui_runtime.messaging_rewards_essential_enqueue(v_invalid, v_entity,
        'synthetic@example.invalid', v_vars, v_cutoff);
      RAISE EXCEPTION 'invalid key accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    IF v_invalid IS NOT NULL THEN
      BEGIN
        PERFORM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_invalid, 1);
        RAISE EXCEPTION 'invalid only-key accepted';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END IF;
  END LOOP;
  FOREACH v_invalid IN ARRAY ARRAY[NULL::text, '', 'a@@example.invalid',
    E'a\n@example.invalid', 'a@localhost', repeat('a',255)] LOOP
    BEGIN
      PERFORM accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
        v_invalid, v_vars, v_cutoff);
      RAISE EXCEPTION 'invalid recipient accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_enqueue(v_key, NULL,
      'synthetic@example.invalid', v_vars, v_cutoff);
    RAISE EXCEPTION 'missing entity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
      'synthetic@example.invalid', '[]'::jsonb, v_cutoff);
    RAISE EXCEPTION 'non-object payload accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key, NULL);
    RAISE EXCEPTION 'unbounded claim accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key, 26);
    RAISE EXCEPTION 'oversized claim accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
    '  Synthetic@Example.Invalid  ', v_vars, v_cutoff);
  v_id := (v_result->>'id')::uuid;
  IF v_result->>'status' <> 'queued' OR v_id IS NULL THEN
    RAISE EXCEPTION 'fresh atomic enqueue failed'; END IF;
  v_replay := accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
    'synthetic@example.invalid', v_vars, v_cutoff);
  IF v_replay IS DISTINCT FROM v_result OR (SELECT pg_catalog.count(*)
    FROM accqui_runtime.rewards_essential_mail WHERE delivery_key = v_key) <> 1
    OR (SELECT pg_catalog.count(*) FROM public.email_outbox WHERE id = v_id) <> 1 THEN
    RAISE EXCEPTION 'same-key replay created duplicate'; END IF;
  IF (accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
      'other@example.invalid', v_vars, v_cutoff)->>'status') <> 'conflict'
    OR (accqui_runtime.messaging_rewards_essential_enqueue(v_key, pg_catalog.gen_random_uuid(),
      'synthetic@example.invalid', v_vars, v_cutoff)->>'status') <> 'conflict'
    OR (accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
      'synthetic@example.invalid', '{"changed":true}'::jsonb, v_cutoff)->>'status') <> 'conflict'
  THEN RAISE EXCEPTION 'same-key payload conflict was admitted'; END IF;
  IF (accqui_runtime.messaging_rewards_essential_enqueue(v_key_resend, v_entity,
    'corrected@example.invalid', v_vars, v_cutoff)->>'status') <> 'blocked'
    OR EXISTS (SELECT 1 FROM accqui_runtime.rewards_essential_mail WHERE delivery_key = v_key_resend) THEN
    RAISE EXCEPTION 'new key bypassed queued recipient hold'; END IF;

  -- A changed activation cutoff cannot make older queued work eligible.
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(pg_catalog.clock_timestamp(), v_key, 1);
  IF v_count <> 0 THEN RAISE EXCEPTION 'pre-activation row was admitted'; END IF;
  SELECT * INTO v_claim FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key, 1);
  IF NOT FOUND OR v_claim.id <> v_id OR v_claim.attempts <> 1 OR v_claim.claim_token IS NULL
    OR v_claim.template_key <> 'offer-vouchers' OR v_claim.entity_type <> 'offer_recipient'
    OR v_claim.to_email <> 'synthetic@example.invalid' THEN
    RAISE EXCEPTION 'exact fixture claim failed'; END IF;
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key, 1);
  IF v_count <> 0 THEN RAISE EXCEPTION 'claim replay was admitted'; END IF;
  IF accqui_runtime.messaging_rewards_essential_settle(v_id, pg_catalog.gen_random_uuid(),
    'sent', 'synthetic-provider-1') THEN RAISE EXCEPTION 'wrong nonce settled'; END IF;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_settle(v_id, v_claim.claim_token, 'sent', NULL);
    RAISE EXCEPTION 'missing provider id accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF NOT accqui_runtime.messaging_rewards_essential_settle(v_id, v_claim.claim_token,
    'sent', 'synthetic-provider-1') THEN RAISE EXCEPTION 'valid settlement failed'; END IF;
  IF accqui_runtime.messaging_rewards_essential_settle(v_id, v_claim.claim_token,
    'sent', 'synthetic-provider-1') THEN RAISE EXCEPTION 'settlement replay logged twice'; END IF;
  IF (accqui_runtime.messaging_rewards_essential_enqueue(v_key, v_entity,
    'synthetic@example.invalid', v_vars, v_cutoff)->>'status') <> 'sent' THEN
    RAISE EXCEPTION 'durable sent replay lost'; END IF;
  SELECT pg_catalog.count(*) INTO v_count FROM public.email_sends
    WHERE resend_id = 'synthetic-provider-1' AND entity_id = v_entity;
  IF v_count <> 1 THEN RAISE EXCEPTION 'atomic delivery evidence mismatch'; END IF;

  -- Lost provider result/bookkeeping has no recovery or automatic requeue.
  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key_unknown, v_entity,
    'unknown@example.invalid', v_vars, v_cutoff);
  SELECT * INTO v_unknown FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_unknown, 1);
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown-outcome fixture not claimed'; END IF;
  UPDATE public.email_outbox SET next_attempt_at = v_now - interval '2 days'
    WHERE id = v_unknown.id;
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_unknown, 1);
  IF v_count <> 0 OR (accqui_runtime.messaging_rewards_essential_enqueue(v_key_unknown, v_entity,
    'unknown@example.invalid', v_vars, v_cutoff)->>'status') <> 'sending' THEN
    RAISE EXCEPTION 'unknown sending outcome was retried'; END IF;
  IF (accqui_runtime.messaging_rewards_essential_enqueue(v_key_resend, v_entity,
    'corrected@example.invalid', v_vars, v_cutoff)->>'status') <> 'blocked'
    OR EXISTS (SELECT 1 FROM accqui_runtime.rewards_essential_mail WHERE delivery_key = v_key_resend) THEN
    RAISE EXCEPTION 'new key bypassed unknown recipient hold'; END IF;

  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key_stale, pg_catalog.gen_random_uuid(),
    'stale@example.invalid', v_vars, v_cutoff);
  UPDATE public.email_outbox SET created_at = v_now - interval '25 hours',
    scheduled_for = v_now - interval '25 hours' WHERE id = (v_result->>'id')::uuid;
  UPDATE accqui_runtime.rewards_essential_mail SET created_at = v_now - interval '25 hours'
    WHERE delivery_key = v_key_stale;
  SELECT pg_catalog.count(*) INTO v_count FROM accqui_runtime.messaging_rewards_essential_claim(
    v_now - interval '3 days', v_key_stale, 1);
  IF v_count <> 0 THEN RAISE EXCEPTION 'stale row admitted by relaxed cutoff'; END IF;
  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key_bad_scheduled, pg_catalog.gen_random_uuid(),
    'schedule@example.invalid', v_vars, v_cutoff);
  UPDATE public.email_outbox SET scheduled_for = v_now - interval '25 hours'
    WHERE id = (v_result->>'id')::uuid;
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_bad_scheduled, 1);
  IF v_count <> 0 THEN RAISE EXCEPTION 'stale schedule admitted'; END IF;

  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key_tamper, v_entity_tamper,
    'tamper@example.invalid', v_vars, v_cutoff);
  UPDATE public.email_outbox SET vars = '{"changed":true}'::jsonb
    WHERE id = (v_result->>'id')::uuid;
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_tamper, 1);
  IF v_count <> 0 OR (accqui_runtime.messaging_rewards_essential_enqueue(v_key_tamper, v_entity_tamper,
    'tamper@example.invalid', v_vars, v_cutoff)->>'status') <> 'blocked' THEN
    RAISE EXCEPTION 'payload drift admitted or repaired'; END IF;

  v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_key_blocked, v_entity_blocked,
    'blocked@example.invalid', v_vars, v_cutoff);
  SELECT * INTO v_blocked FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_blocked, 1);
  IF NOT FOUND THEN RAISE EXCEPTION 'blocked fixture not claimed'; END IF;
  BEGIN
    PERFORM accqui_runtime.messaging_rewards_essential_settle(v_blocked.id,
      v_blocked.claim_token, 'blocked', 'not-allowed');
    RAISE EXCEPTION 'blocked provider id accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF NOT accqui_runtime.messaging_rewards_essential_settle(v_blocked.id,
    v_blocked.claim_token, 'blocked', NULL) THEN RAISE EXCEPTION 'blocked settlement failed'; END IF;
  SELECT pg_catalog.count(*) INTO v_count
    FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_key_blocked, 1);
  IF v_count <> 0 OR (accqui_runtime.messaging_rewards_essential_enqueue(v_key_blocked, v_entity_blocked,
    'blocked@example.invalid', v_vars, v_cutoff)->>'status') <> 'blocked' THEN
    RAISE EXCEPTION 'blocked outcome was retried'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.email_outbox WHERE id = v_blocked.id
    AND status = 'failed' AND error = 'reconciliation_required' AND attempts = 1)
    OR NOT EXISTS (SELECT 1 FROM public.email_sends WHERE entity_id = v_entity_blocked
      AND to_email = 'blocked@example.invalid' AND status = 'failed'
      AND error = 'reconciliation_required' AND resend_id IS NULL) THEN
    RAISE EXCEPTION 'blocked safe evidence mismatch'; END IF;
  IF (accqui_runtime.messaging_rewards_essential_enqueue(v_key_resend, v_entity_blocked,
    'corrected@example.invalid', v_vars, v_cutoff)->>'status') <> 'blocked'
    OR EXISTS (SELECT 1 FROM accqui_runtime.rewards_essential_mail WHERE delivery_key = v_key_resend) THEN
    RAISE EXCEPTION 'new key bypassed blocked recipient hold'; END IF;

  v_after := accqui_runtime.messaging_rewards_essential_audit(v_cutoff);
  IF (v_after->>'queued')::bigint <> (v_before->>'queued')::bigint + 3
    OR (v_after->>'sending')::bigint <> (v_before->>'sending')::bigint + 1
    OR (v_after->>'sent')::bigint <> (v_before->>'sent')::bigint + 1
    OR (v_after->>'blocked')::bigint <> (v_before->>'blocked')::bigint + 1
    OR (v_after->>'stale')::bigint < (v_before->>'stale')::bigint + 2 THEN
    RAISE EXCEPTION 'aggregate-only audit counts mismatch'; END IF;
  IF v_snapshot IS DISTINCT FROM (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(outbox)
    ORDER BY outbox.id) FROM public.email_outbox AS outbox WHERE outbox.id = ANY(v_historical))
    OR EXISTS (SELECT 1 FROM accqui_runtime.rewards_essential_mail
      WHERE outbox_id = ANY(v_historical))
  THEN RAISE EXCEPTION 'historical Careers or marketing fixture changed'; END IF;

  -- Fresh, own-binding suppression fixtures only. No existing contact is used.
  -- Exact unsubscribe remains marketing-only; unknown variants stay hard blocks.
  FOREACH v_suppression_reason IN ARRAY ARRAY[
    'hard_bounce', 'complaint', 'unknown', 'Unsubscribe', 'unsubscribe'
  ] LOOP
    v_suppression_key := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex');
    v_suppression_email := pg_catalog.gen_random_uuid()::text || '@example.invalid';
    INSERT INTO public.email_suppressions(email, reason, source)
      VALUES (v_suppression_email, v_suppression_reason, 'synthetic-rollback-only');
    v_result := accqui_runtime.messaging_rewards_essential_enqueue(v_suppression_key,
      pg_catalog.gen_random_uuid(), v_suppression_email, v_vars, v_cutoff);
    SELECT pg_catalog.count(*) INTO v_count
      FROM accqui_runtime.messaging_rewards_essential_claim(v_cutoff, v_suppression_key, 1);
    IF v_count <> (CASE WHEN v_suppression_reason = 'unsubscribe' THEN 1 ELSE 0 END) THEN
      RAISE EXCEPTION 'hard versus marketing-only suppression mismatch';
    END IF;
  END LOOP;
END
$matrix$;

ROLLBACK;

\set ON_ERROR_STOP on

-- Rollback-only acceptance. No recipient, suppression or notification fixture
-- survives this transaction.

BEGIN;

DO $privileges$
DECLARE
  runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role) THEN
      IF has_table_privilege(runtime_role, 'public.email_outbox', 'SELECT')
        OR has_table_privilege(runtime_role, 'public.email_outbox', 'INSERT')
        OR has_table_privilege(runtime_role, 'public.email_sends', 'SELECT')
        OR has_table_privilege(runtime_role, 'public.notifications', 'SELECT')
      THEN
        RAISE EXCEPTION 'runtime role % has forbidden direct messaging table access', runtime_role;
      END IF;
      IF NOT has_function_privilege(
        runtime_role,
        'accqui_runtime.messaging_claim_due(timestamptz,timestamptz,integer)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'runtime role % lacks messaging function execution', runtime_role;
      END IF;
    END IF;
  END LOOP;
END
$privileges$;

DO $matrix$
DECLARE
  v_batch uuid := gen_random_uuid();
  -- Keep this check independent of the wider platform-user migration. The
  -- notification contract accepts a verified UID from trusted runtime code;
  -- this synthetic value exists only inside the rollback-only transaction.
  v_user uuid := '11111111-1111-4111-8111-111111111111';
  v_notification uuid;
  v_count integer;
  v_recovered integer;
  v_claimed uuid;
  v_baseline_unread integer;
  v_unread integer;
BEGIN
  SELECT pg_catalog.count(*)::integer INTO v_baseline_unread
  FROM public.notifications AS notification
  WHERE notification.user_id = v_user AND notification.read_at IS NULL;

  SELECT accqui_runtime.messaging_enqueue_batch(
    v_batch,
    'waitlist-welcome',
    '[{"to_email":"acceptance@example.invalid","vars":{"fullName":"Acceptance"}}]'::jsonb,
    NULL,
    pg_catalog.now() - interval '1 minute'
  ) INTO v_count;
  IF v_count <> 1 THEN RAISE EXCEPTION 'batch enqueue mismatch'; END IF;

  SELECT recovered_count, id INTO v_recovered, v_claimed
  FROM accqui_runtime.messaging_claim_due(
    pg_catalog.now(),
    pg_catalog.now() - interval '15 minutes',
    25
  )
  WHERE id IS NOT NULL
  LIMIT 1;
  IF v_recovered <> 0 OR v_claimed IS NULL THEN
    RAISE EXCEPTION 'atomic claim mismatch';
  END IF;
  IF NOT accqui_runtime.messaging_update_outbox(
    v_claimed, 'sent', 0, NULL, NULL, pg_catalog.now()
  ) THEN
    RAISE EXCEPTION 'outbox completion mismatch';
  END IF;

  PERFORM accqui_runtime.messaging_record_send(
    'waitlist-welcome', 'acceptance@example.invalid', 'sent', NULL,
    'acceptance-provider-id', 'waitlist', gen_random_uuid()
  );
  PERFORM accqui_runtime.messaging_suppress_email(
    ' ACCEPTANCE@EXAMPLE.INVALID ', 'acceptance', 'acceptance'
  );
  IF NOT accqui_runtime.messaging_is_suppressed('acceptance@example.invalid') THEN
    RAISE EXCEPTION 'suppression normalization mismatch';
  END IF;

  SELECT accqui_runtime.messaging_create_notification(
    v_user, 'acceptance', 'Acceptance notification', NULL, '/'
  ) INTO v_notification;
  SELECT snapshot.unread_count INTO v_unread
  FROM accqui_runtime.messaging_notification_snapshot(v_user, 10) AS snapshot;
  IF v_unread <> v_baseline_unread + 1 THEN
    RAISE EXCEPTION 'notification unread mismatch';
  END IF;
  IF NOT accqui_runtime.messaging_mark_notification_read(v_user, v_notification) THEN
    RAISE EXCEPTION 'notification ownership update mismatch';
  END IF;
  IF accqui_runtime.messaging_mark_notification_read(gen_random_uuid(), v_notification) THEN
    RAISE EXCEPTION 'wrong-user notification update succeeded';
  END IF;
  SELECT snapshot.unread_count INTO v_unread
  FROM accqui_runtime.messaging_notification_snapshot(v_user, 10) AS snapshot;
  IF v_unread <> v_baseline_unread THEN
    RAISE EXCEPTION 'notification read settlement mismatch';
  END IF;
END
$matrix$;

ROLLBACK;

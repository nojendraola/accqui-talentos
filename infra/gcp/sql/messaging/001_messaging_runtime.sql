\set ON_ERROR_STOP on

-- Provider-neutral email outbox, delivery evidence, suppression, template
-- overrides and in-app notifications for the GCP platform database.
-- The application login role receives EXECUTE only; it cannot read recipient
-- addresses, template bodies or notification rows directly.

BEGIN;

DO $target$
DECLARE
  expected_migration_role text;
BEGIN
  expected_migration_role := CASE pg_catalog.current_database()
    WHEN 'accqui_platform' THEN CASE session_user
      WHEN 'accqui-platform-migrate-stg@accqui-rewards-production.iam'
        THEN 'accqui-platform-migrate-stg@accqui-rewards-production.iam'
      WHEN 'accqui-platform-migrate-prod@accqui-rewards-production.iam'
        THEN 'accqui-platform-migrate-prod@accqui-rewards-production.iam'
      ELSE NULL
    END
    ELSE NULL
  END;

  IF expected_migration_role IS NULL
    OR current_user <> expected_migration_role
    OR pg_catalog.to_regnamespace('accqui_runtime') IS NULL
    OR pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
  THEN
    RAISE EXCEPTION 'messaging migration target mismatch'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

CREATE TABLE IF NOT EXISTS public.email_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL,
  to_email text NOT NULL,
  status text NOT NULL CHECK (
    status IN ('sent', 'failed', 'skipped_disabled', 'skipped_no_key')
  ),
  error text,
  resend_id text,
  entity_type text,
  entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key text NOT NULL,
  to_email text NOT NULL,
  vars jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')
  ),
  batch_id uuid NOT NULL,
  entity_type text,
  entity_id uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz,
  error text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email text PRIMARY KEY,
  reason text NOT NULL,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_suppressions_normalized_email CHECK (
    email = pg_catalog.lower(pg_catalog.btrim(email)) AND email <> ''
  )
);

CREATE TABLE IF NOT EXISTS public.email_template_overrides (
  template_key text PRIMARY KEY,
  subject text,
  text_body text,
  html_body text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  disabled boolean NOT NULL DEFAULT false
);

ALTER TABLE public.email_template_overrides
  ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  url text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_sends_status_created_idx
  ON public.email_sends (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS email_sends_entity_created_idx
  ON public.email_sends (entity_type, entity_id, created_at DESC)
  WHERE entity_type IS NOT NULL AND entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_outbox_due_idx
  ON public.email_outbox (scheduled_for, next_attempt_at, id)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS email_outbox_stuck_idx
  ON public.email_outbox (next_attempt_at, id)
  WHERE status = 'sending';
CREATE INDEX IF NOT EXISTS email_outbox_batch_queued_idx
  ON public.email_outbox (batch_id, id)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS notifications_user_created_idx
  ON public.notifications (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON public.notifications (user_id, created_at DESC, id DESC)
  WHERE read_at IS NULL;

REVOKE ALL ON TABLE
  public.email_sends,
  public.email_outbox,
  public.email_suppressions,
  public.email_template_overrides,
  public.notifications
FROM PUBLIC;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_enqueue_batch(
  p_batch_id uuid,
  p_template_key text,
  p_recipients jsonb,
  p_created_by uuid,
  p_scheduled_for timestamptz
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_batch_id IS NULL OR pg_catalog.btrim(p_template_key) = ''
    OR p_scheduled_for IS NULL OR pg_catalog.jsonb_typeof(p_recipients) <> 'array'
  THEN
    RAISE EXCEPTION 'invalid email batch' USING ERRCODE = '22023';
  END IF;

  WITH recipients AS (
    SELECT *
    FROM pg_catalog.jsonb_to_recordset(p_recipients) AS recipient(
      to_email text,
      vars jsonb,
      entity_type text,
      entity_id uuid
    )
  ), inserted AS (
    INSERT INTO public.email_outbox (
      template_key, to_email, vars, status, batch_id, entity_type, entity_id,
      scheduled_for, created_by
    )
    SELECT
      p_template_key,
      pg_catalog.lower(pg_catalog.btrim(recipient.to_email)),
      COALESCE(recipient.vars, '{}'::jsonb),
      'queued',
      p_batch_id,
      recipient.entity_type,
      recipient.entity_id,
      p_scheduled_for,
      p_created_by
    FROM recipients AS recipient
    WHERE pg_catalog.btrim(COALESCE(recipient.to_email, '')) <> ''
    RETURNING 1
  )
  SELECT pg_catalog.count(*)::integer INTO v_count FROM inserted;

  IF v_count <> pg_catalog.jsonb_array_length(p_recipients) THEN
    RAISE EXCEPTION 'email batch contains an invalid recipient'
      USING ERRCODE = '22023';
  END IF;
  RETURN v_count;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_cancel_batch(p_batch_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.email_outbox
  SET status = 'cancelled'
  WHERE batch_id = p_batch_id AND status = 'queued';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_claim_due(
  p_now timestamptz,
  p_stuck_before timestamptz,
  p_limit integer
)
RETURNS TABLE (
  recovered_count integer,
  id uuid,
  template_key text,
  to_email text,
  vars jsonb,
  entity_type text,
  entity_id uuid,
  attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_recovered integer;
BEGIN
  IF p_now IS NULL OR p_stuck_before IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid outbox claim' USING ERRCODE = '22023';
  END IF;

  UPDATE public.email_outbox AS outbox
  SET status = 'queued'
  WHERE outbox.status = 'sending'
    AND (outbox.next_attempt_at IS NULL OR outbox.next_attempt_at < p_stuck_before);
  GET DIAGNOSTICS v_recovered = ROW_COUNT;

  RETURN QUERY
  WITH candidates AS (
    SELECT outbox.id
    FROM public.email_outbox AS outbox
    WHERE outbox.status = 'queued'
      AND outbox.scheduled_for <= p_now
      AND (outbox.next_attempt_at IS NULL OR outbox.next_attempt_at <= p_now)
    ORDER BY outbox.scheduled_for, outbox.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.email_outbox AS outbox
    SET status = 'sending', next_attempt_at = p_now
    FROM candidates
    WHERE outbox.id = candidates.id
    RETURNING
      outbox.id,
      outbox.template_key,
      outbox.to_email,
      outbox.vars,
      outbox.entity_type,
      outbox.entity_id,
      outbox.attempts
  )
  SELECT
    v_recovered,
    claimed.id,
    claimed.template_key,
    claimed.to_email,
    claimed.vars,
    claimed.entity_type,
    claimed.entity_id,
    claimed.attempts
  FROM claimed;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      v_recovered,
      NULL::uuid,
      NULL::text,
      NULL::text,
      NULL::jsonb,
      NULL::text,
      NULL::uuid,
      NULL::integer;
  END IF;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_update_outbox(
  p_id uuid,
  p_status text,
  p_attempts integer,
  p_next_attempt_at timestamptz,
  p_error text,
  p_sent_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_status NOT IN ('queued', 'sending', 'sent', 'failed', 'cancelled')
    OR (p_attempts IS NOT NULL AND p_attempts < 0)
  THEN
    RAISE EXCEPTION 'invalid outbox update' USING ERRCODE = '22023';
  END IF;

  UPDATE public.email_outbox AS outbox
  SET
    status = p_status,
    attempts = COALESCE(p_attempts, outbox.attempts),
    next_attempt_at = CASE
      WHEN p_status = 'queued' THEN p_next_attempt_at
      ELSE outbox.next_attempt_at
    END,
    error = p_error,
    sent_at = CASE WHEN p_status = 'sent' THEN p_sent_at ELSE outbox.sent_at END
  WHERE outbox.id = p_id AND outbox.status = 'sending';
  RETURN FOUND;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_record_send(
  p_template_key text,
  p_to_email text,
  p_status text,
  p_error text,
  p_resend_id text,
  p_entity_type text,
  p_entity_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.email_sends (
    template_key, to_email, status, error, resend_id, entity_type, entity_id
  ) VALUES (
    p_template_key,
    pg_catalog.lower(pg_catalog.btrim(p_to_email)),
    p_status,
    p_error,
    p_resend_id,
    p_entity_type,
    p_entity_id
  ) RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_template_override(p_template_key text)
RETURNS TABLE (
  subject text,
  text_body text,
  html_body text,
  disabled boolean,
  updated_at timestamptz,
  updated_by uuid
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT
    override.subject,
    override.text_body,
    override.html_body,
    override.disabled,
    override.updated_at,
    override.updated_by
  FROM public.email_template_overrides AS override
  WHERE override.template_key = p_template_key
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_save_template_override(
  p_template_key text,
  p_subject text,
  p_text_body text,
  p_html_body text,
  p_disabled boolean,
  p_updated_by uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  INSERT INTO public.email_template_overrides (
    template_key, subject, text_body, html_body, disabled, updated_by, updated_at
  ) VALUES (
    p_template_key, p_subject, p_text_body, p_html_body, p_disabled,
    p_updated_by, pg_catalog.now()
  )
  ON CONFLICT (template_key) DO UPDATE SET
    subject = EXCLUDED.subject,
    text_body = EXCLUDED.text_body,
    html_body = EXCLUDED.html_body,
    disabled = EXCLUDED.disabled,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_delete_template_override(
  p_template_key text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  DELETE FROM public.email_template_overrides AS override
  WHERE override.template_key = p_template_key;
  RETURN FOUND;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_paused_template_keys()
RETURNS TABLE (template_key text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT override.template_key
  FROM public.email_template_overrides AS override
  WHERE override.disabled
  ORDER BY override.template_key;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_list_sends(
  p_statuses text[],
  p_template_key text,
  p_entity_type text,
  p_entity_ids uuid[],
  p_limit integer
)
RETURNS TABLE (
  id uuid,
  template_key text,
  to_email text,
  status text,
  error text,
  entity_type text,
  entity_id uuid,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
BEGIN
  IF p_limit < 1 OR p_limit > 20000 THEN
    RAISE EXCEPTION 'invalid send list limit' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT
    send.id,
    send.template_key,
    send.to_email,
    send.status,
    send.error,
    send.entity_type,
    send.entity_id,
    send.created_at
  FROM public.email_sends AS send
  WHERE (p_statuses IS NULL OR send.status = ANY(p_statuses))
    AND (p_template_key IS NULL OR send.template_key = p_template_key)
    AND (p_entity_type IS NULL OR send.entity_type = p_entity_type)
    AND (p_entity_ids IS NULL OR send.entity_id = ANY(p_entity_ids))
  ORDER BY send.created_at DESC, send.id DESC
  LIMIT p_limit;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_list_active_outbox(p_limit integer)
RETURNS TABLE (batch_id uuid, status text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
BEGIN
  IF p_limit < 1 OR p_limit > 10000 THEN
    RAISE EXCEPTION 'invalid outbox list limit' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT outbox.batch_id, outbox.status, outbox.created_at
  FROM public.email_outbox AS outbox
  WHERE outbox.status IN ('queued', 'sending', 'failed')
  ORDER BY outbox.created_at, outbox.id
  LIMIT p_limit;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_count_outbox(p_status text)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT pg_catalog.count(*)::integer
  FROM public.email_outbox AS outbox
  WHERE outbox.status = p_status;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_suppress_email(
  p_email text,
  p_reason text,
  p_source text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  INSERT INTO public.email_suppressions (email, reason, source)
  VALUES (
    pg_catalog.lower(pg_catalog.btrim(p_email)),
    p_reason,
    p_source
  )
  ON CONFLICT (email) DO NOTHING;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_is_suppressed(p_email text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.email_suppressions AS suppression
    WHERE suppression.email = pg_catalog.lower(pg_catalog.btrim(p_email))
  );
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_list_suppressions(
  p_emails text[],
  p_limit integer
)
RETURNS TABLE (email text)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
BEGIN
  IF p_limit < 1 OR p_limit > 20000 THEN
    RAISE EXCEPTION 'invalid suppression list limit' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT suppression.email
  FROM public.email_suppressions AS suppression
  WHERE p_emails IS NULL OR suppression.email = ANY(p_emails)
  ORDER BY suppression.email
  LIMIT p_limit;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_create_notification(
  p_user_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_url text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.notifications (user_id, kind, title, body, url)
  VALUES (p_user_id, p_kind, p_title, p_body, p_url)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_notification_snapshot(
  p_user_id uuid,
  p_limit integer
)
RETURNS TABLE (notifications jsonb, unread_count integer)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT
    COALESCE((
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', listed.id,
          'kind', listed.kind,
          'title', listed.title,
          'body', listed.body,
          'url', listed.url,
          'read_at', listed.read_at,
          'created_at', listed.created_at
        ) ORDER BY listed.created_at DESC, listed.id DESC
      )
      FROM (
        SELECT notification.*
        FROM public.notifications AS notification
        WHERE notification.user_id = p_user_id
        ORDER BY notification.created_at DESC, notification.id DESC
        LIMIT p_limit
      ) AS listed
    ), '[]'::jsonb),
    (
      SELECT pg_catalog.count(*)::integer
      FROM public.notifications AS notification
      WHERE notification.user_id = p_user_id AND notification.read_at IS NULL
    );
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_mark_notification_read(
  p_user_id uuid,
  p_notification_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE public.notifications AS notification
  SET read_at = pg_catalog.now()
  WHERE notification.id = p_notification_id
    AND notification.user_id = p_user_id
    AND notification.read_at IS NULL;
  RETURN FOUND;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.messaging_mark_all_notifications_read(
  p_user_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.notifications AS notification
  SET read_at = pg_catalog.now()
  WHERE notification.user_id = p_user_id AND notification.read_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA accqui_runtime FROM PUBLIC;

DO $grants$
DECLARE
  runtime_role text;
  routine_signature text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA accqui_runtime TO %I', runtime_role);
      FOREACH routine_signature IN ARRAY ARRAY[
        'accqui_runtime.messaging_enqueue_batch(uuid,text,jsonb,uuid,timestamptz)',
        'accqui_runtime.messaging_cancel_batch(uuid)',
        'accqui_runtime.messaging_claim_due(timestamptz,timestamptz,integer)',
        'accqui_runtime.messaging_update_outbox(uuid,text,integer,timestamptz,text,timestamptz)',
        'accqui_runtime.messaging_record_send(text,text,text,text,text,text,uuid)',
        'accqui_runtime.messaging_template_override(text)',
        'accqui_runtime.messaging_save_template_override(text,text,text,text,boolean,uuid)',
        'accqui_runtime.messaging_delete_template_override(text)',
        'accqui_runtime.messaging_paused_template_keys()',
        'accqui_runtime.messaging_list_sends(text[],text,text,uuid[],integer)',
        'accqui_runtime.messaging_list_active_outbox(integer)',
        'accqui_runtime.messaging_count_outbox(text)',
        'accqui_runtime.messaging_suppress_email(text,text,text)',
        'accqui_runtime.messaging_is_suppressed(text)',
        'accqui_runtime.messaging_list_suppressions(text[],integer)',
        'accqui_runtime.messaging_create_notification(uuid,text,text,text,text)',
        'accqui_runtime.messaging_notification_snapshot(uuid,integer)',
        'accqui_runtime.messaging_mark_notification_read(uuid,uuid)',
        'accqui_runtime.messaging_mark_all_notifications_read(uuid)'
      ] LOOP
        EXECUTE pg_catalog.format(
          'GRANT EXECUTE ON FUNCTION %s TO %I',
          routine_signature,
          runtime_role
        );
      END LOOP;
      EXECUTE pg_catalog.format(
        'REVOKE ALL ON TABLE public.email_sends, public.email_outbox, public.email_suppressions, public.email_template_overrides, public.notifications FROM %I',
        runtime_role
      );
    END IF;
  END LOOP;
END
$grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('messaging/001_messaging_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

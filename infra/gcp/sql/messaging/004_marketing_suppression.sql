\set ON_ERROR_STOP on

-- Rewards GCP messaging only. Separate promotional opt-outs from delivery/security
-- suppressions. Apply AFTER 003; this file is not covered by the old 001 approval.
BEGIN;
DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      'accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
    OR pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
    OR pg_catalog.to_regclass('public.email_suppressions') IS NULL
  THEN
    RAISE EXCEPTION 'marketing migration target mismatch' USING ERRCODE = '42501';
  END IF;
END
$target$;

CREATE TABLE accqui_runtime.marketing_email_suppressions (
  email text PRIMARY KEY CHECK (
    email = pg_catalog.lower(pg_catalog.btrim(email))
    AND pg_catalog.octet_length(email) BETWEEN 3 AND 254
    AND email ~ $email$^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$$email$
    AND email !~ '[[:space:]]'
  ),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
REVOKE ALL ON accqui_runtime.marketing_email_suppressions FROM PUBLIC;
ALTER TABLE accqui_runtime.marketing_email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE accqui_runtime.marketing_email_suppressions FORCE ROW LEVEL SECURITY;
DO $owner_policy$
BEGIN
  EXECUTE pg_catalog.format(
    'CREATE POLICY marketing_suppression_private_owner ON accqui_runtime.marketing_email_suppressions TO %I USING (true) WITH CHECK (true)',
    current_user
  );
END
$owner_policy$;

-- Private helper: no browser or runtime EXECUTE grant.
CREATE FUNCTION accqui_runtime.marketing_normalized_email(p_email text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $function$
DECLARE v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
BEGIN
  IF v_email IS NULL OR pg_catalog.octet_length(p_email) NOT BETWEEN 3 AND 254
    OR v_email !~ $email$^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$$email$
    OR v_email ~ '[[:space:]]'
  THEN
    RAISE EXCEPTION 'invalid marketing recipient' USING ERRCODE = '22023';
  END IF;
  RETURN v_email;
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_marketing_suppression_status(p_email text)
RETURNS TABLE (contract_version integer, suppressed boolean)
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = ''
AS $function$
DECLARE v_email text := accqui_runtime.marketing_normalized_email(p_email);
BEGIN
  RETURN QUERY SELECT 1, (
    EXISTS (SELECT 1 FROM accqui_runtime.marketing_email_suppressions AS opt_out
      WHERE opt_out.email = v_email)
    OR EXISTS (SELECT 1 FROM public.email_suppressions AS delivery
      WHERE delivery.email = v_email)
  );
END
$function$;

CREATE FUNCTION accqui_runtime.messaging_suppress_marketing_email(p_email text)
RETURNS TABLE (contract_version integer, suppressed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_email text := accqui_runtime.marketing_normalized_email(p_email);
BEGIN
  INSERT INTO accqui_runtime.marketing_email_suppressions (email)
    VALUES (v_email) ON CONFLICT (email) DO NOTHING;
  RETURN QUERY SELECT 1, true;
END
$function$;

-- Only the EXACT legacy unsubscribe reason is known to mean marketing opt-out.
-- Unknown reasons and hard bounces continue to block every delivery.
CREATE OR REPLACE FUNCTION accqui_runtime.messaging_is_suppressed(p_email text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.email_suppressions AS suppression
    WHERE suppression.email = pg_catalog.lower(pg_catalog.btrim(p_email))
      AND suppression.reason <> 'unsubscribe');
$function$;

-- A later hard bounce must strengthen an old opt-out; an unsubscribe must never
-- weaken a hard/unknown delivery block. Existing timestamps remain unchanged.
CREATE OR REPLACE FUNCTION accqui_runtime.messaging_suppress_email(
  p_email text, p_reason text, p_source text
)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $function$
  INSERT INTO public.email_suppressions (email, reason, source)
    VALUES (pg_catalog.lower(pg_catalog.btrim(p_email)), p_reason, p_source)
  ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, source = EXCLUDED.source
    WHERE public.email_suppressions.reason = 'unsubscribe'
      AND EXCLUDED.reason <> 'unsubscribe';
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.marketing_normalized_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_marketing_suppression_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_suppress_marketing_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_is_suppressed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_suppress_email(text,text,text) FROM PUBLIC;
DO $grants$
DECLARE runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE pg_catalog.format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.messaging_marketing_suppression_status(text), accqui_runtime.messaging_suppress_marketing_email(text) TO %I', runtime_role);
      EXECUTE pg_catalog.format(
        'REVOKE ALL ON accqui_runtime.marketing_email_suppressions FROM %I', runtime_role);
      EXECUTE pg_catalog.format(
        'REVOKE ALL ON FUNCTION accqui_runtime.marketing_normalized_email(text) FROM %I', runtime_role);
    END IF;
  END LOOP;
END
$grants$;
INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('messaging/004_marketing_suppression');
COMMIT;

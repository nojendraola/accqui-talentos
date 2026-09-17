\set ON_ERROR_STOP on

-- Reconciliation-only access for the isolated staging migration identity.
-- The identity receives function execution, never direct waitlist privileges.

BEGIN;

DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform_rehearsal_20260917' THEN
    RAISE EXCEPTION 'waitlist shadow target database mismatch'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

CREATE SCHEMA IF NOT EXISTS accqui_runtime;
REVOKE ALL ON SCHEMA accqui_runtime FROM PUBLIC;

-- Remove the pre-acceptance schema names before installing the constrained
-- replacements. Leaving either SECURITY DEFINER function reachable would
-- preserve its legacy ACLs and allow callers to bypass the new write barrier.
DROP FUNCTION IF EXISTS migration_control.read_waitlist_shadow();
DROP FUNCTION IF EXISTS migration_control.apply_waitlist_shadow(jsonb);
DO $legacy_acl$
BEGIN
  IF pg_catalog.to_regnamespace('migration_control') IS NOT NULL THEN
    REVOKE USAGE ON SCHEMA migration_control FROM
      "accqui-platform-migrate-stg@accqui-rewards-production.iam";
  END IF;
END
$legacy_acl$;

DROP FUNCTION IF EXISTS accqui_runtime.read_waitlist_shadow();
DROP FUNCTION IF EXISTS accqui_runtime.apply_waitlist_shadow(jsonb);

CREATE FUNCTION accqui_runtime.read_waitlist_shadow()
RETURNS TABLE (
  id text,
  email text,
  source text,
  user_agent text,
  referrer text,
  created_at text,
  city text,
  full_name text,
  address text,
  postcode text,
  instagram_handle text,
  instagram_verification_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    waitlist.id::text,
    waitlist.email,
    waitlist.source,
    waitlist.user_agent,
    waitlist.referrer,
    pg_catalog.to_char(
      waitlist.created_at AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
    ),
    waitlist.city,
    waitlist.full_name,
    waitlist.address,
    waitlist.postcode,
    waitlist.instagram_handle,
    waitlist.instagram_verification_status
  FROM public.waitlist AS waitlist
  ORDER BY waitlist.id
$function$;

CREATE FUNCTION accqui_runtime.apply_waitlist_shadow(
  p_rows jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_affected_rows bigint;
BEGIN
  IF p_rows IS NULL
    OR pg_catalog.jsonb_typeof(p_rows) <> 'array'
    OR pg_catalog.jsonb_array_length(p_rows) = 0
  THEN
    RAISE EXCEPTION 'waitlist shadow payload must be a non-empty array'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('accqui-waitlist-shadow', 20260917)
  );

  -- Hold a real table write barrier until the caller commits. This blocks any
  -- concurrent runtime INSERT/UPDATE even if that writer does not share the
  -- reconciliation advisory-lock namespace.
  LOCK TABLE public.waitlist IN EXCLUSIVE MODE;

  INSERT INTO public.waitlist (
    id,
    email,
    source,
    user_agent,
    referrer,
    created_at,
    city,
    full_name,
    address,
    postcode,
    instagram_handle,
    instagram_verification_status
  )
  SELECT
    source_row.id::uuid,
    source_row.email,
    source_row.source,
    source_row.user_agent,
    source_row.referrer,
    source_row.created_at::timestamptz,
    source_row.city,
    source_row.full_name,
    source_row.address,
    source_row.postcode,
    source_row.instagram_handle,
    source_row.instagram_verification_status
  FROM pg_catalog.jsonb_to_recordset(p_rows) AS source_row(
    id text,
    email text,
    source text,
    user_agent text,
    referrer text,
    created_at text,
    city text,
    full_name text,
    address text,
    postcode text,
    instagram_handle text,
    instagram_verification_status text
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    source = EXCLUDED.source,
    user_agent = EXCLUDED.user_agent,
    referrer = EXCLUDED.referrer,
    created_at = EXCLUDED.created_at,
    city = EXCLUDED.city,
    full_name = EXCLUDED.full_name,
    address = EXCLUDED.address,
    postcode = EXCLUDED.postcode,
    instagram_handle = EXCLUDED.instagram_handle,
    instagram_verification_status = EXCLUDED.instagram_verification_status;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  RETURN v_affected_rows;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.read_waitlist_shadow() FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.apply_waitlist_shadow(jsonb) FROM PUBLIC;

GRANT USAGE ON SCHEMA accqui_runtime TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION accqui_runtime.read_waitlist_shadow() TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION accqui_runtime.apply_waitlist_shadow(jsonb) TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam";

REVOKE ALL ON FUNCTION accqui_runtime.read_waitlist_shadow() FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
REVOKE ALL ON FUNCTION accqui_runtime.apply_waitlist_shadow(jsonb) FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

COMMIT;

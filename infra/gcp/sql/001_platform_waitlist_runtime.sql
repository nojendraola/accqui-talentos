\set ON_ERROR_STOP on

-- Staging-only runtime boundary for the first PlatformRepository slice.
-- Apply to accqui_platform_rehearsal_20260917 through a reviewed Cloud SQL
-- import. The IAM runtime receives EXECUTE only: it gets no direct waitlist
-- SELECT, INSERT, UPDATE, DELETE, RLS bypass or schema-creation privilege.

BEGIN;

-- The staging ownership bootstrap pre-creates this schema because the
-- migration identity deliberately has no database-level CREATE privilege.
-- Avoid PostgreSQL's privilege check for CREATE SCHEMA IF NOT EXISTS when the
-- exact schema is already present; environments that have not bootstrapped it
-- still need explicit database CREATE authority and fail closed otherwise.
DO $runtime_schema$
BEGIN
  IF pg_catalog.to_regnamespace('accqui_runtime') IS NULL THEN
    EXECUTE 'CREATE SCHEMA accqui_runtime';
  END IF;
END
$runtime_schema$;
REVOKE ALL ON SCHEMA accqui_runtime FROM PUBLIC;

CREATE TABLE IF NOT EXISTS accqui_runtime.schema_migrations (
  migration_key text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION accqui_runtime.join_waitlist(
  p_email text,
  p_city text,
  p_source text,
  p_user_agent text,
  p_referrer text,
  p_full_name text,
  p_postcode text,
  p_address text,
  p_instagram_handle text,
  p_is_giveaway boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  existing_id uuid;
  existing_instagram_handle text;
  inserted_id uuid;
BEGIN
  IF p_email IS NULL OR p_source IS NULL OR p_is_giveaway IS NULL THEN
    RAISE EXCEPTION 'required waitlist input is null' USING ERRCODE = '22004';
  END IF;

  -- Serialise every cooperating writer for one case-insensitive address.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(pg_catalog.lower(p_email), 1095788337)
  );

  INSERT INTO public.waitlist (
    email,
    city,
    source,
    user_agent,
    referrer,
    full_name,
    postcode,
    address,
    instagram_handle,
    instagram_verification_status
  )
  VALUES (
    pg_catalog.lower(p_email),
    p_city,
    p_source,
    p_user_agent,
    p_referrer,
    CASE WHEN p_is_giveaway THEN p_full_name ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_postcode ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_address ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_instagram_handle ELSE NULL END,
    CASE WHEN p_is_giveaway THEN 'pending' ELSE NULL END
  )
  ON CONFLICT (pg_catalog.lower(email)) DO NOTHING
  RETURNING id INTO inserted_id;

  IF inserted_id IS NOT NULL THEN
    RETURN 'created';
  END IF;

  SELECT waitlist.id, waitlist.instagram_handle
  INTO existing_id, existing_instagram_handle
  FROM public.waitlist AS waitlist
  WHERE pg_catalog.lower(waitlist.email) = pg_catalog.lower(p_email)
  FOR UPDATE;

  IF NOT FOUND THEN
    -- A conflicting non-cooperating transaction disappeared. Refuse to infer a
    -- fresh transition; the caller can retry without risking duplicate email.
    RETURN 'already_exists';
  END IF;

  IF NOT p_is_giveaway THEN
    RETURN 'already_exists';
  END IF;

  UPDATE public.waitlist AS waitlist
  SET
    full_name = COALESCE(waitlist.full_name, p_full_name),
    postcode = COALESCE(waitlist.postcode, p_postcode),
    address = COALESCE(waitlist.address, p_address),
    instagram_handle = COALESCE(
      waitlist.instagram_handle,
      p_instagram_handle
    ),
    instagram_verification_status = CASE
      WHEN waitlist.instagram_handle IS NULL AND p_instagram_handle IS NOT NULL
        THEN 'pending'
      ELSE waitlist.instagram_verification_status
    END
  WHERE waitlist.id = existing_id
  AND (
    (waitlist.full_name IS NULL AND p_full_name IS NOT NULL)
    OR (waitlist.postcode IS NULL AND p_postcode IS NOT NULL)
    OR (waitlist.address IS NULL AND p_address IS NOT NULL)
    OR (
      waitlist.instagram_handle IS NULL
      AND p_instagram_handle IS NOT NULL
    )
  );

  IF existing_instagram_handle IS NULL AND p_instagram_handle IS NOT NULL THEN
    RETURN 'giveaway_completed';
  END IF;
  RETURN 'already_exists';
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.join_waitlist(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  boolean
) FROM PUBLIC;

GRANT USAGE ON SCHEMA accqui_runtime TO
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION accqui_runtime.join_waitlist(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  boolean
) TO "accqui-platform-runtime-stg@accqui-rewards-production.iam";

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('001_platform_waitlist_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

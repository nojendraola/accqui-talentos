BEGIN;

DO $bootstrap$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> migration_role
    OR current_user <> migration_role
  THEN
    RAISE EXCEPTION 'exact staging admin shell migration identity is required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'admin shell runtime role boundary refused'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL THEN
    RAISE EXCEPTION 'admin shell identity context is missing'
      USING ERRCODE = '55000';
  END IF;
END
$bootstrap$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_shell_profile()
RETURNS TABLE (
  user_id uuid,
  role text,
  full_name text,
  email text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
BEGIN
  IF actor_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    profile.id,
    profile.role::text,
    profile.full_name,
    profile.email
  FROM public.profiles AS profile
  WHERE profile.id = actor_id
    AND profile.role::text IN ('admin', 'super_admin');
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_shell_paused_template_keys()
RETURNS SETOF text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
BEGIN
  IF actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = actor_id
      AND profile.role::text IN ('admin', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'admin shell access refused'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT template.template_key
  FROM public.email_template_overrides AS template
  WHERE template.disabled IS TRUE
  ORDER BY template.template_key ASC;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.admin_shell_profile() FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.admin_shell_paused_template_keys()
  FROM PUBLIC;

DO $grants$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> migration_role
    OR current_user <> migration_role
  THEN
    RAISE EXCEPTION 'exact staging admin shell grant identity is required'
      USING ERRCODE = '42501';
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA accqui_runtime TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION accqui_runtime.admin_shell_profile() TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
      || 'accqui_runtime.admin_shell_paused_template_keys() TO %I',
    runtime_role
  );

  -- The paused-template function is the only permitted path to this global
  -- operational state. Keep the runtime unable to widen the query itself.
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.email_template_overrides FROM %I',
    runtime_role
  );
END
$grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('admin-shell/001_admin_shell_read_authority')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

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
    RAISE EXCEPTION 'exact staging admin dashboard migration identity is required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'admin dashboard runtime role boundary refused'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL
    OR pg_catalog.to_regclass('public.profiles') IS NULL
    OR pg_catalog.to_regclass('public.applicants') IS NULL
  THEN
    RAISE EXCEPTION 'admin dashboard prerequisites are missing'
      USING ERRCODE = '55000';
  END IF;
END
$bootstrap$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_dashboard_stats()
RETURNS TABLE (
  total_count integer,
  new_count integer,
  shortlisted_count integer,
  interview_count integer,
  accepted_count integer
)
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
    RAISE EXCEPTION 'admin dashboard access refused'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    pg_catalog.count(*)::integer,
    pg_catalog.count(*) FILTER (
      WHERE applicant.status::text = 'new'
    )::integer,
    pg_catalog.count(*) FILTER (
      WHERE applicant.status::text = 'shortlisted'
    )::integer,
    pg_catalog.count(*) FILTER (
      WHERE applicant.status::text IN (
        'interview_invited',
        'interview_booked',
        'interview_complete'
      )
    )::integer,
    pg_catalog.count(*) FILTER (
      WHERE applicant.status::text = 'accepted'
    )::integer
  FROM public.applicants AS applicant
  WHERE applicant.draft IS FALSE;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_dashboard_recent_applications()
RETURNS TABLE (
  id uuid,
  full_name text,
  email text,
  role_interests text[],
  status text,
  submitted_at timestamptz
)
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
    RAISE EXCEPTION 'admin dashboard access refused'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    applicant.id,
    applicant.full_name,
    applicant.email,
    applicant.role_interests,
    applicant.status::text,
    applicant.submitted_at
  FROM public.applicants AS applicant
  WHERE applicant.draft IS FALSE
  ORDER BY applicant.submitted_at DESC NULLS LAST, applicant.id ASC
  LIMIT 10;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.admin_dashboard_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.admin_dashboard_recent_applications()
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
    RAISE EXCEPTION 'exact staging admin dashboard grant identity is required'
      USING ERRCODE = '42501';
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA accqui_runtime TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION accqui_runtime.admin_dashboard_stats() TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
      || 'accqui_runtime.admin_dashboard_recent_applications() TO %I',
    runtime_role
  );
END
$grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('admin-shell/004_admin_dashboard_read_authority')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

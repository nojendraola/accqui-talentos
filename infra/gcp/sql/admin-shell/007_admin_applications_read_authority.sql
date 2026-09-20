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
    RAISE EXCEPTION 'exact staging admin applications migration identity is required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'admin applications runtime role boundary refused'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL
    OR pg_catalog.to_regclass('public.profiles') IS NULL
    OR pg_catalog.to_regclass('public.applicants') IS NULL
    OR pg_catalog.to_regclass('public.candidate_scores') IS NULL
  THEN
    RAISE EXCEPTION 'admin applications prerequisites are missing'
      USING ERRCODE = '55000';
  END IF;
END
$bootstrap$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_applications_count(
  p_search text,
  p_status text
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  search_pattern text;
  result integer;
BEGIN
  IF actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = actor_id
      AND profile.role::text IN ('admin', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'admin applications access refused'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(p_search) > 200
    OR (
      p_status IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(
          pg_catalog.enum_range(NULL::public.application_status)
        ) AS allowed(status)
        WHERE allowed.status::text = p_status
      )
    )
  THEN
    RAISE EXCEPTION 'admin applications query is invalid'
      USING ERRCODE = '22023';
  END IF;

  IF p_search IS NOT NULL THEN
    search_pattern := '%' || pg_catalog.replace(
      pg_catalog.replace(
        pg_catalog.replace(p_search, '\', '\\'),
        '%',
        '\%'
      ),
      '_',
      '\_'
    ) || '%';
  END IF;

  SELECT pg_catalog.count(*)::integer INTO STRICT result
  FROM public.applicants AS applicant
  WHERE applicant.draft IS FALSE
    AND (p_status IS NULL OR applicant.status::text = p_status)
    AND (
      search_pattern IS NULL
      OR applicant.full_name ILIKE search_pattern ESCAPE '\'
      OR applicant.email ILIKE search_pattern ESCAPE '\'
    );

  RETURN result;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.admin_applications_page(
  p_search text,
  p_status text,
  p_sort text,
  p_limit integer,
  p_offset integer
)
RETURNS TABLE (
  id uuid,
  full_name text,
  email text,
  role_interests text[],
  status text,
  submitted_at timestamptz,
  total_score integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  search_pattern text;
BEGIN
  IF actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = actor_id
      AND profile.role::text IN ('admin', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'admin applications access refused'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(p_search) > 200
    OR p_sort IS NULL
    OR p_sort NOT IN ('submitted', 'score')
    OR p_limit IS NULL
    OR p_limit < 1
    OR p_limit > 50
    OR p_offset IS NULL
    OR p_offset < 0
    OR p_offset > 2000000
    OR (
      p_status IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(
          pg_catalog.enum_range(NULL::public.application_status)
        ) AS allowed(status)
        WHERE allowed.status::text = p_status
      )
    )
  THEN
    RAISE EXCEPTION 'admin applications query is invalid'
      USING ERRCODE = '22023';
  END IF;

  IF p_search IS NOT NULL THEN
    search_pattern := '%' || pg_catalog.replace(
      pg_catalog.replace(
        pg_catalog.replace(p_search, '\', '\\'),
        '%',
        '\%'
      ),
      '_',
      '\_'
    ) || '%';
  END IF;

  RETURN QUERY
  WITH filtered AS (
    SELECT
      applicant.id,
      applicant.full_name,
      applicant.email,
      applicant.role_interests,
      applicant.status,
      applicant.submitted_at
    FROM public.applicants AS applicant
    WHERE applicant.draft IS FALSE
      AND (p_status IS NULL OR applicant.status::text = p_status)
      AND (
        search_pattern IS NULL
        OR applicant.full_name ILIKE search_pattern ESCAPE '\'
        OR applicant.email ILIKE search_pattern ESCAPE '\'
      )
    ORDER BY applicant.submitted_at DESC NULLS LAST, applicant.id ASC
    LIMIT CASE WHEN p_sort = 'score' THEN 2000 ELSE 2147483647 END
  )
  SELECT
    filtered.id,
    filtered.full_name,
    filtered.email,
    filtered.role_interests,
    filtered.status::text,
    filtered.submitted_at,
    score.total_score::integer
  FROM filtered
  LEFT JOIN public.candidate_scores AS score
    ON score.applicant_id = filtered.id
  ORDER BY
    CASE WHEN p_sort = 'score' THEN score.total_score END DESC NULLS LAST,
    filtered.submitted_at DESC NULLS LAST,
    filtered.id ASC
  LIMIT p_limit
  OFFSET p_offset;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.admin_applications_count(text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.admin_applications_page(
  text,
  text,
  text,
  integer,
  integer
) FROM PUBLIC;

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
    RAISE EXCEPTION 'exact staging admin applications grant identity is required'
      USING ERRCODE = '42501';
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA accqui_runtime TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
      || 'accqui_runtime.admin_applications_count(text,text) TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
      || 'accqui_runtime.admin_applications_page(text,text,text,integer,integer) '
      || 'TO %I',
    runtime_role
  );
END
$grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('admin-shell/007_admin_applications_read_authority')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

BEGIN;

DO $acceptance$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  runtime_role_oid oid;
  migration_role_oid oid;
  function_name text;
  function_oid oid;
  function_record pg_catalog.pg_proc%ROWTYPE;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> migration_role
    OR current_user <> migration_role
  THEN
    RAISE EXCEPTION 'exact staging admin dashboard migration identity is required'
      USING ERRCODE = '42501';
  END IF;

  SELECT role.oid INTO STRICT runtime_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role;

  SELECT role.oid INTO STRICT migration_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = migration_role;

  FOREACH function_name IN ARRAY ARRAY[
    'accqui_runtime.admin_dashboard_stats()',
    'accqui_runtime.admin_dashboard_recent_applications()'
  ]
  LOOP
    function_oid := pg_catalog.to_regprocedure(function_name);
    IF function_oid IS NULL THEN
      RAISE EXCEPTION 'admin dashboard function missing: %', function_name
        USING ERRCODE = '55000';
    END IF;

    SELECT * INTO STRICT function_record
    FROM pg_catalog.pg_proc AS routine
    WHERE routine.oid = function_oid;

    IF NOT function_record.prosecdef
      OR function_record.proowner <> migration_role_oid
      OR function_record.provolatile <> 's'
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(function_record.proconfig) AS setting(value)
        WHERE setting.value IN ('search_path=', 'search_path=""')
      )
      OR function_record.prosrc NOT LIKE '%app_identity.current_user_id()%'
      OR function_record.prosrc NOT LIKE '%super_admin%'
      OR function_record.prosrc NOT LIKE '%applicant.draft IS FALSE%'
      OR NOT pg_catalog.has_function_privilege(
        runtime_role,
        function_oid,
        'EXECUTE'
      )
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(
          COALESCE(
            function_record.proacl,
            pg_catalog.acldefault('f', function_record.proowner)
          )
        ) AS privilege
        WHERE privilege.privilege_type = 'EXECUTE'
          AND (
            privilege.grantee NOT IN (
              function_record.proowner,
              runtime_role_oid
            )
            OR (
              privilege.grantee = runtime_role_oid
              AND privilege.is_grantable
            )
          )
      )
    THEN
      RAISE EXCEPTION 'admin dashboard function boundary is unsafe: %',
        function_name
        USING ERRCODE = '42501';
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_indexes AS index_record
    WHERE index_record.schemaname = 'public'
      AND index_record.tablename = 'applicants'
      AND index_record.indexname = 'applicants_status_submitted_idx'
      AND index_record.indexdef LIKE '%WHERE (draft = false)%'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_indexes AS index_record
    WHERE index_record.schemaname = 'public'
      AND index_record.tablename = 'applicants'
      AND index_record.indexname = 'applicants_submitted_idx'
  ) THEN
    RAISE EXCEPTION 'admin dashboard supporting indexes are missing'
      USING ERRCODE = '55000';
  END IF;
END
$acceptance$;

ROLLBACK;

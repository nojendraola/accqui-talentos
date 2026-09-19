\set ON_ERROR_STOP on

-- Migration-role, rollback-only acceptance for the Community write boundary.

BEGIN;

DO $acceptance$
DECLARE
  staging_migration constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role text := CASE current_user
    WHEN staging_migration THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
  runtime_role_oid oid;
  migration_role_oid oid;
  write_policy_count integer;
  function_name text;
  function_oid oid;
  function_record pg_catalog.pg_proc%ROWTYPE;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      staging_migration,
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
  THEN
    RAISE EXCEPTION 'community authority acceptance target mismatch'
      USING ERRCODE = '42501';
  END IF;

  SELECT roles.oid INTO STRICT runtime_role_oid
  FROM pg_catalog.pg_roles AS roles
  WHERE roles.rolname = runtime_role;

  SELECT roles.oid INTO STRICT migration_role_oid
  FROM pg_catalog.pg_roles AS roles
  WHERE roles.rolname = current_user;

  SELECT pg_catalog.count(*) INTO write_policy_count
  FROM pg_catalog.pg_policy AS policy
  INNER JOIN pg_catalog.pg_class AS relation
    ON relation.oid = policy.polrelid
  INNER JOIN pg_catalog.pg_namespace AS namespace
    ON namespace.oid = relation.relnamespace
  INNER JOIN pg_catalog.pg_depend AS dependency
    ON dependency.classid = 'pg_catalog.pg_policy'::pg_catalog.regclass
    AND dependency.objid = policy.oid
    AND dependency.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
  INNER JOIN pg_catalog.pg_proc AS helper
    ON helper.oid = dependency.refobjid
  INNER JOIN pg_catalog.pg_namespace AS helper_namespace
    ON helper_namespace.oid = helper.pronamespace
  WHERE namespace.nspname = 'public'
    AND relation.relname IN ('community_posts', 'community_comments')
    AND policy.polname IN (
      'accqui cloud authority inserts community_posts',
      'accqui cloud authority inserts community_comments'
    )
    AND policy.polcmd = 'a'
    AND policy.polwithcheck IS NOT NULL
    AND migration_role_oid = ANY(policy.polroles)
    AND runtime_role_oid <> ALL(policy.polroles)
    AND helper_namespace.nspname = 'app_identity'
    AND helper.proname = 'current_user_id';

  IF write_policy_count <> 2 THEN
    RAISE EXCEPTION 'community authority write policies are incomplete';
  END IF;

  IF pg_catalog.has_table_privilege(
    runtime_role,
    'public.community_posts',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) OR pg_catalog.has_table_privilege(
    runtime_role,
    'public.community_comments',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) THEN
    RAISE EXCEPTION 'community runtime has direct table-write privilege';
  END IF;

  FOREACH function_name IN ARRAY ARRAY[
    'accqui_runtime.create_community_discussion(text,text)',
    'accqui_runtime.add_community_comment(uuid,text)'
  ]
  LOOP
    function_oid := pg_catalog.to_regprocedure(function_name);
    IF function_oid IS NULL THEN
      RAISE EXCEPTION 'community authority function is missing';
    END IF;

    SELECT * INTO STRICT function_record
    FROM pg_catalog.pg_proc AS routine
    WHERE routine.oid = function_oid;

    IF NOT function_record.prosecdef
      OR function_record.provolatile <> 'v'
      OR function_record.proowner <> (
        SELECT roles.oid
        FROM pg_catalog.pg_roles AS roles
        WHERE roles.rolname = current_user
      )
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(function_record.proconfig) AS setting(value)
        WHERE setting.value IN ('search_path=', 'search_path=""')
      )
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
          AND privilege.grantee NOT IN (
            function_record.proowner,
            runtime_role_oid
          )
      )
    THEN
      RAISE EXCEPTION 'community authority function boundary is unsafe';
    END IF;
  END LOOP;
END
$acceptance$;

ROLLBACK;

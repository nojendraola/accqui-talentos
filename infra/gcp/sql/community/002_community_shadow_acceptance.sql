\set ON_ERROR_STOP on

-- Migration-role, rollback-only catalog acceptance. Runtime query acceptance
-- is intentionally separate because the migration role must not impersonate
-- the runtime role.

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
  relation_name text;
  policy_count integer;
  display_function oid := pg_catalog.to_regprocedure(
    'accqui_runtime.community_display_name(uuid)'
  );
  function_record pg_catalog.pg_proc%ROWTYPE;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      staging_migration,
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
  THEN
    RAISE EXCEPTION 'community acceptance target mismatch'
      USING ERRCODE = '42501';
  END IF;

  SELECT roles.oid INTO STRICT runtime_role_oid
  FROM pg_catalog.pg_roles AS roles
  WHERE roles.rolname = runtime_role;

  FOREACH relation_name IN ARRAY ARRAY[
    'community_posts',
    'community_comments',
    'community_events'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      INNER JOIN pg_catalog.pg_namespace AS namespace
        ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = relation_name
        AND relation.relrowsecurity
        AND relation.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'community relation lacks forced row-level security';
    END IF;

    IF NOT pg_catalog.has_table_privilege(runtime_role, 'public.' || relation_name, 'SELECT')
      OR pg_catalog.has_table_privilege(
        runtime_role,
        'public.' || relation_name,
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
    THEN
      RAISE EXCEPTION 'community runtime table privilege mismatch';
    END IF;
  END LOOP;

  SELECT pg_catalog.count(*) INTO policy_count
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
    AND relation.relname IN (
      'community_posts',
      'community_comments',
      'community_events'
    )
    AND helper_namespace.nspname = 'app_identity'
    AND helper.proname = 'current_user_id'
    AND policy.polcmd = 'r'
    AND runtime_role_oid = ANY(policy.polroles);

  IF policy_count <> 3 THEN
    RAISE EXCEPTION 'community runtime identity policies are incomplete';
  END IF;

  IF display_function IS NULL THEN
    RAISE EXCEPTION 'community display-name helper is missing';
  END IF;
  SELECT * INTO STRICT function_record
  FROM pg_catalog.pg_proc AS routine
  WHERE routine.oid = display_function;
  IF NOT function_record.prosecdef
    OR function_record.provolatile <> 's'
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
      display_function,
      'EXECUTE'
    )
    OR pg_catalog.has_table_privilege(
      runtime_role,
      'public.profiles',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    )
  THEN
    RAISE EXCEPTION 'community display-name boundary is unsafe';
  END IF;

  IF NOT pg_catalog.has_table_privilege(
    function_record.proowner,
    'public.profiles',
    'SELECT'
  ) OR EXISTS (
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
  ) THEN
    RAISE EXCEPTION 'community display-name execution boundary is wider than approved';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'community_posts_kind_pinned_created_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'community_posts_author_id_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'community_comments_author_id_idx'
  ) THEN
    RAISE EXCEPTION 'community query or foreign-key index is missing';
  END IF;
END
$acceptance$;

ROLLBACK;

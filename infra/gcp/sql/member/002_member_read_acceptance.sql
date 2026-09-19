\set ON_ERROR_STOP on

-- Rollback-only static acceptance for the member read contract.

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
  relation_name text;
  policy_count integer;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (
      staging_migration,
      'accqui-platform-migrate-prod@accqui-rewards-production.iam'
    )
  THEN
    RAISE EXCEPTION 'member acceptance target mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = runtime_role
      AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'member runtime role is privileged';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'notifications',
    'beta_testers',
    'feature_requests'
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
      RAISE EXCEPTION 'member relation lacks forced RLS';
    END IF;

    IF pg_catalog.has_table_privilege(runtime_role, 'public.' || relation_name, 'SELECT')
      OR pg_catalog.has_table_privilege(
        runtime_role,
        'public.' || relation_name,
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
    THEN
      RAISE EXCEPTION 'member runtime table privilege is too broad';
    END IF;
  END LOOP;

  SELECT pg_catalog.count(*)::integer INTO policy_count
  FROM pg_catalog.pg_policy AS policy
  INNER JOIN pg_catalog.pg_class AS relation
    ON relation.oid = policy.polrelid
  INNER JOIN pg_catalog.pg_namespace AS namespace
    ON namespace.oid = relation.relnamespace
  WHERE namespace.nspname = 'public'
    AND policy.polname IN (
      'accqui_member_reads_own_notifications',
      'accqui_member_reads_own_beta_status',
      'accqui_member_reads_feature_board'
    )
    AND policy.polcmd = 'r'
    AND runtime_role::pg_catalog.regrole = ANY(policy.polroles)
    AND pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
      LIKE '%app_identity.current_user_id()%';

  IF policy_count <> 3 THEN
    RAISE EXCEPTION 'member actor policies are incomplete';
  END IF;

  IF NOT pg_catalog.has_column_privilege(
    runtime_role,
    'public.notifications',
    'read_at',
    'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    runtime_role,
    'public.beta_testers',
    'level',
    'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    runtime_role,
    'public.feature_requests',
    'votes',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'member required column grant is missing';
  END IF;

  IF pg_catalog.has_column_privilege(
    runtime_role,
    'public.beta_testers',
    'email',
    'SELECT'
  ) OR pg_catalog.has_column_privilege(
    runtime_role,
    'public.beta_testers',
    'full_name',
    'SELECT'
  ) OR pg_catalog.has_column_privilege(
    runtime_role,
    'public.feature_requests',
    'applicant_id',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'member runtime can read an unapproved column';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'notifications_member_actor_read_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'beta_testers_member_actor_read_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'feature_requests_member_read_idx'
  ) THEN
    RAISE EXCEPTION 'member read index is missing';
  END IF;
END
$acceptance$;

ROLLBACK;

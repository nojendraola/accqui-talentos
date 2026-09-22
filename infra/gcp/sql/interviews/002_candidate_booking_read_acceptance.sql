\set ON_ERROR_STOP on

-- Rollback-only structural acceptance. It does not read candidate rows or
-- install a capability and leaves no transaction state behind.

BEGIN;

DO $candidate_booking_acceptance$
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
    RAISE EXCEPTION 'candidate interview acceptance target mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = runtime_role
      AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'candidate interview runtime role is privileged';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY['interviews', 'applicants']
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
      RAISE EXCEPTION 'candidate interview relation lacks forced RLS';
    END IF;

    IF pg_catalog.has_table_privilege(
      runtime_role,
      'public.' || relation_name,
      'SELECT'
    ) OR pg_catalog.has_table_privilege(
      runtime_role,
      'public.' || relation_name,
      'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
      RAISE EXCEPTION 'candidate interview table privilege is too broad';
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
      'accqui_candidate_reads_exact_interview',
      'accqui_candidate_reads_exact_applicant'
    )
    AND policy.polcmd = 'r'
    AND runtime_role::pg_catalog.regrole = ANY(policy.polroles)
    AND pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
      LIKE '%current_candidate_booking_token%';

  IF policy_count <> 2 THEN
    RAISE EXCEPTION 'candidate capability policies are incomplete';
  END IF;

  IF pg_catalog.to_regprocedure(
    'app_identity.current_candidate_booking_token()'
  ) IS NULL OR NOT pg_catalog.has_function_privilege(
    runtime_role,
    'app_identity.current_candidate_booking_token()',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'candidate capability context is unavailable';
  END IF;

  IF NOT pg_catalog.has_column_privilege(
    runtime_role,
    'public.interviews',
    'offered_slots',
    'SELECT'
  ) OR NOT pg_catalog.has_column_privilege(
    runtime_role,
    'public.applicants',
    'role_interests',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'candidate-safe read grant is missing';
  END IF;

  IF pg_catalog.has_column_privilege(
    runtime_role,
    'public.interviews',
    'notes',
    'SELECT'
  ) OR pg_catalog.has_column_privilege(
    runtime_role,
    'public.interviews',
    'scorecard',
    'SELECT'
  ) OR pg_catalog.has_column_privilege(
    runtime_role,
    'public.applicants',
    'email',
    'SELECT'
  ) OR pg_catalog.has_column_privilege(
    runtime_role,
    'public.applicants',
    'phone',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'candidate runtime can read an unapproved column';
  END IF;
END
$candidate_booking_acceptance$;

ROLLBACK;

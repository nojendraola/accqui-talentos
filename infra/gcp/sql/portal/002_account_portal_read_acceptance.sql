\set ON_ERROR_STOP on

-- Migration-role, rollback-only structural acceptance. It verifies forced RLS,
-- exact runtime policy scope and column-level read grants. No fixture, account
-- identifier or row content is read or written.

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
    RAISE EXCEPTION 'account portal acceptance target mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = runtime_role
      AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'account portal runtime role is privileged';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'profiles',
    'applicants',
    'candidate_answers',
    'uploads',
    'interviews',
    'candidate_feedback_reports'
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
      RAISE EXCEPTION 'account portal relation lacks forced RLS';
    END IF;

    IF pg_catalog.has_table_privilege(runtime_role, 'public.' || relation_name, 'SELECT')
      OR pg_catalog.has_table_privilege(
        runtime_role,
        'public.' || relation_name,
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
    THEN
      RAISE EXCEPTION 'account portal runtime table privilege is too broad';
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
      'accqui_portal_reads_own_profile',
      'accqui_portal_reads_own_applications',
      'accqui_portal_reads_own_answers',
      'accqui_portal_reads_own_uploads',
      'accqui_portal_reads_own_interviews',
      'accqui_portal_reads_own_sent_feedback'
    )
    AND policy.polcmd = 'r'
    AND runtime_role::pg_catalog.regrole = ANY(policy.polroles)
    AND pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
      LIKE '%app_identity.current_user_id()%';

  IF policy_count <> 6 THEN
    RAISE EXCEPTION 'account portal actor policies are incomplete';
  END IF;

  IF NOT pg_catalog.has_column_privilege(runtime_role, 'public.profiles', 'email', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(runtime_role, 'public.applicants', 'user_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(runtime_role, 'public.candidate_answers', 'step', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(runtime_role, 'public.uploads', 'kind', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(runtime_role, 'public.interviews', 'scheduled_at', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(
      runtime_role,
      'public.candidate_feedback_reports',
      'encouragement',
      'SELECT'
    )
  THEN
    RAISE EXCEPTION 'account portal required column grant is missing';
  END IF;

  IF pg_catalog.has_column_privilege(runtime_role, 'public.applicants', 'phone', 'SELECT')
    OR pg_catalog.has_column_privilege(runtime_role, 'public.interviews', 'notes', 'SELECT')
    OR pg_catalog.has_column_privilege(
      runtime_role,
      'public.candidate_feedback_reports',
      'feedback_summary',
      'SELECT'
    )
  THEN
    RAISE EXCEPTION 'account portal runtime can read an unapproved column';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'applicants_portal_actor_read_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'candidate_feedback_portal_sent_idx'
  ) THEN
    RAISE EXCEPTION 'account portal read index is missing';
  END IF;
END
$acceptance$;

ROLLBACK;

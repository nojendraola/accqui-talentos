\set ON_ERROR_STOP on

-- Rollback-only structural acceptance; reads no renter or invitation rows.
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
    RAISE EXCEPTION 'record acceptance target mismatch' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = runtime_role
      AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'record runtime role is privileged';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'beta_invites', 'move_in_records', 'move_in_rooms', 'move_in_photos'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class AS relation
      INNER JOIN pg_catalog.pg_namespace AS namespace
        ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = relation_name
        AND relation.relrowsecurity AND relation.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'record relation lacks forced RLS';
    END IF;
    IF pg_catalog.has_table_privilege(runtime_role, 'public.' || relation_name, 'SELECT')
      OR pg_catalog.has_table_privilege(
        runtime_role, 'public.' || relation_name,
        'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
    THEN
      RAISE EXCEPTION 'record runtime table privilege is too broad';
    END IF;
  END LOOP;

  SELECT pg_catalog.count(*)::integer INTO policy_count
  FROM pg_catalog.pg_policy AS policy
  INNER JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
  INNER JOIN pg_catalog.pg_namespace AS namespace
    ON namespace.oid = relation.relnamespace
  WHERE namespace.nspname = 'public'
    AND policy.polname IN (
      'accqui_record_reads_accepted_invite',
      'accqui_record_reads_token_invite',
      'accqui_record_reads_own_record',
      'accqui_record_reads_own_rooms',
      'accqui_record_reads_own_photos'
    )
    AND policy.polcmd = 'r'
    AND runtime_role::pg_catalog.regrole = ANY(policy.polroles);
  IF policy_count <> 5 THEN
    RAISE EXCEPTION 'record read policies are incomplete';
  END IF;

  IF NOT pg_catalog.has_column_privilege(
      runtime_role, 'public.beta_invites', 'email', 'SELECT'
    )
    OR NOT pg_catalog.has_column_privilege(
      runtime_role, 'public.move_in_records', 'user_id', 'SELECT'
    )
    OR NOT pg_catalog.has_column_privilege(
      runtime_role, 'public.move_in_photos', 'storage_path', 'SELECT'
    )
  THEN
    RAISE EXCEPTION 'record required column grant is missing';
  END IF;

  IF pg_catalog.has_column_privilege(
      runtime_role, 'public.beta_invites', 'token_hash', 'SELECT'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role, 'public.beta_invites', 'invited_by', 'SELECT'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role, 'public.beta_invites', 'waitlist_id', 'SELECT'
    )
  THEN
    RAISE EXCEPTION 'record runtime can read an unapproved invitation column';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS routine
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname = 'app_record'
      AND routine.proname IN (
        'current_actor_id',
        'current_invitation_token_hash',
        'read_invitation_preview'
      )
      AND routine.prosecdef
  ) OR pg_catalog.has_function_privilege(
    'public', 'app_record.read_invitation_preview(text)', 'EXECUTE'
  ) OR NOT pg_catalog.has_function_privilege(
    runtime_role, 'app_record.read_invitation_preview(text)', 'EXECUTE'
  )
  THEN
    RAISE EXCEPTION 'record invitation function privilege is unsafe';
  END IF;
END
$acceptance$;

ROLLBACK;

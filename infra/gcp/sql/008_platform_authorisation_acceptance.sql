\set ON_ERROR_STOP on

-- Rollback-only acceptance for migration 007. This validates the exact
-- staging runtime grant and the fail-closed helper without retaining identity
-- context or synthetic data.

BEGIN;

DO $privileges$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  role_record pg_catalog.pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO STRICT role_record
  FROM pg_catalog.pg_roles
  WHERE rolname = runtime_role;

  IF role_record.rolsuper
    OR role_record.rolbypassrls
    OR role_record.rolcreatedb
    OR role_record.rolcreaterole
    OR role_record.rolreplication
  THEN
    RAISE EXCEPTION 'runtime role has unsafe attributes';
  END IF;

  IF NOT pg_catalog.has_schema_privilege(
    runtime_role,
    'app_identity',
    'USAGE'
  ) OR pg_catalog.has_schema_privilege(
    runtime_role,
    'app_identity',
    'CREATE'
  ) THEN
    RAISE EXCEPTION 'runtime schema privilege mismatch';
  END IF;

  IF NOT pg_catalog.has_function_privilege(
    runtime_role,
    'app_identity.current_user_id()',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime cannot execute current_user_id helper';
  END IF;

  IF pg_catalog.has_table_privilege(
    runtime_role,
    'app_identity.users',
    'SELECT'
  ) OR pg_catalog.has_table_privilege(
    runtime_role,
    'app_identity.users',
    'INSERT'
  ) OR pg_catalog.has_table_privilege(
    runtime_role,
    'app_identity.users',
    'UPDATE'
  ) OR pg_catalog.has_table_privilege(
    runtime_role,
    'app_identity.users',
    'DELETE'
  ) THEN
    RAISE EXCEPTION 'runtime has forbidden direct identity table access';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_database AS database
    WHERE database.datname = pg_catalog.current_database()
      AND pg_catalog.pg_has_role(
        runtime_role,
        database.datdba,
        'USAGE'
      )
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS namespace
    WHERE pg_catalog.pg_has_role(
        runtime_role,
        namespace.nspowner,
        'USAGE'
      )
      AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE pg_catalog.pg_has_role(
        runtime_role,
        relation.relowner,
        'USAGE'
      )
      AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = routine.pronamespace
    WHERE pg_catalog.pg_has_role(
        runtime_role,
        routine.proowner,
        'USAGE'
      )
      AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
  ) THEN
    RAISE EXCEPTION 'runtime owns protected database objects';
  END IF;
END
$privileges$;

DO $missing_context$
BEGIN
  PERFORM app_identity.current_user_id();
  RAISE EXCEPTION 'missing identity context was accepted';
EXCEPTION
  WHEN invalid_authorization_specification THEN NULL;
END
$missing_context$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  '11111111-1111-4111-8111-111111111111',
  true
);

DO $valid_context$
BEGIN
  IF app_identity.current_user_id() <>
    '11111111-1111-4111-8111-111111111111'::uuid
  THEN
    RAISE EXCEPTION 'valid identity context did not round-trip';
  END IF;
END
$valid_context$;

RESET app.current_user_id;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  'not-a-uuid',
  true
);

DO $invalid_context$
BEGIN
  PERFORM app_identity.current_user_id();
  RAISE EXCEPTION 'invalid identity context was accepted';
EXCEPTION
  WHEN invalid_authorization_specification THEN NULL;
END
$invalid_context$;

RESET app.current_user_id;

DO $force_rls_contract$
BEGIN
  -- Every future domain table using this helper must satisfy both catalog
  -- flags. The acceptance fails if any policy already referencing the helper
  -- is attached to a table that does not force RLS.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policy AS policy
    INNER JOIN pg_catalog.pg_class AS relation
      ON relation.oid = policy.polrelid
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND (
        pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
          LIKE '%app_identity.current_user_id()%'
        OR pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid)
          LIKE '%app_identity.current_user_id()%'
      )
      AND (NOT relation.relrowsecurity OR NOT relation.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'current_user_id policy exists without forced RLS';
  END IF;
END
$force_rls_contract$;

ROLLBACK;

\set ON_ERROR_STOP on

-- Rollback-only acceptance for the production authorisation context. Run as
-- the production migration IAM database user after migration 001. It verifies
-- catalog state and helper behaviour without retaining test context or data.

BEGIN;

DO $production_target$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-prod@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-prod@accqui-rewards-production.iam';
  role_record pg_catalog.pg_roles%ROWTYPE;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform' THEN
    RAISE EXCEPTION 'production platform database mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF session_user <> migration_role
    OR current_user <> migration_role
  THEN
    RAISE EXCEPTION 'production migration IAM database user is required'
      USING ERRCODE = '42501';
  END IF;

  FOR role_record IN
    SELECT roles.*
    FROM pg_catalog.pg_roles AS roles
    WHERE roles.rolname IN (migration_role, runtime_role)
  LOOP
    IF role_record.rolsuper
      OR role_record.rolbypassrls
      OR role_record.rolcreatedb
      OR role_record.rolcreaterole
      OR role_record.rolreplication
    THEN
      RAISE EXCEPTION 'production IAM database role has unsafe attributes';
    END IF;
  END LOOP;

  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_roles AS roles
    WHERE roles.rolname IN (migration_role, runtime_role)
  ) <> 2 THEN
    RAISE EXCEPTION 'production IAM database roles are missing';
  END IF;

  IF pg_catalog.pg_has_role(runtime_role, migration_role, 'MEMBER') THEN
    RAISE EXCEPTION 'production runtime inherits migration authority';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles AS inherited_role
    WHERE inherited_role.rolname <> runtime_role
      AND pg_catalog.pg_has_role(
        runtime_role,
        inherited_role.oid,
        'MEMBER'
      )
      AND (
        inherited_role.rolsuper
        OR inherited_role.rolbypassrls
        OR inherited_role.rolcreatedb
        OR inherited_role.rolcreaterole
        OR inherited_role.rolreplication
      )
  ) THEN
    RAISE EXCEPTION 'production runtime inherits a privileged role';
  END IF;
END
$production_target$;

DO $runtime_privileges$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-prod@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-prod@accqui-rewards-production.iam';
  helper_oid oid := pg_catalog.to_regprocedure(
    'app_identity.current_user_id()'
  );
  helper_record pg_catalog.pg_proc%ROWTYPE;
BEGIN
  IF helper_oid IS NULL THEN
    RAISE EXCEPTION 'production identity helper is missing';
  END IF;

  SELECT * INTO STRICT helper_record
  FROM pg_catalog.pg_proc AS routine
  WHERE routine.oid = helper_oid;

  IF helper_record.proowner <>
    (SELECT roles.oid FROM pg_catalog.pg_roles AS roles
      WHERE roles.rolname = migration_role)
    OR helper_record.pronargs <> 0
    OR helper_record.prorettype <> 'pg_catalog.uuid'::pg_catalog.regtype
    OR helper_record.prosecdef
    OR helper_record.provolatile <> 's'
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(helper_record.proconfig) AS setting(value)
      WHERE setting.value IN ('search_path=', 'search_path=""')
    )
  THEN
    RAISE EXCEPTION 'production identity helper definition is unsafe';
  END IF;

  IF NOT pg_catalog.has_schema_privilege(
    runtime_role,
    'app_identity',
    'USAGE'
  ) OR pg_catalog.has_schema_privilege(
    runtime_role,
    'app_identity',
    'CREATE'
  ) OR pg_catalog.has_schema_privilege(
    runtime_role,
    'public',
    'CREATE'
  ) OR pg_catalog.has_schema_privilege(
    runtime_role,
    'accqui_runtime',
    'CREATE'
  ) OR pg_catalog.has_database_privilege(
    runtime_role,
    pg_catalog.current_database(),
    'CREATE'
  ) THEN
    RAISE EXCEPTION 'production runtime schema privilege mismatch';
  END IF;

  IF NOT pg_catalog.has_function_privilege(
    runtime_role,
    helper_oid,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'production runtime cannot execute identity helper';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      COALESCE(
        helper_record.proacl,
        pg_catalog.acldefault('f', helper_record.proowner)
      )
    ) AS privilege
    WHERE privilege.grantee = 0
      AND privilege.privilege_type = 'EXECUTE'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      COALESCE(
        helper_record.proacl,
        pg_catalog.acldefault('f', helper_record.proowner)
      )
    ) AS privilege
    INNER JOIN pg_catalog.pg_roles AS grantee
      ON grantee.oid = privilege.grantee
    WHERE grantee.rolname = runtime_role
      AND privilege.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'production identity helper ACL is not execute-only';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname = 'app_identity'
      AND routine.oid <> helper_oid
      AND pg_catalog.has_function_privilege(
        runtime_role,
        routine.oid,
        'EXECUTE'
      )
  ) THEN
    RAISE EXCEPTION 'production runtime can execute another identity routine';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'app_identity'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND pg_catalog.has_table_privilege(
        runtime_role,
        relation.oid,
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
  ) THEN
    RAISE EXCEPTION 'production runtime has direct identity table access';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS sequence
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = sequence.relnamespace
    WHERE namespace.nspname = 'app_identity'
      -- PostgreSQL may reorder ordinary WHERE predicates and evaluate
      -- has_sequence_privilege() against a non-sequence relation first.
      -- Guard the call with CASE so catalog tables such as pg_toast_* cannot
      -- raise "is not a sequence" during this read-only acceptance check.
      AND CASE
        WHEN sequence.relkind = 'S' THEN pg_catalog.has_sequence_privilege(
          runtime_role,
          sequence.oid,
          'USAGE,SELECT,UPDATE'
        )
        ELSE false
      END
  ) THEN
    RAISE EXCEPTION 'production runtime has direct identity sequence access';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_database AS database
    WHERE database.datname = pg_catalog.current_database()
      AND pg_catalog.pg_has_role(runtime_role, database.datdba, 'MEMBER')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS namespace
    WHERE namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
      AND pg_catalog.pg_has_role(runtime_role, namespace.nspowner, 'MEMBER')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
      AND pg_catalog.pg_has_role(runtime_role, relation.relowner, 'MEMBER')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
      AND pg_catalog.pg_has_role(runtime_role, routine.proowner, 'MEMBER')
  ) THEN
    RAISE EXCEPTION 'production runtime owns protected database objects';
  END IF;
END
$runtime_privileges$;

DO $force_rls_contract$
BEGIN
  IF EXISTS (
    SELECT 1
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
    WHERE helper_namespace.nspname = 'app_identity'
      AND helper.proname = 'current_user_id'
      AND pg_catalog.pg_get_function_identity_arguments(helper.oid) = ''
      AND relation.relkind IN ('r', 'p')
      AND namespace.nspname <> 'information_schema'
      AND namespace.nspname !~ '^pg_'
      AND (NOT relation.relrowsecurity OR NOT relation.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'identity policy exists without forced row-level security';
  END IF;
END
$force_rls_contract$;

SELECT pg_catalog.set_config('app.current_user_id', '', true);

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

SELECT pg_catalog.set_config(
  'app.current_user_id',
  '00000000-0000-0000-0000-000000000000',
  true
);

DO $nil_context$
BEGIN
  PERFORM app_identity.current_user_id();
  RAISE EXCEPTION 'nil identity context was accepted';
EXCEPTION
  WHEN invalid_authorization_specification THEN NULL;
END
$nil_context$;

SELECT pg_catalog.set_config('app.current_user_id', 'not-a-uuid', true);

DO $invalid_context$
BEGIN
  PERFORM app_identity.current_user_id();
  RAISE EXCEPTION 'invalid identity context was accepted';
EXCEPTION
  WHEN invalid_authorization_specification THEN NULL;
END
$invalid_context$;

ROLLBACK;

\set ON_ERROR_STOP on

-- Production-only Cloud SQL authorisation context. Apply while connected as
-- the production migration IAM database user to the isolated accqui_platform
-- database. The application runtime receives no ownership or direct identity
-- data access; it can only execute the fail-closed identity helper.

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

  IF migration_role = runtime_role THEN
    RAISE EXCEPTION 'production migration and runtime roles must be distinct';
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
      RAISE EXCEPTION 'production IAM database role has privileged attributes';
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

CREATE SCHEMA IF NOT EXISTS accqui_runtime;
REVOKE ALL ON SCHEMA accqui_runtime FROM PUBLIC;

CREATE TABLE IF NOT EXISTS accqui_runtime.schema_migrations (
  migration_key text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE SCHEMA IF NOT EXISTS app_identity;
REVOKE ALL ON SCHEMA app_identity FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_identity.current_user_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  raw_user_id text := NULLIF(
    pg_catalog.current_setting('app.current_user_id', true),
    ''
  );
BEGIN
  IF raw_user_id IS NULL
    OR raw_user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR raw_user_id = '00000000-0000-0000-0000-000000000000'
  THEN
    RAISE EXCEPTION 'verified platform identity is required'
      USING ERRCODE = '28000';
  END IF;

  RETURN raw_user_id::uuid;
EXCEPTION
  WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'verified platform identity is required'
      USING ERRCODE = '28000';
END
$function$;

-- Remove every implicit or inherited-looking direct path in the identity
-- schema before granting the one runtime capability this contract permits.
REVOKE ALL ON SCHEMA app_identity FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
REVOKE ALL ON ALL TABLES IN SCHEMA app_identity FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA app_identity FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA app_identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA app_identity FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_identity FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";

ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE ALL ON TABLES FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE ALL ON SEQUENCES FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE
  "accqui-platform-migrate-prod@accqui-rewards-production.iam"
  IN SCHEMA app_identity REVOKE EXECUTE ON FUNCTIONS FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";

REVOKE CREATE ON DATABASE accqui_platform FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
REVOKE CREATE ON SCHEMA public, accqui_runtime, app_identity FROM
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";

GRANT USAGE ON SCHEMA app_identity TO
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION app_identity.current_user_id() TO
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";

DO $force_identity_rls$
DECLARE
  protected_relation record;
BEGIN
  -- Use catalog dependencies rather than rendered policy text. This remains
  -- correct when a policy was created under a search_path that omits the
  -- app_identity schema qualification from pg_get_expr output.
  FOR protected_relation IN
    SELECT DISTINCT
      namespace.nspname AS schema_name,
      relation.relname AS relation_name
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
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',
      protected_relation.schema_name,
      protected_relation.relation_name
    );
    EXECUTE pg_catalog.format(
      'ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY',
      protected_relation.schema_name,
      protected_relation.relation_name
    );
  END LOOP;
END
$force_identity_rls$;

DO $runtime_contract$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-prod@accqui-rewards-production.iam';
BEGIN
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
$runtime_contract$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('production/001_platform_authorisation_context')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

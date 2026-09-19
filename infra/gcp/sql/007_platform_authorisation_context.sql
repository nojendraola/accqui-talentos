\set ON_ERROR_STOP on

-- Server-only Cloud SQL authorisation context. Domain migrations may use this
-- helper only after enabling and forcing RLS on their tables, indexing every
-- ownership/membership column used by policy predicates and granting the
-- runtime only the exact table operations that domain requires.

BEGIN;

-- The platform restore and ownership bootstrap provide this schema. Avoid an
-- unconditional database-level CREATE privilege check when it already exists;
-- an unbootstrapped environment still fails closed if the migration identity
-- cannot create the missing schema.
DO $identity_schema$
BEGIN
  IF pg_catalog.to_regnamespace('app_identity') IS NULL THEN
    EXECUTE 'CREATE SCHEMA app_identity';
  END IF;
END
$identity_schema$;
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

REVOKE ALL ON FUNCTION app_identity.current_user_id() FROM PUBLIC;

DO $runtime_contract$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  role_record pg_catalog.pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO role_record
  FROM pg_catalog.pg_roles
  WHERE rolname = runtime_role;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'platform runtime role is missing';
  END IF;

  IF role_record.rolsuper
    OR role_record.rolbypassrls
    OR role_record.rolcreatedb
    OR role_record.rolcreaterole
    OR role_record.rolreplication
  THEN
    RAISE EXCEPTION 'platform runtime role has privileged attributes';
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
    RAISE EXCEPTION 'platform runtime role owns protected database objects';
  END IF;

  IF pg_catalog.has_schema_privilege(runtime_role, 'public', 'CREATE')
    OR pg_catalog.has_schema_privilege(runtime_role, 'app_identity', 'CREATE')
  THEN
    RAISE EXCEPTION 'platform runtime role can create protected objects';
  END IF;
END
$runtime_contract$;

REVOKE CREATE ON SCHEMA public FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
REVOKE ALL ON SCHEMA app_identity FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
REVOKE ALL ON ALL TABLES IN SCHEMA app_identity FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

GRANT USAGE ON SCHEMA app_identity TO
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION app_identity.current_user_id() TO
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('007_platform_authorisation_context')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

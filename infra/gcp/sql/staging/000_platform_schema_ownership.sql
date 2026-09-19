\set ON_ERROR_STOP on

-- Staging-only post-restore ownership boundary. Cloud SQL imports the sealed
-- platform snapshot as postgres; application migrations run as the IAM
-- migration identity. This one-time bootstrap transfers only restored
-- application objects to a non-login owner role inherited by that migration
-- identity. The runtime identity receives no ownership or data privileges.

BEGIN;

DO $boundary$
DECLARE
  schema_owner constant text := 'accqui-platform-schema-owner-stg';
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  role_record pg_catalog.pg_roles%ROWTYPE;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> 'postgres'
    OR current_user <> 'postgres'
  THEN
    RAISE EXCEPTION 'staging ownership bootstrap target mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = schema_owner
  ) THEN
    EXECUTE pg_catalog.format(
      'CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE '
      || 'NOINHERIT NOREPLICATION NOBYPASSRLS',
      schema_owner
    );
  END IF;

  FOR role_record IN
    SELECT roles.*
    FROM pg_catalog.pg_roles AS roles
    WHERE roles.rolname IN (schema_owner, migration_role, runtime_role)
  LOOP
    IF role_record.rolsuper
      OR role_record.rolcreatedb
      OR role_record.rolcreaterole
      OR role_record.rolreplication
      OR role_record.rolbypassrls
      OR (role_record.rolname = schema_owner AND role_record.rolcanlogin)
    THEN
      RAISE EXCEPTION 'staging database role has forbidden attributes';
    END IF;
  END LOOP;

  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_roles AS roles
    WHERE roles.rolname IN (schema_owner, migration_role, runtime_role)
  ) <> 3 THEN
    RAISE EXCEPTION 'staging database role is missing';
  END IF;
END
$boundary$;

REVOKE "accqui-platform-schema-owner-stg" FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
REVOKE "accqui-platform-migrate-stg@accqui-rewards-production.iam" FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT "accqui-platform-schema-owner-stg" TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam";

ALTER DATABASE accqui_platform OWNER TO "accqui-platform-schema-owner-stg";

DO $transfer_schemas$
DECLARE
  schema_name text;
BEGIN
  FOR schema_name IN
    SELECT namespace.nspname
    FROM pg_catalog.pg_namespace AS namespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER SCHEMA %I OWNER TO %I',
      schema_name,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$transfer_schemas$;

DO $transfer_relations$
DECLARE
  relation record;
  alter_kind text;
BEGIN
  FOR relation IN
    SELECT namespace.nspname AS schema_name,
      class.relname AS relation_name,
      class.relkind
    FROM pg_catalog.pg_class AS class
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = class.relnamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND class.relkind IN ('r', 'p', 'S', 'v', 'm', 'f')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_class'::pg_catalog.regclass
          AND dependency.objid = class.oid
          AND dependency.deptype = 'e'
      )
    ORDER BY CASE class.relkind WHEN 'S' THEN 2 ELSE 1 END,
      namespace.nspname,
      class.relname
  LOOP
    alter_kind := CASE relation.relkind
      WHEN 'S' THEN 'SEQUENCE'
      WHEN 'v' THEN 'VIEW'
      WHEN 'm' THEN 'MATERIALIZED VIEW'
      WHEN 'f' THEN 'FOREIGN TABLE'
      ELSE 'TABLE'
    END;
    EXECUTE pg_catalog.format(
      'ALTER %s %I.%I OWNER TO %I',
      alter_kind,
      relation.schema_name,
      relation.relation_name,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$transfer_relations$;

DO $transfer_routines$
DECLARE
  routine record;
  alter_kind text;
BEGIN
  FOR routine IN
    SELECT namespace.nspname AS schema_name,
      procedure.proname AS routine_name,
      procedure.prokind,
      pg_catalog.pg_get_function_identity_arguments(procedure.oid) AS arguments
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
          AND dependency.objid = procedure.oid
          AND dependency.deptype = 'e'
      )
  LOOP
    alter_kind := CASE routine.prokind
      WHEN 'p' THEN 'PROCEDURE'
      WHEN 'a' THEN 'AGGREGATE'
      ELSE 'FUNCTION'
    END;
    EXECUTE pg_catalog.format(
      'ALTER %s %I.%I(%s) OWNER TO %I',
      alter_kind,
      routine.schema_name,
      routine.routine_name,
      routine.arguments,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$transfer_routines$;

DO $transfer_types$
DECLARE
  type_record record;
BEGIN
  FOR type_record IN
    SELECT namespace.nspname AS schema_name, type.typname AS type_name
    FROM pg_catalog.pg_type AS type
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND type.typtype IN ('d', 'e', 'r')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_type'::pg_catalog.regclass
          AND dependency.objid = type.oid
          AND dependency.deptype = 'e'
      )
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TYPE %I.%I OWNER TO %I',
      type_record.schema_name,
      type_record.type_name,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$transfer_types$;

REVOKE ALL ON DATABASE accqui_platform FROM PUBLIC;
REVOKE ALL ON DATABASE accqui_platform FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT CONNECT ON DATABASE accqui_platform TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

DO $revoke_runtime$
DECLARE
  schema_name text;
BEGIN
  FOR schema_name IN
    SELECT namespace.nspname
    FROM pg_catalog.pg_namespace AS namespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON SCHEMA %I FROM PUBLIC, %I',
      schema_name,
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    );
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM PUBLIC, %I',
      schema_name,
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    );
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM PUBLIC, %I',
      schema_name,
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    );
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM PUBLIC, %I',
      schema_name,
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    );
  END LOOP;
END
$revoke_runtime$;

DO $acceptance$
DECLARE
  schema_owner constant text := 'accqui-platform-schema-owner-stg';
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF NOT pg_catalog.pg_has_role(migration_role, schema_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(runtime_role, schema_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(runtime_role, migration_role, 'MEMBER')
  THEN
    RAISE EXCEPTION 'staging ownership membership mismatch';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_database AS database
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = database.datdba
    WHERE database.datname = 'accqui_platform'
      AND owner.rolname = schema_owner
  ) THEN
    RAISE EXCEPTION 'staging database owner mismatch';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS namespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = namespace.nspowner
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND owner.rolname <> schema_owner
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS class
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = class.relnamespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = class.relowner
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND class.relkind IN ('r', 'p', 'S', 'v', 'm', 'f')
      AND owner.rolname <> schema_owner
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = procedure.proowner
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND owner.rolname <> schema_owner
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_type AS type
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = type.typowner
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND type.typtype IN ('d', 'e', 'r')
      AND owner.rolname <> schema_owner
  ) THEN
    RAISE EXCEPTION 'staging application object owner mismatch';
  END IF;

  IF pg_catalog.has_database_privilege(runtime_role, 'accqui_platform', 'CREATE')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_namespace AS namespace
      WHERE namespace.nspname IN (
        'public',
        'app_identity',
        'auth',
        'storage',
        'migration_control'
      )
        AND pg_catalog.has_schema_privilege(
          runtime_role,
          namespace.oid,
          'USAGE,CREATE'
        )
    )
  THEN
    RAISE EXCEPTION 'staging runtime retained owner-like privileges';
  END IF;
END
$acceptance$;

COMMIT;

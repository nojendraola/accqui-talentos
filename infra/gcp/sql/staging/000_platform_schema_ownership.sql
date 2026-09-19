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

  IF pg_catalog.pg_has_role(runtime_role, migration_role, 'MEMBER') THEN
    RAISE EXCEPTION 'staging runtime inherits migration authority';
  END IF;
END
$boundary$;

DO $preflight$
DECLARE
  allowed_owner text;
BEGIN
  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_namespace AS namespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
  ) <> 5 THEN
    RAISE EXCEPTION 'staging restored schema set is incomplete';
  END IF;

  IF pg_catalog.to_regnamespace('accqui_runtime') IS NOT NULL THEN
    RAISE EXCEPTION 'staging runtime schema already exists';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS namespace
    INNER JOIN pg_catalog.pg_depend AS dependency
      ON dependency.classid = 'pg_catalog.pg_namespace'::pg_catalog.regclass
      AND dependency.objid = namespace.oid
      AND dependency.deptype = 'e'
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
  ) THEN
    RAISE EXCEPTION 'staging application schema belongs to an extension';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dependency
    INNER JOIN pg_catalog.pg_class AS class
      ON dependency.classid = 'pg_catalog.pg_class'::pg_catalog.regclass
      AND dependency.objid = class.oid
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = class.relnamespace
    WHERE dependency.deptype = 'e'
      AND namespace.nspname IN (
        'public',
        'app_identity',
        'auth',
        'storage',
        'migration_control'
      )
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dependency
    INNER JOIN pg_catalog.pg_proc AS procedure
      ON dependency.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
      AND dependency.objid = procedure.oid
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    WHERE dependency.deptype = 'e'
      AND namespace.nspname IN (
        'public',
        'app_identity',
        'auth',
        'storage',
        'migration_control'
      )
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_depend AS dependency
    INNER JOIN pg_catalog.pg_type AS type
      ON dependency.classid = 'pg_catalog.pg_type'::pg_catalog.regclass
      AND dependency.objid = type.oid
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    WHERE dependency.deptype = 'e'
      AND namespace.nspname IN (
        'public',
        'app_identity',
        'auth',
        'storage',
        'migration_control'
      )
  ) THEN
    RAISE EXCEPTION 'staging extension member exists in an application schema';
  END IF;

  allowed_owner := 'accqui-platform-schema-owner-stg';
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
      AND owner.rolname NOT IN ('postgres', 'pg_database_owner', allowed_owner)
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
      AND class.relkind IN ('r', 'p', 'S', 'v', 'm', 'f', 'c', 'i', 'I')
      AND owner.rolname NOT IN ('postgres', allowed_owner)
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
      AND owner.rolname NOT IN ('postgres', allowed_owner)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_type AS type
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = type.typowner
    LEFT JOIN pg_catalog.pg_class AS relation ON relation.oid = type.typrelid
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control'
    )
      AND type.typtype IN ('b', 'c', 'd', 'e', 'm', 'r')
      AND NOT (type.typelem <> 0 AND type.typarray = 0)
      AND NOT (
        type.typtype = 'c'
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      )
      AND owner.rolname NOT IN ('postgres', allowed_owner)
  ) THEN
    RAISE EXCEPTION 'staging restored object has an unexpected owner';
  END IF;
END
$preflight$;

REVOKE "accqui-platform-schema-owner-stg" FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT "accqui-platform-schema-owner-stg" TO postgres
  WITH INHERIT FALSE, SET TRUE;
GRANT "accqui-platform-schema-owner-stg" TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam"
  WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;

CREATE SCHEMA IF NOT EXISTS accqui_runtime;

DO $owner_schema_capability$
DECLARE
  schema_name text;
BEGIN
  FOREACH schema_name IN ARRAY ARRAY[
    'public',
    'app_identity',
    'auth',
    'storage',
    'migration_control',
    'accqui_runtime'
  ]
  LOOP
    EXECUTE pg_catalog.format(
      'GRANT USAGE, CREATE ON SCHEMA %I TO %I',
      schema_name,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$owner_schema_capability$;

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
      'migration_control',
      'accqui_runtime'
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
      'REVOKE ALL ON ALL ROUTINES IN SCHEMA %I FROM PUBLIC, %I',
      schema_name,
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    );
  END LOOP;
END
$revoke_runtime$;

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
      'migration_control',
      'accqui_runtime'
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
      'migration_control',
      'accqui_runtime'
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
  alter_kind text;
BEGIN
  FOR type_record IN
    SELECT namespace.nspname AS schema_name,
      type.typname AS type_name,
      type.typtype
    FROM pg_catalog.pg_type AS type
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    LEFT JOIN pg_catalog.pg_class AS relation ON relation.oid = type.typrelid
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      -- PostgreSQL changes the generated multirange owner with its range.
      AND type.typtype IN ('b', 'c', 'd', 'e', 'r')
      AND NOT (type.typelem <> 0 AND type.typarray = 0)
      AND NOT (
        type.typtype = 'c'
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_type'::pg_catalog.regclass
          AND dependency.objid = type.oid
          AND dependency.deptype = 'e'
      )
  LOOP
    alter_kind := CASE type_record.typtype
      WHEN 'd' THEN 'DOMAIN'
      ELSE 'TYPE'
    END;
    EXECUTE pg_catalog.format(
      'ALTER %s %I.%I OWNER TO %I',
      alter_kind,
      type_record.schema_name,
      type_record.type_name,
      'accqui-platform-schema-owner-stg'
    );
  END LOOP;
END
$transfer_types$;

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
      'migration_control',
      'accqui_runtime'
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

REVOKE ALL ON DATABASE accqui_platform FROM PUBLIC;
REVOKE CREATE, TEMPORARY ON DATABASE accqui_platform FROM
  "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT CONNECT ON DATABASE accqui_platform TO
  "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

REVOKE "accqui-platform-schema-owner-stg" FROM postgres
  GRANTED BY postgres;

DO $acceptance$
DECLARE
  schema_owner constant text := 'accqui-platform-schema-owner-stg';
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF NOT pg_catalog.pg_has_role(migration_role, schema_owner, 'USAGE')
    OR pg_catalog.pg_has_role(migration_role, schema_owner, 'SET')
    OR pg_catalog.pg_has_role(runtime_role, schema_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(runtime_role, migration_role, 'MEMBER')
  THEN
    RAISE EXCEPTION 'staging ownership capability mismatch';
  END IF;

  IF (
      SELECT pg_catalog.count(*)
      FROM pg_catalog.pg_auth_members AS membership
      INNER JOIN pg_catalog.pg_roles AS granted_role
        ON granted_role.oid = membership.roleid
      INNER JOIN pg_catalog.pg_roles AS member_role
        ON member_role.oid = membership.member
      WHERE granted_role.rolname = schema_owner
        AND member_role.rolname = migration_role
        AND membership.inherit_option
        AND NOT membership.set_option
        AND NOT membership.admin_option
    ) <> 1
  THEN
    RAISE EXCEPTION 'staging ownership edge mismatch';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    INNER JOIN pg_catalog.pg_roles AS granted_role
      ON granted_role.oid = membership.roleid
    INNER JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    WHERE granted_role.rolname = schema_owner
      AND member_role.rolname <> migration_role
      AND (
        membership.inherit_option
        OR membership.set_option
        OR NOT membership.admin_option
      )
  )
  THEN
    RAISE EXCEPTION 'staging ownership administrator capability mismatch';
  END IF;

  IF (
      SELECT pg_catalog.count(*)
      FROM pg_catalog.pg_auth_members AS membership
      INNER JOIN pg_catalog.pg_roles AS granted_role
        ON granted_role.oid = membership.roleid
      INNER JOIN pg_catalog.pg_roles AS member_role
        ON member_role.oid = membership.member
      WHERE granted_role.rolname = schema_owner
        AND member_role.rolname = 'postgres'
        AND NOT membership.inherit_option
        AND NOT membership.set_option
        AND membership.admin_option
    ) <> 1
  THEN
    RAISE EXCEPTION 'staging bootstrap administrator edge mismatch';
  END IF;

  IF (
      SELECT pg_catalog.count(*)
      FROM pg_catalog.pg_auth_members AS membership
      INNER JOIN pg_catalog.pg_roles AS granted_role
        ON granted_role.oid = membership.roleid
      WHERE granted_role.rolname = schema_owner
    ) <> 2
  THEN
    RAISE EXCEPTION 'staging ownership membership allowlist mismatch';
  END IF;

  IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members AS membership
      INNER JOIN pg_catalog.pg_roles AS member_role
        ON member_role.oid = membership.member
      WHERE member_role.rolname = schema_owner
    )
  THEN
    RAISE EXCEPTION 'staging owner inherits another role';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_database AS database
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = database.datdba
    WHERE database.datname = 'accqui_platform'
      AND owner.rolname = 'postgres'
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
      'migration_control',
      'accqui_runtime'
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
      'migration_control',
      'accqui_runtime'
    )
      AND class.relkind IN ('r', 'p', 'S', 'v', 'm', 'f', 'c')
      AND owner.rolname <> schema_owner
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_class'::pg_catalog.regclass
          AND dependency.objid = class.oid
          AND dependency.deptype = 'e'
      )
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
      'migration_control',
      'accqui_runtime'
    )
      AND owner.rolname <> schema_owner
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
          AND dependency.objid = procedure.oid
          AND dependency.deptype = 'e'
      )
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_type AS type
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = type.typnamespace
    INNER JOIN pg_catalog.pg_roles AS owner ON owner.oid = type.typowner
    LEFT JOIN pg_catalog.pg_class AS relation ON relation.oid = type.typrelid
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      AND type.typtype IN ('b', 'c', 'd', 'e', 'm', 'r')
      AND NOT (type.typelem <> 0 AND type.typarray = 0)
      AND NOT (
        type.typtype = 'c'
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      )
      AND owner.rolname <> schema_owner
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend AS dependency
        WHERE dependency.classid = 'pg_catalog.pg_type'::pg_catalog.regclass
          AND dependency.objid = type.oid
          AND dependency.deptype = 'e'
      )
  ) THEN
    RAISE EXCEPTION 'staging application object owner mismatch';
  END IF;

  IF pg_catalog.has_database_privilege(runtime_role, 'accqui_platform', 'CREATE')
    OR pg_catalog.has_database_privilege(runtime_role, 'accqui_platform', 'TEMPORARY')
    OR pg_catalog.has_database_privilege(migration_role, 'accqui_platform', 'CREATE')
    OR pg_catalog.has_database_privilege(migration_role, 'accqui_platform', 'TEMPORARY')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_namespace AS namespace
      WHERE namespace.nspname IN (
        'public',
        'app_identity',
        'auth',
        'storage',
        'migration_control',
        'accqui_runtime'
      )
        AND (
          pg_catalog.has_schema_privilege(runtime_role, namespace.oid, 'USAGE')
          OR pg_catalog.has_schema_privilege(runtime_role, namespace.oid, 'CREATE')
        )
    )
  THEN
    RAISE EXCEPTION 'staging runtime retained owner-like privileges';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS class
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = class.relnamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      AND CASE
        WHEN class.relkind IN ('r', 'p', 'v', 'm', 'f') THEN
          pg_catalog.has_table_privilege(
            runtime_role,
            class.oid,
            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
          )
        ELSE false
      END
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      AND pg_catalog.has_function_privilege(runtime_role, procedure.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'staging runtime retained application object privileges';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS class
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = class.relnamespace
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      AND CASE
        WHEN class.relkind = 'S' THEN
          pg_catalog.has_sequence_privilege(
            runtime_role,
            class.oid,
            'USAGE,SELECT,UPDATE'
          )
        ELSE false
      END
  ) THEN
    RAISE EXCEPTION 'staging runtime retained sequence privileges';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(
        procedure.proacl,
        pg_catalog.acldefault('f', procedure.proowner)
      )
    ) AS privilege
    WHERE namespace.nspname IN (
      'public',
      'app_identity',
      'auth',
      'storage',
      'migration_control',
      'accqui_runtime'
    )
      AND privilege.grantee = 0
  ) THEN
    RAISE EXCEPTION 'staging PUBLIC routine privilege remains';
  END IF;
END
$acceptance$;

COMMIT;

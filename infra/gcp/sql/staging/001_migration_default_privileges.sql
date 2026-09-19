\set ON_ERROR_STOP on

-- Run as the staging migration IAM database user after the post-restore owner
-- bootstrap and before any domain migration creates new objects.

BEGIN;

DO $target$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  owner_role constant text := 'accqui-platform-schema-owner-stg';
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> migration_role
    OR current_user <> migration_role
    OR NOT pg_catalog.pg_has_role(migration_role, owner_role, 'USAGE')
    OR pg_catalog.pg_has_role(migration_role, owner_role, 'SET')
  THEN
    RAISE EXCEPTION 'staging migration default-privilege target mismatch'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

-- PostgreSQL's implicit defaults grant routine EXECUTE and type USAGE to
-- PUBLIC globally. A schema-scoped revoke cannot override those defaults.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE USAGE ON TYPES FROM PUBLIC;

DO $schema_defaults$
DECLARE
  schema_name text;
  object_kind text;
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
    IF pg_catalog.to_regnamespace(schema_name) IS NULL THEN
      RAISE EXCEPTION 'staging migration default-privilege schema is missing';
    END IF;
    FOREACH object_kind IN ARRAY ARRAY[
      'TABLES',
      'SEQUENCES',
      'ROUTINES',
      'TYPES'
    ]
    LOOP
      EXECUTE pg_catalog.format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA %I '
        || 'REVOKE ALL ON %s FROM PUBLIC',
        schema_name,
        object_kind
      );
    END LOOP;
  END LOOP;
END
$schema_defaults$;

DO $acceptance$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  migration_oid oid;
BEGIN
  SELECT role.oid INTO STRICT migration_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = migration_role;

  IF (
    SELECT pg_catalog.count(DISTINCT defaults.defaclobjtype)
    FROM pg_catalog.pg_default_acl AS defaults
    WHERE defaults.defaclrole = migration_oid
      AND defaults.defaclnamespace = 0
      AND defaults.defaclobjtype IN ('f', 'T')
  ) <> 2 THEN
    RAISE EXCEPTION 'staging global default ACL rows are missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_default_acl AS defaults
    CROSS JOIN LATERAL pg_catalog.aclexplode(defaults.defaclacl) AS privilege
    WHERE defaults.defaclrole = migration_oid
      AND (
        defaults.defaclnamespace = 0
        OR defaults.defaclnamespace IN (
          SELECT namespace.oid
          FROM pg_catalog.pg_namespace AS namespace
          WHERE namespace.nspname IN (
            'public',
            'app_identity',
            'auth',
            'storage',
            'migration_control',
            'accqui_runtime'
          )
        )
      )
      AND privilege.grantee = 0
  ) THEN
    RAISE EXCEPTION 'staging migration default ACL grants PUBLIC authority';
  END IF;

  INSERT INTO accqui_runtime.schema_migrations (migration_key)
  VALUES ('staging/001_migration_default_privileges')
  ON CONFLICT (migration_key) DO NOTHING;
END
$acceptance$;

COMMIT;

\set ON_ERROR_STOP on

-- Transitional restore-only roles referenced by the accepted rehearsal dump.
-- They cannot log in and receive no platform/runtime IAM membership. Existing
-- Supabase policies can therefore be restored for comparison without granting
-- application authority on Cloud SQL.

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'accqui-platform-runtime-stg@accqui-rewards-production.iam'
  ) THEN
    CREATE ROLE "accqui-platform-runtime-stg@accqui-rewards-production.iam"
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'accqui-platform-migrate-stg@accqui-rewards-production.iam'
  ) THEN
    CREATE ROLE "accqui-platform-migrate-stg@accqui-rewards-production.iam"
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$roles$;

REVOKE ALL ON DATABASE accqui_platform FROM
  anon,
  authenticated,
  service_role,
  "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  "accqui-platform-migrate-stg@accqui-rewards-production.iam";

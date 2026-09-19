\set ON_ERROR_STOP on

-- Hosted, rollback-only privilege acceptance for migration 005.

BEGIN;

DO $acceptance$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform_rehearsal_20260917' THEN
    RAISE EXCEPTION 'shadow acceptance target database mismatch';
  END IF;

  IF NOT has_schema_privilege(
    migration_role,
    'accqui_runtime',
    'USAGE'
  ) THEN
    RAISE EXCEPTION 'migration identity lacks accqui_runtime usage';
  END IF;

  IF NOT has_function_privilege(
    migration_role,
    'accqui_runtime.read_waitlist_shadow()',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    migration_role,
    'accqui_runtime.apply_waitlist_shadow(jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'migration identity lacks reconciliation execution';
  END IF;

  IF has_table_privilege(migration_role, 'public.waitlist', 'SELECT')
    OR has_table_privilege(migration_role, 'public.waitlist', 'INSERT')
    OR has_table_privilege(migration_role, 'public.waitlist', 'UPDATE')
    OR has_table_privilege(migration_role, 'public.waitlist', 'DELETE')
  THEN
    RAISE EXCEPTION 'migration identity has direct waitlist privileges';
  END IF;

  IF has_function_privilege(
    runtime_role,
    'accqui_runtime.read_waitlist_shadow()',
    'EXECUTE'
  ) OR has_function_privilege(
    runtime_role,
    'accqui_runtime.apply_waitlist_shadow(jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'application runtime can execute reconciliation functions';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS acl
    WHERE routine.oid IN (
      'accqui_runtime.read_waitlist_shadow()'::regprocedure,
      'accqui_runtime.apply_waitlist_shadow(jsonb)'::regprocedure
    )
    AND acl.privilege_type = 'EXECUTE'
    AND acl.grantee NOT IN (
      routine.proowner,
      pg_catalog.to_regrole(migration_role)::oid
    )
  ) THEN
    RAISE EXCEPTION 'unexpected reconciliation function execute grantee';
  END IF;

  IF pg_catalog.to_regprocedure(
    'migration_control.read_waitlist_shadow()'
  ) IS NOT NULL OR pg_catalog.to_regprocedure(
    'migration_control.apply_waitlist_shadow(jsonb)'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'legacy reconciliation function remains reachable';
  END IF;

  IF pg_catalog.to_regnamespace('migration_control') IS NOT NULL
    AND has_schema_privilege(migration_role, 'migration_control', 'USAGE')
  THEN
    RAISE EXCEPTION 'legacy migration schema usage remains granted';
  END IF;
END
$acceptance$;

SELECT count(*) AS current_rows
FROM accqui_runtime.read_waitlist_shadow();

ROLLBACK;

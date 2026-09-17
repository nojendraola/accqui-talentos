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
    'migration_control',
    'USAGE'
  ) THEN
    RAISE EXCEPTION 'migration identity lacks migration_control usage';
  END IF;

  IF NOT has_function_privilege(
    migration_role,
    'migration_control.read_waitlist_shadow()',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    migration_role,
    'migration_control.apply_waitlist_shadow(jsonb)',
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
    'migration_control.read_waitlist_shadow()',
    'EXECUTE'
  ) OR has_function_privilege(
    runtime_role,
    'migration_control.apply_waitlist_shadow(jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'application runtime can execute reconciliation functions';
  END IF;
END
$acceptance$;

SELECT count(*) AS current_rows
FROM migration_control.read_waitlist_shadow();

ROLLBACK;

\set ON_ERROR_STOP on

BEGIN;

-- Rollback-only acceptance. Run as the migration identity after 001.
DO $acceptance$
DECLARE
  routine record;
  runtime_role text;
BEGIN
  FOR routine IN
    SELECT
      procedure.oid,
      procedure.prosecdef,
      procedure.proconfig,
      owner.rolname AS owner_name
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    INNER JOIN pg_catalog.pg_roles AS owner
      ON owner.oid = procedure.proowner
    WHERE namespace.nspname = 'accqui_runtime'
      AND procedure.proname IN (
        'recruitment_application_matches',
        'recruitment_draft_guard',
        'recruitment_draft_snapshot',
        'recruitment_draft_answers',
        'recruitment_submission_snapshot',
        'recruitment_candidate_applications'
      )
  LOOP
    IF routine.prosecdef IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'recruitment routine is not security definer';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(routine.proconfig) AS setting(value)
      WHERE setting.value IN ('search_path=', 'search_path=""')
    ) THEN
      RAISE EXCEPTION 'recruitment routine search path is not empty';
    END IF;
    IF routine.owner_name LIKE 'accqui-platform-runtime-%' THEN
      RAISE EXCEPTION 'runtime role owns a recruitment routine';
    END IF;
    IF pg_catalog.has_function_privilege('public', routine.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'public can execute a recruitment routine';
    END IF;
  END LOOP;

  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = runtime_role
    ) THEN
      IF pg_catalog.has_table_privilege(runtime_role, 'public.applicants', 'SELECT')
        OR pg_catalog.has_table_privilege(
          runtime_role,
          'public.candidate_answers',
          'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          runtime_role,
          'public.email_otp_codes',
          'SELECT'
        )
      THEN
        RAISE EXCEPTION 'runtime has direct recruitment table access';
      END IF;
    END IF;
  END LOOP;
END
$acceptance$;

-- Missing actor context must fail before candidate data can be returned.
DO $missing_actor$
BEGIN
  PERFORM *
  FROM accqui_runtime.recruitment_candidate_applications();
  RAISE EXCEPTION 'candidate status accepted a missing actor';
EXCEPTION
  WHEN others THEN
    IF SQLERRM = 'candidate status accepted a missing actor' THEN
      RAISE;
    END IF;
END
$missing_actor$;

ROLLBACK;

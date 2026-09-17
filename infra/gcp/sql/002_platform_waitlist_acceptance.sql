\set ON_ERROR_STOP on

-- Staging-only, rollback-only acceptance against the restored PostgreSQL 17
-- schema. Synthetic rows never survive this transaction.

BEGIN;

DO $privileges$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF NOT has_schema_privilege(runtime_role, 'accqui_runtime', 'USAGE') THEN
    RAISE EXCEPTION 'runtime lacks accqui_runtime schema usage';
  END IF;
  IF NOT has_function_privilege(
    runtime_role,
    'accqui_runtime.join_waitlist(text,text,text,text,text,text,text,text,text,boolean)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime lacks waitlist function execute';
  END IF;
  IF has_table_privilege(runtime_role, 'public.waitlist', 'SELECT')
    OR has_table_privilege(runtime_role, 'public.waitlist', 'INSERT')
    OR has_table_privilege(runtime_role, 'public.waitlist', 'UPDATE')
    OR has_table_privilege(runtime_role, 'public.waitlist', 'DELETE')
  THEN
    RAISE EXCEPTION 'runtime has forbidden direct waitlist table access';
  END IF;
END
$privileges$;

-- Cloud SQL's built-in postgres operator cannot impersonate an IAM database
-- role without a separate role-membership grant. The privilege block above
-- proves that the runtime has only schema usage and function execution. The
-- same exact role is exercised through SET ROLE by the disposable local PG17
-- matrix and will be exercised through ADC by the staging Cloud Run runtime.
DO $matrix$
DECLARE
  outcome text;
BEGIN
  SELECT accqui_runtime.join_waitlist(
    'accqui-staging-acceptance-plain@example.invalid',
    'London',
    'gcp-staging-acceptance',
    'acceptance',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    false
  ) INTO outcome;
  IF outcome <> 'created' THEN
    RAISE EXCEPTION 'fresh plain outcome was %', outcome;
  END IF;

  SELECT accqui_runtime.join_waitlist(
    'ACCQUI-STAGING-ACCEPTANCE-PLAIN@EXAMPLE.INVALID',
    'Other city',
    'other-source',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    false
  ) INTO outcome;
  IF outcome <> 'already_exists' THEN
    RAISE EXCEPTION 'plain duplicate outcome was %', outcome;
  END IF;

  SELECT accqui_runtime.join_waitlist(
    'accqui-staging-acceptance-plain@example.invalid',
    'London',
    'gcp-staging-acceptance',
    'acceptance',
    NULL,
    'Acceptance Renter',
    'SW1A 1AA',
    '1 Acceptance Street, London',
    'accqui.acceptance',
    true
  ) INTO outcome;
  IF outcome <> 'giveaway_completed' THEN
    RAISE EXCEPTION 'giveaway completion outcome was %', outcome;
  END IF;

  SELECT accqui_runtime.join_waitlist(
    'accqui-staging-acceptance-plain@example.invalid',
    'London',
    'gcp-staging-acceptance',
    'acceptance',
    NULL,
    'Replacement Name',
    'E1 1AA',
    'Replacement Address',
    'replacement.handle',
    true
  ) INTO outcome;
  IF outcome <> 'already_exists' THEN
    RAISE EXCEPTION 'completed giveaway duplicate outcome was %', outcome;
  END IF;
END
$matrix$;

DO $state$
DECLARE
  accepted public.waitlist%ROWTYPE;
BEGIN
  SELECT * INTO STRICT accepted
  FROM public.waitlist
  WHERE lower(email) =
    'accqui-staging-acceptance-plain@example.invalid';

  IF accepted.city <> 'London'
    OR accepted.source <> 'gcp-staging-acceptance'
    OR accepted.full_name <> 'Acceptance Renter'
    OR accepted.postcode <> 'SW1A 1AA'
    OR accepted.address <> '1 Acceptance Street, London'
    OR accepted.instagram_handle <> 'accqui.acceptance'
    OR accepted.instagram_verification_status <> 'pending'
  THEN
    RAISE EXCEPTION 'waitlist no-overwrite state mismatch';
  END IF;
END
$state$;

ROLLBACK;

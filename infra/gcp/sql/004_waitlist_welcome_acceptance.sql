\set ON_ERROR_STOP on

-- Staging-only, rollback-only acceptance for migration 003. No synthetic row
-- or transition survives this transaction.

BEGIN;

DO $privileges$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF NOT has_function_privilege(
    runtime_role,
    'accqui_runtime.join_waitlist_with_welcome(text,text,text,text,text,text,text,text,text,boolean)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    runtime_role,
    'accqui_runtime.complete_waitlist_welcome(uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime lacks welcome transition function execution';
  END IF;

  IF has_table_privilege(
    runtime_role,
    'accqui_runtime.waitlist_welcome_transitions',
    'SELECT'
  ) OR has_table_privilege(
    runtime_role,
    'accqui_runtime.waitlist_welcome_transitions',
    'INSERT'
  ) OR has_table_privilege(
    runtime_role,
    'accqui_runtime.waitlist_welcome_transitions',
    'UPDATE'
  ) OR has_table_privilege(
    runtime_role,
    'accqui_runtime.waitlist_welcome_transitions',
    'DELETE'
  ) THEN
    RAISE EXCEPTION 'runtime has forbidden direct welcome outbox access';
  END IF;
END
$privileges$;

DO $matrix$
DECLARE
  v_outcome text;
  v_created_transition uuid;
  v_replayed_transition uuid;
  v_giveaway_transition uuid;
  v_giveaway boolean;
BEGIN
  SELECT outcome, welcome_transition_id, welcome_giveaway
  INTO v_outcome, v_created_transition, v_giveaway
  FROM accqui_runtime.join_waitlist_with_welcome(
    'accqui-staging-welcome@example.invalid',
    'London',
    'gcp-staging-acceptance',
    'acceptance',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    false
  );

  IF v_outcome <> 'created'
    OR v_created_transition IS NULL
    OR v_giveaway
  THEN
    RAISE EXCEPTION 'fresh welcome transition mismatch';
  END IF;

  SELECT outcome, welcome_transition_id
  INTO v_outcome, v_replayed_transition
  FROM accqui_runtime.join_waitlist_with_welcome(
    'ACCQUI-STAGING-WELCOME@EXAMPLE.INVALID',
    'Other city',
    'other-source',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    false
  );

  IF v_outcome <> 'already_exists'
    OR v_replayed_transition <> v_created_transition
  THEN
    RAISE EXCEPTION 'pending transition replay mismatch';
  END IF;

  IF NOT accqui_runtime.complete_waitlist_welcome(v_created_transition)
    OR NOT accqui_runtime.complete_waitlist_welcome(v_created_transition)
  THEN
    RAISE EXCEPTION 'welcome completion was not idempotent';
  END IF;

  SELECT outcome, welcome_transition_id
  INTO v_outcome, v_replayed_transition
  FROM accqui_runtime.join_waitlist_with_welcome(
    'accqui-staging-welcome@example.invalid',
    'London',
    'gcp-staging-acceptance',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    false
  );

  IF v_outcome <> 'already_exists' OR v_replayed_transition IS NOT NULL THEN
    RAISE EXCEPTION 'completed transition was offered again';
  END IF;

  SELECT outcome, welcome_transition_id, welcome_giveaway
  INTO v_outcome, v_giveaway_transition, v_giveaway
  FROM accqui_runtime.join_waitlist_with_welcome(
    'accqui-staging-welcome@example.invalid',
    'London',
    'gcp-staging-acceptance',
    NULL,
    NULL,
    'Acceptance Renter',
    'SW1A 1AA',
    '1 Acceptance Street, London',
    'accqui.acceptance',
    true
  );

  IF v_outcome <> 'giveaway_completed'
    OR v_giveaway_transition IS NULL
    OR v_giveaway_transition = v_created_transition
    OR NOT v_giveaway
  THEN
    RAISE EXCEPTION 'giveaway welcome transition mismatch';
  END IF;

  IF NOT accqui_runtime.complete_waitlist_welcome(v_giveaway_transition) THEN
    RAISE EXCEPTION 'giveaway welcome completion failed';
  END IF;
END
$matrix$;

DO $state$
DECLARE
  v_rows integer;
  v_sent integer;
BEGIN
  SELECT count(*)::integer, count(*) FILTER (WHERE status = 'sent')::integer
  INTO v_rows, v_sent
  FROM accqui_runtime.waitlist_welcome_transitions AS transition
  JOIN public.waitlist AS waitlist ON waitlist.id = transition.waitlist_id
  WHERE pg_catalog.lower(waitlist.email) =
    'accqui-staging-welcome@example.invalid';

  IF v_rows <> 2 OR v_sent <> 2 THEN
    RAISE EXCEPTION 'welcome transition state mismatch';
  END IF;
END
$state$;

ROLLBACK;

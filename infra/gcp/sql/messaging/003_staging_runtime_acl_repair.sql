\set ON_ERROR_STOP on

-- One-time staging repair for an unaccepted messaging candidate that granted
-- the runtime role every function in the shared schema. Rebuild the exact
-- accepted execute allow-list without changing table privileges.

BEGIN;

DO $repair$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  routine_signature text;
  accepted_routines constant text[] := ARRAY[
    'accqui_runtime.join_waitlist(text,text,text,text,text,text,text,text,text,boolean)',
    'accqui_runtime.join_waitlist_with_welcome(text,text,text,text,text,text,text,text,text,boolean)',
    'accqui_runtime.complete_waitlist_welcome(uuid)',
    'accqui_runtime.community_display_name(uuid)',
    'accqui_runtime.create_community_discussion(text,text)',
    'accqui_runtime.add_community_comment(uuid,text)',
    'accqui_runtime.recruitment_application_matches(text)',
    'accqui_runtime.recruitment_draft_guard(uuid)',
    'accqui_runtime.recruitment_draft_snapshot(uuid)',
    'accqui_runtime.recruitment_draft_answers(uuid)',
    'accqui_runtime.recruitment_submission_snapshot(uuid)',
    'accqui_runtime.recruitment_candidate_applications()',
    'accqui_runtime.messaging_enqueue_batch(uuid,text,jsonb,uuid,timestamptz)',
    'accqui_runtime.messaging_cancel_batch(uuid)',
    'accqui_runtime.messaging_claim_due(timestamptz,timestamptz,integer)',
    'accqui_runtime.messaging_update_outbox(uuid,text,integer,timestamptz,text,timestamptz)',
    'accqui_runtime.messaging_record_send(text,text,text,text,text,text,uuid)',
    'accqui_runtime.messaging_template_override(text)',
    'accqui_runtime.messaging_save_template_override(text,text,text,text,boolean,uuid)',
    'accqui_runtime.messaging_delete_template_override(text)',
    'accqui_runtime.messaging_paused_template_keys()',
    'accqui_runtime.messaging_list_sends(text[],text,text,uuid[],integer)',
    'accqui_runtime.messaging_list_active_outbox(integer)',
    'accqui_runtime.messaging_count_outbox(text)',
    'accqui_runtime.messaging_suppress_email(text,text,text)',
    'accqui_runtime.messaging_is_suppressed(text)',
    'accqui_runtime.messaging_list_suppressions(text[],integer)',
    'accqui_runtime.messaging_create_notification(uuid,text,text,text,text)',
    'accqui_runtime.messaging_notification_snapshot(uuid,integer)',
    'accqui_runtime.messaging_mark_notification_read(uuid,uuid)',
    'accqui_runtime.messaging_mark_all_notifications_read(uuid)'
  ];
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <>
      'accqui-platform-migrate-stg@accqui-rewards-production.iam'
    OR current_user <> session_user
  THEN
    RAISE EXCEPTION 'staging messaging ACL repair target mismatch'
      USING ERRCODE = '42501';
  END IF;

  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA accqui_runtime FROM %I',
    runtime_role
  );
  FOREACH routine_signature IN ARRAY accepted_routines LOOP
    IF pg_catalog.to_regprocedure(routine_signature) IS NOT NULL THEN
      EXECUTE pg_catalog.format(
        'GRANT EXECUTE ON FUNCTION %s TO %I',
        routine_signature,
        runtime_role
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS procedure
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname = 'accqui_runtime'
      AND pg_catalog.has_function_privilege(
        runtime_role,
        procedure.oid,
        'EXECUTE'
      )
      AND procedure.oid <> ALL(
        ARRAY(
          SELECT pg_catalog.to_regprocedure(signature)::oid
          FROM pg_catalog.unnest(accepted_routines) AS signature
          WHERE pg_catalog.to_regprocedure(signature) IS NOT NULL
        )
      )
  ) THEN
    RAISE EXCEPTION 'staging runtime retains unexpected function execution';
  END IF;
END
$repair$;

COMMIT;

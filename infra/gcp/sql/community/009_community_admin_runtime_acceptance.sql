\set ON_ERROR_STOP on

-- Staging-only runtime acceptance for the Community admin authority. Supply
-- isolated imported profile IDs; no profile data or generated fixture IDs are
-- emitted. Every write and transaction-local setting is discarded by ROLLBACK.
--
--   psql \
--     --set=community_admin_acceptance_actor_id=<uuid> \
--     --set=community_non_admin_acceptance_actor_id=<uuid> \
--     --file=infra/gcp/sql/community/009_community_admin_runtime_acceptance.sql

BEGIN ISOLATION LEVEL REPEATABLE READ;

DO $target$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  relation_name text;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> runtime_role
    OR current_user <> runtime_role
  THEN
    RAISE EXCEPTION 'exact staging community runtime identity is required'
      USING ERRCODE = '42501';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'community_posts',
    'community_comments',
    'community_events',
    'audit_logs'
  ]
  LOOP
    IF pg_catalog.has_table_privilege(
      current_user,
      'public.' || relation_name,
      'INSERT,UPDATE,DELETE'
    ) THEN
      RAISE EXCEPTION 'community runtime retained direct table-write privilege';
    END IF;
  END LOOP;
END
$target$;

SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_actor_id',
  :'community_admin_acceptance_actor_id'::uuid::text,
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_non_admin_acceptance_actor_id',
  :'community_non_admin_acceptance_actor_id'::uuid::text,
  true
) IS NOT NULL AS configured;

DO $actor_inputs$
DECLARE
  admin_actor_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_actor_id'
  )::uuid;
  non_admin_actor_id uuid := pg_catalog.current_setting(
    'app.community_non_admin_acceptance_actor_id'
  )::uuid;
BEGIN
  IF admin_actor_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR non_admin_actor_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR admin_actor_id = non_admin_actor_id
  THEN
    RAISE EXCEPTION 'isolated Community acceptance actors are invalid'
      USING ERRCODE = '22023';
  END IF;
END
$actor_inputs$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.community_admin_acceptance_actor_id'),
  true
) IS NOT NULL AS configured;

DO $admin_context$
DECLARE
  context_email text;
  context_role text;
  context_count integer;
BEGIN
  SELECT pg_catalog.count(*), pg_catalog.min(admin_context.email),
    pg_catalog.min(admin_context.role)
  INTO STRICT context_count, context_email, context_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF context_count <> 1
    OR context_email IS NULL
    OR context_role NOT IN ('admin', 'super_admin')
  THEN
    RAISE EXCEPTION 'community runtime admin context acceptance failed';
  END IF;
END
$admin_context$;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_initial_posts',
  (SELECT pg_catalog.count(*)::text FROM public.community_posts),
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_initial_comments',
  (SELECT pg_catalog.count(*)::text FROM public.community_comments),
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_initial_events',
  (SELECT pg_catalog.count(*)::text FROM public.community_events),
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_announcement_id',
  accqui_runtime.create_community_announcement(
    'Cloud SQL runtime admin acceptance',
    'Rollback-only announcement fixture.',
    true
  )::text,
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_event_id',
  accqui_runtime.create_community_event(
    'Cloud SQL runtime event acceptance',
    'Rollback-only event fixture.',
    pg_catalog.now() + INTERVAL '7 days',
    'Accqui staging',
    'https://accqui.com/community'
  )::text,
  true
) IS NOT NULL AS configured;

SELECT pg_catalog.set_config(
  'app.community_admin_runtime_discussion_id',
  accqui_runtime.create_community_discussion(
    'Cloud SQL runtime discussion acceptance',
    'Rollback-only discussion fixture.'
  )::text,
  true
) IS NOT NULL AS configured;

DO $admin_mutations$
DECLARE
  admin_actor_id uuid := app_identity.current_user_id();
  announcement_id uuid := pg_catalog.current_setting(
    'app.community_admin_runtime_announcement_id'
  )::uuid;
  event_id uuid := pg_catalog.current_setting(
    'app.community_admin_runtime_event_id'
  )::uuid;
  discussion_id uuid := pg_catalog.current_setting(
    'app.community_admin_runtime_discussion_id'
  )::uuid;
  missing_id uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.community_posts AS post
    WHERE post.id = announcement_id
      AND post.author_id = admin_actor_id
      AND post.kind = 'announcement'::public.community_post_kind
      AND post.pinned IS TRUE
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.community_posts AS post
    WHERE post.id = discussion_id
      AND post.author_id = admin_actor_id
      AND post.kind = 'discussion'::public.community_post_kind
      AND post.pinned IS FALSE
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.community_events AS event
    WHERE event.id = event_id
  ) THEN
    RAISE EXCEPTION 'community runtime fixture creation failed';
  END IF;

  IF NOT accqui_runtime.set_community_post_pinned(announcement_id, false)
    OR NOT accqui_runtime.set_community_post_pinned(announcement_id, true)
    OR accqui_runtime.set_community_post_pinned(discussion_id, true)
    OR accqui_runtime.set_community_post_pinned(missing_id, true)
    OR accqui_runtime.delete_community_post(missing_id)
    OR accqui_runtime.delete_community_event(missing_id)
  THEN
    RAISE EXCEPTION 'community runtime boolean contract failed';
  END IF;

  IF NOT accqui_runtime.delete_community_post(announcement_id)
    OR NOT accqui_runtime.delete_community_event(event_id)
    OR NOT accqui_runtime.delete_community_post(discussion_id)
  THEN
    RAISE EXCEPTION 'community runtime fixture cleanup failed';
  END IF;
END
$admin_mutations$;

DO $admin_baseline$
BEGIN
  IF (SELECT pg_catalog.count(*) FROM public.community_posts)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_posts'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.community_comments)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_comments'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.community_events)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_events'
      )::bigint
  THEN
    RAISE EXCEPTION 'community runtime fixture counts did not return to baseline';
  END IF;
END
$admin_baseline$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.community_non_admin_acceptance_actor_id'),
  true
) IS NOT NULL AS configured;

DO $non_admin_refusal$
DECLARE
  context_count integer;
  target_id uuid := pg_catalog.gen_random_uuid();
BEGIN
  SELECT pg_catalog.count(*)
  INTO STRICT context_count
  FROM accqui_runtime.community_admin_context();

  IF context_count <> 0 THEN
    RAISE EXCEPTION 'non-admin community context exposed a row';
  END IF;

  BEGIN
    PERFORM accqui_runtime.create_community_announcement(
      'Refused runtime announcement',
      'This write must not happen.',
      false
    );
    RAISE EXCEPTION 'non-admin announcement unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM accqui_runtime.create_community_event(
      'Refused runtime event',
      NULL,
      NULL,
      NULL,
      NULL
    );
    RAISE EXCEPTION 'non-admin event unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM accqui_runtime.delete_community_post(target_id);
    RAISE EXCEPTION 'non-admin post deletion unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM accqui_runtime.delete_community_event(target_id);
    RAISE EXCEPTION 'non-admin event deletion unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM accqui_runtime.set_community_post_pinned(target_id, true);
    RAISE EXCEPTION 'non-admin pin mutation unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$non_admin_refusal$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.community_admin_acceptance_actor_id'),
  true
) IS NOT NULL AS configured;

DO $direct_write_refusal$
DECLARE
  attempt record;
BEGIN
  FOR attempt IN
    SELECT candidate.operation, candidate.statement
    FROM (
      VALUES
        (
          'insert community_posts'::text,
          'INSERT INTO public.community_posts (title) '
          || 'VALUES (''direct runtime write refusal'')'
        ),
        (
          'insert community_comments'::text,
          'INSERT INTO public.community_comments (post_id, body) '
          || 'VALUES (pg_catalog.gen_random_uuid(), '
          || '''direct runtime write refusal'')'
        ),
        (
          'insert community_events'::text,
          'INSERT INTO public.community_events (title) '
          || 'VALUES (''direct runtime write refusal'')'
        ),
        (
          'insert audit_logs'::text,
          'INSERT INTO public.audit_logs (action, entity_type) '
          || 'VALUES (''acceptance.refusal'', ''community'')'
        ),
        (
          'update community_posts'::text,
          'UPDATE public.community_posts SET created_at = created_at WHERE false'
        ),
        (
          'update community_comments'::text,
          'UPDATE public.community_comments SET created_at = created_at WHERE false'
        ),
        (
          'update community_events'::text,
          'UPDATE public.community_events SET created_at = created_at WHERE false'
        ),
        (
          'update audit_logs'::text,
          'UPDATE public.audit_logs SET created_at = created_at WHERE false'
        ),
        (
          'delete community_posts'::text,
          'DELETE FROM public.community_posts WHERE false'
        ),
        (
          'delete community_comments'::text,
          'DELETE FROM public.community_comments WHERE false'
        ),
        (
          'delete community_events'::text,
          'DELETE FROM public.community_events WHERE false'
        ),
        (
          'delete audit_logs'::text,
          'DELETE FROM public.audit_logs WHERE false'
        )
    ) AS candidate(operation, statement)
  LOOP
    BEGIN
      EXECUTE attempt.statement;
      RAISE EXCEPTION 'runtime direct community write unexpectedly succeeded';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;
  END LOOP;
END
$direct_write_refusal$;

DO $final_baseline$
BEGIN
  IF (SELECT pg_catalog.count(*) FROM public.community_posts)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_posts'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.community_comments)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_comments'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.community_events)
      <> pg_catalog.current_setting(
        'app.community_admin_runtime_initial_events'
      )::bigint
  THEN
    RAISE EXCEPTION 'community runtime final counts differ from baseline';
  END IF;
END
$final_baseline$;

ROLLBACK;

\set ON_ERROR_STOP on

-- Staging-only, rollback-only acceptance for Community administration. The
-- caller supplies isolated imported profiles for one admin and one non-admin:
--   psql \
--     --set=community_admin_acceptance_actor_id=<uuid> \
--     --set=community_non_admin_acceptance_actor_id=<uuid> \
--     --file=infra/gcp/sql/community/008_community_admin_acceptance.sql

BEGIN;

DO $target$
DECLARE
  migration_role constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
  runtime_role_oid oid;
  migration_role_oid oid;
  function_signature text;
  function_oid oid;
  function_record pg_catalog.pg_proc%ROWTYPE;
  relation_name text;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> migration_role
    OR current_user <> migration_role
  THEN
    RAISE EXCEPTION 'exact staging community migration identity is required'
      USING ERRCODE = '42501';
  END IF;

  SELECT role.oid INTO STRICT runtime_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role;

  SELECT role.oid INTO STRICT migration_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = migration_role;

  FOREACH relation_name IN ARRAY ARRAY[
    'community_posts',
    'community_comments',
    'community_events',
    'audit_logs',
    'profiles'
  ]
  LOOP
    IF pg_catalog.has_table_privilege(
      runtime_role,
      'public.' || relation_name,
      'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
      RAISE EXCEPTION 'community runtime retained direct table writes';
    END IF;
  END LOOP;

  FOREACH function_signature IN ARRAY ARRAY[
    'accqui_runtime.community_admin_context()',
    'accqui_runtime.create_community_announcement(text,text,boolean)',
    'accqui_runtime.create_community_event(text,text,timestamptz,text,text)',
    'accqui_runtime.delete_community_post(uuid)',
    'accqui_runtime.delete_community_event(uuid)',
    'accqui_runtime.set_community_post_pinned(uuid,boolean)'
  ]
  LOOP
    function_oid := pg_catalog.to_regprocedure(function_signature);
    IF function_oid IS NULL THEN
      RAISE EXCEPTION 'community admin function is missing';
    END IF;

    SELECT * INTO STRICT function_record
    FROM pg_catalog.pg_proc AS routine
    WHERE routine.oid = function_oid;

    IF NOT function_record.prosecdef
      OR function_record.proowner <> migration_role_oid
      OR (
        function_signature = 'accqui_runtime.community_admin_context()'
        AND function_record.provolatile <> 's'
      )
      OR (
        function_signature <> 'accqui_runtime.community_admin_context()'
        AND function_record.provolatile <> 'v'
      )
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(function_record.proconfig) AS setting(value)
        WHERE setting.value IN ('search_path=', 'search_path=""')
      )
      OR NOT pg_catalog.has_function_privilege(
        runtime_role,
        function_oid,
        'EXECUTE'
      )
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(
          COALESCE(
            function_record.proacl,
            pg_catalog.acldefault('f', function_record.proowner)
          )
        ) AS privilege
        WHERE privilege.privilege_type = 'EXECUTE'
          AND privilege.grantee NOT IN (
            function_record.proowner,
            runtime_role_oid
          )
      )
    THEN
      RAISE EXCEPTION 'community admin function boundary is unsafe';
    END IF;
  END LOOP;

  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_policy AS policy
    INNER JOIN pg_catalog.pg_class AS relation
      ON relation.oid = policy.polrelid
    INNER JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND policy.polname IN (
        'accqui cloud admin inserts community announcements',
        'accqui cloud admin reads community posts',
        'accqui cloud admin updates community announcements',
        'accqui cloud admin deletes community posts',
        'accqui cloud admin reads community events',
        'accqui cloud admin inserts community events',
        'accqui cloud admin deletes community events',
        'accqui cloud admin reads own community audit logs',
        'accqui cloud admin inserts community audit logs'
      )
      AND migration_role_oid = ANY(policy.polroles)
      AND runtime_role_oid <> ALL(policy.polroles)
  ) <> 9 THEN
    RAISE EXCEPTION 'community admin write policies are incomplete';
  END IF;
END
$target$;

SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_actor_id',
  :'community_admin_acceptance_actor_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.community_non_admin_acceptance_actor_id',
  :'community_non_admin_acceptance_actor_id'::uuid::text,
  true
);

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.community_admin_acceptance_actor_id'),
  true
);

DO $actors$
DECLARE
  admin_actor_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_actor_id'
  )::uuid;
  non_admin_actor_id uuid := pg_catalog.current_setting(
    'app.community_non_admin_acceptance_actor_id'
  )::uuid;
BEGIN
  IF admin_actor_id = non_admin_actor_id
    OR NOT EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = admin_actor_id
        AND profile.role::text IN ('admin', 'super_admin')
    )
    OR NOT EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = non_admin_actor_id
        AND profile.role::text NOT IN ('admin', 'super_admin')
    )
  THEN
    RAISE EXCEPTION 'isolated Community acceptance actors are invalid';
  END IF;
END
$actors$;

SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_initial_posts',
  (SELECT pg_catalog.count(*)::text FROM public.community_posts),
  true
);
SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_initial_events',
  (SELECT pg_catalog.count(*)::text FROM public.community_events),
  true
);
SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_initial_audits',
  (SELECT pg_catalog.count(*)::text FROM public.audit_logs),
  true
);

DO $admin_context$
DECLARE
  context_email text;
  context_role text;
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO STRICT context_email, context_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF context_email IS NULL
    OR context_role NOT IN ('admin', 'super_admin')
  THEN
    RAISE EXCEPTION 'community admin context acceptance failed';
  END IF;
END
$admin_context$;

SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_announcement_id',
  accqui_runtime.create_community_announcement(
    'Cloud SQL Community admin acceptance',
    'Rollback-only announcement body.',
    true
  )::text,
  true
);
SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_event_id',
  accqui_runtime.create_community_event(
    'Cloud SQL Community event acceptance',
    'Rollback-only event description.',
    pg_catalog.now() + INTERVAL '7 days',
    'Accqui staging',
    'https://accqui.com/community'
  )::text,
  true
);
SELECT pg_catalog.set_config(
  'app.community_admin_acceptance_discussion_id',
  accqui_runtime.create_community_discussion(
    'Cloud SQL Community wrong-kind acceptance',
    'Rollback-only discussion body.'
  )::text,
  true
);

DO $mutations$
DECLARE
  announcement_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_announcement_id'
  )::uuid;
  event_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_event_id'
  )::uuid;
  discussion_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_discussion_id'
  )::uuid;
BEGIN
  IF NOT accqui_runtime.set_community_post_pinned(announcement_id, false)
    OR NOT accqui_runtime.set_community_post_pinned(announcement_id, true)
    OR accqui_runtime.set_community_post_pinned(discussion_id, true)
    OR accqui_runtime.set_community_post_pinned(
      pg_catalog.gen_random_uuid(),
      true
    )
    OR accqui_runtime.delete_community_post(pg_catalog.gen_random_uuid())
    OR accqui_runtime.delete_community_event(pg_catalog.gen_random_uuid())
    OR NOT accqui_runtime.delete_community_post(announcement_id)
    OR NOT accqui_runtime.delete_community_event(event_id)
    OR NOT accqui_runtime.delete_community_post(discussion_id)
  THEN
    RAISE EXCEPTION 'community admin mutation acceptance failed';
  END IF;
END
$mutations$;

DO $audit_and_state$
DECLARE
  admin_actor_id uuid := app_identity.current_user_id();
  admin_email text;
  admin_role text;
  announcement_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_announcement_id'
  )::uuid;
  event_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_event_id'
  )::uuid;
  discussion_id uuid := pg_catalog.current_setting(
    'app.community_admin_acceptance_discussion_id'
  )::uuid;
  expected_audit record;
BEGIN
  SELECT profile.email, profile.role::text
  INTO STRICT admin_email, admin_role
  FROM public.profiles AS profile
  WHERE profile.id = admin_actor_id;

  IF (SELECT pg_catalog.count(*) FROM public.community_posts)
      <> pg_catalog.current_setting(
        'app.community_admin_acceptance_initial_posts'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.community_events)
      <> pg_catalog.current_setting(
        'app.community_admin_acceptance_initial_events'
      )::bigint
    OR (SELECT pg_catalog.count(*) FROM public.audit_logs)
      <> pg_catalog.current_setting(
        'app.community_admin_acceptance_initial_audits'
      )::bigint + 7
  THEN
    RAISE EXCEPTION 'community admin rollback state delta is not exact';
  END IF;

  FOR expected_audit IN
    SELECT expected.action, expected.entity_id
    FROM (
      VALUES
        ('community.announcement.create'::text, announcement_id),
        ('community.post.unpin'::text, announcement_id),
        ('community.post.pin'::text, announcement_id),
        ('community.post.delete'::text, announcement_id),
        ('community.event.create'::text, event_id),
        ('community.event.delete'::text, event_id),
        ('community.post.delete'::text, discussion_id)
    ) AS expected(action, entity_id)
  LOOP
    IF (
      SELECT pg_catalog.count(*)
      FROM public.audit_logs AS audit
      WHERE audit.action = expected_audit.action
        AND audit.entity_id = expected_audit.entity_id
        AND audit.actor_id = admin_actor_id
        AND audit.actor_email = admin_email
        AND audit.context ->> 'actor_role' = admin_role
    ) <> 1 THEN
      RAISE EXCEPTION 'community admin audit acceptance failed';
    END IF;
  END LOOP;
END
$audit_and_state$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.community_non_admin_acceptance_actor_id'),
  true
);

DO $non_admin_refusal$
DECLARE
  target_id uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF EXISTS (
    SELECT 1 FROM accqui_runtime.community_admin_context()
  ) THEN
    RAISE EXCEPTION 'non-admin context unexpectedly returned data';
  END IF;

  BEGIN
    PERFORM accqui_runtime.create_community_announcement(
      'Refused announcement',
      'This write must not happen.',
      false
    );
    RAISE EXCEPTION 'non-admin announcement unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM accqui_runtime.create_community_event(
      'Refused event',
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

ROLLBACK;

\set ON_ERROR_STOP on

-- Provider-neutral Community administration boundary for Cloud SQL. Caller
-- identity comes only from the verified transaction-local identity context.
-- Runtime receives function execution and never receives direct table writes.

BEGIN;

DO $target$
DECLARE
  staging_migration constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  production_migration constant text :=
    'accqui-platform-migrate-prod@accqui-rewards-production.iam';
  runtime_role text;
  role_record pg_catalog.pg_roles%ROWTYPE;
  relation_name text;
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user NOT IN (staging_migration, production_migration)
  THEN
    RAISE EXCEPTION 'exact community migration IAM database user is required'
      USING ERRCODE = '42501';
  END IF;

  runtime_role := CASE current_user
    WHEN staging_migration THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;

  SELECT * INTO STRICT role_record
  FROM pg_catalog.pg_roles AS roles
  WHERE roles.rolname = runtime_role;

  IF role_record.rolsuper
    OR role_record.rolbypassrls
    OR role_record.rolcreatedb
    OR role_record.rolcreaterole
    OR role_record.rolreplication
    OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'community runtime role is privileged';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL THEN
    RAISE EXCEPTION 'platform identity helper is missing';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'profiles',
    'community_posts',
    'community_events',
    'audit_logs'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || relation_name) IS NULL THEN
      RAISE EXCEPTION 'required community admin relation is missing';
    END IF;
  END LOOP;
END
$target$;

CREATE OR REPLACE FUNCTION accqui_runtime.community_admin_context()
RETURNS TABLE(email text, role text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
BEGIN
  RETURN QUERY
  SELECT profile.email, profile.role::text
  FROM public.profiles AS profile
  WHERE profile.id = actor_id
    AND profile.role::text IN ('admin', 'super_admin');
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.create_community_announcement(
  announcement_title text,
  announcement_body text,
  announcement_pinned boolean
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_email text;
  actor_role text;
  created_post_id uuid := pg_catalog.gen_random_uuid();
  clean_title text := pg_catalog.btrim(announcement_title);
  clean_body text := pg_catalog.btrim(announcement_body);
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO actor_email, actor_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'community admin authority is required'
      USING ERRCODE = '42501';
  END IF;

  IF announcement_title IS NULL
    OR pg_catalog.char_length(clean_title) NOT BETWEEN 1 AND 200
    OR announcement_body IS NULL
    OR pg_catalog.char_length(clean_body) NOT BETWEEN 1 AND 10000
    OR announcement_pinned IS NULL
  THEN
    RAISE EXCEPTION 'invalid community announcement'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.community_posts (
    id,
    author_id,
    kind,
    title,
    body,
    pinned
  )
  VALUES (
    created_post_id,
    actor_id,
    'announcement'::public.community_post_kind,
    clean_title,
    clean_body,
    announcement_pinned
  );

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    after,
    context
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    actor_id,
    actor_email,
    'community.announcement.create',
    'community_post',
    created_post_id,
    pg_catalog.jsonb_build_object(
      'title', clean_title,
      'pinned', announcement_pinned
    ),
    pg_catalog.jsonb_build_object('actor_role', actor_role)
  );

  RETURN created_post_id;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.create_community_event(
  event_title text,
  event_description text,
  event_starts_at timestamptz,
  event_location text,
  event_url text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_email text;
  actor_role text;
  created_event_id uuid := pg_catalog.gen_random_uuid();
  clean_title text := pg_catalog.btrim(event_title);
  clean_description text := NULLIF(pg_catalog.btrim(event_description), '');
  clean_location text := NULLIF(pg_catalog.btrim(event_location), '');
  clean_url text := NULLIF(pg_catalog.btrim(event_url), '');
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO actor_email, actor_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'community admin authority is required'
      USING ERRCODE = '42501';
  END IF;

  IF event_title IS NULL
    OR pg_catalog.char_length(clean_title) NOT BETWEEN 1 AND 200
    OR (
      clean_description IS NOT NULL
      AND pg_catalog.char_length(clean_description) > 10000
    )
    OR (
      event_starts_at IS NOT NULL
      AND (
        NOT pg_catalog.isfinite(event_starts_at)
        OR event_starts_at < TIMESTAMPTZ '2000-01-01 00:00:00+00'
        OR event_starts_at >= TIMESTAMPTZ '2200-01-01 00:00:00+00'
      )
    )
    OR (
      clean_location IS NOT NULL
      AND pg_catalog.char_length(clean_location) > 300
    )
    OR (
      clean_url IS NOT NULL
      AND (
        pg_catalog.char_length(clean_url) > 2048
        OR clean_url !~* '^https?://[^[:space:]]+$'
      )
    )
  THEN
    RAISE EXCEPTION 'invalid community event'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.community_events (
    id,
    title,
    description,
    starts_at,
    location,
    url
  )
  VALUES (
    created_event_id,
    clean_title,
    clean_description,
    event_starts_at,
    clean_location,
    clean_url
  );

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    after,
    context
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    actor_id,
    actor_email,
    'community.event.create',
    'community_event',
    created_event_id,
    pg_catalog.jsonb_build_object(
      'title', clean_title,
      'starts_at', event_starts_at
    ),
    pg_catalog.jsonb_build_object('actor_role', actor_role)
  );

  RETURN created_event_id;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.delete_community_post(
  target_post_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_email text;
  actor_role text;
  deleted_title text;
  deleted_kind text;
  deleted_pinned boolean;
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO actor_email, actor_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'community admin authority is required'
      USING ERRCODE = '42501';
  END IF;

  IF target_post_id IS NULL
    OR target_post_id = '00000000-0000-0000-0000-000000000000'::uuid
  THEN
    RAISE EXCEPTION 'invalid community post identifier'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.community_posts AS post
  WHERE post.id = target_post_id
  RETURNING post.title, post.kind::text, post.pinned
  INTO deleted_title, deleted_kind, deleted_pinned;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    before,
    context
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    actor_id,
    actor_email,
    'community.post.delete',
    'community_post',
    target_post_id,
    pg_catalog.jsonb_build_object(
      'title', deleted_title,
      'kind', deleted_kind,
      'pinned', deleted_pinned
    ),
    pg_catalog.jsonb_build_object('actor_role', actor_role)
  );

  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.delete_community_event(
  target_event_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_email text;
  actor_role text;
  deleted_title text;
  deleted_starts_at timestamptz;
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO actor_email, actor_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'community admin authority is required'
      USING ERRCODE = '42501';
  END IF;

  IF target_event_id IS NULL
    OR target_event_id = '00000000-0000-0000-0000-000000000000'::uuid
  THEN
    RAISE EXCEPTION 'invalid community event identifier'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.community_events AS event
  WHERE event.id = target_event_id
  RETURNING event.title, event.starts_at
  INTO deleted_title, deleted_starts_at;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    before,
    context
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    actor_id,
    actor_email,
    'community.event.delete',
    'community_event',
    target_event_id,
    pg_catalog.jsonb_build_object(
      'title', deleted_title,
      'starts_at', deleted_starts_at
    ),
    pg_catalog.jsonb_build_object('actor_role', actor_role)
  );

  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.set_community_post_pinned(
  target_post_id uuid,
  target_pinned boolean
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_email text;
  actor_role text;
  updated_title text;
BEGIN
  SELECT admin_context.email, admin_context.role
  INTO actor_email, actor_role
  FROM accqui_runtime.community_admin_context() AS admin_context;

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'community admin authority is required'
      USING ERRCODE = '42501';
  END IF;

  IF target_post_id IS NULL
    OR target_post_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR target_pinned IS NULL
  THEN
    RAISE EXCEPTION 'invalid community pin request'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.community_posts AS post
  SET pinned = target_pinned,
      updated_at = pg_catalog.now()
  WHERE post.id = target_post_id
    AND post.kind = 'announcement'::public.community_post_kind
  RETURNING post.title INTO updated_title;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    after,
    context
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    actor_id,
    actor_email,
    CASE
      WHEN target_pinned THEN 'community.post.pin'
      ELSE 'community.post.unpin'
    END,
    'community_post',
    target_post_id,
    pg_catalog.jsonb_build_object(
      'title', updated_title,
      'pinned', target_pinned
    ),
    pg_catalog.jsonb_build_object('actor_role', actor_role)
  );

  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION
  accqui_runtime.community_admin_context(),
  accqui_runtime.create_community_announcement(text, text, boolean),
  accqui_runtime.create_community_event(text, text, timestamptz, text, text),
  accqui_runtime.delete_community_post(uuid),
  accqui_runtime.delete_community_event(uuid),
  accqui_runtime.set_community_post_pinned(uuid, boolean)
FROM PUBLIC;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DO $policies_and_grants$
DECLARE
  migration_role text := current_user;
  runtime_role text := CASE current_user
    WHEN 'accqui-platform-migrate-stg@accqui-rewards-production.iam' THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
BEGIN
  DROP POLICY IF EXISTS "accqui cloud admin reads community posts"
    ON public.community_posts;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_posts FOR SELECT TO %I '
    || 'USING (EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin reads community posts',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin inserts community announcements"
    ON public.community_posts;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_posts FOR INSERT TO %I '
    || 'WITH CHECK ('
    || 'author_id = app_identity.current_user_id() '
    || 'AND kind = ''announcement''::public.community_post_kind '
    || 'AND EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin inserts community announcements',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin updates community announcements"
    ON public.community_posts;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_posts FOR UPDATE TO %I '
    || 'USING ('
    || 'kind = ''announcement''::public.community_post_kind '
    || 'AND EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin''))) '
    || 'WITH CHECK ('
    || 'kind = ''announcement''::public.community_post_kind '
    || 'AND EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin updates community announcements',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin deletes community posts"
    ON public.community_posts;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_posts FOR DELETE TO %I '
    || 'USING (EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin deletes community posts',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin inserts community events"
    ON public.community_events;
  DROP POLICY IF EXISTS "accqui cloud admin reads community events"
    ON public.community_events;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_events FOR SELECT TO %I '
    || 'USING (EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin reads community events',
    migration_role
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_events FOR INSERT TO %I '
    || 'WITH CHECK (EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin inserts community events',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin deletes community events"
    ON public.community_events;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_events FOR DELETE TO %I '
    || 'USING (EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.role::text IN (''admin'', ''super_admin'')))',
    'accqui cloud admin deletes community events',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud admin inserts community audit logs"
    ON public.audit_logs;
  DROP POLICY IF EXISTS "accqui cloud admin reads own community audit logs"
    ON public.audit_logs;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.audit_logs FOR SELECT TO %I '
    || 'USING ('
    || 'actor_id = app_identity.current_user_id() '
    || 'AND EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.email = actor_email '
    || 'AND profile.role::text IN (''admin'', ''super_admin'') '
    || 'AND profile.role::text = context ->> ''actor_role''))',
    'accqui cloud admin reads own community audit logs',
    migration_role
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.audit_logs FOR INSERT TO %I '
    || 'WITH CHECK ('
    || 'actor_id = app_identity.current_user_id() '
    || 'AND EXISTS ('
    || 'SELECT 1 FROM public.profiles AS profile '
    || 'WHERE profile.id = app_identity.current_user_id() '
    || 'AND profile.email = actor_email '
    || 'AND profile.role::text IN (''admin'', ''super_admin'') '
    || 'AND profile.role::text = context ->> ''actor_role''))',
    'accqui cloud admin inserts community audit logs',
    migration_role
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA accqui_runtime, app_identity TO %I',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION '
    || 'accqui_runtime.community_admin_context(), '
    || 'accqui_runtime.create_community_announcement(text, text, boolean), '
    || 'accqui_runtime.create_community_event(text, text, timestamptz, text, text), '
    || 'accqui_runtime.delete_community_post(uuid), '
    || 'accqui_runtime.delete_community_event(uuid), '
    || 'accqui_runtime.set_community_post_pinned(uuid, boolean) FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
    || 'accqui_runtime.community_admin_context(), '
    || 'accqui_runtime.create_community_announcement(text, text, boolean), '
    || 'accqui_runtime.create_community_event(text, text, timestamptz, text, text), '
    || 'accqui_runtime.delete_community_post(uuid), '
    || 'accqui_runtime.delete_community_event(uuid), '
    || 'accqui_runtime.set_community_post_pinned(uuid, boolean) TO %I',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
    || 'ON public.community_posts, public.community_comments, '
    || 'public.community_events, public.audit_logs FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.profiles FROM %I',
    runtime_role
  );
END
$policies_and_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('community/007_community_admin_authority')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

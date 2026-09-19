\set ON_ERROR_STOP on

-- Cloud SQL Community write contract. Installing this migration does not
-- select Cloud SQL in the application: the repository mode, Identity Platform
-- mode and write authority gates remain separate and default-off.

BEGIN;

DO $target$
DECLARE
  staging_migration constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  production_migration constant text :=
    'accqui-platform-migrate-prod@accqui-rewards-production.iam';
  runtime_role text;
  role_record pg_catalog.pg_roles%ROWTYPE;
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
END
$target$;

CREATE OR REPLACE FUNCTION accqui_runtime.create_community_discussion(
  discussion_title text,
  discussion_body text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  discussion_id uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF discussion_title IS NULL
    OR pg_catalog.char_length(pg_catalog.btrim(discussion_title)) NOT BETWEEN 1 AND 200
    OR discussion_body IS NULL
    OR pg_catalog.char_length(pg_catalog.btrim(discussion_body)) NOT BETWEEN 1 AND 10000
  THEN
    RAISE EXCEPTION 'invalid community discussion'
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
    discussion_id,
    actor_id,
    'discussion'::public.community_post_kind,
    discussion_title,
    discussion_body,
    false
  );

  RETURN discussion_id;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.add_community_comment(
  target_post_id uuid,
  comment_body text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  comment_id uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF target_post_id IS NULL
    OR comment_body IS NULL
    OR pg_catalog.char_length(pg_catalog.btrim(comment_body)) NOT BETWEEN 1 AND 4000
  THEN
    RAISE EXCEPTION 'invalid community comment'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.community_comments (id, post_id, author_id, body)
  VALUES (comment_id, target_post_id, actor_id, comment_body);

  RETURN comment_id;
END
$function$;

REVOKE ALL ON FUNCTION
  accqui_runtime.create_community_discussion(text, text),
  accqui_runtime.add_community_comment(uuid, text)
FROM PUBLIC;

DO $runtime_grants$
DECLARE
  migration_role text := current_user;
  runtime_role text := CASE current_user
    WHEN 'accqui-platform-migrate-stg@accqui-rewards-production.iam' THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
BEGIN
  DROP POLICY IF EXISTS "accqui cloud authority inserts community_posts"
    ON public.community_posts;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_posts FOR INSERT TO %I '
    || 'WITH CHECK ('
    || 'author_id = app_identity.current_user_id() '
    || 'AND kind = ''discussion''::public.community_post_kind '
    || 'AND pinned IS FALSE)',
    'accqui cloud authority inserts community_posts',
    migration_role
  );

  DROP POLICY IF EXISTS "accqui cloud authority inserts community_comments"
    ON public.community_comments;
  EXECUTE pg_catalog.format(
    'CREATE POLICY %I ON public.community_comments FOR INSERT TO %I '
    || 'WITH CHECK (author_id = app_identity.current_user_id())',
    'accqui cloud authority inserts community_comments',
    migration_role
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION '
    || 'accqui_runtime.create_community_discussion(text, text) FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION '
    || 'accqui_runtime.add_community_comment(uuid, text) FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
    || 'accqui_runtime.create_community_discussion(text, text) TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION '
    || 'accqui_runtime.add_community_comment(uuid, text) TO %I',
    runtime_role
  );

  -- The runtime remains unable to bypass the function boundary.
  EXECUTE pg_catalog.format(
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
    || 'ON public.community_posts, public.community_comments FROM %I',
    runtime_role
  );
END
$runtime_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('community/004_community_authority_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

\set ON_ERROR_STOP on

-- Staging-only, rollback-only functional acceptance. The caller must provide
-- an isolated imported test account with:
--   psql --set=community_acceptance_actor_id=<uuid> --file=...

BEGIN;

DO $target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> current_user
    OR current_user <>
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
  THEN
    RAISE EXCEPTION 'exact staging community runtime identity is required'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  :'community_acceptance_actor_id'::uuid::text,
  true
);

SELECT pg_catalog.set_config(
  'app.community_acceptance_post_id',
  accqui_runtime.create_community_discussion(
    'Accqui community authority acceptance',
    'Rollback-only test discussion.'
  )::text,
  true
);

SELECT pg_catalog.set_config(
  'app.community_acceptance_comment_id',
  accqui_runtime.add_community_comment(
    pg_catalog.current_setting('app.community_acceptance_post_id')::uuid,
    'Rollback-only test reply.'
  )::text,
  true
);

DO $verify$
DECLARE
  acceptance_actor_id uuid := app_identity.current_user_id();
  acceptance_post_id uuid := pg_catalog.current_setting(
    'app.community_acceptance_post_id'
  )::uuid;
  acceptance_comment_id uuid := pg_catalog.current_setting(
    'app.community_acceptance_comment_id'
  )::uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.community_posts AS post
    WHERE post.id = acceptance_post_id
      AND post.author_id = acceptance_actor_id
      AND post.kind = 'discussion'::public.community_post_kind
      AND post.pinned IS FALSE
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.community_comments AS comment
    WHERE comment.id = acceptance_comment_id
      AND comment.post_id = acceptance_post_id
      AND comment.author_id = acceptance_actor_id
  ) THEN
    RAISE EXCEPTION 'community authority functional acceptance failed';
  END IF;
END
$verify$;

ROLLBACK;

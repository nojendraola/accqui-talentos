\set ON_ERROR_STOP on

-- Run through the exact staging or production runtime IAM database identity.
-- The transaction is read-only and always rolls back.

BEGIN READ ONLY;

DO $runtime_target$
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR current_user NOT IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
  THEN
    RAISE EXCEPTION 'exact community runtime IAM database user is required'
      USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.has_table_privilege(
    current_user,
    'public.community_posts',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) OR pg_catalog.has_table_privilege(
    current_user,
    'public.community_comments',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) OR pg_catalog.has_table_privilege(
    current_user,
    'public.community_events',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) OR pg_catalog.has_table_privilege(
    current_user,
    'public.profiles',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
  ) THEN
    RAISE EXCEPTION 'community runtime received forbidden write or profile access';
  END IF;
END
$runtime_target$;

SELECT pg_catalog.set_config('app.current_user_id', '', true);

DO $missing_identity$
BEGIN
  PERFORM app_identity.current_user_id();
  RAISE EXCEPTION 'missing community identity was accepted';
EXCEPTION
  WHEN invalid_authorization_specification THEN NULL;
END
$missing_identity$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  '11111111-1111-4111-8111-111111111111',
  true
);

SELECT pg_catalog.count(*) FROM public.community_posts;
SELECT pg_catalog.count(*) FROM public.community_comments;
SELECT pg_catalog.count(*) FROM public.community_events;
SELECT accqui_runtime.community_display_name(NULL::uuid);

ROLLBACK;

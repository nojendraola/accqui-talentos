\set ON_ERROR_STOP on

BEGIN READ ONLY;

SELECT pg_catalog.set_config(
  'app.admin_shell_acceptance_actor_id',
  :'admin_shell_acceptance_actor_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.admin_shell_non_admin_actor_id',
  :'admin_shell_non_admin_actor_id'::uuid::text,
  true
);

DO $target$
DECLARE
  runtime_role constant text :=
    'accqui-platform-runtime-stg@accqui-rewards-production.iam';
BEGIN
  IF pg_catalog.current_database() <> 'accqui_platform'
    OR session_user <> runtime_role
    OR current_user <> runtime_role
  THEN
    RAISE EXCEPTION 'exact staging admin shell runtime identity is required'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_shell_acceptance_actor_id'),
  true
);

DO $admin$
DECLARE
  actor_id uuid := pg_catalog.current_setting(
    'app.admin_shell_acceptance_actor_id'
  )::uuid;
  profile_count integer;
  paused_count integer;
BEGIN
  SELECT pg_catalog.count(*)::integer INTO STRICT profile_count
  FROM accqui_runtime.admin_shell_profile() AS profile
  WHERE profile.user_id = actor_id
    AND profile.role = 'super_admin';

  SELECT pg_catalog.count(*)::integer INTO STRICT paused_count
  FROM accqui_runtime.admin_shell_paused_template_keys() AS template_key
  WHERE template_key = '__accqui_admin_shell_acceptance__';

  IF profile_count <> 1 OR paused_count <> 1 THEN
    RAISE EXCEPTION 'admin shell admin acceptance mismatch'
      USING ERRCODE = '55000';
  END IF;
END
$admin$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_shell_non_admin_actor_id'),
  true
);

DO $non_admin$
DECLARE
  profile_count integer;
  template_read_refused boolean := false;
BEGIN
  SELECT pg_catalog.count(*)::integer INTO STRICT profile_count
  FROM accqui_runtime.admin_shell_profile();
  IF profile_count <> 0 THEN
    RAISE EXCEPTION 'non-admin profile was exposed'
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    PERFORM * FROM accqui_runtime.admin_shell_paused_template_keys();
  EXCEPTION
    WHEN insufficient_privilege THEN
      template_read_refused := true;
  END;
  IF NOT template_read_refused THEN
    RAISE EXCEPTION 'non-admin template read was accepted'
      USING ERRCODE = '42501';
  END IF;
END
$non_admin$;

ROLLBACK;

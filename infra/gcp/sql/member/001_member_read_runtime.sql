\set ON_ERROR_STOP on

-- Read-only member notifications, beta status and feature-board contract.
-- Supabase remains authoritative and the sole writer. Cloud SQL is limited to
-- exact-actor observation reads under forced RLS and column-level grants.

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
    RAISE EXCEPTION 'exact member migration target is required'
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
    RAISE EXCEPTION 'member runtime role is privileged';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL
    OR NOT pg_catalog.has_function_privilege(
      runtime_role,
      'app_identity.current_user_id()',
      'EXECUTE'
    )
  THEN
    RAISE EXCEPTION 'member actor context is unavailable';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'notifications',
    'beta_testers',
    'feature_requests'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || relation_name) IS NULL THEN
      RAISE EXCEPTION 'required member relation is missing';
    END IF;
  END LOOP;
END
$target$;

CREATE INDEX IF NOT EXISTS notifications_member_actor_read_idx
  ON public.notifications (user_id, read_at NULLS FIRST, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS beta_testers_member_actor_read_idx
  ON public.beta_testers (user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS feature_requests_member_read_idx
  ON public.feature_requests (votes DESC, created_at DESC, id DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.beta_testers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.beta_testers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.feature_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_requests FORCE ROW LEVEL SECURITY;

DO $policies_and_grants$
DECLARE
  staging_migration constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role text := CASE current_user
    WHEN staging_migration THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS accqui_member_reads_own_notifications ON public.notifications';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_member_reads_own_notifications ON public.notifications '
    || 'FOR SELECT TO %I USING '
    || '(user_id = (SELECT app_identity.current_user_id()))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_member_reads_own_beta_status ON public.beta_testers';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_member_reads_own_beta_status ON public.beta_testers '
    || 'FOR SELECT TO %I USING '
    || '(user_id = (SELECT app_identity.current_user_id()))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_member_reads_feature_board ON public.feature_requests';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_member_reads_feature_board ON public.feature_requests '
    || 'FOR SELECT TO %I USING '
    || '((SELECT app_identity.current_user_id()) IS NOT NULL)',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA public, app_identity TO %I',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.notifications FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.beta_testers FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.feature_requests FROM %I',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, user_id, kind, title, body, url, read_at, created_at) '
    || 'ON public.notifications TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (user_id, level, bugs_found, feedback_count, suggestions, joined_at) '
    || 'ON public.beta_testers TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, title, description, votes, status, created_at) '
    || 'ON public.feature_requests TO %I',
    runtime_role
  );
END
$policies_and_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('member/001_member_read_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

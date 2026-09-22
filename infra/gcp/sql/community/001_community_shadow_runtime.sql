\set ON_ERROR_STOP on

-- Read-only Community shadow contract for the isolated platform database.
-- Supabase remains authoritative and the sole writer. This migration grants
-- neither INSERT, UPDATE nor DELETE to either Cloud SQL runtime identity.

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
  IF pg_catalog.current_database() <> 'accqui_platform' THEN
    RAISE EXCEPTION 'community platform database mismatch'
      USING ERRCODE = '42501';
  END IF;

  IF session_user <> current_user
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
  THEN
    RAISE EXCEPTION 'community runtime role has privileged attributes';
  END IF;

  IF pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'community runtime inherits migration authority';
  END IF;
END
$target$;

DO $required_objects$
DECLARE
  relation_name text;
BEGIN
  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL THEN
    RAISE EXCEPTION 'platform identity helper is missing';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'community_posts',
    'community_comments',
    'community_events',
    'profiles'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || relation_name) IS NULL THEN
      RAISE EXCEPTION 'required community relation is missing';
    END IF;
  END LOOP;

  IF NOT pg_catalog.has_table_privilege(
    current_user,
    'public.profiles',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'community migration user cannot define the display-name boundary';
  END IF;
END
$required_objects$;

-- This helper preserves the current Supabase profile visibility semantics:
-- a member sees their own display name, while an admin may resolve all names.
-- It accepts no caller identity parameter; the verified transaction context is
-- the only source of authority.
CREATE OR REPLACE FUNCTION accqui_runtime.community_display_name(
  target_user_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := app_identity.current_user_id();
  actor_is_admin boolean;
  resolved_name text;
BEGIN
  IF target_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT (profile.role::text = 'admin')
  INTO actor_is_admin
  FROM public.profiles AS profile
  WHERE profile.id = actor_id;

  IF target_user_id <> actor_id
    AND COALESCE(actor_is_admin, false) IS NOT TRUE
  THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(NULLIF(pg_catalog.btrim(profile.full_name), ''), profile.email)
  INTO resolved_name
  FROM public.profiles AS profile
  WHERE profile.id = target_user_id;

  RETURN resolved_name;
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.community_display_name(uuid) FROM PUBLIC;

ALTER TABLE public.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_posts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_comments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_events FORCE ROW LEVEL SECURITY;

-- Query and foreign-key indexes. The member-read policies do not filter on a
-- row column; their only predicate is the transaction-scoped identity helper.
CREATE INDEX IF NOT EXISTS community_posts_kind_pinned_created_idx
  ON public.community_posts (kind, pinned DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS community_posts_author_id_idx
  ON public.community_posts (author_id);
CREATE INDEX IF NOT EXISTS community_comments_author_id_idx
  ON public.community_comments (author_id);

DO $runtime_policy_and_grants$
DECLARE
  staging_migration constant text :=
    'accqui-platform-migrate-stg@accqui-rewards-production.iam';
  runtime_role text := CASE current_user
    WHEN staging_migration THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
  relation_name text;
  policy_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'community_posts',
    'community_comments',
    'community_events'
  ]
  LOOP
    policy_name := 'accqui cloud member reads ' || relation_name;
    EXECUTE pg_catalog.format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      policy_name,
      relation_name
    );
    EXECUTE pg_catalog.format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO %I USING '
      || '((SELECT app_identity.current_user_id()) IS NOT NULL)',
      policy_name,
      relation_name,
      runtime_role
    );
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON TABLE public.%I FROM %I',
      relation_name,
      runtime_role
    );
    EXECUTE pg_catalog.format(
      'GRANT SELECT ON TABLE public.%I TO %I',
      relation_name,
      runtime_role
    );
  END LOOP;

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA public, accqui_runtime, app_identity TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE public.profiles FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION accqui_runtime.community_display_name(uuid) FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION accqui_runtime.community_display_name(uuid) TO %I',
    runtime_role
  );
END
$runtime_policy_and_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('community/001_community_shadow_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

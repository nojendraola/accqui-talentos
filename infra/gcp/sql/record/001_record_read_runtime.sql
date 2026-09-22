\set ON_ERROR_STOP on

-- Read-only legacy Move-In Record contract. Supabase remains authoritative
-- and the sole writer. This migration grants no mutation privilege.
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
    RAISE EXCEPTION 'exact record migration target is required'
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

  IF role_record.rolsuper OR role_record.rolbypassrls
    OR role_record.rolcreatedb OR role_record.rolcreaterole
    OR role_record.rolreplication
    OR pg_catalog.pg_has_role(runtime_role, current_user, 'MEMBER')
  THEN
    RAISE EXCEPTION 'record runtime role is privileged';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'beta_invites', 'move_in_records', 'move_in_rooms', 'move_in_photos'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || relation_name) IS NULL THEN
      RAISE EXCEPTION 'required record relation is missing';
    END IF;
  END LOOP;
END
$target$;

CREATE SCHEMA IF NOT EXISTS app_record;
REVOKE ALL ON SCHEMA app_record FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_record.current_actor_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  raw_value text := NULLIF(
    pg_catalog.current_setting('app.current_user_id', true), ''
  );
BEGIN
  IF raw_value IS NULL
    OR raw_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR raw_value = '00000000-0000-0000-0000-000000000000'
  THEN
    RETURN NULL;
  END IF;
  RETURN raw_value::uuid;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION app_record.current_invitation_token_hash()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN NULLIF(pg_catalog.current_setting(
      'app.record_invitation_token_hash', true
    ), '') ~ '^[0-9a-f]{64}$'
    THEN NULLIF(pg_catalog.current_setting(
      'app.record_invitation_token_hash', true
    ), '')
    ELSE NULL
  END;
$function$;

REVOKE ALL ON FUNCTION app_record.current_actor_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_record.current_invitation_token_hash() FROM PUBLIC;

CREATE INDEX IF NOT EXISTS beta_invites_record_actor_idx
  ON public.beta_invites (accepted_by) WHERE accepted_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS move_in_records_actor_read_idx
  ON public.move_in_records (user_id, created_at, id);
CREATE INDEX IF NOT EXISTS move_in_rooms_record_read_idx
  ON public.move_in_rooms (record_id, position, created_at, id);
CREATE INDEX IF NOT EXISTS move_in_photos_record_read_idx
  ON public.move_in_photos (record_id, created_at, id);

ALTER TABLE public.beta_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.beta_invites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_records FORCE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_rooms FORCE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.move_in_photos FORCE ROW LEVEL SECURITY;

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
  EXECUTE 'DROP POLICY IF EXISTS accqui_record_reads_accepted_invite ON public.beta_invites';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_record_reads_accepted_invite ON public.beta_invites '
    || 'FOR SELECT TO %I USING (accepted_by = app_record.current_actor_id())',
    runtime_role
  );
  EXECUTE 'DROP POLICY IF EXISTS accqui_record_reads_token_invite ON public.beta_invites';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_record_reads_token_invite ON public.beta_invites '
    || 'FOR SELECT TO %I USING (token_hash = app_record.current_invitation_token_hash())',
    runtime_role
  );
  EXECUTE 'DROP POLICY IF EXISTS accqui_record_reads_own_record ON public.move_in_records';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_record_reads_own_record ON public.move_in_records '
    || 'FOR SELECT TO %I USING (user_id = app_record.current_actor_id())',
    runtime_role
  );
  EXECUTE 'DROP POLICY IF EXISTS accqui_record_reads_own_rooms ON public.move_in_rooms';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_record_reads_own_rooms ON public.move_in_rooms '
    || 'FOR SELECT TO %I USING (EXISTS (SELECT 1 FROM public.move_in_records AS record '
    || 'WHERE record.id = move_in_rooms.record_id '
    || 'AND record.user_id = app_record.current_actor_id()))',
    runtime_role
  );
  EXECUTE 'DROP POLICY IF EXISTS accqui_record_reads_own_photos ON public.move_in_photos';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_record_reads_own_photos ON public.move_in_photos '
    || 'FOR SELECT TO %I USING (EXISTS (SELECT 1 FROM public.move_in_records AS record '
    || 'WHERE record.id = move_in_photos.record_id '
    || 'AND record.user_id = app_record.current_actor_id()))',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA public, app_record TO %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION app_record.current_actor_id(), '
    || 'app_record.current_invitation_token_hash() TO %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON public.beta_invites, public.move_in_records, '
    || 'public.move_in_rooms, public.move_in_photos FROM %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, email, expires_at, accepted_at, accepted_by, revoked_at) '
    || 'ON public.beta_invites TO %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, user_id, address_line, city, postcode, move_in_date, notes, '
    || 'created_at, updated_at, last_exported_at) ON public.move_in_records TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, record_id, name, notes, position, created_at) '
    || 'ON public.move_in_rooms TO %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, record_id, room_id, storage_path, mime, size_bytes, '
    || 'exif_taken_at, note, created_at) ON public.move_in_photos TO %I',
    runtime_role
  );
END
$policies_and_grants$;

CREATE OR REPLACE FUNCTION app_record.read_invitation_preview(p_token_hash text)
RETURNS TABLE (
  id uuid,
  email text,
  expires_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid,
  revoked_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  PERFORM pg_catalog.set_config(
    'app.record_invitation_token_hash', p_token_hash, true
  );
  RETURN QUERY
    SELECT invitation.id, invitation.email, invitation.expires_at,
      invitation.accepted_at, invitation.accepted_by, invitation.revoked_at
    FROM public.beta_invites AS invitation
    LIMIT 1;
END
$function$;

REVOKE ALL ON FUNCTION app_record.read_invitation_preview(text) FROM PUBLIC;

DO $grant_preview$
DECLARE
  runtime_role text := CASE current_user
    WHEN 'accqui-platform-migrate-stg@accqui-rewards-production.iam' THEN
      'accqui-platform-runtime-stg@accqui-rewards-production.iam'
    ELSE
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  END;
BEGIN
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION app_record.read_invitation_preview(text) TO %I',
    runtime_role
  );
END
$grant_preview$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('record/001_record_read_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

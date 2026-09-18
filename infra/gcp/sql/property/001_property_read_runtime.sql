\set ON_ERROR_STOP on

-- Provider-neutral property reads for the isolated Cloud SQL copy.
-- Supabase remains authoritative and the sole writer. This migration grants no
-- INSERT, UPDATE, DELETE, sequence or address-anchor capability.

BEGIN;

DO $property_runtime_contract$
DECLARE
  runtime_role text;
  runtime_count integer;
BEGIN
  SELECT pg_catalog.count(*)::integer INTO runtime_count
  FROM pg_catalog.pg_roles
  WHERE rolname IN (
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  );

  IF runtime_count <> 1 THEN
    RAISE EXCEPTION 'exactly one Accqui platform runtime role is required';
  END IF;

  SELECT rolname INTO runtime_role
  FROM pg_catalog.pg_roles
  WHERE rolname IN (
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  );

  IF NOT pg_catalog.has_function_privilege(
    runtime_role,
    'app_identity.current_user_id()',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime actor context is not installed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = runtime_role
      AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) THEN
    RAISE EXCEPTION 'property runtime role is privileged';
  END IF;
END
$property_runtime_contract$;

-- Actor/property and status predicates are on the hot path for every read.
CREATE INDEX IF NOT EXISTS property_occupancies_actor_property_read_idx
  ON public.property_occupancies (
    user_id,
    property_id,
    status,
    starts_on DESC,
    id
  );

CREATE INDEX IF NOT EXISTS property_rooms_active_property_read_idx
  ON public.property_rooms (property_id, sequence, id)
  WHERE status = 'ACTIVE';

-- RLS remains effective even if a migration role later owns one of these
-- restored tables. The application runtime has no BYPASSRLS capability.
ALTER TABLE public.properties FORCE ROW LEVEL SECURITY;
ALTER TABLE public.property_occupancies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.property_rooms FORCE ROW LEVEL SECURITY;
ALTER TABLE public.property_inspections FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accqui_runtime_reads_own_memberships
  ON public.property_occupancies;
CREATE POLICY accqui_runtime_reads_own_memberships
  ON public.property_occupancies
  FOR SELECT
  TO PUBLIC
  USING (
    current_user::text IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
    AND user_id = app_identity.current_user_id()
  );

DROP POLICY IF EXISTS accqui_runtime_reads_member_properties
  ON public.properties;
CREATE POLICY accqui_runtime_reads_member_properties
  ON public.properties
  FOR SELECT
  TO PUBLIC
  USING (
    current_user::text IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
    AND EXISTS (
      SELECT 1
      FROM public.property_occupancies AS actor_membership
      WHERE actor_membership.property_id = properties.id
        AND actor_membership.user_id = app_identity.current_user_id()
        AND actor_membership.status IN ('ACTIVE', 'ENDED')
    )
  );

DROP POLICY IF EXISTS accqui_runtime_reads_member_rooms
  ON public.property_rooms;
CREATE POLICY accqui_runtime_reads_member_rooms
  ON public.property_rooms
  FOR SELECT
  TO PUBLIC
  USING (
    current_user::text IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
    AND EXISTS (
      SELECT 1
      FROM public.property_occupancies AS actor_membership
      WHERE actor_membership.property_id = property_rooms.property_id
        AND actor_membership.user_id = app_identity.current_user_id()
        AND actor_membership.status IN ('ACTIVE', 'ENDED')
    )
  );

DROP POLICY IF EXISTS accqui_runtime_reads_active_property_inspections
  ON public.property_inspections;
CREATE POLICY accqui_runtime_reads_active_property_inspections
  ON public.property_inspections
  FOR SELECT
  TO PUBLIC
  USING (
    current_user::text IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
    AND EXISTS (
      SELECT 1
      FROM public.property_occupancies AS actor_membership
      WHERE actor_membership.property_id = property_inspections.property_id
        AND actor_membership.user_id = app_identity.current_user_id()
        AND actor_membership.status = 'ACTIVE'
    )
  );

DO $property_runtime_grants$
DECLARE
  runtime_role text;
BEGIN
  SELECT rolname INTO runtime_role
  FROM pg_catalog.pg_roles
  WHERE rolname IN (
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON public.properties, public.property_occupancies, public.property_rooms, public.property_inspections FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', runtime_role);
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, postcode, address_line1, address_line2, post_town, country_code, jurisdiction, status, uprn, archived_at, created_at) ON public.properties TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, property_id, user_id, tenancy_id, occupancy_role, status, can_manage, starts_on, ends_on, occupancy_source, created_by, created_at, updated_at) ON public.property_occupancies TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, property_id, room_type, display_name, scope, sequence, status) ON public.property_rooms TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, property_id, status, window_starts_at, window_ends_at, created_at) ON public.property_inspections TO %I',
    runtime_role
  );
END
$property_runtime_grants$;

-- The deny-all address-anchor boundary is deliberately untouched.
INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('property/001_property_read_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

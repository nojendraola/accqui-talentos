\set ON_ERROR_STOP on

-- Rollback-only structural acceptance. Fixture-level actor isolation belongs
-- in the staging acceptance run; this file proves the static runtime contract.

BEGIN;

DO $property_read_acceptance$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'properties',
    'property_occupancies',
    'property_rooms',
    'property_inspections'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      INNER JOIN pg_catalog.pg_namespace AS namespace
        ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = relation_name
        AND relation.relrowsecurity
        AND relation.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'property relation does not force RLS';
    END IF;
  END LOOP;

  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND policyname IN (
        'accqui_runtime_reads_own_memberships',
        'accqui_runtime_reads_member_properties',
        'accqui_runtime_reads_member_rooms',
        'accqui_runtime_reads_active_property_inspections'
      )
  ) <> 4 THEN
    RAISE EXCEPTION 'property runtime policies are incomplete';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'property_occupancies_actor_property_read_idx'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'property_rooms_active_property_read_idx'
  ) THEN
    RAISE EXCEPTION 'property runtime indexes are incomplete';
  END IF;
END
$property_read_acceptance$;

ROLLBACK;

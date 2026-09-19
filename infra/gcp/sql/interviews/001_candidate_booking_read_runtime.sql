\set ON_ERROR_STOP on

-- Candidate booking/calendar read-only shadow contract. The existing random
-- interview UUID is the opaque capability. The browser never supplies an
-- applicant id; forced RLS derives the one candidate row from the exact token.

BEGIN;

DO $candidate_booking_target$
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
    RAISE EXCEPTION 'exact candidate interview migration target is required'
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
    RAISE EXCEPTION 'candidate interview runtime role is privileged';
  END IF;

  IF pg_catalog.to_regclass('public.interviews') IS NULL
    OR pg_catalog.to_regclass('public.applicants') IS NULL
    OR pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NULL
  THEN
    RAISE EXCEPTION 'candidate interview read relations are missing';
  END IF;
END
$candidate_booking_target$;

CREATE OR REPLACE FUNCTION app_identity.current_candidate_booking_token()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $candidate_booking_token$
  SELECT NULLIF(
    pg_catalog.current_setting('accqui.candidate_booking_token', true),
    ''
  )::uuid;
$candidate_booking_token$;

REVOKE ALL ON FUNCTION app_identity.current_candidate_booking_token() FROM PUBLIC;

ALTER TABLE public.interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interviews FORCE ROW LEVEL SECURITY;
ALTER TABLE public.applicants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicants FORCE ROW LEVEL SECURITY;

DO $candidate_booking_policy_and_grants$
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
  EXECUTE 'DROP POLICY IF EXISTS accqui_candidate_reads_exact_interview '
    || 'ON public.interviews';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_candidate_reads_exact_interview ON public.interviews '
    || 'FOR SELECT TO %I USING ('
    || 'id = (SELECT app_identity.current_candidate_booking_token()))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_candidate_reads_exact_applicant '
    || 'ON public.applicants';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_candidate_reads_exact_applicant ON public.applicants '
    || 'FOR SELECT TO %I USING (EXISTS ('
    || 'SELECT 1 FROM public.interviews AS capability_interview '
    || 'WHERE capability_interview.id = '
    || '(SELECT app_identity.current_candidate_booking_token()) '
    || 'AND capability_interview.applicant_id = applicants.id))',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA public, app_identity TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION app_identity.current_candidate_booking_token() TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
    || 'ON public.interviews, public.applicants FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, applicant_id, scheduled_at, meeting_url, duration_minutes, '
    || 'offered_slots, interview_recording_consent, '
    || 'interview_transcript_consent, feedback_processing_consent) '
    || 'ON public.interviews TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, full_name, role_interests) ON public.applicants TO %I',
    runtime_role
  );
END
$candidate_booking_policy_and_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('interviews/001_candidate_booking_read_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

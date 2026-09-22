\set ON_ERROR_STOP on

-- Read-only account/applicant-portal contract for the isolated platform
-- database. Supabase remains authoritative and the sole writer. The runtime
-- receives only candidate-safe column reads under forced RLS.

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
    RAISE EXCEPTION 'exact account portal migration target is required'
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
    RAISE EXCEPTION 'account portal runtime role is privileged';
  END IF;

  IF pg_catalog.to_regprocedure('app_identity.current_user_id()') IS NULL
    OR NOT pg_catalog.has_function_privilege(
      runtime_role,
      'app_identity.current_user_id()',
      'EXECUTE'
    )
  THEN
    RAISE EXCEPTION 'account portal actor context is unavailable';
  END IF;

  FOREACH relation_name IN ARRAY ARRAY[
    'profiles',
    'applicants',
    'candidate_answers',
    'uploads',
    'interviews',
    'candidate_feedback_reports'
  ]
  LOOP
    IF pg_catalog.to_regclass('public.' || relation_name) IS NULL THEN
      RAISE EXCEPTION 'required account portal relation is missing';
    END IF;
  END LOOP;
END
$target$;

CREATE INDEX IF NOT EXISTS applicants_portal_actor_read_idx
  ON public.applicants (user_id, submitted_at DESC, created_at DESC, id);
CREATE INDEX IF NOT EXISTS candidate_answers_portal_progress_idx
  ON public.candidate_answers (applicant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS uploads_portal_cv_idx
  ON public.uploads (applicant_id, kind);
CREATE INDEX IF NOT EXISTS interviews_portal_latest_idx
  ON public.interviews (applicant_id, scheduled_at DESC, id);
CREATE INDEX IF NOT EXISTS candidate_feedback_portal_sent_idx
  ON public.candidate_feedback_reports (applicant_id, sent_at DESC, id)
  WHERE feedback_status = 'sent';

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.applicants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_answers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interviews FORCE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_feedback_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_feedback_reports FORCE ROW LEVEL SECURITY;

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
  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_profile ON public.profiles';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_profile ON public.profiles '
    || 'FOR SELECT TO %I USING (id = (SELECT app_identity.current_user_id()))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_applications ON public.applicants';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_applications ON public.applicants '
    || 'FOR SELECT TO %I USING (user_id = (SELECT app_identity.current_user_id()))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_answers ON public.candidate_answers';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_answers ON public.candidate_answers '
    || 'FOR SELECT TO %I USING (EXISTS ('
    || 'SELECT 1 FROM public.applicants AS applicant '
    || 'WHERE applicant.id = candidate_answers.applicant_id '
    || 'AND applicant.user_id = (SELECT app_identity.current_user_id())))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_uploads ON public.uploads';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_uploads ON public.uploads '
    || 'FOR SELECT TO %I USING (EXISTS ('
    || 'SELECT 1 FROM public.applicants AS applicant '
    || 'WHERE applicant.id = uploads.applicant_id '
    || 'AND applicant.user_id = (SELECT app_identity.current_user_id())))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_interviews ON public.interviews';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_interviews ON public.interviews '
    || 'FOR SELECT TO %I USING (EXISTS ('
    || 'SELECT 1 FROM public.applicants AS applicant '
    || 'WHERE applicant.id = interviews.applicant_id '
    || 'AND applicant.user_id = (SELECT app_identity.current_user_id())))',
    runtime_role
  );

  EXECUTE 'DROP POLICY IF EXISTS accqui_portal_reads_own_sent_feedback ON public.candidate_feedback_reports';
  EXECUTE pg_catalog.format(
    'CREATE POLICY accqui_portal_reads_own_sent_feedback '
    || 'ON public.candidate_feedback_reports FOR SELECT TO %I USING ('
    || 'feedback_status = ''sent'' AND EXISTS ('
    || 'SELECT 1 FROM public.applicants AS applicant '
    || 'WHERE applicant.id = candidate_feedback_reports.applicant_id '
    || 'AND applicant.user_id = (SELECT app_identity.current_user_id())))',
    runtime_role
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA public, app_identity TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON public.profiles, public.applicants, public.candidate_answers, '
    || 'public.uploads, public.interviews, public.candidate_feedback_reports FROM %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, full_name, email, role) ON public.profiles TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, user_id, full_name, role_interests, status, submitted_at, '
    || 'created_at, draft, email_verified_at, updated_at, '
    || 'data_deletion_requested_at, data_export_requested_at) '
    || 'ON public.applicants TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (applicant_id, question_key, step, updated_at) '
    || 'ON public.candidate_answers TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, applicant_id, kind) ON public.uploads TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, applicant_id, scheduled_at, meeting_url, duration_minutes) '
    || 'ON public.interviews TO %I',
    runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT (id, applicant_id, feedback_status, role_applied_for, '
    || 'thank_you_message, what_went_well, strengths, improvement_areas, '
    || 'role_specific_feedback, communication_feedback, suggested_next_steps, '
    || 'recommended_learning_areas, recommended_resources, future_fit_note, '
    || 'encouragement, sent_at) ON public.candidate_feedback_reports TO %I',
    runtime_role
  );
END
$policies_and_grants$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('portal/001_account_portal_read_runtime')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

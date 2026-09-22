\set ON_ERROR_STOP on

BEGIN;

-- Read-only recruitment surface for a restored platform database. Runtime
-- identities receive EXECUTE only; they never receive direct applicant,
-- answer or OTP-table privileges. No function below can mutate source data.

CREATE SCHEMA IF NOT EXISTS accqui_runtime;

CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_application_matches(
  p_email text
)
RETURNS TABLE (
  id uuid,
  draft boolean,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    applicant.id,
    applicant.draft,
    applicant.updated_at
  FROM public.applicants AS applicant
  WHERE lower(applicant.email) = lower(btrim(p_email))
  ORDER BY applicant.updated_at DESC NULLS LAST, applicant.id
  LIMIT 100;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_draft_guard(
  p_applicant_id uuid
)
RETURNS TABLE (
  id uuid,
  draft boolean,
  email text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT applicant.id, applicant.draft, applicant.email
  FROM public.applicants AS applicant
  WHERE applicant.id = p_applicant_id;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_draft_snapshot(
  p_applicant_id uuid
)
RETURNS TABLE (
  full_name text,
  email text,
  phone text,
  country text,
  state text,
  city text,
  university text,
  role_interests text[],
  role_other text,
  linkedin_url text,
  portfolio_url text,
  github_url text,
  twitter_url text,
  availability text,
  email_verified_at timestamptz,
  draft boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    applicant.full_name,
    applicant.email,
    applicant.phone,
    applicant.country,
    applicant.state,
    applicant.city,
    applicant.university,
    applicant.role_interests,
    applicant.role_other,
    applicant.linkedin_url,
    applicant.portfolio_url,
    applicant.github_url,
    applicant.twitter_url,
    applicant.availability,
    applicant.email_verified_at,
    applicant.draft
  FROM public.applicants AS applicant
  WHERE applicant.id = p_applicant_id
    AND applicant.draft = true;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_draft_answers(
  p_applicant_id uuid
)
RETURNS TABLE (
  question_key text,
  answer text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT answer_row.question_key, answer_row.answer
  FROM public.candidate_answers AS answer_row
  INNER JOIN public.applicants AS applicant
    ON applicant.id = answer_row.applicant_id
  WHERE answer_row.applicant_id = p_applicant_id
    AND applicant.draft = true
  ORDER BY answer_row.question_key;
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_submission_snapshot(
  p_applicant_id uuid
)
RETURNS TABLE (
  id uuid,
  email text,
  full_name text,
  draft boolean,
  question_key text,
  answer text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    applicant.id,
    applicant.email,
    applicant.full_name,
    applicant.draft,
    answer_row.question_key,
    answer_row.answer
  FROM public.applicants AS applicant
  LEFT JOIN public.candidate_answers AS answer_row
    ON answer_row.applicant_id = applicant.id
  WHERE applicant.id = p_applicant_id
  ORDER BY answer_row.question_key NULLS FIRST;
$function$;

-- This is the only candidate-status function. It refuses to operate without
-- the verified actor installed by CloudSqlAuthorisationContext. Older rows
-- must be linked to that UID before Cloud SQL can ever become authoritative;
-- an email parameter would let the runtime ask for another candidate's rows.
CREATE OR REPLACE FUNCTION accqui_runtime.recruitment_candidate_applications()
RETURNS TABLE (
  id uuid,
  full_name text,
  email text,
  role_interests text[],
  status public.application_status,
  submitted_at timestamptz,
  created_at timestamptz,
  draft boolean,
  email_verified_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  verified_actor_id uuid := app_identity.current_user_id();
BEGIN
  RETURN QUERY
  SELECT
    applicant.id,
    applicant.full_name,
    applicant.email,
    applicant.role_interests,
    applicant.status,
    applicant.submitted_at,
    applicant.created_at,
    applicant.draft,
    applicant.email_verified_at,
    applicant.updated_at
  FROM public.applicants AS applicant
  WHERE applicant.user_id = verified_actor_id
  ORDER BY
    applicant.submitted_at DESC NULLS LAST,
    applicant.created_at DESC,
    applicant.id;
END
$function$;

REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_application_matches(text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_draft_guard(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_draft_snapshot(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_draft_answers(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_submission_snapshot(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION
  accqui_runtime.recruitment_candidate_applications()
  FROM PUBLIC;

DO $grant$
DECLARE
  runtime_role text;
BEGIN
  FOREACH runtime_role IN ARRAY ARRAY[
    'accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'
  ]
  LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_roles
      WHERE rolname = runtime_role
    ) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_application_matches(text) TO %I',
        runtime_role
      );
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_draft_guard(uuid) TO %I',
        runtime_role
      );
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_draft_snapshot(uuid) TO %I',
        runtime_role
      );
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_draft_answers(uuid) TO %I',
        runtime_role
      );
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_submission_snapshot(uuid) TO %I',
        runtime_role
      );
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION accqui_runtime.recruitment_candidate_applications() TO %I',
        runtime_role
      );
    END IF;
  END LOOP;
END
$grant$;

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('recruitment/001_recruitment_read_shadow')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;

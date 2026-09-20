\set ON_ERROR_STOP on

BEGIN READ ONLY;

SELECT pg_catalog.set_config(
  'app.admin_dashboard_acceptance_actor_id',
  :'admin_dashboard_acceptance_actor_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.admin_dashboard_non_admin_actor_id',
  :'admin_dashboard_non_admin_actor_id'::uuid::text,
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
    RAISE EXCEPTION 'exact staging admin dashboard runtime identity is required'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_dashboard_acceptance_actor_id'),
  true
);

DO $admin$
DECLARE
  actor_id uuid := pg_catalog.current_setting(
    'app.admin_dashboard_acceptance_actor_id'
  )::uuid;
  stats record;
  fixture_count integer;
  recent_count integer;
BEGIN
  SELECT * INTO STRICT stats
  FROM accqui_runtime.admin_dashboard_stats();

  IF stats.total_count < 1
    OR stats.accepted_count < 1
    OR stats.new_count < 0
    OR stats.shortlisted_count < 0
    OR stats.interview_count < 0
  THEN
    RAISE EXCEPTION 'admin dashboard aggregate acceptance mismatch'
      USING ERRCODE = '55000';
  END IF;

  SELECT pg_catalog.count(*)::integer INTO STRICT fixture_count
  FROM accqui_runtime.admin_dashboard_recent_applications() AS applicant
  WHERE applicant.id = actor_id
    AND applicant.status = 'accepted'
    AND applicant.submitted_at = '9999-12-30 00:00:00+00'::timestamptz;

  SELECT pg_catalog.count(*)::integer INTO STRICT recent_count
  FROM accqui_runtime.admin_dashboard_recent_applications();

  IF fixture_count <> 1 OR recent_count < 1 OR recent_count > 10 THEN
    RAISE EXCEPTION 'admin dashboard recent-applications acceptance mismatch'
      USING ERRCODE = '55000';
  END IF;
END
$admin$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_dashboard_non_admin_actor_id'),
  true
);

DO $non_admin$
DECLARE
  stats_refused boolean := false;
  recent_refused boolean := false;
BEGIN
  BEGIN
    PERFORM * FROM accqui_runtime.admin_dashboard_stats();
  EXCEPTION
    WHEN insufficient_privilege THEN
      stats_refused := true;
  END;

  BEGIN
    PERFORM * FROM accqui_runtime.admin_dashboard_recent_applications();
  EXCEPTION
    WHEN insufficient_privilege THEN
      recent_refused := true;
  END;

  IF NOT stats_refused OR NOT recent_refused THEN
    RAISE EXCEPTION 'non-admin dashboard read was accepted'
      USING ERRCODE = '42501';
  END IF;
END
$non_admin$;

ROLLBACK;

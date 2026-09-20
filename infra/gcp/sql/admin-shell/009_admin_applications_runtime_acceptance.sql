\set ON_ERROR_STOP on

BEGIN READ ONLY;

SELECT pg_catalog.set_config(
  'app.admin_applications_acceptance_actor_id',
  :'admin_applications_acceptance_actor_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.admin_applications_non_admin_actor_id',
  :'admin_applications_non_admin_actor_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.admin_applications_scored_id',
  :'admin_applications_scored_id'::uuid::text,
  true
);
SELECT pg_catalog.set_config(
  'app.admin_applications_unscored_id',
  :'admin_applications_unscored_id'::uuid::text,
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
    RAISE EXCEPTION 'exact staging admin applications runtime identity is required'
      USING ERRCODE = '42501';
  END IF;
END
$target$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_applications_acceptance_actor_id'),
  true
);

DO $admin$
DECLARE
  scored_id uuid := pg_catalog.current_setting(
    'app.admin_applications_scored_id'
  )::uuid;
  unscored_id uuid := pg_catalog.current_setting(
    'app.admin_applications_unscored_id'
  )::uuid;
  literal_count integer;
  accepted_count integer;
  score_first uuid;
  submitted_first uuid;
  invalid_refused boolean := false;
  null_paging_refused boolean := false;
BEGIN
  SELECT accqui_runtime.admin_applications_count('%_literal', NULL)
    INTO STRICT literal_count;
  SELECT accqui_runtime.admin_applications_count(NULL, 'accepted')
    INTO STRICT accepted_count;
  SELECT page.id INTO STRICT score_first
  FROM accqui_runtime.admin_applications_page(
    NULL,
    'accepted',
    'score',
    50,
    0
  ) AS page
  WHERE page.id IN (scored_id, unscored_id)
  ORDER BY page.total_score DESC NULLS LAST, page.submitted_at DESC NULLS LAST
  LIMIT 1;
  SELECT page.id INTO STRICT submitted_first
  FROM accqui_runtime.admin_applications_page(
    NULL,
    'accepted',
    'submitted',
    50,
    0
  ) AS page
  WHERE page.id IN (scored_id, unscored_id)
  ORDER BY page.submitted_at DESC NULLS LAST
  LIMIT 1;

  BEGIN
    PERFORM accqui_runtime.admin_applications_page(
      NULL,
      NULL,
      'unknown',
      50,
      0
    );
  EXCEPTION
    WHEN invalid_parameter_value THEN
      invalid_refused := true;
  END;

  BEGIN
    PERFORM accqui_runtime.admin_applications_page(
      NULL,
      NULL,
      NULL,
      NULL,
      NULL
    );
  EXCEPTION
    WHEN invalid_parameter_value THEN
      null_paging_refused := true;
  END;

  IF literal_count <> 1
    OR accepted_count < 2
    OR score_first <> scored_id
    OR submitted_first <> unscored_id
    OR NOT invalid_refused
    OR NOT null_paging_refused
  THEN
    RAISE EXCEPTION 'admin applications runtime acceptance mismatch'
      USING ERRCODE = '55000';
  END IF;
END
$admin$;

SELECT pg_catalog.set_config(
  'app.current_user_id',
  pg_catalog.current_setting('app.admin_applications_non_admin_actor_id'),
  true
);

DO $non_admin$
DECLARE
  count_refused boolean := false;
  page_refused boolean := false;
BEGIN
  BEGIN
    PERFORM accqui_runtime.admin_applications_count(NULL, NULL);
  EXCEPTION
    WHEN insufficient_privilege THEN
      count_refused := true;
  END;

  BEGIN
    PERFORM * FROM accqui_runtime.admin_applications_page(
      NULL,
      NULL,
      'submitted',
      50,
      0
    );
  EXCEPTION
    WHEN insufficient_privilege THEN
      page_refused := true;
  END;

  IF NOT count_refused OR NOT page_refused THEN
    RAISE EXCEPTION 'non-admin applications read was accepted'
      USING ERRCODE = '42501';
  END IF;
END
$non_admin$;

ROLLBACK;

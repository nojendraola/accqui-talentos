import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertBoundary,
  prepareSql,
} from "../../scripts/gcp/community-staging-migration.mjs";

const runtimeUrl = new URL(
  "../../infra/gcp/sql/admin-shell/001_admin_shell_read_authority.sql",
  import.meta.url,
);
const acceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/002_admin_shell_read_acceptance.sql",
  import.meta.url,
);
const runtimeAcceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/003_admin_shell_runtime_acceptance.sql",
  import.meta.url,
);
const dashboardRuntimeUrl = new URL(
  "../../infra/gcp/sql/admin-shell/004_admin_dashboard_read_authority.sql",
  import.meta.url,
);
const dashboardAcceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/005_admin_dashboard_read_acceptance.sql",
  import.meta.url,
);
const dashboardRuntimeAcceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/006_admin_dashboard_runtime_acceptance.sql",
  import.meta.url,
);
const applicationsRuntimeUrl = new URL(
  "../../infra/gcp/sql/admin-shell/007_admin_applications_read_authority.sql",
  import.meta.url,
);
const applicationsAcceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/008_admin_applications_read_acceptance.sql",
  import.meta.url,
);
const applicationsRuntimeAcceptanceUrl = new URL(
  "../../infra/gcp/sql/admin-shell/009_admin_applications_runtime_acceptance.sql",
  import.meta.url,
);
const runnerUrl = new URL(
  "../../scripts/gcp/community-staging-migration.mjs",
  import.meta.url,
);
const dockerfileUrl = new URL(
  "../../infra/gcp/community-staging-migration.Dockerfile",
  import.meta.url,
);

const adminActorId = "11111111-1111-4111-8111-111111111111";
const nonAdminActorId = "22222222-2222-4222-8222-222222222222";
const scoredApplicantId = "33333333-3333-4333-8333-333333333333";
const unscoredApplicantId = "44444444-4444-4444-8444-444444444444";
const base = {
  ACCQUI_COMMUNITY_STAGING_PHASE: "install-admin-shell-authority",
  ACCQUI_COMMUNITY_STAGING_ACTOR_ID: adminActorId,
  ACCQUI_COMMUNITY_STAGING_NON_ADMIN_ACTOR_ID: nonAdminActorId,
  ACCQUI_COMMUNITY_STAGING_MIGRATION_APPROVED:
    "I_APPROVE_ADMIN_SHELL_STAGING_001_003",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
  ACCQUI_PLATFORM_SQL_INSTANCE:
    "accqui-rewards-production:europe-west2:accqui-platform-staging",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_USER:
    "accqui-platform-migrate-stg@accqui-rewards-production.iam",
};

test("admin shell runtime is actor-bound and execute-only", async () => {
  const sql = await readFile(runtimeUrl, "utf8");
  assert.match(sql, /current_database\(\) <> 'accqui_platform'/gu);
  assert.match(sql, /session_user <> migration_role/gu);
  assert.match(sql, /current_user <> migration_role/gu);
  assert.match(sql, /SECURITY DEFINER/gu);
  assert.match(sql, /SET search_path = ''/gu);
  assert.match(sql, /app_identity\.current_user_id\(\)/gu);
  assert.match(sql, /profile\.role::text IN \('admin', 'super_admin'\)/gu);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]+FROM PUBLIC/gu);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]+runtime_role/gu);
  assert.match(
    sql,
    /REVOKE ALL ON TABLE public\.email_template_overrides FROM %I/gu,
  );
  assert.doesNotMatch(
    sql,
    /GRANT\s+SELECT\s+ON\s+(?:TABLE\s+)?public\.email_template_overrides/iu,
  );
  assert.doesNotMatch(sql, /migrate-prod|runtime-prod/gu);
});

test("admin shell acceptance is exact-target and rollback-only", async () => {
  const sql = await readFile(acceptanceUrl, "utf8");
  assert.match(sql, /session_user <> migration_role/gu);
  assert.match(sql, /current_user <> migration_role/gu);
  assert.match(sql, /has_function_privilege\([\s\S]+EXECUTE/gu);
  assert.match(sql, /pg_catalog\.aclexplode/gu);
  assert.match(sql, /privilege\.is_grantable/gu);
  assert.match(sql, /function_record\.proowner <> migration_role_oid/gu);
  assert.match(sql, /function_record\.prosecdef/gu);
  assert.match(sql, /search_path=/gu);
  assert.match(sql, /ROLLBACK;/gu);
  assert.doesNotMatch(sql, /COMMIT;/gu);
});

test("admin shell runner separates migration and runtime identities", () => {
  assert.equal(assertBoundary(base).phase, "install-admin-shell-authority");
  assert.equal(assertBoundary({
    ...base,
    ACCQUI_COMMUNITY_STAGING_PHASE: "accept-admin-shell-runtime",
    ACCQUI_PLATFORM_SQL_USER:
      "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  }).phase, "accept-admin-shell-runtime");
  assert.throws(
    () => assertBoundary({
      ...base,
      ACCQUI_COMMUNITY_STAGING_PHASE: "accept-admin-shell-runtime",
    }),
    /Community staging migration failed/u,
  );
});

test("runtime acceptance proves admin reads and non-admin refusal read-only", async () => {
  const sql = await readFile(runtimeAcceptanceUrl, "utf8");
  const prepared = prepareSql(sql, {
    admin_shell_acceptance_actor_id: adminActorId,
    admin_shell_non_admin_actor_id: nonAdminActorId,
  });
  assert.match(prepared, /BEGIN READ ONLY;/gu);
  assert.match(prepared, /admin_shell_profile\(\)/gu);
  assert.match(prepared, /admin_shell_paused_template_keys\(\)/gu);
  assert.match(prepared, /template_read_refused := true/gu);
  assert.match(prepared, /ROLLBACK;/gu);
  assert.doesNotMatch(prepared, /:'admin_shell_/gu);
});

test("runner installs, accepts and exactly retires isolated shell fixtures", async () => {
  const source = await readFile(runnerUrl, "utf8");
  assert.match(source, /install-admin-shell-authority/gu);
  assert.match(source, /accept-admin-shell-runtime/gu);
  assert.match(source, /cleanup-admin-shell-fixtures/gu);
  assert.match(source, /ADMIN_SHELL_FIXTURE_COLLISION/gu);
  assert.match(source, /ADMIN_SHELL_FIXTURE_CLEANUP_MISMATCH/gu);
  assert.match(source, /status = 'DISABLED'/gu);
  assert.match(source, /productionAuthorityChanged: false/gu);
  assert.match(source, /piiIncluded: false/gu);
});

test("staging migration image packages the admin shell SQL", async () => {
  const dockerfile = await readFile(dockerfileUrl, "utf8");
  assert.match(
    dockerfile,
    /COPY --chown=accqui:accqui infra\/gcp\/sql\/admin-shell \.\/infra\/gcp\/sql\/admin-shell/gu,
  );
});

test("admin dashboard runtime is actor-bound, indexed and execute-only", async () => {
  const runtime = await readFile(dashboardRuntimeUrl, "utf8");
  const acceptance = await readFile(dashboardAcceptanceUrl, "utf8");
  assert.match(runtime, /SECURITY DEFINER/gu);
  assert.match(runtime, /SET search_path = ''/gu);
  assert.match(runtime, /app_identity\.current_user_id\(\)/gu);
  assert.match(runtime, /applicant\.draft IS FALSE/gu);
  assert.match(runtime, /LIMIT 10/gu);
  assert.match(runtime, /REVOKE ALL ON FUNCTION[\s\S]+FROM PUBLIC/gu);
  assert.match(runtime, /GRANT EXECUTE ON FUNCTION[\s\S]+runtime_role/gu);
  assert.doesNotMatch(runtime, /migrate-prod|runtime-prod/gu);
  assert.match(acceptance, /applicants_status_submitted_idx/gu);
  assert.match(acceptance, /applicants_submitted_idx/gu);
  assert.match(acceptance, /pg_catalog\.aclexplode/gu);
  assert.match(acceptance, /ROLLBACK;/gu);
});

test("dashboard runtime acceptance proves admin data and non-admin refusal", async () => {
  const sql = await readFile(dashboardRuntimeAcceptanceUrl, "utf8");
  const prepared = prepareSql(sql, {
    admin_dashboard_acceptance_actor_id: adminActorId,
    admin_dashboard_non_admin_actor_id: nonAdminActorId,
  });
  assert.match(prepared, /BEGIN READ ONLY;/gu);
  assert.match(prepared, /admin_dashboard_stats\(\)/gu);
  assert.match(prepared, /admin_dashboard_recent_applications\(\)/gu);
  assert.match(prepared, /stats_refused := true/gu);
  assert.match(prepared, /recent_refused := true/gu);
  assert.match(prepared, /ROLLBACK;/gu);
});

test("runner isolates dashboard install, acceptance and fixture cleanup", async () => {
  const source = await readFile(runnerUrl, "utf8");
  assert.match(source, /install-admin-dashboard-authority/gu);
  assert.match(source, /accept-admin-dashboard-runtime/gu);
  assert.match(source, /cleanup-admin-dashboard-fixtures/gu);
  assert.match(source, /I_APPROVE_ADMIN_DASHBOARD_STAGING_004_006/gu);
  assert.match(source, /ADMIN_DASHBOARD_FIXTURE_COLLISION/gu);
  assert.match(source, /ADMIN_DASHBOARD_FIXTURE_CLEANUP_MISMATCH/gu);
});

test("admin applications runtime validates literal search, sort and paging", async () => {
  const runtime = await readFile(applicationsRuntimeUrl, "utf8");
  const acceptance = await readFile(applicationsAcceptanceUrl, "utf8");
  assert.match(runtime, /SECURITY DEFINER/gu);
  assert.match(runtime, /SET search_path = ''/gu);
  assert.match(runtime, /app_identity\.current_user_id\(\)/gu);
  assert.match(runtime, /applicant\.draft IS FALSE/gu);
  assert.match(runtime, /ILIKE search_pattern ESCAPE/gu);
  assert.match(runtime, /p_sort NOT IN \('submitted', 'score'\)/gu);
  assert.match(runtime, /p_sort IS NULL/gu);
  assert.match(runtime, /p_limit IS NULL/gu);
  assert.match(runtime, /p_offset IS NULL/gu);
  assert.match(runtime, /p_limit > 50/gu);
  assert.match(runtime, /LIMIT CASE WHEN p_sort = 'score' THEN 2000/gu);
  assert.match(runtime, /REVOKE ALL ON FUNCTION[\s\S]+FROM PUBLIC/gu);
  assert.match(runtime, /GRANT EXECUTE ON FUNCTION[\s\S]+runtime_role/gu);
  assert.match(acceptance, /applicants_status_submitted_idx/gu);
  assert.match(acceptance, /applicants_email_idx/gu);
  assert.match(acceptance, /candidate_scores_applicant_uniq/gu);
  assert.match(acceptance, /pg_catalog\.aclexplode/gu);
  assert.match(acceptance, /ROLLBACK;/gu);
});

test("applications acceptance proves admin filters and non-admin refusal", async () => {
  const sql = await readFile(applicationsRuntimeAcceptanceUrl, "utf8");
  const prepared = prepareSql(sql, {
    admin_applications_acceptance_actor_id: adminActorId,
    admin_applications_non_admin_actor_id: nonAdminActorId,
    admin_applications_scored_id: scoredApplicantId,
    admin_applications_unscored_id: unscoredApplicantId,
  });
  assert.match(prepared, /BEGIN READ ONLY;/gu);
  assert.match(prepared, /admin_applications_count\('%_literal', NULL\)/gu);
  assert.match(prepared, /'score'/gu);
  assert.match(prepared, /'submitted'/gu);
  assert.match(prepared, /invalid_refused := true/gu);
  assert.match(prepared, /null_paging_refused := true/gu);
  assert.match(prepared, /count_refused := true/gu);
  assert.match(prepared, /page_refused := true/gu);
  assert.match(prepared, /ROLLBACK;/gu);
});

test("runner isolates applications install, acceptance and exact cleanup", async () => {
  const source = await readFile(runnerUrl, "utf8");
  const applicationsBase = {
    ...base,
    ACCQUI_COMMUNITY_STAGING_PHASE: "install-admin-applications-authority",
    ACCQUI_COMMUNITY_STAGING_MIGRATION_APPROVED:
      "I_APPROVE_ADMIN_APPLICATIONS_STAGING_007_009",
    ACCQUI_COMMUNITY_STAGING_FIXTURE_ID_A: scoredApplicantId,
    ACCQUI_COMMUNITY_STAGING_FIXTURE_ID_B: unscoredApplicantId,
  };
  assert.equal(
    assertBoundary(applicationsBase).fixtureIdA,
    scoredApplicantId,
  );
  assert.equal(assertBoundary({
    ...applicationsBase,
    ACCQUI_COMMUNITY_STAGING_PHASE: "accept-admin-applications-runtime",
    ACCQUI_PLATFORM_SQL_USER:
      "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  }).phase, "accept-admin-applications-runtime");
  assert.throws(() => assertBoundary({
    ...applicationsBase,
    ACCQUI_COMMUNITY_STAGING_FIXTURE_ID_B: scoredApplicantId,
  }), /Community staging migration failed/u);
  assert.match(source, /install-admin-applications-authority/gu);
  assert.match(source, /accept-admin-applications-runtime/gu);
  assert.match(source, /cleanup-admin-applications-fixtures/gu);
  assert.match(source, /ADMIN_APPLICATIONS_FIXTURE_COLLISION/gu);
  assert.match(source, /ADMIN_APPLICATIONS_FIXTURE_CLEANUP_MISMATCH/gu);
});

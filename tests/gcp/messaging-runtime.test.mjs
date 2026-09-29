import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtime = readFileSync(
  new URL("../../infra/gcp/sql/messaging/001_messaging_runtime.sql", import.meta.url),
  "utf8",
);
const acceptance = readFileSync(
  new URL("../../infra/gcp/sql/messaging/002_messaging_acceptance.sql", import.meta.url),
  "utf8",
);
const stagingAclRepair = readFileSync(
  new URL("../../infra/gcp/sql/messaging/003_staging_runtime_acl_repair.sql", import.meta.url),
  "utf8",
);
const migrationRunner = readFileSync(
  new URL("../../scripts/gcp/messaging-staging-migration.mjs", import.meta.url),
  "utf8",
);
const dataRunner = readFileSync(
  new URL("../../scripts/gcp/messaging-staging-data.mjs", import.meta.url),
  "utf8",
);
const runtimeRunner = readFileSync(
  new URL("../../scripts/gcp/messaging-staging-runtime-acceptance.mjs", import.meta.url),
  "utf8",
);

test("messaging queue uses atomic non-blocking claims", () => {
  assert.match(runtime, /FOR UPDATE SKIP LOCKED/u);
  assert.match(runtime, /UPDATE public\.email_outbox AS outbox[\s\S]*FROM candidates/u);
  assert.match(runtime, /WHERE status = 'queued'/u);
  assert.match(runtime, /WHERE status = 'sending'/u);
  assert.match(runtime, /email_outbox_due_idx/u);
  assert.match(runtime, /email_outbox_stuck_idx/u);
});

test("staging ACL repair removes the rejected broad function grant", () => {
  assert.match(stagingAclRepair, /REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA accqui_runtime/u);
  assert.match(stagingAclRepair, /accepted_routines/u);
  assert.match(stagingAclRepair, /retains unexpected function execution/u);
  assert.doesNotMatch(stagingAclRepair, /runtime-prod/u);
});

test("migration runners fail closed on exact staging and production boundaries", () => {
  for (const runner of [migrationRunner, dataRunner, runtimeRunner]) {
    assert.match(runner, /accqui-platform-staging/u);
    assert.match(runner, /accqui-platform-production/u);
    assert.match(runner, /BOUNDARY_TARGET_ENVIRONMENT_MISMATCH/u);
    assert.match(runner, /I_APPROVE_MESSAGING_STAGING_/u);
    assert.match(runner, /I_APPROVE_MESSAGING_PRODUCTION_/u);
  }
  assert.match(dataRunner, /replaceTarget: true/u);
  assert.match(dataRunner, /DELETE FROM public\.\$\{table\.name\}/u);
  assert.match(dataRunner, /RECONCILIATION_\$\{table\.name\.toUpperCase\(\)\}_FAILED/u);
  assert.match(migrationRunner, /FOUNDATION_PARTIAL_STATE/u);
  assert.match(migrationRunner, /production\/001_platform_authorisation_context\.sql/u);
  assert.match(migrationRunner, /production\/002_platform_authorisation_acceptance\.sql/u);
  assert.match(migrationRunner, /foundationApplied: foundationRequired/u);
});

test("messaging runtime is execute-only and contains no provider secret", () => {
  assert.match(runtime, /SECURITY DEFINER/u);
  assert.match(runtime, /SET search_path = ''/u);
  assert.match(runtime, /REVOKE ALL ON TABLE[\s\S]*public\.notifications/u);
  assert.match(runtime, /GRANT EXECUTE ON FUNCTION %s TO %I/u);
  assert.match(runtime, /accqui_runtime\.messaging_claim_due\(timestamptz,timestamptz,integer\)/u);
  assert.match(runtime, /accqui_runtime\.messaging_notification_snapshot\(uuid,integer\)/u);
  assert.doesNotMatch(runtime, /GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA accqui_runtime/u);
  assert.doesNotMatch(runtime, /RESEND_API_KEY|SUPABASE_SERVICE_ROLE_KEY/u);
});

test("notification mutations are user-bound", () => {
  assert.match(runtime, /notification\.user_id = p_user_id/u);
  assert.match(runtime, /notification\.id = p_notification_id/u);
  assert.match(runtime, /notifications_user_unread_idx/u);
  assert.match(acceptance, /wrong-user notification update succeeded/u);
});

test("acceptance is rollback-only and exercises every data class", () => {
  assert.match(acceptance, /^\\set ON_ERROR_STOP on/u);
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;/u);
  for (const operation of [
    "messaging_enqueue_batch",
    "messaging_claim_due",
    "messaging_update_outbox",
    "messaging_record_send",
    "messaging_suppress_email",
    "messaging_create_notification",
    "messaging_notification_snapshot",
  ]) {
    assert.match(acceptance, new RegExp(operation, "u"));
  }
  assert.match(acceptance, /11111111-1111-4111-8111-111111111111/u);
  assert.doesNotMatch(acceptance, /FROM app_identity\.users/u);
});

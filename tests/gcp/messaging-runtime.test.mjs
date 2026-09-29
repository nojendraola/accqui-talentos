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
});

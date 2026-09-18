import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtime = readFileSync(
  new URL("../../infra/gcp/sql/portal/001_account_portal_read_runtime.sql", import.meta.url),
  "utf8",
);
const acceptance = readFileSync(
  new URL("../../infra/gcp/sql/portal/002_account_portal_read_acceptance.sql", import.meta.url),
  "utf8",
);

const relations = [
  "profiles",
  "applicants",
  "candidate_answers",
  "uploads",
  "interviews",
  "candidate_feedback_reports",
];

test("portal SQL is exact-target, read-only and actor scoped", () => {
  assert.match(runtime, /current_database\(\) <> 'accqui_platform'/u);
  assert.match(runtime, /accqui-platform-migrate-stg@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-migrate-prod@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-runtime-stg@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-runtime-prod@accqui-rewards-production\.iam/u);
  assert.match(runtime, /app_identity\.current_user_id\(\)/u);
  assert.doesNotMatch(runtime, /GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)/iu);
  assert.doesNotMatch(
    runtime,
    /\b(?:UPDATE\s+public\.|DELETE\s+FROM\s+public\.|INSERT\s+INTO\s+public\.)/iu,
  );
});

test("portal runtime forces RLS on every readable relation", () => {
  for (const relation of relations) {
    assert.match(
      runtime,
      new RegExp(`ALTER TABLE public\\.${relation} FORCE ROW LEVEL SECURITY`, "u"),
    );
    assert.match(acceptance, new RegExp(`'${relation}'`, "u"));
  }
  assert.match(acceptance, /relation\.relforcerowsecurity/u);
  assert.match(acceptance, /policy_count <> 6/u);
});

test("portal grants candidate-safe columns rather than table-wide SELECT", () => {
  assert.match(runtime, /GRANT SELECT \(id, full_name, email, role\) ON public\.profiles/u);
  assert.match(runtime, /GRANT SELECT \(id, applicant_id, scheduled_at, meeting_url, duration_minutes\)/u);
  assert.doesNotMatch(runtime, /GRANT SELECT ON (?:TABLE )?public\./iu);
  assert.doesNotMatch(runtime, /feedback_summary, role_applied_for/u);
  assert.match(acceptance, /has_column_privilege/u);
  assert.match(acceptance, /'feedback_summary'/u);
  assert.match(acceptance, /'notes'/u);
  assert.match(acceptance, /'phone'/u);
});

test("portal acceptance is rollback-only and checks forbidden mutation privileges", () => {
  assert.match(acceptance, /^\\set ON_ERROR_STOP on/u);
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;/u);
  assert.match(acceptance, /INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER/u);
  assert.match(acceptance, /rolbypassrls/u);
  assert.match(acceptance, /pg_has_role\(runtime_role, current_user, 'MEMBER'\)/u);
});

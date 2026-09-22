import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtime = readFileSync(
  new URL("../../infra/gcp/sql/member/001_member_read_runtime.sql", import.meta.url),
  "utf8",
);
const acceptance = readFileSync(
  new URL("../../infra/gcp/sql/member/002_member_read_acceptance.sql", import.meta.url),
  "utf8",
);

const relations = ["notifications", "beta_testers", "feature_requests"];

test("member SQL is exact-target, read-only and actor scoped", () => {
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

test("member runtime forces RLS on every readable relation", () => {
  for (const relation of relations) {
    assert.match(
      runtime,
      new RegExp(`ALTER TABLE public\\.${relation} FORCE ROW LEVEL SECURITY`, "u"),
    );
    assert.match(acceptance, new RegExp(`'${relation}'`, "u"));
  }
  assert.match(acceptance, /relation\.relforcerowsecurity/u);
  assert.match(acceptance, /policy_count <> 3/u);
});

test("member grants approved columns, not table-wide SELECT", () => {
  assert.match(runtime, /GRANT SELECT \(id, user_id, kind, title, body, url, read_at, created_at\)/u);
  assert.match(runtime, /GRANT SELECT \(user_id, level, bugs_found, feedback_count, suggestions, joined_at\)/u);
  assert.doesNotMatch(runtime, /GRANT SELECT ON (?:TABLE )?public\./iu);
  assert.match(acceptance, /has_column_privilege/u);
  assert.match(acceptance, /'email'/u);
  assert.match(acceptance, /'full_name'/u);
  assert.match(acceptance, /'applicant_id'/u);
});

test("member acceptance is rollback-only and checks mutation privileges", () => {
  assert.match(acceptance, /^\\set ON_ERROR_STOP on/u);
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;/u);
  assert.match(acceptance, /INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER/u);
  assert.match(acceptance, /rolbypassrls/u);
  assert.match(acceptance, /pg_has_role\(runtime_role, current_user, 'MEMBER'\)/u);
});

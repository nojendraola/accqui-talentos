import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtime = readFileSync(
  new URL(
    "../../infra/gcp/sql/interviews/001_candidate_booking_read_runtime.sql",
    import.meta.url,
  ),
  "utf8",
);
const acceptance = readFileSync(
  new URL(
    "../../infra/gcp/sql/interviews/002_candidate_booking_read_acceptance.sql",
    import.meta.url,
  ),
  "utf8",
);

test("candidate booking SQL is exact-target and read-only", () => {
  assert.match(runtime, /current_database\(\) <> 'accqui_platform'/u);
  assert.match(runtime, /accqui-platform-migrate-stg@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-migrate-prod@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-runtime-stg@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-runtime-prod@accqui-rewards-production\.iam/u);
  assert.doesNotMatch(runtime, /GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)/iu);
  assert.doesNotMatch(
    runtime,
    /\b(?:UPDATE\s+public\.|DELETE\s+FROM\s+public\.|INSERT\s+INTO\s+public\.(?:interviews|applicants))/iu,
  );
});

test("candidate and interview reads are bound to one opaque capability", () => {
  assert.match(runtime, /current_candidate_booking_token\(\)/u);
  assert.match(runtime, /current_setting\('accqui\.candidate_booking_token', true\)/u);
  assert.match(runtime, /capability_interview\.applicant_id = applicants\.id/u);
  assert.match(runtime, /capability_interview\.id = /u);
  assert.doesNotMatch(runtime, /email\s*=/iu);
});

test("candidate read relations force RLS and expose only candidate-safe columns", () => {
  for (const relation of ["interviews", "applicants"]) {
    assert.match(
      runtime,
      new RegExp(`ALTER TABLE public\\.${relation} FORCE ROW LEVEL SECURITY`, "u"),
    );
    assert.match(acceptance, new RegExp(`'${relation}'`, "u"));
  }
  assert.match(runtime, /GRANT SELECT \(id, applicant_id, scheduled_at, meeting_url/u);
  assert.match(runtime, /GRANT SELECT \(id, full_name, role_interests\)/u);
  assert.doesNotMatch(runtime, /GRANT SELECT ON (?:TABLE )?public\./iu);
  assert.match(acceptance, /'notes'/u);
  assert.match(acceptance, /'scorecard'/u);
  assert.match(acceptance, /'email'/u);
  assert.match(acceptance, /'phone'/u);
});

test("candidate acceptance is rollback-only and rejects broad privileges", () => {
  assert.match(acceptance, /^\\set ON_ERROR_STOP on/u);
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;/u);
  assert.match(acceptance, /INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER/u);
  assert.match(acceptance, /policy_count <> 2/u);
  assert.match(acceptance, /relation\.relforcerowsecurity/u);
  assert.match(acceptance, /rolbypassrls/u);
  assert.match(acceptance, /pg_has_role\(runtime_role, current_user, 'MEMBER'\)/u);
});

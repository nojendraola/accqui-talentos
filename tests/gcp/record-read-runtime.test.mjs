import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtime = readFileSync(
  new URL("../../infra/gcp/sql/record/001_record_read_runtime.sql", import.meta.url),
  "utf8",
);
const acceptance = readFileSync(
  new URL("../../infra/gcp/sql/record/002_record_read_acceptance.sql", import.meta.url),
  "utf8",
);
const relations = [
  "beta_invites",
  "move_in_records",
  "move_in_rooms",
  "move_in_photos",
];

test("record SQL is exact-target and grants no writes", () => {
  assert.match(runtime, /current_database\(\) <> 'accqui_platform'/u);
  assert.match(runtime, /accqui-platform-migrate-stg@accqui-rewards-production\.iam/u);
  assert.match(runtime, /accqui-platform-migrate-prod@accqui-rewards-production\.iam/u);
  assert.doesNotMatch(runtime, /GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)/iu);
  assert.doesNotMatch(
    runtime,
    /\b(?:UPDATE\s+public\.|DELETE\s+FROM\s+public\.|INSERT\s+INTO\s+public\.)/iu,
  );
});

test("record runtime forces RLS and preserves exact actor and token boundaries", () => {
  for (const relation of relations) {
    assert.match(
      runtime,
      new RegExp(`ALTER TABLE public\\.${relation} FORCE ROW LEVEL SECURITY`, "u"),
    );
  }
  assert.match(runtime, /accepted_by = app_record\.current_actor_id\(\)/u);
  assert.match(runtime, /user_id = app_record\.current_actor_id\(\)/u);
  assert.match(
    runtime,
    /token_hash = app_record\.current_invitation_token_hash\(\)/u,
  );
  assert.match(runtime, /p_token_hash !~ '\^\[0-9a-f\]\{64\}\$'/u);
});

test("record runtime uses column grants and invoker-only token preview", () => {
  assert.match(runtime, /SECURITY INVOKER/gu);
  assert.match(
    runtime,
    /REVOKE ALL ON FUNCTION app_record\.read_invitation_preview\(text\) FROM PUBLIC/u,
  );
  assert.match(runtime, /GRANT SELECT \(id, email, expires_at/u);
  assert.doesNotMatch(runtime, /GRANT SELECT ON (?:TABLE )?public\./iu);
  assert.match(acceptance, /'token_hash', 'SELECT'/u);
  assert.match(acceptance, /routine\.prosecdef/u);
});

test("record acceptance is rollback-only and checks mutation denial", () => {
  assert.match(acceptance, /^\\set ON_ERROR_STOP on/u);
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  assert.doesNotMatch(acceptance, /COMMIT;/u);
  assert.match(acceptance, /INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER/u);
  assert.match(acceptance, /policy_count <> 5/u);
  assert.match(acceptance, /rolbypassrls/u);
});

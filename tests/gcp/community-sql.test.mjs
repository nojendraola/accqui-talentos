import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sqlDir = resolve(root, "infra/gcp/sql/community");
const migration = await readFile(
  resolve(sqlDir, "001_community_shadow_runtime.sql"),
  "utf8",
);
const acceptance = await readFile(
  resolve(sqlDir, "002_community_shadow_acceptance.sql"),
  "utf8",
);
const runtimeAcceptance = await readFile(
  resolve(sqlDir, "003_community_runtime_acceptance.sql"),
  "utf8",
);

test("community migration is exact-target, transactional and read-only", () => {
  assert.match(migration, /current_database\(\) <> 'accqui_platform'/);
  assert.match(migration, /session_user <> current_user/);
  assert.match(migration, /accqui-platform-migrate-stg@accqui-rewards-production\.iam/);
  assert.match(migration, /accqui-platform-migrate-prod@accqui-rewards-production\.iam/);
  assert.match(migration, /\bBEGIN;/);
  assert.match(migration, /\bCOMMIT;\s*$/);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/i);
  assert.match(migration, /REVOKE ALL ON TABLE public\.%I FROM %I/);
  assert.match(migration, /GRANT SELECT ON TABLE public\.%I TO %I/);
});

test("all community tables use forced RLS and the actor helper", () => {
  for (const table of [
    "community_posts",
    "community_comments",
    "community_events",
  ]) {
    assert.match(
      migration,
      new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`),
    );
    assert.match(
      migration,
      new RegExp(`ALTER TABLE public\\.${table} FORCE ROW LEVEL SECURITY`),
    );
  }
  assert.match(migration, /CREATE POLICY %I[\s\S]*?FOR SELECT TO %I USING/);
  assert.match(migration, /SELECT app_identity\.current_user_id\(\)/);
});

test("display names are resolved behind an actor-bound definer function", () => {
  assert.match(migration, /FUNCTION accqui_runtime\.community_display_name/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path = ''/);
  assert.match(migration, /actor_id uuid := app_identity\.current_user_id\(\)/);
  assert.match(migration, /target_user_id <> actor_id/);
  assert.match(migration, /profile\.role::text = 'admin'/);
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION accqui_runtime\.community_display_name\(uuid\) FROM PUBLIC/,
  );
  assert.match(migration, /REVOKE ALL ON TABLE public\.profiles FROM %I/);
});

test("query, foreign-key and policy-adjacent columns are indexed", () => {
  for (const index of [
    "community_posts_kind_pinned_created_idx",
    "community_posts_author_id_idx",
    "community_comments_author_id_idx",
  ]) {
    assert.match(migration, new RegExp(`CREATE INDEX IF NOT EXISTS ${index}`));
    assert.match(acceptance, new RegExp(`indexname = '${index}'`));
  }
});

test("catalog acceptance is rollback-only and verifies least privilege", () => {
  assert.match(acceptance, /\bBEGIN;/);
  assert.match(acceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(acceptance, /\bCOMMIT\b/i);
  assert.match(acceptance, /relation\.relrowsecurity/);
  assert.match(acceptance, /relation\.relforcerowsecurity/);
  assert.match(acceptance, /dependency\.refclassid = 'pg_catalog\.pg_proc'/);
  assert.match(acceptance, /policy_count <> 3/);
  assert.match(acceptance, /function_record\.prosecdef/);
  assert.match(acceptance, /function_record\.proowner/);
  assert.match(acceptance, /pg_catalog\.aclexplode/);
  assert.match(acceptance, /privilege\.grantee NOT IN/);
  assert.match(acceptance, /has_table_privilege\([\s\S]*?profiles[\s\S]*?'SELECT,INSERT,UPDATE,DELETE/);
});

test("runtime acceptance is read-only, actor-bound and rollback-only", () => {
  assert.match(runtimeAcceptance, /BEGIN READ ONLY;/);
  assert.match(runtimeAcceptance, /app_identity\.current_user_id\(\)/);
  assert.match(runtimeAcceptance, /invalid_authorization_specification/);
  assert.match(runtimeAcceptance, /11111111-1111-4111-8111-111111111111/);
  assert.match(runtimeAcceptance, /SELECT pg_catalog\.count\(\*\) FROM public\.community_posts/);
  assert.match(runtimeAcceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(runtimeAcceptance, /\bCOMMIT\b/i);
});

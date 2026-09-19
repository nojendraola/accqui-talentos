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
const authorityMigration = await readFile(
  resolve(sqlDir, "004_community_authority_runtime.sql"),
  "utf8",
);
const authorityAcceptance = await readFile(
  resolve(sqlDir, "005_community_authority_acceptance.sql"),
  "utf8",
);
const writeAcceptance = await readFile(
  resolve(sqlDir, "006_community_write_acceptance.sql"),
  "utf8",
);
const adminAuthority = await readFile(
  resolve(sqlDir, "007_community_admin_authority.sql"),
  "utf8",
);
const adminAcceptance = await readFile(
  resolve(sqlDir, "008_community_admin_acceptance.sql"),
  "utf8",
);
const adminRuntimeAcceptance = await readFile(
  resolve(sqlDir, "009_community_admin_runtime_acceptance.sql"),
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

test("community authority uses narrow definer functions without table grants", () => {
  assert.match(authorityMigration, /current_database\(\) <> 'accqui_platform'/);
  assert.match(authorityMigration, /session_user <> current_user/);
  assert.match(
    authorityMigration,
    /FUNCTION accqui_runtime\.create_community_discussion/,
  );
  assert.match(
    authorityMigration,
    /FUNCTION accqui_runtime\.add_community_comment/,
  );
  assert.match(authorityMigration, /SECURITY DEFINER/g);
  assert.match(authorityMigration, /SET search_path = ''/g);
  assert.match(authorityMigration, /actor_id uuid := app_identity\.current_user_id\(\)/g);
  assert.match(authorityMigration, /uuid := pg_catalog\.gen_random_uuid\(\)/g);
  assert.doesNotMatch(authorityMigration, /RETURNING id INTO STRICT/);
  assert.match(authorityMigration, /GRANT EXECUTE ON FUNCTION/);
  assert.match(
    authorityMigration,
    /REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER/,
  );
  assert.doesNotMatch(authorityMigration, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/i);
  assert.match(
    authorityMigration,
    /CREATE POLICY %I ON public\.community_posts FOR INSERT TO %I/,
  );
  assert.match(
    authorityMigration,
    /author_id = app_identity\.current_user_id\(\)/,
  );
  assert.match(authorityMigration, /AND pinned IS FALSE/);
  assert.match(
    authorityMigration,
    /CREATE POLICY %I ON public\.community_comments FOR INSERT TO %I/,
  );
  assert.match(authorityMigration, /\bCOMMIT;\s*$/);
});

test("community authority catalog acceptance verifies least privilege", () => {
  assert.match(authorityAcceptance, /\bBEGIN;/);
  assert.match(authorityAcceptance, /has_table_privilege/);
  assert.match(authorityAcceptance, /function_record\.prosecdef/);
  assert.match(authorityAcceptance, /function_record\.provolatile <> 'v'/);
  assert.match(authorityAcceptance, /pg_catalog\.aclexplode/);
  assert.match(authorityAcceptance, /has_function_privilege/);
  assert.match(authorityAcceptance, /write_policy_count <> 2/);
  assert.match(authorityAcceptance, /runtime_role_oid <> ALL\(policy\.polroles\)/);
  assert.match(authorityAcceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(authorityAcceptance, /\bCOMMIT\b/i);
});

test("community write acceptance is staging-only, actor-bound and rollback-only", () => {
  assert.match(
    writeAcceptance,
    /accqui-platform-runtime-stg@accqui-rewards-production\.iam/,
  );
  assert.doesNotMatch(
    writeAcceptance,
    /accqui-platform-runtime-prod@accqui-rewards-production\.iam/,
  );
  assert.match(writeAcceptance, /:'community_acceptance_actor_id'::uuid/);
  assert.match(writeAcceptance, /app_identity\.current_user_id\(\)/);
  assert.match(writeAcceptance, /acceptance_post_id uuid/);
  assert.match(writeAcceptance, /post\.id = acceptance_post_id/);
  assert.doesNotMatch(writeAcceptance, /WHERE post\.id = post_id/);
  assert.match(
    writeAcceptance,
    /accqui_runtime\.create_community_discussion/,
  );
  assert.match(writeAcceptance, /accqui_runtime\.add_community_comment/);
  assert.match(writeAcceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(writeAcceptance, /\bCOMMIT\b/i);
});

test("community admin authority exposes the exact provider-neutral contract", () => {
  const signatures = [
    /FUNCTION accqui_runtime\.community_admin_context\(\)[\s\S]*?RETURNS TABLE\(email text, role text\)/,
    /FUNCTION accqui_runtime\.create_community_announcement\([\s\S]*?announcement_title text,[\s\S]*?announcement_body text,[\s\S]*?announcement_pinned boolean[\s\S]*?\)[\s\S]*?RETURNS uuid/,
    /FUNCTION accqui_runtime\.create_community_event\([\s\S]*?event_title text,[\s\S]*?event_description text,[\s\S]*?event_starts_at timestamptz,[\s\S]*?event_location text,[\s\S]*?event_url text[\s\S]*?\)[\s\S]*?RETURNS uuid/,
    /FUNCTION accqui_runtime\.delete_community_post\([\s\S]*?target_post_id uuid[\s\S]*?\)[\s\S]*?RETURNS boolean/,
    /FUNCTION accqui_runtime\.delete_community_event\([\s\S]*?target_event_id uuid[\s\S]*?\)[\s\S]*?RETURNS boolean/,
    /FUNCTION accqui_runtime\.set_community_post_pinned\([\s\S]*?target_post_id uuid,[\s\S]*?target_pinned boolean[\s\S]*?\)[\s\S]*?RETURNS boolean/,
  ];

  for (const signature of signatures) {
    assert.match(adminAuthority, signature);
  }
  assert.doesNotMatch(
    adminAuthority,
    /(?:actor|admin)_(?:id|email|role)\s+(?:uuid|text)\s*[,)]/i,
  );
});

test("community admin functions are actor-bound definer boundaries", () => {
  assert.match(adminAuthority, /current_database\(\) <> 'accqui_platform'/);
  assert.match(adminAuthority, /session_user <> current_user/);
  assert.equal(
    (adminAuthority.match(/SECURITY DEFINER/g) ?? []).length,
    6,
  );
  assert.equal(
    (adminAuthority.match(/SET search_path = ''/g) ?? []).length,
    6,
  );
  assert.match(
    adminAuthority,
    /actor_id uuid := app_identity\.current_user_id\(\)/g,
  );
  assert.match(
    adminAuthority,
    /profile\.role::text IN \('admin', 'super_admin'\)/,
  );
  assert.doesNotMatch(adminAuthority, /auth\.uid\(\)|auth\.jwt\(\)/);
  assert.match(adminAuthority, /REVOKE ALL ON FUNCTION[\s\S]*?FROM PUBLIC/);
  assert.match(adminAuthority, /GRANT EXECUTE ON FUNCTION[\s\S]*?TO %I/);
});

test("community admin inputs and non-leaking mutations are constrained", () => {
  assert.match(adminAuthority, /char_length\(clean_title\) NOT BETWEEN 1 AND 200/g);
  assert.match(adminAuthority, /char_length\(clean_body\) NOT BETWEEN 1 AND 10000/);
  assert.match(adminAuthority, /char_length\(clean_description\) > 10000/);
  assert.match(adminAuthority, /NOT pg_catalog\.isfinite\(event_starts_at\)/);
  assert.match(adminAuthority, /TIMESTAMPTZ '2000-01-01 00:00:00\+00'/);
  assert.match(adminAuthority, /TIMESTAMPTZ '2200-01-01 00:00:00\+00'/);
  assert.match(adminAuthority, /char_length\(clean_location\) > 300/);
  assert.match(adminAuthority, /char_length\(clean_url\) > 2048/);
  assert.match(adminAuthority, /clean_url !~\* '\^https\?:\/\//);
  assert.match(adminAuthority, /00000000-0000-0000-0000-000000000000/g);
  assert.match(
    adminAuthority,
    /post\.kind = 'announcement'::public\.community_post_kind/,
  );
  assert.ok((adminAuthority.match(/RETURN false;/g) ?? []).length >= 3);
});

test("community admin writes audit atomically with server-derived identity", () => {
  for (const action of [
    "community.announcement.create",
    "community.event.create",
    "community.post.delete",
    "community.event.delete",
    "community.post.pin",
    "community.post.unpin",
  ]) {
    assert.match(adminAuthority, new RegExp(action.replaceAll(".", "\\.")));
  }
  assert.match(adminAuthority, /INSERT INTO public\.audit_logs/g);
  assert.match(adminAuthority, /actor_email,[\s\S]*?'actor_role', actor_role/g);
  assert.match(
    adminAuthority,
    /REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER[\s\S]*?public\.audit_logs FROM %I/,
  );
  assert.doesNotMatch(adminAuthority, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/i);
  assert.match(
    adminAuthority,
    /CREATE POLICY %I ON public\.community_posts FOR SELECT TO %I/,
  );
  assert.match(
    adminAuthority,
    /CREATE POLICY %I ON public\.community_events FOR SELECT TO %I/,
  );
  assert.match(
    adminAuthority,
    /CREATE POLICY %I ON public\.audit_logs FOR SELECT TO %I/,
  );
  assert.match(adminAuthority, /\bCOMMIT;\s*$/);
});

test("community admin acceptance is staging-only and exact-rollback", () => {
  assert.match(
    adminAcceptance,
    /accqui-platform-migrate-stg@accqui-rewards-production\.iam/,
  );
  assert.match(
    adminAcceptance,
    /accqui-platform-runtime-stg@accqui-rewards-production\.iam/,
  );
  assert.doesNotMatch(
    adminAcceptance,
    /accqui-platform-(?:migrate|runtime)-prod@/,
  );
  assert.match(
    adminAcceptance,
    /BEGIN(?: ISOLATION LEVEL REPEATABLE READ)?;/,
  );
  assert.match(adminAcceptance, /community_admin_acceptance_actor_id/);
  assert.match(adminAcceptance, /community_non_admin_acceptance_actor_id/);
  assert.match(adminAcceptance, /community_admin_context\(\)/);
  assert.match(adminAcceptance, /create_community_announcement/);
  assert.match(adminAcceptance, /create_community_event/);
  assert.match(adminAcceptance, /delete_community_post/);
  assert.match(adminAcceptance, /delete_community_event/);
  assert.match(adminAcceptance, /set_community_post_pinned/);
  assert.match(adminAcceptance, /community admin audit acceptance failed/);
  assert.match(adminAcceptance, /community admin rollback state delta is not exact/);
  assert.match(adminAcceptance, /function_record\.provolatile <> 's'/);
  assert.match(adminAcceptance, /function_record\.provolatile <> 'v'/);
  assert.match(adminAcceptance, /non-admin .* unexpectedly succeeded/g);
  assert.match(
    adminAcceptance,
    /has_table_privilege[\s\S]*?INSERT,UPDATE,DELETE/,
  );
  assert.match(adminAcceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(adminAcceptance, /\bCOMMIT\b/i);
});

test("community admin runtime acceptance is exact staging runtime and rollback-only", () => {
  assert.match(
    adminRuntimeAcceptance,
    /session_user <> runtime_role[\s\S]*?current_user <> runtime_role/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /accqui-platform-runtime-stg@accqui-rewards-production\.iam/,
  );
  assert.doesNotMatch(
    adminRuntimeAcceptance,
    /accqui-platform-(?:migrate|runtime)-prod@/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /BEGIN ISOLATION LEVEL REPEATABLE READ;/,
  );
  assert.match(adminRuntimeAcceptance, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(adminRuntimeAcceptance, /\bCOMMIT\b/i);
  assert.doesNotMatch(adminRuntimeAcceptance, /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION/i);
});

test("community admin runtime acceptance uses both actor inputs without emitting them", () => {
  assert.match(
    adminRuntimeAcceptance,
    /:'community_admin_acceptance_actor_id'::uuid/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /:'community_non_admin_acceptance_actor_id'::uuid/,
  );
  assert.doesNotMatch(adminRuntimeAcceptance, /\\gset/u);
  assert.ok(
    (adminRuntimeAcceptance.match(/IS NOT NULL AS configured;/g) ?? []).length >= 9,
  );
  assert.doesNotMatch(
    adminRuntimeAcceptance,
    /SELECT\s+\*\s+FROM\s+accqui_runtime\.community_admin_context/i,
  );
});

test("community admin runtime acceptance exercises the full authority contract", () => {
  for (const callable of [
    "community_admin_context",
    "create_community_announcement",
    "create_community_event",
    "create_community_discussion",
    "set_community_post_pinned",
    "delete_community_post",
    "delete_community_event",
  ]) {
    assert.match(
      adminRuntimeAcceptance,
      new RegExp(`accqui_runtime\\.${callable}\\(`),
    );
  }
  assert.match(
    adminRuntimeAcceptance,
    /set_community_post_pinned\(discussion_id, true\)/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /set_community_post_pinned\(missing_id, true\)/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /delete_community_post\(missing_id\)/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /delete_community_event\(missing_id\)/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /community runtime fixture counts did not return to baseline/,
  );
  assert.match(
    adminRuntimeAcceptance,
    /community runtime final counts differ from baseline/,
  );
});

test("community admin runtime acceptance proves non-admin and direct-write refusal", () => {
  assert.match(adminRuntimeAcceptance, /context_count <> 0/);
  assert.match(
    adminRuntimeAcceptance,
    /EXCEPTION WHEN insufficient_privilege THEN/g,
  );
  assert.equal(
    (adminRuntimeAcceptance.match(/non-admin .* unexpectedly succeeded/g) ?? [])
      .length,
    5,
  );
  assert.match(
    adminRuntimeAcceptance,
    /has_table_privilege[\s\S]*?'INSERT,UPDATE,DELETE'/,
  );
  assert.equal(
    (
      adminRuntimeAcceptance.match(
        /'(?:insert|update|delete) (?:community_posts|community_comments|community_events|audit_logs)'(?:::text)?/g,
      ) ?? []
    ).length,
    12,
  );
  for (const relation of [
    "community_posts",
    "community_comments",
    "community_events",
    "audit_logs",
  ]) {
    assert.match(
      adminRuntimeAcceptance,
      new RegExp(`(?:INSERT INTO|UPDATE|DELETE FROM) public\\.${relation}`),
    );
  }
  assert.match(
    adminRuntimeAcceptance,
    /runtime direct community write unexpectedly succeeded/,
  );
});

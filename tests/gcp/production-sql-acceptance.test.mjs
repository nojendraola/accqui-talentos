import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const acceptancePath = resolve(
  root,
  "infra/gcp/sql/production/002_platform_authorisation_acceptance.sql",
);
const acceptance = await readFile(acceptancePath, "utf8");
const executableSql = acceptance
  .replace(/^\s*--.*$/gm, "")
  .replace(/\/\*[\s\S]*?\*\//g, "");

test("production acceptance is exact-target and rollback-only", () => {
  assert.match(acceptance, /current_database\(\) <> 'accqui_platform'/);
  assert.match(acceptance, /IF session_user <> migration_role/);
  assert.match(acceptance, /OR current_user <> migration_role/);
  assert.match(
    acceptance,
    /accqui-platform-migrate-prod@accqui-rewards-production\.iam/,
  );
  assert.match(
    acceptance,
    /accqui-platform-runtime-prod@accqui-rewards-production\.iam/,
  );
  assert.doesNotMatch(acceptance, /runtime-stg|migrate-stg|rehearsal/i);
  assert.match(executableSql, /\bBEGIN;/);
  assert.match(executableSql, /\bROLLBACK;\s*$/);
  assert.doesNotMatch(executableSql, /\bCOMMIT\b/i);
  assert.doesNotMatch(
    executableSql,
    /^\s*(?:CREATE|ALTER|DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE|TRUNCATE)\b/im,
  );
});

test("acceptance rejects privilege, inheritance, and ownership drift", () => {
  for (const attribute of [
    "rolsuper",
    "rolbypassrls",
    "rolcreatedb",
    "rolcreaterole",
    "rolreplication",
  ]) {
    assert.match(acceptance, new RegExp(`role_record\\.${attribute}`));
  }
  assert.match(
    acceptance,
    /pg_has_role\(runtime_role, migration_role, 'MEMBER'\)/,
  );
  assert.match(acceptance, /production runtime inherits a privileged role/);
  assert.match(acceptance, /runtime owns protected database objects/);
  assert.match(acceptance, /has_database_privilege\([\s\S]*?'CREATE'/);
  for (const schema of ["public", "app_identity", "accqui_runtime"]) {
    assert.match(acceptance, new RegExp(`'${schema}'`));
  }
});

test("acceptance proves helper-only identity access", () => {
  assert.match(acceptance, /helper_record\.prosecdef/);
  assert.match(acceptance, /helper_record\.pronargs <> 0/);
  assert.match(acceptance, /helper_record\.prorettype <> 'pg_catalog\.uuid'/);
  assert.match(acceptance, /helper_record\.provolatile <> 's'/);
  assert.match(acceptance, /search_path=/);
  assert.match(
    acceptance,
    /has_function_privilege\([\s\S]*?helper_oid,[\s\S]*?'EXECUTE'/,
  );
  assert.match(
    acceptance,
    /routine\.oid <> helper_oid[\s\S]*?has_function_privilege/,
  );
  assert.match(acceptance, /pg_catalog\.aclexplode/);
  assert.match(acceptance, /privilege\.grantee = 0/);
  assert.match(acceptance, /identity helper ACL is not execute-only/);
  assert.match(
    acceptance,
    /has_table_privilege\([\s\S]*?'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'/,
  );
  assert.match(
    acceptance,
    /has_sequence_privilege\([\s\S]*?'USAGE,SELECT,UPDATE'/,
  );
  assert.match(
    acceptance,
    /CASE\s+WHEN sequence\.relkind = 'S' THEN pg_catalog\.has_sequence_privilege/,
  );
});

test("acceptance verifies forced RLS through catalog dependencies", () => {
  assert.match(acceptance, /FROM pg_catalog\.pg_policy AS policy/);
  assert.match(acceptance, /INNER JOIN pg_catalog\.pg_depend AS dependency/);
  assert.match(acceptance, /helper_namespace\.nspname = 'app_identity'/);
  assert.match(acceptance, /helper\.proname = 'current_user_id'/);
  assert.match(
    acceptance,
    /NOT relation\.relrowsecurity OR NOT relation\.relforcerowsecurity/,
  );
  assert.doesNotMatch(acceptance, /pg_get_expr\(/);
});

test("acceptance exercises missing, valid, nil, and malformed identities", () => {
  assert.match(acceptance, /\$missing_context\$/);
  assert.match(acceptance, /\$valid_context\$/);
  assert.match(acceptance, /\$nil_context\$/);
  assert.match(acceptance, /\$invalid_context\$/);
  assert.match(acceptance, /11111111-1111-4111-8111-111111111111/);
  assert.match(acceptance, /00000000-0000-0000-0000-000000000000/);
  assert.match(acceptance, /not-a-uuid/);
  assert.match(acceptance, /invalid_authorization_specification/g);
  assert.doesNotMatch(acceptance, /\bgcloud\b|service-account\.json|PRIVATE KEY/i);
});

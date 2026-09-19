import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const migrationPath = resolve(
  root,
  "infra/gcp/sql/production/001_platform_authorisation_context.sql",
);
const migration = await readFile(migrationPath, "utf8");

const migrationRole =
  "accqui-platform-migrate-prod@accqui-rewards-production.iam";
const runtimeRole =
  "accqui-platform-runtime-prod@accqui-rewards-production.iam";

test("production runtime migration is pinned to the isolated database and IAM users", () => {
  assert.match(migration, /current_database\(\) <> 'accqui_platform'/);
  assert.match(migration, /IF session_user <> migration_role/);
  assert.match(migration, /OR current_user <> migration_role/);
  assert.match(migration, new RegExp(migrationRole.replaceAll(".", "\\.")));
  assert.match(migration, new RegExp(runtimeRole.replaceAll(".", "\\.")));
  assert.doesNotMatch(migration, /runtime-stg|migrate-stg|rehearsal/i);
});

test("production IAM database roles are non-privileged and separated", () => {
  for (const attribute of [
    "rolsuper",
    "rolbypassrls",
    "rolcreatedb",
    "rolcreaterole",
    "rolreplication",
  ]) {
    assert.match(migration, new RegExp(`role_record\\.${attribute}`));
  }
  assert.match(
    migration,
    /pg_has_role\(runtime_role, migration_role, 'MEMBER'\)/,
  );
  assert.match(migration, /production runtime inherits a privileged role/);
  assert.match(migration, /runtime owns protected database objects/);
  assert.match(migration, /REVOKE CREATE ON DATABASE accqui_platform FROM/);
  assert.match(
    migration,
    /REVOKE CREATE ON SCHEMA public, accqui_runtime, app_identity FROM/,
  );
});

test("runtime receives execute-only identity access with restrictive defaults", () => {
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = ''/);
  assert.doesNotMatch(migration, /SECURITY DEFINER/);

  for (const objectClass of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
    assert.match(
      migration,
      new RegExp(
        `REVOKE ALL ON ALL ${objectClass} IN SCHEMA app_identity FROM\\s+PUBLIC`,
      ),
    );
    assert.match(
      migration,
      new RegExp(
        `REVOKE ALL ON ALL ${objectClass} IN SCHEMA app_identity FROM\\s+"${runtimeRole.replaceAll(".", "\\.")}"`,
      ),
    );
  }

  assert.match(
    migration,
    /GRANT USAGE ON SCHEMA app_identity TO\s+"accqui-platform-runtime-prod@accqui-rewards-production\.iam"/,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION app_identity\.current_user_id\(\) TO\s+"accqui-platform-runtime-prod@accqui-rewards-production\.iam"/,
  );
  assert.doesNotMatch(
    migration,
    /GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)\b[\s\S]*?TO\s+"accqui-platform-runtime-prod@accqui-rewards-production\.iam"/i,
  );

  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE/);
  assert.match(migration, /REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC/);
  assert.match(
    migration,
    /REVOKE EXECUTE ON FUNCTIONS FROM\s+"accqui-platform-runtime-prod@accqui-rewards-production\.iam"/,
  );
  assert.doesNotMatch(
    migration,
    /pg_has_role\(runtime_role,[\s\S]{0,80}, 'USAGE'\)/,
  );
});

test("all policies depending on the identity helper are enabled and forced", () => {
  assert.match(migration, /FROM pg_catalog\.pg_policy AS policy/);
  assert.match(migration, /INNER JOIN pg_catalog\.pg_depend AS dependency/);
  assert.match(migration, /dependency\.refclassid = 'pg_catalog\.pg_proc'/);
  assert.match(migration, /helper_namespace\.nspname = 'app_identity'/);
  assert.match(migration, /helper\.proname = 'current_user_id'/);
  assert.match(migration, /ALTER TABLE %I\.%I ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /ALTER TABLE %I\.%I FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(migration, /pg_get_expr\(/);
});

test("migration is transactional and registered under a production key", () => {
  assert.match(migration, /\\set ON_ERROR_STOP on/);
  assert.match(migration, /\bBEGIN;/);
  assert.match(migration, /VALUES \('production\/001_platform_authorisation_context'\)/);
  assert.match(migration, /\bCOMMIT;\s*$/);
  assert.doesNotMatch(migration, /\bgcloud\b|service-account\.json|PRIVATE KEY/i);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const path = new URL(
  "../../infra/gcp/sql/staging/000_platform_schema_ownership.sql",
  import.meta.url,
);
const sql = await readFile(path, "utf8");
const defaultsSql = await readFile(
  new URL(
    "../../infra/gcp/sql/staging/001_migration_default_privileges.sql",
    import.meta.url,
  ),
  "utf8",
);

test("ownership bootstrap is exact-target and excludes broad reassignment", () => {
  assert.match(sql, /current_database\(\) <> 'accqui_platform'/u);
  assert.match(sql, /session_user <> 'postgres'/u);
  assert.doesNotMatch(sql, /REASSIGN\s+OWNED/iu);
  assert.doesNotMatch(sql, /ALTER DATABASE accqui_platform OWNER/iu);
  assert.doesNotMatch(sql, /nspname\s+IN\s*\([^)]*'(?:pg_catalog|information_schema)'/isu);
  assert.match(sql, /staging restored schema set is incomplete/u);
  assert.match(sql, /staging restored object has an unexpected owner/u);
});

test("schema owner is non-login and belongs only to migration", () => {
  assert.match(sql, /CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE/iu);
  assert.match(
    sql,
    /GRANT "accqui-platform-schema-owner-stg" TO\s+"accqui-platform-migrate-stg@accqui-rewards-production\.iam"\s+WITH INHERIT TRUE, SET FALSE, ADMIN FALSE/u,
  );
  assert.match(
    sql,
    /REVOKE "accqui-platform-schema-owner-stg" FROM\s+"accqui-platform-runtime-stg@accqui-rewards-production\.iam"/u,
  );
});

test("runtime loses implicit authority and acceptance checks inheritance", () => {
  assert.match(sql, /REVOKE ALL ON DATABASE accqui_platform FROM PUBLIC/u);
  assert.match(sql, /REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM PUBLIC, %I/u);
  assert.match(sql, /REVOKE ALL ON ALL ROUTINES IN SCHEMA %I FROM PUBLIC, %I/u);
  assert.match(sql, /GRANT "accqui-platform-schema-owner-stg" TO postgres\s+WITH INHERIT FALSE, SET TRUE/u);
  assert.match(sql, /REVOKE "accqui-platform-schema-owner-stg" FROM postgres/u);
  assert.match(sql, /member_role\.rolname IN \('postgres', 'cloudsqladmin'\)/u);
  assert.match(sql, /pg_has_role\(migration_role, schema_owner, 'USAGE'\)/u);
  assert.match(sql, /pg_has_role\(runtime_role, schema_owner, 'MEMBER'\)/u);
  assert.match(sql, /has_database_privilege\(runtime_role, 'accqui_platform', 'CREATE'\)/u);
});

test("migration defaults revoke global PUBLIC routine and type authority", () => {
  assert.match(
    defaultsSql,
    /ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON ROUTINES FROM PUBLIC/u,
  );
  assert.match(
    defaultsSql,
    /ALTER DEFAULT PRIVILEGES REVOKE USAGE ON TYPES FROM PUBLIC/u,
  );
  assert.match(defaultsSql, /defaults\.defaclnamespace = 0/u);
  assert.match(defaultsSql, /privilege\.grantee = 0/u);
});

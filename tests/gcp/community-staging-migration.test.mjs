import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CommunityStagingMigrationError,
  assertBoundary,
  prepareAtomicInstallSql,
  prepareAtomicMigrationSql,
  prepareSql,
} from "../../scripts/gcp/community-staging-migration.mjs";

const actorId = randomUUID();
const base = Object.freeze({
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
  ACCQUI_PLATFORM_SQL_INSTANCE:
    "accqui-rewards-production:europe-west2:accqui-platform-staging",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_USER:
    "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  ACCQUI_COMMUNITY_STAGING_MIGRATION_APPROVED:
    "I_APPROVE_COMMUNITY_STAGING_004_006",
  ACCQUI_COMMUNITY_STAGING_ACTOR_ID: actorId,
  ACCQUI_COMMUNITY_STAGING_PHASE: "install-and-create-fixture",
});

test("accepts only the exact staging migration boundary", () => {
  const boundary = assertBoundary(base);
  assert.equal(boundary.database, "accqui_platform");
  assert.equal(boundary.phase, "install-and-create-fixture");
});

test("keeps prerequisite inspection on the migration identity", () => {
  const inspection = assertBoundary({
    ...base,
    ACCQUI_COMMUNITY_STAGING_PHASE: "inspect-prerequisites",
  });
  assert.equal(
    inspection.sqlUser,
    "accqui-platform-migrate-stg@accqui-rewards-production.iam",
  );
});

test("allows only the isolated write-policy repair phase", () => {
  const repair = assertBoundary({
    ...base,
    ACCQUI_COMMUNITY_STAGING_PHASE: "repair-community-write-policies",
  });
  assert.equal(repair.phase, "repair-community-write-policies");
});

test("requires the runtime IAM database user for runtime acceptance", () => {
  const runtime = assertBoundary({
    ...base,
    ACCQUI_COMMUNITY_STAGING_PHASE: "accept-runtime",
    ACCQUI_PLATFORM_SQL_USER:
      "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  });
  assert.equal(
    runtime.sqlUser,
    "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  );
  assert.throws(
    () => assertBoundary({
      ...base,
      ACCQUI_COMMUNITY_STAGING_PHASE: "accept-runtime",
    }),
    (error) =>
      error instanceof CommunityStagingMigrationError &&
      error.code === "BOUNDARY_SQL_USER_MISMATCH",
  );
});

test("refuses production and unapproved targets", () => {
  for (const mutation of [
    { ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform_production" },
    { ACCQUI_COMMUNITY_STAGING_MIGRATION_APPROVED: "true" },
    { ACCQUI_COMMUNITY_STAGING_ACTOR_ID: "11111111-1111-1111-1111-111111111111" },
  ]) {
    assert.throws(() => assertBoundary({ ...base, ...mutation }));
  }
});

test("strips psql directives and substitutes only validated UUID variables", () => {
  const prepared = prepareSql(
    "\\set ON_ERROR_STOP on\nSELECT :'actor'::uuid;\n",
    { actor: actorId },
  );
  assert.doesNotMatch(prepared, /\\set/u);
  assert.match(prepared, new RegExp(actorId, "u"));
  assert.throws(
    () => prepareSql("SELECT :'actor';", { actor: "not-a-uuid" }),
    (error) =>
      error instanceof CommunityStagingMigrationError &&
      error.code === "SQL_VARIABLE_INVALID",
  );
});

test("keeps installation and catalog acceptance in one atomic transaction", () => {
  const combined = prepareAtomicInstallSql(
    "\\set ON_ERROR_STOP on\nBEGIN;\nSELECT 'install';\nCOMMIT;\n",
    "\\set ON_ERROR_STOP on\nBEGIN;\nSELECT 'accept';\nROLLBACK;\n",
  );
  assert.equal((combined.match(/^BEGIN;$/gmu) ?? []).length, 1);
  assert.equal((combined.match(/^COMMIT;$/gmu) ?? []).length, 1);
  assert.equal((combined.match(/^ROLLBACK;$/gmu) ?? []).length, 0);
  assert.ok(combined.indexOf("SELECT 'install'") < combined.indexOf("SELECT 'accept'"));
  assert.ok(combined.indexOf("SELECT 'accept'") < combined.lastIndexOf("COMMIT;"));
});

test("does not require database CREATE for restored platform schemas", () => {
  for (const [path, schema] of [
    ["001_platform_waitlist_runtime.sql", "accqui_runtime"],
    ["007_platform_authorisation_context.sql", "app_identity"],
  ]) {
    const sql = readFileSync(
      new URL(`../../infra/gcp/sql/${path}`, import.meta.url),
      "utf8",
    );
    assert.match(
      sql,
      new RegExp(
        `IF pg_catalog\\.to_regnamespace\\('${schema}'\\) IS NULL THEN`,
        "u",
      ),
    );
    assert.doesNotMatch(
      sql,
      new RegExp(`CREATE SCHEMA IF NOT EXISTS ${schema}`, "u"),
    );
  }
});

test("resolves IAM database roles by exact catalog OID", () => {
  for (const path of [
    "community/002_community_shadow_acceptance.sql",
    "community/005_community_authority_acceptance.sql",
  ]) {
    const sql = readFileSync(
      new URL(`../../infra/gcp/sql/${path}`, import.meta.url),
      "utf8",
    );
    assert.match(sql, /WHERE roles\.rolname = runtime_role/u);
    assert.doesNotMatch(sql, /runtime_role::regrole/u);
  }
});

test("packages runtime acceptance from the community SQL directory", () => {
  const runner = readFileSync(
    new URL(
      "../../scripts/gcp/community-staging-migration.mjs",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    runner,
    /readSql\("community\/003_community_runtime_acceptance\.sql"\)/u,
  );
  assert.match(
    runner,
    /readSql\("community\/006_community_write_acceptance\.sql"/u,
  );
  assert.match(runner, /RUNTIME_STEP_\$\{step\}_\$\{databaseCode\}/u);
});

test("rolls acceptance-only mutations back to savepoints inside the bundle", () => {
  const combined = prepareAtomicMigrationSql([
    { sql: "BEGIN;\nSELECT 'install';\nCOMMIT;", terminal: "COMMIT;" },
    { sql: "BEGIN;\nSELECT 'fixture';\nROLLBACK;", terminal: "ROLLBACK;" },
    { sql: "BEGIN;\nSELECT 'next';\nCOMMIT;", terminal: "COMMIT;" },
  ]);
  assert.equal((combined.match(/^BEGIN;$/gmu) ?? []).length, 1);
  assert.equal((combined.match(/^COMMIT;$/gmu) ?? []).length, 1);
  assert.match(combined, /SAVEPOINT accqui_acceptance_1;/u);
  assert.match(combined, /ROLLBACK TO SAVEPOINT accqui_acceptance_1;/u);
  assert.match(combined, /RELEASE SAVEPOINT accqui_acceptance_1;/u);
  assert.ok(combined.indexOf("SELECT 'fixture'") < combined.indexOf("SELECT 'next'"));
});

#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AuthTypes, Connector, IpAddressTypes } from "@google-cloud/cloud-sql-connector";
import pg from "pg";

const TARGETS = Object.freeze({
  staging: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    database: "accqui_platform",
    user: "accqui-platform-migrate-stg@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_STAGING_MIGRATION_APPROVED",
    approval: "I_APPROVE_MESSAGING_STAGING_001",
    applyAclRepair: true,
  }),
  production: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-production",
    database: "accqui_platform",
    user: "accqui-platform-migrate-prod@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_PRODUCTION_MIGRATION_APPROVED",
    approval: "I_APPROVE_MESSAGING_PRODUCTION_001",
    applyAclRepair: false,
  }),
});
const directory = dirname(fileURLToPath(import.meta.url));

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`MISSING_${name}`);
  return value;
}

function boundary() {
  const target = process.env.ACCQUI_MESSAGING_TARGET_ENVIRONMENT?.trim() || "staging";
  const expected = TARGETS[target];
  if (!expected) throw new Error("BOUNDARY_TARGET_ENVIRONMENT_MISMATCH");
  const actual = {
    project: required("GOOGLE_CLOUD_PROJECT"),
    instance: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
    database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
    user: required("ACCQUI_PLATFORM_SQL_USER").replace(/\.gserviceaccount\.com$/u, ""),
    approval: required(expected.approvalEnv),
  };
  for (const key of ["project", "instance", "database", "user", "approval"]) {
    if (actual[key] !== expected[key]) throw new Error(`BOUNDARY_${key.toUpperCase()}_MISMATCH`);
  }
  return { ...actual, target, applyAclRepair: expected.applyAclRepair };
}

function body(sql, terminal) {
  const lines = sql.split("\n").filter((line) => !line.trimStart().startsWith("\\"));
  const begin = lines.findIndex((line) => line.trim() === "BEGIN;");
  const end = lines.findIndex((line) => line.trim() === terminal);
  if (begin < 0 || end < 0) throw new Error("SQL_TRANSACTION_SHAPE_INVALID");
  return lines.filter((_, index) => index !== begin && index !== end).join("\n");
}

async function main() {
  const expected = boundary();
  const connector = new Connector();
  let pool;
  try {
    const options = await connector.getOptions({
      instanceConnectionName: expected.instance,
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    pool = new pg.Pool({
      ...options,
      user: expected.user,
      database: expected.database,
      max: 1,
      connectionTimeoutMillis: 15_000,
      statement_timeout: 30_000,
      lock_timeout: 2_000,
      application_name: `accqui-messaging-${expected.target}-migration`,
    });
    const client = await pool.connect();
    try {
      const identity = await client.query(
        "SELECT current_database() AS database, session_user AS session_user",
      );
      if (identity.rows[0]?.database !== expected.database || identity.rows[0]?.session_user !== expected.user) {
        throw new Error("DATABASE_IDENTITY_MISMATCH");
      }
      const runtimeSql = await readFile(join(directory, "sql/messaging/001_messaging_runtime.sql"), "utf8");
      const acceptanceSql = await readFile(join(directory, "sql/messaging/002_messaging_acceptance.sql"), "utf8");
      const aclRepairSql = await readFile(join(directory, "sql/messaging/003_staging_runtime_acl_repair.sql"), "utf8");
      const foundation = await client.query(`
        SELECT
          pg_catalog.to_regnamespace('accqui_runtime') IS NOT NULL AS schema_exists,
          pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL AS registry_exists
      `);
      const schemaExists = foundation.rows[0]?.schema_exists === true;
      const registryExists = foundation.rows[0]?.registry_exists === true;
      if (schemaExists !== registryExists) throw new Error("FOUNDATION_PARTIAL_STATE");
      const foundationRequired = expected.target === "production" && !schemaExists;
      if (expected.target === "staging" && !schemaExists) throw new Error("FOUNDATION_MISSING");
      const foundationSql = foundationRequired
        ? await readFile(join(directory, "sql/production/001_platform_authorisation_context.sql"), "utf8")
        : null;
      const foundationAcceptanceSql = foundationRequired
        ? await readFile(join(directory, "sql/production/002_platform_authorisation_acceptance.sql"), "utf8")
        : null;
      await client.query("BEGIN");
      try {
        if (foundationSql && foundationAcceptanceSql) {
          await client.query(body(foundationSql, "COMMIT;"));
          await client.query("SAVEPOINT production_foundation_acceptance");
          await client.query(body(foundationAcceptanceSql, "ROLLBACK;"));
          await client.query("ROLLBACK TO SAVEPOINT production_foundation_acceptance");
          await client.query("RELEASE SAVEPOINT production_foundation_acceptance");
        }
        await client.query(body(runtimeSql, "COMMIT;"));
        if (expected.applyAclRepair) {
          await client.query(body(aclRepairSql, "COMMIT;"));
        }
        await client.query("SAVEPOINT messaging_acceptance");
        await client.query(body(acceptanceSql, "ROLLBACK;"));
        await client.query("ROLLBACK TO SAVEPOINT messaging_acceptance");
        await client.query("RELEASE SAVEPOINT messaging_acceptance");
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
      const evidence = await client.query(`
        SELECT
          (SELECT count(*)::integer FROM public.email_outbox) AS outbox_rows,
          (SELECT count(*)::integer FROM public.email_sends) AS send_rows,
          (SELECT count(*)::integer FROM public.email_suppressions) AS suppression_rows,
          (SELECT count(*)::integer FROM public.email_template_overrides) AS override_rows,
          (SELECT count(*)::integer FROM public.notifications) AS notification_rows,
          EXISTS (
            SELECT 1 FROM accqui_runtime.schema_migrations
            WHERE migration_key = 'messaging/001_messaging_runtime'
          ) AS migration_recorded
      `);
      console.log(JSON.stringify({
        status: "accepted",
        foundationApplied: foundationRequired,
        ...evidence.rows[0],
      }));
    } finally {
      client.release();
    }
  } finally {
    if (pool) await pool.end().catch(() => undefined);
    connector.close();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "failed", code: error instanceof Error ? error.message : "UNKNOWN" }));
  process.exitCode = 1;
});

#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { AuthTypes, Connector, IpAddressTypes } from "@google-cloud/cloud-sql-connector";
import pg from "pg";

const TARGETS = Object.freeze({
  staging: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    database: "accqui_platform",
    user: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_STAGING_RUNTIME_APPROVED",
    approval: "I_APPROVE_MESSAGING_STAGING_RUNTIME_001",
  }),
  production: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-production",
    database: "accqui_platform",
    user: "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_PRODUCTION_RUNTIME_APPROVED",
    approval: "I_APPROVE_MESSAGING_PRODUCTION_RUNTIME_001",
  }),
});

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
  return { ...actual, target };
}

async function main() {
  const config = boundary();
  const connector = new Connector();
  let pool;
  try {
    const options = await connector.getOptions({
      instanceConnectionName: config.instance,
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    pool = new pg.Pool({
      ...options,
      user: config.user,
      database: config.database,
      max: 1,
      connectionTimeoutMillis: 15_000,
      statement_timeout: 30_000,
      lock_timeout: 2_000,
      application_name: `accqui-messaging-${config.target}-runtime-acceptance`,
    });
    const client = await pool.connect();
    try {
      const identity = await client.query(
        "SELECT current_database() AS database, session_user AS session_user",
      );
      if (identity.rows[0]?.database !== config.database || identity.rows[0]?.session_user !== config.user) {
        throw new Error("DATABASE_IDENTITY_MISMATCH");
      }

      let directTableDenied = false;
      try {
        await client.query("SELECT id FROM public.email_outbox LIMIT 1");
      } catch (error) {
        directTableDenied = error && typeof error === "object" && error.code === "42501";
      }
      if (!directTableDenied) throw new Error("DIRECT_TABLE_ACCESS_NOT_DENIED");

      await client.query("BEGIN");
      try {
        const batchId = randomUUID();
        const enqueued = await client.query(
          "SELECT accqui_runtime.messaging_enqueue_batch($1::uuid,$2::text,$3::jsonb,NULL,$4::timestamptz)::integer AS count",
          [
            batchId,
            "waitlist-welcome",
            JSON.stringify([{ to_email: "runtime-acceptance@example.invalid", vars: {} }]),
            "2100-01-01T00:00:00.000Z",
          ],
        );
        if (enqueued.rows[0]?.count !== 1) throw new Error("RUNTIME_ENQUEUE_MISMATCH");
        const cancelled = await client.query(
          "SELECT accqui_runtime.messaging_cancel_batch($1::uuid)::integer AS count",
          [batchId],
        );
        if (cancelled.rows[0]?.count !== 1) throw new Error("RUNTIME_CANCEL_MISMATCH");

        const suppressed = await client.query(
          "SELECT accqui_runtime.messaging_is_suppressed($1::text) AS value",
          ["runtime-acceptance@example.invalid"],
        );
        if (suppressed.rows[0]?.value !== false) throw new Error("RUNTIME_SUPPRESSION_MISMATCH");

        const snapshot = await client.query(
          "SELECT * FROM accqui_runtime.messaging_notification_snapshot($1::uuid,$2::integer)",
          [randomUUID(), 10],
        );
        if (snapshot.rows[0]?.unread_count !== 0) throw new Error("RUNTIME_NOTIFICATION_MISMATCH");
      } finally {
        await client.query("ROLLBACK");
      }

      console.log(JSON.stringify({
        status: "accepted",
        directTableDenied,
        queueRoundTripRolledBack: true,
        notificationIsolationPassed: true,
        piiIncluded: false,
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
  console.error(JSON.stringify({
    status: "failed",
    code: error instanceof Error ? error.message : "UNKNOWN",
    piiIncluded: false,
  }));
  process.exitCode = 1;
});

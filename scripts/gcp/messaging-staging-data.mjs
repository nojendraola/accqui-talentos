#!/usr/bin/env node

import { createHash } from "node:crypto";
import { AuthTypes, Connector, IpAddressTypes } from "@google-cloud/cloud-sql-connector";
import pg from "pg";

const TARGETS = Object.freeze({
  staging: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    database: "accqui_platform",
    user: "accqui-platform-migrate-stg@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_STAGING_DATA_APPROVED",
    approval: "I_APPROVE_MESSAGING_STAGING_DATA_001",
    replaceTarget: false,
  }),
  production: Object.freeze({
    project: "accqui-rewards-production",
    instance: "accqui-rewards-production:europe-west2:accqui-platform-production",
    database: "accqui_platform",
    user: "accqui-platform-migrate-prod@accqui-rewards-production.iam",
    approvalEnv: "ACCQUI_MESSAGING_PRODUCTION_DATA_APPROVED",
    approval: "I_APPROVE_MESSAGING_PRODUCTION_DATA_001",
    replaceTarget: true,
  }),
});
const SOURCE_HOST = "kslhjgbvivxtgbeikpsr.supabase.co";

const TIMESTAMPS = new Set([
  "created_at", "updated_at", "scheduled_for", "next_attempt_at", "sent_at", "read_at",
]);

const TABLES = Object.freeze([
  {
    name: "email_sends",
    key: "id",
    columns: ["id", "template_key", "to_email", "status", "error", "resend_id", "entity_type", "entity_id", "created_at"],
    record: "id uuid, template_key text, to_email text, status text, error text, resend_id text, entity_type text, entity_id uuid, created_at timestamptz",
  },
  {
    name: "email_outbox",
    key: "id",
    columns: ["id", "template_key", "to_email", "vars", "status", "batch_id", "entity_type", "entity_id", "attempts", "scheduled_for", "next_attempt_at", "error", "created_by", "created_at", "sent_at"],
    record: "id uuid, template_key text, to_email text, vars jsonb, status text, batch_id uuid, entity_type text, entity_id uuid, attempts integer, scheduled_for timestamptz, next_attempt_at timestamptz, error text, created_by uuid, created_at timestamptz, sent_at timestamptz",
  },
  {
    name: "email_suppressions",
    key: "email",
    columns: ["email", "reason", "source", "created_at"],
    record: "email text, reason text, source text, created_at timestamptz",
  },
  {
    name: "email_template_overrides",
    key: "template_key",
    columns: ["template_key", "subject", "text_body", "html_body", "updated_by", "updated_at", "disabled"],
    record: "template_key text, subject text, text_body text, html_body text, updated_by uuid, updated_at timestamptz, disabled boolean",
  },
  {
    name: "notifications",
    key: "id",
    columns: ["id", "user_id", "kind", "title", "body", "url", "read_at", "created_at"],
    record: "id uuid, user_id uuid, kind text, title text, body text, url text, read_at timestamptz, created_at timestamptz",
  },
]);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`MISSING_${name}`);
  return value;
}

function boundary() {
  const target = process.env.ACCQUI_MESSAGING_TARGET_ENVIRONMENT?.trim() || "staging";
  const expected = TARGETS[target];
  if (!expected) throw new Error("BOUNDARY_TARGET_ENVIRONMENT_MISMATCH");
  const sourceUrl = required("ACCQUI_MESSAGING_SOURCE_SUPABASE_URL");
  const sourceHost = new URL(sourceUrl).host;
  const actual = {
    project: required("GOOGLE_CLOUD_PROJECT"),
    instance: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
    database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
    user: required("ACCQUI_PLATFORM_SQL_USER").replace(/\.gserviceaccount\.com$/u, ""),
    approval: required(expected.approvalEnv),
    sourceHost,
  };
  for (const key of ["project", "instance", "database", "user", "approval"]) {
    if (actual[key] !== expected[key]) throw new Error(`BOUNDARY_${key.toUpperCase()}_MISMATCH`);
  }
  if (sourceHost !== SOURCE_HOST) throw new Error("BOUNDARY_SOURCEHOST_MISMATCH");
  return {
    ...actual,
    target,
    replaceTarget: expected.replaceTarget,
    sourceUrl,
    sourceKey: required("ACCQUI_MESSAGING_SOURCE_SUPABASE_KEY"),
  };
}

async function sourceRows(config, table) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const query = new URLSearchParams({
      select: table.columns.join(","),
      order: `${table.key}.asc`,
    });
    const response = await fetch(`${config.sourceUrl}/rest/v1/${table.name}?${query}`, {
      headers: {
        apikey: config.sourceKey,
        authorization: `Bearer ${config.sourceKey}`,
        range: `${offset}-${offset + 999}`,
      },
    });
    if (!response.ok) throw new Error(`SOURCE_${table.name.toUpperCase()}_${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error(`SOURCE_${table.name.toUpperCase()}_SHAPE`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

function normalize(value, key = "") {
  if (value == null) return null;
  if (TIMESTAMPS.has(key)) return new Date(value).toISOString();
  if (Array.isArray(value)) return value.map((item) => normalize(item));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((child) => [child, normalize(value[child], child)]),
    );
  }
  return value;
}

function digest(rows) {
  const hash = createHash("sha256");
  for (const row of rows) hash.update(`${JSON.stringify(normalize(row))}\n`);
  return hash.digest("hex");
}

async function upsert(client, table, rows) {
  const updateColumns = table.columns.filter((column) => column !== table.key);
  const sql = `
    INSERT INTO public.${table.name} (${table.columns.join(", ")})
    SELECT ${table.columns.map((column) => `source.${column}`).join(", ")}
    FROM pg_catalog.jsonb_to_recordset($1::jsonb) AS source(${table.record})
    ON CONFLICT (${table.key}) DO UPDATE SET
      ${updateColumns.map((column) => `${column} = EXCLUDED.${column}`).join(", ")}
  `;
  for (let offset = 0; offset < rows.length; offset += 250) {
    await client.query(sql, [JSON.stringify(rows.slice(offset, offset + 250))]);
  }
}

async function targetRows(client, table) {
  const result = await client.query(
    `SELECT pg_catalog.to_jsonb(selected) AS row FROM (
       SELECT ${table.columns.join(", ")} FROM public.${table.name} ORDER BY ${table.key}
     ) AS selected`,
  );
  return result.rows.map((entry) => entry.row);
}

async function main() {
  const config = boundary();
  const sources = new Map();
  for (const table of TABLES) sources.set(table.name, await sourceRows(config, table));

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
      statement_timeout: 120_000,
      lock_timeout: 2_000,
      application_name: `accqui-messaging-${config.target}-data`,
    });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      try {
        const identity = await client.query(
          "SELECT current_database() AS database, session_user AS session_user",
        );
        if (identity.rows[0]?.database !== config.database || identity.rows[0]?.session_user !== config.user) {
          throw new Error("DATABASE_IDENTITY_MISMATCH");
        }
        const evidence = {};
        for (const table of TABLES) {
          const source = sources.get(table.name) ?? [];
          if (config.replaceTarget) {
            await client.query(`DELETE FROM public.${table.name}`);
          }
          await upsert(client, table, source);
          const target = await targetRows(client, table);
          const sourceDigest = digest(source);
          const targetDigest = digest(target);
          if (source.length !== target.length || sourceDigest !== targetDigest) {
            throw new Error(`RECONCILIATION_${table.name.toUpperCase()}_FAILED`);
          }
          evidence[table.name] = { count: target.length, digest: targetDigest };
        }
        await client.query("COMMIT");
        console.log(JSON.stringify({ status: "reconciled", piiIncluded: false, evidence }));
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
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

#!/usr/bin/env node

/**
 * Reconcile the authoritative Supabase waitlist with the isolated Cloud SQL
 * rehearsal without emitting row contents or stable row digests.
 *
 * Compare mode is read-only. Apply mode is separately gated, writes only to
 * the exact staging rehearsal database and preserves source UUIDs and
 * microsecond timestamps. It never deletes target-only rows and never changes
 * production authority.
 */

import { createHmac, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg from "pg";

const EXPECTED = Object.freeze({
  project: "accqui-rewards-production",
  sourceUrl: "https://kslhjgbvivxtgbeikpsr.supabase.co",
  instance:
    "accqui-rewards-production:europe-west2:accqui-platform-staging",
  database: "accqui_platform_rehearsal_20260917",
  sqlUser:
    "accqui-platform-migrate-stg@accqui-rewards-production.iam",
});

const PAGE_SIZE = 500;
const MAX_APPLY_ATTEMPTS = 3;
const ROW_FIELDS = Object.freeze([
  "id",
  "email",
  "source",
  "user_agent",
  "referrer",
  "created_at",
  "city",
  "full_name",
  "address",
  "postcode",
  "instagram_handle",
  "instagram_verification_status",
]);
const NULLABLE_FIELDS = new Set([
  "user_agent",
  "referrer",
  "city",
  "full_name",
  "address",
  "postcode",
  "instagram_handle",
  "instagram_verification_status",
]);

export class ReconciliationError extends Error {
  constructor(code, cause) {
    super("Waitlist reconciliation failed.", { cause });
    this.name = "ReconciliationError";
    this.code = code;
  }
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new ReconciliationError(`MISSING_${name}`);
  return value;
}

function iamDatabaseUser(value) {
  return value.replace(/\.gserviceaccount\.com$/u, "");
}

/** Preserve and compare the full six-digit PostgreSQL timestamp precision. */
export function canonicalUtcTimestamp(value) {
  if (typeof value !== "string") {
    throw new ReconciliationError("INVALID_CREATED_AT");
  }
  const match = value.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|\+00(?::?00)?)$/u,
  );
  if (!match) throw new ReconciliationError("NON_UTC_CREATED_AT");
  const fraction = (match[3] ?? "").padEnd(6, "0");
  return `${match[1]}T${match[2]}.${fraction}Z`;
}

function canonicalRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new ReconciliationError("INVALID_ROW");
  }
  const canonical = {};
  for (const field of ROW_FIELDS) {
    const value = row[field];
    if (field === "created_at") {
      canonical[field] = canonicalUtcTimestamp(value);
      continue;
    }
    if (NULLABLE_FIELDS.has(field) && value === null) {
      canonical[field] = null;
      continue;
    }
    if (typeof value !== "string") {
      throw new ReconciliationError(`INVALID_${field.toUpperCase()}`);
    }
    canonical[field] = value;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(canonical.id)) {
    throw new ReconciliationError("INVALID_ID");
  }
  if (!canonical.email.trim() || !canonical.source.trim()) {
    throw new ReconciliationError("INVALID_REQUIRED_TEXT");
  }
  return canonical;
}

function keyedRowDigest(row, key) {
  return createHmac("sha256", key)
    .update(JSON.stringify(ROW_FIELDS.map((field) => row[field])))
    .digest();
}

function rowMap(rows, side) {
  const byId = new Map();
  const emailToId = new Map();
  let duplicateNormalisedEmails = 0;
  for (const input of rows) {
    const row = canonicalRow(input);
    if (byId.has(row.id)) {
      throw new ReconciliationError(`${side.toUpperCase()}_DUPLICATE_ID`);
    }
    byId.set(row.id, row);
    const normalisedEmail = row.email.trim().toLowerCase();
    const existingId = emailToId.get(normalisedEmail);
    if (existingId && existingId !== row.id) duplicateNormalisedEmails += 1;
    emailToId.set(normalisedEmail, row.id);
  }
  return { byId, duplicateNormalisedEmails };
}

/**
 * Return aggregate-only evidence. The random HMAC key prevents stable digests
 * from becoming an offline email/address oracle; no digest is returned.
 */
export function reconcileWaitlistRows(sourceRows, targetRows, key = randomBytes(32)) {
  const source = rowMap(sourceRows, "source");
  const target = rowMap(targetRows, "target");
  const fieldMismatchCounts = Object.fromEntries(
    ROW_FIELDS.map((field) => [field, 0]),
  );
  let matchedRows = 0;
  let missingTargetRows = 0;
  let mismatchedRows = 0;

  for (const [id, sourceRow] of source.byId) {
    const targetRow = target.byId.get(id);
    if (!targetRow) {
      missingTargetRows += 1;
      continue;
    }
    if (keyedRowDigest(sourceRow, key).equals(keyedRowDigest(targetRow, key))) {
      matchedRows += 1;
      continue;
    }
    mismatchedRows += 1;
    for (const field of ROW_FIELDS) {
      if (sourceRow[field] !== targetRow[field]) fieldMismatchCounts[field] += 1;
    }
  }

  let targetOnlyRows = 0;
  for (const id of target.byId.keys()) {
    if (!source.byId.has(id)) targetOnlyRows += 1;
  }

  return {
    sourceRows: source.byId.size,
    targetRows: target.byId.size,
    matchedRows,
    missingTargetRows,
    targetOnlyRows,
    mismatchedRows,
    sourceDuplicateNormalisedEmails: source.duplicateNormalisedEmails,
    targetDuplicateNormalisedEmails: target.duplicateNormalisedEmails,
    fieldMismatchCounts,
    exact:
      missingTargetRows === 0 &&
      targetOnlyRows === 0 &&
      mismatchedRows === 0 &&
      source.duplicateNormalisedEmails === 0 &&
      target.duplicateNormalisedEmails === 0,
  };
}

function assertRuntimeBoundary(mode) {
  const sourceUrl = required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/u, "");
  const sqlUser = iamDatabaseUser(required("ACCQUI_PLATFORM_SQL_USER"));
  const values = {
    project: required("GOOGLE_CLOUD_PROJECT"),
    sourceUrl,
    instance: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
    database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
    sqlUser,
  };
  for (const [name, expected] of Object.entries(EXPECTED)) {
    if (values[name] !== expected) {
      throw new ReconciliationError(`BOUNDARY_${name.toUpperCase()}_MISMATCH`);
    }
  }
  if (mode === "apply" && process.env.ACCQUI_WAITLIST_SHADOW_APPLY_ENABLED !== "true") {
    throw new ReconciliationError("APPLY_DISABLED");
  }
  return values;
}

async function readSupabaseWaitlist() {
  const baseUrl = required("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/u, "");
  const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");
  const rows = [];
  let lastId = null;
  for (;;) {
    const params = new URLSearchParams({
      select: ROW_FIELDS.join(","),
      order: "id.asc",
      limit: String(PAGE_SIZE),
    });
    if (lastId) params.set("id", `gt.${lastId}`);
    const response = await fetch(`${baseUrl}/rest/v1/waitlist?${params}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new ReconciliationError(`SUPABASE_READ_${response.status}`);
    }
    const page = await response.json();
    if (!Array.isArray(page)) throw new ReconciliationError("SUPABASE_INVALID_RESPONSE");
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    const nextLastId = page.at(-1)?.id;
    if (typeof nextLastId !== "string" || nextLastId === lastId) {
      throw new ReconciliationError("SUPABASE_PAGINATION_INVALID");
    }
    lastId = nextLastId;
  }
  return rows;
}

async function captureStableSource(digestKey) {
  const first = await readSupabaseWaitlist();
  const second = await readSupabaseWaitlist();
  const stability = reconcileWaitlistRows(first, second, digestKey);
  if (!stability.exact) {
    throw new ReconciliationError("SOURCE_CHANGED_DURING_CAPTURE");
  }
  return second;
}

const TARGET_SELECT = `
SELECT * FROM accqui_runtime.read_waitlist_shadow();
`;

const TARGET_UPSERT = `
SELECT accqui_runtime.apply_waitlist_shadow($1::jsonb) AS affected_rows;
`;

async function createTargetPool() {
  const connector = new Connector();
  try {
    const options = await connector.getOptions({
      instanceConnectionName: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    const pool = new pg.Pool({
      ...options,
      user: iamDatabaseUser(required("ACCQUI_PLATFORM_SQL_USER")),
      database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
      max: 1,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 15_000,
      statement_timeout: 10_000,
      lock_timeout: 2_000,
      application_name: "accqui-waitlist-shadow-reconciliation",
    });
    return { connector, pool };
  } catch (error) {
    connector.close();
    throw error;
  }
}

function assertSafePreflight(report) {
  if (report.sourceRows === 0) {
    throw new ReconciliationError("SOURCE_EMPTY");
  }
  if (report.sourceDuplicateNormalisedEmails !== 0) {
    throw new ReconciliationError("SOURCE_DUPLICATE_EMAIL");
  }
  if (report.targetDuplicateNormalisedEmails !== 0) {
    throw new ReconciliationError("TARGET_DUPLICATE_EMAIL");
  }
  if (report.targetOnlyRows !== 0) {
    throw new ReconciliationError("TARGET_ONLY_ROWS");
  }
}

async function applySnapshot(pool, sourceRows, digestKey) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('accqui-waitlist-shadow', 20260917))",
    );
    await client.query(TARGET_UPSERT, [JSON.stringify(sourceRows)]);
    const afterRows = (await client.query(TARGET_SELECT)).rows;
    const after = reconcileWaitlistRows(sourceRows, afterRows, digestKey);
    if (!after.exact) throw new ReconciliationError("POST_APPLY_NOT_EXACT");
    await client.query("COMMIT");
    return after;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function main() {
  const mode = process.env.ACCQUI_WAITLIST_SHADOW_MODE?.trim() || "compare";
  if (mode !== "compare" && mode !== "apply") {
    throw new ReconciliationError("INVALID_MODE");
  }
  const boundary = assertRuntimeBoundary(mode);
  const digestKey = randomBytes(32);
  const target = await createTargetPool();
  try {
    let sourceRows;
    let before;
    let after;
    let sourceAfterApply;
    let attempts = 0;
    let sourceCaptureChanged = false;
    for (; attempts < (mode === "apply" ? MAX_APPLY_ATTEMPTS : 1); attempts += 1) {
      try {
        sourceRows = await captureStableSource(digestKey);
        sourceCaptureChanged = false;
      } catch (error) {
        if (
          mode === "apply" &&
          error instanceof ReconciliationError &&
          error.code === "SOURCE_CHANGED_DURING_CAPTURE"
        ) {
          sourceCaptureChanged = true;
          continue;
        }
        throw error;
      }
      const targetRows = (await target.pool.query(TARGET_SELECT)).rows;
      before = reconcileWaitlistRows(sourceRows, targetRows, digestKey);
      if (mode === "apply") assertSafePreflight(before);
      after = mode === "apply"
        ? await applySnapshot(target.pool, sourceRows, digestKey)
        : before;
      const latestSourceRows = await readSupabaseWaitlist();
      sourceAfterApply = reconcileWaitlistRows(
        sourceRows,
        latestSourceRows,
        digestKey,
      );
      if (sourceAfterApply.exact) break;
    }
    if (sourceCaptureChanged && !sourceRows) {
      throw new ReconciliationError("SOURCE_DID_NOT_QUIESCE");
    }
    if (!sourceRows || !before || !after || !sourceAfterApply) {
      throw new ReconciliationError("RECONCILIATION_STATE_MISSING");
    }
    if (!sourceAfterApply.exact) {
      throw new ReconciliationError("SOURCE_DID_NOT_QUIESCE");
    }
    process.stdout.write(`${JSON.stringify({
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      mode,
      piiIncluded: false,
      stableRowDigestsIncluded: false,
      sourceAuthority: "supabase",
      targetDatabase: boundary.database,
      productionAuthorityChanged: false,
      pointInTimeReconciliation: true,
      sourceCaptureReads: 2,
      postApplySourceReads: 1,
      attempts: attempts + 1,
      targetWriteBarrier: mode === "apply" ? "exclusive-table-lock" : "none",
      before,
      after,
      sourceAfterApply,
      result: after.exact ? "pass" : "differences",
    })}\n`);
    if (!after.exact) process.exitCode = 2;
  } finally {
    await target.pool.end().catch(() => undefined);
    target.connector.close();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    const code = error instanceof ReconciliationError
      ? error.code
      : typeof error === "object" && error && "code" in error
        ? String(error.code)
        : "UNEXPECTED";
    process.stderr.write(`${JSON.stringify({ result: "fail", code })}\n`);
    process.exitCode = 1;
  });
}

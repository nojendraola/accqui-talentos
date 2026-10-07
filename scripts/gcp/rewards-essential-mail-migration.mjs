#!/usr/bin/env node
// One-shot private Cloud Run job: tasks=1, parallelism=1, max-retries=0.
// Package the two reviewed SQL files only, or set the absolute SQL_DIRECTORY.
// All gates precede connector import/DB access. This file does not deploy jobs.
// Production receipts are operator attestations, not provider verification by
// this runner. Obtain and independently review backup/restore and staging evidence.
// 008 commits its own transaction. A later acceptance failure does not undo 008;
// never replay this runner after an applied/unknown outcome. No acceptance-only,
// backfill, repair, generic SQL, secret, password or service-account-key mode.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATION_SHA256 = "dc1219dbcdf6aa02287ae6286daf138eb04fb77e84c2a61df0e92cad55e8dab3";
export const ACCEPTANCE_SHA256 = "a4a678a63d3a007304ca5ca28d5156aee350c4edf0576cc52c402415060b7bfb";
export const FOUNDATION_KEY = "messaging/001_messaging_runtime";
export const MIGRATION_KEY = "messaging/008_rewards_essential_mail";
export const MODE = "apply-008-accept-009-rollback";
export const BACKUP_MAX_AGE_MS = 60 * 60 * 1000;
export const STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const HASH = /^[0-9a-f]{64}$/u;
const RESOURCE = /^[a-z][a-z0-9-]{0,62}$/u;
const MESSAGING_KEYS = new Set([
  FOUNDATION_KEY, "messaging/004_marketing_suppression",
  "messaging/005_return_reminder_claims", "messaging/006_return_reminder_dispatch",
  "messaging/007_return_reminder_authority", MIGRATION_KEY,
]);

export const TARGETS = Object.freeze(Object.fromEntries([
  ["staging", "stg"], ["production", "prod"],
].map(([target, suffix]) => [target, Object.freeze({
  target,
  project: "accqui-rewards-production",
  instance: `accqui-rewards-production:europe-west2:accqui-platform-${target}`,
  database: "accqui_platform",
  sqlUser: `accqui-platform-migrate-${suffix}@accqui-rewards-production.iam`,
  serviceAccount: `accqui-platform-migrate-${suffix}@accqui-rewards-production.iam.gserviceaccount.com`,
  job: `accqui-rewards-essential-mail-${target}-008`,
  approvalEnv: `ACCQUI_REWARDS_ESSENTIAL_MAIL_${target.toUpperCase()}_MIGRATION_APPROVED`,
  approval: `I_APPROVE_REWARDS_ESSENTIAL_MAIL_${target.toUpperCase()}_008_AND_009_ROLLBACK:${MIGRATION_SHA256}`,
  registryEnv: `ACCQUI_REWARDS_ESSENTIAL_MAIL_${target.toUpperCase()}_REGISTRY_SHA256`,
})])));

const CODES = new Set([
  "BOUNDARY_TARGET", "BOUNDARY_MODE", "BOUNDARY_PROJECT", "BOUNDARY_INSTANCE",
  "BOUNDARY_DATABASE", "BOUNDARY_SQL_USER", "BOUNDARY_SERVICE_ACCOUNT",
  "BOUNDARY_APPROVAL", "BOUNDARY_JOB", "BOUNDARY_EXECUTION", "BOUNDARY_TASK",
  "BOUNDARY_CREDENTIAL_OVERRIDE", "BOUNDARY_SQL_DIRECTORY", "BOUNDARY_REGISTRY_DIGEST",
  "MIGRATION_CHECKSUM", "ACCEPTANCE_CHECKSUM", "SQL_ENCODING", "SQL_ENVELOPE",
  "ARTIFACT_READ_FAILED", "STAGING_RECEIPT_INVALID", "BACKUP_RECEIPT_INVALID",
  "RUNTIME_IDENTITY_MISMATCH", "DATABASE_IDENTITY_MISMATCH", "FOUNDATION_INVALID",
  "REGISTRY_INVALID", "REGISTRY_MISMATCH", "MIGRATION_ALREADY_APPLIED",
  "PARTIAL_STATE", "MIGRATION_POSTCONDITION", "ACCEPTANCE_RESULT_INVALID",
  "ACCEPTANCE_COUNTS_CHANGED", "CONCURRENT_RUN", "LOCK_RELEASE_FAILED", "RUN_FAILED",
]);
export class RewardsEssentialMailMigrationError extends Error {
  constructor(code) {
    const safeCode = CODES.has(code) ? code : "RUN_FAILED";
    super(safeCode);
    this.code = safeCode;
  }
}
const refuse = (code) => { throw new RewardsEssentialMailMigrationError(code); };
export function classifyError(error) {
  return error instanceof RewardsEssentialMailMigrationError && CODES.has(error.code)
    ? error.code : "RUN_FAILED";
}
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const objectIs = (value, keys) => value !== null && typeof value === "object"
  && !Array.isArray(value) && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
const sqlDirectory = fileURLToPath(new URL("../../infra/gcp/sql/messaging/", import.meta.url));

export function assertBoundary(env) {
  const target = env.ACCQUI_REWARDS_ESSENTIAL_MAIL_TARGET;
  if (typeof target !== "string" || !has(TARGETS, target)) refuse("BOUNDARY_TARGET");
  const expected = TARGETS[target];
  if (env.ACCQUI_REWARDS_ESSENTIAL_MAIL_MODE !== MODE) refuse("BOUNDARY_MODE");
  // pg and ADC must not silently pick up a password, host, key or token override.
  const forbidden = ["DATABASE_URL", "GOOGLE_APPLICATION_CREDENTIALS",
    "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE", "CLOUDSDK_AUTH_ACCESS_TOKEN",
    "GOOGLE_OAUTH_ACCESS_TOKEN", "GOOGLE_AUTH_CREDENTIALS", "GOOGLE_API_KEY"];
  if (forbidden.some((key) => has(env, key))
    || Object.keys(env).some((key) => /^PG/u.test(key))) {
    refuse("BOUNDARY_CREDENTIAL_OVERRIDE");
  }
  for (const [key, field, code] of [
    ["GOOGLE_CLOUD_PROJECT", "project", "BOUNDARY_PROJECT"],
    ["ACCQUI_PLATFORM_SQL_INSTANCE", "instance", "BOUNDARY_INSTANCE"],
    ["ACCQUI_PLATFORM_SQL_DATABASE", "database", "BOUNDARY_DATABASE"],
    ["ACCQUI_PLATFORM_SQL_USER", "sqlUser", "BOUNDARY_SQL_USER"],
    ["ACCQUI_PLATFORM_MIGRATION_SERVICE_ACCOUNT", "serviceAccount", "BOUNDARY_SERVICE_ACCOUNT"],
    ["CLOUD_RUN_JOB", "job", "BOUNDARY_JOB"],
  ]) if (env[key] !== expected[field]) refuse(code);
  if ((has(env, "GCLOUD_PROJECT") && env.GCLOUD_PROJECT !== expected.project)
    || (has(env, "GCP_PROJECT") && env.GCP_PROJECT !== expected.project)) refuse("BOUNDARY_PROJECT");
  if (env[expected.approvalEnv] !== expected.approval) refuse("BOUNDARY_APPROVAL");
  if (!RESOURCE.test(env.CLOUD_RUN_EXECUTION ?? "")
    || !env.CLOUD_RUN_EXECUTION.startsWith(`${expected.job}-`)) refuse("BOUNDARY_EXECUTION");
  if (env.CLOUD_RUN_TASK_COUNT !== "1" || env.CLOUD_RUN_TASK_INDEX !== "0"
    || env.CLOUD_RUN_TASK_ATTEMPT !== "0") refuse("BOUNDARY_TASK");
  if (!HASH.test(env[expected.registryEnv] ?? "")) refuse("BOUNDARY_REGISTRY_DIGEST");
  const directory = env.ACCQUI_REWARDS_ESSENTIAL_MAIL_SQL_DIRECTORY ?? sqlDirectory;
  if (typeof directory !== "string" || !isAbsolute(directory)) refuse("BOUNDARY_SQL_DIRECTORY");
  return Object.freeze({ ...expected, mode: MODE, directory,
    execution: env.CLOUD_RUN_EXECUTION, registrySha256: env[expected.registryEnv] });
}

// Hash raw bytes, including the psql directive, before any decoding/removal.
// There is no caller-supplied expected hash and no SQL substitution facility.
export function prepareArtifacts(migrationBytes, acceptanceBytes) {
  if (sha256(migrationBytes) !== MIGRATION_SHA256) refuse("MIGRATION_CHECKSUM");
  if (sha256(acceptanceBytes) !== ACCEPTANCE_SHA256) refuse("ACCEPTANCE_CHECKSUM");
  function prepare(bytes, terminal) {
    const sql = Buffer.from(bytes).toString("utf8");
    if (!Buffer.from(sql, "utf8").equals(Buffer.from(bytes))) refuse("SQL_ENCODING");
    const lines = sql.split("\n");
    if (lines[0] !== "\\set ON_ERROR_STOP on"
      || lines.slice(1).some((line) => /^\s*\\/u.test(line))
      || lines.filter((line) => line === "BEGIN;").length !== 1
      || lines.filter((line) => /^(?:COMMIT|ROLLBACK);$/u.test(line)).join() !== terminal
      || lines.filter((line) => line.trim()).at(-1) !== terminal) refuse("SQL_ENVELOPE");
    return lines.slice(1).join("\n");
  }
  return Object.freeze({ migrationSql: prepare(migrationBytes, "COMMIT;"),
    acceptanceSql: prepare(acceptanceBytes, "ROLLBACK;") });
}

// Exact legacy INSERT literals: infra/gcp/sql/001_platform_waitlist_runtime.sql
// lines 167-169 and infra/gcp/sql/007_platform_authorisation_context.sql 141-143.
// Preserve these raw keys; no general numeric-prefix migration namespace exists.
const LEGACY_REGISTRY_KEYS = new Set([
  "001_platform_waitlist_runtime", "007_platform_authorisation_context",
]);
export function registryDigest(keys) {
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > 256
    || keys.some((key) => typeof key !== "string"
      || (!/^[a-z][a-z0-9_/-]{0,159}$/u.test(key) && !LEGACY_REGISTRY_KEYS.has(key)))
    || new Set(keys).size !== keys.length) refuse("REGISTRY_INVALID");
  return sha256(JSON.stringify([...keys].sort()));
}
export function assertRegistryState(keys, expectedDigest, applied = false) {
  const digest = registryDigest(keys);
  if (!keys.includes(FOUNDATION_KEY)
    || keys.some((key) => key.startsWith("messaging/") && !MESSAGING_KEYS.has(key))) refuse("REGISTRY_INVALID");
  if (!applied && keys.includes(MIGRATION_KEY)) refuse("MIGRATION_ALREADY_APPLIED");
  if (applied && !keys.includes(MIGRATION_KEY)) refuse("MIGRATION_POSTCONDITION");
  // Known optional contracts must retain their dependency chain.
  for (const [child, parent] of [
    ["messaging/005_return_reminder_claims", "messaging/004_marketing_suppression"],
    ["messaging/006_return_reminder_dispatch", "messaging/005_return_reminder_claims"],
    ["messaging/007_return_reminder_authority", "messaging/006_return_reminder_dispatch"],
  ]) if (keys.includes(child) && !keys.includes(parent)) refuse("REGISTRY_INVALID");
  if (digest !== expectedDigest) refuse("REGISTRY_MISMATCH");
  return digest;
}

function parseReceipt(raw, code) {
  if (typeof raw !== "string" || Buffer.byteLength(raw) > 16_384) refuse(code);
  try { return JSON.parse(raw); } catch { return refuse(code); }
}
function timestamp(value, code) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) refuse(code);
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) refuse(code);
  return time;
}
function fresh(time, now, maximumAge, code) {
  if (!Number.isFinite(now) || time > now || now - time > maximumAge) refuse(code);
}
const COUNT_KEYS = ["outbox", "sends", "suppressions", "bindings"];
function countsAreValid(counts) {
  return objectIs(counts, COUNT_KEYS)
    && COUNT_KEYS.every((key) => Number.isSafeInteger(counts[key]) && counts[key] >= 0);
}
const RECEIPT_KEYS = ["version", "classification", "target", "project", "instance", "database",
  "sqlUser", "serviceAccount", "job", "execution", "migrationSha256", "acceptanceSha256",
  "registryBeforeSha256", "registryAfterSha256", "acceptanceRollback", "counts", "completedAt"];
export function validateStagingReceipt(raw, expectedDigest, now) {
  const code = "STAGING_RECEIPT_INVALID", receipt = parseReceipt(raw, code), expected = TARGETS.staging;
  if (!objectIs(receipt, RECEIPT_KEYS) || receipt.version !== 1
    || receipt.classification !== "applied_008_accepted_009_rollback"
    || receipt.acceptanceRollback !== true || receipt.migrationSha256 !== MIGRATION_SHA256
    || receipt.acceptanceSha256 !== ACCEPTANCE_SHA256
    || !HASH.test(receipt.registryBeforeSha256 ?? "") || !HASH.test(receipt.registryAfterSha256 ?? "")
    || !countsAreValid(receipt.counts) || receipt.counts.bindings !== 0
    || !RESOURCE.test(receipt.execution ?? "") || !receipt.execution.startsWith(`${expected.job}-`)
    || !HASH.test(expectedDigest ?? "") || sha256(raw) !== expectedDigest) refuse(code);
  for (const key of ["target", "project", "instance", "database", "sqlUser", "serviceAccount", "job"]) {
    if (receipt[key] !== expected[key]) refuse(code);
  }
  fresh(timestamp(receipt.completedAt, code), now, STAGING_MAX_AGE_MS, code);
  return Object.freeze({ sha256: expectedDigest });
}
// Normalized receipt from independently reviewed Cloud SQL backup + restore
// evidence. restoreVerifiedBackupId must name this fresh successful backup.
export function validateBackupReceipt(raw, now) {
  const code = "BACKUP_RECEIPT_INVALID", receipt = parseReceipt(raw, code);
  if (!objectIs(receipt, ["version", "project", "instance", "database", "backupId",
    "backupType", "status", "completedAt", "recoverable", "restoreVerifiedBackupId", "restoreVerifiedAt"])
    || receipt.version !== 1 || receipt.project !== TARGETS.production.project
    || receipt.instance !== TARGETS.production.instance || receipt.database !== TARGETS.production.database
    || typeof receipt.backupId !== "string" || !/^[1-9][0-9]{0,19}$/u.test(receipt.backupId)
    || receipt.backupType !== "ON_DEMAND" || receipt.status !== "SUCCESSFUL"
    || receipt.recoverable !== true || receipt.restoreVerifiedBackupId !== receipt.backupId) refuse(code);
  const completed = timestamp(receipt.completedAt, code), restored = timestamp(receipt.restoreVerifiedAt, code);
  fresh(completed, now, BACKUP_MAX_AGE_MS, code);
  fresh(restored, now, BACKUP_MAX_AGE_MS, code);
  if (restored < completed) refuse(code);
  return Object.freeze({ sha256: sha256(raw) });
}

// Fixed catalog/count queries only; no recipient, payload, identifier or error
// inspection. SQL content and pg notice/error detail never reach output.
export const QUERIES = Object.freeze({
  identity: `SELECT current_database() AS database, session_user AS session_user,
    current_user AS current_user, NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r
      WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
      AND pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')) AS least_privilege`,
  // Preserve direct ownership. The sole alternate tuple is the documented
  // staging restore owner with an inherit-only edge, never a SET ROLE path.
  // Existing foundation tables must not FORCE RLS: inherited ownership alone
  // would not supply that separate DML authority. New 008 objects stay IAM-owned.
  foundation: `SELECT
    pg_catalog.to_regnamespace('accqui_runtime') IS NOT NULL AS schema_exists,
    pg_catalog.to_regclass('accqui_runtime.schema_migrations') IS NOT NULL AS registry_exists,
    (SELECT count(*)::int FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN
        ('email_outbox','email_sends','email_suppressions','email_template_overrides','notifications')) AS foundation_tables,
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('email_outbox','email_sends','email_suppressions',
        'email_template_overrides','notifications') AND c.relforcerowsecurity)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles existing_runtime
      WHERE existing_runtime.rolname IN ('accqui-platform-runtime-stg@accqui-rewards-production.iam',
        'accqui-platform-runtime-prod@accqui-rewards-production.iam')
        AND (existing_runtime.rolsuper OR existing_runtime.rolbypassrls OR existing_runtime.rolcreatedb
          OR existing_runtime.rolcreaterole OR existing_runtime.rolreplication
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles migrator
            WHERE migrator.rolname=current_user
              AND pg_catalog.pg_has_role(existing_runtime.oid, migrator.oid, 'MEMBER'))
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_namespace foundation_schema
            WHERE foundation_schema.nspname='accqui_runtime'
              AND pg_catalog.pg_has_role(existing_runtime.oid, foundation_schema.nspowner, 'MEMBER'))
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles inherited
            WHERE inherited.rolname<>existing_runtime.rolname
              AND pg_catalog.pg_has_role(existing_runtime.oid, inherited.oid, 'MEMBER')
              AND (inherited.rolsuper OR inherited.rolbypassrls OR inherited.rolcreatedb
                OR inherited.rolcreaterole OR inherited.rolreplication))
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_class mail_table
            JOIN pg_catalog.pg_namespace mail_schema ON mail_schema.oid=mail_table.relnamespace
            WHERE mail_schema.nspname='public' AND mail_table.relname IN ('email_outbox','email_sends')
              AND pg_catalog.has_table_privilege(existing_runtime.oid, mail_table.oid,
                'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))))
    AND (
      (NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE ((n.nspname='accqui_runtime' AND c.relname='schema_migrations')
          OR (n.nspname='public' AND c.relname IN ('email_outbox','email_sends','email_suppressions',
            'email_template_overrides','notifications')))
          AND c.relowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user))
        AND EXISTS (SELECT 1 FROM pg_catalog.pg_namespace
          WHERE nspname='accqui_runtime' AND nspowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)))
      OR (
        current_database()='accqui_platform'
        AND current_user='accqui-platform-migrate-stg@accqui-rewards-production.iam'
        AND session_user='accqui-platform-migrate-stg@accqui-rewards-production.iam'
        AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles owner_role
          JOIN pg_catalog.pg_roles migrator ON migrator.rolname=current_user
          JOIN pg_catalog.pg_roles runtime_role ON runtime_role.rolname='accqui-platform-runtime-stg@accqui-rewards-production.iam'
          WHERE owner_role.rolname='accqui-platform-schema-owner-stg'
            AND NOT (owner_role.rolcanlogin OR owner_role.rolinherit OR owner_role.rolsuper
              OR owner_role.rolbypassrls OR owner_role.rolcreatedb OR owner_role.rolcreaterole OR owner_role.rolreplication)
            AND NOT (runtime_role.rolsuper OR runtime_role.rolbypassrls OR runtime_role.rolcreatedb
              OR runtime_role.rolcreaterole OR runtime_role.rolreplication)
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=owner_role.oid)
            AND (SELECT count(*) FROM pg_catalog.pg_auth_members
              WHERE member=migrator.oid AND roleid=owner_role.oid)=1
            AND EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members edge
              WHERE edge.member=migrator.oid AND edge.roleid=owner_role.oid
                AND edge.inherit_option AND NOT edge.set_option AND NOT edge.admin_option)
            AND pg_catalog.pg_has_role(migrator.oid, owner_role.oid, 'USAGE')
            AND NOT pg_catalog.pg_has_role(migrator.oid, owner_role.oid, 'SET')
            AND EXISTS (SELECT 1 FROM pg_catalog.pg_namespace
              WHERE nspname='accqui_runtime' AND nspowner=owner_role.oid)
            AND EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='accqui_runtime' AND c.relname='schema_migrations' AND c.relkind='r'
                AND c.relowner=migrator.oid)
            AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ('email_outbox','email_sends',
                'email_suppressions','email_template_overrides','notifications'))=5
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relname IN ('email_outbox','email_sends','email_suppressions',
                'email_template_overrides','notifications')
                AND (c.relowner<>owner_role.oid OR c.relkind<>'r' OR NOT c.relrowsecurity OR c.relforcerowsecurity)))
      )
    ) AS owners_match`,
  registry: "SELECT migration_key FROM accqui_runtime.schema_migrations ORDER BY migration_key LIMIT 257",
  objects: `SELECT
    (SELECT count(*)::int FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='accqui_runtime' AND c.relname LIKE 'rewards_essential_mail%') AS relations,
    (SELECT count(*)::int FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='accqui_runtime' AND p.proname LIKE 'messaging_rewards_essential_%') AS routines`,
  countsBefore: `SELECT (SELECT count(*)::int FROM public.email_outbox) AS outbox,
    (SELECT count(*)::int FROM public.email_sends) AS sends,
    (SELECT count(*)::int FROM public.email_suppressions) AS suppressions, 0::int AS bindings`,
  countsAfter: `SELECT (SELECT count(*)::int FROM public.email_outbox) AS outbox,
    (SELECT count(*)::int FROM public.email_sends) AS sends,
    (SELECT count(*)::int FROM public.email_suppressions) AS suppressions,
    (SELECT count(*)::int FROM accqui_runtime.rewards_essential_mail) AS bindings`,
  lock: "SELECT pg_catalog.pg_try_advisory_lock(829408, 8) AS locked",
  unlock: "SELECT pg_catalog.pg_advisory_unlock(829408, 8) AS unlocked",
});
function oneRow(result, code) {
  if (!Array.isArray(result?.rows) || result.rows.length !== 1) refuse(code);
  return result.rows[0];
}
async function registryKeys(client) {
  const result = await client.query(QUERIES.registry);
  if (!Array.isArray(result?.rows)) refuse("REGISTRY_INVALID");
  return result.rows.map((row) => row.migration_key);
}
async function readCounts(client, query) {
  const row = oneRow(await client.query(query), "ACCEPTANCE_RESULT_INVALID");
  if (!countsAreValid(row)) refuse("ACCEPTANCE_RESULT_INVALID");
  return Object.fromEntries(COUNT_KEYS.map((key) => [key, row[key]]));
}
async function verifyCounts(client, before) {
  const after = await readCounts(client, QUERIES.countsAfter);
  if (COUNT_KEYS.some((key) => before[key] !== after[key])) refuse("ACCEPTANCE_COUNTS_CHANGED");
  return after;
}
async function loadDriver() {
  const [connectorModule, pgModule] = await Promise.all([
    import("@google-cloud/cloud-sql-connector"), import("pg"),
  ]);
  return { ...connectorModule, Pool: pgModule.default.Pool };
}
async function runtimeIdentity() {
  const response = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email", {
    headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(5_000), redirect: "error",
  });
  if (!response.ok || response.headers.get("Metadata-Flavor") !== "Google") refuse("RUNTIME_IDENTITY_MISMATCH");
  return (await response.text()).trim();
}

// Dependency injection permits mocked tests without importing a cloud SDK,
// opening a DB, inspecting credentials or executing provider calls.
export async function runMigration(env, dependencies = {}) {
  const io = { readFile, loadDriver, runtimeIdentity, now: Date.now, ...dependencies };
  let phase = "preflight", outcome = "not_started", connector, pool, client, locked = false;
  let failure, result;
  try {
    const boundary = assertBoundary(env);
    let bytes;
    try {
      bytes = await Promise.all([
        io.readFile(join(boundary.directory, "008_rewards_essential_mail.sql")),
        io.readFile(join(boundary.directory, "009_rewards_essential_mail_acceptance.sql")),
      ]);
    } catch { refuse("ARTIFACT_READ_FAILED"); }
    const artifacts = prepareArtifacts(...bytes);
    const now = io.now();
    let backup, staging;
    if (boundary.target === "production") {
      staging = validateStagingReceipt(env.ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_JSON,
        env.ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_SHA256, now);
      backup = validateBackupReceipt(env.ACCQUI_REWARDS_ESSENTIAL_MAIL_PRODUCTION_BACKUP_RECEIPT_JSON, now);
    }
    phase = "connection";
    if (await io.runtimeIdentity() !== boundary.serviceAccount) refuse("RUNTIME_IDENTITY_MISMATCH");
    const driver = await io.loadDriver();
    connector = new driver.Connector();
    const options = await connector.getOptions({ instanceConnectionName: boundary.instance,
      ipType: driver.IpAddressTypes.PRIVATE, authType: driver.AuthTypes.IAM });
    pool = new driver.Pool({ ...options, user: boundary.sqlUser, database: boundary.database,
      max: 1, connectionTimeoutMillis: 15_000, statement_timeout: 30_000, lock_timeout: 2_000,
      idle_in_transaction_session_timeout: 30_000,
      application_name: `rewards-essential-mail-${boundary.target}-008` });
    pool.on("error", () => {});
    client = await pool.connect();
    // An emitted pg error event must not be printed by the process.
    client.on("error", () => {});
    phase = "database_preflight";
    const identity = oneRow(await client.query(QUERIES.identity), "DATABASE_IDENTITY_MISMATCH");
    if (identity.database !== boundary.database || identity.session_user !== boundary.sqlUser
      || identity.current_user !== boundary.sqlUser || identity.least_privilege !== true) refuse("DATABASE_IDENTITY_MISMATCH");
    locked = oneRow(await client.query(QUERIES.lock), "CONCURRENT_RUN").locked === true;
    if (!locked) refuse("CONCURRENT_RUN");
    const foundation = oneRow(await client.query(QUERIES.foundation), "FOUNDATION_INVALID");
    if (foundation.schema_exists !== true || foundation.registry_exists !== true
      || foundation.foundation_tables !== 5 || foundation.owners_match !== true) refuse("FOUNDATION_INVALID");
    const keys = await registryKeys(client);
    assertRegistryState(keys, boundary.registrySha256);
    const objects = oneRow(await client.query(QUERIES.objects), "PARTIAL_STATE");
    if (objects.relations !== 0 || objects.routines !== 0) refuse("PARTIAL_STATE");
    const before = await readCounts(client, QUERIES.countsBefore);
    // Recheck receipt age immediately before mutation, after network/preflight.
    if (boundary.target === "production") {
      validateStagingReceipt(env.ACCQUI_REWARDS_ESSENTIAL_MAIL_STAGING_RECEIPT_JSON,
        staging.sha256, io.now());
      validateBackupReceipt(env.ACCQUI_REWARDS_ESSENTIAL_MAIL_PRODUCTION_BACKUP_RECEIPT_JSON, io.now());
    }
    phase = "apply_008";
    outcome = "unknown"; // A transport error may follow a successful COMMIT.
    await client.query(artifacts.migrationSql);
    outcome = "applied";
    phase = "verify_008";
    const afterDigest = registryDigest([...keys, MIGRATION_KEY]);
    assertRegistryState(await registryKeys(client), afterDigest, true);
    const installed = oneRow(await client.query(QUERIES.objects), "MIGRATION_POSTCONDITION");
    if (installed.relations !== 5 || installed.routines !== 4) refuse("MIGRATION_POSTCONDITION");
    await verifyCounts(client, before);
    phase = "accept_009_rollback";
    try { await client.query(artifacts.acceptanceSql); }
    finally { await client.query("ROLLBACK"); }
    phase = "verify_009";
    const counts = await verifyCounts(client, before);
    assertRegistryState(await registryKeys(client), afterDigest, true);
    // Construct receipt from validated constants and bounded aggregate fields.
    const receipt = { version: 1, classification: "applied_008_accepted_009_rollback",
      target: boundary.target, project: boundary.project, instance: boundary.instance,
      database: boundary.database, sqlUser: boundary.sqlUser, serviceAccount: boundary.serviceAccount,
      job: boundary.job, execution: boundary.execution,
      migrationSha256: MIGRATION_SHA256, acceptanceSha256: ACCEPTANCE_SHA256,
      registryBeforeSha256: boundary.registrySha256, registryAfterSha256: afterDigest,
      acceptanceRollback: true, counts, completedAt: new Date(io.now()).toISOString() };
    const receiptJson = JSON.stringify(receipt);
    result = { status: "accepted", receipt, receiptSha256: sha256(receiptJson),
      ...(backup ? { backupReceiptSha256: backup.sha256, stagingReceiptSha256: staging.sha256 } : {}) };
  } catch (error) {
    failure = error;
  } finally {
    // Roll back any aborted file transaction, release the session lock, destroy
    // the connection and close the connector even after a failed/unknown COMMIT.
    if (client) {
      try { await client.query("ROLLBACK"); } catch { failure ??= new RewardsEssentialMailMigrationError("RUN_FAILED"); }
      if (locked) {
        try {
          if (oneRow(await client.query(QUERIES.unlock), "LOCK_RELEASE_FAILED").unlocked !== true) refuse("LOCK_RELEASE_FAILED");
        } catch { failure ??= new RewardsEssentialMailMigrationError("LOCK_RELEASE_FAILED"); }
      }
      try { client.release(true); } catch { failure ??= new RewardsEssentialMailMigrationError("RUN_FAILED"); }
    }
    if (pool) try { await pool.end(); } catch { failure ??= new RewardsEssentialMailMigrationError("RUN_FAILED"); }
    if (connector) try { await connector.close(); } catch { failure ??= new RewardsEssentialMailMigrationError("RUN_FAILED"); }
  }
  if (failure) return { status: "failed", code: classifyError(failure), phase,
    migrationOutcome: outcome, classification: outcome === "unknown" ? "apply_outcome_unknown_do_not_replay"
      : outcome === "applied" ? "applied_008_verification_failed_do_not_replay" : "refused_before_apply" };
  return result;
}

export async function main(env = process.env, args = process.argv.slice(2)) {
  // Refuse misleading --dry-run/--sql/etc. flags; configuration is env-only.
  const result = args.length === 0 ? await runMigration(env) : {
    status: "failed", code: "BOUNDARY_MODE", phase: "preflight",
    migrationOutcome: "not_started", classification: "refused_before_apply",
  };
  console.log(JSON.stringify(result));
  if (result.status !== "accepted") process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.log(JSON.stringify({ status: "failed", code: "RUN_FAILED", classification: "process_failed_do_not_replay" }));
    process.exitCode = 1;
  });
}
